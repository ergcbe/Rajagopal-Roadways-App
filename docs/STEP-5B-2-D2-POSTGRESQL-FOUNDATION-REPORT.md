# Rajagopal Roadways — Stage 5B.2-D2 PostgreSQL Database Foundation Report

**Project:** Rajagopal Roadways  
**Repository:** `D:\AI-PROJECTS\rajagopal-roadways-app` (`ergcbe/Rajagopal-Roadways-App`)  
**Branch:** `main`  
**Stage:** `5B.2-D2` (PostgreSQL Database Foundation)  
**Database Engine:** Supabase Managed PostgreSQL `17.12` (Project `cbyjeaonfpigfsfklxem`, Region `ap-northeast-1`)  
**Status:** Complete — Ready for MIRA Review & Founder Approval (Stopped before `5B.2-D3`)

---

## 1. Database Setup & Connection Verification

Per the Founder's infrastructure direction to connect Supabase PostgreSQL instead of the broken local Windows PostgreSQL 16 fork service (`postgresql-x64-16`), Stage `5B.2-D2` targeted Supabase project `cbyjeaonfpigfsfklxem` via the Supabase Session Pooler on port `5432` with SSL enabled (`DB_SSL=true`).

- **Driver:** Pure-JavaScript `pg` (`Pool`) — zero native C++ compilation dependencies.
- **Configuration file:** `backend/.env` (created from `backend/.env.example`, excluded from Git via `.gitignore`).
- **Endpoint mode:** `aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres` with `DB_SSL=true`.
- **Health verification:** Fastify `GET /health` and `GET /health/db` confirmed live database connectivity to PostgreSQL `17.12` and IST date tracking (`2026-12-09`) without exposing credentials, passwords, or keys.
- **Isolation guarantee:** Production schema objects reside exclusively in `public`. All destructive DB tests ran strictly inside an ephemeral `test_isolated` schema (`SET LOCAL search_path TO test_isolated, extensions`) which was dropped in `afterAll`, leaving `public` untouched (`public.depots = 5`, `public.booking_counters = 1`, `public.tariff_rules = 5`, `public.waybills = 0`, `public.schema_migrations = 6`).

---

## 2. Migration Files Created & Execution Report

### 2.1 Forward-Only SQL Migrations (`backend/migrations/`)

1. [001_extensions_core_rbac.sql](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/migrations/001_extensions_core_rbac.sql) — Installs `pgcrypto` and `btree_gist` in `extensions`; creates `depots`, `users`, `user_depot_scopes`, `refresh_sessions`, `booking_counters`, and `uq_single_enabled_counter_initial`.
2. [002_lr_books_reconciliation.sql](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/migrations/002_lr_books_reconciliation.sql) — Creates `lr_books` (with GiST non-overlap constraint `ex_lr_books_no_overlap` and `uq_one_active_lr_book_per_counter`), `daily_lr_openings`, `lr_leaf_events`, `physical_lr_reconciliations`, `lr_discrepancy_items`, and `physical_lr_evidence_photos`.
3. [003_waybills_freight_custody.sql](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/migrations/003_waybills_freight_custody.sql) — Creates `ai_voice_transcripts`, `tariff_rules` (`is_advisory_only = TRUE`), `waybills`, `fk_lr_discrepancy_waybill`, `waybill_items`, `waybill_freight_history`, `trips`, `waybill_trip_assignments`, `waybill_delivery_assignment_events`, `waybill_current_delivery`, `parcel_custody_transfers`, `delivery_confirmations`, `waybill_payment_collections`, `delivery_incidents`, `waybill_status_history`, and `logistics_exceptions`.
4. [004_ledger_closings_audit.sql](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/migrations/004_ledger_closings_audit.sql) — Creates `driver_cash_settlements`, `driver_cash_settlement_events`, `daily_closings`, `ledger_entries`, `daily_closing_events`, `audit_logs`, `sync_idempotency_keys`, `migration_batches`, and `migration_record_logs`.
5. [005_triggers_immutability_locks.sql](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/migrations/005_triggers_immutability_locks.sql) — Creates append-only immutability triggers (`11` tables), `fn_guard_lr_book_monotonic`, `fn_assert_lr_reconciliation_before_closing`, period lock functions/triggers (`5` tables), function `search_path` hardening, and PostgREST RLS/privilege lockdown (`anon`, `authenticated` revoked).
6. [006_seed_corridor_reference.sql](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/migrations/006_seed_corridor_reference.sql) — Idempotently seeds the `5` corridor depots (`CBE-01`, `THL`, `CMR`, `NJG`, `MYS`), the single enabled booking counter `CBE-C1`, and `5` optional advisory `tariff_rules`.

### 2.2 Forward-Only Runner & Execution Log (`public`)

- **Runner:** [migrate.ts](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/src/db/migrate.ts) executes `^\d{3}_.*\.sql$` files sequentially inside per-file transactions (`BEGIN ... COMMIT`, rolling back on failure), records SHA-256 checksums in `schema_migrations`, and refuses tampered re-runs.
- **Execution Issue Caught & Resolved Transactionally:** On the initial execution of `005_triggers_immutability_locks.sql`, PostgreSQL rejected `TG_OP` referenced inside `CREATE TRIGGER ... WHEN (...)` (`column "tg_op" does not exist`). The per-migration transaction rolled back `005` cleanly without corrupting `001`–`004`. Moving the `TG_OP` and `record_classification = 'live'` guard into `fn_guard_shift_row_period_lock()` resolved the issue, and re-running `npm run migrate:prod` verified `001`–`004` checksums and applied `005` + `006`.
- **Idempotency Verification:** A second `npm run migrate:prod` execution returned `appliedCount: 0, skippedCount: 6` with matching SHA-256 checksums in `public.schema_migrations`:

| Filename | SHA-256 Checksum | Executed At (UTC) | Status |
|---|---|---|---|
| `001_extensions_core_rbac.sql` | `88e43989f8f5828004faa9db57de2a921649254614640ba065485300a546a10f` | `2026-12-09 10:57:12.980748+00` | Verified / Skipped on re-run |
| `002_lr_books_reconciliation.sql` | `0862f7be539cf604e8099f1476366b87bb7e7377e9490ec109b6e154cf26664c` | `2026-12-09 10:57:14.336271+00` | Verified / Skipped on re-run |
| `003_waybills_freight_custody.sql` | `8b60d592033c2059b34cb69d597d012963d3dac9208e44a8857998c80fa01bec` | `2026-12-09 10:57:15.298355+00` | Verified / Skipped on re-run |
| `004_ledger_closings_audit.sql` | `1dbe98801c5b22fb5184e6aa16d24e65f7167f6c9766a9d4f65a06f0e6927450` | `2026-12-09 10:57:16.247513+00` | Verified / Skipped on re-run |
| `005_triggers_immutability_locks.sql` | `3a36841a229292a2f84b55b665976ebb2f5c48a29859c9cc92a824abebd8bedb` | `2026-12-09 10:58:31.967914+00` | Verified / Skipped on re-run |
| `006_seed_corridor_reference.sql` | `b71fc52f62536262b6e664277f6a241bc62b6e60edbffc34d4b19e8ce4719aab` | `2026-12-09 10:58:33.195049+00` | Verified / Skipped on re-run |

---

## 3. Database Schema Summary (`public`)

Live inspection of `public` via Supabase MCP confirmed:
- **Tables:** `36` (`35` domain/audit/migration tables + `schema_migrations`), all `36` with `rls_enabled = true`.
- **Indexes:** `82` indexes across `public`.
- **Non-internal triggers:** `18` (`11` append-only immutability triggers, `1` monotonic LR guard trigger, `1` LR reconciliation closing gate trigger, and `5` period-lock triggers across `waybills`, `waybill_items`, `waybill_payment_collections`, `driver_cash_settlements`, and `ledger_entries`).
- **Seeded Reference Rows:**
  - `public.depots` (`5`): `CBE-01` (order 1, origin hub), `THL` (2), `CMR` (3), `NJG` (4), `MYS` (5).
  - `public.booking_counters` (`1`): `CBE-C1` (`is_enabled = true`).
  - `public.tariff_rules` (`5`): `THL`, `CMR`, `NJG`, `MYS`, `CONN` (all `is_advisory_only = true`).
  - All operational tables (`waybills`, `users`, `trips`, `daily_closings`, `ledger_entries`, `audit_logs`, etc.) contain `0` rows.

---

## 4. Business-Rule Cross-Check Results

Every table, constraint, and trigger was cross-checked against [STEP-5B-1-SCHEMA-AND-BUSINESS-RULES-SPEC.md](file:///D:/AI-PROJECTS/rajagopal-roadways-app/docs/STEP-5B-1-SCHEMA-AND-BUSINESS-RULES-SPEC.md), [STEP-5B-1-R1-FREIGHT-PRICING-UPDATE-REPORT.md](file:///D:/AI-PROJECTS/rajagopal-roadways-app/docs/STEP-5B-1-R1-FREIGHT-PRICING-UPDATE-REPORT.md), and [STEP-5B-2-SIMPLE-BACKEND-IMPLEMENTATION-PLAN.md](file:///D:/AI-PROJECTS/rajagopal-roadways-app/docs/STEP-5B-2-SIMPLE-BACKEND-IMPLEMENTATION-PLAN.md):

- **Single initial counter & atomic non-reusable LR allocation:** Enforced via `uq_single_enabled_counter_initial`, `ex_lr_books_no_overlap`, `uq_one_active_lr_book_per_counter`, `UNIQUE (lr_prefix, lr_number)`, `lr_leaf_events`, and `trg_lr_books_monotonic`.
- **Physical LR reconciliation gate & evidence preservation:** Enforced via `physical_lr_reconciliations`, `physical_lr_evidence_photos` (append-only, `latest_used_lr_page` + `next_unused_lr_page`), `lr_discrepancy_items`, and `trg_daily_closings_require_lr_reconciliation`.
- **`CBE-40895` protection & QA separation:** `record_classification IN ('live', 'seed', 'qa', 'uncertain')` ensures `CBE-40895` stays `'uncertain'` and excluded from live financial totals until Stage `5B.4` reconciliation.
- **Flexible operator-decided freight & advisory tariffs:** `waybills.pricing_mode` supports `custom_operator`, `ignored_history`, `historical_customer_rate`, `modified_suggestion`, `reference_formula`, and `legacy_preserved`; `tariff_rules.is_advisory_only` is constrained to `TRUE`; optional `owner_consulted` requires `owner_consultation_note` (`>= 5` chars), actor, and timestamp; legacy freight figures (`₹1,450`, `₹820`, `₹2,100`, `₹680`) remain untouched.
- **Integer paise & append-only ledger/audit:** All monetary amounts use `BIGINT` paise with exact total equality checks (`waybills`, `waybill_freight_history`), and `11` history/audit/ledger tables block `UPDATE` and `DELETE` (`SQLSTATE 42501`), requiring compensating `'void_reversal'` ledger entries.
- **Daily closing, pending driver cash, reopening & period locks:** One closing per `(depot_id, shift_date)` (IST `00:00–23:59`); pending driver cash stays tracked separately from counter cash; `'submitted'`/`'approved'` locks `'live'` financial mutations until reopened with mandatory `reopen_reason` (`>= 10` chars) and `daily_closing_events` snapshot history.
- **Delivery assignment, custody & refusal rules:** Separate immutable assignment events (`waybill_delivery_assignment_events`), `parcel_custody_transfers`, `delivery_confirmations`, `waybill_payment_collections`, and `delivery_incidents` (`>= 15`-char explanation for `receiver_refused_parcel`, `receiver_refused_payment`, and `other`).
- **Idempotency & AI transcript-only logging:** `sync_idempotency_keys` enforces unique `client_mutation_id`; `ai_voice_transcripts` enforces `audio_retained = FALSE`.

---

## 5. Automated Test & Build Results

Test runners are separated cleanly via [vitest.config.ts](file:///D:/AI-PROJECTS/rajagopal-roadways-app/vitest.config.ts) (`src/**/*.test.{ts,tsx}`), [backend/vitest.config.ts](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/vitest.config.ts) (`exclude: ['src/**/*.db.test.ts', ...]`), and [backend/vitest.db.config.ts](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/vitest.db.config.ts) (`include: ['src/**/*.db.test.ts']`):

| Suite / Check | Command | Scope / Schema | Result |
|---|---|---|---|
| Frontend Regression Suite | `npm test` (root) | `jsdom`, `localStorage` UI unchanged | `3` files, `10` tests passed |
| Frontend Typecheck & Build | `npm run build` (root) | `tsc -b && vite build` | Passed (`0` errors, `dist/` built in `6.73s`) |
| Backend Unit Tests | `npm test` (`backend/`) | `node`, `db.test.ts` excluded | `5` files, `16` tests passed |
| Backend Typecheck | `npm run typecheck` (`backend/`) | `tsc -p tsconfig.json --noEmit` | Passed (`0` errors) |
| Backend Build | `npm run build` (`backend/`) | `tsc -p tsconfig.json` | Passed (`0` errors) |
| Isolated DB Integration Tests | `npm run test:db` (`backend/`) | Ephemeral `test_isolated` schema on Supabase PG `17.12` | `1` file, `9/9` tests passed (`38.92s`) |

Covered test cases in [schema.db.test.ts](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/src/db/schema.db.test.ts):
1. Migration idempotency and SHA-256 checksum stability (`appliedCount = 0, skippedCount = 6` on re-run).
2. Seed verification (`5` corridor depots, single `CBE-C1` counter, `5` advisory-only tariff rules).
3. Basic `SELECT`, `INSERT`, `UPDATE`, `COMMIT`, and `ROLLBACK` recovery.
4. Rejection of duplicate enabled booking counter (`23505`) and overlapping LR book ranges (`23P01`).
5. Concurrent `SELECT ... FOR UPDATE` LR allocation serialization (`40001`, `40002`) and duplicate LR rejection (`23505`).
6. Non-reuse of `unused_leaf_cancelled` LR leaves (`40003`), mandatory reason length check (`23514`), and monotonic `lr_books.next_number` guard (`P0001`).
7. Flexible operator freight, mandatory `owner_consulted` note validation (`23514`), integer paise arithmetic check (`23514`), preservation of the 4 legacy freight values, and exclusion of `'uncertain'` `CBE-40895` from live revenue totals.
8. Delivery assignment + reassignment history, parcel custody transfer, refusal incident explanation check (`23514`), compensating `'void_reversal'` ledger row, and `42501` rejection of `UPDATE`/`DELETE` on append-only tables.
9. Physical LR Reconciliation + dual photo gate (`P0001`), duplicate `(depot_id, shift_date)` closing block (`23505`), period-lock enforcement during `'approved'` status (`P0001`), mandatory reopen reason (`23514`), shift unlock upon reopening, `sync_idempotency_keys` duplicate rejection (`23505`), and `afterAll` verification that `public` remains untouched.

---

## 6. Rollback & Recovery Verification

- **Row/Statement Rollback:** Verified in `schema.db.test.ts` that throwing mid-transaction after `INSERT INTO users` leaves `0` rows after `ROLLBACK`.
- **Migration Failure Rollback:** Observed directly during D2 execution when `005` failed and rolled back cleanly while preserving committed `001`–`004` checksums.
- **Schema Cleanup:** `test_isolated` was cleanly recreated before tests and dropped in `afterAll`; verified `test_isolated_exists = 0` after the suite finished.

---

## 7. Security, Supabase Advisors & Credential Handling

- **Credential Protection:** `git check-ignore -v backend/.env` confirmed `.gitignore:15:.env`; `backend/.env` is excluded from Git and no password, token, or secret string appears in logs or documentation.
- **PostgREST Lockdown:** Migration `005` enabled RLS and revoked `anon` and `authenticated` privileges on all `36` `public` tables so browser clients cannot bypass Fastify via Supabase Data APIs.
- **Trigger `search_path` Hardening:** Migration `005` pinned `SET search_path = <schema>, extensions, pg_temp` on all `6` trigger functions.
- **Supabase Advisors Check (`cbyjeaonfpigfsfklxem`):**
  - **Security (`get_advisors`):** `0` errors and `0` warnings. One `INFO` notice (`rls_enabled_no_policy` across all `36` tables — [Database Linter 0008](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy)), which is intentional because direct PostgREST access for `anon`/`authenticated` is blocked by default while Fastify connects through the backend PostgreSQL role.
  - **Performance (`get_advisors`):** `0` errors and `0` warnings. Only `INFO` notices (`unindexed_foreign_keys` — [Database Linter 0001](https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys), `105` FK columns; `unused_index` — [Database Linter 0005](https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index), `18` custom indexes unused because operational queries start in Stage `5B.3`).

---

## 8. Git Status & Changed Files

- **Modified tracked files (`git diff --name-only`):** Only [vitest.config.ts](file:///D:/AI-PROJECTS/rajagopal-roadways-app/vitest.config.ts) (`include: ['src/**/*.test.{ts,tsx}']` to prevent root Vitest from scanning `backend/`).
- **React/Frontend application files changed:** None (`src/` and existing browser `localStorage` state are completely untouched).
- **New/untracked Stage 5B.2-D2 artifacts:**
  - `backend/migrations/001_extensions_core_rbac.sql` through `006_seed_corridor_reference.sql`
  - [backend/src/db/migrate.ts](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/src/db/migrate.ts)
  - [backend/src/db/schema.db.test.ts](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/src/db/schema.db.test.ts)
  - [backend/vitest.db.config.ts](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/vitest.db.config.ts)
  - [backend/vitest.config.ts](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/vitest.config.ts)
  - [backend/package.json](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/package.json)
  - [docs/STEP-5B-2-D2-POSTGRESQL-FOUNDATION-REPORT.md](file:///D:/AI-PROJECTS/rajagopal-roadways-app/docs/STEP-5B-2-D2-POSTGRESQL-FOUNDATION-REPORT.md)
- **Git exclusion verified:** `backend/.env` is absent from `git status -uall --short` and matched by `.gitignore:15:.env`.

---

## 9. Unresolved Issues & D2 Completion Recommendation

1. **Local Windows PostgreSQL 16 Fork Error:** The local Windows `postgresql-x64-16` service did not accept connections (`could not fork new process for connection: Bad file descriptor`); superseded cleanly by the Founder-approved Supabase PostgreSQL `17.12` instance.
2. **Pre-Stage `5B.3` Covering FK Indexes (Non-blocking INFO):** Supabase Performance Advisor lists `unindexed_foreign_keys` (`INFO`) on secondary audit/user FK columns. Add targeted covering indexes in Stage `5B.3`–`5B.5` as API query plans are implemented.
3. **Frontend/localStorage & `CBE-40895` Deferred to Stage `5B.4`:** Legacy `localStorage` data and `CBE-40895` reconciliation remain deferred per the approved phased sequence.

**Recommendation:** Stage `5B.2-D2` meets all acceptance criteria and database foundation controls. Recommend **accepting D2** and approving commit/push of D2 deliverables before proceeding to **Stage `5B.2-D3` (Authentication, Roles, Single-Counter LR Allocation API & Audit Trail)**.
