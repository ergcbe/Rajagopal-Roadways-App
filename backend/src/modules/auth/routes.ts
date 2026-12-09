import type { FastifyInstance, FastifyReply } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { z } from 'zod';
import type { EnvConfig } from '../../config/env.js';
import type { DatabaseClient } from '../../db/pool.js';
import { REFRESH_COOKIE_NAME } from '../../plugins/auth.js';
import { writeAuditLog } from '../../plugins/audit.js';
import { canManageTargetRole, getCapabilitiesForRole, isValidRole } from '../../plugins/rbac.js';
import {
  buildAuditIdentityRef,
  loginWithEmployeeCode,
  logoutRefreshSession,
  normalizeEmployeeCode,
  rotateRefreshSession,
} from './service.js';

const loginBodySchema = z.object({
  employeeCode: z.string().trim().min(2).max(24),
  password: z.string().min(1).max(128),
  deviceLabel: z.string().trim().min(1).max(80).optional(),
});

const refreshBodySchema = z
  .object({
    deviceLabel: z.string().trim().min(1).max(80).optional(),
  })
  .optional();

const sessionParamsSchema = z.object({
  sessionId: z.string().uuid(),
});

function setRefreshCookie(reply: FastifyReply, env: EnvConfig, value: string): void {
  reply.setCookie(REFRESH_COOKIE_NAME, value, {
    httpOnly: true,
    path: '/api/v1/auth',
    sameSite: env.cookieSameSite,
    secure: env.cookieSecure,
    maxAge: env.refreshTokenTtlDays * 86400,
  });
}

function clearRefreshCookie(reply: FastifyReply, env: EnvConfig): void {
  reply.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    path: '/api/v1/auth',
    sameSite: env.cookieSameSite,
    secure: env.cookieSecure,
  });
}

function ensureConfigured(env: EnvConfig, db: DatabaseClient, reply: FastifyReply): boolean {
  if (!env.jwtAccessSecret || !db.isConfigured) {
    void reply.code(503).send({
      error: 'AUTH_NOT_CONFIGURED',
      message: 'Authentication or database configuration is not available.',
    });
    return false;
  }
  return true;
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  env: EnvConfig,
  db: DatabaseClient
): Promise<void> {
  await app.register(async function authScope(scopedApp) {
    await scopedApp.register(rateLimit, {
      global: false,
      max: env.loginRateLimitMax,
      timeWindow: env.loginRateLimitWindowMs,
      keyGenerator: (request) => {
        const body = request.body as { employeeCode?: unknown } | undefined;
        const emp =
          typeof body?.employeeCode === 'string' && body.employeeCode.trim().length > 0
            ? normalizeEmployeeCode(body.employeeCode)
            : 'unknown';
        return `${request.ip}:${emp}`;
      },
      errorResponseBuilder: (_request, context) => ({
        statusCode: 429,
        error: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many login attempts. Please wait before trying again.',
        retryAfter: Math.ceil(context.ttl / 1000),
      }),
    });

    scopedApp.post(
      '/api/v1/auth/login',
      {
        config: {
          rateLimit: {
            max: env.loginRateLimitMax,
            timeWindow: env.loginRateLimitWindowMs,
          },
        },
      },
      async (request, reply) => {
        if (!ensureConfigured(env, db, reply)) return;

        const parsed = loginBodySchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: 'VALIDATION_ERROR',
            message: 'employeeCode and password are required.',
          });
        }

        const result = await loginWithEmployeeCode(app, env, db, {
          employeeCode: parsed.data.employeeCode,
          password: parsed.data.password,
          deviceLabel: parsed.data.deviceLabel,
          ipAddress: request.ip,
        });

        if (!result.ok) {
          if (result.retryAfterSeconds !== undefined) {
            reply.header('Retry-After', String(result.retryAfterSeconds));
          }
          return reply.code(result.statusCode).send({
            error: result.error,
            message: result.message,
          });
        }

        setRefreshCookie(reply, env, result.refreshCookieValue);
        return reply.code(200).send({
          accessToken: result.accessToken,
          expiresInSeconds: result.expiresInSeconds,
          user: result.user,
        });
      }
    );
  });

  app.post(
    '/api/v1/auth/refresh',
    { preHandler: [app.validateCookieOrigin] },
    async (request, reply) => {
      if (!ensureConfigured(env, db, reply)) return;

      const parsedBody = refreshBodySchema.safeParse(request.body);
      const rawCookie = request.cookies[REFRESH_COOKIE_NAME];
      const result = await rotateRefreshSession(
        app,
        env,
        db,
        rawCookie,
        parsedBody.success ? parsedBody.data?.deviceLabel : undefined
      );

      if (!result.ok) {
        if (result.clearCookie) {
          clearRefreshCookie(reply, env);
        }
        return reply.code(result.statusCode).send({
          error: result.error,
          message: result.message,
        });
      }

      setRefreshCookie(reply, env, result.refreshCookieValue);
      return reply.code(200).send({
        accessToken: result.accessToken,
        expiresInSeconds: result.expiresInSeconds,
        user: result.user,
      });
    }
  );

  app.post(
    '/api/v1/auth/logout',
    { preHandler: [app.validateCookieOrigin] },
    async (request, reply) => {
      await logoutRefreshSession(db, request.cookies[REFRESH_COOKIE_NAME]);
      clearRefreshCookie(reply, env);
      return reply.code(200).send({ ok: true });
    }
  );

  app.post(
    '/api/v1/auth/logout-all',
    { preHandler: [app.requireAuth] },
    async (request, reply) => {
      const auth = request.auth!;
      const revokedCount = await db.withTransaction(async (tx) => {
        const res = await tx.query<{ id: string }>(
          `UPDATE refresh_sessions
           SET revoked_at = now()
           WHERE user_id = $1 AND revoked_at IS NULL
           RETURNING id`,
          [auth.userId]
        );
        await writeAuditLog(tx, {
          actorUserId: auth.userId,
          actorRole: auth.role,
          depotId: auth.homeDepotId,
          action: 'auth_logout_all',
          entityType: 'user',
          entityId: auth.userId,
          afterState: { revokedCount: res.rows.length },
          auditIdentityRef: buildAuditIdentityRef(auth.employeeCode, auth.userId),
        });
        return res.rows.length;
      });

      clearRefreshCookie(reply, env);
      return reply.code(200).send({ ok: true, revokedCount });
    }
  );

  app.get('/api/v1/auth/me', { preHandler: [app.requireAuth] }, async (request, reply) => {
    const auth = request.auth!;
    const phone = await db.withTransaction(async (tx) => {
      const row = await tx.query<{ phone: string | null }>('SELECT phone FROM users WHERE id = $1', [
        auth.userId,
      ]);
      return row.rows[0]?.phone ?? null;
    });

    return reply.code(200).send({
      user: {
        id: auth.userId,
        employeeCode: auth.employeeCode,
        fullName: auth.fullName,
        phone,
        role: auth.role,
        homeDepotId: auth.homeDepotId,
        homeDepotCode: auth.homeDepotCode,
        sessionId: auth.sessionId,
        depotScopes: auth.depotScopes,
        capabilities: getCapabilitiesForRole(auth.role),
      },
    });
  });

  app.get('/api/v1/auth/sessions', { preHandler: [app.requireAuth] }, async (request, reply) => {
    const auth = request.auth!;
    const sessions = await db.withTransaction(async (tx) => {
      const res = await tx.query<{
        id: string;
        device_label: string | null;
        created_at: Date;
        expires_at: Date;
        revoked_at: Date | null;
      }>(
        `SELECT id, device_label, created_at, expires_at, revoked_at
         FROM refresh_sessions
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 25`,
        [auth.userId]
      );

      return res.rows.map((row) => ({
        id: row.id,
        deviceLabel: row.device_label,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        revokedAt: row.revoked_at,
        isCurrent: row.id === auth.sessionId,
      }));
    });

    return reply.code(200).send({ sessions });
  });

  app.delete(
    '/api/v1/auth/sessions/:sessionId',
    { preHandler: [app.requireAuth] },
    async (request, reply) => {
      const parsed = sessionParamsSchema.safeParse(request.params);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Invalid sessionId.' });
      }
      const auth = request.auth!;
      const targetSessionId = parsed.data.sessionId;

      const outcome = await db.withTransaction(async (tx) => {
        const res = await tx.query<{
          id: string;
          user_id: string;
          role: string;
          revoked_at: Date | null;
        }>(
          `SELECT rs.id, rs.user_id, u.role, rs.revoked_at
           FROM refresh_sessions rs
           JOIN users u ON u.id = rs.user_id
           WHERE rs.id = $1
           FOR UPDATE OF rs`,
          [targetSessionId]
        );
        if (res.rows.length === 0) {
          return { status: 'not_found' as const };
        }
        const target = res.rows[0];
        const isOwn = target.user_id === auth.userId;
        if (!isOwn) {
          if (!isValidRole(target.role) || !canManageTargetRole(auth.role, target.role)) {
            return { status: 'forbidden' as const };
          }
        }
        if (target.revoked_at === null) {
          await tx.query('UPDATE refresh_sessions SET revoked_at = now() WHERE id = $1', [target.id]);
          await writeAuditLog(tx, {
            actorUserId: auth.userId,
            actorRole: auth.role,
            depotId: auth.homeDepotId,
            action: 'auth_session_revoked',
            entityType: 'refresh_session',
            entityId: target.id,
            afterState: { targetUserId: target.user_id },
            auditIdentityRef: buildAuditIdentityRef(auth.employeeCode, auth.userId),
          });
        }
        return { status: 'ok' as const, isSelfSession: target.id === auth.sessionId };
      });

      if (outcome.status === 'not_found') {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Session not found.' });
      }
      if (outcome.status === 'forbidden') {
        return reply.code(403).send({ error: 'FORBIDDEN', message: 'Cannot revoke this session.' });
      }
      if (outcome.isSelfSession) {
        clearRefreshCookie(reply, env);
      }
      return reply.code(200).send({ ok: true });
    }
  );
}
