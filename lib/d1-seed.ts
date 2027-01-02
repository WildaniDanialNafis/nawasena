import { d1Batch, d1Statement, type D1Database } from "@/lib/d1";
import { buildSeedData } from "@/lib/seed-data.mjs";
import { bookingStayDates } from "@/lib/d1-booking";

function configuredBaseDate(): Date {
  const configured = process.env.SEED_BASE_DATE;
  if (!configured) return new Date();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(configured)) {
    throw new Error("SEED_BASE_DATE harus berformat YYYY-MM-DD.");
  }
  const parsed = new Date(`${configured}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== configured) {
    throw new Error("SEED_BASE_DATE bukan tanggal kalender yang valid.");
  }
  return parsed;
}

/** Rebuild only deterministic demo data; the whole reset is one atomic D1 batch. */
export async function rebuildD1SeedData(db: D1Database) {
  const seed = buildSeedData(configuredBaseDate());
  // Explicit fixture IDs let the claims refer to the exact booking without rowid state.
  const claims = seed.bookings.flatMap((booking) => booking.status === "confirmed"
    ? bookingStayDates(booking.check_in, booking.check_out).map((stayDate) => [booking.room_id, stayDate, booking.id])
    : []);
  const statements = [
    d1Statement(db, "DELETE FROM guest_feedback"),
    d1Statement(db, "DELETE FROM payment_transactions"),
    // Deleting bookings cascades their claims; never remove claims from a live confirmed row.
    d1Statement(db, "DELETE FROM bookings"),
    ...seed.rooms.map((room) => d1Statement(
      db,
      `INSERT INTO rooms (id, name, type, capacity, status) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, type=excluded.type, capacity=excluded.capacity, status=excluded.status`,
      [room.id, room.name, room.type, room.capacity, room.status],
    )),
    ...seed.users.map((user) => d1Statement(
      db,
      `INSERT INTO users (id, name, email) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, email=excluded.email`,
      [user.id, user.name, user.email],
    )),
    ...seed.bookings.map((booking) => d1Statement(
      db,
      "INSERT INTO bookings (id, user_id, room_id, check_in, check_out, status) VALUES (?, ?, ?, ?, ?, ?)",
      [booking.id, booking.user_id, booking.room_id, booking.check_in, booking.check_out, booking.status],
    )),
    // One parameter, independent of the number of occupied nights. The same D1
    // transaction restores bookings and claims or rolls back the entire reset.
    d1Statement(db, `INSERT INTO booking_night_claims (room_id, stay_date, booking_id)
      SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]')
      FROM json_each(?) AS fixture
      WHERE NOT EXISTS (
        SELECT 1 FROM booking_night_claims c WHERE c.room_id = json_extract(fixture.value, '$[0]')
          AND c.stay_date = json_extract(fixture.value, '$[1]') AND c.booking_id = json_extract(fixture.value, '$[2]')
      )`, [JSON.stringify(claims)]),
  ];
  await d1Batch(db, statements);
  return {
    base_date: seed.base_date,
    window_end: seed.window_end,
    rooms: seed.rooms.length,
    users: seed.users.length,
    bookings: seed.bookings.length,
    confirmed: seed.confirmed_count,
    cancelled_overlap_candidates: seed.cancelled_overlap_candidates,
  };
}
