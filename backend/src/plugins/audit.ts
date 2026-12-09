import type { QueryableClient } from '../db/pool.js';

const SENSITIVE_KEY_PATTERN = /(password|passwd|pwd|secret|token|cookie|authorization|jwt|hash|salt)/i;

/**
 * Recursively redacts any secret/credential fields before persisting JSON state in audit_logs.
 */
export function sanitizeAuditState(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) {
    return value ?? null;
  }
  if (depth > 8) {
    return '[MAX_DEPTH]';
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditState(item, depth + 1));
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizeAuditState(entry, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export interface AuditLogInput {
  actorUserId?: string | null;
  actorRole?: string | null;
  depotId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  beforeState?: unknown;
  afterState?: unknown;
  reason?: string | null;
  clientMutationId?: string | null;
  auditIdentityRef: string;
}

/**
 * Appends an immutable audit record inside an open database transaction.
 */
export async function writeAuditLog(tx: QueryableClient, entry: AuditLogInput): Promise<void> {
  const beforeJson =
    entry.beforeState === undefined ? null : JSON.stringify(sanitizeAuditState(entry.beforeState));
  const afterJson =
    entry.afterState === undefined ? null : JSON.stringify(sanitizeAuditState(entry.afterState));

  await tx.query(
    `INSERT INTO audit_logs (
       actor_user_id,
       actor_role,
       depot_id,
       action,
       entity_type,
       entity_id,
       before_state,
       after_state,
       reason,
       client_mutation_id,
       audit_identity_ref
     ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11)`,
    [
      entry.actorUserId ?? null,
      entry.actorRole ?? null,
      entry.depotId ?? null,
      entry.action,
      entry.entityType,
      entry.entityId,
      beforeJson,
      afterJson,
      entry.reason ?? null,
      entry.clientMutationId ?? null,
      entry.auditIdentityRef,
    ]
  );
}
