import { NextResponse } from "next/server";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const categories = new Set(["service", "cleanliness", "room", "booking", "payment", "other"]);

function isSameOriginRequest(request: Request): boolean {
  const originHeader = request.headers.get("origin");
  if (!originHeader) return false;

  let origin: string;
  try { origin = new URL(originHeader).origin; } catch { return false; }

  const allowedOrigins = new Set<string>();
  try { allowedOrigins.add(new URL(request.url).origin); } catch { /* Invalid request URL is rejected below. */ }
  const configured = process.env.NGROK_PUBLIC_URL?.trim();
  if (configured) {
    try {
      const publicUrl = new URL(configured);
      if (publicUrl.protocol !== "https:" || publicUrl.username || publicUrl.password || publicUrl.pathname !== "/" || publicUrl.search || publicUrl.hash) return false;
      allowedOrigins.add(publicUrl.origin);
    } catch { return false; }
  }
  if (process.env.NODE_ENV !== "production") {
    const port = process.env.PORT || "3000";
    allowedOrigins.add(`http://localhost:${port}`);
    allowedOrigins.add(`http://127.0.0.1:${port}`);
    allowedOrigins.add(`http://[::1]:${port}`);
  }
  return allowedOrigins.has(origin);
}

function shape(row: RowDataPacket) {
  return {
    id: Number(row.id), booking_id: Number(row.booking_id), rating: Number(row.rating),
    category: String(row.category), message: String(row.message), status: String(row.status),
    admin_response: row.admin_response == null ? null : String(row.admin_response),
    created_at: row.created_at == null ? null : String(row.created_at),
    updated_at: row.updated_at == null ? null : String(row.updated_at),
    responded_at: row.responded_at == null ? null : String(row.responded_at),
  };
}

export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get("booking_ids");
  if (!raw) return json({ success: false, message: "booking_ids wajib diisi." }, 400);
  const ids = [...new Set(raw.split(",").map((value) => Number(value)))];
  if (!ids.length || ids.length > 200 || ids.some((id) => !Number.isSafeInteger(id) || id < 51)) {
    return json({ success: false, message: "Daftar reservasi untuk feedback tidak valid." }, 400);
  }
  const placeholders = ids.map(() => "?").join(",");
  try {
    const [rows] = await getPool().execute<RowDataPacket[]>(
      `SELECT f.id, f.booking_id, f.rating, f.category, f.message, f.status, f.admin_response,
              DATE_FORMAT(f.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at,
              DATE_FORMAT(f.updated_at, '%Y-%m-%dT%H:%i:%s') AS updated_at,
              DATE_FORMAT(f.responded_at, '%Y-%m-%dT%H:%i:%s') AS responded_at
       FROM guest_feedback f INNER JOIN bookings b ON b.id = f.booking_id
       WHERE b.user_id = 1 AND b.id IN (${placeholders})`, ids,
    );
    return json({ success: true, feedbacks: rows.map(shape) });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "ER_NO_SUCH_TABLE" || code === "ER_BAD_TABLE_ERROR") return json({ success: false, message: "Tabel feedback belum tersedia. Jalankan scripts/start-development.sh." }, 503);
    console.error("GET /api/feedback failed:", error);
    return json({ success: false, message: "Feedback belum dapat dimuat." }, 500);
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return json({ success: false, message: "Permintaan lintas origin ditolak." }, 403);
  let body: unknown;
  try { body = await request.json(); } catch { return json({ success: false, message: "Isi feedback tidak valid." }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ success: false, message: "Isi feedback tidak valid." }, 400);
  const input = body as Record<string, unknown>;
  const bookingId = input.booking_id;
  const rating = input.rating;
  const category = input.category;
  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (typeof bookingId !== "number" || !Number.isSafeInteger(bookingId) || bookingId < 51) return json({ success: false, message: "Reservasi tidak memenuhi syarat untuk feedback." }, 400);
  if (typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5) return json({ success: false, message: "Pilih rating 1 sampai 5." }, 400);
  if (typeof category !== "string" || !categories.has(category)) return json({ success: false, message: "Kategori feedback tidak valid." }, 400);
  if (message.length < 5 || message.length > 2000) return json({ success: false, message: "Feedback harus berisi 5–2.000 karakter." }, 400);

  let connection: PoolConnection | undefined;
  try {
    connection = await getPool().getConnection();
    await connection.beginTransaction();
    const [bookings] = await connection.execute<RowDataPacket[]>(
      "SELECT id FROM bookings WHERE id = ? AND user_id = 1 FOR UPDATE", [bookingId],
    );
    if (!bookings.length) {
      await connection.rollback();
      return json({ success: false, message: "Reservasi tidak ditemukan." }, 404);
    }
    const [existingRows] = await connection.execute<RowDataPacket[]>(
      "SELECT id, status FROM guest_feedback WHERE booking_id = ? FOR UPDATE", [bookingId],
    );
    const existing = existingRows[0];
    if (existing && ["responded", "closed"].includes(String(existing.status))) {
      await connection.rollback();
      return json({ success: false, message: "Feedback sudah ditanggapi admin dan tidak dapat diubah lagi. Kamu bisa menghubungi admin melalui balasan yang tersedia." }, 409);
    }
    if (existing) {
      await connection.execute(
        `UPDATE guest_feedback SET rating = ?, category = ?, message = ?, status = 'new', updated_at = UTC_TIMESTAMP()
         WHERE id = ?`, [rating, category, message, Number(existing.id)],
      );
    } else {
      await connection.execute(
        "INSERT INTO guest_feedback (booking_id, user_id, rating, category, message, status) VALUES (?, 1, ?, ?, ?, 'new')",
        [bookingId, rating, category, message],
      );
    }
    await connection.commit();
    const [updatedRows] = await getPool().execute<RowDataPacket[]>(
      `SELECT id, booking_id, rating, category, message, status, admin_response,
              DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s') AS created_at,
              DATE_FORMAT(updated_at, '%Y-%m-%dT%H:%i:%s') AS updated_at,
              DATE_FORMAT(responded_at, '%Y-%m-%dT%H:%i:%s') AS responded_at
       FROM guest_feedback WHERE booking_id = ? LIMIT 1`, [bookingId],
    );
    return json({ success: true, message: "Feedback berhasil dikirim. Admin dapat meninjau dan membalasnya dari panel operasional.", feedback: shape(updatedRows[0]) }, existing ? 200 : 201);
  } catch (error) {
    await connection?.rollback().catch(() => undefined);
    const code = (error as { code?: string })?.code;
    if (code === "ER_NO_SUCH_TABLE" || code === "ER_BAD_TABLE_ERROR") return json({ success: false, message: "Tabel feedback belum tersedia. Jalankan scripts/start-development.sh." }, 503);
    console.error("POST /api/feedback failed:", error);
    return json({ success: false, message: "Feedback belum berhasil dikirim. Coba lagi." }, 500);
  } finally {
    connection?.release();
  }
}
