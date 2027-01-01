import { NextResponse } from "next/server";
import { d1All } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";

export async function GET(request: Request) {
  void request.url;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return NextResponse.json({ success: false, message: "Silakan masuk sebagai admin." }, { status: 401, headers: { "Cache-Control": "no-store" } });
    if (!adminHasPermission(admin, "users.view")) return NextResponse.json({ success: false, message: "Permission tidak mencukupi." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    const db = await getRequestD1();
    const users = await d1All<Record<string, unknown>>(db,
      `SELECT u.id, u.name, u.email,
              COUNT(b.id) AS booking_count,
              SUM(b.status = 'confirmed') AS confirmed_count
       FROM users u LEFT JOIN bookings b ON b.user_id = u.id
       WHERE LOWER(u.email) NOT LIKE '%@nawasena.com'
       GROUP BY u.id, u.name, u.email ORDER BY u.id DESC LIMIT 500`,
    );
    return NextResponse.json({ success: true, users }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("GET /api/admin/users failed:", error);
    return NextResponse.json({ success: false, message: "Daftar pengguna belum dapat dimuat." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
