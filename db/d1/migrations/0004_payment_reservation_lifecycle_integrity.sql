-- Payment and reservation lifecycle integrity.
-- Provider cancellation/expiry ends an attempt, not the reservation: guests may retry.
-- Administrative cancellation is blocked while paid or partially refunded funds exist.

CREATE TRIGGER IF NOT EXISTS trg_payment_requires_confirmed_booking_insert
BEFORE INSERT ON payment_transactions
WHEN NOT EXISTS (SELECT 1 FROM bookings b WHERE b.id = NEW.booking_id AND b.status = 'confirmed')
BEGIN
  SELECT RAISE(ABORT, 'payment can only be created for a confirmed booking');
END;

CREATE TRIGGER IF NOT EXISTS trg_payment_paid_requires_confirmed_booking
BEFORE UPDATE OF status ON payment_transactions
WHEN NEW.status = 'paid' AND OLD.status <> 'paid'
  AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.id = NEW.booking_id AND b.status = 'confirmed')
BEGIN
  SELECT RAISE(ABORT, 'payment cannot become paid for a cancelled booking');
END;

CREATE TRIGGER IF NOT EXISTS trg_booking_cancel_requires_refund_resolution
BEFORE UPDATE OF status ON bookings
WHEN OLD.status = 'confirmed' AND NEW.status = 'cancelled'
  AND EXISTS (SELECT 1 FROM payment_transactions p WHERE p.booking_id = OLD.id AND p.status IN ('paid', 'partially_refunded'))
BEGIN
  SELECT RAISE(ABORT, 'booking cancellation requires refund resolution for paid or partially refunded payments');
END;

CREATE TRIGGER IF NOT EXISTS trg_booking_cancel_closes_pending_payments
AFTER UPDATE OF status ON bookings
WHEN OLD.status = 'confirmed' AND NEW.status = 'cancelled'
BEGIN
  UPDATE payment_transactions
  SET status = 'cancelled',
      provider_status = CASE WHEN provider_status LIKE 'local_simulation_%' THEN 'local_simulation_booking_cancelled' ELSE 'booking_cancelled' END,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE booking_id = NEW.id AND status = 'pending';
END;

INSERT OR IGNORE INTO schema_migrations(version) VALUES ('0004_payment_reservation_lifecycle_integrity');
