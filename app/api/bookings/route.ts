import { NextResponse } from "next/server";
import { d1All } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";

type ReservationRow = {
  id: number;
  user_id: number;
  guest_name: string;
  room_id: number;
  room_name: string;
  room_type: string;
  capacity: number;
  check_in: string;
  check_out: string;
  status: string;
  created_at: string;
};

/** Read-only reservation list for the synthetic demo user or the local research dashboard. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const scope = url.searchParams.get("scope") === "all" ? "all" : "demo-user";

  try {
    if (scope === "all") {
      const admin = await getCurrentAdmin();
      if (!admin) {
        return NextResponse.json(
          { success: false, message: "Silakan masuk sebagai admin untuk melihat seluruh reservasi." },
          { status: 401, headers: { "Cache-Control": "no-store" } },
        );
      }
      if (!adminHasPermission(admin, "research.view")) {
        return NextResponse.json(
          { success: false, message: "Permission tidak mencukupi." },
          { status: 403, headers: { "Cache-Control": "no-store" } },
        );
      }
    }

    const reservations = await d1All<ReservationRow>(
      await getRequestD1(),
      `SELECT b.id,
              b.user_id,
              u.name AS guest_name,
              b.room_id,
              r.name AS room_name,
              r.type AS room_type,
              r.capacity,
              b.check_in,
              b.check_out,
              b.status,
              strftime('%Y-%m-%dT%H:%M:%S', b.created_at) AS created_at
       FROM bookings b
       INNER JOIN users u ON u.id = b.user_id
       INNER JOIN rooms r ON r.id = b.room_id
       ${scope === "all" ? "" : "WHERE b.user_id = 1"}
       ORDER BY b.created_at DESC, b.id DESC
       LIMIT 200`,
    );

    return NextResponse.json({ success: true, scope, reservations }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("GET /api/bookings failed:", error);
    return NextResponse.json(
      { success: false, message: "Gagal memuat riwayat reservasi." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
