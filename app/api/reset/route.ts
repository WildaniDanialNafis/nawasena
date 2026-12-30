import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { rebuildSeedData } from "@/lib/seed-data.mjs";


export async function POST() {
  if (process.env.ENABLE_TEST_RESET !== "true") {
    return NextResponse.json(
      { success: false, message: "Endpoint reset dinonaktifkan. Set ENABLE_TEST_RESET=true hanya pada lingkungan pengujian." },
      { status: 403 },
    );
  }

  let connection;
  try {
    connection = await getPool().getConnection();
    const summary = await rebuildSeedData(connection);
    return NextResponse.json({ success: true, message: "Basis data kembali ke baseline deterministik.", summary });
  } catch (error) {
    console.error("POST /api/reset failed:", error);
    return NextResponse.json({ success: false, message: "Gagal mereset basis data." }, { status: 500 });
  } finally {
    connection?.release();
  }
}
