function toIsoDate(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(isoDate, amount) {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return toIsoDate(date);
}

function makeRandom(seed = 0x5eed1234) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/** Build the same seed dataset for a given base date. Random choices use a fixed seed. */
export function buildSeedData(baseDate = new Date()) {
  const base = toIsoDate(new Date(Date.UTC(
    baseDate.getUTCFullYear(),
    baseDate.getUTCMonth(),
    baseDate.getUTCDate(),
  )));
  const random = makeRandom();
  const rooms = [
    { id: 1, name: "Kamar 101", type: "Standard", capacity: 2, status: "available" },
    { id: 2, name: "Kamar 201", type: "Deluxe", capacity: 2, status: "available" },
    { id: 3, name: "Kamar 301", type: "Suite", capacity: 2, status: "available" },
    { id: 4, name: "Kamar 401", type: "Family", capacity: 4, status: "available" },
    { id: 5, name: "Kamar 501", type: "Executive", capacity: 3, status: "available" },
  ];
  const users = Array.from({ length: 50 }, (_, index) => ({
    id: index + 1,
    name: `Pengguna Uji ${String(index + 1).padStart(2, "0")}`,
    email: `pengguna${String(index + 1).padStart(2, "0")}@example.test`,
  }));
  const bookings = [];

  for (const room of rooms) {
    // Seven confirmed reservations are non-overlapping, but leave gaps in the 30-day window.
    let durations;
    do {
      durations = Array.from({ length: 7 }, () => 1 + Math.floor(random() * 4));
    } while (durations.reduce((sum, duration) => sum + duration, 0) > 24);

    let cursor = 0;
    const confirmedForRoom = [];
    for (let index = 0; index < durations.length; index += 1) {
      const duration = durations[index];
      const booking = {
        user_id: ((room.id - 1) * 7 + index) % users.length + 1,
        room_id: room.id,
        check_in: addDays(base, cursor),
        check_out: addDays(base, cursor + duration),
        status: "confirmed",
      };
      confirmedForRoom.push(booking);
      bookings.push(booking);
      cursor += duration + 1; // One free night between confirmed reservations.
    }

    // The 30% synthetic contenders would overlap these bookings; keep them cancelled so
    // the reset baseline itself is consistent and s2 can be measured from zero conflicts.
    for (let index = 0; index < 3; index += 1) {
      const target = confirmedForRoom[Math.floor(random() * confirmedForRoom.length)];
      bookings.push({
        user_id: 36 + (room.id - 1) * 3 + index,
        room_id: room.id,
        check_in: target.check_in,
        check_out: target.check_out,
        status: "cancelled",
      });
    }
  }

  const identifiedBookings = bookings.map((booking, index) => ({ id: index + 1, ...booking }));
  return {
    base_date: base,
    window_end: addDays(base, 30),
    rooms,
    users,
    bookings: identifiedBookings,
    confirmed_count: identifiedBookings.filter((booking) => booking.status === "confirmed").length,
    cancelled_overlap_candidates: identifiedBookings.filter((booking) => booking.status === "cancelled").length,
  };
}

/** Replace bookings and reload deterministic fixtures in one transaction. */
function configuredBaseDate() {
  const configured = process.env.SEED_BASE_DATE;
  if (!configured) return new Date();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(configured)) {
    throw new Error("SEED_BASE_DATE harus berformat YYYY-MM-DD.");
  }
  const parsed = new Date(`${configured}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || toIsoDate(parsed) !== configured) {
    throw new Error("SEED_BASE_DATE bukan tanggal kalender yang valid.");
  }
  return parsed;
}

export async function rebuildSeedData(connection, { baseDate = configuredBaseDate() } = {}) {
  const seed = buildSeedData(baseDate);
  await connection.beginTransaction();

  try {
    await connection.execute("DELETE FROM bookings");

    for (const room of seed.rooms) {
      await connection.execute(
        `INSERT INTO rooms (id, name, \`type\`, capacity, status)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), \`type\` = VALUES(\`type\`), capacity = VALUES(capacity), status = VALUES(status)`,
        [room.id, room.name, room.type, room.capacity, room.status],
      );
    }

    for (const user of seed.users) {
      await connection.execute(
        `INSERT INTO users (id, name, email) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), email = VALUES(email)`,
        [user.id, user.name, user.email],
      );
    }

    for (const booking of seed.bookings) {
      await connection.execute(
        `INSERT INTO bookings (id, user_id, room_id, check_in, check_out, status)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [booking.id, booking.user_id, booking.room_id, booking.check_in, booking.check_out, booking.status],
      );
    }

    await connection.commit();
    // Explicit fixture IDs make every reset start from the same logical rows and IDs.
    // This DDL is intentionally after COMMIT because ALTER TABLE implicitly commits.
    await connection.query("ALTER TABLE bookings AUTO_INCREMENT = 51");
    return {
      base_date: seed.base_date,
      window_end: seed.window_end,
      rooms: seed.rooms.length,
      users: seed.users.length,
      bookings: seed.bookings.length,
      confirmed: seed.confirmed_count,
      cancelled_overlap_candidates: seed.cancelled_overlap_candidates,
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  }
}
