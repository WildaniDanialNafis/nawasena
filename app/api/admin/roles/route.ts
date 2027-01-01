import { NextResponse } from "next/server";
import { d1All, d1Batch, d1First } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";

type RoleRow = { id: number; code: string; name: string; description: string; status: string; created_at?: string | null; user_count?: number; permission_code?: string | null };
type PermissionRow = { id: number; code: string; name: string; description: string; status: string };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const isStatus = (value: unknown): value is "active" | "disabled" => value === "active" || value === "disabled";
const validCode = (value: unknown): value is string => typeof value === "string" && /^[a-z][a-z0-9_]{2,59}$/.test(value);
const validText = (value: unknown, max: number): value is string => typeof value === "string" && value.trim().length > 0 && value.trim().length <= max;
const placeholders = (count: number) => Array.from({ length: count }, () => "?").join(", ");
const audit = (db: Awaited<ReturnType<typeof getRequestD1>>, actorId: number, action: string, entityId: string | number | null, summary: string, metadata?: Record<string, unknown>) =>
  db.prepare("INSERT INTO audit_logs (actor_user_id, action_code, entity_type, entity_id, summary, metadata) VALUES (?, ?, 'role', ?, ?, ?)")
    .bind(actorId, action, entityId === null ? null : String(entityId), summary.slice(0, 255), metadata ? JSON.stringify(metadata) : null);

export async function GET(request: Request) {
  void request.url;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return json({ success: false, message: "Silakan masuk sebagai admin." }, 401);
    if (!["roles.manage", "permissions.manage", "users.manage_roles"].some((code) => adminHasPermission(admin, code))) return json({ success: false, message: "Permission tidak mencukupi." }, 403);
    const db = await getRequestD1();
    const permissions = await d1All<PermissionRow>(db, "SELECT id, code, name, description, status FROM permissions ORDER BY code ASC");
    const rows = await d1All<RoleRow>(db,
      `SELECT r.id, r.code, r.name, r.description, r.status, r.created_at,
              COUNT(DISTINCT ur.user_id) AS user_count, p.code AS permission_code
       FROM roles r LEFT JOIN user_roles ur ON ur.role_id = r.id
       LEFT JOIN role_permissions rp ON rp.role_id = r.id
       LEFT JOIN permissions p ON p.id = rp.permission_id AND p.status = 'active'
       GROUP BY r.id, r.code, r.name, r.description, r.status, r.created_at, p.code
       ORDER BY CASE WHEN r.code = 'super_admin' THEN 0 ELSE 1 END, r.name, p.code`);
    const map = new Map<number, Omit<RoleRow, "permission_code"> & { permissions: string[] }>();
    for (const row of rows) {
      if (!map.has(row.id)) map.set(row.id, { id: Number(row.id), code: row.code, name: row.name, description: row.description ?? "", status: row.status, created_at: row.created_at ?? null, user_count: Number(row.user_count ?? 0), permissions: [] });
      if (row.permission_code) map.get(row.id)?.permissions.push(row.permission_code);
    }
    return json({ success: true, roles: [...map.values()], permissions });
  } catch (error) {
    console.error("GET /api/admin/roles failed:", error);
    return json({ success: false, message: "Katalog role dan permission belum dapat dimuat." }, 500);
  }
}

export async function POST(request: Request) {
  const admin = await getCurrentAdmin().catch(() => null);
  if (!admin) return json({ success: false, message: "Silakan masuk sebagai admin." }, 401);
  let body: unknown;
  try { body = await request.json(); } catch { return json({ success: false, message: "Body JSON tidak valid." }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ success: false, message: "Permintaan tidak valid." }, 400);
  const input = body as Record<string, unknown>;
  const action = input.action;
  try {
    const db = await getRequestD1();
    if (action === "create") {
      if (!adminHasPermission(admin, "roles.manage")) return json({ success: false, message: "Permission roles.manage diperlukan." }, 403);
      if (!validCode(input.code) || !validText(input.name, 100) || (input.description !== undefined && (typeof input.description !== "string" || input.description.length > 255)) || input.code === "super_admin") return json({ success: false, message: "Kode/nama/deskripsi role tidak valid atau kode dicadangkan." }, 400);
      const raw = input.permission_codes ?? [];
      if (!Array.isArray(raw) || raw.length > 100 || raw.some((x) => typeof x !== "string")) return json({ success: false, message: "Daftar permission tidak valid." }, 400);
      if (raw.length && !adminHasPermission(admin, "permissions.manage")) return json({ success: false, message: "Permission permissions.manage diperlukan untuk menetapkan hak akses." }, 403);
      const codes = [...new Set(raw as string[])];
      const found = codes.length ? await d1All<{ id: number; code: string }>(db, `SELECT id, code FROM permissions WHERE status = 'active' AND code IN (${placeholders(codes.length)})`, codes) : [];
      if (found.length !== codes.length) return json({ success: false, message: "Ada permission yang tidak dikenal atau tidak aktif." }, 400);
      const code = input.code;
      // Resolve the unique role code inside the atomic batch; recheck permission
      // identity/status at write time. NULL violates role_permissions NOT NULL.
      const [insert] = await d1Batch(db, [
        db.prepare("INSERT INTO roles (code, name, description, status) VALUES (?, ?, ?, 'active')")
          .bind(code, input.name.trim(), typeof input.description === "string" ? input.description.trim() : ""),
        ...found.map((p) => db.prepare(`INSERT INTO role_permissions (role_id, permission_id)
          VALUES ((SELECT id FROM roles WHERE code = ?),
                  (SELECT id FROM permissions WHERE id = ? AND code = ? AND status = 'active'))`)
          .bind(code, p.id, p.code)),
        db.prepare(`INSERT INTO audit_logs (actor_user_id, action_code, entity_type, entity_id, summary, metadata)
          VALUES (?, 'role.created', 'role', (SELECT CAST(id AS TEXT) FROM roles WHERE code = ?), ?, ?)`)
          .bind(admin.id, code, `Role ${code} dibuat.`.slice(0, 255), JSON.stringify({ code, permission_count: codes.length })),
      ]);
      return json({ success: true, message: `Role ${code} berhasil dibuat.`, role_id: insert.meta.last_row_id }, 201);
    }
    if (action === "bulk_status") {
      if (!adminHasPermission(admin, "roles.manage")) return json({ success: false, message: "Permission roles.manage diperlukan." }, 403);
      const idsRaw = input.ids;
      if (!isStatus(input.status) || !Array.isArray(idsRaw) || !idsRaw.length || idsRaw.length > 100 || idsRaw.some((x) => typeof x !== "number" || !Number.isSafeInteger(x) || x < 1)) return json({ success: false, message: "Status dan daftar ID role tidak valid (1–100 role)." }, 400);
      const ids = [...new Set(idsRaw as number[])];
      const roles = await d1All<{ id: number; code: string }>(db, `SELECT id, code FROM roles WHERE id IN (${placeholders(ids.length)})`, ids);
      if (roles.length !== ids.length) return json({ success: false, message: "Satu atau lebih role tidak ditemukan. Tidak ada perubahan dilakukan." }, 404);
      if (input.status === "disabled" && roles.some((r) => r.code === "super_admin")) return json({ success: false, message: "Role super_admin tidak dapat dinonaktifkan." }, 409);
      await d1Batch(db, [
        db.prepare(`UPDATE roles SET status = ? WHERE id IN (${placeholders(ids.length)})`).bind(input.status, ...ids),
        audit(db, admin.id, "role.bulk_status_updated", ids.join(","), `${ids.length} role diubah menjadi ${input.status}.`, { role_ids: ids, status: input.status }),
      ]);
      return json({ success: true, updated: ids.length, message: `${ids.length} role berhasil ${input.status === "active" ? "diaktifkan" : "dinonaktifkan"}.` });
    }
    if (action === "update") {
      const hasMetadata = input.name !== undefined || input.description !== undefined || input.status !== undefined;
      const hasPermissions = input.permission_codes !== undefined;
      if (hasMetadata && !adminHasPermission(admin, "roles.manage")) return json({ success: false, message: "Permission roles.manage diperlukan." }, 403);
      if (hasPermissions && !adminHasPermission(admin, "permissions.manage")) return json({ success: false, message: "Permission permissions.manage diperlukan." }, 403);
      if (typeof input.id !== "number" || !Number.isSafeInteger(input.id) || input.id < 1) return json({ success: false, message: "ID role tidak valid." }, 400);
      const role = await d1First<{ id: number; code: string; name: string; description: string; status: string }>(db, "SELECT id, code, name, description, status FROM roles WHERE id = ?", [input.id]);
      if (!role) return json({ success: false, message: "Role tidak ditemukan." }, 404);
      if (role.code === "super_admin" && (hasMetadata || hasPermissions)) return json({ success: false, message: "Role super_admin dilindungi dan tidak dapat diubah melalui editor role." }, 409);
      if (input.status !== undefined && !isStatus(input.status)) return json({ success: false, message: "Status role tidak valid." }, 400);
      if (input.name !== undefined && !validText(input.name, 100)) return json({ success: false, message: "Nama role harus berisi 1–100 karakter." }, 400);
      if (input.description !== undefined && (typeof input.description !== "string" || input.description.length > 255)) return json({ success: false, message: "Deskripsi role maksimal 255 karakter." }, 400);
      const statements = [];
      if (hasMetadata) statements.push(db.prepare("UPDATE roles SET name = ?, description = ?, status = ? WHERE id = ?").bind(input.name === undefined ? role.name : String(input.name).trim(), input.description === undefined ? role.description : String(input.description).trim(), input.status === undefined ? role.status : input.status, input.id));
      if (hasPermissions) {
        if (!Array.isArray(input.permission_codes) || input.permission_codes.length > 100 || input.permission_codes.some((x) => typeof x !== "string")) return json({ success: false, message: "Daftar permission tidak valid." }, 400);
        const codes = [...new Set(input.permission_codes as string[])];
        const found = codes.length ? await d1All<{ id: number; code: string }>(db, `SELECT id, code FROM permissions WHERE status = 'active' AND code IN (${placeholders(codes.length)})`, codes) : [];
        if (found.length !== codes.length) return json({ success: false, message: "Ada permission yang tidak dikenal atau tidak aktif." }, 400);
        statements.push(db.prepare("DELETE FROM role_permissions WHERE role_id = ?").bind(input.id));
        for (const p of found) statements.push(db.prepare("INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)").bind(input.id, p.id));
      }
      statements.push(audit(db, admin.id, hasPermissions ? "role.permissions_updated" : "role.updated", input.id, `Role ${role.code} diperbarui.`, { metadata_fields: { hasMetadata, hasPermissions }, status: input.status ?? role.status }));
      await d1Batch(db, statements);
      return json({ success: true, message: `Role ${role.code} berhasil diperbarui.` });
    }
    return json({ success: false, message: "Aksi role tidak dikenal." }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/UNIQUE constraint failed: roles\.code/i.test(message)) return json({ success: false, message: "Kode role tersebut sudah digunakan." }, 409);
    console.error("POST /api/admin/roles failed:", error);
    return json({ success: false, message: "Perubahan role atau permission gagal disimpan." }, 500);
  }
}
