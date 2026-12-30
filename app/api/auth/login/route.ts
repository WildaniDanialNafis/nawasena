import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import {
  ADMIN_COOKIE_NAME,
  cookieIsSecure,
  sessionMaxAge,
} from "@/lib/admin-auth";
import { hashSessionToken, newSessionToken, normalizeNawasenaEmail, verifyPassword } from "@/lib/admin-auth-crypto.mjs";
import { writeAdminAudit } from "@/lib/audit-log";


type LoginRow = RowDataPacket & {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  status: string;
};

async function isLoginLocked(email: string): Promise<boolean> {
  const [rows] = await getPool().execute<RowDataPacket[]>(
    "SELECT locked_until FROM user_login_attempts WHERE email = ? AND locked_until > UTC_TIMESTAMP() LIMIT 1",
    [email],
  );
  return rows.length > 0;
}

async function recordFailedLogin(email: string): Promise<boolean> {
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      "INSERT IGNORE INTO user_login_attempts (email, fail_count, window_started_at) VALUES (?, 0, UTC_TIMESTAMP())",
      [email],
    );
    const [rows] = await connection.execute<RowDataPacket[]>(
      "SELECT fail_count, window_started_at, locked_until FROM user_login_attempts WHERE email = ? FOR UPDATE",
      [email],
    );
    const row = rows[0];
    const now = Date.now();
    const windowStartedAt = row ? new Date(`${String(row.window_started_at).replace(" ", "T")}Z`).getTime() : now;
    const inWindow = Number.isFinite(windowStartedAt) && now - windowStartedAt < 15 * 60 * 1000;
    const lockedUntil = row?.locked_until ? new Date(`${String(row.locked_until).replace(" ", "T")}Z`).getTime() : 0;
    if (lockedUntil > now) {
      await connection.commit();
      return true;
    }
    const failCount = inWindow ? Number(row?.fail_count ?? 0) + 1 : 1;
    const shouldLock = failCount >= 8;
    const nextLock = shouldLock ? new Date(now + 15 * 60 * 1000).toISOString().slice(0, 19).replace("T", " ") : null;
    const windowStart = inWindow && row ? String(row.window_started_at).replace("T", " ").slice(0, 19) : new Date(now).toISOString().slice(0, 19).replace("T", " ");
    await connection.execute(
      "UPDATE user_login_attempts SET fail_count = ?, window_started_at = ?, locked_until = ? WHERE email = ?",
      [failCount, windowStart, nextLock, email],
    );
    await connection.commit();
    return shouldLock;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Permintaan login tidak valid." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ success: false, message: "Permintaan login tidak valid." }, { status: 400 });
  }
  const record = body as Record<string, unknown>;
  const email = normalizeNawasenaEmail(record.email);
  const password = typeof record.password === "string" ? record.password : "";
  if (!email || !password || password.length > 1024) {
    return NextResponse.json({ success: false, message: "Email atau kata sandi tidak benar." }, { status: 401 });
  }

  try {
    if (await isLoginLocked(email)) {
      return NextResponse.json(
        { success: false, message: "Terlalu banyak percobaan login. Coba lagi setelah 15 menit." },
        { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "900" } },
      );
    }
    const [rows] = await getPool().execute<LoginRow[]>(
      "SELECT id, name, email, password_hash, status FROM users WHERE email = ? LIMIT 1",
      [email],
    );
    const account = rows[0];
    const validPassword = verifyPassword(password, account?.password_hash);
    if (!account || account.status !== "active" || !validPassword) {
      const locked = await recordFailedLogin(email);
      return NextResponse.json(
        { success: false, message: locked ? "Terlalu banyak percobaan login. Coba lagi setelah 15 menit." : "Email atau kata sandi tidak benar." },
        { status: locked ? 429 : 401, headers: { "Cache-Control": "no-store", ...(locked ? { "Retry-After": "900" } : {}) } },
      );
    }

    const [accessRows] = await getPool().execute<RowDataPacket[]>(
      `SELECT DISTINCT r.code AS role_code, p.code AS permission_code
       FROM user_roles ur
       INNER JOIN roles r ON r.id = ur.role_id AND r.status = 'active'
       INNER JOIN role_permissions rp ON rp.role_id = r.id
       INNER JOIN permissions p ON p.id = rp.permission_id AND p.status = 'active'
       WHERE ur.user_id = ? ORDER BY r.code, p.code`,
      [account.id],
    );
    const roles = [...new Set(accessRows.map((row) => String(row.role_code)))];
    const permissions = [...new Set(accessRows.map((row) => String(row.permission_code)))];
    if (!roles.length || !permissions.length) {
      return NextResponse.json(
        { success: false, message: "Akun belum memiliki role dan permission yang aktif. Hubungi super admin." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }

    await getPool().execute("DELETE FROM user_login_attempts WHERE email = ?", [email]);
    const token = newSessionToken();
    const tokenHash = hashSessionToken(token);
    const maxAge = sessionMaxAge();
    const expiresAt = new Date(Date.now() + maxAge * 1000).toISOString().slice(0, 19).replace("T", " ");
    await getPool().execute("DELETE FROM user_sessions WHERE expires_at <= UTC_TIMESTAMP()");
    await getPool().execute(
      "INSERT INTO user_sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)",
      [account.id, tokenHash, expiresAt],
    );
    await writeAdminAudit({ actorUserId: Number(account.id), action: "auth.login_succeeded", entityType: "user", entityId: Number(account.id), summary: `Login berhasil untuk ${account.email}.`, metadata: { email: account.email } });

    const response = NextResponse.json({
      success: true,
      admin: {
        id: Number(account.id), name: account.name, email: account.email, roles, permissions,
        default_route: permissions.includes("dashboard.view") ? "/admin" : permissions.includes("research.view") ? "/panel-penelitian" : "/admin",
      },
    }, { headers: { "Cache-Control": "no-store" } });
    response.cookies.set(ADMIN_COOKIE_NAME, token, {
      httpOnly: true,
      secure: cookieIsSecure(request),
      sameSite: "lax",
      path: "/",
      maxAge,
    });
    return response;
  } catch (error) {
    console.error("POST /api/auth/login failed:", error);
    return NextResponse.json({ success: false, message: "Layanan login belum dapat digunakan. Periksa setup database autentikasi." }, { status: 500 });
  }
}
