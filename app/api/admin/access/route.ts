import { NextResponse } from "next/server";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";
import { hashPassword, normalizeNawasenaEmail } from "@/lib/admin-auth-crypto.mjs";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const hasAny = (admin: NonNullable<Awaited<ReturnType<typeof getCurrentAdmin>>>, codes: string[]) => codes.some((code) => adminHasPermission(admin, code));
const isAccountStatus = (value: unknown): value is "active" | "disabled" => value === "active" || value === "disabled";
async function addAudit(connection: PoolConnection, actorId: number, action: string, entityType: string, entityId: string | number | null, summary: string, metadata?: Record<string, unknown>) {
  await connection.execute(
    `INSERT INTO audit_logs (actor_user_id, action_code, entity_type, entity_id, summary, metadata)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [actorId, action, entityType, entityId === null ? null : String(entityId), summary.slice(0, 255), metadata ? JSON.stringify(metadata) : null],
  );
}

export async function GET(request: Request) {
  // Reading request-bound data ensures Cache Components executes this private API at request time.
  void request.url;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return json({ success: false, message: "Silakan masuk sebagai admin." }, 401);
    if (!hasAny(admin, ["users.manage_roles", "users.create", "users.update", "roles.manage", "permissions.manage"])) {
      return json({ success: false, message: "Permission tidak mencukupi." }, 403);
    }
    const pool = getPool();
    const [roleRows] = await pool.query<RowDataPacket[]>(
      `SELECT r.id, r.code, r.name, r.description, r.status, p.code AS permission_code
       FROM roles r LEFT JOIN role_permissions rp ON rp.role_id = r.id
       LEFT JOIN permissions p ON p.id = rp.permission_id AND p.status = 'active'
       ORDER BY r.code, p.code`,
    );
    const roleMap = new Map<string, { id: number; code: string; name: string; description: string; status: string; permissions: string[] }>();
    for (const row of roleRows) {
      const code = String(row.code);
      if (!roleMap.has(code)) roleMap.set(code, { id: Number(row.id), code, name: String(row.name), description: String(row.description || ""), status: String(row.status), permissions: [] });
      if (row.permission_code) roleMap.get(code)?.permissions.push(String(row.permission_code));
    }
    const [userRows] = await pool.query<RowDataPacket[]>(
      `SELECT id, name, email, status FROM users
       WHERE LOWER(email) LIKE '%@nawasena.com' AND password_hash IS NOT NULL
       ORDER BY name ASC, id ASC LIMIT 1000`,
    );
    const [assignmentRows] = await pool.query<RowDataPacket[]>(
      `SELECT ur.user_id, r.code AS role_code FROM user_roles ur INNER JOIN roles r ON r.id = ur.role_id`,
    );
    const assignments = new Map<number, string[]>();
    for (const row of assignmentRows) {
      const id = Number(row.user_id); const values = assignments.get(id) ?? [];
      values.push(String(row.role_code)); assignments.set(id, values);
    }
    const [permissionRows] = await pool.query<RowDataPacket[]>(
      "SELECT id, code, name, description, status FROM permissions WHERE status = 'active' ORDER BY code ASC",
    );
    return json({
      success: true,
      users: userRows.map((user) => ({ id: Number(user.id), name: String(user.name), email: String(user.email), status: String(user.status), roles: [...new Set(assignments.get(Number(user.id)) ?? [])].sort() })),
      roles: [...roleMap.values()],
      permissions: permissionRows.map((row) => ({ id: Number(row.id), code: String(row.code), name: String(row.name), description: String(row.description || ""), status: String(row.status) })),
      current_admin_id: admin.id,
      capabilities: {
        can_assign_roles: adminHasPermission(admin, "users.manage_roles"),
        can_create_users: adminHasPermission(admin, "users.create"),
        can_update_users: adminHasPermission(admin, "users.update"),
        can_manage_roles: adminHasPermission(admin, "roles.manage"),
        can_manage_permissions: adminHasPermission(admin, "permissions.manage"),
      },
    });
  } catch (error) {
    console.error("GET /api/admin/access failed:", error);
    return json({ success: false, message: "Data akun, role, dan permission belum dapat dimuat." }, 500);
  }
}

export async function POST(request: Request) {
  let admin;
  try { admin = await getCurrentAdmin(); }
  catch (error) { console.error("POST /api/admin/access session check failed:", error); return json({ success: false, message: "Sesi admin belum dapat diverifikasi." }, 500); }
  if (!admin) return json({ success: false, message: "Silakan masuk sebagai admin." }, 401);
  let body: unknown;
  try { body = await request.json(); } catch { return json({ success: false, message: "Body JSON tidak valid." }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ success: false, message: "Permintaan tidak valid." }, 400);
  const input = body as Record<string, unknown>;
  const action = input.action;
  const pool = getPool();
  let connection: PoolConnection | undefined;
  try {
    if (action === "create_user") {
      if (!adminHasPermission(admin, "users.create")) return json({ success: false, message: "Permission users.create diperlukan." }, 403);
      const name = typeof input.name === "string" ? input.name.trim() : "";
      const email = normalizeNawasenaEmail(input.email);
      const password = typeof input.password === "string" ? input.password : "";
      const roleCode = typeof input.role_code === "string" ? input.role_code.trim() : "";
      if (!name || name.length > 120 || !email || password.length < 14 || password.length > 1024 || /replace-this|change-me|change_me|your-password/i.test(password) || !roleCode) {
        return json({ success: false, message: "Nama, email @nawasena.com, password unik minimal 14 karakter, dan role wajib valid." }, 400);
      }
      if (!adminHasPermission(admin, "users.manage_roles") && roleCode !== "front_desk") return json({ success: false, message: "Akun ini hanya boleh membuat akun dengan role front_desk." }, 403);
      connection = await pool.getConnection(); await connection.beginTransaction();
      const [roles] = await connection.execute<RowDataPacket[]>("SELECT id FROM roles WHERE code = ? AND status = 'active' FOR UPDATE", [roleCode]);
      if (!roles.length) { await connection.rollback(); return json({ success: false, message: "Role aktif tidak ditemukan." }, 404); }
      const [insert] = await connection.execute<ResultSetHeader>(
        "INSERT INTO users (name, email, password_hash, status) VALUES (?, ?, ?, 'active')",
        [name, email, hashPassword(password)],
      );
      await connection.execute("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [insert.insertId, roles[0].id]);
      await addAudit(connection, admin.id, "user.created", "user", insert.insertId, `Akun internal ${email} dibuat.`, { email, role_code: roleCode });
      await connection.commit();
      return json({ success: true, message: `Akun ${email} berhasil dibuat.`, user_id: insert.insertId }, 201);
    }

    if (action === "bulk_status") {
      if (!adminHasPermission(admin, "users.update")) return json({ success: false, message: "Permission users.update diperlukan." }, 403);
      const status = isAccountStatus(input.status) ? input.status : null;
      const rawIds = input.user_ids;
      if (status === null || !Array.isArray(rawIds) || !rawIds.length || rawIds.length > 100 || rawIds.some((id) => typeof id !== "number" || !Number.isSafeInteger(id) || id < 1)) {
        return json({ success: false, message: "Status dan daftar ID akun tidak valid (1–100 akun)." }, 400);
      }
      const ids = [...new Set(rawIds as number[])];
      const placeholders = ids.map(() => "?").join(",");
      connection = await pool.getConnection(); await connection.beginTransaction();
      const [users] = await connection.query<RowDataPacket[]>(
        `SELECT id, email, status FROM users WHERE id IN (${placeholders}) AND LOWER(email) LIKE '%@nawasena.com' AND password_hash IS NOT NULL FOR UPDATE`, ids,
      );
      if (users.length !== ids.length) { await connection.rollback(); return json({ success: false, message: "Satu atau lebih akun internal tidak ditemukan. Tidak ada perubahan dilakukan." }, 404); }
      if (status === "disabled") {
        if (ids.includes(admin.id)) { await connection.rollback(); return json({ success: false, message: "Akun yang sedang digunakan tidak boleh menonaktifkan dirinya sendiri." }, 409); }
        const [totalAdmins] = await connection.execute<RowDataPacket[]>(
          `SELECT COUNT(DISTINCT u.id) AS total FROM users u
           JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
           WHERE r.code = 'super_admin' AND r.status = 'active' AND u.status = 'active' AND u.password_hash IS NOT NULL`,
        );
        const [selectedAdmins] = await connection.query<RowDataPacket[]>(
          `SELECT COUNT(DISTINCT u.id) AS total FROM users u
           JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
           WHERE r.code = 'super_admin' AND r.status = 'active' AND u.status = 'active' AND u.password_hash IS NOT NULL
             AND u.id IN (${placeholders})`, ids,
        );
        if (Number(totalAdmins[0]?.total ?? 0) - Number(selectedAdmins[0]?.total ?? 0) < 1) {
          await connection.rollback(); return json({ success: false, message: "Aksi ini akan menonaktifkan super_admin aktif terakhir. Tidak ada perubahan dilakukan." }, 409);
        }
      }
      await connection.execute(`UPDATE users SET status = ? WHERE id IN (${placeholders})`, [status, ...ids]);
      if (status === "disabled") await connection.execute(`DELETE FROM user_sessions WHERE user_id IN (${placeholders})`, ids);
      await addAudit(connection, admin.id, "user.bulk_status_updated", "user", ids.join(","), `Status ${ids.length} akun internal menjadi ${status}.`, { user_ids: ids, status, sessions_revoked: status === "disabled" });
      await connection.commit();
      return json({ success: true, updated: ids.length, message: `${ids.length} akun internal berhasil ${status === "active" ? "diaktifkan" : "dinonaktifkan"}.` });
    }

    if (action === "set_status" || action === "reset_password") {
      if (!adminHasPermission(admin, "users.update")) return json({ success: false, message: "Permission users.update diperlukan." }, 403);
      const id = input.user_id;
      if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) return json({ success: false, message: "ID akun tidak valid." }, 400);
      const requestedStatus = isAccountStatus(input.status) ? input.status : null;
      if (action === "set_status" && requestedStatus === null) return json({ success: false, message: "Status akun tidak valid." }, 400);
      const password = typeof input.password === "string" ? input.password : "";
      if (action === "reset_password" && (password.length < 14 || password.length > 1024 || /replace-this|change-me|change_me|your-password/i.test(password))) return json({ success: false, message: "Password baru harus unik dan minimal 14 karakter." }, 400);
      connection = await pool.getConnection(); await connection.beginTransaction();
      const [users] = await connection.execute<RowDataPacket[]>(
        `SELECT u.id, u.email, u.status FROM users u
         WHERE u.id = ? AND LOWER(u.email) LIKE '%@nawasena.com' AND u.password_hash IS NOT NULL FOR UPDATE`, [id],
      );
      if (!users.length) { await connection.rollback(); return json({ success: false, message: "Akun internal tidak ditemukan." }, 404); }
      const [roles] = await connection.execute<RowDataPacket[]>(
        `SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?`, [id],
      );
      const isSuperAdmin = roles.some((role) => String(role.code) === "super_admin");
      if (action === "set_status" && requestedStatus === "disabled") {
        if (Number(id) === admin.id) { await connection.rollback(); return json({ success: false, message: "Akun yang sedang digunakan tidak boleh menonaktifkan dirinya sendiri." }, 409); }
        if (isSuperAdmin) {
          const [counts] = await connection.execute<RowDataPacket[]>(
            `SELECT COUNT(DISTINCT u.id) AS total FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
             WHERE r.code = 'super_admin' AND r.status = 'active' AND u.status = 'active' AND u.password_hash IS NOT NULL`,
          );
          if (Number(counts[0]?.total ?? 0) <= 1) { await connection.rollback(); return json({ success: false, message: "Super admin aktif terakhir tidak boleh dinonaktifkan." }, 409); }
        }
      }
      if (action === "set_status") {
        // requestedStatus was validated before opening the transaction.
        if (requestedStatus === null) { await connection.rollback(); return json({ success: false, message: "Status akun tidak valid." }, 400); }
        await connection.execute("UPDATE users SET status = ? WHERE id = ?", [requestedStatus, id]);
        if (requestedStatus === "disabled") await connection.execute("DELETE FROM user_sessions WHERE user_id = ?", [id]);
        await addAudit(connection, admin.id, "user.status_updated", "user", id, `Status akun ${users[0].email} menjadi ${requestedStatus}.`, { status: requestedStatus });
      } else {
        await connection.execute("UPDATE users SET password_hash = ? WHERE id = ?", [hashPassword(password), id]);
        await connection.execute("DELETE FROM user_sessions WHERE user_id = ?", [id]);
        await addAudit(connection, admin.id, "user.password_reset", "user", id, `Password akun ${users[0].email} direset oleh admin.`, { sessions_revoked: true });
      }
      await connection.commit();
      return json({ success: true, message: action === "set_status" ? `Status akun menjadi ${requestedStatus}.` : "Password diperbarui dan sesi lama dicabut." });
    }

    if (action === "assign" || action === "revoke") {
      if (!adminHasPermission(admin, "users.manage_roles")) return json({ success: false, message: "Permission users.manage_roles diperlukan." }, 403);
      const rawIds = Array.isArray(input.user_ids) ? input.user_ids : [input.user_id];
      const roleCode = typeof input.role_code === "string" ? input.role_code.trim() : "";
      if (!rawIds.length || rawIds.length > 100 || rawIds.some((id) => typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) || !roleCode) {
        return json({ success: false, message: "Pilih 1–100 akun valid dan satu role." }, 400);
      }
      const ids = [...new Set(rawIds as number[])];
      connection = await pool.getConnection(); await connection.beginTransaction();
      const [roleRows] = await connection.execute<RowDataPacket[]>("SELECT id, code, status FROM roles WHERE code = ? FOR UPDATE", [roleCode]);
      const role = roleRows[0];
      if (!role || String(role.status) !== "active") { await connection.rollback(); return json({ success: false, message: "Role aktif tidak ditemukan." }, 404); }
      const placeholders = ids.map(() => "?").join(",");
      const [users] = await connection.query<RowDataPacket[]>(
        `SELECT id, email FROM users WHERE id IN (${placeholders}) AND status = 'active' AND password_hash IS NOT NULL AND LOWER(email) LIKE '%@nawasena.com' FOR UPDATE`, ids,
      );
      if (users.length !== ids.length) { await connection.rollback(); return json({ success: false, message: "Satu atau lebih akun tidak ditemukan atau tidak aktif; tidak ada perubahan dilakukan." }, 409); }
      if (action === "assign") {
        for (const id of ids) await connection.execute("INSERT IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)", [id, role.id]);
      } else {
        if (roleCode === "super_admin") {
          const [counts] = await connection.execute<RowDataPacket[]>(
            `SELECT COUNT(DISTINCT u.id) AS total FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
             WHERE r.code = 'super_admin' AND r.status = 'active' AND u.status = 'active' AND u.password_hash IS NOT NULL`,
          );
          const [selectedCounts] = await connection.query<RowDataPacket[]>(
            `SELECT COUNT(DISTINCT ur.user_id) AS total FROM user_roles ur JOIN roles r ON r.id = ur.role_id
             WHERE r.code = 'super_admin' AND ur.user_id IN (${placeholders})`, ids,
          );
          const remaining = Number(counts[0]?.total ?? 0) - Number(selectedCounts[0]?.total ?? 0);
          if (remaining < 1) { await connection.rollback(); return json({ success: false, message: "Role super_admin aktif terakhir tidak boleh dicabut." }, 409); }
        }
        await connection.execute(`DELETE FROM user_roles WHERE user_id IN (${placeholders}) AND role_id = ?`, [...ids, role.id]);
      }
      await addAudit(connection, admin.id, action === "assign" ? "role.assigned" : "role.revoked", "user_role", ids.join(","), `${action === "assign" ? "Role diberikan ke" : "Role dicabut dari"} ${ids.length} akun.`, { user_ids: ids, role_code: roleCode, action });
      await connection.commit();
      return json({ success: true, updated: ids.length, message: action === "assign" ? `Role ${roleCode} diberikan ke ${ids.length} akun.` : `Role ${roleCode} dicabut dari ${ids.length} akun.` });
    }

    return json({ success: false, message: "Aksi akses tidak dikenal." }, 400);
  } catch (error) {
    if (connection) await connection.rollback().catch(() => undefined);
    if (typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "ER_DUP_ENTRY") return json({ success: false, message: "Email tersebut sudah digunakan." }, 409);
    console.error("POST /api/admin/access failed:", error);
    return json({ success: false, message: "Perubahan akun atau assignment role belum dapat disimpan." }, 500);
  } finally { connection?.release(); }
}
