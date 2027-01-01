import { NextResponse } from "next/server";
import { d1All, d1Batch, d1First } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";
import { hashPassword, normalizeNawasenaEmail } from "@/lib/admin-auth-crypto.mjs";

type UserRow = { id: number; name: string; email: string; status: string };
type RoleRow = { id: number; code: string; name: string; description: string; status: string; permission_code?: string | null };
type PermissionRow = { id: number; code: string; name: string; description: string; status: string };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const hasAny = (admin: NonNullable<Awaited<ReturnType<typeof getCurrentAdmin>>>, codes: string[]) => codes.some((code) => adminHasPermission(admin, code));
const isAccountStatus = (value: unknown): value is "active" | "disabled" => value === "active" || value === "disabled";
const placeholders = (count: number) => Array.from({ length: count }, () => "?").join(", ");
const audit = (db: Awaited<ReturnType<typeof getRequestD1>>, actorId: number, action: string, entityType: string, entityId: string | number | null, summary: string, metadata?: Record<string, unknown>) =>
  db.prepare(`INSERT INTO audit_logs (actor_user_id, action_code, entity_type, entity_id, summary, metadata)
    VALUES (?, ?, ?, ?, ?, ?)`).bind(actorId, action, entityType, entityId === null ? null : String(entityId).slice(0, 120), summary.slice(0, 255), metadata ? JSON.stringify(metadata) : null);

// This must be the final statement of the same D1 batch as the mutation.
// A NULL summary violates audit_logs.summary NOT NULL, aborting the entire
// batch (including session revocation). This checks the POST-mutation state,
// not the possibly stale preliminary count. A single non-super-admin target
// retains the existing set_status behavior when no super_admin has been seeded.
const guardedSuperAdminAudit = (db: Awaited<ReturnType<typeof getRequestD1>>, actorId: number, action: string, entityType: string, entityId: string | number, summary: string, metadata: Record<string, unknown>, nonSuperTargetId: number | null = null) =>
  db.prepare(`INSERT INTO audit_logs (actor_user_id, action_code, entity_type, entity_id, summary, metadata)
    VALUES (?, ?, ?, ?, CASE WHEN EXISTS (
      SELECT 1 FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
      WHERE r.code = 'super_admin' AND r.status = 'active' AND u.status = 'active'
        AND u.password_hash IS NOT NULL AND lower(u.email) LIKE '%@nawasena.com'
    ) OR (? IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
      WHERE ur.user_id = ? AND r.code = 'super_admin'
    )) THEN ? ELSE NULL END, ?)`)
    .bind(actorId, action, entityType, String(entityId).slice(0, 120), nonSuperTargetId, nonSuperTargetId, summary.slice(0, 255), JSON.stringify(metadata));

export async function GET(request: Request) {
  void request.url;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return json({ success: false, message: "Silakan masuk sebagai admin." }, 401);
    if (!hasAny(admin, ["users.manage_roles", "users.create", "users.update", "roles.manage", "permissions.manage"])) return json({ success: false, message: "Permission tidak mencukupi." }, 403);
    const db = await getRequestD1();
    const roleRows = await d1All<RoleRow>(db,
      `SELECT r.id, r.code, r.name, r.description, r.status, p.code AS permission_code
       FROM roles r LEFT JOIN role_permissions rp ON rp.role_id = r.id
       LEFT JOIN permissions p ON p.id = rp.permission_id AND p.status = 'active'
       ORDER BY r.code, p.code`);
    const roleMap = new Map<string, { id: number; code: string; name: string; description: string; status: string; permissions: string[] }>();
    for (const row of roleRows) {
      if (!roleMap.has(row.code)) roleMap.set(row.code, { id: Number(row.id), code: row.code, name: row.name, description: row.description || "", status: row.status, permissions: [] });
      if (row.permission_code) roleMap.get(row.code)?.permissions.push(row.permission_code);
    }
    const users = await d1All<UserRow>(db,
      `SELECT id, name, email, status FROM users
       WHERE lower(email) LIKE '%@nawasena.com' AND password_hash IS NOT NULL
       ORDER BY name ASC, id ASC LIMIT 1000`);
    const assignmentRows = await d1All<{ user_id: number; role_code: string }>(db,
      `SELECT ur.user_id, r.code AS role_code FROM user_roles ur
       INNER JOIN roles r ON r.id = ur.role_id ORDER BY ur.user_id, r.code`);
    const assignments = new Map<number, string[]>();
    for (const row of assignmentRows) assignments.set(Number(row.user_id), [...(assignments.get(Number(row.user_id)) ?? []), row.role_code]);
    const permissions = await d1All<PermissionRow>(db,
      "SELECT id, code, name, description, status FROM permissions WHERE status = 'active' ORDER BY code ASC");
    return json({
      success: true,
      users: users.map((user) => ({ id: Number(user.id), name: user.name, email: user.email, status: user.status, roles: [...new Set(assignments.get(Number(user.id)) ?? [])].sort() })),
      roles: [...roleMap.values()],
      permissions,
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
  try {
    const db = await getRequestD1();

    if (action === "create_user") {
      if (!adminHasPermission(admin, "users.create")) return json({ success: false, message: "Permission users.create diperlukan." }, 403);
      const name = typeof input.name === "string" ? input.name.trim() : "";
      const email = normalizeNawasenaEmail(input.email);
      const password = typeof input.password === "string" ? input.password : "";
      const roleCode = typeof input.role_code === "string" ? input.role_code.trim() : "";
      if (!name || name.length > 120 || !email || password.length < 14 || password.length > 1024 || /replace-this|change-me|change_me|your-password/i.test(password) || !roleCode) return json({ success: false, message: "Nama, email @nawasena.com, password unik minimal 14 karakter, dan role wajib valid." }, 400);
      if (!adminHasPermission(admin, "users.manage_roles") && roleCode !== "front_desk") return json({ success: false, message: "Akun ini hanya boleh membuat akun dengan role front_desk." }, 403);
      const role = await d1First<{ id: number }>(db, "SELECT id FROM roles WHERE code = ? AND status = 'active'", [roleCode]);
      if (!role) return json({ success: false, message: "Role aktif tidak ditemukan." }, 404);
      // The email is UNIQUE (NOCASE). Resolve the newly inserted ID inside
      // this transaction, not with a separate read or last_insert_rowid().
      // A missing/inactive role yields NULL and aborts the NOT NULL insert.
      const [inserted] = await d1Batch(db, [
        db.prepare("INSERT INTO users (name, email, password_hash, status) VALUES (?, ?, ?, 'active')")
          .bind(name, email, hashPassword(password)),
        db.prepare(`INSERT INTO user_roles (user_id, role_id)
          VALUES ((SELECT id FROM users WHERE email = ?),
                  (SELECT id FROM roles WHERE id = ? AND code = ? AND status = 'active'))`)
          .bind(email, role.id, roleCode),
        db.prepare(`INSERT INTO audit_logs (actor_user_id, action_code, entity_type, entity_id, summary, metadata)
          VALUES (?, 'user.created', 'user', (SELECT CAST(id AS TEXT) FROM users WHERE email = ?), ?, ?)`)
          .bind(admin.id, email, `Akun internal ${email} dibuat.`.slice(0, 255), JSON.stringify({ email, role_code: roleCode })),
      ]);
      return json({ success: true, message: `Akun ${email} berhasil dibuat.`, user_id: Number(inserted.meta.last_row_id) }, 201);
    }

    if (action === "bulk_status") {
      if (!adminHasPermission(admin, "users.update")) return json({ success: false, message: "Permission users.update diperlukan." }, 403);
      const status = isAccountStatus(input.status) ? input.status : null;
      const rawIds = input.user_ids;
      if (!status || !Array.isArray(rawIds) || !rawIds.length || rawIds.length > 100 || rawIds.some((id) => typeof id !== "number" || !Number.isSafeInteger(id) || id < 1)) return json({ success: false, message: "Status dan daftar ID akun tidak valid (1–100 akun)." }, 400);
      const ids = [...new Set(rawIds as number[])];
      const marks = placeholders(ids.length);
      const users = await d1All<UserRow & { password_hash?: string | null }>(db,
        `SELECT id, name, email, status, password_hash FROM users WHERE id IN (${marks}) AND lower(email) LIKE '%@nawasena.com' AND password_hash IS NOT NULL`, ids);
      if (users.length !== ids.length) return json({ success: false, message: "Satu atau lebih akun internal tidak ditemukan. Tidak ada perubahan dilakukan." }, 404);
      if (status === "disabled") {
        if (ids.includes(admin.id)) return json({ success: false, message: "Akun yang sedang digunakan tidak boleh menonaktifkan dirinya sendiri." }, 409);
        const counts = await d1First<{ total: number }>(db,
          `SELECT COUNT(DISTINCT u.id) AS total FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
           WHERE r.code = 'super_admin' AND r.status = 'active' AND u.status = 'active' AND u.password_hash IS NOT NULL`);
        const selected = await d1First<{ total: number }>(db,
          `SELECT COUNT(DISTINCT u.id) AS total FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
           WHERE r.code = 'super_admin' AND r.status = 'active' AND u.status = 'active' AND u.password_hash IS NOT NULL AND u.id IN (${marks})`, ids);
        if (Number(counts?.total ?? 0) - Number(selected?.total ?? 0) < 1) return json({ success: false, message: "Aksi ini akan menonaktifkan super_admin aktif terakhir. Tidak ada perubahan dilakukan." }, 409);
      }
      // Use one bound JSON array so the existing limit of 100 IDs also fits
      // D1's 100-parameter limit when the status value is bound.
      const idsJson = JSON.stringify(ids);
      const statements = [db.prepare("UPDATE users SET status = ? WHERE id IN (SELECT value FROM json_each(?))").bind(status, idsJson)];
      if (status === "disabled") statements.push(db.prepare("DELETE FROM user_sessions WHERE user_id IN (SELECT value FROM json_each(?))").bind(idsJson));
      const statusAudit = status === "disabled" ? guardedSuperAdminAudit : audit;
      statements.push(statusAudit(db, admin.id, "user.bulk_status_updated", "user", ids.join(","), `Status ${ids.length} akun internal menjadi ${status}.`, { user_ids: ids, status, sessions_revoked: status === "disabled" }));
      await d1Batch(db, statements);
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
      const user = await d1First<UserRow>(db,
        "SELECT id, name, email, status FROM users WHERE id = ? AND lower(email) LIKE '%@nawasena.com' AND password_hash IS NOT NULL", [id]);
      if (!user) return json({ success: false, message: "Akun internal tidak ditemukan." }, 404);
      const roles = await d1All<{ code: string }>(db, "SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?", [id]);
      const isSuperAdmin = roles.some((role) => role.code === "super_admin");
      if (action === "set_status" && requestedStatus === "disabled") {
        if (id === admin.id) return json({ success: false, message: "Akun yang sedang digunakan tidak boleh menonaktifkan dirinya sendiri." }, 409);
        if (isSuperAdmin) {
          const counts = await d1First<{ total: number }>(db,
            `SELECT COUNT(DISTINCT u.id) AS total FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
             WHERE r.code = 'super_admin' AND r.status = 'active' AND u.status = 'active' AND u.password_hash IS NOT NULL`);
          if (Number(counts?.total ?? 0) <= 1) return json({ success: false, message: "Super admin aktif terakhir tidak boleh dinonaktifkan." }, 409);
        }
      }
      if (action === "set_status") {
        await d1Batch(db, [
          db.prepare("UPDATE users SET status = ? WHERE id = ?").bind(requestedStatus as string, id),
          ...(requestedStatus === "disabled" ? [db.prepare("DELETE FROM user_sessions WHERE user_id = ?").bind(id)] : []),
          requestedStatus === "disabled"
            ? guardedSuperAdminAudit(db, admin.id, "user.status_updated", "user", id, `Status akun ${user.email} menjadi ${requestedStatus}.`, { status: requestedStatus }, id)
            : audit(db, admin.id, "user.status_updated", "user", id, `Status akun ${user.email} menjadi ${requestedStatus}.`, { status: requestedStatus }),
        ]);
      } else {
        await d1Batch(db, [
          db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(hashPassword(password), id),
          db.prepare("DELETE FROM user_sessions WHERE user_id = ?").bind(id),
          audit(db, admin.id, "user.password_reset", "user", id, `Password akun ${user.email} direset oleh admin.`, { sessions_revoked: true }),
        ]);
      }
      return json({ success: true, message: action === "set_status" ? `Status akun menjadi ${requestedStatus}.` : "Password diperbarui dan sesi lama dicabut." });
    }

    if (action === "assign" || action === "revoke") {
      if (!adminHasPermission(admin, "users.manage_roles")) return json({ success: false, message: "Permission users.manage_roles diperlukan." }, 403);
      const rawIds = Array.isArray(input.user_ids) ? input.user_ids : [input.user_id];
      const roleCode = typeof input.role_code === "string" ? input.role_code.trim() : "";
      if (!rawIds.length || rawIds.length > 100 || rawIds.some((id) => typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) || !roleCode) return json({ success: false, message: "Pilih 1–100 akun valid dan satu role." }, 400);
      const ids = [...new Set(rawIds as number[])];
      const marks = placeholders(ids.length);
      const role = await d1First<{ id: number; code: string; status: string }>(db, "SELECT id, code, status FROM roles WHERE code = ?", [roleCode]);
      if (!role || role.status !== "active") return json({ success: false, message: "Role aktif tidak ditemukan." }, 404);
      const users = await d1All<UserRow>(db,
        `SELECT id, name, email, status FROM users WHERE id IN (${marks}) AND status = 'active' AND password_hash IS NOT NULL AND lower(email) LIKE '%@nawasena.com'`, ids);
      if (users.length !== ids.length) return json({ success: false, message: "Satu atau lebih akun tidak ditemukan atau tidak aktif; tidak ada perubahan dilakukan." }, 409);
      if (action === "assign") {
        await d1Batch(db, [
          ...ids.map((id) => db.prepare("INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)").bind(id, role.id)),
          audit(db, admin.id, "role.assigned", "user_role", ids.join(","), `Role diberikan ke ${ids.length} akun.`, { user_ids: ids, role_code: roleCode, action }),
        ]);
      } else {
        if (roleCode === "super_admin") {
          const counts = await d1First<{ total: number }>(db,
            `SELECT COUNT(DISTINCT u.id) AS total FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
             WHERE r.code = 'super_admin' AND r.status = 'active' AND u.status = 'active' AND u.password_hash IS NOT NULL`);
          const selected = await d1First<{ total: number }>(db,
            `SELECT COUNT(DISTINCT ur.user_id) AS total FROM user_roles ur JOIN roles r ON r.id = ur.role_id
             WHERE r.code = 'super_admin' AND ur.user_id IN (${marks})`, ids);
          if (Number(counts?.total ?? 0) - Number(selected?.total ?? 0) < 1) return json({ success: false, message: "Role super_admin aktif terakhir tidak boleh dicabut." }, 409);
        }
        await d1Batch(db, [
          db.prepare("DELETE FROM user_roles WHERE user_id IN (SELECT value FROM json_each(?)) AND role_id = ?").bind(JSON.stringify(ids), role.id),
          (roleCode === "super_admin" ? guardedSuperAdminAudit : audit)(db, admin.id, "role.revoked", "user_role", ids.join(","), `Role dicabut dari ${ids.length} akun.`, { user_ids: ids, role_code: roleCode, action }),
        ]);
      }
      return json({ success: true, updated: ids.length, message: action === "assign" ? `Role ${roleCode} diberikan ke ${ids.length} akun.` : `Role ${roleCode} dicabut dari ${ids.length} akun.` });
    }

    return json({ success: false, message: "Aksi akses tidak dikenal." }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/UNIQUE constraint failed: users\.email/i.test(message)) return json({ success: false, message: "Email tersebut sudah digunakan." }, 409);
    if ((action === "bulk_status" || action === "set_status" || action === "revoke")
      && /NOT NULL constraint failed: audit_logs\.summary/i.test(message)) {
      return json({ success: false, message: "Aksi ini akan menghilangkan super_admin aktif terakhir. Tidak ada perubahan dilakukan." }, 409);
    }
    console.error("POST /api/admin/access failed:", error);
    return json({ success: false, message: "Perubahan akun atau assignment role belum dapat disimpan." }, 500);
  }
}
