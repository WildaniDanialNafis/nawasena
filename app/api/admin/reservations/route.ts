import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request) {
  void request.url;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return json({ success: false, message: "Silakan masuk sebagai admin." }, 401);
    if (!adminHasPermission(admin, "reservations.view")) return json({ success: false, message: "Permission tidak mencukupi." }, 403);
    const [reservations] = await getPool().query<RowDataPacket[]>(
      `SELECT b.id, b.user_id, u.name AS guest_name, u.email AS guest_email,
              b.room_id, r.name AS room_name, r.type AS room_type, r.capacity,
              DATE_FORMAT(b.check_in, '%Y-%m-%d') AS check_in,
              DATE_FORMAT(b.check_out, '%Y-%m-%d') AS check_out,
              b.status, DATE_FORMAT(b.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at,
              p.order_id, p.amount AS payment_amount, p.status AS payment_status,
              p.payment_type, p.provider_status,
              DATE_FORMAT(p.paid_at, '%Y-%m-%dT%H:%i:%s') AS paid_at
       FROM bookings b INNER JOIN users u ON u.id = b.user_id INNER JOIN rooms r ON r.id = b.room_id
       LEFT JOIN (
         SELECT pt.* FROM payment_transactions pt
         INNER JOIN (SELECT booking_id, MAX(id) AS latest_id FROM payment_transactions GROUP BY booking_id) latest
           ON latest.latest_id = pt.id
       ) p ON p.booking_id = b.id
       ORDER BY b.created_at DESC, b.id DESC LIMIT 500`,
    );
    return json({ success: true, reservations, can_cancel: adminHasPermission(admin, "reservations.cancel") });
  } catch (error) {
    console.error("GET /api/admin/reservations failed:", error);
    return json({ success: false, message: "Daftar reservasi belum dapat dimuat." }, 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return json({ success: false, message: "Silakan masuk sebagai admin." }, 401);
    if (!adminHasPermission(admin, "reservations.cancel")) return json({ success: false, message: "Permission tidak mencukupi." }, 403);
    let body: unknown;
    try { body = await request.json(); } catch { return json({ success: false, message: "Permintaan tidak valid." }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ success: false, message: "Permintaan tidak valid." }, 400);
    const input = body as Record<string, unknown>;
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (reason.length > 500) return json({ success: false, message: "Alasan pembatalan maksimal 500 karakter." }, 400);
    const idsInput = Array.isArray(input.ids) ? input.ids : [input.id];
    if (!idsInput.length || idsInput.length > 100 || idsInput.some((id) => typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) || input.status !== "cancelled") {
      return json({ success: false, message: "Hanya pembatalan reservasi dengan ID valid (1–100 item) yang didukung." }, 400);
    }
    const ids = [...new Set(idsInput as number[])];
    const placeholders = ids.map(() => "?").join(",");
    const connection = await getPool().getConnection();
    try {
      await connection.beginTransaction();
      const [existing] = await connection.query<RowDataPacket[]>(
        `SELECT id, status FROM bookings WHERE id IN (${placeholders}) FOR UPDATE`, ids,
      );
      if (existing.length !== ids.length) {
        await connection.rollback();
        return json({ success: false, message: "Satu atau lebih reservasi tidak ditemukan. Tidak ada perubahan dilakukan." }, 404);
      }
      const ineligible = existing.filter((row) => String(row.status) !== "confirmed");
      if (ineligible.length) {
        await connection.rollback();
        return json({ success: false, message: `Reservasi ${ineligible.map((row) => `#${row.id}`).join(", ")} tidak lagi berstatus confirmed. Tidak ada perubahan dilakukan.` }, 409);
      }
      await connection.execute(`UPDATE bookings SET status = 'cancelled' WHERE id IN (${placeholders}) AND status = 'confirmed'`, ids);
      for (const id of ids) {
        await connection.execute(
          `INSERT INTO audit_logs (actor_user_id, action_code, entity_type, entity_id, summary, metadata)
           VALUES (?, 'reservation.cancelled', 'reservation', ?, ?, ?)`,
          [admin.id, String(id), `Reservasi #${id} dibatalkan.`, JSON.stringify({ reason: reason || null, bulk: ids.length > 1, reservation_ids: ids })],
        );
      }
      await connection.commit();
      return json({ success: true, updated: ids.length, message: ids.length === 1 ? `Reservasi #${ids[0]} dibatalkan.` : `${ids.length} reservasi berhasil dibatalkan.` });
    } catch (error) {
      await connection.rollback().catch(() => undefined);
      throw error;
    } finally { connection.release(); }
  } catch (error) {
    console.error("PATCH /api/admin/reservations failed:", error);
    return json({ success: false, message: "Status reservasi belum berhasil diubah." }, 500);
  }
}
