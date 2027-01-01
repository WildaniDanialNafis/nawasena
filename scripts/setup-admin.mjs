import { hashPassword, normalizeNawasenaEmail } from "../lib/admin-auth-crypto.mjs";
import { createStandalonePool } from "./db-config.mjs";
import { RBAC_PERMISSIONS, RBAC_ROLES, validateRbacCatalog } from "../lib/rbac-catalog.mjs";

validateRbacCatalog();

const name = (process.env.ADMIN_NAME || "Nawasena Administrator").trim();
const email = normalizeNawasenaEmail(process.env.ADMIN_EMAIL);
const password = process.env.ADMIN_PASSWORD || "";

if (!email) {
  console.error("ADMIN_EMAIL wajib memakai domain @nawasena.com, misalnya admin@nawasena.com.");
  process.exit(1);
}
if (password.length < 14 || /replace-this|change-me|change_me|your-password/i.test(password)) {
  console.error("ADMIN_PASSWORD wajib berupa kata sandi unik minimal 14 karakter; ganti placeholder di .env terlebih dahulu.");
  process.exit(1);
}
if (!name || name.length > 120) {
  console.error("ADMIN_NAME wajib berisi 1–120 karakter.");
  process.exit(1);
}

const pool = createStandalonePool();
let connection;
const requiredTables = [
  "roles",
  "permissions",
  "user_roles",
  "role_permissions",
  "user_sessions",
  "user_login_attempts",
  "audit_logs",
];

try {
  connection = await pool.getConnection();

  // Schema changes must be applied by a database administrator through db/rbac-schema.sql.
  // The application account only seeds RBAC data and the bootstrap account; it does not need DDL.
  const [tableRows] = await connection.execute(
    `SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${requiredTables.map(() => "?").join(",")})`,
    requiredTables,
  );
  const existingTables = new Set(tableRows.map((row) => row.TABLE_NAME));
  const missingTables = requiredTables.filter((table) => !existingTables.has(table));
  const [columnRows] = await connection.execute(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME IN ('password_hash','status')`,
  );
  const existingColumns = new Set(columnRows.map((row) => row.COLUMN_NAME));
  const missingColumns = ["password_hash", "status"].filter((column) => !existingColumns.has(column));
  if (missingTables.length || missingColumns.length) {
    const details = [
      missingTables.length ? `tabel: ${missingTables.join(", ")}` : "",
      missingColumns.length ? `kolom users: ${missingColumns.join(", ")}` : "",
    ].filter(Boolean).join("; ");
    throw new Error(`Skema RBAC belum lengkap (${details}). Jalankan: sudo mysql < db/schema.sql && sudo mysql < db/rbac-schema.sql`);
  }

  // Only @nawasena.com identities may authenticate; clear any legacy hash attached to a guest row.
  await connection.execute("UPDATE users SET password_hash = NULL WHERE LOWER(email) NOT LIKE '%@nawasena.com' AND password_hash IS NOT NULL");
  // IDs 1–50 are reserved deterministic guest fixtures. Fail safely instead of attaching an
  // internal login to an ID that the next seed/reset will replace with a synthetic guest.
  const [fixtureCollisions] = await connection.execute(
    "SELECT id FROM users WHERE LOWER(email) = ? AND id BETWEEN 1 AND 50 LIMIT 1",
    [email],
  );
  if (fixtureCollisions.length) {
    throw new Error(`Email ${email} sudah terikat ke ID fixture ${fixtureCollisions[0].id}. Pilih email @nawasena.com lain agar akun internal tidak bertabrakan dengan data pengguna eksperimen ID 1–50.`);
  }

  // Schema creation/migration is intentionally not done with the application DB account.
  // Run db/rbac-schema.sql as the local MySQL administrator before this script.
  await connection.beginTransaction();

  for (const { code, name, description } of RBAC_PERMISSIONS) {
    await connection.execute(
      `INSERT INTO permissions (code, name, description, status) VALUES (?, ?, ?, 'active')
       ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), status = 'active'`,
      [code, name, description],
    );
  }
  const permissionIds = new Map();
  const [permissionRows] = await connection.query("SELECT id, code FROM permissions");
  for (const row of permissionRows) permissionIds.set(row.code, Number(row.id));

  const roleIds = new Map();
  for (const role of RBAC_ROLES) {
    await connection.execute(
      `INSERT INTO roles (code, name, description, status) VALUES (?, ?, ?, 'active')
       ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description)`,
      [role.code, role.name, role.description],
    );
    const [roleRows] = await connection.execute("SELECT id FROM roles WHERE code = ? LIMIT 1", [role.code]);
    const roleId = Number(roleRows[0].id);
    roleIds.set(role.code, roleId);
    const [assignedRows] = await connection.execute(
      "SELECT COUNT(*) AS total FROM role_permissions WHERE role_id = ?", [roleId],
    );
    const hasAssignments = Number(assignedRows[0]?.total ?? 0) > 0;
    // Keep administrator-managed permissions on existing roles across bootstrap runs.
    // super_admin is reserved and is always repaired to include every current permission.
    if (role.code === "super_admin" || !hasAssignments) {
      await connection.execute("DELETE FROM role_permissions WHERE role_id = ?", [roleId]);
      for (const code of role.permissions) {
        const permissionId = permissionIds.get(code);
        if (!permissionId) throw new Error(`Permission katalog tidak ditemukan: ${code}`);
        await connection.execute("INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)", [roleId, permissionId]);
      }
    }
  }

  const passwordHash = hashPassword(password);
  await connection.execute(
    `INSERT INTO users (name, email, password_hash, status) VALUES (?, ?, ?, 'active')
     ON DUPLICATE KEY UPDATE name = VALUES(name), password_hash = VALUES(password_hash), status = 'active'`,
    [name, email, passwordHash],
  );
  const [userRows] = await connection.execute("SELECT id FROM users WHERE email = ? LIMIT 1", [email]);
  const userId = Number(userRows[0].id);
  const superAdminRoleId = roleIds.get("super_admin");
  await connection.execute("INSERT IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)", [userId, superAdminRoleId]);

  // Credential reset invalidates existing sessions for this internal account.
  await connection.execute("DELETE FROM user_sessions WHERE user_id = ?", [userId]);
  await connection.execute("DELETE FROM user_sessions WHERE expires_at <= UTC_TIMESTAMP()");
  await connection.commit();
  console.log(`Akun internal siap: ${email}`);
  console.log("Model RBAC siap: users, roles, permissions, user_roles, role_permissions.");
  console.log("Role awal untuk akun bootstrap: super_admin. Kata sandi tidak dicetak dan tidak disimpan dalam teks biasa.");
} catch (error) {
  if (connection) await connection.rollback().catch(() => undefined);
  console.error("Setup akun/RBAC gagal:", error);
  process.exitCode = 1;
} finally {
  connection?.release();
  await pool.end();
}
