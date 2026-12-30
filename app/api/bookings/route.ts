import { NextResponse } from "next/server";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";

/** Read-only reservation list for the synthetic demo user or the local research dashboard. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const scope = url.searchParams.get("scope") === "all" ? "all" : "demo-user";
  let connection: PoolConnection | undefined;

  try {
    if (scope === "all") {
      const admin = await getCurrentAdmin();
      if (!admin) return NextResponse.json({ success: false, message: "Silakan masuk sebagai admin untuk melihat seluruh reservasi." }, { status: 401, headers: { "Cache-Control": "no-store" } });
      if (!adminHasPermission(admin, "research.view")) return NextResponse.json({ success: false, message: "Permission tidak mencukupi." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    connection = await getPool().getConnection();
    const scopeFilter = scope === "all" ? "" : "WHERE b.user_id = 1";
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT b.id,
              b.user_id,
              u.name AS guest_name,
              b.room_id,
              r.name AS room_name,
              r.type AS room_type,
              r.capacity,
              DATE_FORMAT(b.check_in, '%Y-%m-%d') AS check_in,
              DATE_FORMAT(b.check_out, '%Y-%m-%d') AS check_out,
              b.status,
              DATE_FORMAT(b.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at
       FROM bookings b
       INNER JOIN users u ON u.id = b.user_id
       INNER JOIN rooms r ON r.id = b.room_id
       ${scopeFilter}
       ORDER BY b.created_at DESC, b.id DESC
       LIMIT 200`,
    );

    return NextResponse.json({ success: true, scope, reservations: rows });
  } catch (error) {
    console.error("GET /api/bookings failed:", error);
    return NextResponse.json(
      { success: false, message: "Gagal memuat riwayat reservasi." },
      { status: 500 },
    );
  } finally {
    connection?.release();
  }
}
