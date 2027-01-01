import { NextResponse } from "next/server";
import { d1All, d1First } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";

type ConflictPair = { booking_a_id: number; booking_b_id: number };
type Counts = { confirmed_count: number; total_count: number; invalid_count: number };
type Room = { id: number; name: string; type: string; capacity: number; status: string };
type Reservation = {
  id: number;
  user_id: number;
  guest_name: string;
  room_id: number;
  room_name: string;
  room_type: string;
  capacity: number;
  check_in: string;
  check_out: string;
  status: string;
  created_at: string;
};

export async function GET(request: Request) {
  void request.url;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) {
      return NextResponse.json(
        { success: false, message: "Silakan masuk untuk melihat panel penelitian." },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (!adminHasPermission(admin, "research.view")) {
      return NextResponse.json(
        { success: false, message: "Akun ini tidak memiliki permission research.view." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }

    const db = await getRequestD1();
    const [pairs, counts, rooms, reservations] = await Promise.all([
      d1All<ConflictPair>(
        db,
        `SELECT a.id AS booking_a_id, b.id AS booking_b_id
         FROM bookings a
         INNER JOIN bookings b ON a.room_id = b.room_id AND a.id < b.id
         WHERE a.status = 'confirmed' AND b.status = 'confirmed'
           AND a.check_in < b.check_out AND b.check_in < a.check_out
         ORDER BY a.id ASC, b.id ASC`,
      ),
      d1First<Counts>(
        db,
        `SELECT
           (SELECT COUNT(*) FROM bookings WHERE status = 'confirmed') AS confirmed_count,
           (SELECT COUNT(*) FROM bookings) AS total_count,
           (SELECT COALESCE(SUM(CASE
             WHEN b.check_out <= b.check_in OR u.id IS NULL OR r.id IS NULL
             THEN 1 ELSE 0 END), 0)
            FROM bookings b
            LEFT JOIN users u ON u.id = b.user_id
            LEFT JOIN rooms r ON r.id = b.room_id) AS invalid_count`,
      ),
      d1All<Room>(
        db,
        "SELECT id, name, type, capacity, status FROM rooms ORDER BY id ASC",
      ),
      d1All<Reservation>(
        db,
        `SELECT b.id, b.user_id, u.name AS guest_name, b.room_id,
                r.name AS room_name, r.type AS room_type, r.capacity,
                substr(b.check_in, 1, 10) AS check_in,
                substr(b.check_out, 1, 10) AS check_out,
                b.status,
                replace(substr(b.created_at, 1, 19), ' ', 'T') AS created_at
         FROM bookings b
         INNER JOIN users u ON u.id = b.user_id
         INNER JOIN rooms r ON r.id = b.room_id
         ORDER BY b.created_at DESC, b.id DESC
         LIMIT 200`,
      ),
    ]);

    const problemIds = new Set<number>();
    for (const pair of pairs) {
      problemIds.add(Number(pair.booking_a_id));
      problemIds.add(Number(pair.booking_b_id));
    }
    const confirmed = Number(counts?.confirmed_count ?? 0);
    const total = Number(counts?.total_count ?? 0);
    const invalid = Number(counts?.invalid_count ?? 0);
    const percent = (value: number) => Math.round(value * 100) / 100;
    const verification = {
      success: true,
      conflict_pairs: pairs.length,
      problem_booking_count: problemIds.size,
      confirmed_booking_count: confirmed,
      double_booking_denominator: confirmed,
      double_booking_rate_percent: confirmed ? percent(problemIds.size / confirmed * 100) : 0,
      consistency_percent: total ? percent((total - invalid) / total * 100) : 100,
      total_booking_count: total,
      invalid_booking_count: invalid,
      sample_pairs: pairs.slice(0, 100).map((pair) => ({
        booking_a_id: Number(pair.booking_a_id),
        booking_b_id: Number(pair.booking_b_id),
      })),
      sample_pairs_truncated: pairs.length > 100,
    };

    return NextResponse.json(
      { success: true, verification, rooms, reservations },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("GET /api/admin/research failed:", error);
    return NextResponse.json(
      { success: false, message: "Data penelitian belum dapat dimuat." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
