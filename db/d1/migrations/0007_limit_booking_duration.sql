-- Keep existing reservations intact; enforce the limit on new or changed intervals.
-- Must match MAX_BOOKING_NIGHTS in lib/booking-validation.ts.
CREATE TRIGGER IF NOT EXISTS trg_bookings_limit_duration_insert
BEFORE INSERT ON bookings
WHEN julianday(NEW.check_out) - julianday(NEW.check_in) > 365
BEGIN
  SELECT RAISE(ABORT, 'booking duration exceeds 365 nights');
END;

CREATE TRIGGER IF NOT EXISTS trg_bookings_limit_duration_update
BEFORE UPDATE OF check_in, check_out ON bookings
WHEN (NEW.check_in <> OLD.check_in OR NEW.check_out <> OLD.check_out)
  AND julianday(NEW.check_out) - julianday(NEW.check_in) > 365
BEGIN
  SELECT RAISE(ABORT, 'booking duration exceeds 365 nights');
END;

INSERT OR IGNORE INTO schema_migrations(version)
VALUES ('0007_limit_booking_duration');
