import { NextResponse } from "next/server";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

function isSameOriginAdminMutation(request: Request): boolean {
  const originHeader = request.headers.get("origin");
  if (!originHeader) return false;
  let origin: string;
  try { origin = new URL(originHeader).origin; } catch { return false; }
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

export async function GET(request: Request) {
  // Force request-time rendering when Cache Components are enabled because this
  // private endpoint reads the admin session cookie.
  void request.url;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return json({ success: false, message: "Silakan masuk sebagai admin." }, 401);
    if (!adminHasPermission(admin, "reservations.view")) return json({ success: false, message: "Permission tidak mencukupi." }, 403);
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT f.id, f.booking_id, f.rating, f.category, f.message, f.status, f.admin_response,
              DATE_FORMAT(f.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at,
              DATE_FORMAT(f.updated_at, '%Y-%m-%dT%H:%i:%s') AS updated_at,
              DATE_FORMAT(f.responded_at, '%Y-%m-%dT%H:%i:%s') AS responded_at,
              u.name AS guest_name, u.email AS guest_email, r.name AS room_name, r.type AS room_type,
              DATE_FORMAT(b.check_in, '%Y-%m-%d') AS check_in,
              DATE_FORMAT(b.check_out, '%Y-%m-%d') AS check_out
       FROM guest_feedback f
       INNER JOIN bookings b ON b.id = f.booking_id
       INNER JOIN users u ON u.id = f.user_id
       INNER JOIN rooms r ON r.id = b.room_id
       ORDER BY CASE f.status WHEN 'new' THEN 0 WHEN 'in_review' THEN 1 WHEN 'responded' THEN 2 ELSE 3 END,
                f.created_at DESC, f.id DESC LIMIT 500`,
    );
    const counts = {
      total: rows.length,
      new: rows.filter((row) => row.status === "new").length,
      in_review: rows.filter((row) => row.status === "in_review").length,
      responded: rows.filter((row) => row.status === "responded").length,
    };
    return json({ success: true, feedbacks: rows, counts });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "ER_NO_SUCH_TABLE" || code === "ER_BAD_TABLE_ERROR") return json({ success: false, message: "Tabel feedback belum tersedia. Jalankan scripts/start-development.sh." }, 503);
    console.error("GET /api/admin/feedback failed:", error);
    return json({ success: false, message: "Daftar feedback belum dapat dimuat." }, 500);
  }
}

export async function PATCH(request: Request) {
  try {
    if (!isSameOriginAdminMutation(request)) return json({ success: false, message: "Permintaan lintas origin ditolak." }, 403);
    const admin = await getCurrentAdmin();
    if (!admin) return json({ success: false, message: "Silakan masuk sebagai admin." }, 401);
    if (!adminHasPermission(admin, "reservations.view")) return json({ success: false, message: "Permission tidak mencukupi." }, 403);
    let body: unknown;
    try { body = await request.json(); } catch { return json({ success: false, message: "Isi balasan tidak valid." }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ success: false, message: "Isi balasan tidak valid." }, 400);
    const input = body as Record<string, unknown>;
    const id = input.id;
    const response = typeof input.response === "string" ? input.response.trim() : "";
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) return json({ success: false, message: "ID feedback tidak valid." }, 400);
    if (response.length < 5 || response.length > 2000) return json({ success: false, message: "Balasan admin harus berisi 5–2.000 karakter." }, 400);

    const pool = getPool();
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [found] = await connection.execute<RowDataPacket[]>("SELECT id, booking_id FROM guest_feedback WHERE id = ? FOR UPDATE", [id]);
      if (!found.length) {
        await connection.rollback();
        return json({ success: false, message: "Feedback tidak ditemukan." }, 404);
      }
      const [updated] = await connection.execute<ResultSetHeader>(
        `UPDATE guest_feedback SET admin_response = ?, status = 'responded', responded_by_admin_id = ?,
         responded_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP() WHERE id = ?`,
        [response, admin.id, id],
      );
      if (updated.affectedRows !== 1) {
        await connection.rollback();
        return json({ success: false, message: "Balasan belum berhasil disimpan." }, 409);
      }
      await connection.execute(
        `INSERT INTO audit_logs (actor_user_id, action_code, entity_type, entity_id, summary, metadata)
         VALUES (?, 'guest_feedback.responded', 'guest_feedback', ?, ?, ?)`,
        [admin.id, String(id), `Admin membalas feedback untuk reservasi #${Number(found[0].booking_id)}.`, JSON.stringify({ feedback_id: id, booking_id: Number(found[0].booking_id) })],
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback().catch(() => undefined);
      throw error;
    } finally {
      connection.release();
    }
    return json({ success: true, message: "Balasan tersimpan dan dapat dilihat tamu di halaman reservasi." });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "ER_NO_SUCH_TABLE" || code === "ER_BAD_TABLE_ERROR") return json({ success: false, message: "Tabel feedback belum tersedia. Jalankan scripts/start-development.sh." }, 503);
    console.error("PATCH /api/admin/feedback failed:", error);
    return json({ success: false, message: "Balasan belum berhasil disimpan." }, 500);
  }
}
