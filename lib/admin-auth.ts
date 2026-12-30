import { cookies } from "next/headers";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { hashSessionToken } from "@/lib/admin-auth-crypto.mjs";

export const ADMIN_COOKIE_NAME = "nawasena_admin_session";
const SESSION_DAYS = clampInteger(process.env.ADMIN_SESSION_DAYS, 1, 30, 7);
const SESSION_SECONDS = SESSION_DAYS * 24 * 60 * 60;

export type AdminIdentity = {
  id: number;
  name: string;
  email: string;
  roles: string[];
  permissions: string[];
};
type AdminRow = RowDataPacket & { id: number; name: string; email: string };
type AccessRow = RowDataPacket & { role_code: string | null; permission_code: string | null };

function clampInteger(value: string | undefined, min: number, max: number, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export function sessionMaxAge(): number { return SESSION_SECONDS; }

export function cookieIsSecure(request: Request): boolean {
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return forwarded === "https" || new URL(request.url).protocol === "https:";
}

export function adminHasPermission(admin: AdminIdentity | null, permission: string): boolean {
  return Boolean(admin?.permissions.includes(permission));
}

export async function getCurrentAdmin(): Promise<AdminIdentity | null> {
  const store = await cookies();
  const token = store.get(ADMIN_COOKIE_NAME)?.value;
  if (!token || token.length > 128) return null;

  const pool = getPool();
  const [rows] = await pool.execute<AdminRow[]>(
    `SELECT u.id, u.name, u.email
     FROM user_sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP()
       AND u.status = 'active' AND u.password_hash IS NOT NULL
       AND LOWER(u.email) LIKE '%@nawasena.com'
     LIMIT 1`,
    [hashSessionToken(token)],
  );
  const user = rows[0];
  if (!user) return null;

  const [accessRows] = await pool.execute<AccessRow[]>(
    `SELECT DISTINCT r.code AS role_code, p.code AS permission_code
     FROM user_roles ur
     INNER JOIN roles r ON r.id = ur.role_id AND r.status = 'active'
     LEFT JOIN role_permissions rp ON rp.role_id = r.id
     LEFT JOIN permissions p ON p.id = rp.permission_id AND p.status = 'active'
     WHERE ur.user_id = ?
     ORDER BY r.code, p.code`,
    [user.id],
  );
  const roles = [...new Set(accessRows.map((row) => row.role_code).filter((value): value is string => Boolean(value)))];
  const permissions = [...new Set(accessRows.map((row) => row.permission_code).filter((value): value is string => Boolean(value)))];
  if (!roles.length) return null;
  return { id: Number(user.id), name: user.name, email: user.email, roles, permissions };
}
