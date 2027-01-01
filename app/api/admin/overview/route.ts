import { NextResponse } from "next/server";
import { d1All } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";

export async function GET(request: Request) {
  void request.url;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return NextResponse.json({ success: false, message: "Silakan masuk sebagai admin." }, { status: 401, headers: { "Cache-Control": "no-store" } });
    if (!adminHasPermission(admin, "dashboard.view")) return NextResponse.json({ success: false, message: "Permission tidak mencukupi." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    const db = await getRequestD1();
    const roomRows = await d1All<Record<string, unknown>>(db,
      "SELECT COUNT(*) AS total, SUM(status = 'available') AS available FROM rooms",
    );
    const bookingRows = await d1All<Record<string, unknown>>(db,
      `SELECT COUNT(*) AS total,
              SUM(status = 'confirmed') AS confirmed,
              SUM(status = 'cancelled') AS cancelled,
              SUM(status = 'confirmed' AND check_in = date('now')) AS check_in_today,
              SUM(status = 'confirmed' AND check_out = date('now')) AS check_out_today
       FROM bookings`,
    );
    const userRows = await d1All<Record<string, unknown>>(db, "SELECT COUNT(*) AS total FROM users WHERE LOWER(email) NOT LIKE '%@nawasena.com'");
    const recentRows = await d1All<Record<string, unknown>>(db,
      `SELECT b.id, u.name AS guest_name, r.name AS room_name, r.type AS room_type,
              substr(b.check_in, 1, 10) AS check_in,
              substr(b.check_out, 1, 10) AS check_out,
              b.status, replace(substr(b.created_at, 1, 19), ' ', 'T') AS created_at
       FROM bookings b INNER JOIN users u ON u.id = b.user_id INNER JOIN rooms r ON r.id = b.room_id
       ORDER BY b.created_at DESC, b.id DESC LIMIT 8`,
    );
    const number = (value: unknown) => Number(value ?? 0);
    return NextResponse.json({
      success: true,
      admin: { name: admin.name, email: admin.email, roles: admin.roles, permissions: admin.permissions },
      rooms: { total: number(roomRows[0]?.total), available: number(roomRows[0]?.available) },
      bookings: {
        total: number(bookingRows[0]?.total),
        confirmed: number(bookingRows[0]?.confirmed),
        cancelled: number(bookingRows[0]?.cancelled),
        check_in_today: number(bookingRows[0]?.check_in_today),
        check_out_today: number(bookingRows[0]?.check_out_today),
      },
      users: { total: number(userRows[0]?.total) },
      recent: recentRows,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("GET /api/admin/overview failed:", error);
    return NextResponse.json({ success: false, message: "Ringkasan admin belum dapat dimuat." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
