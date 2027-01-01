import { NextResponse } from "next/server";
import { getRequestD1 } from "@/lib/d1-context";
import { rebuildD1SeedData } from "@/lib/d1-seed";

export async function POST() {
  if (process.env.ENABLE_TEST_RESET !== "true") {
    return NextResponse.json(
      { success: false, message: "Endpoint reset dinonaktifkan. Set ENABLE_TEST_RESET=true hanya pada lingkungan pengujian." },
      { status: 403 },
    );
  }

  try {
    const summary = await rebuildD1SeedData(await getRequestD1());
    return NextResponse.json({ success: true, message: "Basis data kembali ke baseline deterministik.", summary });
  } catch (error) {
    console.error("POST /api/reset failed:", error);
    return NextResponse.json({ success: false, message: "Gagal mereset basis data." }, { status: 500 });
  }
}
