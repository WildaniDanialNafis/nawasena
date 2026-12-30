import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";

/** Readiness probe: reports whether the app can reach its configured database. */
export async function GET(request: Request) {
  void request.url;
  try {
    await getPool().query("SELECT 1 AS ready");
    return NextResponse.json(
      { success: true, status: "ready", service: "nawasena-stay", version: "4.0.1" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { success: false, status: "not_ready", service: "nawasena-stay", version: "4.0.1" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
