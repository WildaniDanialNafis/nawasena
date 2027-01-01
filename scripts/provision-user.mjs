import { hashPassword, normalizeNawasenaEmail } from "../lib/admin-auth-crypto.mjs";
import { createStandalonePool } from "./db-config.mjs";
import { validateRbacCatalog, RBAC_ROLES } from "../lib/rbac-catalog.mjs";

validateRbacCatalog();
const name = (process.env.INTERNAL_USER_NAME || "").trim();
const email = normalizeNawasenaEmail(process.env.INTERNAL_USER_EMAIL);
const password = process.env.INTERNAL_USER_PASSWORD || "";
const roleCode = (process.env.INTERNAL_USER_ROLE || "").trim();

if (!name || name.length > 120) throw new Error("INTERNAL_USER_NAME wajib 1–120 karakter.");
if (!email) throw new Error("INTERNAL_USER_EMAIL wajib memakai domain @nawasena.com.");
if (password.length < 14 || /replace-this|change-me|change_me|your-password/i.test(password)) throw new Error("INTERNAL_USER_PASSWORD wajib unik dan minimal 14 karakter.");
if (!RBAC_ROLES.some((role) => role.code === roleCode)) throw new Error(`INTERNAL_USER_ROLE harus salah satu: ${RBAC_ROLES.map((role) => role.code).join(", ")}.`);

const pool = createStandalonePool();
let connection;
try {
  connection = await pool.getConnection();
  const [columns] = await connection.execute(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME IN ('password_hash','status')`,
  );
  const existingColumns = new Set(columns.map((column) => column.COLUMN_NAME));
  if (!existingColumns.has("password_hash") || !existingColumns.has("status")) {
    throw new Error("Kolom RBAC belum tersedia. Jalankan node --env-file=.env scripts/setup-admin.mjs terlebih dahulu.");
  }
  const [roleRows] = await connection.execute("SELECT id FROM roles WHERE code = ? AND status = 'active' LIMIT 1", [roleCode]);
  if (!roleRows.length) throw new Error("Role aktif tidak ditemukan. Jalankan setup-admin.mjs terlebih dahulu.");
  await connection.beginTransaction();
  await connection.execute(
    `INSERT INTO users (name, email, password_hash, status) VALUES (?, ?, ?, 'active')
     ON DUPLICATE KEY UPDATE name = VALUES(name), password_hash = VALUES(password_hash), status = 'active'`,
    [name, email, hashPassword(password)],
  );
  const [userRows] = await connection.execute("SELECT id FROM users WHERE email = ? LIMIT 1", [email]);
  await connection.execute("INSERT IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)", [userRows[0].id, roleRows[0].id]);
  await connection.execute("DELETE FROM user_sessions WHERE user_id = ?", [userRows[0].id]);
  await connection.commit();
  console.log(`Akun internal diprovisikan: ${email}; role ditambahkan: ${roleCode}.`);
  console.log("Password tidak ditampilkan. Jalankan ulang hanya jika memang ingin mengganti password akun ini.");
} catch (error) {
  if (connection) await connection.rollback().catch(() => undefined);
  console.error("Provision user gagal:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  connection?.release();
  await pool.end();
}
