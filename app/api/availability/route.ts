import { NextResponse } from "next/server";
import { d1All } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";
import { isValidIsoDate, bookingNightCount, MAX_BOOKING_NIGHTS, BOOKING_DURATION_MESSAGE } from "@/lib/booking-validation";

type AvailableRoom = { id: number; name: string; type: string; capacity: number; status: string };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const checkIn = url.searchParams.get("check_in");
  const checkOut = url.searchParams.get("check_out");
  if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut) || checkOut <= checkIn) {
    return NextResponse.json({ success: false, message: "check_in dan check_out wajib berupa tanggal valid; check_out harus setelah check_in." }, { status: 400 });
  }

  if (bookingNightCount(checkIn, checkOut) > MAX_BOOKING_NIGHTS) {
    return NextResponse.json({ success: false, message: BOOKING_DURATION_MESSAGE }, { status: 400 });
  }

  try {
    const rooms = await d1All<AvailableRoom>(
      await getRequestD1(),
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
    return NextResponse.json({ success: true, check_in: checkIn, check_out: checkOut, rooms }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("GET /api/availability failed:", error);
    return NextResponse.json({ success: false, message: "Gagal memeriksa ketersediaan kamar." }, { status: 500 });
  }
}
