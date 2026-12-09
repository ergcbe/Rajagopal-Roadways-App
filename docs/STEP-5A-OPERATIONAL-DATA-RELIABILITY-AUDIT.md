# Rajagopal Roadways – Step 5A: Operational Data Reliability Technical Audit

**Audit Date:** 2026-12-09  
**Application Scope:** `D:\AI-PROJECTS\rajagopal-roadways-app` (`https://github.com/ergcbe/Rajagopal-Roadways-App`, `main`)  
**Mode:** Read-Only Technical Audit (zero application files modified, deleted, refactored, or installed)

---

## 1. Current Architecture

Rajagopal Roadways ("Transit Flow") is a client-only Single-Page Application (SPA) built with **React 19**, **TypeScript 5.7**, **Vite 6.0**, and **Tailwind CSS 3.4** (`package.json:13-36`, `vite.config.ts:1-6`).

- **Runtime Topology:** Pure browser execution (`index.html`, `src/main.tsx`, `src/App.tsx`). There is **no backend server**, **no REST/GraphQL API**, **no database**, **no authentication/session provider**, and **no Service Worker / IndexedDB layer**.
- **State Ownership (`src/App.tsx:53-124`):** All operational state (`waybills`, `exceptions`, `trips`, `activeTab`, `isOnline`, `highlightedPlate`, `receiptWaybill`, `toast`) lives in React component state inside `App`.
- **Simulated Network & Identity:**
  - Online/offline status (`isOnline` at `src/App.tsx:57`) is a manual boolean toggle in `Header` (`src/components/Header.tsx:70-87`) used to test `synced: false` queuing behavior. There are no `window` `online`/`offline` listeners or network sync endpoints (`handleSyncQueued` at `src/App.tsx:96-99` simply flips `w.synced = true` in memory).
  - Operator identity (`R. Rajesh (Supervisor CBE-08)` / `RR`) and origin hub (`Depot CBE-01`) are hardcoded in `src/components/Header.tsx:90-95`, `src/components/NewBookingView.tsx:292-297`, and `src/utils/dailyClosing.ts:144-145, 268`.
- **Static Reference & Baseline Constants (`src/data/initialData.ts`):**
  - `DESTINATION_OPTIONS` (`lines 13-19`), `FREQUENT_SENDERS` (`lines 21-25`), `INITIAL_DEPOTS` (`lines 187-230`), and `BASELINE_SHIFT` (`lines 275-291`) are compiled TypeScript constants. `INITIAL_DEPOTS` and `BASELINE_SHIFT` cannot be edited through any UI workflow.

---

## 2. Existing Data Flow

### 2.1 Storage Keys & Persistence Scope
Only two browser `localStorage` keys exist in the entire application:

| Storage Key | Location | Schema / Values | Loaded When | Saved When |
|---|---|---|---|---|
| `rajagopal_roadways_state_v1` | `src/App.tsx:26, 34-51, 65-74` | `PersistedState` (`{ waybills, exceptions, trips }`) | Once on `App` initial mount via `loadInitialState()` | On every change to `waybills`, `exceptions`, or `trips` via `useEffect` |
| `rajagopal_roadways_lang_v1` | `src/i18n/I18nContext.tsx:4, 14-36` | `'en' \| 'ta' \| 'kn'` | Once on `I18nProvider` initial mount via `loadInitialLocale()` | On every `locale` change via `useEffect` |

### 2.2 Load, Mutation, and Persistence Lifecycle
1. **Initialization (`src/App.tsx:34-55`):**
   - `loadInitialState()` calls `localStorage.getItem('rajagopal_roadways_state_v1')`.
   - If `raw` exists, `JSON.parse(raw)` is checked only for `Array.isArray(parsed.waybills) && Array.isArray(parsed.exceptions) && Array.isArray(parsed.trips)`. No schema versioning, field validation, or per-record sanitization is performed.
   - On missing key, invalid JSON, or `localStorage` access failure, it silently falls back to `{ waybills: INITIAL_WAYBILLS, exceptions: INITIAL_EXCEPTIONS, trips: INITIAL_TRIPS }`.
2. **Booking Creation (`src/components/NewBookingView.tsx:195-267`, `src/App.tsx:86-94`):**
   - `defaultLr` computes the next unused 5-digit LR starting from `40895` by scanning `existingLrNumbers` (`NewBookingView.tsx:94-100`).
   - Validation runs client-side (`isValidSeries`: `40001..45000`, `isDuplicateLr`: checks local `waybills` only, `items.length > 0`, 12-digit E-Way bill check if attached).
   - `buildWaybillObject()` generates `id: "wb-${cleanLr}-${Date.now()}"` (`line 204`) and sets `synced: isOnline` (`line 234`).
   - `handleSaveBooking()` prepends the new `Waybill` to `waybills`, triggers `WaybillReceiptModal`, and `App`'s `useEffect` serializes the entire `{ waybills, exceptions, trips }` blob into `localStorage`.
3. **Status, Exception, and Handover Mutations (`src/App.tsx:96-118`):**
   - `handleUpdateWaybillStatus()` (`TrackLrView.tsx:167` -> `App.tsx:108-111`) only supports setting `status` to `'Delivered'`.
   - `handleResolveException()` (`DashboardView.tsx:101-105` -> `App.tsx:101-106`) sets `resolved: true` and `resolutionNote` without creating any accounting/ledger adjustment.
   - `handleAcknowledgeHandover()` (`TripsView.tsx:147` / `AccountsView.tsx:145` -> `App.tsx:113-118`) sets `trip.reconciled = true` without recording collected amount, variance, operator, or timestamp.
4. **Persistence Across Refreshes & Restarts:**
   - **Persists across page refreshes and browser restarts (same device, origin, and browser profile):** `waybills`, `exceptions`, `trips`, and selected `locale`.
   - **Lost on tab switch, page refresh, or browser restart:**
     - `closingSubmitted` in `AccountsView` (`src/components/AccountsView.tsx:33`) is local component state; switching to another tab unmounts `AccountsView` (`src/App.tsx:194`) and immediately resets `closingSubmitted` back to `false`!
     - `isOnline` (`src/App.tsx:57`) resets to `true` on reload, even if the operator previously toggled Offline Buffer mode.
     - Unsaved form drafts in `NewBookingView` and selected stop/trip filters in `TripsView`/`CorridorTracker`/`TrackLrView` are lost on tab switch or refresh.
   - **Silent Write Failure:** `localStorage.setItem(...)` catches and ignores quota/permission exceptions (`src/App.tsx:71-73`). Once storage fails or is cleared, new bookings appear saved in React state until refresh, then vanish permanently.

---

## 3. Data Model Inventory

### 3.1 Persisted Entities (`src/types.ts`, `src/App.tsx`)

| Model | File Reference | Purpose | Key Fields & Gaps |
|---|---|---|---|
| `PersistedState` | `src/App.tsx:28-32` | Root `localStorage` envelope | `{ waybills, exceptions, trips }`; lacks `schemaVersion`, `depotId`, `shiftDate`, `dailyClosings`, `auditLog` |
| `Waybill` | `src/types.ts:38-69` | Parcel consignment / LR record | `id`, `lrNumber`, `lrCode`, `createdAt`, `origin`, `destinationCode`, `deliveryMode`, `items`, freight breakdown (`baseFreight`, `doorSurcharge`, `stationeryCharge`, `totalFreight`), `paymentType`, `paidInstrument?`, `ewayAttached`, `ewayNumber?`, `status`, `synced`, `smsAck`. **Missing:** `depotId`, `shiftDate`, `tripId` FK, `createdByUserId`, `updatedAt`, `version`, `isVoided`, `isTestRecord` |
| `ParcelItem` | `src/types.ts:19-28` | Line items nested inside `Waybill` | `id`, `type`, `qty`, `unitLabel`, `description`, `weightKg`, `volumeLabel`, `handlingTag` |
| `TripUnit` | `src/types.ts:94-106` | Active vehicle/trip card & driver cash | `id`, `plate`, `driver`, `driverPhone`, `routeStatus`, `currentCheckpoint`, `eta`, `loadedPackages`, `capacityPackages`, `cashToReconcile`, `reconciled`. **Missing:** `tripDate`, `vehicleId`, `driverId`, linked waybill IDs, `actualCashCollected`, `reconciledBy`, `reconciledAt` |
| `LogisticsException` | `src/types.ts:71-80` | Operational hold/discrepancy alert | `id`, `lrNumber`, `title`, `detail`, `actionLabel` (`'Hold'\|'Retry'\|'Verify'`), `severity`, `resolved`, `resolutionNote?`. **Missing:** `resolvedBy`, `resolvedAt`, `financialAdjustment` |

### 3.2 Reference, UI & Export Models (`src/types.ts`, `src/data/initialData.ts`, `src/utils/dailyClosing.ts`)

| Model / Constant | File Reference | Purpose | Key Observations |
|---|---|---|---|
| `DepotNode` (`INITIAL_DEPOTS`) | `src/types.ts:82-92`, `initialData.ts:187-230` | Hardcoded 4 corridor destination cards (`THL`, `CMR`, `NJG`, `MYS`) | Package counts (`42`, `86`, `64`, `188`) and notes are static strings unrelated to `waybills` |
| `BASELINE_SHIFT` | `src/data/initialData.ts:275-291` | Hardcoded starting aggregates (`148` LRs, `₹84,250` total) | Static seed baseline added permanently to non-seed waybills; `pendingCustody` (`14`) and `handoverDone` (`18`) stay static on Dashboard (`DashboardView.tsx:256, 295`) |
| `ShiftTotals` | `src/utils/dailyClosing.ts:5-23` | Computed KPI & ledger rollup | Output of `computeShiftTotals(waybills, trips)` shared by `DashboardView` and `AccountsView` |
| `DailyClosingExportOptions` | `src/utils/dailyClosing.ts:123-128` | Input for CSV/PDF generation | Defaults `shiftDateLabel` to hardcoded `'Wed, 09 Dec 2026'` (`lines 138, 239`) |
| `FrequentSender`, `DestinationOption` | `src/types.ts:108-121`, `initialData.ts:13-25` | Master lookup presets | Read-only compiled arrays; no CRUD for customers or tariff rules |
| `CorridorStopConfig` | `src/components/CorridorTracker.tsx:10-24` | 5-stop SVG topology (`CBE`..`MYS`) | Maps `TripUnit.currentCheckpoint` via substring tokens (`resolveCheckpointIndex`, `lines 26-32`) |

### 3.3 Daily Closing Model Inspection (`AccountsView.tsx` & `dailyClosing.ts`)
- **Daily Closing Calculation (`computeShiftTotals`, `src/utils/dailyClosing.ts:29-106`):**
  - Sums `waybills` whose `id` is not in `INITIAL_WAYBILLS` (`!initialIds.has(w.id)`) and adds them directly onto `BASELINE_SHIFT`.
  - **Missing Capabilities Identified:**
    1. **No Date/Shift Scoping:** There is no filtering by shift date or depot. Waybills created yesterday, today, or during QA (`CBE-40895`) are permanently summed into the same `BASELINE_SHIFT` counter.
    2. **Disconnected To-Pay & Driver Cash:** `toPayTotal` (`BASELINE_SHIFT.toPayTotal + addedToPay` = `₹28,450+`) is independent of `trips[].cashToReconcile` (`12450 + 9800 + 5750 = ₹28,000`). Booking a new `to-pay` LR does not assign it to a truck or increment any trip's `cashToReconcile`; clicking `Reconcile Cash` does not alter `toPayTotal`, counter cash, or settled register totals.
    3. **No Physical Cash Denomination / Drawer Verification:** `paidCash` measures *booked* cash freight, not physically counted drawer notes/coins, petty cash payouts, driver advances/batta, or cash shortage/excess variance. (Even `exc-3` `-₹25` cash discrepancy is purely descriptive text.)
    4. **Non-Persisted Closing State (`AccountsView.tsx:33`):** `closingSubmitted` is ephemeral `useState(false)` — unmounting `AccountsView` on tab change resets it immediately.
    5. **No Historical Closing Records:** Submitting daily closing displays a toast (`AccountsView.tsx:191`) without writing a closing snapshot, closing ID, timestamp, or operator record. Past days cannot be viewed, audited, or re-exported.
    6. **No Duplicate Closing Prevention or Period Lock:** Operators can click `Submit Daily Closing` repeatedly across tab switches/reloads, and submitting does not prevent additional bookings (`NewBookingView`), status edits (`TrackLrView`), or cash reconciliations (`TripsView`) for the closed period.
    7. **Hardcoded Metadata in Exports (`dailyClosing.ts:138, 145, 217, 239, 268, 380`):** Date label `'Wed, 09 Dec 2026'`, filenames `rajagopal-daily-closing-2026-12-09.csv/.pdf`, depot `CBE-01`, and supervisor `R. Rajesh (CBE-08)` are static strings regardless of actual system date or logged-in user.

---

## 4. Identified Risks (Data Integrity & Operational)

| Severity | Risk Category | Code Location & Root Cause | Operational Impact |
|---|---|---|---|
| **Critical** | **Lost / Overwritten Bookings** | `src/App.tsx:34-74` (`localStorage` only; `catch {}` ignores `QuotaExceededError`; single blob overwrite) | Clearing browser cache, incognito mode, device failure, or storage quota overflow destroys all non-exported bookings and reconciliations permanently. Two tabs on the same browser overwrite each other's `localStorage` state on last-write-wins. |
| **Critical** | **Duplicate LR Numbers Across Counters / Offline Devices** | `src/components/NewBookingView.tsx:94-100, 137` (`existingLrNumbers` checks local browser state only; manual LR range `40001..45000`) | Two booking counters (e.g., Coimbatore counter 1 & counter 2, or an offline terminal) both suggest/accept `CBE-40895` simultaneously. No server-side `UNIQUE` constraint or pre-allocated LR book range per counter exists. |
| **Critical** | **Concurrent Update Conflicts** | `src/App.tsx:65-74` (whole-state JSON overwrite; `TrackLrView`, `TripsView`, `AccountsView` mutate local arrays independently) | Multiple simultaneous users (e.g., CBE booking clerk, CMR depot operator updating `Received At CMR`/`Delivered`, Accounts verifying cash) have no shared state, optimistic locking (`version`), or server event log. |
| **High** | **Duplicate / Unpersisted Daily Closing Submissions** | `src/components/AccountsView.tsx:33, 187-197` (`closingSubmitted` local `useState(false)`) | Navigating away from Accounts and returning resets `closingSubmitted` to `false`. An operator can submit Daily Closing multiple times for the same shift, and there is no server record proving whether Head Office received it or what totals were locked. |
| **High** | **Financial Calculation & Seed Drift** | `src/utils/dailyClosing.ts:29-75`, `src/components/NewBookingView.tsx:143-152`, `src/data/initialData.ts:275-291` | 1) Seed baseline `BASELINE_SHIFT` mixes 144 synthetic baseline LRs + 4 `INITIAL_WAYBILLS` (`₹5,050` included inside `₹84,250`) with live session records.<br>2) `NewBookingView.tsx:144-150` contains a prototype-matching override returning hardcoded `850` for the exact initial `4+2` Mysuru item mix instead of calling `calculateBaseFreight` consistently.<br>3) Disconnected `toPayTotal` vs `trips[].cashToReconcile` (`₹28,450` vs `₹28,000` out-of-the-box) produces inconsistent accounting expectations.<br>4) All currency arithmetic happens in client JavaScript without server validation or integer-paise / exact `NUMERIC` guarantees. |
| **High** | **QA / Seed Records Mixed With Live Transactions** | `src/data/initialData.ts:27-291`, `src/App.tsx:46-50` (`CBE-40895` in browser `localStorage`; `INITIAL_WAYBILLS` + `INITIAL_EXCEPTIONS` + `INITIAL_TRIPS`) | Sample data (`wb-40892`, `K. Shanmugam`, `CBE-40895` QA booking, `BASELINE_SHIFT`) lives in the same array and financial rollups as real bookings without an `environment` / `is_demo` / `is_qa` flag. |
| **High** | **Offline Synchronisation Ambiguity & Collisions** | `src/App.tsx:57, 96-99`, `src/components/NewBookingView.tsx:204, 234` | 1) `synced: false` is purely cosmetic; `handleSyncQueued` never sends HTTP payloads.<br>2) IDs rely on `wb-${cleanLr}-${Date.now()}`, risking clock skew and LR collision.<br>3) Offline status updates (`Mark Delivered`) set `status` locally without queuing a timestamped transition event (`synced` is never even marked `false` for status/handover updates!). |
| **Medium** | **Zero Access Control / Audit Attribution** | `src/App.tsx`, `src/components/NewBookingView.tsx:292`, `src/components/AccountsView.tsx` | Any open browser tab can create bookings, resolve fare discrepancies (`exc-3`), mark LRs delivered, mark driver cash reconciled, and submit daily closing, all attributed statically to `R. Rajesh (CBE-08)`. |

---

## 5. Multi-User & Missing Capabilities Assessment

### 5.1 Role-Based Access Control (RBAC) Matrix Needed
To operate reliably across Coimbatore Main Hub and NH-209 corridor depots (Thalavadi, Chamarajanagar, Nanjangud, Mysuru), the system requires authenticated user accounts scoped by **role** and **assigned depot(s)**:

| Role | Booking & Edit LR | Track LR & POD Status | Trips, Loading & Checkpoint | Driver Cash & Daily Closing | Master Data, Tariffs & Users |
|---|---|---|---|---|---|
| **Administrator** | Create / View / Void (with reason) | Full corridor | Create trips, assign manifests, override checkpoints | Approve/unlock closings, view all depots | Manage users, roles, depots, LR book ranges, tariffs |
| **Booking Operator** (`CBE-01` / branch) | Create LRs from assigned LR book range; edit draft/pre-manifest | View own depot LRs | View trip schedules | View own shift counter collection only | Read-only (customers, rates) |
| **Trip / Dispatch Operator** | View manifest only | Scan/update arrival & delivery statuses at assigned depot | Update checkpoint, load LRs onto trips, handoff cargo | Record cash handed to driver / depot | Read-only |
| **Accounts Operator** | View all LRs (no freight creation) | View delivery & To-Pay payment status | View trips | Count physical cash, reconcile driver cash (`settled` vs `shortage`), submit & export Daily Closing | View-only |
| **Management / View-Only** | Read-only | Read-only | Read-only | Read-only (view history & download CSV/PDF) | Read-only KPI & audit logs |

### 5.2 Consolidated Missing Functional Capabilities
1. **Authentication, User Sessions, and Server-Side RBAC** (replacing hardcoded `R. Rajesh (CBE-08)`).
2. **Authoritative Database Storage & Multi-Device Sync API** (replacing single-browser `localStorage`).
3. **Depot & Shift Partitioning** (`shift_date`, `depot_id`, `shift_code`) separating daily shifts cleanly.
4. **LR Book Allocation & Server Duplicate Prevention** (allocating numeric ranges e.g. `40001-41000` per counter + DB unique index + conflict resolution for offline queues).
5. **Waybill ↔ Trip Manifest Association** (linking booked LRs onto `trips` so `loadedPackages` and expected `toPay` driver cash are derived rather than hardcoded).
6. **Immutable Audit Trail (`audit_logs`)** capturing who booked, modified freight, voided an LR, cleared an exception, reconciled driver cash, or submitted Daily Closing, and when.
7. **Persistent Daily Closing Ledger & History** (closing snapshot per depot/date, physical cash count vs expected cash/UPI variance, driver handover settlement ledger, duplicate-submission block, and period-closing lock).
8. **Offline-First Outbox with Idempotency Keys** (IndexedDB queue surviving reloads, real `navigator.onLine` + API health detection, replay with UUID `client_mutation_id`, and conflict UI).
9. **QA / Demo Environment Isolation** (tagging existing QA/seed data cleanly so financial reports reflect true operational revenue).

---

## 6. Backend Readiness & Architecture Comparison

### 6.1 Suitability of the Current Codebase for Production Backend Integration
- **Strengths (Easy to Preserve):**
  - Clean separation of domain types (`src/types.ts`), calculation utilities (`src/utils/dailyClosing.ts`), i18n (`src/i18n/`), and presentational components (`src/components/`). `computeShiftTotals` and export builders already take plain TypeScript arrays, making them adaptable to API DTOs.
  - Responsive WCAG 2.1 AA UI, gloved numeric keypad, and EN/TA/KN translations require minimal visual rewrite.
- **Blockers Today:**
  - All mutations are synchronous `setState` wrappers inside `App.tsx` with no async loading/error states, optimistic concurrency versions, or auth tokens.
  - `NewBookingView` calculates freight exclusively client-side (including a hardcoded seed-specific `850` branch) and cannot enforce cross-device LR uniqueness.

### 6.2 Architecture Options Comparison (No Services Installed/Configured)

| Dimension | **Option A: Dedicated TypeScript REST API (Fastify/Express + Drizzle/Prisma) + PostgreSQL + PWA IndexedDB Outbox** | **Option B: Managed BaaS (Supabase PostgreSQL + Auth + RLS) + PWA IndexedDB Outbox** | **Option C: Monolithic Enterprise Framework (NestJS / Django) + PostgreSQL + Background Worker** |
|---|---|---|---|
| **PostgreSQL & Complex Financial Transactions** | Native SQL transactions, row-level locks (`SELECT FOR UPDATE`), DB triggers/constraints for closing locks and LR uniqueness. | Native PostgreSQL + Row-Level Security (RLS), though complex closing-lock / driver-cash reconciliation flows still belong in SQL RPC functions. | Strong transactional support; heavier boilerplate and runtime footprint. |
| **RBAC & Custom Transport Workflows** | Clean explicit route middleware + PostgreSQL permissions tailored to LR books, depot scopes, and closing locks. | Fast auth bootstrap, but RLS policy debugging across 5 roles + offline sync conflict resolution gets complex. | Structured RBAC decorators/guards; slower initial setup for a small team. |
| **Offline-First & Ghat Dead Zones (NH-209)** | Full control over idempotency endpoints (`POST /sync/mutations`), pre-allocated LR leaf blocks per counter, and explicit conflict responses (`409`). | Possible via client library + custom RPC outbox, but tight coupling to Supabase JWT refresh during extended offline shifts. | Full control over sync endpoints, similar to Option A. |
| **Backup, Recovery & Self-Hosting / Cloud Portability** | Runs anywhere (managed Postgres + single Node container or on-prem CBE server fallback), standard `pg_dump` / WAL PITR. | Managed PITR/backups on hosted tier; self-hosting Supabase requires heavy multi-container Docker stack. | Portable standard Postgres + app container. |
| **Fit for Rajagopal Roadways** | **Recommended** — matches existing TypeScript stack (`tsconfig.json`, Vite frontend), low ops overhead, full transactional/offline control. | Viable MVP alternative if zero backend code maintenance is prioritized over custom offline conflict control. | Over-engineered for current corridor scale unless expanding into multi-state ERP soon. |

### 6.3 Recommended Backend Architecture (Option A)
- **Frontend:** Existing React + TypeScript + Vite app upgraded into an **Offline-Capable PWA** (`vite-plugin-pwa` / Workbox for static shell caching) backed by **IndexedDB** (`Dexie` or `idb`) storing cached master data, locally assigned LR ranges, and a durable **Outbox Queue** (`client_mutation_id` UUID per booking/status/reconciliation event).
- **Backend API:** **TypeScript REST API (Fastify)** behind HTTPS reverse proxy:
  - Stateless **JWT access token + HTTP-only refresh token** (short offline grace window for cached depot sessions, revoked cleanly on logout/password reset).
  - Server-authoritative freight validation (recording tariff snapshot + optional supervised override reason), LR uniqueness checks, atomic PostgreSQL transactions, and immutable `audit_logs`.
- **Database:** **PostgreSQL 16+** as single source of truth, using integer/fixed-point `NUMERIC(12,2)` (or integer paise `BIGINT`) for all monetary amounts, `TIMESTAMPTZ` for all timestamps, and `UNIQUE` constraints for LR numbers and daily closings.

---

## 7. Proposed PostgreSQL Database Schema

```sql
-- 1. Organization & RBAC
CREATE TABLE depots (
  id              UUID PRIMARY KEY,
  code            VARCHAR(10) UNIQUE NOT NULL, -- 'CBE', 'THL', 'CMR', 'NJG', 'MYS'
  name            TEXT NOT NULL,
  is_origin_hub   BOOLEAN NOT NULL DEFAULT FALSE,
  active          BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE users (
  id              UUID PRIMARY KEY,
  employee_code   VARCHAR(24) UNIQUE NOT NULL, -- e.g. 'CBE-08'
  full_name       TEXT NOT NULL,
  phone           VARCHAR(20),
  password_hash   TEXT NOT NULL,
  role            VARCHAR(32) NOT NULL CHECK (role IN (
                    'admin', 'booking_operator', 'dispatch_operator', 'accounts_operator', 'management_readonly'
                  )),
  home_depot_id   UUID REFERENCES depots(id),
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Controlled Manual LR Book Allocation
CREATE TABLE lr_books (
  id              UUID PRIMARY KEY,
  depot_id        UUID NOT NULL REFERENCES depots(id),
  assigned_user_id UUID REFERENCES users(id),
  prefix          VARCHAR(10) NOT NULL DEFAULT 'CBE',
  range_start     INTEGER NOT NULL,
  range_end       INTEGER NOT NULL,
  status          VARCHAR(16) NOT NULL CHECK (status IN ('active', 'exhausted', 'retired')),
  CHECK (range_start <= range_end)
);

-- 3. Trips & Fleet Dispatch
CREATE TABLE trips (
  id                  UUID PRIMARY KEY,
  shift_date          DATE NOT NULL,
  vehicle_plate       VARCHAR(20) NOT NULL,
  driver_name         TEXT NOT NULL,
  driver_phone        VARCHAR(20) NOT NULL,
  origin_depot_id     UUID NOT NULL REFERENCES depots(id),
  current_depot_id    UUID REFERENCES depots(id),
  route_status        TEXT NOT NULL,
  eta_text            TEXT,
  capacity_packages   INTEGER NOT NULL CHECK (capacity_packages > 0),
  is_qa_record        BOOLEAN NOT NULL DEFAULT FALSE,
  version             INTEGER NOT NULL DEFAULT 1,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Waybills (Lorry Receipts) & Nested Parcel Items
CREATE TABLE waybills (
  id                  UUID PRIMARY KEY,
  client_mutation_id  UUID UNIQUE, -- idempotency key for offline sync
  depot_id            UUID NOT NULL REFERENCES depots(id),
  shift_date          DATE NOT NULL,
  lr_prefix           VARCHAR(10) NOT NULL DEFAULT 'CBE',
  lr_number           INTEGER NOT NULL,
  lr_code             VARCHAR(24) NOT NULL,
  lr_book_id          UUID REFERENCES lr_books(id),
  trip_id             UUID REFERENCES trips(id),
  destination_code    VARCHAR(10) NOT NULL,
  destination_city    TEXT NOT NULL,
  sender_name         TEXT NOT NULL,
  sender_phone        VARCHAR(20) NOT NULL,
  receiver_name       TEXT NOT NULL,
  receiver_phone      VARCHAR(20) NOT NULL,
  delivery_mode       VARCHAR(16) NOT NULL CHECK (delivery_mode IN ('depot', 'office', 'door')),
  door_address        TEXT,
  total_packages      INTEGER NOT NULL CHECK (total_packages > 0),
  total_weight_kg     NUMERIC(10,2) NOT NULL DEFAULT 0,
  base_freight_paise  BIGINT NOT NULL CHECK (base_freight_paise >= 0),
  door_surcharge_paise BIGINT NOT NULL DEFAULT 0,
  stationery_paise    BIGINT NOT NULL DEFAULT 0,
  total_freight_paise BIGINT NOT NULL CHECK (total_freight_paise >= 0),
  payment_type        VARCHAR(16) NOT NULL CHECK (payment_type IN ('paid', 'to-pay', 'account')),
  paid_instrument     VARCHAR(16) CHECK (paid_instrument IN ('cash', 'upi')),
  eway_attached       BOOLEAN NOT NULL DEFAULT FALSE,
  eway_number         VARCHAR(20),
  status              VARCHAR(32) NOT NULL,
  sms_ack             BOOLEAN NOT NULL DEFAULT FALSE,
  is_voided           BOOLEAN NOT NULL DEFAULT FALSE,
  is_qa_record        BOOLEAN NOT NULL DEFAULT FALSE,
  created_by          UUID REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  version             INTEGER NOT NULL DEFAULT 1,
  UNIQUE (lr_prefix, lr_number)
);

CREATE TABLE waybill_items (
  id              UUID PRIMARY KEY,
  waybill_id      UUID NOT NULL REFERENCES waybills(id) ON DELETE CASCADE,
  parcel_type     VARCHAR(32) NOT NULL,
  qty             INTEGER NOT NULL CHECK (qty > 0),
  unit_label      VARCHAR(24) NOT NULL,
  description     TEXT NOT NULL,
  weight_kg       NUMERIC(10,2),
  volume_label    TEXT,
  handling_tag    TEXT NOT NULL
);

-- 5. Exceptions, Driver Cash Settlements & Daily Closings
CREATE TABLE logistics_exceptions (
  id                  UUID PRIMARY KEY,
  waybill_id          UUID REFERENCES waybills(id),
  lr_number           INTEGER NOT NULL,
  title               TEXT NOT NULL,
  detail              TEXT NOT NULL,
  action_label        VARCHAR(16) NOT NULL CHECK (action_label IN ('Hold', 'Retry', 'Verify')),
  severity            VARCHAR(16) NOT NULL CHECK (severity IN ('warning', 'danger')),
  resolved            BOOLEAN NOT NULL DEFAULT FALSE,
  resolution_note     TEXT,
  resolved_by         UUID REFERENCES users(id),
  resolved_at         TIMESTAMPTZ,
  is_qa_record        BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE driver_cash_settlements (
  id                  UUID PRIMARY KEY,
  trip_id             UUID NOT NULL REFERENCES trips(id),
  depot_id            UUID NOT NULL REFERENCES depots(id),
  shift_date          DATE NOT NULL,
  expected_paise      BIGINT NOT NULL CHECK (expected_paise >= 0),
  collected_paise     BIGINT NOT NULL CHECK (collected_paise >= 0),
  variance_paise      BIGINT GENERATED ALWAYS AS (collected_paise - expected_paise) STORED,
  status              VARCHAR(16) NOT NULL CHECK (status IN ('pending', 'settled', 'disputed')),
  settled_by          UUID REFERENCES users(id),
  settled_at          TIMESTAMPTZ,
  notes               TEXT,
  UNIQUE (trip_id, shift_date)
);

CREATE TABLE daily_closings (
  id                      UUID PRIMARY KEY,
  depot_id                UUID NOT NULL REFERENCES depots(id),
  shift_date              DATE NOT NULL,
  total_lrs               INTEGER NOT NULL,
  total_packages          INTEGER NOT NULL,
  paid_cash_paise         BIGINT NOT NULL,
  paid_upi_paise          BIGINT NOT NULL,
  to_pay_due_paise        BIGINT NOT NULL,
  account_credit_paise    BIGINT NOT NULL,
  grand_total_paise       BIGINT NOT NULL,
  physical_cash_paise     BIGINT NOT NULL,
  cash_variance_paise     BIGINT GENERATED ALWAYS AS (physical_cash_paise - paid_cash_paise) STORED,
  driver_cash_settled_paise BIGINT NOT NULL,
  driver_cash_pending_paise BIGINT NOT NULL,
  status                  VARCHAR(16) NOT NULL CHECK (status IN ('submitted', 'approved', 'reopened')),
  submitted_by            UUID NOT NULL REFERENCES users(id),
  submitted_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  notes                   TEXT,
  UNIQUE (depot_id, shift_date) -- Prevents duplicate closing submissions
);

-- 6. Offline Sync Outbox Log & Immutable Audit Trail
CREATE TABLE audit_logs (
  id              BIGSERIAL PRIMARY KEY,
  actor_user_id   UUID REFERENCES users(id),
  entity_type     VARCHAR(32) NOT NULL,
  entity_id       TEXT NOT NULL,
  action          VARCHAR(32) NOT NULL,
  before_state    JSONB,
  after_state     JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

---

## 8. Migration Strategy (Preserving Existing Records & `CBE-40895`)

1. **Zero Destructive Reset:** Never wipe `localStorage` key `'rajagopal_roadways_state_v1'` automatically on deploy.
2. **Non-Destructive Client Export / One-Time Import Bridge:**
   - Upon initial backend cutover, read `'rajagopal_roadways_state_v1'` in the browser and detect any user-created records whose `id` is not in `INITIAL_WAYBILLS` (such as `CBE-40895` created on `2026-12-09`) plus any modified `exceptions` or `trips`.
   - Present a one-time **"Migrate Local Browser Register to Server"** drawer (available only to Administrator / Supervisor) showing exact LR numbers found in `localStorage` (`CBE-40895`, etc.).
3. **Tagging QA vs Production Records:**
   - Tag `INITIAL_WAYBILLS`, `INITIAL_EXCEPTIONS`, `INITIAL_TRIPS`, and imported pre-cutover QA records (`CBE-40895`, if flagged as QA during review) with `is_qa_record = true` instead of deleting them — guaranteeing zero record loss while keeping live financial ledgers (`WHERE is_qa_record = false`) 100% accurate.
   - Retire `BASELINE_SHIFT` (`initialData.ts:275`) as a live aggregation base once DB shifts begin (`shift_date` partitions real daily records cleanly; optionally archive `2026-12-09` baseline metrics as a historical reference snapshot).
4. **Dual-Read Safety Window:** Retain a read-only fallback snapshot of `'rajagopal_roadways_state_v1'` in a backup key (`rajagopal_roadways_state_v1_migrated_bak`) until verification confirms all LRs (`CBE-40895`, etc.) are committed in PostgreSQL.

---

## 9. Backup and Recovery Proposal

| Layer | Strategy | Frequency / RPO / RTO | Verification Practice |
|---|---|---|---|
| **PostgreSQL Continuous Archiving (WAL + Base Backups)** | Managed PostgreSQL PITR or `pgBackRest` / `wal-g` streaming WAL segments to encrypted object storage (S3/R2). | Continuous WAL (`RPO <= 5 minutes`), daily automated base backup (`RTO <= 30 minutes`). | Weekly automated restore test into an isolated staging DB verifying row counts and closing sums. |
| **Daily Logical Snapshots (`pg_dump`)** | Automated compressed SQL/custom dump after daily closing window (e.g., `23:30 IST`), encrypted at rest and replicated across region/drive. | Daily (`RPO 24h` secondary safety net), retained 90 days daily + 12 monthly archives. | Checksum verification + monthly dry-run restore. |
| **Application-Level End-of-Shift Artifacts** | Persist generated Daily Closing CSV & PDF manifests (already implemented in `dailyClosing.ts`) on the server alongside `daily_closings` rows. | Per shift closing submission. | Supervisors can re-download historical manifests anytime without recalculating from mutable tables. |
| **Offline Device Resilience** | Persistent IndexedDB outbox + manual **"Export Unsynced Queue JSON"** emergency escape hatch if a counter tablet malfunctions before reconnecting. | Real-time per booking while offline (`RPO = 0` for local disk). | Automated Vitest/Playwright sync-replay verification on reconnect. |

---

## 10. Prioritised Implementation Roadmap

| Phase | Priority | Deliverables | Exit / Acceptance Criteria |
|---|---|---|---|
| **Phase 1 (Step 5B.1): Backend Core & PostgreSQL Schema** | **P0 — Critical** | Provision PostgreSQL schema (`depots`, `users`, `lr_books`, `waybills`, `waybill_items`, `trips`, `audit_logs`); Fastify REST API; migration importer preserving `CBE-40895` (`is_qa_record` tagging). | Bookings, trips, and exceptions survive browser clearing and sync across multiple open tabs/devices with zero `BASELINE_SHIFT` pollution. |
| **Phase 2 (Step 5B.2): Auth, RBAC & LR Book Concurrency** | **P0 — Critical** | Login screen + JWT sessions for the 5 operational roles; server-side `UNIQUE (lr_prefix, lr_number)` enforcement; per-counter `lr_books` range allocation; immutable `audit_logs`. | Unauthorized role mutations fail with `403`; concurrent duplicate LR numbers fail safely with `409 Conflict` and recovery prompt. |
| **Phase 3 (Step 5B.3): Real Daily Closing Ledger & Reconciliation** | **P1 — High** | Link LRs -> Trips (`trip_id`); derive expected `cashToReconcile`; `driver_cash_settlements` with collected vs expected variance; persistent `daily_closings` table + `(depot_id, shift_date)` duplicate lock + physical cash variance + real dynamic dates/user in CSV/PDF exports. | Refreshing or switching tabs preserves closing state; duplicate closing submission is blocked by DB; historical closing register is queryable & exportable. |
| **Phase 4 (Step 5B.4): Offline-First Outbox & Conflict Handling** | **P1 — High** | IndexedDB persistence (`waybills`, cached lookups, outbox mutation queue); real connectivity detection; idempotent replay (`client_mutation_id`); UI conflict resolution modal for LR collisions / version mismatches. | Tablet works seamlessly through NH-209 Thalavadi ghat signal drops and syncs cleanly without overwriting concurrent depot updates. |
| **Phase 5 (Step 5B.5): Production Hardening, Automated Backups & Observability** | **P2 — Medium** | Automated `pg_dump` / WAL PITR verification, rate limiting, structured API error logging, Playwright multi-user E2E suite (booking + concurrent closing + offline replay). | Verified backup restore drill passes and zero financial discrepancy across concurrent test runs. |
