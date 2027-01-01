-- D1 booking integrity hardening and foreign-key access paths.
-- Additive migration: existing table definitions and data remain intact.

CREATE INDEX IF NOT EXISTS ix_user_sessions_user_id ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS ix_guest_feedback_responded_by_admin_id ON guest_feedback(responded_by_admin_id);
CREATE INDEX IF NOT EXISTS ix_bookings_room_status_interval ON bookings(room_id, status, check_in, check_out);

-- Enforce canonical calendar dates for every writer, not only API callers.
CREATE TRIGGER IF NOT EXISTS trg_bookings_validate_dates_insert
BEFORE INSERT ON bookings
WHEN length(NEW.check_in) <> 10
  OR NEW.check_in NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
  OR substr(NEW.check_in, 1, 4) < '1000' OR substr(NEW.check_in, 1, 4) > '9999'
  OR date(NEW.check_in, '+0 days') IS NULL OR date(NEW.check_in, '+0 days') <> NEW.check_in
  OR length(NEW.check_out) <> 10
  OR NEW.check_out NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
  OR substr(NEW.check_out, 1, 4) < '1000' OR substr(NEW.check_out, 1, 4) > '9999'
  OR date(NEW.check_out, '+0 days') IS NULL OR date(NEW.check_out, '+0 days') <> NEW.check_out
BEGIN
  SELECT RAISE(ABORT, 'booking dates must be valid canonical YYYY-MM-DD dates');
END;

CREATE TRIGGER IF NOT EXISTS trg_bookings_validate_dates_update
BEFORE UPDATE OF check_in, check_out ON bookings
WHEN length(NEW.check_in) <> 10
  OR NEW.check_in NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
  OR substr(NEW.check_in, 1, 4) < '1000' OR substr(NEW.check_in, 1, 4) > '9999'
  OR date(NEW.check_in, '+0 days') IS NULL OR date(NEW.check_in, '+0 days') <> NEW.check_in
  OR length(NEW.check_out) <> 10
  OR NEW.check_out NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
  OR substr(NEW.check_out, 1, 4) < '1000' OR substr(NEW.check_out, 1, 4) > '9999'
  OR date(NEW.check_out, '+0 days') IS NULL OR date(NEW.check_out, '+0 days') <> NEW.check_out
BEGIN
  SELECT RAISE(ABORT, 'booking dates must be valid canonical YYYY-MM-DD dates');
END;

-- Claims must belong to the referenced confirmed booking, room, and half-open interval.
CREATE TRIGGER IF NOT EXISTS trg_booking_night_claims_validate_insert
BEFORE INSERT ON booking_night_claims
WHEN length(NEW.stay_date) <> 10
  OR date(NEW.stay_date, '+0 days') IS NULL
  OR date(NEW.stay_date, '+0 days') <> NEW.stay_date
  OR NOT EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.id = NEW.booking_id AND b.room_id = NEW.room_id
      AND b.status = 'confirmed'
      AND NEW.stay_date >= b.check_in AND NEW.stay_date < b.check_out
  )
BEGIN
  SELECT RAISE(ABORT, 'room-night claim must match a confirmed booking interval');
END;

CREATE TRIGGER IF NOT EXISTS trg_booking_night_claims_validate_update
BEFORE UPDATE OF room_id, stay_date, booking_id ON booking_night_claims
WHEN length(NEW.stay_date) <> 10
  OR date(NEW.stay_date, '+0 days') IS NULL
  OR date(NEW.stay_date, '+0 days') <> NEW.stay_date
  OR NOT EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.id = NEW.booking_id AND b.room_id = NEW.room_id
      AND b.status = 'confirmed'
      AND NEW.stay_date >= b.check_in AND NEW.stay_date < b.check_out
  )
BEGIN
  SELECT RAISE(ABORT, 'room-night claim must match a confirmed booking interval');
END;

-- Every confirmed-to-cancelled transition releases claims, regardless of caller.
CREATE TRIGGER IF NOT EXISTS trg_bookings_release_claims_on_cancel
AFTER UPDATE OF status ON bookings
WHEN OLD.status = 'confirmed' AND NEW.status = 'cancelled'
BEGIN
  DELETE FROM booking_night_claims WHERE booking_id = NEW.id;
END;

-- Reactivation must create a fresh booking and rebuild claims atomically.
CREATE TRIGGER IF NOT EXISTS trg_bookings_prevent_reactivation
BEFORE UPDATE OF status ON bookings
WHEN OLD.status = 'cancelled' AND NEW.status = 'confirmed'
BEGIN
  SELECT RAISE(ABORT, 'cancelled bookings must be recreated to reacquire room-night claims');
END;

CREATE TRIGGER IF NOT EXISTS trg_bookings_freeze_claimed_interval
BEFORE UPDATE OF room_id, check_in, check_out ON bookings
WHEN OLD.status = 'confirmed'
  AND (NEW.room_id <> OLD.room_id OR NEW.check_in <> OLD.check_in OR NEW.check_out <> OLD.check_out)
  AND EXISTS (SELECT 1 FROM booking_night_claims WHERE booking_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'confirmed booking interval cannot change while room-night claims exist');
END;

INSERT OR IGNORE INTO schema_migrations(version)
VALUES ('0003_booking_integrity_and_fk_indexes');
