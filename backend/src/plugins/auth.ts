import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyJwt from '@fastify/jwt';
import type { EnvConfig } from '../config/env.js';
import type { DatabaseClient, QueryableClient } from '../db/pool.js';
import {
  isValidRole,
  type AuthenticatedUser,
  type DepotScopeGrant,
} from './rbac.js';

export const REFRESH_COOKIE_NAME = 'rr_refresh';

export interface AccessTokenClaims {
  sub: string;
  emp: string;
  sid: string;
  iat?: number;
  exp?: number;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthenticatedUser;
  }
  interface FastifyInstance {
    requireAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    validateCookieOrigin: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AccessTokenClaims;
    user: AccessTokenClaims;
  }
}

interface SessionUserRow {
  user_id: string;
  employee_code: string;
  full_name: string;
  role: string;
  home_depot_id: string;
  home_depot_code: string;
  user_active: boolean;
  locked_until: Date | null;
  session_expires_at: Date;
  session_revoked_at: Date | null;
}

interface DepotScopeRow {
  depot_id: string;
  depot_code: string;
  depot_name: string;
  can_book: boolean;
  can_deliver: boolean;
  can_view_reports: boolean;
}

export async function loadActiveUserScopes(
  tx: QueryableClient,
  userId: string
): Promise<DepotScopeGrant[]> {
  const scopeRes = await tx.query<DepotScopeRow>(
    `SELECT
       s.depot_id,
       d.code AS depot_code,
       d.name AS depot_name,
       s.can_book,
       s.can_deliver,
       s.can_view_reports
     FROM user_depot_scopes s
     JOIN depots d ON d.id = s.depot_id
     WHERE s.user_id = $1 AND d.active = TRUE
     ORDER BY d.corridor_order`,
    [userId]
  );

  return scopeRes.rows.map((row) => ({
    depotId: row.depot_id,
    depotCode: row.depot_code,
    depotName: row.depot_name,
    canBook: row.can_book,
    canDeliver: row.can_deliver,
    canViewReports: row.can_view_reports,
  }));
}

/**
 * Extracts and validates the request's origin on cookie-authenticated endpoints against configured CORS_ORIGIN(s).
 */
export function isAllowedRequestOrigin(
  headers: FastifyRequest['headers'],
  allowedOrigins: readonly string[]
): boolean {
  const allowedSet = new Set(allowedOrigins.map((origin) => origin.toLowerCase()));
  const rawOrigin = typeof headers.origin === 'string' ? headers.origin.trim() : '';

  if (rawOrigin.length > 0) {
    return allowedSet.has(rawOrigin.toLowerCase());
  }

  const rawReferer = typeof headers.referer === 'string' ? headers.referer.trim() : '';
  if (rawReferer.length > 0) {
    try {
      const parsed = new URL(rawReferer);
      return allowedSet.has(parsed.origin.toLowerCase());
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Registers @fastify/cookie, @fastify/jwt, cookie origin validator, and DB-backed requireAuth hook.
 */
export async function registerAuthPlugin(
  app: FastifyInstance,
  env: EnvConfig,
  db: DatabaseClient
): Promise<void> {
  await app.register(fastifyCookie);

  if (env.jwtAccessSecret) {
    await app.register(fastifyJwt, {
      secret: env.jwtAccessSecret,
      sign: {
        algorithm: 'HS256',
        expiresIn: env.jwtAccessTtlSeconds,
      },
      verify: {
        algorithms: ['HS256'],
      },
    });
  }

  app.decorate('validateCookieOrigin', async function validateCookieOrigin(
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> {
    if (!isAllowedRequestOrigin(request.headers, env.corsOrigins)) {
      return reply.code(403).send({
        error: 'ORIGIN_REJECTED',
        message: 'Invalid or missing Origin/Referer header on cookie-authenticated endpoint.',
      });
    }
  });

  app.decorate('requireAuth', async function requireAuth(
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> {
    if (!env.jwtAccessSecret || !db.isConfigured) {
      return reply.code(503).send({
        error: 'AUTH_NOT_CONFIGURED',
        message: 'Authentication or database configuration is not available.',
      });
    }

    let claims: AccessTokenClaims;
    try {
      claims = await request.jwtVerify<AccessTokenClaims>();
    } catch {
      return reply.code(401).send({
        error: 'AUTH_UNAUTHORIZED',
        message: 'Missing, expired, or invalid access token.',
      });
    }

    if (!claims.sub || !claims.sid) {
      return reply.code(401).send({
        error: 'AUTH_UNAUTHORIZED',
        message: 'Malformed access token claims.',
      });
    }

    const sessionState = await db.withTransaction(async (tx) => {
      const res = await tx.query<SessionUserRow>(
        `SELECT
           u.id AS user_id,
           u.employee_code,
           u.full_name,
           u.role,
           u.home_depot_id,
           d.code AS home_depot_code,
           u.active AS user_active,
           u.locked_until,
           rs.expires_at AS session_expires_at,
           rs.revoked_at AS session_revoked_at
         FROM refresh_sessions rs
         JOIN users u ON u.id = rs.user_id
         JOIN depots d ON d.id = u.home_depot_id
         WHERE rs.id = $1 AND rs.user_id = $2`,
        [claims.sid, claims.sub]
      );

      if (res.rows.length === 0) {
        return { kind: 'invalid_session' as const };
      }

      const row = res.rows[0];
      if (row.session_revoked_at !== null || new Date(row.session_expires_at).getTime() <= Date.now()) {
        return { kind: 'session_inactive' as const };
      }
      if (!row.user_active) {
        return { kind: 'user_disabled' as const };
      }
      if (row.locked_until !== null && new Date(row.locked_until).getTime() > Date.now()) {
        return { kind: 'user_locked' as const };
      }
      if (!isValidRole(row.role)) {
        return { kind: 'invalid_session' as const };
      }

      const depotScopes = await loadActiveUserScopes(tx, row.user_id);

      return {
        kind: 'ok' as const,
        user: {
          userId: row.user_id,
          employeeCode: row.employee_code,
          fullName: row.full_name,
          role: row.role,
          homeDepotId: row.home_depot_id,
          homeDepotCode: row.home_depot_code,
          sessionId: claims.sid,
          depotScopes,
        } satisfies AuthenticatedUser,
      };
    });

    if (sessionState.kind === 'invalid_session' || sessionState.kind === 'session_inactive') {
      return reply.code(401).send({
        error: 'SESSION_REVOKED_OR_EXPIRED',
        message: 'Session is no longer active. Please log in again.',
      });
    }
    if (sessionState.kind === 'user_disabled') {
      return reply.code(403).send({
        error: 'ACCOUNT_DISABLED',
        message: 'This user account has been disabled.',
      });
    }
    if (sessionState.kind === 'user_locked') {
      return reply.code(423).send({
        error: 'ACCOUNT_LOCKED',
        message: 'This user account is temporarily locked.',
      });
    }

    request.auth = sessionState.user;
  });
}
