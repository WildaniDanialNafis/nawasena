import { NextResponse } from "next/server";
import { d1All, d1Batch, d1First, d1Run } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";

const allowedStatuses = new Set(["available", "maintenance", "unavailable"]);
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

type RoomInput = { name: string; type: string; capacity: number; status: string };
type RoomRow = { id: number; name: string; type: string; capacity: number; status: string };
function parseRoom(value: unknown): RoomInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const type = typeof input.type === "string" ? input.type.trim() : "";
  const capacity = input.capacity;
  const status = typeof input.status === "string" ? input.status : "available";
  if (!name || name.length > 120 || !type || type.length > 40) return null;
  if (!Number.isInteger(capacity) || Number(capacity) < 1 || Number(capacity) > 20) return null;
  if (!allowedStatuses.has(status)) return null;
  return { name, type, capacity: Number(capacity), status };
}
const placeholders = (count: number) => Array.from({ length: count }, () => "?").join(", ");
const audit = (db: Awaited<ReturnType<typeof getRequestD1>>, actorId: number, action: string, entityId: string | number, summary: string, metadata: Record<string, unknown>) =>
  db.prepare("INSERT INTO audit_logs (actor_user_id, action_code, entity_type, entity_id, summary, metadata) VALUES (?, ?, 'room', ?, ?, ?)")
    .bind(actorId, action, String(entityId), summary.slice(0, 255), JSON.stringify(metadata));

export async function GET(request: Request) {
  void request.url;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return json({ success: false, message: "Silakan masuk sebagai admin." }, 401);
    if (!adminHasPermission(admin, "rooms.view")) return json({ success: false, message: "Permission tidak mencukupi." }, 403);
    const rooms = await d1All<RoomRow>(await getRequestD1(), "SELECT id, name, type, capacity, status FROM rooms ORDER BY id ASC");
    return json({ success: true, rooms });
  } catch (error) {
    console.error("GET /api/admin/rooms failed:", error);
    return json({ success: false, message: "Daftar kamar belum dapat dimuat." }, 500);
  }
}

export async function POST(request: Request) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return json({ success: false, message: "Silakan masuk sebagai admin." }, 401);
    if (!adminHasPermission(admin, "rooms.create")) return json({ success: false, message: "Permission tidak mencukupi." }, 403);
    let body: unknown;
    try { body = await request.json(); } catch { return json({ success: false, message: "Isi formulir tidak valid." }, 400); }
    const room = parseRoom(body);
    if (!room) return json({ success: false, message: "Nama, tipe, kapasitas (1–20), atau status kamar tidak valid." }, 400);
    const db = await getRequestD1();
    const result = await d1Run(db, "INSERT INTO rooms (name, type, capacity, status) VALUES (?, ?, ?, ?)", [room.name, room.type, room.capacity, room.status]);
    const id = result.meta.last_row_id;
    await d1Batch(db, [audit(db, admin.id, "room.created", id, `Kamar ${room.name} ditambahkan.`, { type: room.type, capacity: room.capacity, status: room.status })]);
    return json({ success: true, room: { id, ...room } }, 201);
  } catch (error) {
    console.error("POST /api/admin/rooms failed:", error);
    return json({ success: false, message: "Kamar belum berhasil ditambahkan." }, 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return json({ success: false, message: "Silakan masuk sebagai admin." }, 401);
    if (!adminHasPermission(admin, "rooms.update")) return json({ success: false, message: "Permission tidak mencukupi." }, 403);
    let body: unknown;
    try { body = await request.json(); } catch { return json({ success: false, message: "Isi formulir tidak valid." }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ success: false, message: "Data kamar tidak valid." }, 400);
    const input = body as Record<string, unknown>;
    const db = await getRequestD1();

    if (Array.isArray(input.ids)) {
      if (!input.ids.length || input.ids.length > 100 || input.ids.some((value) => typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)) return json({ success: false, message: "Daftar ID kamar tidak valid (1–100 kamar)." }, 400);
      if (typeof input.status !== "string" || !allowedStatuses.has(input.status)) return json({ success: false, message: "Status operasional tidak valid." }, 400);
      const ids = [...new Set(input.ids as number[])];
      const found = await d1All<{ id: number }>(db, `SELECT id FROM rooms WHERE id IN (${placeholders(ids.length)})`, ids);
      if (found.length !== ids.length) return json({ success: false, message: "Satu atau lebih kamar tidak ditemukan. Tidak ada perubahan dilakukan." }, 404);
      await d1Batch(db, [
        db.prepare(`UPDATE rooms SET status = ? WHERE id IN (${placeholders(ids.length)})`).bind(input.status, ...ids),
        audit(db, admin.id, "room.bulk_status_updated", ids.join(","), `Status ${ids.length} kamar diperbarui menjadi ${input.status}.`, { room_ids: ids, status: input.status }),
      ]);
      return json({ success: true, updated: ids.length, message: `${ids.length} kamar berhasil diperbarui.` });
    }

    const id = input.id;
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) return json({ success: false, message: "ID kamar tidak valid." }, 400);
    const room = parseRoom(input);
    if (!room) return json({ success: false, message: "Nama, tipe, kapasitas (1–20), atau status kamar tidak valid." }, 400);
    const found = await d1First<{ id: number }>(db, "SELECT id FROM rooms WHERE id = ?", [id]);
    if (!found) return json({ success: false, message: "Kamar tidak ditemukan." }, 404);
    await d1Batch(db, [
      db.prepare("UPDATE rooms SET name = ?, type = ?, capacity = ?, status = ? WHERE id = ?").bind(room.name, room.type, room.capacity, room.status, id),
      audit(db, admin.id, "room.updated", id, `Informasi kamar ${room.name} diperbarui.`, { type: room.type, capacity: room.capacity, status: room.status }),
    ]);
    return json({ success: true, room: { id, ...room } });
  } catch (error) {
    console.error("PATCH /api/admin/rooms failed:", error);
    return json({ success: false, message: "Perubahan kamar belum berhasil disimpan." }, 500);
  }
}
