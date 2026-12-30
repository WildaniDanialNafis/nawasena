import { NextResponse } from "next/server";
import { d1First } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/** Readiness probe: reports whether the app can reach its configured D1 database. */
export async function GET() {
  try {
    const db = getRequestD1();
    const result = await d1First<{ ready: number }>(db, "SELECT 1 AS ready");

    if (result?.ready !== 1) {
      throw new Error("D1 readiness query returned an unexpected result.");
    }

    return NextResponse.json(
      { success: true, status: "ready", service: "nawasena-stay", version: "4.0.1", database: "d1" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { success: false, status: "not_ready", service: "nawasena-stay", version: "4.0.1", database: "d1" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
