-- Enforce one confirmed booking per room-night.
-- A booking occupies [check_in, check_out): check_out itself is not claimed.
-- D1 batch writes insert the booking and all claims atomically. The primary key
-- is the concurrency invariant; overlapping writes cannot both commit.

CREATE TABLE IF NOT EXISTS booking_night_claims (
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  stay_date TEXT NOT NULL CHECK (
    length(stay_date) = 10
    AND stay_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    AND date(stay_date) = stay_date
  ),
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON UPDATE CASCADE ON DELETE CASCADE,
  PRIMARY KEY (room_id, stay_date),
  UNIQUE (booking_id, stay_date)
);

CREATE INDEX IF NOT EXISTS ix_booking_night_claims_booking ON booking_night_claims(booking_id);

-- Existing overlapping confirmed bookings intentionally fail this migration.
WITH RECURSIVE occupied_nights(booking_id, room_id, stay_date, check_out) AS (
  SELECT id, room_id, check_in, check_out FROM bookings WHERE status = 'confirmed'
  UNION ALL
  SELECT booking_id, room_id, date(stay_date, '+1 day'), check_out
  FROM occupied_nights
  WHERE date(stay_date, '+1 day') < check_out
)
INSERT INTO booking_night_claims(room_id, stay_date, booking_id)
SELECT room_id, stay_date, booking_id FROM occupied_nights;
