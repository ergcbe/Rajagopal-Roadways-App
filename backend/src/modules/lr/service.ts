import type { DatabaseClient, QueryableClient } from '../../db/pool.js';
import { writeAuditLog } from '../../plugins/audit.js';
import { withIdempotency } from '../../plugins/idempotency.js';
import { hasDepotPermission, type AuthenticatedUser } from '../../plugins/rbac.js';
import { buildAuditIdentityRef } from '../auth/service.js';
import { getIstDateString } from '../../utils/istDate.js';

export const PROTECTED_UNCERTAIN_LRS = [
  { lrPrefix: 'CBE', lrNumber: 40895 },
] as const;

export const MAX_VERIFY_CUTOVER_SPAN = 5000;

export type BookStatus = 'active' | 'exhausted' | 'retired';
export type LeafEventType =
  | 'issued'
  | 'unused_leaf_cancelled'
  | 'spoiled_leaf'
  | 'skipped_leaf'
  | 'unused_quarantined';
export type UnusedLeafEventType = Exclude<LeafEventType, 'issued'>;
export type CutoverDispositionType = 'physically_issued_pre_cutover' | UnusedLeafEventType;
export type ContinuationMode = 'initial_opening' | 'auto_continued' | 'manual_book_switch';

export class LrDomainError extends Error {
  public readonly statusCode: number;
  public readonly error: string;

  constructor(statusCode: number, error: string, message: string) {
    super(message);
    this.name = 'LrDomainError';
    this.statusCode = statusCode;
    this.error = error;
  }
}

export interface LrBookView {
  id: string;
  depotId: string;
  depotCode?: string;
  counterId: string;
  counterCode?: string;
  lrPrefix: string;
  rangeStart: number;
  rangeEnd: number;
  nextNumber: number;
  remainingLeaves: number;
  status: BookStatus;
  physicalVerified: boolean;
  verifiedBy: string | null;
  verifiedAt: Date | null;
  createdBy: string;
  createdAt: Date;
  version: number;
}

export interface DailyOpeningView {
  id: string;
  depotId: string;
  counterId: string;
  lrBookId: string;
  shiftDate: string;
  previousClosingLr: number | null;
  openingLrNumber: number;
  continuationMode: ContinuationMode;
  physicalLeafConfirmed: boolean;
  openedBy: string;
  openedAt: Date;
  notes: string | null;
}

export interface CutoverRangeInput {
  fromNumber: number;
  toNumber: number;
  disposition: CutoverDispositionType;
  reason: string;
}

export interface InterveningDispositionInput {
  lrNumber: number;
  disposition: UnusedLeafEventType;
  reason: string;
}

interface CounterRow {
  id: string;
  depot_id: string;
  depot_code: string;
  counter_code: string;
  name: string;
  is_enabled: boolean;
}

interface LrBookRow {
  id: string;
  depot_id: string;
  depot_code?: string;
  counter_id: string;
  counter_code?: string;
  lr_prefix: string;
  range_start: number;
  range_end: number;
  next_number: number;
  status: BookStatus;
  physical_verified: boolean;
  verified_by: string | null;
  verified_at: Date | null;
  created_by: string;
  created_at: Date;
  version: number;
}

interface OpeningRow {
  id: string;
  depot_id: string;
  counter_id: string;
  lr_book_id: string;
  shift_date: string | Date;
  previous_closing_lr: number | null;
  opening_lr_number: number;
  continuation_mode: ContinuationMode;
  physical_leaf_confirmed: boolean;
  opened_by: string;
  opened_at: Date;
  notes: string | null;
}

export function normalizeLrPrefix(prefix: string): string {
  return prefix.trim().toUpperCase();
}

export function isProtectedUncertainLr(lrPrefix: string, lrNumber: number): boolean {
  const normalized = normalizeLrPrefix(lrPrefix);
  return PROTECTED_UNCERTAIN_LRS.some(
    (entry) => entry.lrPrefix === normalized && entry.lrNumber === lrNumber
  );
}

export function assertValidBookRange(
  rangeStart: number,
  rangeEnd: number,
  startingNumber?: number
): number {
  if (!Number.isInteger(rangeStart) || !Number.isInteger(rangeEnd)) {
    throw new LrDomainError(400, 'VALIDATION_ERROR', 'Book range boundaries must be integers.');
  }
  if (rangeStart < 1 || rangeEnd > 999999 || rangeStart > rangeEnd) {
    throw new LrDomainError(
      400,
      'INVALID_LR_RANGE',
      'Book range must satisfy 1 <= rangeStart <= rangeEnd <= 999999.'
    );
  }
  const initialNext = startingNumber ?? rangeStart;
  if (!Number.isInteger(initialNext) || initialNext < rangeStart || initialNext > rangeEnd) {
    throw new LrDomainError(
      400,
      'INVALID_STARTING_NUMBER',
      'startingNumber must lie within [rangeStart, rangeEnd].'
    );
  }
  return initialNext;
}

export interface ExpandedLeafDisposition {
  lrNumber: number;
  eventType: LeafEventType;
  reason: string;
  originalDisposition: string;
}

/**
 * Validates that every leaf before startingNumber ([rangeStart .. startingNumber - 1])
 * has an explicit, gap-free, non-overlapping physical cutover disposition.
 */
export function expandAndValidateCutoverRanges(
  rangeStart: number,
  startingNumber: number,
  ranges: CutoverRangeInput[]
): ExpandedLeafDisposition[] {
  if (startingNumber <= rangeStart) {
    if (ranges.length > 0) {
      throw new LrDomainError(
        400,
        'VALIDATION_ERROR',
        'cutoverDispositions must be empty when nextNumber equals rangeStart.'
      );
    }
    return [];
  }

  const expectedCount = startingNumber - rangeStart;
  if (expectedCount > MAX_VERIFY_CUTOVER_SPAN) {
    throw new LrDomainError(
      400,
      'CUTOVER_SPAN_TOO_LARGE',
      `Cutover pre-start span (${expectedCount}) exceeds maximum (${MAX_VERIFY_CUTOVER_SPAN}).`
    );
  }

  const sorted = [...ranges].sort((a, b) => a.fromNumber - b.fromNumber);
  const expanded: ExpandedLeafDisposition[] = [];
  let cursor = rangeStart;

  for (const segment of sorted) {
    if (segment.fromNumber > segment.toNumber) {
      throw new LrDomainError(
        400,
        'VALIDATION_ERROR',
        `Invalid cutover segment ${segment.fromNumber}..${segment.toNumber}.`
      );
    }
    if (segment.reason.trim().length < 10) {
      throw new LrDomainError(
        400,
        'VALIDATION_ERROR',
        'Every cutover disposition requires a reason of at least 10 characters.'
      );
    }
    if (segment.fromNumber < cursor) {
      throw new LrDomainError(
        409,
        'CUTOVER_RECONCILIATION_INCOMPLETE',
        `Overlapping or out-of-range cutover segment starting at ${segment.fromNumber}.`
      );
    }
    if (segment.fromNumber > cursor) {
      throw new LrDomainError(
        409,
        'CUTOVER_RECONCILIATION_INCOMPLETE',
        `Missing explicit verification disposition for leaf ${cursor} (through ${segment.fromNumber - 1}). Never silently classify pre-cutover leaves as unused.`
      );
    }
    if (segment.toNumber >= startingNumber) {
      throw new LrDomainError(
        400,
        'VALIDATION_ERROR',
        `Cutover disposition cannot extend into active/unused startingNumber ${startingNumber}.`
      );
    }

    const mappedEventType: LeafEventType =
      segment.disposition === 'physically_issued_pre_cutover' ? 'issued' : segment.disposition;
    const formattedReason =
      segment.disposition === 'physically_issued_pre_cutover'
        ? `[PRE-CUTOVER PHYSICAL ISSUE] ${segment.reason.trim()}`
        : segment.reason.trim();

    for (let n = segment.fromNumber; n <= segment.toNumber; n++) {
      expanded.push({
        lrNumber: n,
        eventType: mappedEventType,
        reason: formattedReason,
        originalDisposition: segment.disposition,
      });
    }
    cursor = segment.toNumber + 1;
  }

  if (cursor !== startingNumber) {
    throw new LrDomainError(
      409,
      'CUTOVER_RECONCILIATION_INCOMPLETE',
      `Missing explicit cutover reconciliation for leaves ${cursor}..${startingNumber - 1}.`
    );
  }

  return expanded;
}

/**
 * Validates exact 1-to-1 explicit dispositions for every intervening number in [currentNext .. targetNext - 1].
 */
export function validateInterveningDispositions(
  currentNext: number,
  targetNext: number,
  items: InterveningDispositionInput[]
): InterveningDispositionInput[] {
  if (targetNext <= currentNext) {
    throw new LrDomainError(
      409,
      'MONOTONIC_LR_VIOLATION',
      `Sequence correction must move forward only (${currentNext} -> ${targetNext} rejected).`
    );
  }

  const expectedCount = targetNext - currentNext;
  if (items.length !== expectedCount) {
    throw new LrDomainError(
      400,
      'INCOMPLETE_INTERVENING_DISPOSITIONS',
      `Expected ${expectedCount} explicit dispositions covering ${currentNext}..${targetNext - 1}, got ${items.length}.`
    );
  }

  const sorted = [...items].sort((a, b) => a.lrNumber - b.lrNumber);
  for (let i = 0; i < sorted.length; i++) {
    const expectedNumber = currentNext + i;
    const item = sorted[i];
    if (item.lrNumber !== expectedNumber) {
      throw new LrDomainError(
        400,
        'INCOMPLETE_INTERVENING_DISPOSITIONS',
        `Missing or duplicate intervening disposition around LR ${expectedNumber}.`
      );
    }
    if (item.reason.trim().length < 10) {
      throw new LrDomainError(
        400,
        'VALIDATION_ERROR',
        `Disposition for LR ${expectedNumber} requires a reason of at least 10 characters.`
      );
    }
  }
  return sorted;
}

export function determineOpeningContinuation(params: {
  priorOpening: { lrBookId: string; lastNumberOnShift: number } | null;
  activeBookId: string;
  currentNextNumber: number;
}): {
  continuationMode: ContinuationMode;
  previousClosingLr: number | null;
  openingLrNumber: number;
} {
  const { priorOpening, activeBookId, currentNextNumber } = params;
  if (!priorOpening) {
    return {
      continuationMode: 'initial_opening',
      previousClosingLr: null,
      openingLrNumber: currentNextNumber,
    };
  }
  if (priorOpening.lrBookId === activeBookId) {
    return {
      continuationMode: 'auto_continued',
      previousClosingLr: currentNextNumber - 1,
      openingLrNumber: currentNextNumber,
    };
  }
  return {
    continuationMode: 'manual_book_switch',
    previousClosingLr: priorOpening.lastNumberOnShift,
    openingLrNumber: currentNextNumber,
  };
}

function toLrBookView(row: LrBookRow): LrBookView {
  return {
    id: row.id,
    depotId: row.depot_id,
    depotCode: row.depot_code,
    counterId: row.counter_id,
    counterCode: row.counter_code,
    lrPrefix: row.lr_prefix,
    rangeStart: row.range_start,
    rangeEnd: row.range_end,
    nextNumber: row.next_number,
    remainingLeaves: Math.max(0, row.range_end - row.next_number + 1),
    status: row.status,
    physicalVerified: row.physical_verified,
    verifiedBy: row.verified_by,
    verifiedAt: row.verified_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    version: row.version,
  };
}

function formatPgDate(val: string | Date): string {
  if (typeof val === 'string') return val.slice(0, 10);
  return getIstDateString(val);
}

function toOpeningView(row: OpeningRow): DailyOpeningView {
  return {
    id: row.id,
    depotId: row.depot_id,
    counterId: row.counter_id,
    lrBookId: row.lr_book_id,
    shiftDate: formatPgDate(row.shift_date),
    previousClosingLr: row.previous_closing_lr,
    openingLrNumber: row.opening_lr_number,
    continuationMode: row.continuation_mode,
    physicalLeafConfirmed: row.physical_leaf_confirmed,
    openedBy: row.opened_by,
    openedAt: row.opened_at,
    notes: row.notes,
  };
}

function mapPgErrorToDomain(err: unknown): never {
  const pgErr = err as { code?: string; constraint?: string; message?: string };
  if (pgErr?.code === '23P01') {
    throw new LrDomainError(
      409,
      'LR_BOOK_RANGE_OVERLAP',
      'LR number range overlaps an existing registered book for this prefix.'
    );
  }
  if (pgErr?.code === '23505') {
    if (pgErr.constraint === 'uq_one_active_lr_book_per_counter') {
      throw new LrDomainError(
        409,
        'ACTIVE_LR_BOOK_EXISTS',
        'Counter already has an active LR book. Retire or exhaust it before activating another.'
      );
    }
    if (pgErr.constraint?.includes('lr_leaf_events')) {
      throw new LrDomainError(
        409,
        'LR_LEAF_ALREADY_CONSUMED',
        'One or more LR numbers already have an immutable leaf event.'
      );
    }
    if (pgErr.constraint?.includes('daily_lr_openings')) {
      throw new LrDomainError(
        409,
        'DAILY_OPENING_EXISTS',
        'Daily LR opening already recorded for this counter and IST shift date.'
      );
    }
  }
  if (pgErr?.code === 'P0001') {
    throw new LrDomainError(
      409,
      'MONOTONIC_LR_VIOLATION',
      pgErr.message ?? 'LR number sequence cannot move backwards or reuse numbers.'
    );
  }
  throw err;
}

async function lockEnabledCounter(
  tx: QueryableClient,
  counterId: string,
  auth: AuthenticatedUser
): Promise<CounterRow> {
  const res = await tx.query<CounterRow>(
    `SELECT c.id, c.depot_id, d.code AS depot_code, c.counter_code, c.name, c.is_enabled
     FROM booking_counters c
     JOIN depots d ON d.id = c.depot_id
     WHERE c.id = $1
     FOR UPDATE OF c`,
    [counterId]
  );
  if (res.rows.length === 0) {
    throw new LrDomainError(404, 'COUNTER_NOT_FOUND', 'Booking counter not found.');
  }
  const counter = res.rows[0];
  if (!counter.is_enabled) {
    throw new LrDomainError(
      403,
      'COUNTER_DISABLED',
      `Booking counter ${counter.counter_code} is disabled.`
    );
  }
  if (!hasDepotPermission(auth, counter.depot_id, 'can_book')) {
    throw new LrDomainError(
      403,
      'DEPOT_SCOPE_DENIED',
      `Operator lacks can_book permission for depot ${counter.depot_code}.`
    );
  }
  return counter;
}

async function resolveTargetCounter(
  tx: QueryableClient,
  counterId: string | undefined,
  auth: AuthenticatedUser
): Promise<CounterRow> {
  if (counterId) {
    return lockEnabledCounter(tx, counterId, auth);
  }
  const enabledRes = await tx.query<CounterRow>(
    `SELECT c.id, c.depot_id, d.code AS depot_code, c.counter_code, c.name, c.is_enabled
     FROM booking_counters c
     JOIN depots d ON d.id = c.depot_id
     WHERE c.is_enabled = TRUE
     ORDER BY c.created_at ASC
     LIMIT 1
     FOR UPDATE OF c`
  );
  if (enabledRes.rows.length === 0) {
    throw new LrDomainError(403, 'COUNTER_DISABLED', 'No enabled booking counter is configured.');
  }
  const counter = enabledRes.rows[0];
  if (!hasDepotPermission(auth, counter.depot_id, 'can_book')) {
    throw new LrDomainError(
      403,
      'DEPOT_SCOPE_DENIED',
      `Operator lacks can_book permission for depot ${counter.depot_code}.`
    );
  }
  return counter;
}

/**
 * Ensures none of the target LR numbers are issued, disposed, disputed, or protected uncertain (CBE-40895).
 */
export async function assertLeavesUnoccupiedAndUnprotected(
  tx: QueryableClient,
  lrPrefix: string,
  lrNumbers: number[]
): Promise<void> {
  if (lrNumbers.length === 0) return;

  for (const num of lrNumbers) {
    if (isProtectedUncertainLr(lrPrefix, num)) {
      throw new LrDomainError(
        409,
        'LR_UNCERTAIN_PROTECTED',
        `LR ${lrPrefix}-${num} is protected as uncertain until Stage 5B.4 physical reconciliation.`
      );
    }
  }

  const waybillRes = await tx.query<{ lr_number: number; record_classification: string }>(
    `SELECT lr_number, record_classification
     FROM waybills
     WHERE lr_prefix = $1 AND lr_number = ANY($2::int[])
     LIMIT 1`,
    [lrPrefix, lrNumbers]
  );
  if (waybillRes.rows.length > 0) {
    const row = waybillRes.rows[0];
    if (row.record_classification === 'uncertain') {
      throw new LrDomainError(
        409,
        'LR_UNCERTAIN_PROTECTED',
        `LR ${lrPrefix}-${row.lr_number} is classified uncertain and cannot be consumed or marked unused.`
      );
    }
    throw new LrDomainError(
      409,
      'LR_ALREADY_ISSUED_USE_VOID',
      `LR ${lrPrefix}-${row.lr_number} belongs to an existing waybill; unused physical cancellation is prohibited (use Owner/Admin void).`
    );
  }

  const leafRes = await tx.query<{ lr_number: number; event_type: string }>(
    `SELECT lr_number, event_type
     FROM lr_leaf_events
     WHERE lr_prefix = $1 AND lr_number = ANY($2::int[])
     LIMIT 1`,
    [lrPrefix, lrNumbers]
  );
  if (leafRes.rows.length > 0) {
    throw new LrDomainError(
      409,
      'LR_LEAF_ALREADY_CONSUMED',
      `LR ${lrPrefix}-${leafRes.rows[0].lr_number} already has leaf event "${leafRes.rows[0].event_type}" and cannot be reused.`
    );
  }

  const discRes = await tx.query<{ lr_number: number }>(
    `SELECT lr_number
     FROM lr_discrepancy_items
     WHERE lr_prefix = $1 AND lr_number = ANY($2::int[]) AND resolution_status = 'unresolved_admin_review'
     LIMIT 1`,
    [lrPrefix, lrNumbers]
  );
  if (discRes.rows.length > 0) {
    throw new LrDomainError(
      409,
      'LR_DISPUTED_REQUIRES_RESOLUTION',
      `LR ${lrPrefix}-${discRes.rows[0].lr_number} has an unresolved Admin discrepancy.`
    );
  }
}

/**
 * Shared D5 booking gate guard: rejects bookings when daily opening is uninitialized or unconfirmed physically.
 */
export async function assertDailyOpeningReadyForBooking(
  tx: QueryableClient,
  counterId: string,
  shiftDate = getIstDateString()
): Promise<{ book: LrBookView; opening: DailyOpeningView }> {
  const counterRes = await tx.query<{ id: string; is_enabled: boolean }>(
    'SELECT id, is_enabled FROM booking_counters WHERE id = $1',
    [counterId]
  );
  if (counterRes.rows.length === 0 || !counterRes.rows[0].is_enabled) {
    throw new LrDomainError(403, 'COUNTER_DISABLED', 'Booking counter is disabled or missing.');
  }

  const bookRes = await tx.query<LrBookRow>(
    `SELECT * FROM lr_books WHERE counter_id = $1 AND status = 'active' LIMIT 1`,
    [counterId]
  );
  if (bookRes.rows.length === 0) {
    throw new LrDomainError(
      409,
      'NO_ACTIVE_VERIFIED_LR_BOOK',
      'No active LR book is assigned to this counter.'
    );
  }
  const book = toLrBookView(bookRes.rows[0]);
  if (!book.physicalVerified || book.nextNumber > book.rangeEnd) {
    throw new LrDomainError(
      409,
      'NO_ACTIVE_VERIFIED_LR_BOOK',
      'Active LR book is unverified or exhausted.'
    );
  }

  const openingRes = await tx.query<OpeningRow>(
    `SELECT * FROM daily_lr_openings WHERE counter_id = $1 AND shift_date = $2`,
    [counterId, shiftDate]
  );
  if (openingRes.rows.length === 0) {
    throw new LrDomainError(
      409,
      'DAILY_OPENING_REQUIRED',
      `Daily LR opening must be initialized for IST date ${shiftDate} before booking.`
    );
  }
  const opening = toOpeningView(openingRes.rows[0]);
  if (!opening.physicalLeafConfirmed) {
    throw new LrDomainError(
      409,
      'PHYSICAL_OPENING_CONFIRMATION_PENDING',
      `Physical opening confirmation is pending for LR ${book.lrPrefix}-${opening.openingLrNumber}. Confirm physical leaf before booking.`
    );
  }

  return { book, opening };
}

export async function listLrBooks(
  db: DatabaseClient,
  filters: { depotId?: string; counterId?: string; status?: BookStatus }
): Promise<LrBookView[]> {
  return db.withTransaction(async (tx) => {
    const res = await tx.query<LrBookRow>(
      `SELECT b.*, d.code AS depot_code, c.counter_code
       FROM lr_books b
       JOIN depots d ON d.id = b.depot_id
       JOIN booking_counters c ON c.id = b.counter_id
       WHERE ($1::uuid IS NULL OR b.depot_id = $1)
         AND ($2::uuid IS NULL OR b.counter_id = $2)
         AND ($3::text IS NULL OR b.status = $3)
       ORDER BY b.created_at DESC`,
      [filters.depotId ?? null, filters.counterId ?? null, filters.status ?? null]
    );
    return res.rows.map(toLrBookView);
  });
}

export async function registerLrBook(
  db: DatabaseClient,
  auth: AuthenticatedUser,
  input: {
    counterId: string;
    lrPrefix: string;
    rangeStart: number;
    rangeEnd: number;
    startingNumber?: number;
    clientMutationId?: string;
  }
) {
  const lrPrefix = normalizeLrPrefix(input.lrPrefix);
  const initialNext = assertValidBookRange(input.rangeStart, input.rangeEnd, input.startingNumber);

  try {
    return await db.withTransaction(async (tx) =>
      withIdempotency(
        tx,
        {
          clientMutationId: input.clientMutationId,
          userId: auth.userId,
          mutationType: 'lr_book_register',
        },
        async () => {
          const counter = await lockEnabledCounter(tx, input.counterId, auth);

          if (isProtectedUncertainLr(lrPrefix, initialNext)) {
            throw new LrDomainError(
              409,
              'LR_UNCERTAIN_PROTECTED',
              `Starting number ${lrPrefix}-${initialNext} is protected as uncertain until Stage 5B.4 physical reconciliation.`
            );
          }

          await assertLeavesUnoccupiedAndUnprotected(tx, lrPrefix, [initialNext]);

          const ins = await tx.query<LrBookRow>(
            `INSERT INTO lr_books (
               depot_id, counter_id, lr_prefix, range_start, range_end, next_number,
               status, physical_verified, verified_by, verified_at, created_by
             ) VALUES ($1, $2, $3, $4, $5, $6, 'retired', FALSE, NULL, NULL, $7)
             RETURNING *`,
            [
              counter.depot_id,
              counter.id,
              lrPrefix,
              input.rangeStart,
              input.rangeEnd,
              initialNext,
              auth.userId,
            ]
          );
          const book = toLrBookView(ins.rows[0]);

          await writeAuditLog(tx, {
            actorUserId: auth.userId,
            actorRole: auth.role,
            depotId: counter.depot_id,
            action: 'lr_book_registered',
            entityType: 'lr_book',
            entityId: book.id,
            afterState: {
              counterCode: counter.counter_code,
              lrPrefix: book.lrPrefix,
              rangeStart: book.rangeStart,
              rangeEnd: book.rangeEnd,
              nextNumber: book.nextNumber,
              status: book.status,
              physicalVerified: book.physicalVerified,
            },
            clientMutationId: input.clientMutationId ?? null,
            auditIdentityRef: buildAuditIdentityRef(auth.employeeCode, auth.userId),
          });

          return { statusCode: 201, body: { book } };
        }
      )
    );
  } catch (err) {
    if (err instanceof LrDomainError) throw err;
    mapPgErrorToDomain(err);
  }
}

export async function verifyLrBook(
  db: DatabaseClient,
  auth: AuthenticatedUser,
  input: {
    bookId: string;
    expectedVersion: number;
    verificationNotes: string;
    cutoverDispositions: CutoverRangeInput[];
    clientMutationId?: string;
  }
) {
  try {
    return await db.withTransaction(async (tx) =>
      withIdempotency(
        tx,
        {
          clientMutationId: input.clientMutationId,
          userId: auth.userId,
          mutationType: 'lr_book_verify',
        },
        async () => {
          const bookRes = await tx.query<LrBookRow>(
            'SELECT * FROM lr_books WHERE id = $1 FOR UPDATE',
            [input.bookId]
          );
          if (bookRes.rows.length === 0) {
            throw new LrDomainError(404, 'LR_BOOK_NOT_FOUND', 'LR book not found.');
          }
          const current = bookRes.rows[0];
          if (current.version !== input.expectedVersion) {
            throw new LrDomainError(
              409,
              'VERSION_CONFLICT',
              `LR book version conflict (expected ${input.expectedVersion}, found ${current.version}).`
            );
          }
          if (current.physical_verified) {
            throw new LrDomainError(
              409,
              'LR_BOOK_ALREADY_VERIFIED',
              'LR book is already physically verified.'
            );
          }

          const expanded = expandAndValidateCutoverRanges(
            current.range_start,
            current.next_number,
            input.cutoverDispositions
          );

          if (expanded.length > 0) {
            const cutoverNumbers = expanded.map((item) => item.lrNumber);
            await assertLeavesUnoccupiedAndUnprotected(tx, current.lr_prefix, cutoverNumbers);

            for (const item of expanded) {
              await tx.query(
                `INSERT INTO lr_leaf_events (lr_book_id, lr_prefix, lr_number, event_type, reason, actor_user_id)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [
                  current.id,
                  current.lr_prefix,
                  item.lrNumber,
                  item.eventType,
                  item.reason,
                  auth.userId,
                ]
              );
            }
          }

          const upd = await tx.query<LrBookRow>(
            `UPDATE lr_books
             SET physical_verified = TRUE,
                 verified_by = $2,
                 verified_at = now(),
                 version = version + 1
             WHERE id = $1 AND version = $3
             RETURNING *`,
            [current.id, auth.userId, current.version]
          );
          const updated = toLrBookView(upd.rows[0]);

          await writeAuditLog(tx, {
            actorUserId: auth.userId,
            actorRole: auth.role,
            depotId: current.depot_id,
            action: 'lr_book_verified',
            entityType: 'lr_book',
            entityId: current.id,
            beforeState: { physicalVerified: false, version: current.version },
            afterState: {
              physicalVerified: true,
              version: updated.version,
              cutoverLeavesReconciled: expanded.length,
            },
            reason: input.verificationNotes.trim(),
            clientMutationId: input.clientMutationId ?? null,
            auditIdentityRef: buildAuditIdentityRef(auth.employeeCode, auth.userId),
          });

          return { statusCode: 200, body: { book: updated, cutoverLeavesReconciled: expanded.length } };
        }
      )
    );
  } catch (err) {
    if (err instanceof LrDomainError) throw err;
    mapPgErrorToDomain(err);
  }
}

export async function activateLrBook(
  db: DatabaseClient,
  auth: AuthenticatedUser,
  input: { bookId: string; expectedVersion: number; clientMutationId?: string }
) {
  try {
    return await db.withTransaction(async (tx) =>
      withIdempotency(
        tx,
        {
          clientMutationId: input.clientMutationId,
          userId: auth.userId,
          mutationType: 'lr_book_activate',
        },
        async () => {
          const initialLookup = await tx.query<{ counter_id: string }>(
            'SELECT counter_id FROM lr_books WHERE id = $1',
            [input.bookId]
          );
          if (initialLookup.rows.length === 0) {
            throw new LrDomainError(404, 'LR_BOOK_NOT_FOUND', 'LR book not found.');
          }
          const counter = await lockEnabledCounter(tx, initialLookup.rows[0].counter_id, auth);

          const bookRes = await tx.query<LrBookRow>(
            'SELECT * FROM lr_books WHERE id = $1 FOR UPDATE',
            [input.bookId]
          );
          const current = bookRes.rows[0];
          if (current.version !== input.expectedVersion) {
            throw new LrDomainError(
              409,
              'VERSION_CONFLICT',
              `LR book version conflict (expected ${input.expectedVersion}, found ${current.version}).`
            );
          }
          if (!current.physical_verified) {
            throw new LrDomainError(
              409,
              'LR_BOOK_NOT_VERIFIED',
              'LR book must complete physical verification before activation.'
            );
          }
          if (current.status === 'active') {
            throw new LrDomainError(409, 'LR_BOOK_ALREADY_ACTIVE', 'LR book is already active.');
          }
          if (current.status === 'exhausted' || current.next_number > current.range_end) {
            throw new LrDomainError(409, 'LR_BOOK_EXHAUSTED', 'Exhausted LR book cannot be activated.');
          }

          const openDisc = await tx.query<{ id: string }>(
            `SELECT id FROM lr_discrepancy_items
             WHERE lr_book_id = $1 AND resolution_status = 'unresolved_admin_review'
             LIMIT 1`,
            [current.id]
          );
          if (openDisc.rows.length > 0) {
            throw new LrDomainError(
              409,
              'LR_DISPUTED_REQUIRES_RESOLUTION',
              'Resolve all open LR discrepancies on this book before activating it.'
            );
          }

          const existingActive = await tx.query<{ id: string }>(
            `SELECT id FROM lr_books WHERE counter_id = $1 AND status = 'active' LIMIT 1`,
            [counter.id]
          );
          if (existingActive.rows.length > 0) {
            throw new LrDomainError(
              409,
              'ACTIVE_LR_BOOK_EXISTS',
              'Counter already has an active LR book. Retire or exhaust it before activating another.'
            );
          }

          const upd = await tx.query<LrBookRow>(
            `UPDATE lr_books
             SET status = 'active',
                 version = version + 1
             WHERE id = $1 AND version = $2
             RETURNING *`,
            [current.id, current.version]
          );
          const updated = toLrBookView(upd.rows[0]);

          await writeAuditLog(tx, {
            actorUserId: auth.userId,
            actorRole: auth.role,
            depotId: counter.depot_id,
            action: 'lr_book_activated',
            entityType: 'lr_book',
            entityId: updated.id,
            beforeState: { status: current.status, version: current.version },
            afterState: { status: updated.status, nextNumber: updated.nextNumber, version: updated.version },
            clientMutationId: input.clientMutationId ?? null,
            auditIdentityRef: buildAuditIdentityRef(auth.employeeCode, auth.userId),
          });

          return { statusCode: 200, body: { book: updated } };
        }
      )
    );
  } catch (err) {
    if (err instanceof LrDomainError) throw err;
    mapPgErrorToDomain(err);
  }
}

export async function retireLrBook(
  db: DatabaseClient,
  auth: AuthenticatedUser,
  input: { bookId: string; expectedVersion: number; reason: string; clientMutationId?: string }
) {
  try {
    return await db.withTransaction(async (tx) =>
      withIdempotency(
        tx,
        {
          clientMutationId: input.clientMutationId,
          userId: auth.userId,
          mutationType: 'lr_book_retire',
        },
        async () => {
          const res = await tx.query<LrBookRow>('SELECT * FROM lr_books WHERE id = $1 FOR UPDATE', [
            input.bookId,
          ]);
          if (res.rows.length === 0) {
            throw new LrDomainError(404, 'LR_BOOK_NOT_FOUND', 'LR book not found.');
          }
          const current = res.rows[0];
          if (current.version !== input.expectedVersion) {
            throw new LrDomainError(
              409,
              'VERSION_CONFLICT',
              `LR book version conflict (expected ${input.expectedVersion}, found ${current.version}).`
            );
          }
          if (current.status === 'retired') {
            throw new LrDomainError(409, 'LR_BOOK_ALREADY_RETIRED', 'LR book is already retired.');
          }

          const upd = await tx.query<LrBookRow>(
            `UPDATE lr_books
             SET status = 'retired',
                 version = version + 1
             WHERE id = $1 AND version = $2
             RETURNING *`,
            [current.id, current.version]
          );
          const updated = toLrBookView(upd.rows[0]);

          await writeAuditLog(tx, {
            actorUserId: auth.userId,
            actorRole: auth.role,
            depotId: current.depot_id,
            action: 'lr_book_retired',
            entityType: 'lr_book',
            entityId: updated.id,
            beforeState: { status: current.status, nextNumber: current.next_number, version: current.version },
            afterState: { status: updated.status, nextNumber: updated.nextNumber, version: updated.version },
            reason: input.reason.trim(),
            clientMutationId: input.clientMutationId ?? null,
            auditIdentityRef: buildAuditIdentityRef(auth.employeeCode, auth.userId),
          });

          return { statusCode: 200, body: { book: updated } };
        }
      )
    );
  } catch (err) {
    if (err instanceof LrDomainError) throw err;
    mapPgErrorToDomain(err);
  }
}

export async function getCurrentLrStatus(
  db: DatabaseClient,
  auth: AuthenticatedUser,
  counterId?: string
) {
  const shiftDate = getIstDateString();
  return db.withTransaction(async (tx) => {
    const counter = await resolveTargetCounter(tx, counterId, auth);
    const activeBookRes = await tx.query<LrBookRow>(
      `SELECT * FROM lr_books WHERE counter_id = $1 AND status = 'active' LIMIT 1`,
      [counter.id]
    );
    const activeBook = activeBookRes.rows[0] ? toLrBookView(activeBookRes.rows[0]) : null;

    const todayOpeningRes = await tx.query<OpeningRow>(
      `SELECT * FROM daily_lr_openings WHERE counter_id = $1 AND shift_date = $2 LIMIT 1`,
      [counter.id, shiftDate]
    );
    const todayOpening = todayOpeningRes.rows[0] ? toOpeningView(todayOpeningRes.rows[0]) : null;

    const priorOpeningRes = await tx.query<OpeningRow>(
      `SELECT * FROM daily_lr_openings WHERE counter_id = $1 AND shift_date < $2 ORDER BY shift_date DESC LIMIT 1`,
      [counter.id, shiftDate]
    );
    const priorOpening = priorOpeningRes.rows[0] ? toOpeningView(priorOpeningRes.rows[0]) : null;

    const recentEvents = activeBook
      ? (
          await tx.query<{
            id: string;
            lr_number: number;
            event_type: string;
            reason: string | null;
            actor_user_id: string;
            created_at: Date;
          }>(
            `SELECT id, lr_number, event_type, reason, actor_user_id, created_at
             FROM lr_leaf_events
             WHERE lr_book_id = $1
             ORDER BY created_at DESC
             LIMIT 20`,
            [activeBook.id]
          )
        ).rows
      : [];

    const bookingAllowed = Boolean(
      activeBook &&
        activeBook.physicalVerified &&
        activeBook.nextNumber <= activeBook.rangeEnd &&
        todayOpening &&
        todayOpening.physicalLeafConfirmed
    );

    const pendingPhysicalConfirmation = Boolean(todayOpening && !todayOpening.physicalLeafConfirmed);

    return {
      shiftDate,
      counter: {
        id: counter.id,
        depotId: counter.depot_id,
        depotCode: counter.depot_code,
        counterCode: counter.counter_code,
        name: counter.name,
        isEnabled: counter.is_enabled,
      },
      activeBook,
      todayOpening,
      priorOpening,
      bookingAllowed,
      pendingPhysicalConfirmation,
      nextLrCode:
        activeBook && activeBook.nextNumber <= activeBook.rangeEnd
          ? `${activeBook.lrPrefix}-${activeBook.nextNumber}`
          : null,
      recentLeafEvents: recentEvents,
    };
  });
}

export async function initializeDailyOpening(
  db: DatabaseClient,
  auth: AuthenticatedUser,
  input: {
    counterId?: string;
    shiftDate?: string;
    notes?: string;
    clientMutationId?: string;
  }
) {
  const shiftDate = input.shiftDate ?? getIstDateString();
  try {
    return await db.withTransaction(async (tx) =>
      withIdempotency(
        tx,
        {
          clientMutationId: input.clientMutationId,
          userId: auth.userId,
          mutationType: 'lr_open_day',
        },
        async () => {
          const counter = await resolveTargetCounter(tx, input.counterId, auth);

          const bookRes = await tx.query<LrBookRow>(
            `SELECT * FROM lr_books WHERE counter_id = $1 AND status = 'active' LIMIT 1 FOR UPDATE`,
            [counter.id]
          );
          if (bookRes.rows.length === 0) {
            throw new LrDomainError(
              409,
              'NO_ACTIVE_VERIFIED_LR_BOOK',
              'No active LR book found for counter.'
            );
          }
          const book = bookRes.rows[0];
          if (!book.physical_verified || book.next_number > book.range_end) {
            throw new LrDomainError(
              409,
              'NO_ACTIVE_VERIFIED_LR_BOOK',
              'Active LR book must be physically verified and have remaining leaves.'
            );
          }

          await assertLeavesUnoccupiedAndUnprotected(tx, book.lr_prefix, [book.next_number]);

          const existingToday = await tx.query<OpeningRow>(
            `SELECT * FROM daily_lr_openings WHERE counter_id = $1 AND shift_date = $2 FOR UPDATE`,
            [counter.id, shiftDate]
          );
          if (existingToday.rows.length > 0) {
            return {
              statusCode: 200,
              body: {
                opening: toOpeningView(existingToday.rows[0]),
                alreadyInitialized: true,
              },
            };
          }

          const priorRes = await tx.query<OpeningRow>(
            `SELECT * FROM daily_lr_openings
             WHERE counter_id = $1 AND shift_date < $2
             ORDER BY shift_date DESC
             LIMIT 1`,
            [counter.id, shiftDate]
          );
          const priorRow = priorRes.rows[0];
          let priorClosingNumber = priorRow ? priorRow.opening_lr_number : 0;
          if (priorRow && priorRow.lr_book_id !== book.id) {
            const priorBookRes = await tx.query<{ next_number: number }>(
              'SELECT next_number FROM lr_books WHERE id = $1',
              [priorRow.lr_book_id]
            );
            if (priorBookRes.rows.length > 0) {
              priorClosingNumber = priorBookRes.rows[0].next_number - 1;
            }
          }

          const { continuationMode, previousClosingLr, openingLrNumber } =
            determineOpeningContinuation({
              priorOpening: priorRow
                ? { lrBookId: priorRow.lr_book_id, lastNumberOnShift: priorClosingNumber }
                : null,
              activeBookId: book.id,
              currentNextNumber: book.next_number,
            });

          if (continuationMode === 'manual_book_switch' && (!input.notes || input.notes.trim().length < 5)) {
            throw new LrDomainError(
              400,
              'VALIDATION_ERROR',
              'Switching to a new LR book requires notes (min 5 characters) explaining the book switch.'
            );
          }

          const ins = await tx.query<OpeningRow>(
            `INSERT INTO daily_lr_openings (
               depot_id, counter_id, lr_book_id, shift_date, previous_closing_lr,
               opening_lr_number, continuation_mode, physical_leaf_confirmed, opened_by, notes
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE, $8, $9)
             ON CONFLICT (counter_id, shift_date) DO NOTHING
             RETURNING *`,
            [
              counter.depot_id,
              counter.id,
              book.id,
              shiftDate,
              previousClosingLr,
              openingLrNumber,
              continuationMode,
              auth.userId,
              input.notes?.trim() ?? null,
            ]
          );

          if (ins.rows.length === 0) {
            const raceRow = await tx.query<OpeningRow>(
              `SELECT * FROM daily_lr_openings WHERE counter_id = $1 AND shift_date = $2`,
              [counter.id, shiftDate]
            );
            return {
              statusCode: 200,
              body: { opening: toOpeningView(raceRow.rows[0]), alreadyInitialized: true },
            };
          }

          const opening = toOpeningView(ins.rows[0]);
          await writeAuditLog(tx, {
            actorUserId: auth.userId,
            actorRole: auth.role,
            depotId: counter.depot_id,
            action: 'daily_lr_opened',
            entityType: 'daily_lr_opening',
            entityId: opening.id,
            afterState: {
              shiftDate: opening.shiftDate,
              lrBookId: opening.lrBookId,
              previousClosingLr: opening.previousClosingLr,
              openingLrNumber: opening.openingLrNumber,
              continuationMode: opening.continuationMode,
              physicalLeafConfirmed: false,
            },
            reason: input.notes?.trim() ?? null,
            clientMutationId: input.clientMutationId ?? null,
            auditIdentityRef: buildAuditIdentityRef(auth.employeeCode, auth.userId),
          });

          return {
            statusCode: 201,
            body: { opening, alreadyInitialized: false },
          };
        }
      )
    );
  } catch (err) {
    if (err instanceof LrDomainError) throw err;
    mapPgErrorToDomain(err);
  }
}

export async function confirmDailyOpeningPhysicalLeaf(
  db: DatabaseClient,
  auth: AuthenticatedUser,
  input: {
    counterId?: string;
    shiftDate?: string;
    observedPhysicalLeafNumber: number;
    notes?: string;
    clientMutationId?: string;
  }
) {
  const shiftDate = input.shiftDate ?? getIstDateString();
  let mismatchMessage: string | null = null;

  const outcome = await db.withTransaction(async (tx) => {
    const counter = await resolveTargetCounter(tx, input.counterId, auth);

    const bookRes = await tx.query<LrBookRow>(
      `SELECT * FROM lr_books WHERE counter_id = $1 AND status = 'active' LIMIT 1 FOR UPDATE`,
      [counter.id]
    );
    if (bookRes.rows.length === 0) {
      throw new LrDomainError(409, 'NO_ACTIVE_VERIFIED_LR_BOOK', 'No active LR book found.');
    }
    const book = bookRes.rows[0];

    const openingRes = await tx.query<OpeningRow>(
      `SELECT * FROM daily_lr_openings WHERE counter_id = $1 AND shift_date = $2 FOR UPDATE`,
      [counter.id, shiftDate]
    );
    if (openingRes.rows.length === 0) {
      throw new LrDomainError(
        404,
        'DAILY_OPENING_NOT_FOUND',
        `No daily opening initialized for IST date ${shiftDate}.`
      );
    }
    const currentOpening = openingRes.rows[0];

    if (input.observedPhysicalLeafNumber !== book.next_number) {
      await writeAuditLog(tx, {
        actorUserId: auth.userId,
        actorRole: auth.role,
        depotId: counter.depot_id,
        action: 'daily_lr_opening_mismatch',
        entityType: 'daily_lr_opening',
        entityId: currentOpening.id,
        afterState: {
          expectedNextNumber: book.next_number,
          observedPhysicalLeafNumber: input.observedPhysicalLeafNumber,
        },
        reason: input.notes?.trim() ?? 'Observed physical leaf mismatch during opening confirmation.',
        auditIdentityRef: buildAuditIdentityRef(auth.employeeCode, auth.userId),
      });
      mismatchMessage = `Observed physical leaf ${input.observedPhysicalLeafNumber} does not match expected ${book.next_number}. Record skipped/spoiled leaves or refer discrepancy before confirming.`;
      return null;
    }

    return withIdempotency(
      tx,
      {
        clientMutationId: input.clientMutationId,
        userId: auth.userId,
        mutationType: 'lr_open_day_confirm',
      },
      async () => {
        const upd = await tx.query<OpeningRow>(
          `UPDATE daily_lr_openings
           SET physical_leaf_confirmed = TRUE,
               notes = COALESCE($2, notes)
           WHERE id = $1
           RETURNING *`,
          [currentOpening.id, input.notes?.trim() ?? null]
        );
        const confirmed = toOpeningView(upd.rows[0]);

        await writeAuditLog(tx, {
          actorUserId: auth.userId,
          actorRole: auth.role,
          depotId: counter.depot_id,
          action: 'daily_lr_opening_confirmed',
          entityType: 'daily_lr_opening',
          entityId: confirmed.id,
          beforeState: { physicalLeafConfirmed: currentOpening.physical_leaf_confirmed },
          afterState: {
            physicalLeafConfirmed: true,
            confirmedPhysicalLeafNumber: input.observedPhysicalLeafNumber,
          },
          reason: input.notes?.trim() ?? null,
          clientMutationId: input.clientMutationId ?? null,
          auditIdentityRef: buildAuditIdentityRef(auth.employeeCode, auth.userId),
        });

        return { statusCode: 200, body: { opening: confirmed } };
      }
    );
  });

  if (mismatchMessage !== null || outcome === null) {
    throw new LrDomainError(
      409,
      'PHYSICAL_LEAF_MISMATCH',
      mismatchMessage ?? 'Observed physical leaf does not match expected LR.'
    );
  }

  return outcome;
}

export async function recordUnusedLeafEvent(
  db: DatabaseClient,
  auth: AuthenticatedUser,
  input: {
    lrBookId: string;
    lrNumber: number;
    eventType: UnusedLeafEventType;
    reason: string;
    interveningDispositions?: InterveningDispositionInput[];
    clientMutationId?: string;
  }
) {
  try {
    return await db.withTransaction(async (tx) =>
      withIdempotency(
        tx,
        {
          clientMutationId: input.clientMutationId,
          userId: auth.userId,
          mutationType: 'lr_leaf_event',
        },
        async () => {
          const lookupRes = await tx.query<{ counter_id: string }>(
            'SELECT counter_id FROM lr_books WHERE id = $1',
            [input.lrBookId]
          );
          if (lookupRes.rows.length === 0) {
            throw new LrDomainError(404, 'LR_BOOK_NOT_FOUND', 'LR book not found.');
          }
          await lockEnabledCounter(tx, lookupRes.rows[0].counter_id, auth);

          const bookRes = await tx.query<LrBookRow>(
            'SELECT * FROM lr_books WHERE id = $1 FOR UPDATE',
            [input.lrBookId]
          );
          const book = bookRes.rows[0];

          if (book.status !== 'active' || !book.physical_verified) {
            throw new LrDomainError(
              409,
              'NO_ACTIVE_VERIFIED_LR_BOOK',
              'Leaf events can only be recorded on an active, physically verified LR book.'
            );
          }

          if (input.lrNumber < book.range_start || input.lrNumber > book.range_end) {
            throw new LrDomainError(
              400,
              'LR_OUT_OF_BOOK_RANGE',
              `LR ${book.lr_prefix}-${input.lrNumber} is outside [${book.range_start}..${book.range_end}].`
            );
          }

          // Cross-check target LR BEFORE sequence checks so issued/uncertain LRs always return explicit domain codes
          await assertLeavesUnoccupiedAndUnprotected(tx, book.lr_prefix, [input.lrNumber]);

          if (input.lrNumber < book.next_number) {
            throw new LrDomainError(
              409,
              'LR_LEAF_ALREADY_CONSUMED',
              `LR ${book.lr_prefix}-${input.lrNumber} is behind active book position ${book.next_number} and cannot be reused.`
            );
          }

          const toInsert: Array<{ lrNumber: number; eventType: UnusedLeafEventType; reason: string }> =
            [];

          if (input.lrNumber > book.next_number) {
            const intervening = validateInterveningDispositions(
              book.next_number,
              input.lrNumber,
              input.interveningDispositions ?? []
            );
            for (const item of intervening) {
              toInsert.push({
                lrNumber: item.lrNumber,
                eventType: item.disposition,
                reason: item.reason.trim(),
              });
            }
          }

          toInsert.push({
            lrNumber: input.lrNumber,
            eventType: input.eventType,
            reason: input.reason.trim(),
          });

          await assertLeavesUnoccupiedAndUnprotected(
            tx,
            book.lr_prefix,
            toInsert.map((entry) => entry.lrNumber)
          );

          const insertedIds: string[] = [];
          for (const entry of toInsert) {
            const ins = await tx.query<{ id: string }>(
              `INSERT INTO lr_leaf_events (lr_book_id, lr_prefix, lr_number, event_type, reason, actor_user_id)
               VALUES ($1, $2, $3, $4, $5, $6)
               RETURNING id`,
              [book.id, book.lr_prefix, entry.lrNumber, entry.eventType, entry.reason, auth.userId]
            );
            insertedIds.push(ins.rows[0].id);
          }

          const nextNumberAfter = input.lrNumber + 1;
          const nextStatus: BookStatus = nextNumberAfter > book.range_end ? 'exhausted' : 'active';

          const upd = await tx.query<LrBookRow>(
            `UPDATE lr_books
             SET next_number = $2,
                 status = $3,
                 version = version + 1
             WHERE id = $1
             RETURNING *`,
            [book.id, nextNumberAfter, nextStatus]
          );
          const updatedBook = toLrBookView(upd.rows[0]);

          await writeAuditLog(tx, {
            actorUserId: auth.userId,
            actorRole: auth.role,
            depotId: book.depot_id,
            action: `lr_leaf_${input.eventType}`,
            entityType: 'lr_leaf_event',
            entityId: insertedIds[insertedIds.length - 1],
            beforeState: { nextNumber: book.next_number, status: book.status },
            afterState: {
              nextNumber: updatedBook.nextNumber,
              status: updatedBook.status,
              recordedLeaves: toInsert.map((e) => ({ lrNumber: e.lrNumber, eventType: e.eventType })),
            },
            reason: input.reason.trim(),
            clientMutationId: input.clientMutationId ?? null,
            auditIdentityRef: buildAuditIdentityRef(auth.employeeCode, auth.userId),
          });

          return {
            statusCode: 201,
            body: {
              book: updatedBook,
              recordedLeaves: toInsert,
            },
          };
        }
      )
    );
  } catch (err) {
    if (err instanceof LrDomainError) throw err;
    mapPgErrorToDomain(err);
  }
}

export async function correctLrBookSequence(
  db: DatabaseClient,
  auth: AuthenticatedUser,
  input: {
    bookId: string;
    expectedVersion: number;
    newNextNumber: number;
    correctionReason: string;
    interveningDispositions: InterveningDispositionInput[];
    clientMutationId?: string;
  }
) {
  try {
    return await db.withTransaction(async (tx) =>
      withIdempotency(
        tx,
        {
          clientMutationId: input.clientMutationId,
          userId: auth.userId,
          mutationType: 'lr_book_correct_sequence',
        },
        async () => {
          const res = await tx.query<LrBookRow>('SELECT * FROM lr_books WHERE id = $1 FOR UPDATE', [
            input.bookId,
          ]);
          if (res.rows.length === 0) {
            throw new LrDomainError(404, 'LR_BOOK_NOT_FOUND', 'LR book not found.');
          }
          const current = res.rows[0];

          if (current.version !== input.expectedVersion) {
            throw new LrDomainError(
              409,
              'VERSION_CONFLICT',
              `LR book version conflict (expected ${input.expectedVersion}, found ${current.version}).`
            );
          }

          if (input.newNextNumber < current.next_number) {
            throw new LrDomainError(
              409,
              'MONOTONIC_LR_VIOLATION',
              `Cannot rewind next_number from ${current.next_number} to ${input.newNextNumber}.`
            );
          }

          if (input.newNextNumber > current.range_end + 1) {
            throw new LrDomainError(
              400,
              'LR_OUT_OF_BOOK_RANGE',
              `newNextNumber ${input.newNextNumber} exceeds book limit ${current.range_end + 1}.`
            );
          }

          const dispositions = validateInterveningDispositions(
            current.next_number,
            input.newNextNumber,
            input.interveningDispositions
          );

          await assertLeavesUnoccupiedAndUnprotected(
            tx,
            current.lr_prefix,
            dispositions.map((d) => d.lrNumber)
          );

          for (const item of dispositions) {
            await tx.query(
              `INSERT INTO lr_leaf_events (lr_book_id, lr_prefix, lr_number, event_type, reason, actor_user_id)
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [
                current.id,
                current.lr_prefix,
                item.lrNumber,
                item.disposition,
                item.reason.trim(),
                auth.userId,
              ]
            );
          }

          const nextStatus: BookStatus =
            input.newNextNumber > current.range_end ? 'exhausted' : current.status;

          const upd = await tx.query<LrBookRow>(
            `UPDATE lr_books
             SET next_number = $2,
                 status = $3,
                 version = version + 1
             WHERE id = $1 AND version = $4
             RETURNING *`,
            [current.id, input.newNextNumber, nextStatus, current.version]
          );
          const updated = toLrBookView(upd.rows[0]);

          await writeAuditLog(tx, {
            actorUserId: auth.userId,
            actorRole: auth.role,
            depotId: current.depot_id,
            action: 'lr_book_sequence_corrected',
            entityType: 'lr_book',
            entityId: updated.id,
            beforeState: {
              nextNumber: current.next_number,
              status: current.status,
              version: current.version,
            },
            afterState: {
              nextNumber: updated.nextNumber,
              status: updated.status,
              version: updated.version,
              interveningDispositions: dispositions,
            },
            reason: input.correctionReason.trim(),
            clientMutationId: input.clientMutationId ?? null,
            auditIdentityRef: buildAuditIdentityRef(auth.employeeCode, auth.userId),
          });

          return { statusCode: 200, body: { book: updated, dispositionsRecorded: dispositions.length } };
        }
      )
    );
  } catch (err) {
    if (err instanceof LrDomainError) throw err;
    mapPgErrorToDomain(err);
  }
}

export async function listLrLeafEvents(
  db: DatabaseClient,
  auth: AuthenticatedUser,
  filters: { lrBookId?: string; limit: number }
) {
  return db.withTransaction(async (tx) => {
    if (filters.lrBookId) {
      const bookRes = await tx.query<{ depot_id: string }>(
        'SELECT depot_id FROM lr_books WHERE id = $1',
        [filters.lrBookId]
      );
      if (bookRes.rows.length > 0 && !hasDepotPermission(auth, bookRes.rows[0].depot_id, 'can_book')) {
        throw new LrDomainError(403, 'DEPOT_SCOPE_DENIED', 'Access denied for this depot LR book.');
      }
    }

    const res = await tx.query<{
      id: string;
      lr_book_id: string;
      lr_prefix: string;
      lr_number: number;
      event_type: string;
      reason: string | null;
      actor_user_id: string;
      created_at: Date;
    }>(
      `SELECT e.id, e.lr_book_id, e.lr_prefix, e.lr_number, e.event_type, e.reason, e.actor_user_id, e.created_at
       FROM lr_leaf_events e
       JOIN lr_books b ON b.id = e.lr_book_id
       WHERE ($1::uuid IS NULL OR e.lr_book_id = $1)
         AND ($2::boolean = TRUE OR EXISTS (
           SELECT 1 FROM user_depot_scopes s
           WHERE s.user_id = $3 AND s.depot_id = b.depot_id AND s.can_book = TRUE
         ))
       ORDER BY e.created_at DESC, e.lr_number DESC
       LIMIT $4`,
      [
        filters.lrBookId ?? null,
        auth.role === 'owner' || auth.role === 'admin',
        auth.userId,
        filters.limit,
      ]
    );

    return res.rows;
  });
}
