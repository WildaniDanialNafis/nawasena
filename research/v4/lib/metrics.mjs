export function rounded(value, decimals = 3) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function percentile(values, quantile) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const index = Math.max(0, Math.ceil(quantile * sorted.length) - 1);
  return sorted[index];
}

export function compareBookingRows(rows, newBookingIds = new Set()) {
  const byRoom = new Map();
  for (const row of rows.filter((item) => item.status === "confirmed")) {
    if (!byRoom.has(Number(row.room_id))) byRoom.set(Number(row.room_id), []);
    byRoom.get(Number(row.room_id)).push(row);
  }
  const conflictedBookingIds = new Set();
  const conflictedNewBookingIds = new Set();
  const pairs = [];
  for (const [roomId, bookings] of byRoom) {
    bookings.sort((left, right) => String(left.check_in).localeCompare(String(right.check_in)) || Number(left.id) - Number(right.id));
    for (let index = 0; index < bookings.length; index += 1) {
      const first = bookings[index];
      for (let next = index + 1; next < bookings.length && String(bookings[next].check_in) < String(first.check_out); next += 1) {
        const second = bookings[next];
        if (String(first.check_in) < String(second.check_out) && String(second.check_in) < String(first.check_out)) {
          pairs.push({ room_id: roomId, booking_a_id: Number(first.id), booking_b_id: Number(second.id) });
          conflictedBookingIds.add(Number(first.id));
          conflictedBookingIds.add(Number(second.id));
          if (newBookingIds.has(Number(first.id))) conflictedNewBookingIds.add(Number(first.id));
          if (newBookingIds.has(Number(second.id))) conflictedNewBookingIds.add(Number(second.id));
        }
      }
    }
  }
  return { pairs, conflictedBookingIds, conflictedNewBookingIds };
}

export function consistencyPercent({ acceptedCount, matchingPersistedCount, totalBookings, invalidBookings }) {
  const persistence = acceptedCount === 0 ? 100 : matchingPersistedCount / acceptedCount * 100;
  const integrity = totalBookings === 0 ? (acceptedCount === 0 ? 100 : 0) : (totalBookings - invalidBookings) / totalBookings * 100;
  return rounded(Math.max(0, Math.min(100, persistence, integrity)));
}
