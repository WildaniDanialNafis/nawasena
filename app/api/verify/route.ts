import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";

function percent(value: number): number {
  return Math.round(value * 100) / 100;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const acceptedParameter = url.searchParams.get("accepted");
  let acceptedDenominator: number | undefined;

  // The load runner passes the number of HTTP 201 responses so the API uses
  // the experiment's denominator, rather than including the seed rows.
  if (acceptedParameter !== null) {
    acceptedDenominator = Number(acceptedParameter);
    if (!Number.isSafeInteger(acceptedDenominator) || acceptedDenominator < 0) {
      return NextResponse.json(
        { success: false, message: "Parameter accepted harus bilangan bulat >= 0." },
        { status: 400 },
      );
    }
  }

  let connection;
  try {
    connection = await getPool().getConnection();

    // Exact pairwise half-open interval check: [check_in, check_out).
    const [pairs] = await connection.execute<RowDataPacket[]>(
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
    const [countRows] = await connection.execute<RowDataPacket[]>(
      "SELECT COUNT(*) AS confirmed_count FROM bookings WHERE status = 'confirmed'",
    );

    // Integrity is deliberately measured separately from interval overlap:
    // s0/s1 are expected to violate the no-overlap business rule, but their
    // rows can still be persisted faithfully and satisfy relational integrity.
    const [integrityRows] = await connection.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS total_count,
              COALESCE(SUM(CASE
                WHEN b.check_out <= b.check_in OR u.id IS NULL OR r.id IS NULL
                THEN 1 ELSE 0 END), 0) AS invalid_count
       FROM bookings b
       LEFT JOIN users u ON u.id = b.user_id
       LEFT JOIN rooms r ON r.id = b.room_id`,
    );

    const problemBookingIds = new Set<number>();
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

    return NextResponse.json({
      success: true,
      conflict_pairs: pairs.length,
      problem_booking_count: problemCount,
      confirmed_booking_count: confirmedCount,
      double_booking_denominator: denominator,
      double_booking_rate_percent: doubleBookingRate,
      // Independent relational/date integrity metric; does not reuse overlap rate.
      consistency_percent: consistency,
      total_booking_count: totalBookingCount,
      invalid_booking_count: invalidBookingCount,
      sample_pairs: pairs.slice(0, 100).map((pair) => ({
        booking_a_id: Number(pair.booking_a_id),
        booking_b_id: Number(pair.booking_b_id),
      })),
      sample_pairs_truncated: pairs.length > 100,
    });
  } catch (error) {
    console.error("GET /api/verify failed:", error);
    return NextResponse.json(
      { success: false, message: "Gagal memverifikasi konsistensi pemesanan." },
      { status: 500 },
    );
  } finally {
    connection?.release();
  }
}
