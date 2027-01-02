import { createHash } from "node:crypto";

export const RESEARCH_DB = "hotel_booking_research_v4";

// The name alone does not distinguish two local MySQL instances.
export async function readResearchIdentity(db) {
  const [rows] = await db.execute("SELECT DATABASE() AS name, @@server_uuid AS server_uuid");
  const row = rows[0];
  if (row?.name !== RESEARCH_DB || typeof row.server_uuid !== "string"
      || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(row.server_uuid)) {
    throw new Error("Research database identity is not verified.");
  }
  if (process.env.NAWASENA_RESEARCH_CI_UUID !== undefined && row.server_uuid.toLowerCase() !== process.env.NAWASENA_RESEARCH_CI_UUID.toLowerCase()) {
    throw new Error("Research CI database UUID does not match its disposable container.");
  }
  return createHash("sha256").update(RESEARCH_DB).update("\0").update(row.server_uuid.toLowerCase()).digest("hex");
}

export function assertLocalResearchDbHost(env = process.env) {
  if (!["localhost", "127.0.0.1", "::1"].includes(env.DB_HOST || "127.0.0.1")) {
    throw new Error("REFUSED: research database host must be loopback.");
  }
}

const researchSourcePaths = [
  "research/v4/local-server.mjs",
  "research/v4/local-api.mjs",
  "research/v4/local-db-identity.mjs",
  "research/v4/local-verify.mjs",
];
const isDigest = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export function assertCapturedResearchIdentity(profile, sourceManifest, environment) {
  const identity = environment.database?.identity_sha256;
  if (!isDigest(identity) || profile.environment?.database?.identity_sha256 !== identity) {
    throw new Error("research runtime database identity is missing or inconsistent.");
  }
  if (environment.application?.node_env !== "production" || profile.environment?.application?.node_env !== "production") {
    throw new Error("research runtime was not recorded as production mode.");
  }
  for (const path of researchSourcePaths) {
    const hash = profile.source_sha256?.[path];
    if (!isDigest(hash) || sourceManifest.source_sha256?.[path] !== hash || environment.source_sha256?.[path] !== hash) {
      throw new Error("missing or inconsistent isolated research source hash: " + path);
    }
  }
}
