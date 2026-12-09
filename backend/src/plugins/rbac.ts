import type { FastifyReply, FastifyRequest } from 'fastify';
import type { QueryableClient } from '../db/pool.js';

export const ALL_ROLES = [
  'owner',
  'admin',
  'booking_operator',
  'delivering_operator',
  'driver',
] as const;

export type UserRole = (typeof ALL_ROLES)[number];

export type DepotScopeAction = 'can_book' | 'can_deliver' | 'can_view_reports';

export type Capability =
  | 'view_company_financials'
  | 'manage_users'
  | 'view_audit_logs'
  | 'manage_lr_books'
  | 'book_lr'
  | 'open_daily_lr'
  | 'cancel_unused_leaf'
  | 'void_issued_lr'
  | 'submit_lr_reconciliation'
  | 'verify_lr_reconciliation'
  | 'assign_delivery'
  | 'transfer_custody'
  | 'confirm_delivery'
  | 'collect_payment'
  | 'report_failed_delivery'
  | 'manage_closings';

const ROLE_CAPABILITIES: Record<UserRole, ReadonlySet<Capability>> = {
  owner: new Set<Capability>([
    'view_company_financials',
    'manage_users',
    'view_audit_logs',
    'manage_lr_books',
    'book_lr',
    'open_daily_lr',
    'cancel_unused_leaf',
    'void_issued_lr',
    'submit_lr_reconciliation',
    'verify_lr_reconciliation',
    'assign_delivery',
    'transfer_custody',
    'confirm_delivery',
    'collect_payment',
    'report_failed_delivery',
    'manage_closings',
  ]),
  admin: new Set<Capability>([
    'view_company_financials',
    'manage_users',
    'view_audit_logs',
    'manage_lr_books',
    'book_lr',
    'open_daily_lr',
    'cancel_unused_leaf',
    'void_issued_lr',
    'submit_lr_reconciliation',
    'verify_lr_reconciliation',
    'assign_delivery',
    'transfer_custody',
    'confirm_delivery',
    'collect_payment',
    'report_failed_delivery',
    'manage_closings',
  ]),
  booking_operator: new Set<Capability>([
    'book_lr',
    'open_daily_lr',
    'cancel_unused_leaf',
    'submit_lr_reconciliation',
    'assign_delivery',
    'transfer_custody',
    'collect_payment',
  ]),
  delivering_operator: new Set<Capability>([
    'assign_delivery',
    'transfer_custody',
    'confirm_delivery',
    'collect_payment',
    'report_failed_delivery',
  ]),
  driver: new Set<Capability>([
    'transfer_custody',
    'confirm_delivery',
    'collect_payment',
    'report_failed_delivery',
  ]),
};

export interface DepotScopeGrant {
  depotId: string;
  depotCode: string;
  depotName: string;
  canBook: boolean;
  canDeliver: boolean;
  canViewReports: boolean;
}

export interface AuthenticatedUser {
  userId: string;
  employeeCode: string;
  fullName: string;
  role: UserRole;
  homeDepotId: string;
  homeDepotCode: string;
  sessionId: string;
  depotScopes: DepotScopeGrant[];
}

export function isValidRole(value: string): value is UserRole {
  return (ALL_ROLES as readonly string[]).includes(value);
}

export function hasCapability(role: UserRole, capability: Capability): boolean {
  return ROLE_CAPABILITIES[role].has(capability);
}

export function getCapabilitiesForRole(role: UserRole): Capability[] {
  return Array.from(ROLE_CAPABILITIES[role]);
}

/**
 * Prevents privilege escalation: Admins cannot create, modify, or promote any account to Owner,
 * nor modify existing Owner accounts.
 */
export function canManageTargetRole(actorRole: UserRole, targetRole: UserRole): boolean {
  if (actorRole === 'owner') {
    return true;
  }
  if (actorRole === 'admin') {
    return targetRole !== 'owner';
  }
  return false;
}

/**
 * Default-deny depot-level authorization.
 * Owner & Admin have global corridor access; operational roles require an explicit TRUE grant in user_depot_scopes.
 */
export function hasDepotPermission(
  auth: Pick<AuthenticatedUser, 'role' | 'depotScopes'>,
  depotId: string,
  action: DepotScopeAction
): boolean {
  if (auth.role === 'owner' || auth.role === 'admin') {
    return true;
  }
  const grant = auth.depotScopes.find((scope) => scope.depotId === depotId);
  if (!grant) {
    return false;
  }
  if (action === 'can_book') return grant.canBook;
  if (action === 'can_deliver') return grant.canDeliver;
  return grant.canViewReports;
}

export function requireRoles(...allowedRoles: UserRole[]) {
  const allowed = new Set<UserRole>(allowedRoles);
  return async function roleGuard(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (!request.auth) {
      return reply.code(401).send({ error: 'AUTH_UNAUTHORIZED', message: 'Authentication required.' });
    }
    if (!allowed.has(request.auth.role)) {
      return reply.code(403).send({
        error: 'FORBIDDEN_ROLE',
        message: 'Your role does not permit this operation.',
      });
    }
  };
}

export function requireCapability(capability: Capability) {
  return async function capabilityGuard(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (!request.auth) {
      return reply.code(401).send({ error: 'AUTH_UNAUTHORIZED', message: 'Authentication required.' });
    }
    if (!hasCapability(request.auth.role, capability)) {
      return reply.code(403).send({
        error: 'FORBIDDEN_CAPABILITY',
        message: `Role "${request.auth.role}" does not have permission "${capability}".`,
      });
    }
  };
}

export function requireDepotPermission(
  resolveDepotId: (request: FastifyRequest) => string | undefined,
  action: DepotScopeAction
) {
  return async function depotScopeGuard(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (!request.auth) {
      return reply.code(401).send({ error: 'AUTH_UNAUTHORIZED', message: 'Authentication required.' });
    }
    const depotId = resolveDepotId(request);
    if (!depotId) {
      return reply.code(400).send({
        error: 'DEPOT_REQUIRED',
        message: 'Target depot identifier is required.',
      });
    }
    if (!hasDepotPermission(request.auth, depotId, action)) {
      return reply.code(403).send({
        error: 'DEPOT_SCOPE_DENIED',
        message: `Access denied for depot ${depotId} (${action}).`,
      });
    }
  };
}

/**
 * Strips company-wide financial aggregate keys for any role other than Owner or Admin.
 */
const COMPANY_FINANCIAL_KEYS = new Set([
  'paidCash',
  'paidUpi',
  'accountCredit',
  'grandTotal',
  'paidCashPaise',
  'paidUpiPaise',
  'toPayDuePaise',
  'accountCreditPaise',
  'grandTotalPaise',
  'physicalCounterCashPaise',
  'counterCashVariancePaise',
  'driverCashExpectedPaise',
  'driverCashSettledPaise',
  'driverCashPendingPaise',
]);

export function redactCompanyFinancials<T extends Record<string, unknown>>(
  role: UserRole,
  payload: T
): Partial<T> {
  if (role === 'owner' || role === 'admin') {
    return payload;
  }
  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (!COMPANY_FINANCIAL_KEYS.has(key)) {
      filtered[key] = value;
    }
  }
  return filtered as Partial<T>;
}

/**
 * Enforces instant access revocation when a shipment is reassigned in waybill_current_delivery.
 */
export async function assertWaybillDeliveryAssignee(
  tx: QueryableClient,
  auth: Pick<AuthenticatedUser, 'userId' | 'role'>,
  waybillId: string
): Promise<boolean> {
  if (auth.role === 'owner' || auth.role === 'admin') {
    return true;
  }
  const res = await tx.query<{ assignee_user_id: string }>(
    'SELECT assignee_user_id FROM waybill_current_delivery WHERE waybill_id = $1',
    [waybillId]
  );
  if (res.rows.length === 0) {
    return false;
  }
  return res.rows[0].assignee_user_id === auth.userId;
}

/**
 * Restricts trip driver actions/views to the assigned driver (unless Owner/Admin).
 */
export async function assertTripDriverAccess(
  tx: QueryableClient,
  auth: Pick<AuthenticatedUser, 'userId' | 'role'>,
  tripId: string
): Promise<boolean> {
  if (auth.role === 'owner' || auth.role === 'admin') {
    return true;
  }
  const res = await tx.query<{ driver_user_id: string | null }>(
    'SELECT driver_user_id FROM trips WHERE id = $1',
    [tripId]
  );
  if (res.rows.length === 0) {
    return false;
  }
  return res.rows[0].driver_user_id === auth.userId;
}
