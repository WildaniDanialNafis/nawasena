import { NextRequest, NextResponse } from "next/server";

const noStore = { "Cache-Control": "no-store" };
const SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ["X-Content-Type-Options", "nosniff"],
  ["X-Frame-Options", "DENY"],
  ["Referrer-Policy", "strict-origin-when-cross-origin"],
  ["Permissions-Policy", "camera=(), microphone=(), geolocation=()"],
];

function secure(response: NextResponse): NextResponse {
  for (const [name, value] of SECURITY_HEADERS) response.headers.set(name, value);
  if (process.env.NODE_ENV === "production") {
    response.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  }
  return response;
}

function blocked(message: string, status: number) {
  return secure(NextResponse.json({ success: false, message }, { status, headers: noStore }));
}

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1"]);

function hostnameFromHeader(value: string): string {
  try {
    const authority = value.includes("://") ? value : `http://${value}`;
    return new URL(authority).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return "";
  }
}

function isLoopbackRequest(request: NextRequest): boolean {
  const observedHosts = [
    request.nextUrl.hostname,
    request.headers.get("host"),
    request.headers.get("x-forwarded-host")?.split(",", 1)[0]?.trim(),
  ].filter((value): value is string => Boolean(value));

  return observedHosts.length > 0 && observedHosts.every((value) => LOCAL_HOSTNAMES.has(hostnameFromHeader(value)));
}

/**
 * Add a conservative security-header baseline to application pages and APIs.
 * Deliberately does not enforce CSP: Next development assets and the full-page
 * Midtrans Snap flow need a separately audited CSP allowlist before enforcement.
 */
export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const localRequest = isLoopbackRequest(request);
  const remoteResearchOptIn = process.env.NAWASENA_ALLOW_REMOTE_RESEARCH === "true";
  // Production-build experiments are permitted only on loopback, with an exact
  // isolated research DB and an explicit process-level research switch. The
  // public/dev app keeps the intentionally unsafe s0/s1 modes blocked.
  const isolatedResearchRequest = localRequest
    && process.env.NAWASENA_RESEARCH_MODE === "true"
    && process.env.DB_NAME === "hotel_booking_research_v4";

  // Destructive reset is localhost-only in every environment, even if a flag is misconfigured.
  if (pathname === "/api/reset") {
    if (process.env.NODE_ENV === "production" || !localRequest) {
      return blocked("Endpoint reset hanya tersedia dari localhost pada lingkungan eksperimen yang terisolasi.", 404);
    }
    return secure(NextResponse.next());
  }

  // The result-verification API can expose booking identifiers and integrity details.
  // Production permits it only for the explicit loopback-only research runtime above.
  if (pathname === "/api/verify") {
    if (process.env.NODE_ENV === "production" && !isolatedResearchRequest) {
      return blocked("Endpoint verifikasi eksperimen tidak tersedia pada deployment production.", 404);
    }
    if (!localRequest && !remoteResearchOptIn) {
      return blocked("Verifikasi eksperimen dari jaringan publik dinonaktifkan. Gunakan localhost atau aktifkan opt-in development secara sadar.", 403);
    }
    return secure(NextResponse.next());
  }

  if (pathname === "/api/booking") {
    const mode = request.nextUrl.searchParams.get("mode") ?? "s2";
    if (mode === "s0" || mode === "s1") {
      if (process.env.NODE_ENV === "production" && !isolatedResearchRequest) {
        return blocked("Mode eksperimen s0/s1 hanya tersedia pada lingkungan eksperimen localhost yang terisolasi.", 403);
      }
      if (!localRequest && !remoteResearchOptIn) {
        return blocked("Mode eksperimen s0/s1 dibatasi ke localhost. Gunakan localhost atau aktifkan opt-in development secara sadar.", 403);
      }
    }
  }

  return secure(NextResponse.next());
}

// Apply the same security headers to every route, including pages and APIs.
export const config = {
  matcher: ["/:path*"],
};
