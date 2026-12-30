import { NextResponse } from "next/server";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { isValidIsoDate } from "@/lib/booking-validation";
export async function GET(request: Request) {
  const url = new URL(request.url);
  const checkIn = url.searchParams.get("check_in");
  const checkOut = url.searchParams.get("check_out");
  if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut) || checkOut <= checkIn) {
    return NextResponse.json({ success: false, message: "check_in dan check_out wajib berupa tanggal valid; check_out harus setelah check_in." }, { status: 400 });
  }
  let connection: PoolConnection | undefined;
  try {
    connection = await getPool().getConnection();
    const [rooms] = await connection.execute<RowDataPacket[]>(
      `SELECT r.id, r.name, r.type, r.capacity, r.status
       FROM rooms r
       WHERE r.status = 'available'
         AND NOT EXISTS (
           SELECT 1 FROM bookings b
           WHERE b.room_id = r.id AND b.status = 'confirmed'
             AND b.check_in < ? AND b.check_out > ?
         )
       ORDER BY r.id ASC`,
      [checkOut, checkIn],
    );
    return NextResponse.json({ success: true, check_in: checkIn, check_out: checkOut, rooms });
  } catch (error) {
    console.error("GET /api/availability failed:", error);
    return NextResponse.json({ success: false, message: "Gagal memeriksa ketersediaan kamar." }, { status: 500 });
  } finally { connection?.release(); }
}
