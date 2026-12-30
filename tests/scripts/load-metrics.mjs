/** Round metrics consistently for CSV output. */
export function rounded(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * Calculate the share of accepted test bookings involved in at least one
 * confirmed overlap. `problemBookingCount` is a unique-booking count, not a
 * pair count; pair count remains a separate metric.
 */
export function doubleBookingRate(problemBookingCount, acceptedCount) {
  if (acceptedCount <= 0) return 0;
  return rounded((problemBookingCount / acceptedCount) * 100);
}

/**
 * Independent consistency measure: exact persistence of HTTP-201 bookings,
 * capped by a direct database integrity scan (orphan FKs / invalid dates).
 */
export function dataConsistencyPercent({ acceptedCount, matchingPersistedCount, totalBookings, invalidBookings }) {
  const persistencePercent = acceptedCount <= 0
    ? 100
    : (matchingPersistedCount / acceptedCount) * 100;
  const integrityPercent = totalBookings <= 0
    ? (acceptedCount === 0 ? 100 : 0)
    : ((totalBookings - invalidBookings) / totalBookings) * 100;
  return rounded(Math.max(0, Math.min(100, persistencePercent, integrityPercent)));
}

/** Check every HTTP 201 response against the actual row persisted in MySQL. */
export async function inspectDatabase(pool, responses) {
  const accepted = responses.filter((item) => item.status === 201);
  const withIds = accepted.filter((item) => Number.isSafeInteger(Number(item.json?.booking_id)) && Number(item.json.booking_id) > 0);
  const uniqueIds = [...new Set(withIds.map((item) => Number(item.json.booking_id)))];
  const persistedById = new Map();

  if (uniqueIds.length > 0) {
    const placeholders = uniqueIds.map(() => "?").join(", ");
    const [rows] = await pool.execute(
      `SELECT id, user_id, room_id,
              DATE_FORMAT(check_in, '%Y-%m-%d') AS check_in,
              DATE_FORMAT(check_out, '%Y-%m-%d') AS check_out,
              status
       FROM bookings
       WHERE id IN (${placeholders})`,
      uniqueIds,
    );
    for (const row of rows) persistedById.set(Number(row.id), row);
  }

  const idCounts = new Map();
  for (const item of withIds) {
    const id = Number(item.json.booking_id);
    idCounts.set(id, (idCounts.get(id) || 0) + 1);
  }
  const matches = withIds.filter((item) => {
    const id = Number(item.json.booking_id);
    const row = persistedById.get(id);
    // One persisted row cannot validate two separate successful responses.
    return idCounts.get(id) === 1
      && row
      && row.status === "confirmed"
      && Number(row.user_id) === Number(item.body.user_id)
      && Number(row.room_id) === Number(item.body.room_id)
      && row.check_in === item.body.check_in
      && row.check_out === item.body.check_out;
  }).length;

  const [integrityRows] = await pool.execute(
    `SELECT COUNT(*) AS total_count,
            COALESCE(SUM(CASE
              WHEN b.check_out <= b.check_in OR u.id IS NULL OR r.id IS NULL
              THEN 1 ELSE 0 END), 0) AS invalid_count
     FROM bookings b
     LEFT JOIN users u ON u.id = b.user_id
     LEFT JOIN rooms r ON r.id = b.room_id`,
  );
  const totalBookings = Number(integrityRows[0]?.total_count ?? 0);
  const invalidBookings = Number(integrityRows[0]?.invalid_count ?? 0);

  return {
    acceptedCount: accepted.length,
    matchingPersistedCount: matches,
    totalBookings,
    invalidBookings,
    consistencyPercent: dataConsistencyPercent({
      acceptedCount: accepted.length,
      matchingPersistedCount: matches,
      totalBookings,
      invalidBookings,
    }),
  };
}
