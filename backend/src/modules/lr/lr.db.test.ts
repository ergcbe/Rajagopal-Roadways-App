import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseEnv } from '../../config/env.js';
import { runMigrations } from '../../db/migrate.js';
import { createDatabaseClient } from '../../db/pool.js';
import { bootstrapInitialOwner } from '../../db/bootstrapOwner.js';
import { buildApp } from '../../app.js';
import {
  assertDailyOpeningReadyForBooking,
  initializeDailyOpening,
  LrDomainError,
} from './service.js';

const TEST_SCHEMA = 'test_isolated';
if (TEST_SCHEMA !== 'test_isolated') {
  throw new Error('Refusing to run destructive database tests outside test_isolated schema.');
}

const TEST_ORIGIN = 'http://localhost:5173';
const TEST_JWT_SECRET = 'lr-book-integration-jwt-secret-minimum-32-chars-2026';

const testEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  CORS_ORIGIN: TEST_ORIGIN,
  JWT_ACCESS_SECRET: TEST_JWT_SECRET,
  LOGIN_RATE_LIMIT_MAX: '100',
});

if (!testEnv.databaseUrl) {
  throw new Error('DATABASE_URL must be configured in backend/.env for lr.db.test.ts.');
}

const rawPool = new Pool({
  connectionString: testEnv.databaseUrl,
  max: 6,
  connectionTimeoutMillis: testEnv.dbConnectTimeoutMs,
  idleTimeoutMillis: testEnv.dbIdleTimeoutMs,
  ssl: testEnv.dbSsl ? { rejectUnauthorized: false } : false,
});

describe('Stage 5B.2-D4 LR Book Management DB Integration (test_isolated)', () => {
  const db = createDatabaseClient(testEnv, rawPool, { searchPath: `${TEST_SCHEMA}, extensions` });
  let app: Awaited<ReturnType<typeof buildApp>>;

  let cbeDepotId = '';
  let mysDepotId = '';
  let enabledCounterId = '';
  let disabledCounterId = '';

  let ownerId = '';
  let ownerToken = '';
  let adminToken = '';
  let clerkToken = '';
  let unscopedClerkToken = '';
  let delivererToken = '';
  let driverToken = '';
  let clerkAuth: {
    userId: string;
    employeeCode: string;
    fullName: string;
    role: 'booking_operator';
    homeDepotId: string;
    homeDepotCode: string;
    sessionId: string;
    depotScopes: Array<{
      depotId: string;
      depotCode: string;
      depotName: string;
      canBook: boolean;
      canDeliver: boolean;
      canViewReports: boolean;
    }>;
  };

  let primaryBookId = '';

  beforeAll(async () => {
    const client = await rawPool.connect();
    try {
      await client.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
      await client.query(`CREATE SCHEMA ${TEST_SCHEMA}`);
    } finally {
      client.release();
    }

    await runMigrations(rawPool, { schema: TEST_SCHEMA });
    app = await buildApp({ env: testEnv, db, logger: false });

    const ownerBoot = await bootstrapInitialOwner(db, {
      BOOTSTRAP_OWNER_CODE: 'OWN-01',
      BOOTSTRAP_OWNER_NAME: 'Rajagopal Owner',
      BOOTSTRAP_OWNER_PASSWORD: 'OwnerPass#2026',
    });
    if (ownerBoot.status !== 'created') throw new Error('Expected owner creation');
    ownerId = ownerBoot.userId;

    const ownerLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { employeeCode: 'OWN-01', password: 'OwnerPass#2026' },
    });
    ownerToken = ownerLogin.json().accessToken;

    await db.withTransaction(async (tx) => {
      const depots = await tx.query<{ id: string; code: string }>(
        'SELECT id, code FROM depots WHERE code IN ($1, $2)',
        ['CBE-01', 'MYS']
      );
      cbeDepotId = depots.rows.find((d) => d.code === 'CBE-01')!.id;
      mysDepotId = depots.rows.find((d) => d.code === 'MYS')!.id;

      const c1 = await tx.query<{ id: string }>(
        'SELECT id FROM booking_counters WHERE counter_code = $1',
        ['CBE-C1']
      );
      enabledCounterId = c1.rows[0].id;

      const c2 = await tx.query<{ id: string }>(
        `INSERT INTO booking_counters (depot_id, counter_code, name, is_enabled)
         VALUES ($1, 'CBE-C2', 'Disabled Reserve Counter', FALSE)
         RETURNING id`,
        [cbeDepotId]
      );
      disabledCounterId = c2.rows[0].id;
    });

    const createUser = async (payload: Record<string, unknown>, employeeCode: string, password: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/users',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload,
      });
      expect(res.statusCode).toBe(201);
      const login = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { employeeCode, password },
      });
      return { token: login.json().accessToken as string, user: login.json().user };
    };

    adminToken = (
      await createUser(
        {
          employeeCode: 'ADM-01',
          fullName: 'Depot Admin',
          password: 'AdminPass#2026',
          role: 'admin',
          homeDepotId: cbeDepotId,
        },
        'ADM-01',
        'AdminPass#2026'
      )
    ).token;

    const clerkLogin = await createUser(
      {
        employeeCode: 'CBE-08',
        fullName: 'Authorized Booking Clerk',
        password: 'ClerkPass#2026',
        role: 'booking_operator',
        homeDepotId: cbeDepotId,
        depotScopes: [
          { depotId: cbeDepotId, canBook: true, canDeliver: false, canViewReports: false },
        ],
      },
      'CBE-08',
      'ClerkPass#2026'
    );
    clerkToken = clerkLogin.token;
    clerkAuth = {
      userId: clerkLogin.user.id,
      employeeCode: clerkLogin.user.employeeCode,
      fullName: clerkLogin.user.fullName,
      role: 'booking_operator',
      homeDepotId: clerkLogin.user.homeDepotId,
      homeDepotCode: clerkLogin.user.homeDepotCode,
      sessionId: randomUUID(),
      depotScopes: clerkLogin.user.depotScopes,
    };

    unscopedClerkToken = (
      await createUser(
        {
          employeeCode: 'CBE-09',
          fullName: 'Unscoped Clerk',
          password: 'UnscopedPass#2026',
          role: 'booking_operator',
          homeDepotId: cbeDepotId,
          depotScopes: [],
        },
        'CBE-09',
        'UnscopedPass#2026'
      )
    ).token;

    delivererToken = (
      await createUser(
        {
          employeeCode: 'DEL-03',
          fullName: 'Mysuru Operator',
          password: 'DeliverPass#2026',
          role: 'delivering_operator',
          homeDepotId: mysDepotId,
          depotScopes: [
            { depotId: mysDepotId, canBook: false, canDeliver: true, canViewReports: false },
          ],
        },
        'DEL-03',
        'DeliverPass#2026'
      )
    ).token;

    driverToken = (
      await createUser(
        {
          employeeCode: 'DRV-14',
          fullName: 'Driver',
          password: 'DriverPass#2026',
          role: 'driver',
          homeDepotId: cbeDepotId,
        },
        'DRV-14',
        'DriverPass#2026'
      )
    ).token;
  });

  afterAll(async () => {
    await app.close();

    const checkPool = new Pool({
      connectionString: testEnv.databaseUrl,
      max: 2,
      ssl: testEnv.dbSsl ? { rejectUnauthorized: false } : false,
    });
    const client = await checkPool.connect();
    try {
      const pubCheck = await client.query<{
        depots: string;
        lr_books: string;
        daily_lr_openings: string;
        lr_leaf_events: string;
        waybills: string;
        audit_logs: string;
      }>(
        `SELECT
           (SELECT count(*)::text FROM public.depots) AS depots,
           (SELECT count(*)::text FROM public.lr_books) AS lr_books,
           (SELECT count(*)::text FROM public.daily_lr_openings) AS daily_lr_openings,
           (SELECT count(*)::text FROM public.lr_leaf_events) AS lr_leaf_events,
           (SELECT count(*)::text FROM public.waybills) AS waybills,
           (SELECT count(*)::text FROM public.audit_logs) AS audit_logs`
      );
      expect(pubCheck.rows[0]).toEqual({
        depots: '5',
        lr_books: '0',
        daily_lr_openings: '0',
        lr_leaf_events: '0',
        waybills: '0',
        audit_logs: '0',
      });
      await client.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
    } finally {
      client.release();
      await checkPool.end();
    }
  });

  it('enforces 3-step registration -> explicit cutover verification -> activation without shortcuts', async () => {
    // Reject shortcut fields physicalVerified / activateNow on POST /api/v1/lr/books
    const shortcutAttempt = await app.inject({
      method: 'POST',
      url: '/api/v1/lr/books',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        counterId: enabledCounterId,
        lrPrefix: 'CBE',
        rangeStart: 100075,
        rangeEnd: 100086,
        startingNumber: 100081,
        physicalVerified: true,
        activateNow: true,
      },
    });
    expect(shortcutAttempt.statusCode).toBe(400);

    // Disabled counter rejected (403 COUNTER_DISABLED)
    const disabledAttempt = await app.inject({
      method: 'POST',
      url: '/api/v1/lr/books',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        counterId: disabledCounterId,
        lrPrefix: 'CBE',
        rangeStart: 100075,
        rangeEnd: 100086,
        startingNumber: 100081,
      },
    });
    expect(disabledAttempt.statusCode).toBe(403);
    expect(disabledAttempt.json().error).toBe('COUNTER_DISABLED');

    // Operational roles cannot register LR books (403)
    for (const token of [clerkToken, delivererToken, driverToken]) {
      const denied = await app.inject({
        method: 'POST',
        url: '/api/v1/lr/books',
        headers: { authorization: `Bearer ${token}` },
        payload: {
          counterId: enabledCounterId,
          lrPrefix: 'CBE',
          rangeStart: 100075,
          rangeEnd: 100086,
        },
      });
      expect(denied.statusCode).toBe(403);
    }

    // Valid Step 1 Registration -> starts inactive ('retired') & unverified (physicalVerified = false)
    const regMutationId = randomUUID();
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/lr/books',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        counterId: enabledCounterId,
        lrPrefix: 'CBE',
        rangeStart: 100075,
        rangeEnd: 100086,
        startingNumber: 100081,
        clientMutationId: regMutationId,
      },
    });
    expect(regRes.statusCode).toBe(201);
    const createdBook = regRes.json().book;
    primaryBookId = createdBook.id;
    expect(createdBook.status).toBe('retired');
    expect(createdBook.physicalVerified).toBe(false);
    expect(createdBook.nextNumber).toBe(100081);
    expect(createdBook.version).toBe(1);

    // Idempotency replay returns identical 201 book without duplicate insert
    const regReplay = await app.inject({
      method: 'POST',
      url: '/api/v1/lr/books',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        counterId: enabledCounterId,
        lrPrefix: 'CBE',
        rangeStart: 100075,
        rangeEnd: 100086,
        startingNumber: 100081,
        clientMutationId: regMutationId,
      },
    });
    expect(regReplay.statusCode).toBe(201);
    expect(regReplay.json().book.id).toBe(primaryBookId);

    // Overlapping range rejected (409 LR_BOOK_RANGE_OVERLAP)
    const overlapRes = await app.inject({
      method: 'POST',
      url: '/api/v1/lr/books',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        counterId: enabledCounterId,
        lrPrefix: 'CBE',
        rangeStart: 100080,
        rangeEnd: 100095,
      },
    });
    expect(overlapRes.statusCode).toBe(409);
    expect(overlapRes.json().error).toBe('LR_BOOK_RANGE_OVERLAP');

    // Step 3 Activation before Step 2 Verification MUST fail (409 LR_BOOK_NOT_VERIFIED)
    const prematureActivate = await app.inject({
      method: 'POST',
      url: `/api/v1/lr/books/${primaryBookId}/activate`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { expectedVersion: 1 },
    });
    expect(prematureActivate.statusCode).toBe(409);
    expect(prematureActivate.json().error).toBe('LR_BOOK_NOT_VERIFIED');

    // Step 2 Verification with missing cutover leaf 100080 MUST fail (never silently mark unused)
    const incompleteVerify = await app.inject({
      method: 'POST',
      url: `/api/v1/lr/books/${primaryBookId}/verify`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        expectedVersion: 1,
        verificationNotes: 'Incomplete test check',
        cutoverDispositions: [
          {
            fromNumber: 100075,
            toNumber: 100079,
            disposition: 'physically_issued_pre_cutover',
            reason: 'Verified physical carbon sheets 100075-100079',
          },
        ],
      },
    });
    expect(incompleteVerify.statusCode).toBe(409);
    expect(incompleteVerify.json().error).toBe('CUTOVER_RECONCILIATION_INCOMPLETE');

    // Step 2 Complete Explicit Cutover Verification (100075..100079 pre-cutover issued + 100080 spoiled)
    const verifyRes = await app.inject({
      method: 'POST',
      url: `/api/v1/lr/books/${primaryBookId}/verify`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        expectedVersion: 1,
        verificationNotes: 'Verified physical register up to observed leaf 100081 dated 09-12-2026',
        cutoverDispositions: [
          {
            fromNumber: 100075,
            toNumber: 100079,
            disposition: 'physically_issued_pre_cutover',
            reason: 'Carbon book counter copies reconciled pre-cutover',
          },
          {
            fromNumber: 100080,
            toNumber: 100080,
            disposition: 'spoiled_leaf',
            reason: 'Pre-cutover carbon leaf 100080 torn at counter staple',
          },
        ],
      },
    });
    expect(verifyRes.statusCode).toBe(200);
    expect(verifyRes.json().book.physicalVerified).toBe(true);
    expect(verifyRes.json().book.version).toBe(2);
    expect(verifyRes.json().cutoverLeavesReconciled).toBe(6);

    // Step 3 Activation now succeeds cleanly
    const activateRes = await app.inject({
      method: 'POST',
      url: `/api/v1/lr/books/${primaryBookId}/activate`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { expectedVersion: 2 },
    });
    expect(activateRes.statusCode).toBe(200);
    expect(activateRes.json().book.status).toBe('active');
    expect(activateRes.json().book.version).toBe(3);

    // Verify 0 synthetic financial waybills were created from pre-cutover reconciliation
    await db.withTransaction(async (tx) => {
      const wbCount = await tx.query<{ cnt: string }>('SELECT count(*)::text AS cnt FROM waybills');
      expect(wbCount.rows[0].cnt).toBe('0');
    });
  });

  it('separates daily opening initialization from physical confirmation and blocks bookings while pending', async () => {
    // Booking gate BEFORE opening -> 409 DAILY_OPENING_REQUIRED
    await expect(
      db.withTransaction((tx) => assertDailyOpeningReadyForBooking(tx, enabledCounterId))
    ).rejects.toMatchObject({ statusCode: 409, error: 'DAILY_OPENING_REQUIRED' });

    // Unscoped clerk, deliverer, and driver blocked (403)
    for (const token of [unscopedClerkToken, delivererToken, driverToken]) {
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/v1/lr/current',
            headers: { authorization: `Bearer ${token}` },
          })
        ).statusCode
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/lr/open-day',
            headers: { authorization: `Bearer ${token}` },
            payload: {},
          })
        ).statusCode
      ).toBe(403);
    }

    // Scoped clerk reads current status (side-effect-free)
    const beforeCurrent = await app.inject({
      method: 'GET',
      url: '/api/v1/lr/current',
      headers: { authorization: `Bearer ${clerkToken}` },
    });
    expect(beforeCurrent.statusCode).toBe(200);
    expect(beforeCurrent.json().bookingAllowed).toBe(false);
    expect(beforeCurrent.json().pendingPhysicalConfirmation).toBe(false);
    expect(beforeCurrent.json().nextLrCode).toBe('CBE-100081');

    // Step A: Opening initialization sets physicalLeafConfirmed = false
    const openRes = await app.inject({
      method: 'POST',
      url: '/api/v1/lr/open-day',
      headers: { authorization: `Bearer ${clerkToken}` },
      payload: {},
    });
    expect(openRes.statusCode).toBe(201);
    expect(openRes.json().opening.openingLrNumber).toBe(100081);
    expect(openRes.json().opening.continuationMode).toBe('initial_opening');
    expect(openRes.json().opening.physicalLeafConfirmed).toBe(false);

    // While pending physical confirmation, GET /current reports blocked AND booking gate rejects!
    const pendingCurrent = await app.inject({
      method: 'GET',
      url: '/api/v1/lr/current',
      headers: { authorization: `Bearer ${clerkToken}` },
    });
    expect(pendingCurrent.statusCode).toBe(200);
    expect(pendingCurrent.json().bookingAllowed).toBe(false);
    expect(pendingCurrent.json().pendingPhysicalConfirmation).toBe(true);

    await expect(
      db.withTransaction((tx) => assertDailyOpeningReadyForBooking(tx, enabledCounterId))
    ).rejects.toMatchObject({ statusCode: 409, error: 'PHYSICAL_OPENING_CONFIRMATION_PENDING' });

    // Mismatched physical leaf in confirm endpoint fails 409 and leaves confirmation pending
    const badConfirm = await app.inject({
      method: 'POST',
      url: '/api/v1/lr/open-day/confirm',
      headers: { authorization: `Bearer ${clerkToken}` },
      payload: { observedPhysicalLeafNumber: 100082 },
    });
    expect(badConfirm.statusCode).toBe(409);
    expect(badConfirm.json().error).toBe('PHYSICAL_LEAF_MISMATCH');

    // Step B: Matching physical confirmation unlocks bookings cleanly
    const goodConfirm = await app.inject({
      method: 'POST',
      url: '/api/v1/lr/open-day/confirm',
      headers: { authorization: `Bearer ${clerkToken}` },
      payload: { observedPhysicalLeafNumber: 100081, notes: 'Physical sheet 100081 verified' },
    });
    expect(goodConfirm.statusCode).toBe(200);
    expect(goodConfirm.json().opening.physicalLeafConfirmed).toBe(true);

    const readyCheck = await db.withTransaction((tx) =>
      assertDailyOpeningReadyForBooking(tx, enabledCounterId)
    );
    expect(readyCheck.opening.physicalLeafConfirmed).toBe(true);
    expect(readyCheck.book.nextNumber).toBe(100081);
  });

  it('handles unused leaf events, forward-only sequence corrections, CBE-40895 & issued-LR protections', async () => {
    // Unused leaf cancellation (< 10 char reason fails 400)
    const shortReason = await app.inject({
      method: 'POST',
      url: '/api/v1/lr/leaf-events',
      headers: { authorization: `Bearer ${clerkToken}` },
      payload: {
        lrBookId: primaryBookId,
        lrNumber: 100081,
        eventType: 'unused_leaf_cancelled',
        reason: 'too short',
      },
    });
    expect(shortReason.statusCode).toBe(400);

    const cancel100081 = await app.inject({
      method: 'POST',
      url: '/api/v1/lr/leaf-events',
      headers: { authorization: `Bearer ${clerkToken}` },
      payload: {
        lrBookId: primaryBookId,
        lrNumber: 100081,
        eventType: 'unused_leaf_cancelled',
        reason: 'Blank counter sheet torn cleanly prior to dispatch',
      },
    });
    expect(cancel100081.statusCode).toBe(201);
    expect(cancel100081.json().book.nextNumber).toBe(100082);

    // Reusing or re-cancelling 100081 fails cleanly
    const reuseAttempt = await app.inject({
      method: 'POST',
      url: '/api/v1/lr/leaf-events',
      headers: { authorization: `Bearer ${clerkToken}` },
      payload: {
        lrBookId: primaryBookId,
        lrNumber: 100081,
        eventType: 'spoiled_leaf',
        reason: 'Attempt to reuse already cancelled sheet',
      },
    });
    expect(reuseAttempt.statusCode).toBe(409);
    expect(reuseAttempt.json().error).toBe('LR_LEAF_ALREADY_CONSUMED');

    // Booking operator CANNOT invoke sequence correction (403)
    const clerkSeqAttempt = await app.inject({
      method: 'POST',
      url: `/api/v1/lr/books/${primaryBookId}/correct-sequence`,
      headers: { authorization: `Bearer ${clerkToken}` },
      payload: {
        expectedVersion: 4,
        newNextNumber: 100084,
        correctionReason: 'Clerk unauthorized sequence jump attempt',
        interveningDispositions: [
          { lrNumber: 100082, disposition: 'skipped_leaf', reason: 'Skipped sheet test one' },
          { lrNumber: 100083, disposition: 'spoiled_leaf', reason: 'Spoiled sheet test two' },
        ],
      },
    });
    expect(clerkSeqAttempt.statusCode).toBe(403);

    // Backward rewind rejected cleanly (409 MONOTONIC_LR_VIOLATION)
    const rewindAttempt = await app.inject({
      method: 'POST',
      url: `/api/v1/lr/books/${primaryBookId}/correct-sequence`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        expectedVersion: 4,
        newNextNumber: 100081,
        correctionReason: 'Attempt backward sequence rewind',
        interveningDispositions: [
          { lrNumber: 100081, disposition: 'skipped_leaf', reason: 'Dummy payload for rewind check' },
        ],
      },
    });
    expect(rewindAttempt.statusCode).toBe(409);
    expect(rewindAttempt.json().error).toBe('MONOTONIC_LR_VIOLATION');

    // Missing intervening disposition (100083 missing) rejected cleanly
    const incompleteSeq = await app.inject({
      method: 'POST',
      url: `/api/v1/lr/books/${primaryBookId}/correct-sequence`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        expectedVersion: 4,
        newNextNumber: 100084,
        correctionReason: 'Missing intervening leaf disposition test',
        interveningDispositions: [
          { lrNumber: 100082, disposition: 'skipped_leaf', reason: 'Only listed first leaf of span' },
        ],
      },
    });
    expect(incompleteSeq.statusCode).toBe(400);
    expect(incompleteSeq.json().error).toBe('INCOMPLETE_INTERVENING_DISPOSITIONS');

    // Valid forward correction 100082 -> 100084 with explicit dispositions on every intervening number
    const validSeq = await app.inject({
      method: 'POST',
      url: `/api/v1/lr/books/${primaryBookId}/correct-sequence`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        expectedVersion: 4,
        newNextNumber: 100084,
        correctionReason: 'Verified two defective sheets before 100084 on physical pad',
        interveningDispositions: [
          { lrNumber: 100082, disposition: 'skipped_leaf', reason: 'Skipped misprinted LR leaf 100082' },
          { lrNumber: 100083, disposition: 'spoiled_leaf', reason: 'Water smudge spoiled LR leaf 100083' },
        ],
      },
    });
    expect(validSeq.statusCode).toBe(200);
    expect(validSeq.json().book.nextNumber).toBe(100084);
    expect(validSeq.json().book.version).toBe(5);

    // Protect CBE-40895 & issued waybills from unused physical cancellation / sequence skipping
    const legacyBookRes = await app.inject({
      method: 'POST',
      url: '/api/v1/lr/books',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        counterId: enabledCounterId,
        lrPrefix: 'CBE',
        rangeStart: 40890,
        rangeEnd: 40899,
        startingNumber: 40893,
      },
    });
    expect(legacyBookRes.statusCode).toBe(201);
    const legacyBookId = legacyBookRes.json().book.id;

    // Retiring primaryBook temporarily so we can test legacy 40890-40899 protections cleanly
    const retirePrimary = await app.inject({
      method: 'POST',
      url: `/api/v1/lr/books/${primaryBookId}/retire`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { expectedVersion: 5, reason: 'Temporary standby while testing legacy safeguards' },
    });
    expect(retirePrimary.statusCode).toBe(200);

    // Seed an existing waybill at CBE-40894 in test_isolated
    await db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO waybills (
          depot_id, destination_depot_id, shift_date, original_booking_date,
          lr_prefix, lr_number, origin_label, destination_code, destination_city,
          sender_name, sender_phone, receiver_name, receiver_phone, delivery_mode,
          total_packages, total_weight_kg, pricing_mode,
          base_freight_paise, door_surcharge_paise, stationery_paise, total_freight_paise,
          payment_type, paid_instrument, current_status, created_by
        ) VALUES (
          $1, $2, '2026-12-09', '2026-12-09',
          'CBE', 40894, 'CBE-01', 'MYS', 'Mysuru',
          'Existing Sender', '9876500001', 'Receiver', '9876500002', 'depot',
          1, 10, 'custom_operator',
          25000, 0, 0, 25000,
          'to-pay', NULL, 'Booked & Manifested', $3
        )`,
        [cbeDepotId, mysDepotId, ownerId]
      );
    });

    const verifyLegacy = await app.inject({
      method: 'POST',
      url: `/api/v1/lr/books/${legacyBookId}/verify`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        expectedVersion: 1,
        verificationNotes: 'Verify 40890-40892 pre-cutover for protection check',
        cutoverDispositions: [
          {
            fromNumber: 40890,
            toNumber: 40892,
            disposition: 'physically_issued_pre_cutover',
            reason: 'Verified physical register 40890-40892',
          },
        ],
      },
    });
    expect(verifyLegacy.statusCode).toBe(200);

    const activateLegacy = await app.inject({
      method: 'POST',
      url: `/api/v1/lr/books/${legacyBookId}/activate`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { expectedVersion: 2 },
    });
    expect(activateLegacy.statusCode).toBe(200);

    // Attempt to mark issued CBE-40894 as unused physical leaf MUST fail (LR_ALREADY_ISSUED_USE_VOID)
    const cancelIssued = await app.inject({
      method: 'POST',
      url: '/api/v1/lr/leaf-events',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        lrBookId: legacyBookId,
        lrNumber: 40894,
        eventType: 'unused_leaf_cancelled',
        reason: 'Should fail because 40894 already has an issued waybill',
      },
    });
    expect(cancelIssued.statusCode).toBe(409);
    expect(cancelIssued.json().error).toBe('LR_ALREADY_ISSUED_USE_VOID');

    // Attempt to cancel or treat uncertain CBE-40895 as unused MUST fail (LR_UNCERTAIN_PROTECTED)
    const cancel40895 = await app.inject({
      method: 'POST',
      url: '/api/v1/lr/leaf-events',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        lrBookId: legacyBookId,
        lrNumber: 40895,
        eventType: 'unused_leaf_cancelled',
        reason: 'Should fail because CBE-40895 is protected as uncertain',
      },
    });
    expect(cancel40895.statusCode).toBe(409);
    expect(cancel40895.json().error).toBe('LR_UNCERTAIN_PROTECTED');

    // Also sequence correction spanning CBE-40894 or CBE-40895 is blocked
    const skipOverProtected = await app.inject({
      method: 'POST',
      url: `/api/v1/lr/books/${legacyBookId}/correct-sequence`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        expectedVersion: 3,
        newNextNumber: 40896,
        correctionReason: 'Should reject sequence skip across issued and uncertain LRs',
        interveningDispositions: [
          { lrNumber: 40893, disposition: 'skipped_leaf', reason: 'Test leaf prior to issued' },
          { lrNumber: 40894, disposition: 'skipped_leaf', reason: 'Issued LR cannot be skipped' },
          { lrNumber: 40895, disposition: 'skipped_leaf', reason: 'Uncertain LR cannot be skipped' },
        ],
      },
    });
    expect(skipOverProtected.statusCode).toBe(409);

    // Cleanly retire legacy test book and reactivate primaryBook (version 6 -> 7)
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/lr/books/${legacyBookId}/retire`,
          headers: { authorization: `Bearer ${ownerToken}` },
          payload: { expectedVersion: 3, reason: 'Protection check complete' },
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/lr/books/${primaryBookId}/activate`,
          headers: { authorization: `Bearer ${ownerToken}` },
          payload: { expectedVersion: 6 },
        })
      ).statusCode
    ).toBe(200);
  });

  it('serializes concurrent opening, leaf-events, sequence corrections, book activations, and auto-continues / switches safely', async () => {
    // 1. Concurrent open-day on next IST shift date ('2026-12-10') -> auto_continued, single DB row
    const [openA, openB] = await Promise.all([
      initializeDailyOpening(db, clerkAuth, { counterId: enabledCounterId, shiftDate: '2026-12-10' }),
      initializeDailyOpening(db, clerkAuth, { counterId: enabledCounterId, shiftDate: '2026-12-10' }),
    ]);
    const openStatuses = [openA.statusCode, openB.statusCode].sort();
    expect(openStatuses).toEqual([200, 201]);
    expect(openA.body.opening.continuationMode).toBe('auto_continued');
    expect(openA.body.opening.previousClosingLr).toBe(100083);
    expect(openA.body.opening.openingLrNumber).toBe(100084);

    // 2. Concurrent POST /api/v1/lr/leaf-events targeting 100084 -> 1 succeeds (201), 1 fails (409)
    const [leafA, leafB] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/lr/leaf-events',
        headers: { authorization: `Bearer ${clerkToken}` },
        payload: {
          lrBookId: primaryBookId,
          lrNumber: 100084,
          eventType: 'spoiled_leaf',
          reason: 'Concurrent spoil test on leaf 100084 first',
        },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/lr/leaf-events',
        headers: { authorization: `Bearer ${clerkToken}` },
        payload: {
          lrBookId: primaryBookId,
          lrNumber: 100084,
          eventType: 'unused_leaf_cancelled',
          reason: 'Concurrent spoil test on leaf 100084 second',
        },
      }),
    ]);
    const leafCodes = [leafA.statusCode, leafB.statusCode].sort();
    expect(leafCodes).toEqual([201, 409]);

    // 3. Concurrent sequence corrections using identical expectedVersion (7) -> 1 succeeds (200 -> exhausted), 1 fails (409 VERSION_CONFLICT)
    const [seqA, seqB] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/lr/books/${primaryBookId}/correct-sequence`,
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: {
          expectedVersion: 8,
          newNextNumber: 100087, // exhausts 100085 and 100086
          correctionReason: 'Exhaust book concurrently first caller',
          interveningDispositions: [
            { lrNumber: 100085, disposition: 'skipped_leaf', reason: 'Closing physical book at 100085' },
            { lrNumber: 100086, disposition: 'unused_leaf_cancelled', reason: 'Last sheet cancelled at switch' },
          ],
        },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/lr/books/${primaryBookId}/correct-sequence`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          expectedVersion: 8,
          newNextNumber: 100087,
          correctionReason: 'Exhaust book concurrently competing caller',
          interveningDispositions: [
            { lrNumber: 100085, disposition: 'skipped_leaf', reason: 'Competing skip disposition one' },
            { lrNumber: 100086, disposition: 'unused_leaf_cancelled', reason: 'Competing cancel disposition two' },
          ],
        },
      }),
    ]);
    const seqStatuses = [seqA.statusCode, seqB.statusCode].sort();
    expect(seqStatuses).toEqual([200, 409]);
    const seqWinner = seqA.statusCode === 200 ? seqA : seqB;
    const seqLoser = seqA.statusCode === 409 ? seqA : seqB;
    expect(seqWinner.json().book.status).toBe('exhausted');
    expect(seqLoser.json().error).toBe('VERSION_CONFLICT');

    // 4. Register & verify two new physical books, then race concurrent activation -> strictly 1 succeeds (200), 1 fails (409 ACTIVE_LR_BOOK_EXISTS)
    const createAndVerify = async (rangeStart: number, rangeEnd: number) => {
      const r = await app.inject({
        method: 'POST',
        url: '/api/v1/lr/books',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { counterId: enabledCounterId, lrPrefix: 'CBE', rangeStart, rangeEnd },
      });
      expect(r.statusCode).toBe(201);
      const id = r.json().book.id as string;
      const v = await app.inject({
        method: 'POST',
        url: `/api/v1/lr/books/${id}/verify`,
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: {
          expectedVersion: 1,
          verificationNotes: `Verified intact fresh LR pad ${rangeStart}-${rangeEnd}`,
          cutoverDispositions: [],
        },
      });
      expect(v.statusCode).toBe(200);
      return id;
    };

    const book2Id = await createAndVerify(100087, 100120);
    const book3Id = await createAndVerify(100121, 100150);

    const [actA, actB] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/lr/books/${book2Id}/activate`,
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { expectedVersion: 2 },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/lr/books/${book3Id}/activate`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { expectedVersion: 2 },
      }),
    ]);
    const actStatuses = [actA.statusCode, actB.statusCode].sort();
    expect(actStatuses).toEqual([200, 409]);
    const actLoser = actA.statusCode === 409 ? actA : actB;
    expect(actLoser.json().error).toBe('ACTIVE_LR_BOOK_EXISTS');

    // Confirm manual_book_switch opening onto newly activated book on next shift date ('2026-12-11')
    const switchOpening = await initializeDailyOpening(db, clerkAuth, {
      counterId: enabledCounterId,
      shiftDate: '2026-12-11',
      notes: 'Switched after previous book exhausted at 100086',
    });
    expect(switchOpening.statusCode).toBe(201);
    expect(switchOpening.body.opening.continuationMode).toBe('manual_book_switch');
    expect(switchOpening.body.opening.physicalLeafConfirmed).toBe(false);

    // Verify audit_logs recorded full D4 lifecycle cleanly
    const auditRes = await app.inject({
      method: 'GET',
      url: '/api/v1/audit-logs?limit=100',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(auditRes.statusCode).toBe(200);
    const actions = new Set(
      (auditRes.json().auditLogs as Array<{ action: string }>).map((l) => l.action)
    );
    expect(actions.has('lr_book_registered')).toBe(true);
    expect(actions.has('lr_book_verified')).toBe(true);
    expect(actions.has('lr_book_activated')).toBe(true);
    expect(actions.has('lr_book_retired')).toBe(true);
    expect(actions.has('lr_book_sequence_corrected')).toBe(true);
    expect(actions.has('daily_lr_opened')).toBe(true);
    expect(actions.has('daily_lr_opening_mismatch')).toBe(true);
    expect(actions.has('daily_lr_opening_confirmed')).toBe(true);
    expect(actions.has('lr_leaf_unused_leaf_cancelled')).toBe(true);
    expect(actions.has('lr_leaf_spoiled_leaf')).toBe(true);
  });
});
