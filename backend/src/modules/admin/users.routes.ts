import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DatabaseClient } from '../../db/pool.js';
import { writeAuditLog } from '../../plugins/audit.js';
import { withIdempotency } from '../../plugins/idempotency.js';
import { loadActiveUserScopes } from '../../plugins/auth.js';
import {
  ALL_ROLES,
  canManageTargetRole,
  isValidRole,
  requireCapability,
  type DepotScopeGrant,
  type UserRole,
} from '../../plugins/rbac.js';
import { assertPasswordPolicy, hashPassword } from '../../utils/password.js';
import { buildAuditIdentityRef, normalizeEmployeeCode } from '../auth/service.js';

const scopeInputSchema = z.object({
  depotId: z.string().uuid(),
  canBook: z.boolean().default(false),
  canDeliver: z.boolean().default(false),
  canViewReports: z.boolean().default(false),
});

const createUserSchema = z.object({
  employeeCode: z.string().trim().min(2).max(24),
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(6).max(20).optional(),
  password: z.string().min(8).max(128),
  role: z.enum(ALL_ROLES),
  homeDepotId: z.string().uuid(),
  depotScopes: z.array(scopeInputSchema).default([]),
  clientMutationId: z.string().uuid().optional(),
});

const patchUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().min(6).max(20).nullable().optional(),
  role: z.enum(ALL_ROLES).optional(),
  homeDepotId: z.string().uuid().optional(),
  active: z.boolean().optional(),
  unlockAccount: z.boolean().optional(),
  newPassword: z.string().min(8).max(128).optional(),
  reason: z.string().trim().min(3).max(240).optional(),
});

const replaceScopesSchema = z.object({
  depotScopes: z.array(scopeInputSchema),
  reason: z.string().trim().min(3).max(240).optional(),
});

const userIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const auditQuerySchema = z.object({
  entityType: z.string().trim().min(1).max(40).optional(),
  actorUserId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

interface AdminUserRow {
  id: string;
  employee_code: string;
  full_name: string;
  phone: string | null;
  role: string;
  home_depot_id: string;
  home_depot_code: string;
  active: boolean;
  failed_attempts: number;
  locked_until: Date | null;
  created_at: Date;
  updated_at: Date;
}

function didScopesNarrow(
  previous: DepotScopeGrant[],
  next: Array<{ depotId: string; canBook: boolean; canDeliver: boolean; canViewReports: boolean }>
): boolean {
  const nextMap = new Map(next.map((s) => [s.depotId, s]));
  for (const prev of previous) {
    const updated = nextMap.get(prev.depotId);
    if (!updated) return true;
    if (prev.canBook && !updated.canBook) return true;
    if (prev.canDeliver && !updated.canDeliver) return true;
    if (prev.canViewReports && !updated.canViewReports) return true;
  }
  return false;
}

export async function registerAdminRoutes(
  app: FastifyInstance,
  db: DatabaseClient
): Promise<void> {
  app.get('/api/v1/depots', { preHandler: [app.requireAuth] }, async (_request, reply) => {
    const depots = await db.withTransaction(async (tx) => {
      const res = await tx.query<{
        id: string;
        code: string;
        stop_code: string;
        name: string;
        is_origin_hub: boolean;
        corridor_order: number;
        active: boolean;
      }>(
        `SELECT id, code, stop_code, name, is_origin_hub, corridor_order, active
         FROM depots
         WHERE active = TRUE
         ORDER BY corridor_order`
      );
      return res.rows.map((r) => ({
        id: r.id,
        code: r.code,
        stopCode: r.stop_code,
        name: r.name,
        isOriginHub: r.is_origin_hub,
        corridorOrder: r.corridor_order,
        active: r.active,
      }));
    });
    return reply.code(200).send({ depots });
  });

  app.get(
    '/api/v1/admin/users',
    { preHandler: [app.requireAuth, requireCapability('manage_users')] },
    async (_request, reply) => {
      const users = await db.withTransaction(async (tx) => {
        const res = await tx.query<AdminUserRow>(
          `SELECT
             u.id, u.employee_code, u.full_name, u.phone, u.role,
             u.home_depot_id, d.code AS home_depot_code,
             u.active, u.failed_attempts, u.locked_until, u.created_at, u.updated_at
           FROM users u
           JOIN depots d ON d.id = u.home_depot_id
           ORDER BY u.created_at ASC`
        );

        const scopeRes = await tx.query<{
          user_id: string;
          depot_id: string;
          depot_code: string;
          depot_name: string;
          can_book: boolean;
          can_deliver: boolean;
          can_view_reports: boolean;
        }>(
          `SELECT s.user_id, s.depot_id, d.code AS depot_code, d.name AS depot_name,
                  s.can_book, s.can_deliver, s.can_view_reports
           FROM user_depot_scopes s
           JOIN depots d ON d.id = s.depot_id
           ORDER BY d.corridor_order`
        );

        const scopesByUser = new Map<string, DepotScopeGrant[]>();
        for (const s of scopeRes.rows) {
          const list = scopesByUser.get(s.user_id) ?? [];
          list.push({
            depotId: s.depot_id,
            depotCode: s.depot_code,
            depotName: s.depot_name,
            canBook: s.can_book,
            canDeliver: s.can_deliver,
            canViewReports: s.can_view_reports,
          });
          scopesByUser.set(s.user_id, list);
        }

        return res.rows.map((u) => ({
          id: u.id,
          employeeCode: u.employee_code,
          fullName: u.full_name,
          phone: u.phone,
          role: u.role,
          homeDepotId: u.home_depot_id,
          homeDepotCode: u.home_depot_code,
          active: u.active,
          failedAttempts: u.failed_attempts,
          lockedUntil: u.locked_until,
          depotScopes: scopesByUser.get(u.id) ?? [],
          createdAt: u.created_at,
          updatedAt: u.updated_at,
        }));
      });

      return reply.code(200).send({ users });
    }
  );

  app.post(
    '/api/v1/admin/users',
    { preHandler: [app.requireAuth, requireCapability('manage_users')] },
    async (request, reply) => {
      const parsed = createUserSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        });
      }

      const actor = request.auth!;
      const body = parsed.data;
      if (!canManageTargetRole(actor.role, body.role)) {
        return reply.code(403).send({
          error: 'ROLE_ESCALATION_DENIED',
          message: 'Admin cannot create an Owner account.',
        });
      }

      try {
        assertPasswordPolicy(body.password);
      } catch (err) {
        return reply.code(400).send({
          error: 'WEAK_PASSWORD',
          message: err instanceof Error ? err.message : 'Invalid password.',
        });
      }

      const employeeCode = normalizeEmployeeCode(body.employeeCode);
      const passwordHash = await hashPassword(body.password);

      try {
        const result = await db.withTransaction(async (tx) => {
          return withIdempotency<Record<string, unknown>>(
            tx,
            {
              clientMutationId: body.clientMutationId,
              userId: actor.userId,
              mutationType: 'admin_create_user',
            },
            async () => {
              const allDepotIds = Array.from(
                new Set([body.homeDepotId, ...body.depotScopes.map((s) => s.depotId)])
              );
              const depotCheck = await tx.query<{ id: string }>(
                'SELECT id FROM depots WHERE id = ANY($1::uuid[]) AND active = TRUE',
                [allDepotIds]
              );
              if (depotCheck.rows.length !== allDepotIds.length) {
                return {
                  statusCode: 400,
                  body: {
                    error: 'INVALID_DEPOT',
                    message: 'One or more referenced depots do not exist or are inactive.',
                  },
                };
              }

              const inserted = await tx.query<{ id: string; home_depot_id: string }>(
                `INSERT INTO users (employee_code, full_name, phone, password_hash, role, home_depot_id)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 RETURNING id, home_depot_id`,
                [employeeCode, body.fullName, body.phone ?? null, passwordHash, body.role, body.homeDepotId]
              );
              const newUserId = inserted.rows[0].id;

              for (const scope of body.depotScopes) {
                await tx.query(
                  `INSERT INTO user_depot_scopes (user_id, depot_id, can_book, can_deliver, can_view_reports, granted_by)
                   VALUES ($1, $2, $3, $4, $5, $6)
                   ON CONFLICT (user_id, depot_id) DO UPDATE
                   SET can_book = EXCLUDED.can_book,
                       can_deliver = EXCLUDED.can_deliver,
                       can_view_reports = EXCLUDED.can_view_reports,
                       granted_by = EXCLUDED.granted_by`,
                  [
                    newUserId,
                    scope.depotId,
                    scope.canBook,
                    scope.canDeliver,
                    scope.canViewReports,
                    actor.userId,
                  ]
                );
              }

              const depotScopes = await loadActiveUserScopes(tx, newUserId);
              await writeAuditLog(tx, {
                actorUserId: actor.userId,
                actorRole: actor.role,
                depotId: actor.homeDepotId,
                action: 'user_created',
                entityType: 'user',
                entityId: newUserId,
                afterState: {
                  employeeCode,
                  fullName: body.fullName,
                  role: body.role,
                  homeDepotId: body.homeDepotId,
                  depotScopes,
                },
                clientMutationId: body.clientMutationId ?? null,
                auditIdentityRef: buildAuditIdentityRef(actor.employeeCode, actor.userId),
              });

              return {
                statusCode: 201,
                body: {
                  user: {
                    id: newUserId,
                    employeeCode,
                    fullName: body.fullName,
                    phone: body.phone ?? null,
                    role: body.role,
                    homeDepotId: body.homeDepotId,
                    active: true,
                    depotScopes,
                  },
                },
              };
            }
          );
        });

        return reply.code(result.statusCode).send(result.body);
      } catch (err) {
        const pgErr = err as { code?: string };
        if (pgErr.code === '23505') {
          return reply.code(409).send({
            error: 'DUPLICATE_EMPLOYEE_CODE',
            message: `Employee code ${employeeCode} already exists.`,
          });
        }
        throw err;
      }
    }
  );

  app.patch(
    '/api/v1/admin/users/:id',
    { preHandler: [app.requireAuth, requireCapability('manage_users')] },
    async (request, reply) => {
      const parsedParams = userIdParamsSchema.safeParse(request.params);
      const parsedBody = patchUserSchema.safeParse(request.body);
      if (!parsedParams.success || !parsedBody.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Invalid user update payload.' });
      }

      const actor = request.auth!;
      const targetId = parsedParams.data.id;
      const body = parsedBody.data;
      const newPasswordHash = body.newPassword ? await hashPassword(body.newPassword) : undefined;

      const outcome = await db.withTransaction(async (tx) => {
        const currentRes = await tx.query<{
          id: string;
          employee_code: string;
          full_name: string;
          phone: string | null;
          role: string;
          home_depot_id: string;
          active: boolean;
          failed_attempts: number;
          locked_until: Date | null;
        }>(
          `SELECT id, employee_code, full_name, phone, role, home_depot_id, active, failed_attempts, locked_until
           FROM users
           WHERE id = $1
           FOR UPDATE`,
          [targetId]
        );
        if (currentRes.rows.length === 0) {
          return { statusCode: 404 as const, body: { error: 'NOT_FOUND', message: 'User not found.' } };
        }
        const existing = currentRes.rows[0];
        const existingRole: UserRole = isValidRole(existing.role) ? existing.role : 'driver';

        if (!canManageTargetRole(actor.role, existingRole)) {
          return {
            statusCode: 403 as const,
            body: {
              error: 'ROLE_ESCALATION_DENIED',
              message: 'Admin cannot modify an Owner account.',
            },
          };
        }

        const nextRole: UserRole = body.role ?? existingRole;
        if (!canManageTargetRole(actor.role, nextRole)) {
          return {
            statusCode: 403 as const,
            body: {
              error: 'ROLE_ESCALATION_DENIED',
              message: 'Admin cannot promote an account to Owner.',
            },
          };
        }

        if (body.homeDepotId) {
          const depotRes = await tx.query('SELECT id FROM depots WHERE id = $1 AND active = TRUE', [
            body.homeDepotId,
          ]);
          if (depotRes.rows.length === 0) {
            return {
              statusCode: 400 as const,
              body: { error: 'INVALID_DEPOT', message: 'Home depot is invalid or inactive.' },
            };
          }
        }

        const nextActive = body.active ?? existing.active;
        const nextFailedAttempts = body.unlockAccount ? 0 : existing.failed_attempts;
        const nextLockedUntil = body.unlockAccount ? null : existing.locked_until;

        const updatedRes = await tx.query<{
          id: string;
          employee_code: string;
          full_name: string;
          phone: string | null;
          role: string;
          home_depot_id: string;
          active: boolean;
          failed_attempts: number;
          locked_until: Date | null;
        }>(
          `UPDATE users
           SET full_name = $2,
               phone = $3,
               role = $4,
               home_depot_id = $5,
               active = $6,
               failed_attempts = $7,
               locked_until = $8,
               password_hash = COALESCE($9, password_hash),
               updated_at = now()
           WHERE id = $1
           RETURNING id, employee_code, full_name, phone, role, home_depot_id, active, failed_attempts, locked_until`,
          [
            targetId,
            body.fullName ?? existing.full_name,
            body.phone !== undefined ? body.phone : existing.phone,
            nextRole,
            body.homeDepotId ?? existing.home_depot_id,
            nextActive,
            nextFailedAttempts,
            nextLockedUntil,
            newPasswordHash ?? null,
          ]
        );

        const roleChanged = nextRole !== existing.role;
        const disabledNow = existing.active && !nextActive;
        const passwordReset = Boolean(newPasswordHash);
        let revokedSessions = 0;

        if (disabledNow || roleChanged || passwordReset) {
          const revokeRes = await tx.query<{ id: string }>(
            `UPDATE refresh_sessions
             SET revoked_at = now()
             WHERE user_id = $1 AND revoked_at IS NULL
             RETURNING id`,
            [targetId]
          );
          revokedSessions = revokeRes.rows.length;
        }

        const action = disabledNow
          ? 'user_disabled'
          : body.unlockAccount
            ? 'user_unlocked'
            : passwordReset
              ? 'user_password_reset'
              : 'user_updated';

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          depotId: actor.homeDepotId,
          action,
          entityType: 'user',
          entityId: targetId,
          beforeState: {
            fullName: existing.full_name,
            phone: existing.phone,
            role: existing.role,
            homeDepotId: existing.home_depot_id,
            active: existing.active,
            lockedUntil: existing.locked_until,
          },
          afterState: {
            fullName: updatedRes.rows[0].full_name,
            phone: updatedRes.rows[0].phone,
            role: updatedRes.rows[0].role,
            homeDepotId: updatedRes.rows[0].home_depot_id,
            active: updatedRes.rows[0].active,
            passwordReset,
            revokedSessions,
          },
          reason: body.reason ?? null,
          auditIdentityRef: buildAuditIdentityRef(actor.employeeCode, actor.userId),
        });

        return {
          statusCode: 200 as const,
          body: {
            user: {
              id: updatedRes.rows[0].id,
              employeeCode: updatedRes.rows[0].employee_code,
              fullName: updatedRes.rows[0].full_name,
              phone: updatedRes.rows[0].phone,
              role: updatedRes.rows[0].role,
              homeDepotId: updatedRes.rows[0].home_depot_id,
              active: updatedRes.rows[0].active,
              failedAttempts: updatedRes.rows[0].failed_attempts,
              lockedUntil: updatedRes.rows[0].locked_until,
            },
            revokedSessions,
          },
        };
      });

      return reply.code(outcome.statusCode).send(outcome.body);
    }
  );

  app.put(
    '/api/v1/admin/users/:id/scopes',
    { preHandler: [app.requireAuth, requireCapability('manage_users')] },
    async (request, reply) => {
      const parsedParams = userIdParamsSchema.safeParse(request.params);
      const parsedBody = replaceScopesSchema.safeParse(request.body);
      if (!parsedParams.success || !parsedBody.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Invalid scope payload.' });
      }

      const actor = request.auth!;
      const targetUserId = parsedParams.data.id;
      const body = parsedBody.data;

      const outcome = await db.withTransaction(async (tx) => {
        const targetRes = await tx.query<{ id: string; role: string }>(
          'SELECT id, role FROM users WHERE id = $1 FOR UPDATE',
          [targetUserId]
        );
        if (targetRes.rows.length === 0) {
          return { statusCode: 404 as const, body: { error: 'NOT_FOUND', message: 'User not found.' } };
        }
        const targetRole = targetRes.rows[0].role;
        if (!isValidRole(targetRole) || !canManageTargetRole(actor.role, targetRole)) {
          return {
            statusCode: 403 as const,
            body: {
              error: 'ROLE_ESCALATION_DENIED',
              message: 'Admin cannot modify scopes of an Owner account.',
            },
          };
        }

        const requestedDepotIds = Array.from(new Set(body.depotScopes.map((s) => s.depotId)));
        if (requestedDepotIds.length > 0) {
          const validDepots = await tx.query<{ id: string }>(
            'SELECT id FROM depots WHERE id = ANY($1::uuid[]) AND active = TRUE',
            [requestedDepotIds]
          );
          if (validDepots.rows.length !== requestedDepotIds.length) {
            return {
              statusCode: 400 as const,
              body: { error: 'INVALID_DEPOT', message: 'One or more depots are invalid or inactive.' },
            };
          }
        }

        const previousScopes = await loadActiveUserScopes(tx, targetUserId);
        await tx.query('DELETE FROM user_depot_scopes WHERE user_id = $1', [targetUserId]);

        for (const scope of body.depotScopes) {
          await tx.query(
            `INSERT INTO user_depot_scopes (user_id, depot_id, can_book, can_deliver, can_view_reports, granted_by)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              targetUserId,
              scope.depotId,
              scope.canBook,
              scope.canDeliver,
              scope.canViewReports,
              actor.userId,
            ]
          );
        }

        const nextScopes = await loadActiveUserScopes(tx, targetUserId);
        let revokedSessions = 0;
        if (didScopesNarrow(previousScopes, body.depotScopes)) {
          const rev = await tx.query<{ id: string }>(
            `UPDATE refresh_sessions
             SET revoked_at = now()
             WHERE user_id = $1 AND revoked_at IS NULL
             RETURNING id`,
            [targetUserId]
          );
          revokedSessions = rev.rows.length;
        }

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          depotId: actor.homeDepotId,
          action: 'user_depot_scopes_updated',
          entityType: 'user',
          entityId: targetUserId,
          beforeState: { depotScopes: previousScopes },
          afterState: { depotScopes: nextScopes, revokedSessions },
          reason: body.reason ?? null,
          auditIdentityRef: buildAuditIdentityRef(actor.employeeCode, actor.userId),
        });

        return {
          statusCode: 200 as const,
          body: { depotScopes: nextScopes, revokedSessions },
        };
      });

      return reply.code(outcome.statusCode).send(outcome.body);
    }
  );

  app.get(
    '/api/v1/audit-logs',
    { preHandler: [app.requireAuth, requireCapability('view_audit_logs')] },
    async (request, reply) => {
      const parsed = auditQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Invalid audit filter.' });
      }
      const filters = parsed.data;
      const logs = await db.withTransaction(async (tx) => {
        const res = await tx.query<{
          id: string;
          actor_user_id: string | null;
          actor_role: string | null;
          depot_id: string | null;
          action: string;
          entity_type: string;
          entity_id: string;
          before_state: unknown;
          after_state: unknown;
          reason: string | null;
          audit_identity_ref: string;
          created_at: Date;
        }>(
          `SELECT id::text, actor_user_id, actor_role, depot_id, action, entity_type, entity_id,
                  before_state, after_state, reason, audit_identity_ref, created_at
           FROM audit_logs
           WHERE ($1::text IS NULL OR entity_type = $1)
             AND ($2::uuid IS NULL OR actor_user_id = $2)
           ORDER BY id DESC
           LIMIT $3`,
          [filters.entityType ?? null, filters.actorUserId ?? null, filters.limit]
        );
        return res.rows;
      });
      return reply.code(200).send({ auditLogs: logs });
    }
  );
}
