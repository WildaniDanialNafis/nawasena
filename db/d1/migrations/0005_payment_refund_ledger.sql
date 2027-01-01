-- Provider-authoritative refund totals and idempotent per-attempt refund evidence.
-- Legacy partial-refund totals remain unknown until the next provider reconciliation.
ALTER TABLE payment_transactions ADD COLUMN refund_amount INTEGER DEFAULT 0
  CHECK (refund_amount IS NULL OR (refund_amount >= 0 AND refund_amount <= amount));
ALTER TABLE payment_transactions ADD COLUMN refund_checked_at TEXT;
UPDATE payment_transactions SET refund_amount = NULL WHERE status = 'partially_refunded';
UPDATE payment_transactions SET refund_amount = amount WHERE status = 'refunded';

CREATE TABLE IF NOT EXISTS payment_refund_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id INTEGER NOT NULL REFERENCES payment_transactions(id) ON UPDATE CASCADE ON DELETE CASCADE,
  provider_refund_key TEXT NOT NULL CHECK (length(provider_refund_key) = 64),
  amount INTEGER CHECK (amount IS NULL OR amount > 0),
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(payment_id, provider_refund_key)
);
CREATE INDEX IF NOT EXISTS ix_payment_refund_events_payment ON payment_refund_events(payment_id, id);

CREATE TRIGGER IF NOT EXISTS trg_payment_refund_amount_monotonic
BEFORE UPDATE OF refund_amount ON payment_transactions
WHEN OLD.refund_amount IS NOT NULL AND NEW.refund_amount < OLD.refund_amount
BEGIN
  SELECT RAISE(ABORT, 'payment refund amount cannot decrease');
END;

CREATE TRIGGER IF NOT EXISTS trg_payment_refund_event_within_gross
BEFORE INSERT ON payment_refund_events
WHEN NEW.amount IS NOT NULL AND NEW.amount > (SELECT amount FROM payment_transactions WHERE id = NEW.payment_id)
BEGIN
  SELECT RAISE(ABORT, 'refund event amount exceeds payment amount');
END;

INSERT OR IGNORE INTO schema_migrations(version) VALUES ('0005_payment_refund_ledger');
