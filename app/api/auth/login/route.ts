import { NextResponse } from "next/server";
import { d1Batch, d1First, d1Run, d1Statement } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";
import { ADMIN_COOKIE_NAME, cookieIsSecure, sessionMaxAge } from "@/lib/admin-auth";
import { hashSessionToken, newSessionToken, normalizeNawasenaEmail, verifyPassword } from "@/lib/admin-auth-crypto.mjs";
import { writeAdminAudit } from "@/lib/audit-log";

type LoginRow = { id: number; name: string; email: string; password_hash: string; status: string };
type AccessRow = { role_code: string; permission_code: string };

async function isLoginLocked(db: Awaited<ReturnType<typeof getRequestD1>>, email: string): Promise<boolean> {
  const row = await d1First<{ locked: number }>(
    db,
    "SELECT 1 AS locked FROM user_login_attempts WHERE email = ? COLLATE NOCASE AND locked_until > datetime('now') LIMIT 1",
    [email],
  );
  return Boolean(row);
}

async function recordFailedLogin(db: Awaited<ReturnType<typeof getRequestD1>>, email: string): Promise<boolean> {
  await d1Run(
    db,
    `INSERT INTO user_login_attempts (email, fail_count, window_started_at, locked_until, updated_at)
     VALUES (?, 1, datetime('now'), NULL, datetime('now'))
     ON CONFLICT(email) DO UPDATE SET
       fail_count = CASE
         WHEN user_login_attempts.window_started_at <= datetime('now', '-15 minutes') THEN 1
         ELSE user_login_attempts.fail_count + 1
       END,
       window_started_at = CASE
         WHEN user_login_attempts.window_started_at <= datetime('now', '-15 minutes') THEN datetime('now')
         ELSE user_login_attempts.window_started_at
       END,
       locked_until = CASE
         WHEN (CASE
           WHEN user_login_attempts.window_started_at <= datetime('now', '-15 minutes') THEN 1
           ELSE user_login_attempts.fail_count + 1
         END) >= 8 THEN datetime('now', '+15 minutes')
         ELSE NULL
       END,
       updated_at = datetime('now')`,
    [email],
  );
  return isLoginLocked(db, email);
}

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ success: false, message: "Permintaan login tidak valid." }, { status: 400 }); }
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
    const db = await getRequestD1();
    if (await isLoginLocked(db, email)) {
      return NextResponse.json(
        { success: false, message: "Terlalu banyak percobaan login. Coba lagi setelah 15 menit." },
        { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "900" } },
      );
    }
    const account = await d1First<LoginRow>(
      db,
      "SELECT id, name, email, password_hash, status FROM users WHERE email = ? LIMIT 1",
      [email],
    );
    const validPassword = verifyPassword(password, account?.password_hash);
    if (!account || account.status !== "active" || !validPassword) {
      const locked = await recordFailedLogin(db, email);
      return NextResponse.json(
        { success: false, message: locked ? "Terlalu banyak percobaan login. Coba lagi setelah 15 menit." : "Email atau kata sandi tidak benar." },
        { status: locked ? 429 : 401, headers: { "Cache-Control": "no-store", ...(locked ? { "Retry-After": "900" } : {}) } },
      );
    }

    const accessRows = await d1First<AccessRow>(
      db,
      `SELECT r.code AS role_code, p.code AS permission_code
       FROM user_roles ur
       INNER JOIN roles r ON r.id = ur.role_id AND r.status = 'active'
       INNER JOIN role_permissions rp ON rp.role_id = r.id
       INNER JOIN permissions p ON p.id = rp.permission_id AND p.status = 'active'
       WHERE ur.user_id = ? ORDER BY r.code, p.code LIMIT 1`,
      [account.id],
    );
    const allAccess = await (async () => {
      const statement = d1Statement(
        db,
        `SELECT DISTINCT r.code AS role_code, p.code AS permission_code
         FROM user_roles ur
         INNER JOIN roles r ON r.id = ur.role_id AND r.status = 'active'
         INNER JOIN role_permissions rp ON rp.role_id = r.id
         INNER JOIN permissions p ON p.id = rp.permission_id AND p.status = 'active'
         WHERE ur.user_id = ? ORDER BY r.code, p.code`,
        [account.id],
      );
      const result = await statement.all<AccessRow>();
      if (!result.success) throw new Error(result.error || "D1 role lookup failed.");
      return result.results ?? [];
    })();
    void accessRows;
    const roles = [...new Set(allAccess.map((row) => row.role_code))];
    const permissions = [...new Set(allAccess.map((row) => row.permission_code))];
    if (!roles.length || !permissions.length) {
      return NextResponse.json(
        { success: false, message: "Akun belum memiliki role dan permission yang aktif. Hubungi super admin." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }

    const token = newSessionToken();
    const tokenHash = hashSessionToken(token);
    const maxAge = sessionMaxAge();
    const expiresAt = new Date(Date.now() + maxAge * 1000).toISOString().slice(0, 19).replace("T", " ");
    await d1Batch(db, [
      d1Statement(db, "DELETE FROM user_login_attempts WHERE email = ?", [email]),
      d1Statement(db, "DELETE FROM user_sessions WHERE expires_at <= datetime('now')"),
      d1Statement(db, "INSERT INTO user_sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)", [account.id, tokenHash, expiresAt]),
    ]);
    await writeAdminAudit({ actorUserId: Number(account.id), action: "auth.login_succeeded", entityType: "user", entityId: Number(account.id), summary: `Login berhasil untuk ${account.email}.`, metadata: { email: account.email } });

    const response = NextResponse.json({
      success: true,
      admin: {
        id: Number(account.id), name: account.name, email: account.email, roles, permissions,
        default_route: permissions.includes("dashboard.view") ? "/admin" : permissions.includes("research.view") ? "/panel-penelitian" : "/admin",
      },
    }, { headers: { "Cache-Control": "no-store" } });
    response.cookies.set(ADMIN_COOKIE_NAME, token, { httpOnly: true, secure: cookieIsSecure(request), sameSite: "lax", path: "/", maxAge });
    return response;
  } catch (error) {
    console.error("POST /api/auth/login failed:", error);
    return NextResponse.json({ success: false, message: "Layanan login belum dapat digunakan. Periksa setup database autentikasi." }, { status: 500 });
  }
}
