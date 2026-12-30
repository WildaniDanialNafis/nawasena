import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";

export async function GET(request: Request) {
  // Reading request-bound data ensures Cache Components executes this private API at request time.
  void request.url;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return NextResponse.json({ success: false, message: "Silakan masuk sebagai admin." }, { status: 401, headers: { "Cache-Control": "no-store" } });
    if (!adminHasPermission(admin, "audit.view")) return NextResponse.json({ success: false, message: "Permission audit.view diperlukan." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT a.id, a.actor_user_id, COALESCE(u.name, 'Akun tidak tersedia') AS actor_name,
              COALESCE(u.email, '') AS actor_email, a.action_code, a.entity_type, a.entity_id,
              a.summary, a.metadata,
              DATE_FORMAT(a.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at
       FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
       ORDER BY a.id DESC LIMIT 1000`,
    );
    const events = rows.map((row) => ({
      id: Number(row.id), actor_user_id: row.actor_user_id === null ? null : Number(row.actor_user_id),
      actor_name: String(row.actor_name), actor_email: String(row.actor_email ?? ""), action_code: String(row.action_code),
      entity_type: String(row.entity_type), entity_id: row.entity_id === null ? "" : String(row.entity_id),
      summary: String(row.summary), metadata: row.metadata ?? null, created_at: row.created_at ? String(row.created_at) : "",
    }));
    return NextResponse.json({ success: true, events, limit: 1000 }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("GET /api/admin/audit failed:", error);
    return NextResponse.json({ success: false, message: "Audit log belum dapat dimuat." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
