import { NextResponse } from "next/server";
import { d1All, d1First, d1Run } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const categories = new Set(["service", "cleanliness", "room", "booking", "payment", "other"]);

function isSameOriginRequest(request: Request): boolean {
  const header = request.headers.get("origin");
  if (!header) return false;
  let origin: string;
  try { origin = new URL(header).origin; } catch { return false; }
  const allowed = new Set<string>();
  try { allowed.add(new URL(request.url).origin); } catch { return false; }
  const configured = process.env.NGROK_PUBLIC_URL?.trim();
  if (configured) {
    try {
      const publicUrl = new URL(configured);
      if (publicUrl.protocol !== "https:" || publicUrl.username || publicUrl.password || publicUrl.pathname !== "/" || publicUrl.search || publicUrl.hash) return false;
      allowed.add(publicUrl.origin);
    } catch { return false; }
  }
  if (process.env.NODE_ENV !== "production") {
    const port = process.env.PORT || "3000";
    allowed.add(`http://localhost:${port}`);
    allowed.add(`http://127.0.0.1:${port}`);
    allowed.add(`http://[::1]:${port}`);
  }
  return allowed.has(origin);
}

type FeedbackRow = {
  id: number; booking_id: number; rating: number; category: string; message: string; status: string;
  admin_response: string | null; created_at: string | null; updated_at: string | null; responded_at: string | null;
};
function shape(row: FeedbackRow) {
  return {
    id: Number(row.id), booking_id: Number(row.booking_id), rating: Number(row.rating),
    category: String(row.category), message: String(row.message), status: String(row.status),
    admin_response: row.admin_response == null ? null : String(row.admin_response),
    created_at: row.created_at == null ? null : String(row.created_at),
    updated_at: row.updated_at == null ? null : String(row.updated_at),
    responded_at: row.responded_at == null ? null : String(row.responded_at),
  };
}
const feedbackSelect = `SELECT f.id, f.booking_id, f.rating, f.category, f.message, f.status, f.admin_response,
  strftime('%Y-%m-%dT%H:%M:%S', f.created_at) AS created_at,
  strftime('%Y-%m-%dT%H:%M:%S', f.updated_at) AS updated_at,
  strftime('%Y-%m-%dT%H:%M:%S', f.responded_at) AS responded_at
  FROM guest_feedback f`;

export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get("booking_ids");
  if (!raw) return json({ success: false, message: "booking_ids wajib diisi." }, 400);
  const ids = [...new Set(raw.split(",").map(Number))];
  if (!ids.length || ids.length > 200 || ids.some((id) => !Number.isSafeInteger(id) || id < 51)) {
    return json({ success: false, message: "Daftar reservasi untuk feedback tidak valid." }, 400);
  }
  try {
    const db = await getRequestD1();
    const placeholders = ids.map(() => "?").join(",");
    const rows = await d1All<FeedbackRow>(db, `${feedbackSelect}
      INNER JOIN bookings b ON b.id = f.booking_id
      WHERE b.user_id = 1 AND b.id IN (${placeholders})`, ids);
    return json({ success: true, feedbacks: rows.map(shape) });
  } catch (error) {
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
  const bookingId = input.booking_id, rating = input.rating, category = input.category;
  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (typeof bookingId !== "number" || !Number.isSafeInteger(bookingId) || bookingId < 51) return json({ success: false, message: "Reservasi tidak memenuhi syarat untuk feedback." }, 400);
  if (typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5) return json({ success: false, message: "Pilih rating 1 sampai 5." }, 400);
  if (typeof category !== "string" || !categories.has(category)) return json({ success: false, message: "Kategori feedback tidak valid." }, 400);
  if (message.length < 5 || message.length > 2000) return json({ success: false, message: "Feedback harus berisi 5–2.000 karakter." }, 400);
  try {
    const db = await getRequestD1();
    // Conditional UPSERT enforces one feedback row per booking and freezes replied/closed feedback.
    const result = await d1Run(db, `INSERT INTO guest_feedback (booking_id,user_id,rating,category,message,status)
      SELECT b.id,1,?,?,?,'new' FROM bookings b WHERE b.id=? AND b.user_id=1
      ON CONFLICT(booking_id) DO UPDATE SET rating=excluded.rating,category=excluded.category,
        message=excluded.message,status='new',updated_at=strftime('%Y-%m-%d %H:%M:%S','now')
      WHERE guest_feedback.status NOT IN ('responded','closed')`, [rating, category, message, bookingId]);
    if (Number(result.meta.changes ?? 0) !== 1) {
      const booking = await d1First<{ id: number }>(db, "SELECT id FROM bookings WHERE id=? AND user_id=1 LIMIT 1", [bookingId]);
      if (!booking) return json({ success: false, message: "Reservasi tidak ditemukan." }, 404);
      return json({ success: false, message: "Feedback sudah ditanggapi admin dan tidak dapat diubah lagi. Kamu bisa menghubungi admin melalui balasan yang tersedia." }, 409);
    }
    const row = await d1First<FeedbackRow>(db, `${feedbackSelect} WHERE f.booking_id=? LIMIT 1`, [bookingId]);
    if (!row) throw new Error("Feedback tidak dapat dimuat setelah disimpan.");
    return json({ success: true, message: "Feedback berhasil dikirim. Admin dapat meninjau dan membalasnya dari panel operasional.", feedback: shape(row) },
      Number(result.meta.last_row_id) > 0 ? 201 : 200);
  } catch (error) {
    console.error("POST /api/feedback failed:", error);
    return json({ success: false, message: "Feedback belum berhasil dikirim. Coba lagi." }, 500);
  }
}
