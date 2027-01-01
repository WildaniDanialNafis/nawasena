let pool;

async function getPool() {
  if (!pool) {
    const { createStandalonePool } = await import("../../scripts/db-config.mjs");
    pool ??= createStandalonePool();
  }
  return pool;
}

function percent(value) {
  return Math.round(value * 100) / 100;
}

/**
 * The MySQL verifier is retained only for the isolated Research V4 process.
 * Both an explicit runner opt-in and a loopback request origin are required.
 * This guard executes before importing/using a connection at request time.
 */
function isLocalResearchRequest(request) {
  if (process.env.NAWASENA_RESEARCH_MODE !== "true") return false;
  if (process.env.NAWASENA_ALLOW_REMOTE_RESEARCH === "true") return false;
  if (process.env.DB_NAME !== "hotel_booking_research_v4") return false;
  if (!["localhost", "127.0.0.1", "::1"].includes(process.env.DB_HOST || "127.0.0.1")) return false;

  const hostname = new URL(request.url).hostname;
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export async function GET(request, researchPool) {
  if (!isLocalResearchRequest(request)) {
    return Response.json(
      { success: false, message: "Endpoint verifikasi hanya tersedia untuk Research V4 lokal." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const url = new URL(request.url);
  const acceptedParameter = url.searchParams.get("accepted");
  let acceptedDenominator;

  // The load runner passes the number of HTTP 201 responses so the API uses
  // the experiment's denominator, rather than including the seed rows.
  if (acceptedParameter !== null) {
    acceptedDenominator = Number(acceptedParameter);
    if (!Number.isSafeInteger(acceptedDenominator) || acceptedDenominator < 0) {
      return Response.json(
        { success: false, message: "Parameter accepted harus bilangan bulat >= 0." },
        { status: 400 },
      );
    }
  }

  let connection;
  try {
    // Load the legacy MySQL adapter only after the local-only guard has passed.
    connection = await (researchPool ?? await getPool()).getConnection();
    const [databaseRows] = await connection.execute("SELECT DATABASE() AS name");
    if (databaseRows[0]?.name !== "hotel_booking_research_v4") {
      throw new Error("Connected database did not match the isolated research database.");
    }

    // Exact pairwise half-open interval check: [check_in, check_out).
    const [pairs] = await connection.execute(
      `SELECT a.id AS booking_a_id, b.id AS booking_b_id
       FROM bookings a
       JOIN bookings b
         ON a.room_id = b.room_id
        AND a.id < b.id
       WHERE a.status = 'confirmed'
         AND b.status = 'confirmed'
         AND a.check_in < b.check_out
         AND b.check_in < a.check_out`,
    );
    const [countRows] = await connection.execute(
      "SELECT COUNT(*) AS confirmed_count FROM bookings WHERE status = 'confirmed'",
    );
    const [integrityRows] = await connection.execute(
      `SELECT COUNT(*) AS total_count,
              COALESCE(SUM(CASE
                WHEN b.check_out <= b.check_in OR u.id IS NULL OR r.id IS NULL
                THEN 1 ELSE 0 END), 0) AS invalid_count
       FROM bookings b
       LEFT JOIN users u ON u.id = b.user_id
       LEFT JOIN rooms r ON r.id = b.room_id`,
    );

    const problemBookingIds = new Set();
    for (const pair of pairs) {
      problemBookingIds.add(Number(pair.booking_a_id));
      problemBookingIds.add(Number(pair.booking_b_id));
    }

    const confirmedCount = Number(countRows[0]?.confirmed_count ?? 0);
    const problemCount = problemBookingIds.size;
    const denominator = acceptedDenominator ?? confirmedCount;
    const doubleBookingRate = denominator === 0
      ? 0
      : percent((problemCount / denominator) * 100);

    const totalBookingCount = Number(integrityRows[0]?.total_count ?? 0);
    const invalidBookingCount = Number(integrityRows[0]?.invalid_count ?? 0);
    const consistency = totalBookingCount === 0
      ? 100
      : percent(((totalBookingCount - invalidBookingCount) / totalBookingCount) * 100);

    return Response.json({
      success: true,
      conflict_pairs: pairs.length,
      problem_booking_count: problemCount,
      confirmed_booking_count: confirmedCount,
      double_booking_denominator: denominator,
      double_booking_rate_percent: doubleBookingRate,
      consistency_percent: consistency,
      total_booking_count: totalBookingCount,
      invalid_booking_count: invalidBookingCount,
      sample_pairs: pairs.slice(0, 100).map((pair) => ({
        booking_a_id: Number(pair.booking_a_id),
        booking_b_id: Number(pair.booking_b_id),
      })),
      sample_pairs_truncated: pairs.length > 100,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("GET /api/verify failed:", error);
    return Response.json(
      { success: false, message: "Gagal memverifikasi konsistensi pemesanan." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  } finally {
    connection?.release();
  }
}
