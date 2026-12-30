-- Nawasena Stay — Cloudflare D1 / SQLite schema baseline.
-- This schema is additive and is NOT wired to the application runtime yet.
-- Apply only to a newly created D1 database during the migration rollout.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) <= 120),
  email TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(email) <= 190),
  password_hash TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled'))
);

CREATE TABLE IF NOT EXISTS rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) <= 120),
  type TEXT NOT NULL CHECK (length(type) <= 40),
  capacity INTEGER NOT NULL DEFAULT 2 CHECK (capacity BETWEEN 1 AND 20),
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'maintenance', 'unavailable'))
);
CREATE INDEX IF NOT EXISTS ix_rooms_status ON rooms(status);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  check_in TEXT NOT NULL,
  check_out TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now')),
  CHECK (check_out > check_in)
);
CREATE INDEX IF NOT EXISTS ix_bookings_room_interval ON bookings(room_id, check_in, check_out);
CREATE INDEX IF NOT EXISTS ix_bookings_status ON bookings(status);
CREATE INDEX IF NOT EXISTS ix_bookings_user_created ON bookings(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE CHECK (length(code) <= 60),
  name TEXT NOT NULL CHECK (length(name) <= 100),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 255),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now'))
);

CREATE TABLE IF NOT EXISTS permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE CHECK (length(code) <= 100),
  name TEXT NOT NULL CHECK (length(name) <= 120),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 255),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled'))
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INTEGER NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  role_id INTEGER NOT NULL REFERENCES roles(id) ON UPDATE CASCADE ON DELETE CASCADE,
  assigned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now')),
  PRIMARY KEY (user_id, role_id)
);
CREATE INDEX IF NOT EXISTS ix_user_roles_role ON user_roles(role_id);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id INTEGER NOT NULL REFERENCES roles(id) ON UPDATE CASCADE ON DELETE CASCADE,
  permission_id INTEGER NOT NULL REFERENCES permissions(id) ON UPDATE CASCADE ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);
CREATE INDEX IF NOT EXISTS ix_role_permissions_permission ON role_permissions(permission_id);

CREATE TABLE IF NOT EXISTS user_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now'))
);
CREATE INDEX IF NOT EXISTS ix_user_sessions_expiry ON user_sessions(expires_at);

CREATE TABLE IF NOT EXISTS user_login_attempts (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  fail_count INTEGER NOT NULL DEFAULT 0 CHECK (fail_count >= 0),
  window_started_at TEXT NOT NULL,
  locked_until TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now'))
);
CREATE INDEX IF NOT EXISTS ix_user_login_locked_until ON user_login_attempts(locked_until);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  action_code TEXT NOT NULL CHECK (length(action_code) <= 80),
  entity_type TEXT NOT NULL CHECK (length(entity_type) <= 80),
  entity_id TEXT CHECK (entity_id IS NULL OR length(entity_id) <= 120),
  summary TEXT NOT NULL CHECK (length(summary) <= 255),
  metadata TEXT CHECK (metadata IS NULL OR json_valid(metadata)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now'))
);
CREATE INDEX IF NOT EXISTS ix_audit_logs_created ON audit_logs(created_at, id);
CREATE INDEX IF NOT EXISTS ix_audit_logs_actor ON audit_logs(actor_user_id, created_at);
CREATE INDEX IF NOT EXISTS ix_audit_logs_action ON audit_logs(action_code, created_at);
CREATE INDEX IF NOT EXISTS ix_audit_logs_entity ON audit_logs(entity_type, entity_id, created_at);

CREATE TABLE IF NOT EXISTS payment_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  order_id TEXT NOT NULL UNIQUE CHECK (length(order_id) <= 50),
  amount INTEGER NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'IDR' CHECK (length(currency) = 3),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'cancelled', 'expired', 'failed', 'refunded', 'partially_refunded')),
  provider_status TEXT CHECK (provider_status IS NULL OR length(provider_status) <= 32),
  requested_payment_method TEXT NOT NULL DEFAULT 'all' CHECK (length(requested_payment_method) <= 32),
  payment_type TEXT CHECK (payment_type IS NULL OR length(payment_type) <= 40),
  transaction_id TEXT CHECK (transaction_id IS NULL OR length(transaction_id) <= 100),
  snap_token TEXT CHECK (snap_token IS NULL OR length(snap_token) <= 255),
  redirect_url TEXT CHECK (redirect_url IS NULL OR length(redirect_url) <= 500),
  expires_at TEXT,
  paid_at TEXT,
  last_checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now'))
);
CREATE INDEX IF NOT EXISTS ix_payment_transactions_booking ON payment_transactions(booking_id, id);
CREATE INDEX IF NOT EXISTS ix_payment_transactions_status ON payment_transactions(status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_transactions_active_booking
  ON payment_transactions(booking_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS guest_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  category TEXT NOT NULL DEFAULT 'other' CHECK (category IN ('service', 'cleanliness', 'room', 'booking', 'payment', 'other')),
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_review', 'responded', 'closed')),
  admin_response TEXT,
  responded_by_admin_id INTEGER REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  responded_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now'))
);
CREATE INDEX IF NOT EXISTS ix_guest_feedback_status_created ON guest_feedback(status, created_at, id);
CREATE INDEX IF NOT EXISTS ix_guest_feedback_user ON guest_feedback(user_id, created_at);

INSERT OR IGNORE INTO schema_migrations(version) VALUES ('0001_d1_initial_schema');
