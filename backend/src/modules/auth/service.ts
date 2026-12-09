import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { EnvConfig } from '../../config/env.js';
import type { DatabaseClient } from '../../db/pool.js';
import {
  constantTimeHexEqual,
  generateOpaqueTokenSecret,
  hashRefreshSecret,
  verifyPasswordConstantTime,
} from '../../utils/password.js';
import { writeAuditLog } from '../../plugins/audit.js';
import { loadActiveUserScopes } from '../../plugins/auth.js';
import {
  getCapabilitiesForRole,
  isValidRole,
  type DepotScopeGrant,
  type UserRole,
} from '../../plugins/rbac.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AuthUserProjection {
  id: string;
  employeeCode: string;
  fullName: string;
  phone: string | null;
  role: UserRole;
  homeDepotId: string;
  homeDepotCode: string;
  depotScopes: DepotScopeGrant[];
  capabilities: string[];
}

export type LoginResult =
  | {
      ok: true;
      accessToken: string;
      expiresInSeconds: number;
      refreshCookieValue: string;
      user: AuthUserProjection;
    }
  | {
      ok: false;
      statusCode: 401 | 403 | 423;
      error: string;
      message: string;
      retryAfterSeconds?: number;
    };

export type RefreshResult =
  | {
      ok: true;
      accessToken: string;
      expiresInSeconds: number;
      refreshCookieValue: string;
      user: AuthUserProjection;
    }
  | {
      ok: false;
      statusCode: 401 | 403 | 423;
      error: string;
      message: string;
      clearCookie: boolean;
    };

interface LoginUserRow {
  id: string;
  employee_code: string;
  full_name: string;
  phone: string | null;
  password_hash: string;
  role: string;
  home_depot_id: string;
  home_depot_code: string;
  active: boolean;
  failed_attempts: number;
  locked_until: Date | null;
}

interface RefreshSessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  device_label: string | null;
  expires_at: Date;
  revoked_at: Date | null;
}

export function normalizeEmployeeCode(code: string): string {
  return code.trim().toUpperCase();
}

export function buildAuditIdentityRef(employeeCode: string, userId?: string): string {
  return userId ? `emp:${employeeCode}:${userId}` : `emp:${employeeCode}`;
}

export function parseRefreshCookieValue(rawCookie: string | undefined): {
  sessionId: string;
  opaqueSecret: string;
} | null {
  if (!rawCookie || typeof rawCookie !== 'string') {
    return null;
  }
  const dotIndex = rawCookie.indexOf('.');
  if (dotIndex <= 0 || dotIndex === rawCookie.length - 1) {
    return null;
  }
  const sessionId = rawCookie.slice(0, dotIndex);
  const opaqueSecret = rawCookie.slice(dotIndex + 1);
  if (!UUID_REGEX.test(sessionId) || opaqueSecret.length < 16) {
    return null;
  }
  return { sessionId, opaqueSecret };
}

export async function loginWithEmployeeCode(
  app: FastifyInstance,
  env: EnvConfig,
  db: DatabaseClient,
  params: {
    employeeCode: string;
    password: string;
    deviceLabel?: string;
    ipAddress?: string;
  }
): Promise<LoginResult> {
  const employeeCode = normalizeEmployeeCode(params.employeeCode);

  return db.withTransaction(async (tx) => {
    const userRes = await tx.query<LoginUserRow>(
      `SELECT
         u.id,
         u.employee_code,
         u.full_name,
         u.phone,
         u.password_hash,
         u.role,
         u.home_depot_id,
         d.code AS home_depot_code,
         u.active,
         u.failed_attempts,
         u.locked_until
       FROM users u
       JOIN depots d ON d.id = u.home_depot_id
       WHERE UPPER(u.employee_code) = $1
       FOR UPDATE OF u`,
      [employeeCode]
    );

    const userRow = userRes.rows[0];
    const passwordMatches = await verifyPasswordConstantTime(
      params.password,
      userRow?.password_hash ?? null
    );

    if (!userRow) {
      await writeAuditLog(tx, {
        actorUserId: null,
        actorRole: null,
        depotId: null,
        action: 'auth_login_failed',
        entityType: 'user',
        entityId: employeeCode,
        afterState: { reason: 'unknown_employee_code', ipAddress: params.ipAddress ?? null },
        auditIdentityRef: buildAuditIdentityRef(employeeCode),
      });
      return {
        ok: false,
        statusCode: 401,
        error: 'INVALID_CREDENTIALS',
        message: 'Invalid employee code or password.',
      };
    }

    if (!userRow.active) {
      await writeAuditLog(tx, {
        actorUserId: userRow.id,
        actorRole: userRow.role,
        depotId: userRow.home_depot_id,
        action: 'auth_login_failed',
        entityType: 'user',
        entityId: userRow.id,
        afterState: { reason: 'account_disabled', ipAddress: params.ipAddress ?? null },
        auditIdentityRef: buildAuditIdentityRef(userRow.employee_code, userRow.id),
      });
      return {
        ok: false,
        statusCode: 403,
        error: 'ACCOUNT_DISABLED',
        message: 'This user account has been disabled.',
      };
    }

    const nowMs = Date.now();
    if (userRow.locked_until !== null && new Date(userRow.locked_until).getTime() > nowMs) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((new Date(userRow.locked_until).getTime() - nowMs) / 1000)
      );
      await writeAuditLog(tx, {
        actorUserId: userRow.id,
        actorRole: userRow.role,
        depotId: userRow.home_depot_id,
        action: 'auth_login_failed',
        entityType: 'user',
        entityId: userRow.id,
        afterState: {
          reason: 'account_locked',
          retryAfterSeconds,
          ipAddress: params.ipAddress ?? null,
        },
        auditIdentityRef: buildAuditIdentityRef(userRow.employee_code, userRow.id),
      });
      return {
        ok: false,
        statusCode: 423,
        error: 'ACCOUNT_LOCKED',
        message: 'Account temporarily locked due to repeated failed login attempts.',
        retryAfterSeconds,
      };
    }

    if (!passwordMatches || !isValidRole(userRow.role)) {
      const nextFailed = userRow.failed_attempts + 1;
      const shouldLock = nextFailed >= env.loginMaxFailedAttempts;
      const lockedUntil = shouldLock
        ? new Date(nowMs + env.loginLockoutMinutes * 60 * 1000)
        : null;

      await tx.query(
        `UPDATE users
         SET failed_attempts = $2,
             locked_until = $3,
             updated_at = now()
         WHERE id = $1`,
        [userRow.id, nextFailed, lockedUntil]
      );

      await writeAuditLog(tx, {
        actorUserId: userRow.id,
        actorRole: userRow.role,
        depotId: userRow.home_depot_id,
        action: shouldLock ? 'auth_account_locked' : 'auth_login_failed',
        entityType: 'user',
        entityId: userRow.id,
        afterState: {
          reason: shouldLock ? 'max_failed_attempts_reached' : 'invalid_password',
          failedAttempts: nextFailed,
          lockoutMinutes: shouldLock ? env.loginLockoutMinutes : null,
          ipAddress: params.ipAddress ?? null,
        },
        auditIdentityRef: buildAuditIdentityRef(userRow.employee_code, userRow.id),
      });

      if (shouldLock) {
        return {
          ok: false,
          statusCode: 423,
          error: 'ACCOUNT_LOCKED',
          message: `Account locked for ${env.loginLockoutMinutes} minutes due to repeated failed login attempts.`,
          retryAfterSeconds: env.loginLockoutMinutes * 60,
        };
      }

      return {
        ok: false,
        statusCode: 401,
        error: 'INVALID_CREDENTIALS',
        message: 'Invalid employee code or password.',
      };
    }

    await tx.query(
      `UPDATE users
       SET failed_attempts = 0,
           locked_until = NULL,
           updated_at = now()
       WHERE id = $1`,
      [userRow.id]
    );

    const sessionId = randomUUID();
    const opaqueSecret = generateOpaqueTokenSecret();
    const tokenHash = hashRefreshSecret(opaqueSecret);
    const expiresAt = new Date(nowMs + env.refreshTokenTtlDays * 86400 * 1000);

    await tx.query(
      `INSERT INTO refresh_sessions (id, user_id, token_hash, device_label, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [sessionId, userRow.id, tokenHash, params.deviceLabel ?? null, expiresAt]
    );

    const depotScopes = await loadActiveUserScopes(tx, userRow.id);

    await writeAuditLog(tx, {
      actorUserId: userRow.id,
      actorRole: userRow.role,
      depotId: userRow.home_depot_id,
      action: 'auth_login_success',
      entityType: 'refresh_session',
      entityId: sessionId,
      afterState: {
        employeeCode: userRow.employee_code,
        deviceLabel: params.deviceLabel ?? null,
        ipAddress: params.ipAddress ?? null,
      },
      auditIdentityRef: buildAuditIdentityRef(userRow.employee_code, userRow.id),
    });

    const accessToken = await app.jwt.sign({
      sub: userRow.id,
      emp: userRow.employee_code,
      sid: sessionId,
    });

    return {
      ok: true,
      accessToken,
      expiresInSeconds: env.jwtAccessTtlSeconds,
      refreshCookieValue: `${sessionId}.${opaqueSecret}`,
      user: {
        id: userRow.id,
        employeeCode: userRow.employee_code,
        fullName: userRow.full_name,
        phone: userRow.phone,
        role: userRow.role,
        homeDepotId: userRow.home_depot_id,
        homeDepotCode: userRow.home_depot_code,
        depotScopes,
        capabilities: getCapabilitiesForRole(userRow.role),
      },
    };
  });
}

export async function rotateRefreshSession(
  app: FastifyInstance,
  env: EnvConfig,
  db: DatabaseClient,
  rawCookie: string | undefined,
  deviceLabel?: string
): Promise<RefreshResult> {
  const parsed = parseRefreshCookieValue(rawCookie);
  if (!parsed) {
    return {
      ok: false,
      statusCode: 401,
      error: 'REFRESH_MISSING_OR_MALFORMED',
      message: 'Valid refresh cookie is required.',
      clearCookie: true,
    };
  }

  return db.withTransaction(async (tx) => {
    const sessRes = await tx.query<RefreshSessionRow>(
      `SELECT id, user_id, token_hash, device_label, expires_at, revoked_at
       FROM refresh_sessions
       WHERE id = $1
       FOR UPDATE`,
      [parsed.sessionId]
    );

    if (sessRes.rows.length === 0) {
      return {
        ok: false,
        statusCode: 401,
        error: 'INVALID_REFRESH_SESSION',
        message: 'Refresh session not found.',
        clearCookie: true,
      };
    }

    const sessionRow = sessRes.rows[0];
    const submittedHash = hashRefreshSecret(parsed.opaqueSecret);
    if (!constantTimeHexEqual(submittedHash, sessionRow.token_hash)) {
      return {
        ok: false,
        statusCode: 401,
        error: 'INVALID_REFRESH_SESSION',
        message: 'Refresh token validation failed.',
        clearCookie: true,
      };
    }

    // Reuse detection: if a previously rotated or revoked refresh token is presented again,
    // immediately revoke every active session belonging to that user.
    if (sessionRow.revoked_at !== null) {
      const revoked = await tx.query<{ id: string }>(
        `UPDATE refresh_sessions
         SET revoked_at = now()
         WHERE user_id = $1 AND revoked_at IS NULL
         RETURNING id`,
        [sessionRow.user_id]
      );

      await writeAuditLog(tx, {
        actorUserId: sessionRow.user_id,
        actorRole: null,
        depotId: null,
        action: 'auth_refresh_reuse_detected',
        entityType: 'user',
        entityId: sessionRow.user_id,
        afterState: {
          replayedSessionId: sessionRow.id,
          revokedActiveSessions: revoked.rows.length,
        },
        reason: 'Rotated or revoked refresh token replayed; all active user sessions revoked.',
        auditIdentityRef: `user:${sessionRow.user_id}`,
      });

      return {
        ok: false,
        statusCode: 401,
        error: 'SESSION_COMPROMISED',
        message: 'Session token reuse detected. All active sessions have been revoked.',
        clearCookie: true,
      };
    }

    const nowMs = Date.now();
    if (new Date(sessionRow.expires_at).getTime() <= nowMs) {
      await tx.query('UPDATE refresh_sessions SET revoked_at = now() WHERE id = $1', [
        sessionRow.id,
      ]);
      return {
        ok: false,
        statusCode: 401,
        error: 'REFRESH_EXPIRED',
        message: 'Refresh session expired. Please log in again.',
        clearCookie: true,
      };
    }

    const userRes = await tx.query<Omit<LoginUserRow, 'password_hash' | 'failed_attempts'>>(
      `SELECT
         u.id,
         u.employee_code,
         u.full_name,
         u.phone,
         u.role,
         u.home_depot_id,
         d.code AS home_depot_code,
         u.active,
         u.locked_until
       FROM users u
       JOIN depots d ON d.id = u.home_depot_id
       WHERE u.id = $1
       FOR SHARE OF u`,
      [sessionRow.user_id]
    );

    const userRow = userRes.rows[0];
    if (!userRow || !userRow.active) {
      await tx.query('UPDATE refresh_sessions SET revoked_at = now() WHERE id = $1', [
        sessionRow.id,
      ]);
      return {
        ok: false,
        statusCode: 403,
        error: 'ACCOUNT_DISABLED',
        message: 'This user account has been disabled.',
        clearCookie: true,
      };
    }

    if (userRow.locked_until !== null && new Date(userRow.locked_until).getTime() > nowMs) {
      await tx.query('UPDATE refresh_sessions SET revoked_at = now() WHERE id = $1', [
        sessionRow.id,
      ]);
      return {
        ok: false,
        statusCode: 423,
        error: 'ACCOUNT_LOCKED',
        message: 'This user account is temporarily locked.',
        clearCookie: true,
      };
    }

    if (!isValidRole(userRow.role)) {
      return {
        ok: false,
        statusCode: 401,
        error: 'INVALID_USER_ROLE',
        message: 'User role is invalid.',
        clearCookie: true,
      };
    }

    await tx.query('UPDATE refresh_sessions SET revoked_at = now() WHERE id = $1', [sessionRow.id]);

    const nextSessionId = randomUUID();
    const nextSecret = generateOpaqueTokenSecret();
    const nextHash = hashRefreshSecret(nextSecret);
    const nextExpiresAt = new Date(nowMs + env.refreshTokenTtlDays * 86400 * 1000);

    await tx.query(
      `INSERT INTO refresh_sessions (id, user_id, token_hash, device_label, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        nextSessionId,
        userRow.id,
        nextHash,
        deviceLabel ?? sessionRow.device_label ?? null,
        nextExpiresAt,
      ]
    );

    const depotScopes = await loadActiveUserScopes(tx, userRow.id);

    await writeAuditLog(tx, {
      actorUserId: userRow.id,
      actorRole: userRow.role,
      depotId: userRow.home_depot_id,
      action: 'auth_token_refreshed',
      entityType: 'refresh_session',
      entityId: nextSessionId,
      beforeState: { previousSessionId: sessionRow.id },
      afterState: { newSessionId: nextSessionId },
      auditIdentityRef: buildAuditIdentityRef(userRow.employee_code, userRow.id),
    });

    const accessToken = await app.jwt.sign({
      sub: userRow.id,
      emp: userRow.employee_code,
      sid: nextSessionId,
    });

    return {
      ok: true,
      accessToken,
      expiresInSeconds: env.jwtAccessTtlSeconds,
      refreshCookieValue: `${nextSessionId}.${nextSecret}`,
      user: {
        id: userRow.id,
        employeeCode: userRow.employee_code,
        fullName: userRow.full_name,
        phone: userRow.phone,
        role: userRow.role,
        homeDepotId: userRow.home_depot_id,
        homeDepotCode: userRow.home_depot_code,
        depotScopes,
        capabilities: getCapabilitiesForRole(userRow.role),
      },
    };
  });
}

export async function logoutRefreshSession(
  db: DatabaseClient,
  rawCookie: string | undefined
): Promise<void> {
  const parsed = parseRefreshCookieValue(rawCookie);
  if (!parsed || !db.isConfigured) {
    return;
  }

  await db.withTransaction(async (tx) => {
    const sessRes = await tx.query<RefreshSessionRow>(
      `SELECT id, user_id, token_hash, device_label, expires_at, revoked_at
       FROM refresh_sessions
       WHERE id = $1
       FOR UPDATE`,
      [parsed.sessionId]
    );
    if (sessRes.rows.length === 0) {
      return;
    }
    const row = sessRes.rows[0];
    if (!constantTimeHexEqual(hashRefreshSecret(parsed.opaqueSecret), row.token_hash)) {
      return;
    }
    if (row.revoked_at === null) {
      await tx.query('UPDATE refresh_sessions SET revoked_at = now() WHERE id = $1', [row.id]);
      await writeAuditLog(tx, {
        actorUserId: row.user_id,
        actorRole: null,
        depotId: null,
        action: 'auth_logout',
        entityType: 'refresh_session',
        entityId: row.id,
        auditIdentityRef: `user:${row.user_id}`,
      });
    }
  });
}
