/**
 * Request-scoped Cloudflare D1 access for hosted route handlers.
 *
 * Do not cache this binding in module scope or globalThis. OpenNext resolves
 * the environment for the active request (and its local dev adapter).
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { requireD1, type NawasenaCloudflareEnv } from "@/lib/d1";

export async function getRequestD1() {
  const { env } = await getCloudflareContext({ async: true });
  return requireD1(env as unknown as NawasenaCloudflareEnv);
}
