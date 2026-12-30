import { NextResponse } from "next/server";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { isBookingMode, parseBookingInput } from "@/lib/booking-validation";

const CONFLICT_MESSAGE = "Kamar sudah dipesan";
const jsonError = (message: string, status: number, code?: string) => NextResponse.json({ success: false, message, ...(code ? { code } : {}) }, { status });
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function POST(request: Request) {
  const mode = new URL(request.url).searchParams.get("mode") ?? "s2";
  if (!isBookingMode(mode)) return jsonError("mode harus salah satu dari s0, s1, atau s2.", 400, "INVALID_MODE");
  let body: unknown;
  try { body = await request.json(); } catch { return jsonError("Body harus berupa JSON yang valid.", 400, "INVALID_JSON"); }
  const parsed = parseBookingInput(body);
  if (!parsed.ok) return jsonError(parsed.message, 400, "INVALID_INPUT");

  const booking = parsed.value;
  let connection: PoolConnection | undefined;
  let transactionOpen = false;
  try {
    connection = await getPool().getConnection();
    const [users] = await connection.execute<RowDataPacket[]>("SELECT id FROM users WHERE id = ? LIMIT 1", [booking.user_id]);
    if (users.length === 0) return jsonError("user_id tidak ditemukan.", 400, "USER_NOT_FOUND");

    if (mode === "s0") {
      const [rooms] = await connection.execute<RowDataPacket[]>("SELECT id, status FROM rooms WHERE id = ? LIMIT 1", [booking.room_id]);
      if (rooms.length === 0) return jsonError("room_id tidak ditemukan.", 400, "ROOM_NOT_FOUND");
      if (rooms[0]?.status !== "available") return jsonError("Kamar tidak tersedia.", 409, "ROOM_UNAVAILABLE");
      // S0 control: direct INSERT without interval checking or transaction locking.
      const [result] = await connection.execute<ResultSetHeader>("INSERT INTO bookings (user_id, room_id, check_in, check_out, status) VALUES (?, ?, ?, ?, 'confirmed')", [booking.user_id, booking.room_id, booking.check_in, booking.check_out]);
      return NextResponse.json({ success: true, mode, booking_id: result.insertId, message: "Pemesanan berhasil" }, { status: 201 });
    }

    if (mode === "s1") {
      const [rooms] = await connection.execute<RowDataPacket[]>("SELECT id, status FROM rooms WHERE id = ? LIMIT 1", [booking.room_id]);
      if (rooms.length === 0) return jsonError("room_id tidak ditemukan.", 400, "ROOM_NOT_FOUND");
      if (rooms[0]?.status !== "available") return jsonError("Kamar tidak tersedia.", 409, "ROOM_UNAVAILABLE");
      // S1: the conflict SELECT and INSERT remain separate auto-commit statements.
      const [conflicts] = await connection.execute<RowDataPacket[]>("SELECT id FROM bookings WHERE room_id = ? AND status = 'confirmed' AND check_in < ? AND check_out > ? LIMIT 1", [booking.room_id, booking.check_out, booking.check_in]);
      if (conflicts.length > 0) return jsonError(CONFLICT_MESSAGE, 409, "BOOKING_CONFLICT");
      // Intentional race window (configurable) makes the check-then-act race reproducible.
      const waitMs = Number.parseInt(process.env.S1_RACE_DELAY_MS ?? "50", 10);
      if (Number.isFinite(waitMs) && waitMs > 0) await delay(Math.min(waitMs, 1000));
      const [result] = await connection.execute<ResultSetHeader>("INSERT INTO bookings (user_id, room_id, check_in, check_out, status) VALUES (?, ?, ?, ?, 'confirmed')", [booking.user_id, booking.room_id, booking.check_in, booking.check_out]);
      return NextResponse.json({ success: true, mode, booking_id: result.insertId, message: "Pemesanan berhasil" }, { status: 201 });
    }

    // S2: lock the room row, so requests serialize even when no booking row exists yet.
    await connection.beginTransaction();
    transactionOpen = true;
    const [lockedRooms] = await connection.execute<RowDataPacket[]>("SELECT id, status FROM rooms WHERE id = ? FOR UPDATE", [booking.room_id]);
    if (lockedRooms.length === 0) {
      await connection.rollback(); transactionOpen = false;
      return jsonError("room_id tidak ditemukan.", 400, "ROOM_NOT_FOUND");
    }
    if (lockedRooms[0]?.status !== "available") {
      await connection.rollback(); transactionOpen = false;
      return jsonError("Kamar tidak tersedia.", 409, "ROOM_UNAVAILABLE");
    }
    // Half-open [check_in, check_out): reservations touching at the boundary do not overlap.
    const [conflicts] = await connection.execute<RowDataPacket[]>("SELECT id FROM bookings WHERE room_id = ? AND status = 'confirmed' AND check_in < ? AND check_out > ? LIMIT 1", [booking.room_id, booking.check_out, booking.check_in]);
    if (conflicts.length > 0) {
      await connection.rollback(); transactionOpen = false;
      return jsonError(CONFLICT_MESSAGE, 409, "BOOKING_CONFLICT");
    }
    const [result] = await connection.execute<ResultSetHeader>("INSERT INTO bookings (user_id, room_id, check_in, check_out, status) VALUES (?, ?, ?, ?, 'confirmed')", [booking.user_id, booking.room_id, booking.check_in, booking.check_out]);
    await connection.commit(); transactionOpen = false;
    return NextResponse.json({ success: true, mode, booking_id: result.insertId, message: "Pemesanan berhasil" }, { status: 201 });
  } catch (error) {
    if (transactionOpen && connection) {
      try { await connection.rollback(); } catch { /* Always release below, preserving the original error. */ }
    }
    if ((error as { code?: string }).code === "ER_NO_REFERENCED_ROW_2") return jsonError("user_id atau room_id tidak ditemukan.", 400, "INVALID_REFERENCE");
    console.error("POST /api/booking failed:", error);
    return jsonError("Terjadi kesalahan pada basis data.", 500, "DATABASE_ERROR");
  } finally {
    // Connection pool safety: release on success, conflict, rollback and every error path.
    connection?.release();
  }
}
