import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { d1Run } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";
import { ADMIN_COOKIE_NAME, cookieIsSecure } from "@/lib/admin-auth";
import { hashSessionToken } from "@/lib/admin-auth-crypto.mjs";
import { writeAdminAudit } from "@/lib/audit-log";
import { getCurrentAdmin } from "@/lib/admin-auth";

export async function POST(request: Request) {
  const store = await cookies();
  const token = store.get(ADMIN_COOKIE_NAME)?.value;
  if (token && token.length <= 128) {
    try {
      const admin = await getCurrentAdmin();
      const db = await getRequestD1();
      await d1Run(db, "DELETE FROM user_sessions WHERE token_hash = ?", [hashSessionToken(token)]);
      if (admin) await writeAdminAudit({ actorUserId: admin.id, action: "auth.logout", entityType: "user", entityId: admin.id, summary: `Logout untuk ${admin.email}.`, metadata: { email: admin.email } });
    } catch (error) {
      console.error("POST /api/auth/logout failed:", error);
    }
  }
  const response = NextResponse.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set(ADMIN_COOKIE_NAME, "", { httpOnly: true, sameSite: "lax", secure: cookieIsSecure(request), path: "/", maxAge: 0 });
  return response;
}
