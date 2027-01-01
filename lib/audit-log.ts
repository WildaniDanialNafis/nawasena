import { d1Run } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";

export type AdminAuditEvent = {
  actorUserId: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  summary: string;
  metadata?: Record<string, unknown>;
};

/**
 * Writes safe metadata-only audit events. Never include passwords, cookies,
 * session tokens, or secrets in metadata. Audit failure is logged separately
 * so a committed business operation is not misreported as failed.
 */
export async function writeAdminAudit(event: AdminAuditEvent): Promise<void> {
  try {
    const safeEntityId = event.entityId === undefined || event.entityId === null ? null : String(event.entityId).slice(0, 120);
    const summary = event.summary.trim().slice(0, 255) || `${event.action} ${event.entityType}`;
    const metadata = event.metadata === undefined ? null : JSON.stringify(event.metadata);
    const db = await getRequestD1();
    await d1Run(
      db,
      `INSERT INTO audit_logs (actor_user_id, action_code, entity_type, entity_id, summary, metadata)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [event.actorUserId, event.action.slice(0, 80), event.entityType.slice(0, 80), safeEntityId, summary, metadata],
    );
  } catch (error) {
    console.error("Administrative audit event could not be persisted:", error);
  }
}
