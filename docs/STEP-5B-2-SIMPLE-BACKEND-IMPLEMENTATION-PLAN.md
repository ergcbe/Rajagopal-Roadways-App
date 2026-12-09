# Rajagopal Roadways — Stage 5B.2: Simple Backend Implementation Plan

**Project:** Rajagopal Roadways — Transit Flow  
**Repository:** `D:\AI-PROJECTS\rajagopal-roadways-app` (`https://github.com/ergcbe/Rajagopal-Roadways-App`)  
**Branch:** `main`  
**Target Architecture:** `React Frontend → Fastify Backend API → PostgreSQL Database`  
**Status:** Planning-Only Document (Awaiting Founder Approval Before Stage 5B.2 Implementation)

---

## 1. Architecture Summary & Design Principles

To keep operations reliable, affordable, and maintainable without microservices or unnecessary infrastructure:

- **One Existing Frontend (`src/`):** Keep the existing React 19 + TypeScript 5 + Vite 6 + Tailwind CSS 3.4 UI, EN / தமிழ் / ಕನ್ನಡ i18n, gloved `NumericKeypadDrawer`, `CorridorTracker`, and `AccountsView` CSV/PDF exports intact, wiring them gradually to REST endpoints.
- **One Fastify + TypeScript Monolith (`backend/`):** Single Node.js service handling authentication, role/depot authorization, LR number coordination, flexible freight history, delivery/custody/incident workflows, collections, daily closing, and audit logging.
- **One Central PostgreSQL 16+ Database:** Single relational database implementing the approved Stage 5B.1 schema, integer paise (`BIGINT`) money storage, IST (`00:00–23:59`, `Asia/Kolkata`) operational dates, and database-enforced LR uniqueness, append-only logs, and closing period locks.
- **No Premature Complexity:** No microservices, no Redis/Kafka/Docker Swarm, no native C++ addons likely to hit Windows Application Control blocks (preferring pure-JS `pg` + Node built-in `crypto.scrypt`), no compulsory fixed tariffs, and no mandatory digital Owner approval for routine bookings.
- **Deferred Work Strictly Preserved by Boundary:**
  - **Stage 5B.4 (Migration):** `localStorage['rajagopal_roadways_state_v1']`, `CBE-40895` (`'uncertain'`), and the four legacy seed freight values (`₹1,450`, `₹820`, `₹2,100`, `₹680`) remain untouched and preserved until Stage 5B.4 reconciliation.
  - **Stage 5B.6 (Offline Outbox):** IndexedDB queuing and offline replay are intentionally deferred to Stage 5B.6; Stage 5B.2 prepares idempotent `client_mutation_id` fields so offline replay drops in cleanly without schema churn.

---

## 2. Backend Module Plan (Fastify + TypeScript)

| Module | Responsibilities & Endpoints | Core Rules Enforced |
|---|---|---|
| **Auth & Sessions** (`modules/auth/`) | `POST /api/v1/auth/login`, `/refresh`, `/logout`, `GET /api/v1/auth/me` | Individual employee login (`employee_code` + `crypto.scrypt` password), short-lived JWT access token (`15m`), rotated HTTP-only refresh cookie (`refresh_sessions`), lockout on repeated failures. |
| **RBAC & Projections** (`plugins/rbac.ts`) | Role, depot, trip & assignee middleware | Enforces 5 roles (`owner`, `admin`, `booking_operator`, `delivering_operator`, `driver`), `user_depot_scopes`, `trips.driver_user_id`, and `waybill_current_delivery`. Strips company financial totals for non-`owner`/`admin` roles. |
| **LR Book & Opening** (`modules/lr/`) | `GET /api/v1/lr/current`, `POST /api/v1/lr/open-day`, `POST /api/v1/lr/leaf-events`, admin book CRUD | Single enabled counter `CBE-C1` (`40001–45000`); automatic daily LR continuation (`daily_lr_openings`); records `unused_leaf_cancelled`, `spoiled_leaf`, and `skipped_leaf` (`>= 10`-char reason); never reuses numbers. |
| **Bookings & Flexible Freight** (`modules/waybills/`, `modules/freight/`) | `GET /api/v1/freight/history`, `POST /api/v1/waybills`, `GET /api/v1/waybills`, `POST /api/v1/waybills/:id/void` | Surfaces historical customer/parcel/destination rates + optional `tariff_rules` suggestion strictly as advisory; operator submits final `base_freight_paise` + `pricing_mode` + optional `owner_consulted` note; locks historical freight; appends `waybill_freight_history` and `ledger_entries`. |
| **Trips, Custody, Delivery & Incidents** (`modules/trips/`, `modules/delivery/`) | Trip list/assign, delivery assignee reassignment, custody transfer ack, delivery confirmation, failed delivery/refusal incidents | Booking-time assignment; immutable reassignment revoking previous assignee access; custody handover separate from payment/LR; delivery confirmation independent of `To-Pay` settlement; 7 failed-delivery reasons with `>= 15`-char explanation on refusals/`other` + timestamp + hardware GPS. |
| **Collections & Daily Closing** (`modules/collections/`, `modules/lr-reconciliation/`, `modules/closings/`) | `POST /waybills/:id/collections`, `POST /lr-reconciliation`, `POST /lr-reconciliation/:id/photos`, `POST /closings/submit|approve|reopen|reapprove`, driver settlements | Derived expected `To-Pay` per trip; pending driver cash allowed at closing and carried forward cleanly (`driver_cash_pending_paise`, excluded from counter deposits); EOD photo reconciliation gate; `owner`/`admin` closing approval & mandatory-reason reopening + reapproval. |
| **Audit History** (`plugins/audit.ts`) | Shared transaction helper + `GET /api/v1/audit-logs` (`owner`/`admin` only) | Writes immutable `audit_logs` (`actor_user_id`, `actor_role`, `depot_id`, `action`, `entity_type`, `entity_id`, `before_state`, `after_state`, `reason`, `audit_identity_ref`) inside the same DB transaction as every write. |

---

## 3. PostgreSQL Schema Implementation Scope

One central PostgreSQL 16+ database organized cleanly into 6 forward-only SQL migrations (`backend/migrations/`):

1. `001_extensions_core_rbac.sql` — `pgcrypto`, `btree_gist`, `depots`, `users`, `user_depot_scopes`, `refresh_sessions`, `booking_counters` (`uq_single_enabled_counter_initial`).
2. `002_lr_books_reconciliation.sql` — `lr_books` (`ex_lr_books_no_overlap`, `uq_one_active_lr_book_per_counter`), `daily_lr_openings`, `lr_leaf_events`, `physical_lr_reconciliations`, `lr_discrepancy_items`, `physical_lr_evidence_photos`.
3. `003_waybills_freight_custody.sql` — `tariff_rules` (`is_advisory_only = TRUE`), `waybills` (`UNIQUE(lr_prefix, lr_number)`, flexible `pricing_mode`, optional `owner_consulted`, `record_classification`, `record_source`), `waybill_items`, `waybill_freight_history`, `trips`, `waybill_trip_assignments`, `waybill_delivery_assignment_events`, `waybill_current_delivery`, `parcel_custody_transfers`, `delivery_confirmations`, `waybill_payment_collections`, `delivery_incidents`, `waybill_status_history`, `logistics_exceptions`.
4. `004_ledger_closings_audit.sql` — `driver_cash_settlements`, `driver_cash_settlement_events`, `ledger_entries`, `daily_closings` (`UNIQUE(depot_id, shift_date)`), `daily_closing_events`, `audit_logs`, `sync_idempotency_keys`, `migration_batches`, `migration_record_logs`.
5. `005_triggers_immutability_locks.sql` — `fn_reject_mutation_on_append_only` across audit/ledger/history/custody/incident/freight/photo tables, `trg_lr_books_monotonic`, `trg_daily_closings_require_lr_reconciliation`, and `fn_assert_shift_unlocked` period locks.
6. `006_seed_corridor_reference.sql` — Idempotent seed (`ON CONFLICT DO NOTHING`) for corridor depots (`CBE-01`, `THL`, `CMR`, `NJG`, `MYS`), single enabled counter `CBE-C1`, optional reference `tariff_rules` matching `DESTINATION_OPTIONS`, and initial `owner`/`admin` bootstrap account placeholder (passwords set securely at deploy, never committed).

*(Note: `ai_voice_transcripts` table can be included in `004` or added cleanly right before Stage 5B.6 AI activation so zero unused AI infrastructure runs prematurely in 5B.2.)*

---

## 4. LR Number Workflow Plan (`CBE-C1`)

1. **Shift Opening (`daily_lr_openings`):** When the Booking Operator opens the New Booking screen for today's IST date (`00:00–23:59 IST`), the frontend calls `GET /api/v1/lr/current` (and initializes `daily_lr_openings` once per IST day if not yet opened), continuing automatically at `previous_closing_lr + 1`.
2. **Coordinated Display & Confirmation:** `NewBookingView` displays the server-returned next verified LR (`CBE-40895` or physical book position verified at cutover). Operator visually confirms it matches the red-seal leaf on the physical pad.
3. **Physical Exception Handling Before Booking:** If a physical leaf was cancelled unused, spoiled (ink/tear), or skipped in the physical book, the operator clicks **"Mark Leaf Cancelled / Spoiled / Skipped"** (providing mandatory `>= 10`-char reason -> `POST /api/v1/lr/leaf-events`), advancing `lr_books.next_number` monotonically (`trg_lr_books_monotonic`) without creating revenue or reusing that number.
4. **Atomic Booking Save:** `POST /api/v1/waybills` locks `lr_books` (`FOR UPDATE`), verifies the confirmed `lr_number` is `>= next_number` and within `40001–45000`, inserts `waybills` + `lr_leaf_events ('issued')`, advances `next_number`, and returns the authoritative committed LR + updated next number. Concurrent or stale LR requests return `409 Conflict` with the refreshed next available LR.
5. **EOD Photo Reconciliation:** At end of shift, counter staff uploads photos of the `latest_used_lr_page` and `next_unused_lr_page` alongside last/next numbers (`POST /api/v1/lr-reconciliation`), gating Daily Closing submission unless an Owner/Admin authorizes an explicit exception.

---

## 5. Gradual Frontend Integration & Deferred Offline/Migration Boundaries

1. **Zero UI Redesign:** Preserve `Header`, `BottomNav`, `DashboardView`, `NewBookingView`, `TrackLrView`, `TripsView`, `CorridorTracker`, `AccountsView`, `NumericKeypadDrawer`, `WaybillReceiptModal`, and EN/TA/KN translations cleanly.
2. **Incremental Integration Pattern:**
   - Phase `vite.config.ts` `/api` dev proxy and `src/api/client.ts` wrapper behind a clean data adapter in `App.tsx`.
   - Add a minimal, accessible login card (`LoginView`) styled with the existing Royal Transport Blue Tailwind tokens, and dynamically show/hide financial totals and tabs (`Accounts`) based on user `role` (`owner`/`admin` vs operators/drivers).
   - Remove the buggy prototype `isInitialTwoItems` (`₹850`) override in `NewBookingView.tsx:143-152`, turn base calculation into a non-blocking advisory suggestion alongside live `GET /api/v1/freight/history` customer suggestions, add an optional **"Owner consulted orally (note)"** checkbox/input, and submit operator-decided freight cleanly.
   - Keep existing `computeShiftTotals` and `dailyClosing.ts` CSV/PDF builders working against backend shift summary DTOs.
3. **Future Offline Readiness (Stage 5B.6):** All backend write endpoints accept `client_mutation_id` (`UUID v4`) stored in `sync_idempotency_keys`, so Stage 5B.6 can later layer IndexedDB (`idb` / `Dexie`) outbox queueing + automatic replay cleanly onto `src/api/client.ts` without backend rewrites.
4. **Data Protection & Migration Preservation (Stage 5B.4):** Connecting Fastify in 5B.2 **will not delete or overwrite** `localStorage['rajagopal_roadways_state_v1']`. Until Stage 5B.4 reconciles local browser data (`CBE-40895` kept `'uncertain'`; four legacy freight amounts `₹1,450`, `₹820`, `₹2,100`, `₹680` preserved verbatim under `'legacy_preserved'`), browser data remains safely readable on the client.

---

## 6. Hosting, Backup & Cost Recommendation

Keep hosting ultra-simple, low-cost, vendor-portable, and hosted in/near India (`ap-south-1` Mumbai / Bengaluru / Chennai edge) so NH-209 latency stays low:

| Component | Recommended Option | Est. Monthly Cost | Why Suitable & Portable |
|---|---|---|---|
| **React Static Frontend** | **Cloudflare Pages** (connected to GitHub `main`) | **\$0 / mo** | Free CDN, automatic TLS, instant rollback, global + Indian edge POPs; talks to Fastify via HTTPS API URL (or custom subdomain). |
| **Fastify API Server** | **Railway** or **Render Web Service** (Starter `512 MB` Node 20 container, Singapore/nearest region) or **DigitalOcean App Platform (`blr1`)** | **\$5 – \$12 / mo** | Zero server maintenance, auto-deploy, standard Node process (`npm start`), easily portable to any Docker host or local hub server if needed later. |
| **PostgreSQL 16 Database** | **Supabase (Standard Postgres in Mumbai `ap-south-1`)** OR **DigitalOcean Managed Postgres (`blr1`)** | **\$0 – \$25 / mo** *(Free dev / \$15–\$25 prod)* | Standard PostgreSQL 16 connection string (`DATABASE_URL` + SSL); use **only** as pure Postgres DB (not BaaS RLS lock-in) so migrating to any Postgres host takes 1 `pg_restore`. Automated daily backups included on paid tier (PITR available on Pro/Managed). |
| **EOD LR Photo Storage** | **Cloudflare R2** (S3-compatible API) | **\$0 / mo** *(10 GB free, \$0 egress)* | Stores `latest_used_lr_page` / `next_unused_lr_page` / refusal photos safely outside PostgreSQL with immutable object naming + SHA-256 checksums. |
| **Off-Site Logical Backups** | Daily scheduled `pg_dump -Fc` job -> encrypted archive uploaded to **Cloudflare R2** | **< \$1 / mo** | Independent safety net even if managed DB tier lapses; weekly/monthly restore verification against local Docker Postgres (`pg_restore` + row-count/ledger sum check). |

**Total Estimated Production Cost:** **~\$20 – \$38 / month** (`~\₹1,700 – \₹3,200 / month`; **\$0–\$7 / month** during Stage 5B.2 development/staging), with zero vendor lock-in.

---

## 7. Phased Implementation Sequence (Small, Independently Testable Deliverables)

### Deliverable `5B.2-D1`: Backend Workspace, Config Validation, Pure-JS Postgres Pool & Healthcheck
- **Complexity:** Small (`S`)
- **Dependencies:** None (Stage 5B.1 approval only)
- **Files to Create / Modify:**
  - Create: `backend/package.json` (`fastify`, `@fastify/cookie`, `@fastify/cors`, `pg`, `zod`, `dotenv`, dev: `typescript`, `tsx`, `vitest`, `@types/pg`, `@types/node`), `backend/tsconfig.json`, `backend/.env.example`, `backend/src/config/env.ts`, `backend/src/db/pool.ts`, `backend/src/utils/istDate.ts`, `backend/src/utils/money.ts`, `backend/src/server.ts`, `backend/src/server.test.ts`.
  - Modify: `.gitignore` (ignore `backend/dist/` if needed; verify `.env*` already ignored).
- **Expected Functionality:** Bootable Fastify HTTP server reading validated env config, connecting cleanly to PostgreSQL via pure-JS `pg.Pool`, exposing `GET /api/v1/health` (DB ping + IST clock check), with `withTransaction(fn)` helper.
- **Test Cases:** Env validation failure tests; `istDate` `00:00–23:59 IST` edge cases (`23:59:59 IST` vs `00:00:01 IST`); integer paise rounding/validation tests; `/api/v1/health` mocked & DB-backed integration test.
- **Acceptance Criteria:** `npm run build` and `npm test` pass in both root and `backend/`; zero native `.node` addon build failures on Windows.
- **Risks:** Windows Application Control blocking native dependencies -> mitigated by pure-JS `pg` + Node built-in `crypto`.

### Deliverable `5B.2-D2`: PostgreSQL Migrations & Core Database Constraints/Triggers
- **Complexity:** Medium (`M`)
- **Dependencies:** `5B.2-D1`
- **Files to Create:**
  - Create: `backend/migrations/001_extensions_core_rbac.sql` through `006_seed_corridor_reference.sql`, `backend/src/db/migrate.ts` (minimal forward-only SQL runner tracking `schema_migrations`), `backend/src/db/migrations.test.ts`.
- **Expected Functionality:** Applies Stage 5B.1 schema cleanly on empty Postgres 16 DB: single-counter index, `btree_gist` non-overlap LR ranges, triggers for append-only logs, monotonic `lr_books.next_number`, EOD LR reconciliation gate, and shift period locks; seeds 5 corridor depots + `CBE-C1` + advisory `tariff_rules`.
- **Test Cases:** Integration tests verifying: duplicate `(lr_prefix, lr_number)` rejected (`23505`), overlapping LR book ranges rejected (`23P01`), backward `next_number` rejected, updating/deleting `audit_logs` or `ledger_entries` fails (`42501`), editing closed shift waybills fails (`P0001`), and `owner_consulted = TRUE` without note fails (`23514`).
- **Acceptance Criteria:** Fresh DB migration + idempotent seed run twice cleanly; all constraint & trigger tests pass.
- **Risks:** Migration ordering errors around circular FK (`lr_discrepancy_items` -> `waybills`, `ledger_entries` -> `daily_closings`) -> handled explicitly via `ALTER TABLE ... ADD CONSTRAINT` as designed in Stage 5B.1.

### Deliverable `5B.2-D3`: Authentication, 5-Role & Scope Authorization + Immutable Audit Plugin
- **Complexity:** Medium (`M`)
- **Dependencies:** `5B.2-D1`, `5B.2-D2`
- **Files to Create:**
  - Create: `backend/src/plugins/auth.ts`, `backend/src/plugins/rbac.ts`, `backend/src/plugins/audit.ts`, `backend/src/plugins/idempotency.ts`, `backend/src/modules/auth/routes.ts`, `backend/src/modules/admin/users.routes.ts`, `backend/src/modules/auth/auth.test.ts`.
- **Expected Functionality:** Individual login (`employee_code` + password via `crypto.scryptSync` + `timingSafeEqual`), JWT access tokens, rotated HTTP-only refresh cookies (`refresh_sessions`), brute-force lockout (`failed_attempts`), admin user creation + `user_depot_scopes`, and `writeAuditLog(tx, ...)` helper.
- **Test Cases:** Login success/failure + lockout after N attempts; token refresh & revocation on logout; `401` on expired/missing token; `403` when `booking_operator`, `delivering_operator`, or `driver` requests owner financial/admin routes; `audit_logs` populated cleanly on user create/disable.
- **Acceptance Criteria:** All 5 roles authenticate cleanly with depot/trip claims; zero unauthenticated mutations possible.
- **Risks:** Clock/cookie domain mismatch between Vite `5173` and Fastify `3001` -> mitigated by SameSite/Lax cookie behind Vite `/api` proxy.

### Deliverable `5B.2-D4`: Single-Counter LR Book Management, Daily Opening & Leaf Events (`CBE-C1`)
- **Complexity:** Small-Medium (`S–M`)
- **Dependencies:** `5B.2-D3`
- **Files to Create:**
  - Create: `backend/src/modules/lr/service.ts`, `backend/src/modules/lr/routes.ts`, `backend/src/modules/lr/lr.test.ts`.
- **Expected Functionality:** Admin setup/verification of active LR book (`CBE` `40001–45000` on `CBE-C1`); automatic IST daily continuation (`GET /api/v1/lr/current` / `POST /api/v1/lr/open-day`); recording `unused_leaf_cancelled`, `spoiled_leaf`, and `skipped_leaf` (`>= 10`-char reason) advancing `next_number` monotonically.
- **Test Cases:** Auto-continuation across IST day rollover (`shift_date` + 1); rejecting `opening_lr_number` rewind; rejecting `< 10`-char skip/cancel reason; concurrent `POST` leaf events cannot allocate or skip the same LR number.
- **Acceptance Criteria:** Operators see authoritative next LR number for `CBE-C1` and cannot reuse cancelled/skipped numbers.
- **Risks:** Concurrent requests racing on first opening of the day -> prevented via `INSERT ... ON CONFLICT (counter_id, shift_date) DO NOTHING` + `FOR UPDATE`.

### Deliverable `5B.2-D5`: Bookings, Flexible Freight Pricing & Customer Freight History API
- **Complexity:** Medium-Large (`M–L`)
- **Dependencies:** `5B.2-D3`, `5B.2-D4`
- **Files to Create:**
  - Create: `backend/src/modules/freight/service.ts`, `backend/src/modules/freight/routes.ts`, `backend/src/modules/waybills/service.ts`, `backend/src/modules/waybills/routes.ts`, `backend/src/modules/waybills/waybills.test.ts`.
- **Expected Functionality:**
  - `GET /api/v1/freight/history` returns advisory past rates filtered by customer phone/name, destination, delivery mode, and parcel specs + optional `tariff_rules` estimate.
  - `POST /api/v1/waybills` validates LR leaf atomically (`FOR UPDATE`), accepts Booking Operator's decided `base_freight_paise`, `door_surcharge_paise`, `stationery_paise`, `pricing_mode`, optional `reference_waybill_id` / `owner_consulted` note, creates `waybill_items`, initial `waybill_delivery_assignment_events` + `waybill_current_delivery`, `waybill_freight_history`, `waybill_status_history`, `waybill_payment_collections` (if `'paid'`), `ledger_entries`, and `audit_logs`.
  - `POST /api/v1/waybills/:id/void` (`owner`/`admin` only) reverses ledger & voids booking with `>= 10`-char reason.
- **Test Cases:** Booking succeeds with completely custom operator freight (`ignored_history`) with zero Owner approval required; booking succeeds with `historical_customer_rate` and optional `owner_consulted` note; `owner_consulted = TRUE` without note fails (`400`); concurrent duplicate LR booking returns `409 Conflict` cleanly; `idempotency` replay with same `client_mutation_id` returns original `201`; future `tariff_rules` edit never alters saved waybill freight; non-`owner`/`admin` listing receives redacted totals where applicable.
- **Acceptance Criteria:** End-to-end atomic booking, flexible freight, void reversal, and `idempotency` suites pass 100%.
- **Risks:** Calculating `shift_date` mismatch near `23:59 IST` -> compute once from server `now()` in `Asia/Kolkata` inside the booking transaction.

### Deliverable `5B.2-D6`: Trips, Reassignment, Custody Transfers, Delivery Confirmation, Payments & Refusals
- **Complexity:** Large (`L`)
- **Dependencies:** `5B.2-D5`
- **Files to Create:**
  - Create: `backend/src/modules/trips/routes.ts`, `backend/src/modules/delivery/routes.ts`, `backend/src/modules/collections/routes.ts`, `backend/src/modules/delivery/delivery.test.ts`.
- **Expected Functionality:**
  - Trips CRUD & manifest load (`waybill_trip_assignments`, updating trip `loadedPackages` from real linked items and deriving expected `To-Pay` cash).
  - Delivery responsibility reassignment (`waybill_delivery_assignment_events` + updating `waybill_current_delivery`) immediately revoking old assignee access.
  - Separate `parcel_custody_transfers` with receiving employee acknowledgment (`pending_ack` -> `acknowledged`).
  - Independent `POST /waybills/:id/confirm-delivery` (does NOT mark payment settled) and `POST /waybills/:id/collections` (does NOT mark delivery confirmed; rejects overpayment).
  - `POST /waybills/:id/incidents` supporting all 7 failed delivery reasons, enforcing `>= 15`-char explanation on `receiver_refused_parcel`, `receiver_refused_payment`, and `other`, recording timestamp + optional hardware GPS, leaving `delivery_confirmed = FALSE` and outstanding balance intact.
- **Test Cases:** Previous assignee gets `403` after reassignment; delivery confirmation keeps `payment_settled = FALSE` on `to-pay` LR; partial/full payment collection keeps `delivery_confirmed = FALSE`; refusal without explanation returns `400`; custody transfer never changes freight or collections.
- **Acceptance Criteria:** Full multi-role shipment lifecycle (CBE booking -> driver custody -> CMR depot ack -> delivery attempt refusal -> confirmed delivery -> delayed To-Pay collection) passes tests.
- **Risks:** Scope leakage on `Track LR` / `Trips` for `delivering_operator` and `driver` -> enforce SQL `WHERE` filters in query layer and test explicitly per role.

### Deliverable `5B.2-D7`: EOD Physical LR Reconciliation, Driver Cash Carry-Forward & Daily Closing
- **Complexity:** Medium-Large (`M–L`)
- **Dependencies:** `5B.2-D4`, `5B.2-D5`, `5B.2-D6`
- **Files to Create:**
  - Create: `backend/src/modules/lr-reconciliation/routes.ts` (+ R2/storage signed-URL helper `utils/photoStorage.ts`), `backend/src/modules/closings/service.ts`, `backend/src/modules/closings/routes.ts`, `backend/src/modules/closings/closings.test.ts`.
- **Expected Functionality:**
  - EOD physical LR reconciliation (`latest_used_lr_page` + `next_unused_lr_page` photos with SHA-256 + `audit_identity_ref`), mismatch discrepancy queue (`lr_discrepancy_items`), already-used physical LR referral & Admin historical insert (`record_source = 'physical_book_reconciliation'`), closing exception authorization keeping `discrepancy_status = 'open_discrepancy'`.
  - Driver cash settlement (`driver_cash_settlements` + events) with carry-forward across IST shifts without including unsettled cash in counter cash deposited.
  - `GET /api/v1/closings/summary`, `POST /api/v1/closings/submit`, `/approve`, `/reopen` (`owner` or `admin`, `>= 10`-char reason, preserving `daily_closing_events` snapshots), `/reapprove`, enforcing period lock (`fn_assert_shift_unlocked`) and restricting all endpoints strictly to `owner`/`admin`.
- **Test Cases:** Closing blocked (`400`/`409`) without EOD reconciliation photos unless exception authorized; exception keeps `lr_discrepancy_items` open; pending driver cash carries forward cleanly and is excluded from counter `paidCash` deposit; editing closed-shift waybill returns period-lock error; reopened closing requires reapproval; `booking_operator` gets `403` on all closing/ledger endpoints.
- **Acceptance Criteria:** All closing, LR reconciliation, pending cash, reopen/reapprove, and period-lock tests pass.
- **Risks:** Multipart photo handling & local dev without cloud R2 credentials -> abstract `PhotoStorageAdapter` (Cloudflare R2 S3 adapter in prod, local disk temp adapter strictly for local dev/test).

### Deliverable `5B.2-D8`: Gradual Frontend Auth Shell & API Wiring (Zero UI Redesign)
- **Complexity:** Large (`L`)
- **Dependencies:** `5B.2-D1` through `5B.2-D7`
- **Files to Create / Modify (When Implementation Begins):**
  - Modify: `vite.config.ts` (add `/api` proxy to `http://localhost:3001`), `src/App.tsx`, `src/components/Header.tsx`, `src/components/BottomNav.tsx`, `src/components/DashboardView.tsx`, `src/components/NewBookingView.tsx`, `src/components/TrackLrView.tsx`, `src/components/TripsView.tsx`, `src/components/AccountsView.tsx`, `src/i18n/translations.ts`.
  - Create: `src/api/client.ts`, `src/components/LoginView.tsx`, frontend API integration tests (MSW/mocked `fetch`) alongside preserving existing unit/regression suites.
- **Expected Functionality:** Minimal login screen, session restore via `/auth/me`, role-based UI visibility (hiding company revenue & Accounts tab from non-`owner`/`admin`), `NewBookingView` wired to `GET /lr/current`, `GET /freight/history`, optional Owner consultation note, and `POST /waybills`; `AccountsView` wired to real EOD LR reconciliation upload + `/closings/*` while keeping CSV/PDF exports functioning. Keeps existing `localStorage['rajagopal_roadways_state_v1']` untouched for Stage 5B.4 migration review!
- **Test Cases:** Role-scoped rendering tests (`owner` sees Accounts & revenue totals; `booking_operator` & `driver` see redacted views); flexible freight input & consultation note submission; existing regression tests (`dailyClosing.test.ts`, `AccountsView.test.tsx`, `App.regression.test.tsx`) kept passing.
- **Acceptance Criteria:** Full React -> Fastify -> PostgreSQL flow works end-to-end across desktop/mobile and EN/TA/KN; `localStorage['rajagopal_roadways_state_v1']` preserved untouched; `npm test` and `npm run build` pass.
- **Risks:** Breaking offline/test fixtures during `App.tsx` refactoring -> keep fallback/service interface cleanly separable from UI presentation components.

---

## 8. Estimated Complexity & Critical Risks

### 8.1 Estimated Complexity Summary

| Deliverable | Complexity | Primary Effort Drivers |
|---|---|---|
| `5B.2-D1` Backend Bootstrap & DB Pool | **Small** | Env validation, pure-JS `pg` setup, IST/paise helpers |
| `5B.2-D2` PostgreSQL Migrations & Triggers | **Medium** | `btree_gist` range exclusion, append-only & period-lock triggers |
| `5B.2-D3` Auth, 5 Roles, RBAC & Audit | **Medium** | `scrypt` hashing, rotated refresh sessions, role/scope/assignee guards |
| `5B.2-D4` LR Book & Daily Opening (`CBE-C1`) | **Small–Medium** | Monotonic sequence, `FOR UPDATE`, cancelled/skipped leaf logging |
| `5B.2-D5` Bookings & Flexible Freight API | **Medium–Large** | Customer/parcel history suggestions, operator freedom, void reversal |
| `5B.2-D6` Trips, Custody, POD/Payment & Refusals | **Large** | Reassignment access revocation, separate custody/POD/payment, 7 refusal workflows |
| `5B.2-D7` EOD LR Reconciliation & Daily Closing | **Medium–Large** | Photo evidence metadata, unresolved discrepancies, pending cash carry-forward, reopen/reapprove |
| `5B.2-D8` Gradual Frontend API Wiring | **Large** | Role-aware UI redaction, async error states, preserving existing Vitest suite & `localStorage` |

### 8.2 Key Delivery Risks & Controls
1. **Windows Application Control Blocking Native Addons:** Avoid native Node bindings in `backend/package.json`; test `backend/` build & Vitest in the actual Windows environment immediately in `5B.2-D1`.
2. **Accidental Financial Lock-In or Overwrite:** Enforce flexible operator freight without rate caps and keep `is_advisory_only = TRUE` in SQL + UI tests.
3. **Accidental `localStorage` or `CBE-40895` Loss:** Zero migration/wipe code runs in Stage 5B.2; `rajagopal_roadways_state_v1` stays read-only until Stage 5B.4.
4. **Scope Creep Into Offline Sync / AI / Microservices:** Strictly defer IndexedDB outbox (`5B.6`), cloud AI voice proxy (`5B.6`), and automated backup drills (`5B.7`) to their dedicated stages while designing clean integration seams (`client_mutation_id`, `PhotoStorageAdapter`).

---

## 9. Planning-Only Compliance Verification

- Zero application files (`src/`, `package.json`, configs), zero databases, zero cloud services, and zero `localStorage` records were created or modified.
- Ready for **Founder Review & Approval** before executing `5B.2-D1`.
