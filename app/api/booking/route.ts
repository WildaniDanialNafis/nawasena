import { NextResponse } from "next/server";
import { d1First, d1Run } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";
import { createConfirmedBooking } from "@/lib/d1-booking";
import { isBookingMode, parseBookingInput } from "@/lib/booking-validation";

type ExistingRow = { id: number };
type RoomRow = { id: number; status: string };

const CONFLICT_MESSAGE = "Kamar sudah dipesan";
const jsonError = (message: string, status: number, code?: string) =>
  NextResponse.json({ success: false, message, ...(code ? { code } : {}) }, { status });
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isNightClaimConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /booking_night_claims.*(UNIQUE|PRIMARY KEY)|UNIQUE constraint failed: booking_night_claims\.room_id/i.test(message);
}

export async function POST(request: Request) {
  const mode = new URL(request.url).searchParams.get("mode") ?? "s2";
  if (!isBookingMode(mode)) return jsonError("mode harus salah satu dari s0, s1, atau s2.", 400, "INVALID_MODE");

  if (process.env.NODE_ENV === "production" && mode !== "s2") {
    return jsonError(
      "Mode eksperimen hanya tersedia di lingkungan pengembangan.",
      403,
      "EXPERIMENT_MODE_DISABLED",
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Body harus berupa JSON yang valid.", 400, "INVALID_JSON");
  }

  const parsed = parseBookingInput(body);
  if (!parsed.ok) return jsonError(parsed.message, 400, "INVALID_INPUT");

  const booking = parsed.value;
  try {
    const db = await getRequestD1();
    const user = await d1First<{ id: number; status: string }>(db, "SELECT id, status FROM users WHERE id = ? LIMIT 1", [booking.user_id]);
    if (!user) return jsonError("user_id tidak ditemukan.", 400, "USER_NOT_FOUND");
    if (user.status !== "active") return jsonError("Akun tidak aktif dan tidak dapat membuat reservasi.", 403, "USER_INACTIVE");

    const room = await d1First<RoomRow>(db, "SELECT id, status FROM rooms WHERE id = ? LIMIT 1", [booking.room_id]);
    if (!room) return jsonError("room_id tidak ditemukan.", 400, "ROOM_NOT_FOUND");
    if (room.status !== "available") return jsonError("Kamar tidak tersedia.", 409, "ROOM_UNAVAILABLE");

    if (mode === "s0") {
      // S0 control: direct INSERT without interval checking or room-night claims.
      const result = await d1Run(
        db,
        "INSERT INTO bookings (user_id, room_id, check_in, check_out, status) VALUES (?, ?, ?, ?, 'confirmed')",
        [booking.user_id, booking.room_id, booking.check_in, booking.check_out],
      );
      return NextResponse.json(
        { success: true, mode, booking_id: result.meta.last_row_id, message: "Pemesanan berhasil" },
        { status: 201 },
      );
    }

    const conflict = await d1First<ExistingRow>(
      db,
      "SELECT id FROM bookings WHERE room_id = ? AND status = 'confirmed' AND check_in < ? AND check_out > ? LIMIT 1",
      [booking.room_id, booking.check_out, booking.check_in],
    );
    if (conflict) return jsonError(CONFLICT_MESSAGE, 409, "BOOKING_CONFLICT");

    if (mode === "s1") {
      // S1 deliberately retains a check-then-insert race for controlled comparison.
      const waitMs = Number.parseInt(process.env.S1_RACE_DELAY_MS ?? "50", 10);
      if (Number.isFinite(waitMs) && waitMs > 0) await delay(Math.min(waitMs, 1000));
      const result = await d1Run(
        db,
        "INSERT INTO bookings (user_id, room_id, check_in, check_out, status) VALUES (?, ?, ?, ?, 'confirmed')",
        [booking.user_id, booking.room_id, booking.check_in, booking.check_out],
      );
      return NextResponse.json(
        { success: true, mode, booking_id: result.meta.last_row_id, message: "Pemesanan berhasil" },
        { status: 201 },
      );
    }

    // S2: D1 batch writes the booking and unique room-night claims atomically.
    const bookingId = await createConfirmedBooking(db, {
      userId: booking.user_id,
      roomId: booking.room_id,
      checkIn: booking.check_in,
      checkOut: booking.check_out,
    });
    return NextResponse.json(
      { success: true, mode, booking_id: bookingId, message: "Pemesanan berhasil" },
      { status: 201 },
    );
  } catch (error) {
    if (isNightClaimConflict(error)) return jsonError(CONFLICT_MESSAGE, 409, "BOOKING_CONFLICT");
    console.error("POST /api/booking failed:", error);
    return jsonError("Terjadi kesalahan pada basis data.", 500, "DATABASE_ERROR");
  }
}
