import { d1Batch, d1Statement, type D1Database, type D1PreparedStatement } from "@/lib/d1";
import { bookingNightCount, isValidIsoDate, MAX_BOOKING_NIGHTS, BOOKING_DURATION_MESSAGE } from "@/lib/booking-validation";

export type ConfirmedBookingInput = {
  userId: number;
  roomId: number;
  checkIn: string;
  checkOut: string;
};

/** Return each occupied night in the half-open interval [checkIn, checkOut). */
export function bookingStayDates(checkIn: string, checkOut: string): string[] {
  const isoDate = /^\d{4}-\d{2}-\d{2}$/;
  if (!isoDate.test(checkIn) || !isoDate.test(checkOut)) throw new Error("Booking dates must use YYYY-MM-DD.");
  const start = new Date(checkIn + "T00:00:00.000Z");
  const end = new Date(checkOut + "T00:00:00.000Z");
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())
    || start.toISOString().slice(0, 10) !== checkIn
    || end.toISOString().slice(0, 10) !== checkOut
    || end <= start) throw new Error("Booking check-out must be a valid date after check-in.");
  if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut)) throw new Error("Booking dates must be valid canonical YYYY-MM-DD dates.");
  if (bookingNightCount(checkIn, checkOut) > MAX_BOOKING_NIGHTS) throw new Error(BOOKING_DURATION_MESSAGE);
  const dates: string[] = [];
  for (let cursor = start.getTime(); cursor < end.getTime(); cursor += 86_400_000) {
    dates.push(new Date(cursor).toISOString().slice(0, 10));
  }
  return dates;
}

/**
 * The booking row and all occupied room-night claims are written in one D1
 * batch. The unique (room_id, stay_date) key is the concurrency guard.
 */
export function buildConfirmedBookingStatements(db: D1Database, input: ConfirmedBookingInput): D1PreparedStatement[] {
  const dates = bookingStayDates(input.checkIn, input.checkOut);
  if (!Number.isSafeInteger(input.userId) || input.userId <= 0
    || !Number.isSafeInteger(input.roomId) || input.roomId <= 0) {
    throw new Error("Booking user and room IDs must be positive safe integers.");
  }
  const booking = d1Statement(
    db,
    "INSERT INTO bookings (user_id, room_id, check_in, check_out, status) VALUES (?, ?, ?, ?, 'confirmed')",
    [input.userId, input.roomId, input.checkIn, input.checkOut],
  );

  // Do not rely on connection-local SQLite rowid state across D1 batch
  // statements. Resolve the row inserted by this batch using its full
  // booking identity instead.
  // One bound JSON array keeps SQL text and parameter count constant even
  // for the maximum stay (D1 limits bound parameters per statement).
  // Migration 0008 already creates claims; the exact-match filter also supports
  // the prior schema during an explicitly coordinated rollout. It never
  // ignores another booking's conflicting room-night.
  const claims = d1Statement(
    db,
    `INSERT INTO booking_night_claims (room_id, stay_date, booking_id)
     SELECT ?, dates.value, target.id
     FROM (SELECT id FROM bookings WHERE user_id = ? AND room_id = ? AND check_in = ? AND check_out = ? AND status = 'confirmed' ORDER BY id DESC LIMIT 1) target
     CROSS JOIN json_each(?) dates
     WHERE NOT EXISTS (
       SELECT 1 FROM booking_night_claims c WHERE c.booking_id = target.id AND c.stay_date = dates.value AND c.room_id = ?
     )`,
    [input.roomId, input.userId, input.roomId, input.checkIn, input.checkOut, JSON.stringify(dates), input.roomId],
  );
  return [booking, claims];
}

export async function createConfirmedBooking(db: D1Database, input: ConfirmedBookingInput): Promise<number> {
  const results = await d1Batch(db, buildConfirmedBookingStatements(db, input));
  const id = results[0]?.meta.last_row_id;
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("D1 did not return a valid booking identifier.");
  return id;
}

/** Cancellation and release of occupied nights are committed atomically. */
export async function cancelConfirmedBooking(db: D1Database, bookingId: number): Promise<boolean> {
  if (!Number.isSafeInteger(bookingId) || bookingId <= 0) throw new Error("Booking ID must be a positive safe integer.");
  const results = await d1Batch(db, [
    d1Statement(db, "UPDATE bookings SET status = 'cancelled' WHERE id = ? AND status = 'confirmed'", [bookingId]),
    d1Statement(
      db,
      "DELETE FROM booking_night_claims WHERE booking_id = ? AND EXISTS (SELECT 1 FROM bookings WHERE id = ? AND status = 'cancelled')",
      [bookingId, bookingId],
    ),
  ]);
  return (results[0]?.meta.changes ?? 0) > 0;
}
