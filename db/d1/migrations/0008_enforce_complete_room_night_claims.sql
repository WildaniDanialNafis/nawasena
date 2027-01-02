-- Complete room-night claims for every confirmed booking, regardless of writer.
-- Apply as one atomic migration. Existing overlap/invalid claims fail closed;
-- never delete or cancel a historical reservation to make the migration pass.
CREATE TABLE _migration_0008_guard (
  ok INTEGER NOT NULL CHECK (ok = 1)
);

INSERT INTO _migration_0008_guard(ok)
SELECT CASE WHEN EXISTS (
  SELECT 1 FROM bookings a JOIN bookings b ON a.room_id = b.room_id AND a.id < b.id
  WHERE a.status = 'confirmed' AND b.status = 'confirmed'
    AND a.check_in < b.check_out AND b.check_in < a.check_out
) OR EXISTS (
  SELECT 1 FROM bookings b WHERE b.status = 'confirmed' AND (
    length(b.check_in) <> 10 OR length(b.check_out) <> 10
    OR b.check_in NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    OR b.check_out NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    OR substr(b.check_in,1,4) < '1000' OR substr(b.check_out,1,4) < '1000'
    OR date(b.check_in,'+0 days') IS NULL OR date(b.check_out,'+0 days') IS NULL
    OR date(b.check_in,'+0 days') <> b.check_in OR date(b.check_out,'+0 days') <> b.check_out
    OR b.check_in >= b.check_out
  )
) OR EXISTS (
  SELECT 1 FROM booking_night_claims c LEFT JOIN bookings b ON b.id = c.booking_id
  WHERE b.id IS NULL OR b.status <> 'confirmed' OR b.room_id <> c.room_id
    OR c.stay_date < b.check_in OR c.stay_date >= b.check_out
    OR date(c.stay_date,'+0 days') IS NULL OR date(c.stay_date,'+0 days') <> c.stay_date
) THEN 0 ELSE 1 END;

-- Preserve correct existing claims and fill only missing nights.
WITH RECURSIVE nights(booking_id, room_id, stay_date, check_out) AS (
  SELECT id, room_id, check_in, check_out FROM bookings WHERE status = 'confirmed'
  UNION ALL
  SELECT booking_id, room_id, date(stay_date,'+1 day'), check_out FROM nights
  WHERE date(stay_date,'+1 day') < check_out
)
INSERT INTO booking_night_claims(room_id, stay_date, booking_id)
SELECT n.room_id, n.stay_date, n.booking_id FROM nights n
WHERE NOT EXISTS (
  SELECT 1 FROM booking_night_claims c
  WHERE c.booking_id = n.booking_id AND c.room_id = n.room_id AND c.stay_date = n.stay_date
);

INSERT INTO _migration_0008_guard(ok)
SELECT CASE WHEN EXISTS (
  SELECT 1 FROM bookings b WHERE b.status = 'confirmed'
    AND (SELECT COUNT(*) FROM booking_night_claims c WHERE c.booking_id = b.id)
      <> julianday(b.check_out) - julianday(b.check_in)
) THEN 0 ELSE 1 END;

DROP TABLE _migration_0008_guard;

-- Prevent REPLACE from removing an existing booking (and its claims).
CREATE TRIGGER IF NOT EXISTS trg_bookings_prevent_replace
BEFORE INSERT ON bookings
WHEN EXISTS (SELECT 1 FROM bookings WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'booking identifier already exists');
END;

CREATE TRIGGER IF NOT EXISTS trg_bookings_freeze_id
BEFORE UPDATE OF id ON bookings
WHEN NEW.id <> OLD.id
BEGIN
  SELECT RAISE(ABORT, 'booking identifier cannot change');
END;

-- Explicit RAISE avoids outer INSERT OR IGNORE/REPLACE overriding conflict
-- handling inside the trigger. The unique room-night key remains the guard.
CREATE TRIGGER IF NOT EXISTS trg_bookings_claim_all_nights
AFTER INSERT ON bookings
WHEN NEW.status = 'confirmed'
BEGIN
  SELECT RAISE(ABORT, 'UNIQUE constraint failed: booking_night_claims.room_id, booking_night_claims.stay_date')
  WHERE EXISTS (
    SELECT 1 FROM booking_night_claims c
    WHERE c.room_id = NEW.room_id AND c.stay_date >= NEW.check_in AND c.stay_date < NEW.check_out
  );
  INSERT INTO booking_night_claims(room_id, stay_date, booking_id)
  SELECT NEW.room_id, stay_date, NEW.id FROM (
    WITH RECURSIVE nights(stay_date) AS (
      SELECT NEW.check_in
      UNION ALL
      SELECT date(stay_date,'+1 day') FROM nights WHERE date(stay_date,'+1 day') < NEW.check_out
    )
    SELECT stay_date FROM nights
  );
  SELECT RAISE(ABORT, 'confirmed booking must claim every occupied night')
  WHERE (SELECT COUNT(*) FROM booking_night_claims c WHERE c.booking_id = NEW.id)
    <> julianday(NEW.check_out) - julianday(NEW.check_in);
END;

-- A direct delete cannot release a confirmed booking's claims. Existing
-- cancellation and FK cascade remain valid because the parent is cancelled
-- or deleted before the dependent rows are removed.
CREATE TRIGGER IF NOT EXISTS trg_claims_protect_confirmed_delete
BEFORE DELETE ON booking_night_claims
WHEN EXISTS (SELECT 1 FROM bookings WHERE id = OLD.booking_id AND status = 'confirmed')
BEGIN
  SELECT RAISE(ABORT, 'cannot delete a confirmed booking room-night claim');
END;

CREATE TRIGGER IF NOT EXISTS trg_claims_protect_confirmed_update
BEFORE UPDATE OF booking_id, room_id, stay_date ON booking_night_claims
WHEN (NEW.booking_id <> OLD.booking_id OR NEW.room_id <> OLD.room_id OR NEW.stay_date <> OLD.stay_date)
 AND EXISTS (SELECT 1 FROM bookings WHERE id = OLD.booking_id AND status = 'confirmed')
BEGIN
  SELECT RAISE(ABORT, 'cannot change a confirmed booking room-night claim');
END;

INSERT OR IGNORE INTO schema_migrations(version) VALUES ('0008_enforce_complete_room_night_claims');
