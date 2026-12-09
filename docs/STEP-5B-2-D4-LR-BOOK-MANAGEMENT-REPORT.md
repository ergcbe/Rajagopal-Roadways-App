# Rajagopal Roadways — Stage 5B.2-D4 LR Book Management Report

- **Project:** Rajagopal Roadways
- **Repository:** `D:\AI-PROJECTS\rajagopal-roadways-app` (`ergcbe/Rajagopal-Roadways-App`)
- **Branch:** `main` (Baseline: `fc36a04` / `bd10427`)
- **Stage:** `5B.2-D4` (Single-Counter LR Book Lifecycle, Physical Opening Gate, Leaf Events & Sequence Corrections)
- **Observed Physical Reference:** Physical LR `100081` (`09-12-2026`) — preserved as non-inferred physical cutover support only; zero synthetic bookings or public rows created.
- **Status:** Implemented & Verified — Stopped Before Commit/Push and Before Stage `5B.2-D5`

---

## 1. Scope & Schema Compliance

- **No Additional SQL Migrations:** Existing Stage `5B.2-D2` schema (`booking_counters`, `lr_books`, `daily_lr_openings`, `lr_leaf_events`, `lr_discrepancy_items`, `waybills`, `audit_logs`, `sync_idempotency_keys`) covered all Stage `5B.2-D4` requirements without DDL changes.
- **Preserved Boundaries:** Existing D3 GitHub baseline preserved; zero React `src/` files modified; `localStorage`, existing sample bookings, `CBE-40895`, and all Supabase `public` operational tables remain untouched; no D5 booking routes were started.

---

## 2. Implemented Capabilities ([service.ts](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/src/modules/lr/service.ts), [routes.ts](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/src/modules/lr/routes.ts))

### 2.1 Three-Step Book Registration, Verification & Activation (`owner` / `admin` Only)
1. **Register (`POST /api/v1/lr/books`):** Uses strict Zod validation rejecting `physicalVerified` or `activateNow` shortcuts (`400 VALIDATION_ERROR`). Never extrapolates `rangeStart`/`rangeEnd` from `100081`. Always inserts with `status = 'retired'`, `physical_verified = FALSE`, `verified_by = NULL`, `verified_at = NULL`, `version = 1` on enabled counter `CBE-C1` (`403 COUNTER_DISABLED` for disabled counters; `409 LR_BOOK_RANGE_OVERLAP` on `23P01`).
2. **Physical Verification (`POST /api/v1/lr/books/:id/verify`):** Locks row `FOR UPDATE`, validates `expectedVersion` (`409 VERSION_CONFLICT`), and when `next_number > range_start` requires explicit contiguous cutover reconciliation (`cutoverDispositions`) covering every leaf `[range_start .. next_number - 1]` with `>= 10`-char reasons and zero silent `'unused'` defaults (`409 CUTOVER_RECONCILIATION_INCOMPLETE` on any gap/overlap). Records `'physically_issued_pre_cutover'` leaves as `'issued'` in `lr_leaf_events` without inventing revenue `waybills`.
3. **Activation (`POST /api/v1/lr/books/:id/activate`):** Locks `booking_counters` then `lr_books` (`FOR UPDATE`), verifies `physical_verified === TRUE` (`409 LR_BOOK_NOT_VERIFIED`), zero unresolved `lr_discrepancy_items`, and enforces single active book per counter (`409 ACTIVE_LR_BOOK_EXISTS` / `uq_one_active_lr_book_per_counter`).
4. **Retirement & Listing (`POST /api/v1/lr/books/:id/retire`, `GET /api/v1/lr/books`):** `version`-checked retirement with mandatory reason (`>= 10` chars).

### 2.2 Daily Opening Initialization vs Physical Confirmation & Booking Gate
- **`GET /api/v1/lr/current`:** Read-only IST (`Asia/Kolkata`) counter telemetry exposing `activeBook`, `todayOpening`, `priorOpening`, `bookingAllowed`, `pendingPhysicalConfirmation`, `nextLrCode`, and recent leaf events.
- **`POST /api/v1/lr/open-day`:** Initializes one `daily_lr_openings` record per `(counter_id, shift_date)` (`initial_opening`, `auto_continued` where `previous_closing_lr = book.next_number - 1`, or `manual_book_switch`) with `physical_leaf_confirmed = FALSE`.
- **`POST /api/v1/lr/open-day/confirm`:** Separately verifies `observedPhysicalLeafNumber === book.next_number`, sets `physical_leaf_confirmed = TRUE`, and commits `'daily_lr_opening_mismatch'` to `audit_logs` in a non-rolled-back transaction before throwing `409 PHYSICAL_LEAF_MISMATCH` on mismatch.
- **`assertDailyOpeningReadyForBooking(tx, counterId, shiftDate)`:** Exported D5 booking gate guard rejecting bookings with `409 DAILY_OPENING_REQUIRED` or `409 PHYSICAL_OPENING_CONFIRMATION_PENDING` until physically confirmed.

### 2.3 Unused Leaf Events, Issued-LR Separation, Protected `CBE-40895` & Forward Sequence Corrections
- **`POST /api/v1/lr/leaf-events` & `GET /api/v1/lr/leaf-events`:** Records `'unused_leaf_cancelled'`, `'spoiled_leaf'`, `'skipped_leaf'`, or `'unused_quarantined'` (`reason >= 10` chars) on active verified books, enforces explicit intervening dispositions on multi-leaf skips, advances `next_number` monotonically (`exhausted` at `range_end + 1`), and keeps unused leaf cancellations strictly separate from D5 issued-booking voids (`409 LR_ALREADY_ISSUED_USE_VOID` when LR exists in `waybills`).
- **`CBE-40895` & Disputed/Consumed Guards (`assertLeavesUnoccupiedAndUnprotected`):** Rejects `CBE-40895` and any `'uncertain'` `waybills` row (`409 LR_UNCERTAIN_PROTECTED`), existing `lr_leaf_events` (`409 LR_LEAF_ALREADY_CONSUMED`), and open `lr_discrepancy_items` (`409 LR_DISPUTED_REQUIRES_RESOLUTION`).
- **`POST /api/v1/lr/books/:id/correct-sequence` (`owner` / `admin` Only):** Requires `expectedVersion`, forward-only `newNextNumber` (`409 MONOTONIC_LR_VIOLATION` / `trg_lr_books_monotonic` on backward rewinds), and exact 1-to-1 `interveningDispositions` (`>= 10`-char reason per leaf), committing `lr_leaf_events` and `audit_logs` atomically.
- **RBAC & Depot Enforcement:** `manage_lr_books` restricted to `owner`/`admin`; operational routes (`GET /current`, `open-day`, `open-day/confirm`, `leaf-events`) enforce `open_daily_lr`/`cancel_unused_leaf` plus default-deny `hasDepotPermission(..., 'can_book')` (`403 DEPOT_SCOPE_DENIED` without scope; `403 FORBIDDEN_CAPABILITY` for `delivering_operator` and `driver`).

---

## 3. Test, Concurrency & Build Verification Results

During DB testing, [lr.db.test.ts](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/src/modules/lr/lr.db.test.ts) caught a transactional bug in `confirmDailyOpeningPhysicalLeaf` where `'daily_lr_opening_mismatch'` audit entries were rolled back along with the `409 PHYSICAL_LEAF_MISMATCH` exception. Moved mismatch audit persistence to commit cleanly prior to throwing; all checks then passed:

| Check / Suite | Scope | Result |
|---|---|---|
| `backend: npm run typecheck` | `tsc -p tsconfig.json --noEmit` | Passed (`0` errors) |
| `backend: npm run build` | `tsc -p tsconfig.json` | Passed (`0` errors) |
| `backend: npm test` | Unit tests (`8` files, incl. [service.test.ts](file:///D:/AI-PROJECTS/rajagopal-roadways-app/backend/src/modules/lr/service.test.ts)) | `30/30` tests passed |
| `backend: npm audit --omit=dev` | Production dependency audit | `found 0 vulnerabilities` |
| `backend: npm run test:db` | Ephemeral `test_isolated` schema only | `3` files, `18/18` tests passed (`lr.db.test.ts`: `4/4`, `auth.db.test.ts`: `5/5`, `schema.db.test.ts`: `9/9`) |
| Root `npm test` | Frontend regression suite | `3` files, `10/10` tests passed |
| Root `npx tsc -b --noEmit` & `npm run build` | Frontend TypeScript & Vite build | Passed (`0` errors, `4.01s`) |
| Supabase `public` verification | Live `execute_sql` inspection | `test_isolated_exists = 0`, `depots = 5`, `counters = 1`, `tariffs = 5`, `lr_books = 0`, `daily_lr_openings = 0`, `lr_leaf_events = 0`, `waybills = 0`, `users = 0`, `audit_logs = 0` |

### Concurrency, RBAC & Idempotency Tests Verified (`lr.db.test.ts`)
1. Concurrent `POST /api/v1/lr/open-day` on next IST shift (`auto_continued`): single row created (`201` + `200`).
2. Concurrent `POST /api/v1/lr/leaf-events` on identical LR (`100084`): `1` `201`, `1` `409 LR_LEAF_ALREADY_CONSUMED`.
3. Concurrent `POST /api/v1/lr/books/:id/correct-sequence` with stale `expectedVersion`: `1` `200` (`exhausted`), `1` `409 VERSION_CONFLICT`.
4. Concurrent `POST /api/v1/lr/books/:id/activate` across two verified books: strictly `1` `200`, competitor `409 ACTIVE_LR_BOOK_EXISTS`, followed by `manual_book_switch` opening.
5. `clientMutationId` idempotency replay returns cached `201` without duplicate book insert.
6. All 5 roles + unscoped `booking_operator` + disabled counter `CBE-C2` + issued-LR `40894` + protected uncertain `CBE-40895` enforced cleanly.

---

## 4. Proposed Git Commit File List (`6` files)

- **Modified (`1`):**
  - `backend/src/app.ts`
- **Created (`5`):**
  - `backend/src/modules/lr/service.ts`
  - `backend/src/modules/lr/routes.ts`
  - `backend/src/modules/lr/service.test.ts`
  - `backend/src/modules/lr/lr.db.test.ts`
  - `docs/STEP-5B-2-D4-LR-BOOK-MANAGEMENT-REPORT.md`

*(Excluded: `backend/.env`, `node_modules/`, `dist/`. Ready for Founder review and separate commit authorization.)*
