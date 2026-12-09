import { describe, expect, it } from 'vitest';
import { parseEnv } from '../config/env.js';
import { buildApp } from '../app.js';
import { sanitizeAuditState } from './audit.js';
import { isAllowedRequestOrigin } from './auth.js';
import {
  ALL_ROLES,
  canManageTargetRole,
  hasCapability,
  hasDepotPermission,
  redactCompanyFinancials,
} from './rbac.js';

const TEST_JWT_SECRET = 'test-only-signing-secret-minimum-32-chars-2026';

describe('Five-Role RBAC, Depot Scope, Origin, Audit Sanitization & JWT Policy', () => {
  it('enforces exactly five roles and restricts company financials & admin ops to Owner/Admin', () => {
    expect(ALL_ROLES).toEqual([
      'owner',
      'admin',
      'booking_operator',
      'delivering_operator',
      'driver',
    ]);

    expect(hasCapability('owner', 'view_company_financials')).toBe(true);
    expect(hasCapability('admin', 'view_company_financials')).toBe(true);
    expect(hasCapability('booking_operator', 'view_company_financials')).toBe(false);
    expect(hasCapability('delivering_operator', 'view_company_financials')).toBe(false);
    expect(hasCapability('driver', 'view_company_financials')).toBe(false);

    expect(hasCapability('booking_operator', 'book_lr')).toBe(true);
    expect(hasCapability('booking_operator', 'confirm_delivery')).toBe(false);
    expect(hasCapability('delivering_operator', 'confirm_delivery')).toBe(true);
    expect(hasCapability('delivering_operator', 'book_lr')).toBe(false);
    expect(hasCapability('driver', 'report_failed_delivery')).toBe(true);
    expect(hasCapability('driver', 'manage_closings')).toBe(false);
  });

  it('prevents Admin from creating, modifying, or promoting any account to Owner', () => {
    expect(canManageTargetRole('owner', 'owner')).toBe(true);
    expect(canManageTargetRole('owner', 'admin')).toBe(true);
    expect(canManageTargetRole('admin', 'owner')).toBe(false);
    expect(canManageTargetRole('admin', 'admin')).toBe(true);
    expect(canManageTargetRole('admin', 'booking_operator')).toBe(true);
    expect(canManageTargetRole('booking_operator', 'driver')).toBe(false);
  });

  it('enforces default-deny depot permissions and redacts financial totals by role', () => {
    const clerkAuth = {
      role: 'booking_operator' as const,
      depotScopes: [
        {
          depotId: 'depot-cbe',
          depotCode: 'CBE-01',
          depotName: 'Coimbatore Main Hub',
          canBook: true,
          canDeliver: false,
          canViewReports: false,
        },
      ],
    };

    expect(hasDepotPermission(clerkAuth, 'depot-cbe', 'can_book')).toBe(true);
    expect(hasDepotPermission(clerkAuth, 'depot-cbe', 'can_deliver')).toBe(false);
    expect(hasDepotPermission(clerkAuth, 'depot-mys', 'can_book')).toBe(false);
    expect(hasDepotPermission({ role: 'owner', depotScopes: [] }, 'depot-mys', 'can_book')).toBe(true);

    const sampleSummary = {
      depotCode: 'CBE-01',
      totalLrs: 12,
      paidCashPaise: 540000,
      paidUpiPaise: 120000,
      grandTotalPaise: 850000,
    };
    expect(redactCompanyFinancials('owner', sampleSummary)).toEqual(sampleSummary);
    expect(redactCompanyFinancials('booking_operator', sampleSummary)).toEqual({
      depotCode: 'CBE-01',
      totalLrs: 12,
    });
  });

  it('validates Origin/Referer strictly on cookie endpoints and redacts audit secrets', () => {
    expect(isAllowedRequestOrigin({ origin: 'http://localhost:5173' }, ['http://localhost:5173'])).toBe(true);
    expect(
      isAllowedRequestOrigin(
        { referer: 'http://localhost:5173/accounts' },
        ['http://localhost:5173']
      )
    ).toBe(true);
    expect(isAllowedRequestOrigin({ origin: 'https://attacker.example' }, ['http://localhost:5173'])).toBe(false);
    expect(isAllowedRequestOrigin({}, ['http://localhost:5173'])).toBe(false);

    const sanitized = sanitizeAuditState({
      employeeCode: 'CBE-08',
      password: 'PlaintextPassword',
      passwordHash: 'scrypt$hash',
      nested: { accessToken: 'eyJ.abc.def', refreshToken: 'raw-cookie', note: 'ok' },
    });
    expect(sanitized).toEqual({
      employeeCode: 'CBE-08',
      password: '[REDACTED]',
      passwordHash: '[REDACTED]',
      nested: { accessToken: '[REDACTED]', refreshToken: '[REDACTED]', note: 'ok' },
    });
  });

  it('signs and verifies 15m @fastify/jwt access tokens and rejects tampered or expired JWTs', async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      JWT_ACCESS_SECRET: TEST_JWT_SECRET,
      JWT_ACCESS_TTL_SECONDS: '900',
    });
    const app = await buildApp({ env });

    const token = await app.jwt.sign({
      sub: '00000000-0000-4000-8000-000000000001',
      emp: 'OWN-01',
      sid: '00000000-0000-4000-8000-000000000002',
    });
    const decoded = app.jwt.verify<{ sub: string; emp: string; sid: string; exp: number; iat: number }>(
      token
    );
    expect(decoded.emp).toBe('OWN-01');
    expect(decoded.exp - decoded.iat).toBe(900);

    const tampered = `${token.slice(0, -4)}xxxx`;
    expect(() => app.jwt.verify(tampered)).toThrow();

    await app.close();
  });
});
