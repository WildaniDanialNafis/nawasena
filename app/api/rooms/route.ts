import { NextResponse } from "next/server";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
export async function GET(request: Request) {
  // Request-dependent access prevents Cache Components from prerendering a DB query at build time.
  void request.url;
  let connection: PoolConnection | undefined;
  try {
    connection = await getPool().getConnection();
    const [rooms] = await connection.execute<RowDataPacket[]>("SELECT id, name, type, capacity, status FROM rooms ORDER BY id ASC");
    return NextResponse.json({ success: true, rooms });
  } catch (error) {
    console.error("GET /api/rooms failed:", error);
    return NextResponse.json({ success: false, message: "Gagal mengambil daftar kamar." }, { status: 500 });
  } finally { connection?.release(); }
}
