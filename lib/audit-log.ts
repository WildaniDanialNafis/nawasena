import type { ResultSetHeader } from "mysql2/promise";
import { getPool } from "@/lib/db";

export type AdminAuditEvent = {
  actorUserId: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  summary: string;
  metadata?: Record<string, unknown>;
};

/**
 * Writes a safe metadata-only admin audit event. Never pass passwords, cookie
 * values, session tokens, or secrets in metadata. Callers must supply a summary
 * suitable for the administrator audit screen.
 */
export async function writeAdminAudit(event: AdminAuditEvent): Promise<void> {
  try {
    const safeEntityId = event.entityId === undefined || event.entityId === null ? null : String(event.entityId).slice(0, 120);
    const summary = event.summary.trim().slice(0, 255) || `${event.action} ${event.entityType}`;
    const metadata = event.metadata === undefined ? null : JSON.stringify(event.metadata);
    await getPool().execute<ResultSetHeader>(
      `INSERT INTO audit_logs (actor_user_id, action_code, entity_type, entity_id, summary, metadata)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [event.actorUserId, event.action.slice(0, 80), event.entityType.slice(0, 80), safeEntityId, summary, metadata],
    );
  } catch (error) {
    // The operation's response must not suggest that its business mutation failed
    // after it has committed. Audit health remains visible in server logs.
    console.error("Administrative audit event could not be persisted:", error);
  }
}
