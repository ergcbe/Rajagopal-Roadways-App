import 'dotenv/config';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { parseEnv } from '../config/env.js';
import { createDatabaseClient, type DatabaseClient } from '../db/pool.js';
import { writeAuditLog } from '../plugins/audit.js';
import { assertPasswordPolicy, hashPassword } from '../utils/password.js';
import { buildAuditIdentityRef, normalizeEmployeeCode } from '../modules/auth/service.js';

const bootstrapInputSchema = z.object({
  BOOTSTRAP_OWNER_CODE: z.string().trim().min(2).max(24).default('OWN-01'),
  BOOTSTRAP_OWNER_NAME: z.string().trim().min(2).max(120),
  BOOTSTRAP_OWNER_PASSWORD: z.string().min(8).max(128),
  BOOTSTRAP_OWNER_PHONE: z.string().trim().min(6).max(20).optional(),
  BOOTSTRAP_OWNER_DEPOT_CODE: z.string().trim().min(2).max(10).default('CBE-01'),
});

export type BootstrapOwnerResult =
  | { status: 'already_exists'; existingOwnerCode: string }
  | { status: 'created'; userId: string; employeeCode: string; homeDepotCode: string };

/**
 * One-time runtime Owner account bootstrap.
 * Reads credentials strictly from supplied runtime environment; never writes secrets to source or SQL.
 */
export async function bootstrapInitialOwner(
  db: DatabaseClient,
  rawEnv: Record<string, string | undefined>
): Promise<BootstrapOwnerResult> {
  return db.withTransaction(async (tx) => {
    // Serialize concurrent bootstrap transactions per active schema so zero-row MVCC checks cannot race.
    await tx.query('SELECT pg_advisory_xact_lock(742910531, hashtext(current_schema()))');

    const existing = await tx.query<{ employee_code: string }>(
      `SELECT employee_code FROM users WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1 FOR UPDATE`
    );
    if (existing.rows.length > 0) {
      return {
        status: 'already_exists',
        existingOwnerCode: existing.rows[0].employee_code,
      };
    }

    const parsed = bootstrapInputSchema.safeParse(rawEnv);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      throw new Error(`Invalid bootstrap environment configuration: ${issues}`);
    }

    const cfg = parsed.data;
    assertPasswordPolicy(cfg.BOOTSTRAP_OWNER_PASSWORD);

    const depotRes = await tx.query<{ id: string; code: string }>(
      'SELECT id, code FROM depots WHERE code = $1 AND active = TRUE',
      [cfg.BOOTSTRAP_OWNER_DEPOT_CODE]
    );
    if (depotRes.rows.length === 0) {
      throw new Error(
        `Bootstrap home depot "${cfg.BOOTSTRAP_OWNER_DEPOT_CODE}" not found or inactive.`
      );
    }

    const depot = depotRes.rows[0];
    const employeeCode = normalizeEmployeeCode(cfg.BOOTSTRAP_OWNER_CODE);
    const passwordHash = await hashPassword(cfg.BOOTSTRAP_OWNER_PASSWORD);

    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO users (employee_code, full_name, phone, password_hash, role, home_depot_id)
       VALUES ($1, $2, $3, $4, 'owner', $5)
       RETURNING id`,
      [employeeCode, cfg.BOOTSTRAP_OWNER_NAME, cfg.BOOTSTRAP_OWNER_PHONE ?? null, passwordHash, depot.id]
    );
    const userId = inserted.rows[0].id;

    await writeAuditLog(tx, {
      actorUserId: userId,
      actorRole: 'owner',
      depotId: depot.id,
      action: 'owner_bootstrapped',
      entityType: 'user',
      entityId: userId,
      afterState: {
        employeeCode,
        fullName: cfg.BOOTSTRAP_OWNER_NAME,
        role: 'owner',
        homeDepotCode: depot.code,
      },
      reason: 'Initial runtime Owner bootstrap',
      auditIdentityRef: buildAuditIdentityRef(employeeCode, userId),
    });

    return {
      status: 'created',
      userId,
      employeeCode,
      homeDepotCode: depot.code,
    };
  });
}

async function main(): Promise<void> {
  const env = parseEnv(process.env);
  if (!env.databaseUrl) {
    throw new Error('DATABASE_URL must be configured before bootstrapping Owner.');
  }
  const db = createDatabaseClient(env);
  try {
    const result = await bootstrapInitialOwner(db, process.env);
    console.log(JSON.stringify(result));
  } finally {
    await db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[bootstrap:owner] Error: ${msg}`);
    process.exit(1);
  });
}
