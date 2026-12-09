# Rajagopal Roadways — Stage 5B.2-P1: Repository and Architecture Inspection Report

**Project:** Rajagopal Roadways — Transit Flow  
**Repository:** `https://github.com/ergcbe/Rajagopal-Roadways-App` (`D:\AI-PROJECTS\rajagopal-roadways-app`)  
**Branch:** `main` (HEAD `e2edaa171ddd49405a43d96acfb63bd79eb34715`)  
**Inspection Date:** 2026-12-09  
**Mode:** Read-Only Technical Inspection & Cross-Check (zero source, config, dependency, or `localStorage` changes)

---

## 1. Complete Project Folder Structure

Directory tree inspected directly on branch `main` (excluding `.git/` and `node_modules/`):

```text
rajagopal-roadways-app/
├── .gitignore                                           # Excludes node_modules/, dist/, *.tsbuildinfo, .env*
├── index.html                                           # SPA HTML shell, Inter/Tamil/Kannada Google Fonts
├── package.json                                         # App manifest, scripts, deps, Rollup WASM override
├── package-lock.json                                    # Locked npm dependency tree
├── postcss.config.js                                    # Tailwind CSS + Autoprefixer plugins
├── README.md                                            # Project overview and local run instructions
├── tailwind.config.js                                   # Royal Transport Blue color palette + Inter font
├── tsconfig.json                                        # Strict TS 5 config (includes src/ only)
├── tsconfig.tsbuildinfo                                 # Gitignored incremental TypeScript cache
├── vite.config.ts                                       # Vite 6 React plugin config (no API proxy)
├── vitest.config.ts                                     # Vitest jsdom + RTL config
├── design-reference/
│   ├── DESIGN.md                                        # Original visual design system spec
│   ├── code.html                                        # Initial static Stitch prototype
│   └── screen.png                                       # Reference UI screenshot
├── dist/                                                # Gitignored production Vite bundle output
│   ├── index.html
│   └── assets/                                          # Built CSS + JS chunks (html2canvas, purify, main bundle)
├── docs/
│   ├── IMPLEMENTATION_STATUS.md                         # Module status matrix & QA verification log
│   ├── STEP-5A-OPERATIONAL-DATA-RELIABILITY-AUDIT.md    # Step 5A reliability audit
│   ├── STEP-5B-1-R1-FREIGHT-PRICING-UPDATE-REPORT.md    # Task 5B.1-R1 flexible freight report
│   └── STEP-5B-1-SCHEMA-AND-BUSINESS-RULES-SPEC.md      # Consolidated Stage 5B.1 PostgreSQL & RBAC spec
└── src/
    ├── App.regression.test.tsx (135 lines)              # E2E regression tests (booking, tracker, EN/TA/KN)
    ├── App.tsx (233 lines)                              # Root state container, localStorage sync, tab router
    ├── index.css (38 lines)                             # Tailwind layers, focus-visible ring, @media print rules
    ├── main.tsx (13 lines)                              # React 19 createRoot + I18nProvider mount
    ├── types.ts (121 lines)                             # Core TypeScript domain types and interfaces
    ├── components/
    │   ├── AccountsView.test.tsx (80 lines)             # Unit tests for AccountsView & exports
    │   ├── AccountsView.tsx (205 lines)                 # Shift ledger, driver cash reconcile, CSV/PDF export
    │   ├── BottomNav.tsx (76 lines)                     # 5-tab fixed bottom navigation + exception badge
    │   ├── CorridorTracker.tsx (712 lines)              # 5-stop SVG corridor tracker (desktop/mobile, a11y)
    │   ├── DashboardView.tsx (701 lines)                # KPI grid, fleet cards, exceptions modal, recent LRs
    │   ├── Header.tsx (218 lines)                       # Brand header, simulated online/offline, EN/TA/KN bar
    │   ├── NewBookingView.tsx (1305 lines)              # Parcel booking form, LR validation, freight & keypad
    │   ├── NumericKeypadDrawer.tsx (231 lines)          # Gloved 60dp numeric keypad + +1/+5/+10 steppers
    │   ├── TrackLrView.tsx (181 lines)                  # LR search, status chips, receipt view, Mark Delivered
    │   ├── TripsView.tsx (160 lines)                    # CorridorTracker + truck cards + cash handover ack
    │   └── WaybillReceiptModal.tsx (207 lines)          # Focus-trapped printable LR receipt dialog
    ├── data/
    │   └── initialData.ts (328 lines)                   # Seed bookings, trips, depots, exceptions, BASELINE_SHIFT
    ├── hooks/
    │   └── useAccessibleDialog.ts (75 lines)            # Escape close, Tab trap, focus restoration hook
    ├── i18n/
    │   ├── I18nContext.tsx (57 lines)                   # Locale state + localStorage persistence + html[lang]
    │   └── translations.ts (714 lines)                  # EN / தமிழ் / ಕನ್ನಡ translation dictionaries
    ├── test/
    │   └── setup.ts (20 lines)                          # Testing Library matchers + scrollTo/URL mocks
    └── utils/
        ├── dailyClosing.test.ts (178 lines)             # Unit tests for shift totals, CSV & PDF outputs
        └── dailyClosing.ts (384 lines)                  # computeShiftTotals, RFC-4180 CSV & jsPDF A4 export
```

---

## 2. Frontend Architecture and Existing Modules

- **Entry & Context Stack:** `src/main.tsx` mounts `<I18nProvider>` wrapping `<App />` in `React.StrictMode`. No router library (`react-router`) or external state library (Redux/Zustand/TanStack Query) is installed.
- **State & Navigation Hub (`src/App.tsx`):**
  - Navigation switches conditionally via `activeTab: TabId` (`'dashboard' | 'new-booking' | 'track-lr' | 'trips' | 'accounts'`), unmounting inactive tab views on switch (`src/App.tsx:152-201`).
  - Root mutations (`handleSaveBooking`, `handleSyncQueued`, `handleResolveException`, `handleUpdateWaybillStatus`, `handleAcknowledgeHandover`) update React `useState` arrays synchronously and surface transient notifications via `showToast`.
- **Feature Modules:**
  - **`DashboardView.tsx`:** Displays NH-209 route header, `BASELINE_SHIFT`-anchored KPIs via `computeShiftTotals`, Connecting Hub summary, Revenue Split bar, interactive exception resolution modal (`useAccessibleDialog`), static `INITIAL_DEPOTS` cards, quick actions, and top 6 `waybills`.
  - **`NewBookingView.tsx`:** Implements manual LR input (`40001–45000`, `defaultLr` starting at `40895`), duplicate check against local `waybills`, 5-stop destination selector, frequent sender presets, `depot`/`office`/`door` delivery mode (`+₹150`), dynamic `ParcelItem[]` editor, gloved `NumericKeypadDrawer`, `paid`/`to-pay`/`account` calculator, E-Way 12-digit check, and preview/save into `WaybillReceiptModal`.
  - **`TrackLrView.tsx`:** Search input (`lrNumber`, `lrCode`, `senderName`, `receiverName`, `destinationCity`), status filter chips, and one-way `Mark Delivered` action (`status = 'Delivered'`).
  - **`TripsView.tsx` & `CorridorTracker.tsx`:** Displays interactive 5-stop SVG corridor tracker (`1. Coimbatore (CBE)` -> `2. Thalavadi (THL)` -> `3. Chamarajanagar (CMR)` -> `4. Nanjangud (NJG)` -> `5. Mysore (MYS)`) explicitly labeled non-GPS (`Trip progress visualisation (checkpoint-based — not live GPS)`), arrow-key focus transfer across SVG nodes, and truck manifest/cash handover cards.
  - **`AccountsView.tsx` & `dailyClosing.ts`:** Reuses `computeShiftTotals`, triggers driver cash handover reconciliation, exports UTF-8 BOM CSV (`downloadDailyClosingCsv`) with spreadsheet formula-injection escaping, and exports A4 `jsPDF` manifests (`exportDailyClosingPdf`).

---

## 3. Existing Data Models and `localStorage` Implementation

- **Storage Keys (Exactly Two Across Entire Repository):**
  1. `'rajagopal_roadways_state_v1'` (`src/App.tsx:26`): Serializes `{ waybills, exceptions, trips }` on every React state change (`useEffect` at `lines 65-74`). `loadInitialState()` (`lines 34-51`) validates only `Array.isArray(...)` for those 3 arrays, falling back silently to `INITIAL_WAYBILLS`, `INITIAL_EXCEPTIONS`, and `INITIAL_TRIPS`. Storage write quota errors are swallowed (`catch {}` at `lines 71-73`).
  2. `'rajagopal_roadways_lang_v1'` (`src/i18n/I18nContext.tsx:4`): Persists `'en' | 'ta' | 'kn'`.
- **Domain Interfaces (`src/types.ts`):**
  - Persisted: `Waybill` (embeds `ParcelItem[]`), `LogisticsException`, `TripUnit`.
  - Static/UI: `TabId`, `DestinationCode`, `DeliveryMode`, `PaymentType`, `PaidInstrument`, `ParcelType`, `WaybillStatus`, `DepotNode`, `FrequentSender`, `DestinationOption`.
  - Inline/Derived: `PersistedState` (`App.tsx:28-32`), `ShiftTotals` & `DailyClosingExportOptions` (`dailyClosing.ts`), `KeypadTarget` (`NumericKeypadDrawer.tsx`), `CorridorStopConfig` (`CorridorTracker.tsx`), `BASELINE_SHIFT` (`initialData.ts:275-291`).
- **Ephemeral States Lost on Tab Switch or Refresh:**
  - `closingSubmitted` (`AccountsView.tsx:33`) resets whenever the user navigates away from the Accounts tab or refreshes.
  - `isOnline` (`App.tsx:57`) resets to `true` on refresh.
  - Unsaved booking drafts in `NewBookingView` reset on tab switch or refresh.
- **Cross-Check Confirmation vs. 5A & 5B.1 Docs:**
  - Verified accurate against `STEP-5A`: no `sessionStorage`, no `indexedDB`, `closingSubmitted` volatility verified at `AccountsView.tsx:33`, and unlinked `toPayTotal` (`₹28,450+`) vs `INITIAL_TRIPS` `cashToReconcile` (`₹28,000`) confirmed in `initialData.ts:232-291`.
  - Verified accurate against `STEP-5B-1` & `STEP-5B-1-R1`: hardcoded `₹850` prototype override at `NewBookingView.tsx:144-150` confirmed (including omission of `items[1].weightKg` check), four legacy `INITIAL_WAYBILLS` freight figures (`₹1,450`, `₹820`, `₹2,100`, `₹680`) verified verbatim, and static date `'Wed, 09 Dec 2026'` / persona `'R. Rajesh (CBE-08)'` verified in `dailyClosing.ts:138, 145, 217, 239, 268, 380`.

---

## 4. Current Dependencies and Versions

Inspected from `package.json` and resolved versions in `package-lock.json`:

| Type | Package | `package.json` Spec | `package-lock.json` Resolved | Role |
|---|---|---|---|---|
| Runtime | `react` | `^19.0.0` | `19.3.1` | UI component runtime |
| Runtime | `react-dom` | `^19.0.0` | `19.3.1` | DOM renderer |
| Runtime | `lucide-react` | `^0.469.0` | `0.469.0` | UI SVG icons |
| Runtime | `jspdf` | `^4.2.1` | `4.2.1` | Client A4 PDF export generation |
| Dev | `vite` | `^6.0.11` | `6.4.6` | Dev server & bundler |
| Dev | `@vitejs/plugin-react` | `^4.3.4` | `4.7.0` | React JSX transform & HMR |
| Dev | `typescript` | `^5.7.2` | `5.9.3` | Strict type-checker (`strict: true`) |
| Dev | `tailwindcss` | `^3.4.17` | `3.4.19` | Utility CSS framework |
| Dev | `autoprefixer` | `^10.4.20` | `10.7.1` | CSS vendor prefixing |
| Dev | `postcss` | `^8.4.49` | `8.5.34` | CSS transform pipeline |
| Dev | `vitest` | `^5.1.2` | `5.1.2` | Test runner |
| Dev | `@testing-library/react` | `^16.3.3` | `16.3.3` | Component & integration test utilities |
| Dev | `@testing-library/jest-dom` | `^8.0.0` | `8.0.0` | DOM assertion matchers |
| Dev | `@testing-library/user-event` | `^14.6.14` | `14.6.14` | Realistic user interaction simulation |
| Dev | `@types/react` | `^19.0.0` | `19.3.3` | React TypeScript definitions |
| Dev | `@types/react-dom` | `^19.0.0` | `19.3.0` | React DOM TypeScript definitions |
| Dev | `jsdom` | `^31.0.1` | `31.0.1` | Browser DOM test environment |
| Override | `rollup` | `npm:@rollup/wasm-node@^4.30.1` | — | Avoids native `.node` addon blocking under Windows App Control |

---

## 5. Existing Tests and Build Configuration

- **TypeScript (`tsconfig.json`):** `target: "ES2020"`, `strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, `noFallthroughCasesInSwitch: true`, `noEmit: true`, `include: ["src"]` (meaning any future backend folder inside the repo must keep its own `tsconfig.json` or live outside `"src"` so `tsc -b` does not pull Node server code into browser compilation).
- **Vite (`vite.config.ts`):** Uses `@vitejs/plugin-react` only. No `server.proxy`, no PWA service worker plugin, and no custom `manualChunks` configured (`npm run build` outputs a >500 kB chunk notice due to `jspdf`/`html2canvas` bundled into the main chunk).
- **Vitest (`vitest.config.ts` & `src/test/setup.ts`):** Uses `jsdom`, `globals: true`, `css: false`, auto-cleanup after each test, and polyfills `window.scrollTo`, `URL.createObjectURL`, and `URL.revokeObjectURL`.
- **Existing Test Coverage (`npm test` -> `3` test files, `10` tests):**
  1. `src/utils/dailyClosing.test.ts` (4 tests): baseline math, booking delta aggregation across Cash/UPI/To-Pay/Connecting, UTF-8 BOM CSV with formula neutralization, binary `%PDF-` generation.
  2. `src/components/AccountsView.test.tsx` (3 tests): shift ledger display, CSV/PDF spy trigger + toast notifications, driver cash reconciliation + closing button lock.
  3. `src/App.regression.test.tsx` (3 tests): end-to-end 5-stop Dashboard + `CBE-40895` booking + surcharge toggle + Dashboard totals update, `TripsView` + `CorridorTracker` keyboard/trip navigation, `EN`/`தமிழ்`/`ಕನ್ನಡ` switching + Accounts export labels.

---

## 6. Existing API / Backend Infrastructure

**None.** Verified by source inspection and codebase search:
- Zero occurrences of `fetch(`, `axios`, `XMLHttpRequest`, `WebSocket`, or `EventSource` in `src/`.
- No backend directory, HTTP server, Express/Fastify dependencies, or `.env` configuration files exist.
- All "network" and hardware-integration points in the current UI are local simulations (`Header` `onToggleOnline` toggle, `handleSyncQueued` setting `synced = true` in state, barcode button finding next free local LR at `NewBookingView.tsx:359-364`, voice/camera buttons displaying toast notifications at `lines 494-508`, OCR button filling a fixed E-Way string at `lines 1198-1201`).

---

## 7. Existing Database Infrastructure

**None.**
- Zero database drivers (`pg`, `postgres`), ORMs (`drizzle-orm`, `prisma`), SQL migrations, connection pools, Docker Compose manifests, or IndexedDB wrappers (`idb`, `dexie`) exist.
- Persistence relies solely on synchronous JSON serialization to browser `localStorage['rajagopal_roadways_state_v1']` supplemented by hardcoded TypeScript seed/baseline structures (`INITIAL_*`, `BASELINE_SHIFT`) in `src/data/initialData.ts`.

---

## 8. Security and Authentication Gaps

Cross-checked against `STEP-5A` and `STEP-5B-1` requirements:
1. **No Authentication or Session Management:** Any visitor to the app URL operates immediately with full read/write capability; no login, password hashing, JWT access token, or HTTP-only refresh session exists.
2. **Hardcoded Identity & Audit Attribution:** UI and exports hardcode `'R. Rajesh (Supervisor CBE-08)'` / `'RR'` / `'Depot CBE-01'` (`Header.tsx`, `NewBookingView.tsx`, `dailyClosing.ts`). Multi-account attribution across `owner`, `admin`, `booking_operator`, `delivering_operator`, and `driver` is absent.
3. **No Financial Visibility Isolation:** Dashboard, Track LR, and Accounts expose company-wide revenue (`₹84,250+`), Cash/UPI splits, and all trip cash totals to every user instead of restricting company-wide totals to `owner` and `admin`.
4. **No Location, Trip, or Assignment Authorization:** Any operator can reconcile any truck's cash (`TripsView`, `AccountsView`) or mark any waybill `'Delivered'` (`TrackLrView`) regardless of depot assignment or active trip responsibility.
5. **No Period Locks or Immutable Audit Trail:** `closingSubmitted` resets on unmount; no server-enforced period lock blocks post-closing edits, and there is no append-only audit log for cancellations, freight edits, custody transfers, or reopenings.
6. **Client-Side LR & Freight Authority Without Server Constraints:** Duplicate LR detection checks local state only, and monetary totals rely solely on client memory/storage without server-validated constraints or immutable booking freight snapshots.
7. **Untrusted Browser Persistence:** Storing mutable operational ledgers unencrypted in `localStorage` exposes records to accidental cache clears, single-origin cross-tab overwrite races, and silent `QuotaExceededError` data loss.

---

## 9. Integration Risks When Introducing Fastify and PostgreSQL

| # | Integration Risk | Root Cause in Current Codebase / Environment | Concrete Mitigation Required in 5B.2+ |
|---|---|---|---|
| **1** | **TypeScript Build Boundary Contamination (`tsconfig.json`)** | `tsconfig.json` includes all of `src/` (`noEmit`, browser DOM libs); `npm run build` runs `tsc -b && vite build`. Putting Fastify/Node code inside `src/` or sharing Node-only imports breaks frontend build. | Isolate backend in a separate root directory (`backend/`) with its own `package.json` & `tsconfig.json`, sharing only pure DTO/domain types or keeping clean API contracts. |
| **2** | **Native Node Addon Blocking on Windows** | Existing `package.json` required `rollup -> @rollup/wasm-node` override due to Windows Application Control restrictions on native `.node` binaries. Heavy native C++ DB/crypto addons (e.g., native `bcrypt`) may trigger host addon blocks during local dev/tests. | Prefer pure-JS or Node built-in modules (`pg` pure JS, Node `crypto.scrypt` / `@node-rs` only if verified, `fastify` + pure-TS/JS stack, `drizzle-orm` or raw typed `pg` queries). Verify `vitest` / backend tests cleanly on Windows. |
| **3** | **Migration Collision & Legacy/QA Data Corruption** | Live browser currently holds `rajagopal_roadways_state_v1` (including `INITIAL_WAYBILLS`, `CBE-40895` whose real physical status is uncertain per Decision #6, and 4 legacy seed freight amounts from `initialData.ts`). Naive backend cutover could erase `localStorage` or treat `BASELINE_SHIFT` / `CBE-40895` as live revenue. | Build Stage 5B.4 non-destructive export/backup + `migration_batches` importer: keep `rajagopal_roadways_state_v1` intact, preserve `CBE-40895` as `record_classification = 'uncertain'`, preserve the 4 legacy freight values (`legacy_preserved`), and retire `BASELINE_SHIFT` cleanly from live DB sums. |
| **4** | **Breaking Existing Freight & Closing Regression Tests** | `App.regression.test.tsx`, `AccountsView.test.tsx`, and `dailyClosing.test.ts` assert current `BASELINE_SHIFT` math (`148` -> `149` LRs, `₹84,250` -> `₹85,250`) and synchronous `NewBookingView` behavior (`₹1,000` / `₹850`). Abruptly changing component props without test preservation breaks CI confidence. | Keep UI components cleanly layered (`App.tsx` API/outbox hooks introduced incrementally; preserve `computeShiftTotals` helper behavior for unit coverage until server DTO migration replaces mock baseline cleanly). |
| **5** | **Synchronous React Mutation Assumptions vs. Async / Offline Queueing** | `handleSaveBooking`, `handleResolveException`, `handleAcknowledgeHandover`, `handleUpdateWaybillStatus` (`App.tsx:86-118`) assume immediate synchronous success and immediately advance `lrNumber` (`NewBookingView.tsx:261-266`). Network errors, `409 Conflict` duplicate LRs, or `423`/`P0001` period locks are unhandled today. | Refactor mutations to async state transitions with optimistic UI states, UUID `client_mutation_id` idempotency keys, IndexedDB outbox queue, and explicit conflict/error recovery banners. |
| **6** | **Flexible Freight Pricing vs. Client Override Removal** | `NewBookingView.tsx:143-155` embeds a hardcoded `₹850` seed branch (`isInitialTwoItems`, missing `item-2` weight check) and locks base freight calculation to UI state. Flexible pricing (`Task 5B.1-R1`) requires operator-entered final freight, advisory history suggestions, and optional Owner consultation note without locking against `tariff_rules`. | Remove `isInitialTwoItems`, query `waybills` customer/parcel history asynchronously as non-blocking suggestions, accept operator final paise values on Fastify, validate arithmetic (`total = base + door + stationery`), and log `waybill_freight_history`. |
| **7** | **Role & DTO Redaction Across Existing Views** | `DashboardView`, `TrackLrView`, `TripsView`, and `AccountsView` currently assume all users see all LRs, all trip cash balances, and company-wide totals. | Implement backend role projection (`owner`/`admin` full totals vs. scoped views for `booking_operator`, `delivering_operator`, `driver`) and hide restricted navigation tabs/KPI cards in the React shell based on authenticated user claims. |
| **8** | **Photo Uploads & Transcript-Only AI Security** | Step 5B.1 adds EOD LR book photo uploads (`physical_lr_evidence_photos`) and Smart AI Voice Typing (`ai_voice_transcripts`). Large photos cannot fit in `localStorage`, and client bundles must never embed AI API keys. | Stream photos via multipart/presigned upload to object storage (never `localStorage`), proxy AI cleanup strictly through Fastify under `zdr_policy_verified = TRUE` with `audio_retained = FALSE`. |

---

## 10. Recommended Backend Folder Structure and Integration Architecture

### 10.1 Recommended Co-Located Monorepo Structure
Keep the existing root Vite + React frontend structure untouched (`src/`, `index.html`, `vite.config.ts`, `vitest.config.ts`) and add an isolated `backend/` package in the repository root:

```text
rajagopal-roadways-app/
├── src/                                  # Existing React 19 + Vite PWA frontend
│   ├── api/                              # (Planned 5B.2+) Typed HTTP client + auth interceptor
│   ├── offline/                          # (Planned 5B.6) IndexedDB store + outbox sync engine
│   └── ...                               # Existing components, hooks, i18n, utils preserved
├── shared/                               # (Optional) Pure TS DTO interfaces shared by frontend & backend
├── backend/                              # Isolated Fastify + PostgreSQL API workspace
│   ├── package.json                      # Fastify, pg, zod, vitest/supertest, pure-TS build
│   ├── tsconfig.json                     # Node ESM strict TS config (rootDir: src, outDir: dist)
│   ├── .env.example                      # DATABASE_URL, JWT secrets, IST/TZ config, S3/R2 & AI env placeholders
│   ├── migrations/                       # Ordered forward-only SQL migrations matching Stage 5B.1 DDL
│   │   ├── 001_extensions_core_rbac.sql  # depots, users, user_depot_scopes, refresh_sessions, counters
│   │   ├── 002_lr_books_reconciliation.sql # lr_books, daily_lr_openings, lr_leaf_events, EOD photos/discrepancies
│   │   ├── 003_waybills_freight_custody.sql # tariff_rules (advisory), waybills, items, freight/delivery/custody/incidents
│   │   ├── 004_ledger_closings_audit.sql # settlements, ledger_entries, daily_closings, ai_voice_transcripts, audit_logs
│   │   ├── 005_triggers_immutability_locks.sql # append-only triggers, monotonic LR, EOD gate, period locks
│   │   └── 006_seed_corridor_reference.sql # CBE-01..MYS depots, CBE-C1 counter, optional reference tariff_rules
│   └── src/
│       ├── server.ts                     # Fastify bootstrap, CORS, helmet/cookies, error handler, healthcheck
│       ├── config/env.ts                 # Validated environment schema (zod)
│       ├── db/
│       │   ├── pool.ts                   # PostgreSQL pg.Pool + transactional helper with SERIALIZABLE/FOR UPDATE support
│       │   └── queries/                  # Parameterized SQL queries & DTO mappers
│       ├── plugins/
│       │   ├── auth.ts                   # JWT verification + HTTP-only refresh session rotation
│       │   ├── rbac.ts                   # Role + depot scope + trip/assignee authorization guards
│       │   └── idempotency.ts            # client_mutation_id outbox deduplication middleware
│       ├── modules/
│       │   ├── auth/                     # /api/auth/login, /refresh, /logout, /me
│       │   ├── waybills/                 # /api/waybills (atomic LR allocation, flexible freight history, void, status)
│       │   ├── freight/                  # /api/freight/history (advisory customer/parcel lookup, consultation notes)
│       │   ├── delivery/                 # Assign/reassign delivery, custody transfer ack, POD confirm, incidents
│       │   ├── collections/              # /api/waybills/:id/collections (separate from delivery confirmation)
│       │   ├── trips/                    # /api/trips, manifest loading, derived To-Pay driver cash settlements
│       │   ├── lr-reconciliation/        # Daily LR openings, leaf events, EOD photo upload + discrepancy verification
│       │   ├── closings/                 # /api/closings (IST closing gate, submit, approve, reopen, reapprove, CSV/PDF)
│       │   ├── migration/                # Non-destructive localStorage inspection & CBE-40895 reconciliation endpoints
│       │   ├── ai-voice/                 # /api/ai/voice-cleanup (3 allowed scopes, ZDR proxy, transcript-only)
│       │   └── admin/                    # Users, depot scopes, LR book activation (owner/admin only)
│       └── utils/
│           ├── istDate.ts                # Asia/Kolkata (00:00–23:59 IST) shift_date utilities
│           └── money.ts                  # Integer paise helpers
└── docs/                                 # Architecture, schema specs, and audit reports
```

### 10.2 Integration Architecture Summary
1. **Local Development Bridge:** Add Vite `server.proxy` forwarding `/api` to Fastify (`http://localhost:3001`) so cookies/CORS behave identically to same-origin production deployment.
2. **Incremental Cutover Compatibility:** Retain the existing `localStorage['rajagopal_roadways_state_v1']` reader as a read-only migration detector (`Step 5B.4`), never wiping or altering existing data automatically, and introduce backend-backed endpoints stage by stage under approval gates `5B.2` -> `5B.7`.
3. **Production Deployment Portability:** Fastify serves REST endpoints (`/api/v1/*`) + presigned/streamed EOD photo uploads against any standard managed PostgreSQL 16+ instance (`DATABASE_URL` + TLS), with zero vendor-proprietary BaaS coupling.
