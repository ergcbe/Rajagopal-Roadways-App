import 'dotenv/config';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseEnv } from '../../config/env.js';
import { runMigrations } from '../../db/migrate.js';
import { createDatabaseClient } from '../../db/pool.js';
import { bootstrapInitialOwner } from '../../db/bootstrapOwner.js';
import { buildApp } from '../../app.js';
import { REFRESH_COOKIE_NAME } from '../../plugins/auth.js';
import {
  requireCapability,
  requireDepotPermission,
} from '../../plugins/rbac.js';

const TEST_SCHEMA = 'test_isolated';
if (TEST_SCHEMA !== 'test_isolated') {
  throw new Error('Refusing to run destructive database tests outside test_isolated schema.');
}

const TEST_ORIGIN = 'http://localhost:5173';
const TEST_JWT_SECRET = 'integration-test-jwt-secret-minimum-32-characters-2026';

const baseEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  CORS_ORIGIN: TEST_ORIGIN,
  JWT_ACCESS_SECRET: TEST_JWT_SECRET,
  JWT_ACCESS_TTL_SECONDS: '900',
  REFRESH_TOKEN_TTL_DAYS: '7',
  LOGIN_RATE_LIMIT_MAX: '50',
  LOGIN_RATE_LIMIT_WINDOW_MS: '60000',
  LOGIN_MAX_FAILED_ATTEMPTS: '3',
  LOGIN_LOCKOUT_MINUTES: '15',
});

if (!baseEnv.databaseUrl) {
  throw new Error('DATABASE_URL must be configured in backend/.env for auth.db.test.ts.');
}

const rawPool = new Pool({
  connectionString: baseEnv.databaseUrl,
  max: 6,
  connectionTimeoutMillis: baseEnv.dbConnectTimeoutMs,
  idleTimeoutMillis: baseEnv.dbIdleTimeoutMs,
  ssl: baseEnv.dbSsl ? { rejectUnauthorized: false } : false,
});

function extractCookieValue(
  res: { cookies?: Array<{ name: string; value: string; httpOnly?: boolean; path?: string }> },
  name: string
): { value: string; httpOnly?: boolean; path?: string } | undefined {
  return res.cookies?.find((c) => c.name === name);
}

describe('Auth, 5-Role RBAC, Depot Scopes & Session Rotation DB Integration (test_isolated)', () => {
  const db = createDatabaseClient(baseEnv, rawPool, { searchPath: `${TEST_SCHEMA}, extensions` });
  let app: Awaited<ReturnType<typeof buildApp>>;
  let cbeDepotId = '';
  let mysDepotId = '';
  let ownerToken = '';
  let adminToken = '';
  let ownerCode = 'OWN-01';
  let ownerId = '';
  let bookingOpId = '';

  beforeAll(async () => {
    const client = await rawPool.connect();
    try {
      await client.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
      await client.query(`CREATE SCHEMA ${TEST_SCHEMA}`);
    } finally {
      client.release();
    }

    await runMigrations(rawPool, { schema: TEST_SCHEMA });

    app = await buildApp({ env: baseEnv, db, logger: false });

    // Mount isolated test-only protected endpoints to verify RBAC & depot guards end-to-end.
    app.get(
      '/api/test/financial-summary',
      { preHandler: [app.requireAuth, requireCapability('view_company_financials')] },
      async (_req, reply) => reply.code(200).send({ grandTotalPaise: 144000 })
    );

    app.post<{ Params: { depotId: string } }>(
      '/api/test/depots/:depotId/book-check',
      {
        preHandler: [
          app.requireAuth,
          requireCapability('book_lr'),
          requireDepotPermission(
            (req) => (req.params as { depotId?: string }).depotId,
            'can_book'
          ),
        ],
      },
      async (_req, reply) => reply.code(200).send({ allowed: true })
    );

    app.post<{ Params: { depotId: string } }>(
      '/api/test/depots/:depotId/deliver-check',
      {
        preHandler: [
          app.requireAuth,
          requireCapability('confirm_delivery'),
          requireDepotPermission(
            (req) => (req.params as { depotId?: string }).depotId,
            'can_deliver'
          ),
        ],
      },
      async (_req, reply) => reply.code(200).send({ allowed: true })
    );

    const depotsRes = await app.inject({ method: 'GET', url: '/health' });
    expect(depotsRes.statusCode).toBe(200);

    await db.withTransaction(async (tx) => {
      const depots = await tx.query<{ id: string; code: string }>(
        'SELECT id, code FROM depots WHERE code IN ($1, $2)',
        ['CBE-01', 'MYS']
      );
      cbeDepotId = depots.rows.find((d) => d.code === 'CBE-01')!.id;
      mysDepotId = depots.rows.find((d) => d.code === 'MYS')!.id;
    });
  });

  afterAll(async () => {
    await app.close();

    const checkPool = new Pool({
      connectionString: baseEnv.databaseUrl,
      max: 2,
      ssl: baseEnv.dbSsl ? { rejectUnauthorized: false } : false,
    });
    const client = await checkPool.connect();
    try {
      const pubCheck = await client.query<{
        depots: string;
        users: string;
        audit_logs: string;
        waybills: string;
      }>(
        `SELECT
           (SELECT count(*)::text FROM public.depots) AS depots,
           (SELECT count(*)::text FROM public.users) AS users,
           (SELECT count(*)::text FROM public.audit_logs) AS audit_logs,
           (SELECT count(*)::text FROM public.waybills) AS waybills`
      );
      expect(pubCheck.rows[0]).toEqual({
        depots: '5',
        users: '0',
        audit_logs: '0',
        waybills: '0',
      });
      await client.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
    } finally {
      client.release();
      await checkPool.end();
    }
  });

  it('serializes concurrent Owner bootstrap attempts so only one Owner can be created', async () => {
    const [attemptA, attemptB] = await Promise.all([
      bootstrapInitialOwner(db, {
        BOOTSTRAP_OWNER_CODE: 'own-01',
        BOOTSTRAP_OWNER_NAME: 'Rajagopal Founder',
        BOOTSTRAP_OWNER_PASSWORD: 'FounderSecret#2026',
        BOOTSTRAP_OWNER_DEPOT_CODE: 'CBE-01',
      }),
      bootstrapInitialOwner(db, {
        BOOTSTRAP_OWNER_CODE: 'own-02',
        BOOTSTRAP_OWNER_NAME: 'Concurrent Founder',
        BOOTSTRAP_OWNER_PASSWORD: 'FounderSecret#2026',
        BOOTSTRAP_OWNER_DEPOT_CODE: 'CBE-01',
      }),
    ]);

    const created = [attemptA, attemptB].filter((r) => r.status === 'created');
    const skipped = [attemptA, attemptB].filter((r) => r.status === 'already_exists');
    expect(created).toHaveLength(1);
    expect(skipped).toHaveLength(1);

    ownerId = created[0].userId;
    ownerCode = created[0].employeeCode;
    expect(skipped[0].existingOwnerCode).toBe(ownerCode);

    const ownerCount = await db.withTransaction(async (tx) => {
      const res = await tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM users WHERE role = 'owner'"
      );
      return res.rows[0].cnt;
    });
    expect(ownerCount).toBe('1');

    const third = await bootstrapInitialOwner(db, {
      BOOTSTRAP_OWNER_CODE: 'OWN-99',
      BOOTSTRAP_OWNER_NAME: 'Should Skip',
      BOOTSTRAP_OWNER_PASSWORD: 'AnotherSecret#2026',
    });
    expect(third).toEqual({
      status: 'already_exists',
      existingOwnerCode: ownerCode,
    });
  });

  it('provisions all five roles, enforces admin-to-owner escalation guard, and enforces depot scopes', async () => {
    const ownerLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { employeeCode: ownerCode, password: 'FounderSecret#2026', deviceLabel: 'Owner PC' },
    });
    expect(ownerLogin.statusCode).toBe(200);
    const ownerCookie = extractCookieValue(ownerLogin, REFRESH_COOKIE_NAME);
    expect(ownerCookie?.httpOnly).toBe(true);
    expect(ownerCookie?.path).toBe('/api/v1/auth');
    ownerToken = ownerLogin.json().accessToken;

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().user.role).toBe('owner');

    const createAdmin = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        employeeCode: 'ADM-01',
        fullName: 'Coimbatore Admin',
        password: 'AdminSecret#2026',
        role: 'admin',
        homeDepotId: cbeDepotId,
      },
    });
    expect(createAdmin.statusCode).toBe(201);

    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { employeeCode: 'ADM-01', password: 'AdminSecret#2026' },
    });
    expect(adminLogin.statusCode).toBe(200);
    adminToken = adminLogin.json().accessToken;

    // Admin CANNOT create Owner, promote to Owner, or modify Owner
    const adminCreateOwner = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        employeeCode: 'OWN-02',
        fullName: 'Illegal Owner',
        password: 'SecretPass#2026',
        role: 'owner',
        homeDepotId: cbeDepotId,
      },
    });
    expect(adminCreateOwner.statusCode).toBe(403);
    expect(adminCreateOwner.json().error).toBe('ROLE_ESCALATION_DENIED');

    const adminPatchOwner = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/users/${ownerId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { active: false },
    });
    expect(adminPatchOwner.statusCode).toBe(403);
    expect(adminPatchOwner.json().error).toBe('ROLE_ESCALATION_DENIED');

    // Create booking_operator (CBE-01 can_book only), delivering_operator (MYS can_deliver only), driver
    const createClerk = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        employeeCode: 'CBE-08',
        fullName: 'Booking Clerk',
        password: 'ClerkSecret#2026',
        role: 'booking_operator',
        homeDepotId: cbeDepotId,
        depotScopes: [
          { depotId: cbeDepotId, canBook: true, canDeliver: false, canViewReports: false },
        ],
      },
    });
    expect(createClerk.statusCode).toBe(201);
    bookingOpId = createClerk.json().user.id;

    // Admin cannot promote booking_operator to Owner
    const promoteAttempt = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/users/${bookingOpId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { role: 'owner' },
    });
    expect(promoteAttempt.statusCode).toBe(403);

    const createDeliverer = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        employeeCode: 'DEL-03',
        fullName: 'Mysuru Operator',
        password: 'DeliverSecret#2026',
        role: 'delivering_operator',
        homeDepotId: mysDepotId,
        depotScopes: [
          { depotId: mysDepotId, canBook: false, canDeliver: true, canViewReports: false },
        ],
      },
    });
    expect(createDeliverer.statusCode).toBe(201);

    const createDriver = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        employeeCode: 'DRV-14',
        fullName: 'Corridor Driver',
        password: 'DriverSecret#2026',
        role: 'driver',
        homeDepotId: cbeDepotId,
        depotScopes: [],
      },
    });
    expect(createDriver.statusCode).toBe(201);

    const clerkToken = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { employeeCode: 'CBE-08', password: 'ClerkSecret#2026' },
      })
    ).json().accessToken;

    const delivererToken = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { employeeCode: 'DEL-03', password: 'DeliverSecret#2026' },
      })
    ).json().accessToken;

    const driverToken = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { employeeCode: 'DRV-14', password: 'DriverSecret#2026' },
      })
    ).json().accessToken;

    // Company financials & admin user/audit endpoints: Owner/Admin 200, operational roles 403
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/test/financial-summary',
          headers: { authorization: `Bearer ${ownerToken}` },
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/test/financial-summary',
          headers: { authorization: `Bearer ${adminToken}` },
        })
      ).statusCode
    ).toBe(200);

    for (const token of [clerkToken, delivererToken, driverToken]) {
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/test/financial-summary',
            headers: { authorization: `Bearer ${token}` },
          })
        ).statusCode
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/v1/admin/users',
            headers: { authorization: `Bearer ${token}` },
          })
        ).statusCode
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/v1/audit-logs',
            headers: { authorization: `Bearer ${token}` },
          })
        ).statusCode
      ).toBe(403);
    }

    // Default-deny depot permissions: CBE-08 can book CBE-01 (200), denied MYS (403)
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/test/depots/${cbeDepotId}/book-check`,
          headers: { authorization: `Bearer ${clerkToken}` },
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/test/depots/${mysDepotId}/book-check`,
          headers: { authorization: `Bearer ${clerkToken}` },
        })
      ).statusCode
    ).toBe(403);

    // DEL-03 can deliver MYS (200), denied CBE-01 (403) and book_lr (403)
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/test/depots/${mysDepotId}/deliver-check`,
          headers: { authorization: `Bearer ${delivererToken}` },
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/test/depots/${cbeDepotId}/deliver-check`,
          headers: { authorization: `Bearer ${delivererToken}` },
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/test/depots/${mysDepotId}/book-check`,
          headers: { authorization: `Bearer ${delivererToken}` },
        })
      ).statusCode
    ).toBe(403);

    // Driver denied MYS deliver-check until granted explicit depot scope
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/test/depots/${mysDepotId}/deliver-check`,
          headers: { authorization: `Bearer ${driverToken}` },
        })
      ).statusCode
    ).toBe(403);
  });

  it('handles refresh rotation, origin validation, replay detection, logout, and lockout', async () => {
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { employeeCode: 'CBE-08', password: 'ClerkSecret#2026', deviceLabel: 'Counter Tablet' },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookie1 = extractCookieValue(loginRes, REFRESH_COOKIE_NAME)!;
    const token1 = loginRes.json().accessToken;

    // Cookie endpoint without valid Origin/Referer MUST be rejected (403 ORIGIN_REJECTED)
    const missingOrigin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      cookies: { [REFRESH_COOKIE_NAME]: cookie1.value },
    });
    expect(missingOrigin.statusCode).toBe(403);
    expect(missingOrigin.json().error).toBe('ORIGIN_REJECTED');

    const foreignOrigin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { origin: 'https://evil.example' },
      cookies: { [REFRESH_COOKIE_NAME]: cookie1.value },
    });
    expect(foreignOrigin.statusCode).toBe(403);

    // Valid refresh rotates session cleanly
    const refreshRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { origin: TEST_ORIGIN },
      cookies: { [REFRESH_COOKIE_NAME]: cookie1.value },
    });
    expect(refreshRes.statusCode).toBe(200);
    const cookie2 = extractCookieValue(refreshRes, REFRESH_COOKIE_NAME)!;
    const token2 = refreshRes.json().accessToken;
    expect(cookie2.value).not.toBe(cookie1.value);

    // Old access token linked to rotated session is rejected immediately on DB check (401)
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/auth/me',
          headers: { authorization: `Bearer ${token1}` },
        })
      ).statusCode
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/auth/me',
          headers: { authorization: `Bearer ${token2}` },
        })
      ).statusCode
    ).toBe(200);

    // Replaying old cookie1 triggers reuse detection and revokes ALL sessions for CBE-08
    const replayRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { origin: TEST_ORIGIN },
      cookies: { [REFRESH_COOKIE_NAME]: cookie1.value },
    });
    expect(replayRes.statusCode).toBe(401);
    expect(replayRes.json().error).toBe('SESSION_COMPROMISED');

    // token2 (the rotated active session) must now ALSO be rejected immediately
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/auth/me',
          headers: { authorization: `Bearer ${token2}` },
        })
      ).statusCode
    ).toBe(401);

    // Account lockout after LOGIN_MAX_FAILED_ATTEMPTS = 3, then Admin unlock
    for (let i = 0; i < 2; i++) {
      const bad = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { employeeCode: 'CBE-08', password: 'WrongPassword' },
      });
      expect(bad.statusCode).toBe(401);
    }
    const thirdBad = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { employeeCode: 'CBE-08', password: 'WrongPassword' },
    });
    expect(thirdBad.statusCode).toBe(423);
    expect(thirdBad.json().error).toBe('ACCOUNT_LOCKED');

    const lockedRightPassword = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { employeeCode: 'CBE-08', password: 'ClerkSecret#2026' },
    });
    expect(lockedRightPassword.statusCode).toBe(423);

    const unlockRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/users/${bookingOpId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { unlockAccount: true, reason: 'Operator confirmed lock reset' },
    });
    expect(unlockRes.statusCode).toBe(200);

    const unlockedLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { employeeCode: 'CBE-08', password: 'ClerkSecret#2026' },
    });
    expect(unlockedLogin.statusCode).toBe(200);
    const clerkCookie = extractCookieValue(unlockedLogin, REFRESH_COOKIE_NAME)!;
    const clerkJwt = unlockedLogin.json().accessToken;

    // Logout immediately invalidates access token against DB refresh_sessions
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { origin: TEST_ORIGIN },
      cookies: { [REFRESH_COOKIE_NAME]: clerkCookie.value },
    });
    expect(logoutRes.statusCode).toBe(200);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/auth/me',
          headers: { authorization: `Bearer ${clerkJwt}` },
        })
      ).statusCode
    ).toBe(401);
  });

  it('immediately revokes active sessions on account disablement/scope narrowing, enforces rate limiting, and writes secret-free audit logs', async () => {
    const activeLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { employeeCode: 'CBE-08', password: 'ClerkSecret#2026' },
    });
    expect(activeLogin.statusCode).toBe(200);
    const activeJwt = activeLogin.json().accessToken;

    // Narrowing scopes immediately revokes active sessions
    const narrowRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/admin/users/${bookingOpId}/scopes`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { depotScopes: [], reason: 'Shift reassignment audit test' },
    });
    expect(narrowRes.statusCode).toBe(200);
    expect(narrowRes.json().revokedSessions).toBeGreaterThanOrEqual(1);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/auth/me',
          headers: { authorization: `Bearer ${activeJwt}` },
        })
      ).statusCode
    ).toBe(401);

    // Re-login then disable user -> immediate 403 on protected route and login
    const secondLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { employeeCode: 'CBE-08', password: 'ClerkSecret#2026' },
    });
    expect(secondLogin.statusCode).toBe(200);
    const secondJwt = secondLogin.json().accessToken;

    const disableRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/users/${bookingOpId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { active: false, reason: 'Temporary suspension check' },
    });
    expect(disableRes.statusCode).toBe(200);
    expect(disableRes.json().revokedSessions).toBeGreaterThanOrEqual(1);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/auth/me',
          headers: { authorization: `Bearer ${secondJwt}` },
        })
      ).statusCode
    ).toBe(401);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { employeeCode: 'CBE-08', password: 'ClerkSecret#2026' },
        })
      ).statusCode
    ).toBe(403);

    // Rate limiting check using an isolated tight-window app + dedicated pool instance
    const strictRateEnv = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      CORS_ORIGIN: TEST_ORIGIN,
      JWT_ACCESS_SECRET: TEST_JWT_SECRET,
      LOGIN_RATE_LIMIT_MAX: '3',
      LOGIN_RATE_LIMIT_WINDOW_MS: '60000',
    });
    const rateDb = createDatabaseClient(strictRateEnv, undefined, {
      searchPath: `${TEST_SCHEMA}, extensions`,
    });
    const rateApp = await buildApp({ env: strictRateEnv, db: rateDb, logger: false });
    try {
      for (let i = 0; i < 3; i++) {
        const res = await rateApp.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { employeeCode: 'RATE-USER', password: 'WrongPassword' },
        });
        expect(res.statusCode).toBe(401);
      }
      const throttled = await rateApp.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { employeeCode: 'RATE-USER', password: 'WrongPassword' },
      });
      expect(throttled.statusCode).toBe(429);
      expect(throttled.json().error).toBe('RATE_LIMIT_EXCEEDED');
    } finally {
      await rateApp.close();
    }

    // Verify audit_logs captured all lifecycle actions without any password/token/hash leaks
    const auditRes = await app.inject({
      method: 'GET',
      url: '/api/v1/audit-logs?limit=100',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(auditRes.statusCode).toBe(200);
    const actions = new Set(
      (auditRes.json().auditLogs as Array<{ action: string }>).map((l) => l.action)
    );
    expect(actions.has('owner_bootstrapped')).toBe(true);
    expect(actions.has('auth_login_success')).toBe(true);
    expect(actions.has('auth_login_failed')).toBe(true);
    expect(actions.has('auth_account_locked')).toBe(true);
    expect(actions.has('auth_token_refreshed')).toBe(true);
    expect(actions.has('auth_refresh_reuse_detected')).toBe(true);
    expect(actions.has('auth_logout')).toBe(true);
    expect(actions.has('user_created')).toBe(true);
    expect(actions.has('user_unlocked')).toBe(true);
    expect(actions.has('user_depot_scopes_updated')).toBe(true);
    expect(actions.has('user_disabled')).toBe(true);

    const serializedAudit = JSON.stringify(auditRes.json().auditLogs);
    expect(serializedAudit).not.toContain('FounderSecret#2026');
    expect(serializedAudit).not.toContain('ClerkSecret#2026');
    expect(serializedAudit).not.toContain('scrypt$');
    expect(serializedAudit).not.toContain('eyJhbGci');
  });

  it('serializes concurrent refresh-token rotation and revokes session family on replay race', async () => {
    const delLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { employeeCode: 'DEL-03', password: 'DeliverSecret#2026', deviceLabel: 'Race Device' },
    });
    expect(delLogin.statusCode).toBe(200);
    const raceCookie = extractCookieValue(delLogin, REFRESH_COOKIE_NAME)!;

    const [respA, respB] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        headers: { origin: TEST_ORIGIN },
        cookies: { [REFRESH_COOKIE_NAME]: raceCookie.value },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        headers: { origin: TEST_ORIGIN },
        cookies: { [REFRESH_COOKIE_NAME]: raceCookie.value },
      }),
    ]);

    const sorted = [respA, respB].sort((x, y) => x.statusCode - y.statusCode);
    expect(sorted[0].statusCode).toBe(200);
    expect(sorted[1].statusCode).toBe(401);
    expect(sorted[1].json().error).toBe('SESSION_COMPROMISED');

    // Winner's rotated token must ALSO be immediately invalidated because replay revoked all user sessions.
    const winnerJwt = sorted[0].json().accessToken;
    const afterRaceMe = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${winnerJwt}` },
    });
    expect(afterRaceMe.statusCode).toBe(401);
    expect(afterRaceMe.json().error).toBe('SESSION_REVOKED_OR_EXPIRED');
  });
});
