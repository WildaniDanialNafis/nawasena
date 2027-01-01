import { NextResponse } from "next/server";
import { d1All } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";

type RoomRow = { id: number; name: string; type: string; capacity: number; status: string };

export async function GET(request: Request) {
  // Request-dependent access prevents Cache Components from prerendering a DB query at build time.
  void request.url;
  try {
    const rooms = await d1All<RoomRow>(
      await getRequestD1(),
      "SELECT id, name, type, capacity, status FROM rooms ORDER BY id ASC",
    );
    return NextResponse.json({ success: true, rooms }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("GET /api/rooms failed:", error);
    return NextResponse.json({ success: false, message: "Gagal mengambil daftar kamar." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
