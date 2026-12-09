import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { Pool, PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseEnv } from '../config/env.js';
import { runMigrations } from './migrate.js';
import { getIstDateString } from '../utils/istDate.js';

const TEST_SCHEMA = 'test_isolated';

if (TEST_SCHEMA !== 'test_isolated') {
  throw new Error('Refusing to run destructive database tests outside test_isolated schema.');
}

const env = parseEnv(process.env);
if (!env.databaseUrl) {
  throw new Error('DATABASE_URL must be configured in backend/.env to run database integration tests.');
}

const pool = new Pool({
  connectionString: env.databaseUrl,
  max: 6,
  connectionTimeoutMillis: env.dbConnectTimeoutMs,
  idleTimeoutMillis: env.dbIdleTimeoutMs,
  ssl: env.dbSsl ? { rejectUnauthorized: false } : false,
});

async function withIsolatedTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO ${TEST_SCHEMA}, extensions`);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function expectPgError(fn: () => Promise<unknown>, expectedCode: string): Promise<void> {
  let caught: unknown;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeDefined();
  const pgCode = (caught as { code?: string })?.code;
  expect(pgCode).toBe(expectedCode);
}

interface FixtureIds {
  cbeDepotId: string;
  mysDepotId: string;
  counterId: string;
  ownerId: string;
  adminId: string;
  operatorId: string;
  driverId: string;
  deliveringOpId: string;
  lrBookId: string;
  shiftDate: string;
}

const fixtures: FixtureIds = {
  cbeDepotId: '',
  mysDepotId: '',
  counterId: '',
  ownerId: '',
  adminId: '',
  operatorId: '',
  driverId: '',
  deliveringOpId: '',
  lrBookId: '',
  shiftDate: getIstDateString(new Date('2026-12-09T10:00:00.000Z')),
};

let allocatedSecondLr = 0;

describe('PostgreSQL Foundation Schema & Business Rules (isolated in test_isolated)', () => {
  beforeAll(async () => {
    const client = await pool.connect();
    try {
      await client.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
      await client.query(`CREATE SCHEMA ${TEST_SCHEMA}`);
    } finally {
      client.release();
    }

    const migrationResult = await runMigrations(pool, { schema: TEST_SCHEMA });
    expect(migrationResult.schema).toBe(TEST_SCHEMA);
    expect(migrationResult.appliedCount).toBe(6);

    await withIsolatedTx(async (tx) => {
      const depots = await tx.query<{ id: string; code: string }>(
        'SELECT id, code FROM depots WHERE code IN ($1, $2)',
        ['CBE-01', 'MYS']
      );
      fixtures.cbeDepotId = depots.rows.find((d) => d.code === 'CBE-01')!.id;
      fixtures.mysDepotId = depots.rows.find((d) => d.code === 'MYS')!.id;

      const counter = await tx.query<{ id: string }>(
        'SELECT id FROM booking_counters WHERE counter_code = $1',
        ['CBE-C1']
      );
      fixtures.counterId = counter.rows[0].id;

      const insertUser = async (
        employeeCode: string,
        fullName: string,
        role: string,
        depotId: string
      ): Promise<string> => {
        const res = await tx.query<{ id: string }>(
          `INSERT INTO users (employee_code, full_name, phone, password_hash, role, home_depot_id)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [employeeCode, fullName, '9876543210', 'scrypt$test$hash', role, depotId]
        );
        return res.rows[0].id;
      };

      fixtures.ownerId = await insertUser('OWN-01', 'Founder Owner', 'owner', fixtures.cbeDepotId);
      fixtures.adminId = await insertUser('ADM-01', 'Depot Admin', 'admin', fixtures.cbeDepotId);
      fixtures.operatorId = await insertUser('CBE-08', 'Coimbatore Clerk', 'booking_operator', fixtures.cbeDepotId);
      fixtures.driverId = await insertUser('DRV-14', 'Corridor Driver', 'driver', fixtures.cbeDepotId);
      fixtures.deliveringOpId = await insertUser('DEL-03', 'Mysuru Operator', 'delivering_operator', fixtures.mysDepotId);

      const bookRes = await tx.query<{ id: string }>(
        `INSERT INTO lr_books (depot_id, counter_id, lr_prefix, range_start, range_end, next_number, status, physical_verified, verified_by, verified_at, created_by)
         VALUES ($1, $2, 'CBE', 40001, 45000, 40001, 'active', TRUE, $3, now(), $3)
         RETURNING id`,
        [fixtures.cbeDepotId, fixtures.counterId, fixtures.adminId]
      );
      fixtures.lrBookId = bookRes.rows[0].id;
    });
  });

  afterAll(async () => {
    const client = await pool.connect();
    try {
      // Verify live public schema was never touched by test suite
      const pubCheck = await client.query<{ depot_count: string; waybill_count: string }>(
        `SELECT
           (SELECT count(*)::text FROM public.depots) AS depot_count,
           (SELECT count(*)::text FROM public.waybills) AS waybill_count`
      );
      expect(pubCheck.rows[0].depot_count).toBe('5');
      expect(pubCheck.rows[0].waybill_count).toBe('0');

      await client.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
    } finally {
      client.release();
      await pool.end();
    }
  });

  it('keeps migrations idempotent on re-run without altering checksums', async () => {
    const rerun = await runMigrations(pool, { schema: TEST_SCHEMA });
    expect(rerun.appliedCount).toBe(0);
    expect(rerun.skippedCount).toBe(6);
  });

  it('seeds 5 corridor depots, single CBE-C1 counter, and 5 advisory-only tariff rules', async () => {
    await withIsolatedTx(async (tx) => {
      const depots = await tx.query<{ code: string; corridor_order: number }>(
        'SELECT code, corridor_order FROM depots ORDER BY corridor_order'
      );
      expect(depots.rows.map((r) => r.code)).toEqual(['CBE-01', 'THL', 'CMR', 'NJG', 'MYS']);

      const counters = await tx.query<{ counter_code: string; is_enabled: boolean }>(
        'SELECT counter_code, is_enabled FROM booking_counters'
      );
      expect(counters.rows).toEqual([{ counter_code: 'CBE-C1', is_enabled: true }]);

      const tariffs = await tx.query<{ destination_code: string; is_advisory_only: boolean }>(
        'SELECT destination_code, is_advisory_only FROM tariff_rules ORDER BY destination_code'
      );
      expect(tariffs.rows).toHaveLength(5);
      expect(tariffs.rows.every((t) => t.is_advisory_only)).toBe(true);
    });
  });

  it('verifies SELECT, INSERT, UPDATE, COMMIT, and transaction ROLLBACK recovery', async () => {
    await withIsolatedTx(async (tx) => {
      await tx.query('UPDATE users SET phone = $1 WHERE id = $2', ['9999900000', fixtures.operatorId]);
    });

    await withIsolatedTx(async (tx) => {
      const res = await tx.query<{ phone: string }>('SELECT phone FROM users WHERE id = $1', [
        fixtures.operatorId,
      ]);
      expect(res.rows[0].phone).toBe('9999900000');
    });

    await expect(
      withIsolatedTx(async (tx) => {
        await tx.query(
          `INSERT INTO users (employee_code, full_name, password_hash, role, home_depot_id)
           VALUES ('TEMP-ROLLBACK', 'Should Rollback', 'hash', 'driver', $1)`,
          [fixtures.cbeDepotId]
        );
        throw new Error('simulated failure after insert');
      })
    ).rejects.toThrow('simulated failure after insert');

    await withIsolatedTx(async (tx) => {
      const res = await tx.query('SELECT id FROM users WHERE employee_code = $1', ['TEMP-ROLLBACK']);
      expect(res.rows).toHaveLength(0);
    });
  });

  it('enforces single enabled booking counter and prevents overlapping LR book ranges', async () => {
    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query(
            `INSERT INTO booking_counters (depot_id, counter_code, name, is_enabled)
             VALUES ($1, 'CBE-C2', 'Second Counter Disabled Until Phase 2', TRUE)`,
            [fixtures.cbeDepotId]
          );
        }),
      '23505'
    );

    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query(
            `INSERT INTO lr_books (depot_id, counter_id, lr_prefix, range_start, range_end, next_number, status, created_by)
             VALUES ($1, $2, 'CBE', 44990, 46000, 44990, 'retired', $3)`,
            [fixtures.cbeDepotId, fixtures.counterId, fixtures.adminId]
          );
        }),
      '23P01'
    );
  });

  it('serializes concurrent LR allocations without duplicates and rejects duplicate LR numbers', async () => {
    const allocateNext = async (senderName: string): Promise<number> => {
      return withIsolatedTx(async (tx) => {
        const bookRow = await tx.query<{ next_number: number }>(
          'SELECT next_number FROM lr_books WHERE id = $1 FOR UPDATE',
          [fixtures.lrBookId]
        );
        const lrNum = bookRow.rows[0].next_number;

        await tx.query(
          `INSERT INTO waybills (
            depot_id, counter_id, destination_depot_id, shift_date, original_booking_date,
            lr_book_id, lr_prefix, lr_number, origin_label, destination_code, destination_city,
            sender_name, sender_phone, receiver_name, receiver_phone, delivery_mode,
            total_packages, total_weight_kg, pricing_mode,
            base_freight_paise, door_surcharge_paise, stationery_paise, total_freight_paise,
            payment_type, paid_instrument, current_status, created_by
          ) VALUES (
            $1, $2, $3, $4, $4,
            $5, 'CBE', $6, 'Coimbatore Main Hub CBE-01', 'MYS', 'Mysuru',
            $7, '9876500001', 'Mysuru Buyer', '9876500002', 'depot',
            2, 24.5, 'custom_operator',
            45000, 0, 2000, 47000,
            'paid', 'cash', 'Booked & Manifested', $8
          )`,
          [
            fixtures.cbeDepotId,
            fixtures.counterId,
            fixtures.mysDepotId,
            fixtures.shiftDate,
            fixtures.lrBookId,
            lrNum,
            senderName,
            fixtures.operatorId,
          ]
        );

        await tx.query('UPDATE lr_books SET next_number = $1 WHERE id = $2', [lrNum + 1, fixtures.lrBookId]);
        return lrNum;
      });
    };

    const [lrA, lrB] = await Promise.all([allocateNext('Sender Concurrent A'), allocateNext('Sender Concurrent B')]);
    const sorted = [lrA, lrB].sort((a, b) => a - b);
    expect(sorted).toEqual([40001, 40002]);
    allocatedSecondLr = 40002;

    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query(
            `INSERT INTO waybills (
              depot_id, counter_id, destination_depot_id, shift_date, original_booking_date,
              lr_book_id, lr_prefix, lr_number, origin_label, destination_code, destination_city,
              sender_name, sender_phone, receiver_name, receiver_phone, delivery_mode,
              total_packages, total_weight_kg, pricing_mode,
              base_freight_paise, door_surcharge_paise, stationery_paise, total_freight_paise,
              payment_type, paid_instrument, current_status, created_by
            ) VALUES (
              $1, $2, $3, $4, $4,
              $5, 'CBE', 40001, 'Coimbatore Main Hub CBE-01', 'MYS', 'Mysuru',
              'Duplicate Attempter', '9876500003', 'Buyer', '9876500004', 'depot',
              1, 10, 'custom_operator',
              25000, 0, 0, 25000,
              'to-pay', NULL, 'Booked & Manifested', $6
            )`,
            [
              fixtures.cbeDepotId,
              fixtures.counterId,
              fixtures.mysDepotId,
              fixtures.shiftDate,
              fixtures.lrBookId,
              fixtures.operatorId,
            ]
          );
        }),
      '23505'
    );
  });

  it('prevents reuse of cancelled/skipped/spoiled LR leaves and blocks monotonic book rewinds', async () => {
    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query(
            `INSERT INTO lr_leaf_events (lr_book_id, lr_prefix, lr_number, event_type, reason, actor_user_id)
             VALUES ($1, 'CBE', 40003, 'spoiled_leaf', 'short', $2)`,
            [fixtures.lrBookId, fixtures.operatorId]
          );
        }),
      '23514'
    );

    await withIsolatedTx(async (tx) => {
      await tx.query(
        `INSERT INTO lr_leaf_events (lr_book_id, lr_prefix, lr_number, event_type, reason, actor_user_id)
         VALUES ($1, 'CBE', 40003, 'unused_leaf_cancelled', 'Torn physical carbon copy on counter pad', $2)`,
        [fixtures.lrBookId, fixtures.operatorId]
      );
      await tx.query('UPDATE lr_books SET next_number = 40004 WHERE id = $1', [fixtures.lrBookId]);
    });

    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query(
            `INSERT INTO lr_leaf_events (lr_book_id, lr_prefix, lr_number, event_type, reason, actor_user_id)
             VALUES ($1, 'CBE', 40003, 'issued', NULL, $2)`,
            [fixtures.lrBookId, fixtures.operatorId]
          );
        }),
      '23505'
    );

    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query('UPDATE lr_books SET next_number = 40002 WHERE id = $1', [fixtures.lrBookId]);
        }),
      'P0001'
    );
  });

  it('preserves flexible operator freight, integer paise sums, legacy freight totals, and uncertain CBE-40895', async () => {
    // Reject owner_consulted=TRUE without consultation note
    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query(
            `INSERT INTO waybills (
              depot_id, destination_depot_id, shift_date, original_booking_date,
              lr_prefix, lr_number, origin_label, destination_code, destination_city,
              sender_name, sender_phone, receiver_name, receiver_phone, delivery_mode,
              total_packages, total_weight_kg, pricing_mode,
              base_freight_paise, door_surcharge_paise, stationery_paise, total_freight_paise,
              owner_consulted, payment_type, paid_instrument, current_status, created_by
            ) VALUES (
              $1, $2, $3, $3,
              'CBE', 40004, 'CBE-01', 'MYS', 'Mysuru',
              'Consult Test', '9000000001', 'Recv', '9000000002', 'depot',
              1, 5, 'custom_operator',
              50000, 0, 0, 50000,
              TRUE, 'to-pay', NULL, 'Booked & Manifested', $4
            )`,
            [fixtures.cbeDepotId, fixtures.mysDepotId, fixtures.shiftDate, fixtures.operatorId]
          );
        }),
      '23514'
    );

    // Reject arithmetic mismatch in integer paise freight
    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query(
            `INSERT INTO waybills (
              depot_id, destination_depot_id, shift_date, original_booking_date,
              lr_prefix, lr_number, origin_label, destination_code, destination_city,
              sender_name, sender_phone, receiver_name, receiver_phone, delivery_mode,
              total_packages, total_weight_kg, pricing_mode,
              base_freight_paise, door_surcharge_paise, stationery_paise, total_freight_paise,
              payment_type, paid_instrument, current_status, created_by
            ) VALUES (
              $1, $2, $3, $3,
              'CBE', 40004, 'CBE-01', 'MYS', 'Mysuru',
              'Sum Test', '9000000001', 'Recv', '9000000002', 'depot',
              1, 5, 'custom_operator',
              50000, 10000, 2000, 50000,
              'to-pay', NULL, 'Booked & Manifested', $4
            )`,
            [fixtures.cbeDepotId, fixtures.mysDepotId, fixtures.shiftDate, fixtures.operatorId]
          );
        }),
      '23514'
    );

    // Preserve 4 legacy freight totals (seed/legacy) + CBE-40895 as 'uncertain' excluded from live financial totals
    await withIsolatedTx(async (tx) => {
      const legacyCases = [
        { lr: 40004, total: 145000, cls: 'seed' },
        { lr: 40005, total: 82000, cls: 'seed' },
        { lr: 40006, total: 210000, cls: 'seed' },
        { lr: 40007, total: 68000, cls: 'seed' },
        { lr: 40895, total: 95000, cls: 'uncertain' },
      ];
      for (const item of legacyCases) {
        await tx.query(
          `INSERT INTO waybills (
            record_classification, record_source, depot_id, destination_depot_id, shift_date, original_booking_date,
            lr_prefix, lr_number, origin_label, destination_code, destination_city,
            sender_name, sender_phone, receiver_name, receiver_phone, delivery_mode,
            total_packages, total_weight_kg, pricing_mode,
            base_freight_paise, door_surcharge_paise, stationery_paise, total_freight_paise,
            payment_type, paid_instrument, current_status, created_by
          ) VALUES (
            $1, 'browser_migration', $2, $3, $4, $4,
            'CBE', $5, 'CBE-01', 'MYS', 'Mysuru',
            'Legacy Sender', '9000000010', 'Legacy Recv', '9000000011', 'depot',
            2, 15, 'legacy_preserved',
            $6, 0, 0, $6,
            'to-pay', NULL, 'Booked & Manifested', $7
          )`,
          [item.cls, fixtures.cbeDepotId, fixtures.mysDepotId, fixtures.shiftDate, item.lr, item.total, fixtures.operatorId]
        );
      }

      const cbe40895 = await tx.query<{ record_classification: string; total_freight_paise: string }>(
        `SELECT record_classification, total_freight_paise::text
         FROM waybills WHERE lr_prefix = 'CBE' AND lr_number = 40895`
      );
      expect(cbe40895.rows[0].record_classification).toBe('uncertain');

      const liveTotal = await tx.query<{ sum_paise: string }>(
        `SELECT COALESCE(SUM(total_freight_paise), 0)::text AS sum_paise
         FROM waybills WHERE record_classification = 'live'`
      );
      expect(liveTotal.rows[0].sum_paise).toBe('94000'); // Only live LRs 40001 + 40002 (47000 + 47000)
    });
  });

  it('tracks delivery reassignment, custody transfer, refusal incident validation, and append-only immutability', async () => {
    let waybillId = '';
    await withIsolatedTx(async (tx) => {
      const wb = await tx.query<{ id: string }>(
        `SELECT id FROM waybills WHERE lr_prefix = 'CBE' AND lr_number = $1`,
        [allocatedSecondLr]
      );
      waybillId = wb.rows[0].id;

      const tripRes = await tx.query<{ id: string }>(
        `INSERT INTO trips (shift_date, vehicle_plate, driver_user_id, driver_name, driver_phone, origin_depot_id, current_depot_id, route_status, capacity_packages, created_by)
         VALUES ($1, 'TN-38-RR-4092', $2, 'Corridor Driver', '9876543210', $3, $3, 'Loading CBE', 120, $4)
         RETURNING id`,
        [fixtures.shiftDate, fixtures.driverId, fixtures.cbeDepotId, fixtures.operatorId]
      );
      const tripId = tripRes.rows[0].id;

      const initialAssign = await tx.query<{ id: string }>(
        `INSERT INTO waybill_delivery_assignment_events (
          waybill_id, assignment_stage, assignee_role, assignee_user_id, depot_id, trip_id, assigned_by
        ) VALUES ($1, 'booking_initial', 'driver', $2, $3, $4, $5) RETURNING id`,
        [waybillId, fixtures.driverId, fixtures.cbeDepotId, tripId, fixtures.operatorId]
      );

      await tx.query(
        `INSERT INTO waybill_current_delivery (waybill_id, latest_event_id, assignee_role, assignee_user_id, depot_id, trip_id, assigned_at)
         VALUES ($1, $2, 'driver', $3, $4, $5, now())`,
        [waybillId, initialAssign.rows[0].id, fixtures.driverId, fixtures.cbeDepotId, tripId]
      );

      const reassign = await tx.query<{ id: string }>(
        `INSERT INTO waybill_delivery_assignment_events (
          waybill_id, assignment_stage, assignee_role, assignee_user_id, previous_user_id, depot_id, trip_id, assigned_by, reassignment_reason
        ) VALUES ($1, 'reassigned', 'delivering_operator', $2, $3, $4, $5, $6, 'Handed over at Mysuru depot arrival') RETURNING id`,
        [waybillId, fixtures.deliveringOpId, fixtures.driverId, fixtures.mysDepotId, tripId, fixtures.adminId]
      );

      await tx.query(
        `UPDATE waybill_current_delivery SET latest_event_id = $2, assignee_role = 'delivering_operator', assignee_user_id = $3 WHERE waybill_id = $1`,
        [waybillId, reassign.rows[0].id, fixtures.deliveringOpId]
      );

      await tx.query(
        `INSERT INTO parcel_custody_transfers (
          waybill_id, from_custodian_type, from_user_id, from_trip_id,
          to_custodian_type, to_user_id, to_depot_id, packages_transferred,
          acknowledged_by, recorded_by
        ) VALUES ($1, 'driver', $2, $3, 'depot', $4, $5, 2, $4, $4)`,
        [waybillId, fixtures.driverId, tripId, fixtures.deliveringOpId, fixtures.mysDepotId]
      );

      await tx.query(
        `INSERT INTO audit_logs (actor_user_id, actor_role, depot_id, action, entity_type, entity_id, audit_identity_ref)
         VALUES ($1, 'admin', $2, 'delivery_reassigned', 'waybill', $3, 'audit:adm-01')`,
        [fixtures.adminId, fixtures.mysDepotId, waybillId]
      );

      await tx.query(
        `INSERT INTO ledger_entries (depot_id, shift_date, account_bucket, direction, amount_paise, waybill_id, reference_code, actor_user_id)
         VALUES ($1, $2, 'paid_cash', 'credit', 47000, $3, 'CBE-40002', $4)`,
        [fixtures.cbeDepotId, fixtures.shiftDate, waybillId, fixtures.operatorId]
      );
      // Compensating void reversal row allowed
      await tx.query(
        `INSERT INTO ledger_entries (depot_id, shift_date, account_bucket, direction, amount_paise, waybill_id, reference_code, reason, actor_user_id)
         VALUES ($1, $2, 'void_reversal', 'debit', 47000, $3, 'CBE-40002-REV', 'Test compensating reversal', $4)`,
        [fixtures.cbeDepotId, fixtures.shiftDate, waybillId, fixtures.adminId]
      );
    });

    // Delivery refusal without >= 15 char explanation must fail (23514)
    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query(
            `INSERT INTO delivery_incidents (
              waybill_id, depot_id, driver_user_id, reported_by_user_id,
              failed_delivery_reason, explanation, attempted_packages, gps_status
            ) VALUES ($1, $2, $3, $3, 'receiver_refused_payment', 'no cash', 2, 'unavailable')`,
            [waybillId, fixtures.mysDepotId, fixtures.driverId]
          );
        }),
      '23514'
    );

    // Append-only triggers block UPDATE and DELETE with SQLSTATE 42501
    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query("UPDATE audit_logs SET action = 'tampered'");
        }),
      '42501'
    );

    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query('DELETE FROM ledger_entries');
        }),
      '42501'
    );

    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query('DELETE FROM waybill_delivery_assignment_events');
        }),
      '42501'
    );
  });

  it('enforces Physical LR Reconciliation gate, daily closing constraints, period locks, reopening, and idempotency', async () => {
    let recId = '';
    let closingId = '';

    await withIsolatedTx(async (tx) => {
      const rec = await tx.query<{ id: string }>(
        `INSERT INTO physical_lr_reconciliations (
          depot_id, counter_id, lr_book_id, shift_date,
          expected_last_issued_lr, reported_last_issued_lr,
          expected_next_unused_lr, reported_next_unused_lr,
          digital_issued_count, digital_voided_count, unused_cancelled_count, skipped_spoiled_count,
          has_discrepancy, discrepancy_status, closing_gate_status, submitted_by
        ) VALUES (
          $1, $2, $3, $4,
          40002, 40002, 40004, 40004,
          2, 0, 1, 0,
          FALSE, 'none', 'matched', $5
        ) RETURNING id`,
        [fixtures.cbeDepotId, fixtures.counterId, fixtures.lrBookId, fixtures.shiftDate, fixtures.operatorId]
      );
      recId = rec.rows[0].id;
    });

    // Submitting daily closing before both required physical LR photos are attached must fail (P0001)
    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query(
            `INSERT INTO daily_closings (
              depot_id, shift_date, status, total_lrs, total_packages,
              paid_cash_paise, paid_upi_paise, to_pay_due_paise, account_credit_paise,
              grand_total_paise, driver_cash_expected_paise, driver_cash_settled_paise,
              driver_cash_pending_paise, physical_counter_cash_paise, lr_reconciliation_id,
              submitted_by, submitted_at
            ) VALUES (
              $1, $2, 'submitted', 2, 4,
              94000, 0, 50000, 0,
              144000, 50000, 20000,
              30000, 94000, $3,
              $4, now()
            )`,
            [fixtures.cbeDepotId, fixtures.shiftDate, recId, fixtures.operatorId]
          );
        }),
      'P0001'
    );

    // Attach required latest_used_lr_page + next_unused_lr_page evidence photos, then submit closing
    await withIsolatedTx(async (tx) => {
      const shaUsed = 'a'.repeat(64);
      const shaUnused = 'b'.repeat(64);
      await tx.query(
        `INSERT INTO physical_lr_evidence_photos (
          reconciliation_id, depot_id, counter_id, lr_book_id, shift_date, operator_user_id,
          photo_role, storage_object_key, sha256_checksum, mime_type, file_size_bytes,
          captured_at, audit_identity_ref
        ) VALUES
          ($1, $2, $3, $4, $5, $6, 'latest_used_lr_page', 'lr/used.jpg', $7, 'image/jpeg', 120000, now(), 'audit:cbe-08'),
          ($1, $2, $3, $4, $5, $6, 'next_unused_lr_page', 'lr/unused.jpg', $8, 'image/jpeg', 115000, now(), 'audit:cbe-08')`,
        [recId, fixtures.cbeDepotId, fixtures.counterId, fixtures.lrBookId, fixtures.shiftDate, fixtures.operatorId, shaUsed, shaUnused]
      );

      // Pending driver cash (30000 paise) remains carried forward & excluded from counter cash (94000 paise)
      const dc = await tx.query<{ id: string }>(
        `INSERT INTO daily_closings (
          depot_id, shift_date, status, total_lrs, total_packages,
          paid_cash_paise, paid_upi_paise, to_pay_due_paise, account_credit_paise,
          grand_total_paise, driver_cash_expected_paise, driver_cash_settled_paise,
          driver_cash_pending_paise, physical_counter_cash_paise, lr_reconciliation_id,
          submitted_by, submitted_at, approved_by, approved_at
        ) VALUES (
          $1, $2, 'approved', 2, 4,
          94000, 0, 50000, 0,
          144000, 50000, 20000,
          30000, 94000, $3,
          $4, now(), $5, now()
        ) RETURNING id`,
        [fixtures.cbeDepotId, fixtures.shiftDate, recId, fixtures.operatorId, fixtures.adminId]
      );
      closingId = dc.rows[0].id;
    });

    // Duplicate closing on same (depot_id, shift_date) blocked (23505)
    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query(
            `INSERT INTO daily_closings (
              depot_id, shift_date, status, total_lrs, total_packages,
              paid_cash_paise, paid_upi_paise, to_pay_due_paise, account_credit_paise,
              grand_total_paise, driver_cash_expected_paise, driver_cash_settled_paise,
              driver_cash_pending_paise, physical_counter_cash_paise
            ) VALUES ($1, $2, 'open', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)`,
            [fixtures.cbeDepotId, fixtures.shiftDate]
          );
        }),
      '23505'
    );

    // Period lock blocks live waybill & ledger mutations during 'approved' shift (P0001)
    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query(
            `INSERT INTO waybills (
              depot_id, destination_depot_id, shift_date, original_booking_date,
              lr_prefix, lr_number, origin_label, destination_code, destination_city,
              sender_name, sender_phone, receiver_name, receiver_phone, delivery_mode,
              total_packages, total_weight_kg, pricing_mode,
              base_freight_paise, door_surcharge_paise, stationery_paise, total_freight_paise,
              payment_type, paid_instrument, current_status, created_by
            ) VALUES (
              $1, $2, $3, $3,
              'CBE', 40008, 'CBE-01', 'MYS', 'Mysuru',
              'Locked Shift Test', '9000000099', 'Recv', '9000000098', 'depot',
              1, 10, 'custom_operator',
              30000, 0, 0, 30000,
              'paid', 'cash', 'Booked & Manifested', $4
            )`,
            [fixtures.cbeDepotId, fixtures.mysDepotId, fixtures.shiftDate, fixtures.operatorId]
          );
        }),
      'P0001'
    );

    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query(
            `INSERT INTO ledger_entries (depot_id, shift_date, account_bucket, direction, amount_paise, actor_user_id)
             VALUES ($1, $2, 'paid_cash', 'credit', 10000, $3)`,
            [fixtures.cbeDepotId, fixtures.shiftDate, fixtures.operatorId]
          );
        }),
      'P0001'
    );

    // Reopening without mandatory >= 10 char reason fails (23514)
    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query(
            `UPDATE daily_closings SET status = 'reopened', reopen_reason = 'fix' WHERE id = $1`,
            [closingId]
          );
        }),
      '23514'
    );

    // Owner/Admin reopens closing -> shift unlocks -> correction allowed -> idempotency key enforced
    const mutationUuid = randomUUID();
    await withIsolatedTx(async (tx) => {
      await tx.query(
        `UPDATE daily_closings
         SET status = 'reopened', revision_no = 2, reopened_by = $2, reopened_at = now(),
             reopen_reason = 'Found physical paid cash receipt entered under wrong shift',
             audit_identity_ref = 'audit:own-01'
         WHERE id = $1`,
        [closingId, fixtures.ownerId]
      );

      await tx.query(
        `INSERT INTO daily_closing_events (closing_id, revision_no, action, actor_user_id, audit_identity_ref, reason, snapshot_jsonb)
         VALUES ($1, 2, 'reopened', $2, 'audit:own-01', 'Found physical paid cash receipt entered under wrong shift', '{"grandTotalPaise":144000}'::jsonb)`,
        [closingId, fixtures.ownerId]
      );

      await tx.query(
        `INSERT INTO ledger_entries (depot_id, shift_date, account_bucket, direction, amount_paise, closing_id, reason, actor_user_id)
         VALUES ($1, $2, 'closing_adjustment', 'credit', 5000, $3, 'Post-reopen adjustment', $4)`,
        [fixtures.cbeDepotId, fixtures.shiftDate, closingId, fixtures.ownerId]
      );

      await tx.query(
        `INSERT INTO sync_idempotency_keys (client_mutation_id, user_id, mutation_type, status_code, response_body)
         VALUES ($1, $2, 'create_booking', 201, '{"lrCode":"CBE-40001"}'::jsonb)`,
        [mutationUuid, fixtures.operatorId]
      );
    });

    await expectPgError(
      () =>
        withIsolatedTx(async (tx) => {
          await tx.query(
            `INSERT INTO sync_idempotency_keys (client_mutation_id, user_id, mutation_type, status_code, response_body)
             VALUES ($1, $2, 'create_booking', 201, '{"lrCode":"CBE-40001"}'::jsonb)`,
            [mutationUuid, fixtures.operatorId]
          );
        }),
      '23505'
    );
  });
});
