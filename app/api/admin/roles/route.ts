import { NextResponse } from "next/server";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const isRoleStatus = (value: unknown): value is "active" | "disabled" => value === "active" || value === "disabled";
const validRoleCode = (value: unknown): value is string => typeof value === "string" && /^[a-z][a-z0-9_]{2,59}$/.test(value);
const validText = (value: unknown, max: number): value is string => typeof value === "string" && value.trim().length > 0 && value.trim().length <= max;

async function addAudit(connection: PoolConnection, actorId: number, action: string, entityId: string | number | null, summary: string, metadata?: Record<string, unknown>) {
  await connection.execute(
    `INSERT INTO audit_logs (actor_user_id, action_code, entity_type, entity_id, summary, metadata)
     VALUES (?, ?, 'role', ?, ?, ?)`,
    [actorId, action, entityId === null ? null : String(entityId), summary.slice(0, 255), metadata ? JSON.stringify(metadata) : null],
  );
}

export async function GET(request: Request) {
  // Reading request-bound data ensures Cache Components executes this private API at request time.
  void request.url;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return json({ success: false, message: "Silakan masuk sebagai admin." }, 401);
    if (!adminHasPermission(admin, "roles.manage") && !adminHasPermission(admin, "permissions.manage") && !adminHasPermission(admin, "users.manage_roles")) {
      return json({ success: false, message: "Permission tidak mencukupi." }, 403);
    }
    const pool = getPool();
    const [permissionRows] = await pool.query<RowDataPacket[]>(
      "SELECT id, code, name, description, status FROM permissions ORDER BY code ASC",
    );
    const [roleRows] = await pool.query<RowDataPacket[]>(
      `SELECT r.id, r.code, r.name, r.description, r.status, r.created_at,
              COUNT(DISTINCT ur.user_id) AS user_count, p.code AS permission_code
       FROM roles r
       LEFT JOIN user_roles ur ON ur.role_id = r.id
       LEFT JOIN role_permissions rp ON rp.role_id = r.id
       LEFT JOIN permissions p ON p.id = rp.permission_id AND p.status = 'active'
       GROUP BY r.id, r.code, r.name, r.description, r.status, r.created_at, p.code
       ORDER BY (r.code = 'super_admin') DESC, r.name ASC, p.code ASC`,
    );
    const roleMap = new Map<number, { id: number; code: string; name: string; description: string; status: string; created_at: string | null; user_count: number; permissions: string[] }>();
    for (const row of roleRows) {
      const id = Number(row.id);
      if (!roleMap.has(id)) roleMap.set(id, {
        id, code: String(row.code), name: String(row.name), description: String(row.description ?? ""), status: String(row.status),
        created_at: row.created_at ? String(row.created_at) : null, user_count: Number(row.user_count ?? 0), permissions: [],
      });
      if (row.permission_code) roleMap.get(id)?.permissions.push(String(row.permission_code));
    }
    return json({ success: true, roles: [...roleMap.values()], permissions: permissionRows.map((row) => ({ id: Number(row.id), code: String(row.code), name: String(row.name), description: String(row.description ?? ""), status: String(row.status) })) });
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
  const pool = getPool();
  let connection: PoolConnection | undefined;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    if (action === "create") {
      if (!adminHasPermission(admin, "roles.manage")) { await connection.rollback(); return json({ success: false, message: "Permission roles.manage diperlukan." }, 403); }
      if (!validRoleCode(input.code) || !validText(input.name, 100) || (input.description !== undefined && (typeof input.description !== "string" || input.description.length > 255))) {
        await connection.rollback(); return json({ success: false, message: "Kode role harus berupa slug huruf kecil, nama maksimal 100 karakter, dan deskripsi maksimal 255 karakter." }, 400);
      }
      if (input.code === "super_admin") { await connection.rollback(); return json({ success: false, message: "Kode role super_admin dicadangkan." }, 400); }
      const permissionCodes = input.permission_codes === undefined ? [] : input.permission_codes;
      if (!Array.isArray(permissionCodes) || permissionCodes.some((value) => typeof value !== "string") || permissionCodes.length > 100) {
        await connection.rollback(); return json({ success: false, message: "Daftar permission tidak valid." }, 400);
      }
      if (permissionCodes.length && !adminHasPermission(admin, "permissions.manage")) {
        await connection.rollback(); return json({ success: false, message: "Permission permissions.manage diperlukan untuk menetapkan hak akses." }, 403);
      }
      const uniqueCodes = [...new Set(permissionCodes as string[])];
      const [permissionRows] = await connection.query<RowDataPacket[]>(
        `SELECT id, code FROM permissions WHERE status = 'active' AND code IN (${uniqueCodes.length ? uniqueCodes.map(() => "?").join(",") : "NULL"})`, uniqueCodes,
      );
      if (permissionRows.length !== uniqueCodes.length) { await connection.rollback(); return json({ success: false, message: "Ada permission yang tidak dikenal atau tidak aktif." }, 400); }
      const [insert] = await connection.execute<ResultSetHeader>(
        "INSERT INTO roles (code, name, description, status) VALUES (?, ?, ?, 'active')",
        [input.code, input.name.trim(), typeof input.description === "string" ? input.description.trim() : ""],
      );
      for (const permission of permissionRows) {
        await connection.execute("INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)", [insert.insertId, permission.id]);
      }
      await addAudit(connection, admin.id, "role.created", insert.insertId, `Role ${input.code} dibuat.`, { code: input.code, permission_count: uniqueCodes.length });
      await connection.commit();
      return json({ success: true, message: `Role ${input.code} berhasil dibuat.`, role_id: insert.insertId }, 201);
    }

    if (action === "bulk_status") {
      if (!adminHasPermission(admin, "roles.manage")) { await connection.rollback(); return json({ success: false, message: "Permission roles.manage diperlukan." }, 403); }
      const status = isRoleStatus(input.status) ? input.status : null;
      const rawIds = input.ids;
      if (status === null || !Array.isArray(rawIds) || !rawIds.length || rawIds.length > 100 || rawIds.some((value) => typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)) {
        await connection.rollback(); return json({ success: false, message: "Status dan daftar ID role tidak valid (1–100 role)." }, 400);
      }
      const ids = [...new Set(rawIds as number[])];
      const placeholders = ids.map(() => "?").join(",");
      const [roles] = await connection.query<RowDataPacket[]>(`SELECT id, code FROM roles WHERE id IN (${placeholders}) FOR UPDATE`, ids);
      if (roles.length !== ids.length) { await connection.rollback(); return json({ success: false, message: "Satu atau lebih role tidak ditemukan. Tidak ada perubahan dilakukan." }, 404); }
      if (status === "disabled" && roles.some((role) => String(role.code) === "super_admin")) {
        await connection.rollback(); return json({ success: false, message: "Role super_admin tidak dapat dinonaktifkan." }, 409);
      }
      await connection.execute(`UPDATE roles SET status = ? WHERE id IN (${placeholders})`, [status, ...ids]);
      await addAudit(connection, admin.id, "role.bulk_status_updated", ids.join(","), `${ids.length} role diubah menjadi ${status}.`, { role_ids: ids, status });
      await connection.commit();
      return json({ success: true, updated: ids.length, message: `${ids.length} role berhasil ${status === "active" ? "diaktifkan" : "dinonaktifkan"}.` });
    }

    if (action === "update") {
      const hasMetadata = input.name !== undefined || input.description !== undefined || input.status !== undefined;
      const hasPermissions = input.permission_codes !== undefined;
      if (hasMetadata && !adminHasPermission(admin, "roles.manage")) { await connection.rollback(); return json({ success: false, message: "Permission roles.manage diperlukan." }, 403); }
      if (hasPermissions && !adminHasPermission(admin, "permissions.manage")) { await connection.rollback(); return json({ success: false, message: "Permission permissions.manage diperlukan." }, 403); }
      const roleId = input.id;
      if (typeof roleId !== "number" || !Number.isSafeInteger(roleId) || roleId < 1) { await connection.rollback(); return json({ success: false, message: "ID role tidak valid." }, 400); }
      const [roleRows] = await connection.execute<RowDataPacket[]>("SELECT id, code, name, description, status FROM roles WHERE id = ? FOR UPDATE", [roleId]);
      const role = roleRows[0];
      if (!role) { await connection.rollback(); return json({ success: false, message: "Role tidak ditemukan." }, 404); }
      const roleCode = String(role.code);
      if (roleCode === "super_admin" && (hasMetadata || hasPermissions)) {
        await connection.rollback(); return json({ success: false, message: "Role super_admin dilindungi dan tidak dapat diubah melalui editor role." }, 409);
      }
      if (input.status !== undefined && !["active", "disabled"].includes(String(input.status))) { await connection.rollback(); return json({ success: false, message: "Status role tidak valid." }, 400); }
      if (roleCode === "super_admin" && input.status === "disabled") { await connection.rollback(); return json({ success: false, message: "Role super_admin tidak boleh dinonaktifkan." }, 409); }
      if (input.name !== undefined && !validText(input.name, 100)) { await connection.rollback(); return json({ success: false, message: "Nama role harus berisi 1–100 karakter." }, 400); }
      if (input.description !== undefined && (typeof input.description !== "string" || input.description.length > 255)) { await connection.rollback(); return json({ success: false, message: "Deskripsi role maksimal 255 karakter." }, 400); }
      if (hasMetadata) {
        await connection.execute(
          "UPDATE roles SET name = ?, description = ?, status = ? WHERE id = ?",
          [input.name === undefined ? role.name : String(input.name).trim(), input.description === undefined ? role.description : String(input.description).trim(), input.status === undefined ? role.status : input.status, roleId],
        );
      }
      if (hasPermissions) {
        if (roleCode === "super_admin") { await connection.rollback(); return json({ success: false, message: "Permission super_admin dikunci agar akses pemulihan sistem tidak hilang." }, 409); }
        if (!Array.isArray(input.permission_codes) || input.permission_codes.some((value) => typeof value !== "string") || input.permission_codes.length > 100) {
          await connection.rollback(); return json({ success: false, message: "Daftar permission tidak valid." }, 400);
        }
        const uniqueCodes = [...new Set(input.permission_codes as string[])];
        const [permissionRows] = await connection.query<RowDataPacket[]>(
          `SELECT id, code FROM permissions WHERE status = 'active' AND code IN (${uniqueCodes.length ? uniqueCodes.map(() => "?").join(",") : "NULL"})`, uniqueCodes,
        );
        if (permissionRows.length !== uniqueCodes.length) { await connection.rollback(); return json({ success: false, message: "Ada permission yang tidak dikenal atau tidak aktif." }, 400); }
        await connection.execute("DELETE FROM role_permissions WHERE role_id = ?", [roleId]);
        for (const permission of permissionRows) await connection.execute("INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)", [roleId, permission.id]);
      }
      await addAudit(connection, admin.id, hasPermissions ? "role.permissions_updated" : "role.updated", roleId, `Role ${roleCode} diperbarui.`, { metadata_fields: { hasMetadata, hasPermissions }, status: input.status ?? role.status });
      await connection.commit();
      return json({ success: true, message: `Role ${roleCode} berhasil diperbarui.` });
    }

    await connection.rollback();
    return json({ success: false, message: "Aksi role tidak dikenal." }, 400);
  } catch (error) {
    if (connection) await connection.rollback().catch(() => undefined);
    if (typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "ER_DUP_ENTRY") {
      return json({ success: false, message: "Kode role tersebut sudah digunakan." }, 409);
    }
    console.error("POST /api/admin/roles failed:", error);
    return json({ success: false, message: "Perubahan role atau permission gagal disimpan." }, 500);
  } finally { connection?.release(); }
}
