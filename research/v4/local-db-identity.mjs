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
  return createHash("sha256").update(RESEARCH_DB).update("\0").update(row.server_uuid.toLowerCase()).digest("hex");
}
