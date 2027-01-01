import { NextResponse } from "next/server";
import { getCurrentAdmin } from "@/lib/admin-auth";

export async function GET(request: Request) {
  void request.url;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return NextResponse.json({ success: false, authenticated: false }, { status: 401, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ success: true, authenticated: true, admin }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("GET /api/auth/me failed:", error);
    return NextResponse.json({ success: false, message: "Sesi admin belum dapat diverifikasi." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
