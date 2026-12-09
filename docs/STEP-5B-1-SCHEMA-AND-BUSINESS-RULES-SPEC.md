# Rajagopal Roadways — Step 5B.1: Final Database Schema, Constraints & Business-Rule Specification

**Stage:** `5B.1` — Final Business Rules Consolidation, Quality Audit & Approval Readiness  
**Approval Gate:** **Ready for Final Stage 5B.1 Approval (Pre-Stage 5B.2 Cloud PostgreSQL & Fastify Foundation)**  
**Repository:** `ergcbe/Rajagopal-Roadways-App` (`main`)  
**Corridor:** Coimbatore (`CBE`) – Thalavadi (`THL`) – Chamarajanagar (`CMR`) – Nanjangud (`NJG`) – Mysore (`MYS`) (`NH-209`)

---

## 1. Scope & Core Architectural Guarantees

This specification finalizes the **PostgreSQL 16+** relational schema, **Fastify REST API** authorization/business rules, **Physical LR Book Reconciliation**, **Delivery Responsibility & Refusal Controls**, **Smart AI Voice Typing** privacy/safety rules, and the **6 Founder Decisions** for Rajagopal Roadways:

1. **Preservation of Approved Step 5A / 5B Foundation:** Retains all reliability mechanisms — atomic single-counter LR allocation, trip assignment history, append-only status history, derived driver cash settlements, separated accounts ledger, persistent daily closings with period locks, optimistic concurrency (`version`) + offline idempotency (`client_mutation_id`), immutable audit logs, and non-destructive migration classification.
2. **Money, Flexible Freight & Numeric Precision:** All monetary values use integer **paise** (`BIGINT`, e.g. `₹850.00 = 85000`); weights and GPS coordinates use exact `NUMERIC`. Booking Operators determine final freight (`base_freight_paise`, `door_surcharge_paise`, `stationery_paise`) using historical customer/parcel references or optional estimates; historical rates are **advisory only**. The server validates non-negative arithmetic consistency (`total = base + door + stationery`), locks agreed booking freight against retroactive rate changes, audits any freight edits, and computes all shift collections, variances, and closings from persisted booking records.
3. **Timestamps & IST Operational Dates:** All timestamps use `TIMESTAMPTZ` (UTC). Operational dates (`shift_date DATE`) strictly follow **00:00 to 23:59 India Standard Time (`Asia/Kolkata`, UTC+05:30)** consistently across booking, trips, collections, settlements, LR reconciliation, and daily closing.
4. **Role & Location Isolation:** Server-enforced permissions for the 5 operational roles (`owner`, `admin`, `booking_operator`, `delivering_operator`, `driver`) with depot, trip, and shipment responsibility scoping. Company-wide financial totals are **strictly restricted to `owner` and `admin`**.
5. **Separated Operational Domains:** Booking-time delivery assignment, immutable reassignment (revoking previous assignee access), physical parcel custody transfer with acknowledgment, physical delivery confirmation, payment collection, and failed-delivery/refusal incidents are independent audited workflows.
6. **Bounded, Transcript-Only Smart AI Voice Typing:** Applies **only** to voice-based booking, delivery reports, and driver updates; stores `raw_transcript` and `cleaned_transcript` with **zero original audio retention**; keeps provider keys server-side under verified zero-data-retention contracts; and requires human confirmation before submission.

---

## 2. Entity-Relationship Overview

```text
depots ──┬──< users (role: owner | admin | booking_operator | delivering_operator | driver)
         │       └──< user_depot_scopes (multi-depot/location permissions)
         ├──< booking_counters ──< lr_books (active/exhausted/retired, GiST no-overlap)
         │       ├──< daily_lr_openings (auto-continued daily opening LR log)
         │       ├──< lr_leaf_events (append-only: issued/unused_leaf_cancelled/spoiled/skipped/quarantined)
         │       └──< physical_lr_reconciliations (EOD physical vs digital reconciliation + closing gate)
         │               ├──< physical_lr_evidence_photos (append-only photo proof + SHA-256)
         │               └──< lr_discrepancy_items (already-used physical LR & gap resolution queue)
         ├──< trips (driver_user_id -> users, origin_depot_id, current_depot_id, shift_date)
         ├──< waybills (UNIQUE(lr_prefix, lr_number), record_classification, record_source)
         │       ├──< waybill_items
         │       ├──< waybill_freight_history (append-only freight change audit + consultation tracking)
         │       ├──< waybill_trip_assignments (truck manifest history + uq_waybill_current_trip)
         │       ├──< waybill_delivery_assignment_events (append-only responsibility history)
         │       ├─── waybill_current_delivery (1:1 current assignee projection for access control)
         │       ├──< parcel_custody_transfers (append-only physical chain + receiver ack + GPS)
         │       ├──< delivery_confirmations (physical POD independent of payment + GPS)
         │       ├──< waybill_payment_collections (cash/UPI receipts independent of delivery)
         │       ├──< delivery_incidents (7 failed reasons + mandatory refusal explanation + GPS)
         │       ├──< waybill_status_history (append-only status transitions)
         │       └──< logistics_exceptions
         ├──< driver_cash_settlements ──< driver_cash_settlement_events (append-only)
         ├──< ledger_entries (append-only financial ledger across all buckets)
         └──< daily_closings (UNIQUE(depot_id, shift_date), revision_no) ──< daily_closing_events

Cross-cutting:
- tariff_rules (optional reference pricing suggestions ONLY — never compulsory or authoritative)
- ai_voice_transcripts (transcript-only raw + cleaned; audio_retained = FALSE; 3 scopes only)
- audit_logs (append-only trigger-protected actor + before/after JSONB + audit_identity_ref)
- sync_idempotency_keys (offline outbox replay protection)
- migration_batches & migration_record_logs (non-destructive Step 5B.4 import reconciliation)
```

---

## 3. PostgreSQL 16+ Schema Specification (Consolidated DDL)

> Requires extensions `pgcrypto` (`gen_random_uuid()`) and `btree_gist` (`EXCLUDE USING gist` on LR number ranges).

### 3.1 Organization, Users, Multi-Account Scoping & Booking Counters

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE depots (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code            VARCHAR(10) UNIQUE NOT NULL, -- 'CBE-01', 'THL', 'CMR', 'NJG', 'MYS'
  stop_code       VARCHAR(10) NOT NULL,        -- 'CBE', 'THL', 'CMR', 'NJG', 'MYS'
  name            TEXT NOT NULL,
  is_origin_hub   BOOLEAN NOT NULL DEFAULT FALSE,
  corridor_order  SMALLINT NOT NULL UNIQUE CHECK (corridor_order BETWEEN 1 AND 10),
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_code   VARCHAR(24) UNIQUE NOT NULL, -- e.g. 'OWN-01', 'ADM-01', 'CBE-08', 'DEL-03', 'DRV-14'
  full_name       TEXT NOT NULL,
  phone           VARCHAR(20),
  password_hash   TEXT NOT NULL,
  role            VARCHAR(32) NOT NULL CHECK (role IN (
                    'owner',
                    'admin',
                    'booking_operator',
                    'delivering_operator',
                    'driver'
                  )),
  home_depot_id   UUID NOT NULL REFERENCES depots(id),
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  failed_attempts SMALLINT NOT NULL DEFAULT 0,
  locked_until    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Explicit depot/location access grants supporting multiple individual staff accounts per depot
CREATE TABLE user_depot_scopes (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  depot_id         UUID NOT NULL REFERENCES depots(id),
  can_book         BOOLEAN NOT NULL DEFAULT FALSE,
  can_deliver      BOOLEAN NOT NULL DEFAULT FALSE,
  can_view_reports BOOLEAN NOT NULL DEFAULT FALSE,
  granted_by       UUID REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, depot_id)
);

CREATE TABLE refresh_sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash      TEXT UNIQUE NOT NULL,
  device_label    TEXT,
  expires_at      TIMESTAMPTZ NOT NULL,
  revoked_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE booking_counters (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  depot_id        UUID NOT NULL REFERENCES depots(id),
  counter_code    VARCHAR(20) UNIQUE NOT NULL, -- Initial rollout: 'CBE-C1'
  name            TEXT NOT NULL,
  is_enabled      BOOLEAN NOT NULL DEFAULT FALSE, -- Only 'CBE-C1' = TRUE at initial launch
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Initial rollout guard: enforce at most 1 enabled booking counter until multi-counter phase is approved
CREATE UNIQUE INDEX uq_single_enabled_counter_initial
  ON booking_counters ((is_enabled))
  WHERE is_enabled = TRUE;
```

### 3.2 LR Books, Daily Continuation, Leaf Events & End-of-Day Physical Reconciliation

```sql
CREATE TABLE lr_books (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  depot_id          UUID NOT NULL REFERENCES depots(id),
  counter_id        UUID NOT NULL REFERENCES booking_counters(id),
  lr_prefix         VARCHAR(10) NOT NULL DEFAULT 'CBE',
  range_start       INTEGER NOT NULL CHECK (range_start >= 1),
  range_end         INTEGER NOT NULL CHECK (range_end >= range_start),
  next_number       INTEGER NOT NULL,
  status            VARCHAR(16) NOT NULL CHECK (status IN ('active', 'exhausted', 'retired')),
  physical_verified BOOLEAN NOT NULL DEFAULT FALSE,
  verified_by       UUID REFERENCES users(id),
  verified_at       TIMESTAMPTZ,
  created_by        UUID NOT NULL REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  version           INTEGER NOT NULL DEFAULT 1,
  CHECK (next_number BETWEEN range_start AND range_end + 1),
  -- Prevent overlapping LR ranges for the same prefix across all books
  CONSTRAINT ex_lr_books_no_overlap EXCLUDE USING gist (
    lr_prefix WITH =,
    int4range(range_start, range_end, '[]') WITH &&
  )
);

-- At most one active book per counter at any time
CREATE UNIQUE INDEX uq_one_active_lr_book_per_counter
  ON lr_books (counter_id)
  WHERE status = 'active';

-- Daily LR opening record preserving safe automatic continuation across IST days (00:00–23:59 IST)
CREATE TABLE daily_lr_openings (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  depot_id                  UUID NOT NULL REFERENCES depots(id),
  counter_id                UUID NOT NULL REFERENCES booking_counters(id),
  lr_book_id                UUID NOT NULL REFERENCES lr_books(id),
  shift_date                DATE NOT NULL, -- IST date
  previous_closing_lr       INTEGER,
  opening_lr_number         INTEGER NOT NULL,
  continuation_mode         VARCHAR(24) NOT NULL CHECK (continuation_mode IN (
                              'initial_opening', 'auto_continued', 'manual_book_switch'
                            )),
  physical_leaf_confirmed   BOOLEAN NOT NULL DEFAULT FALSE,
  opened_by                 UUID NOT NULL REFERENCES users(id),
  opened_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  notes                     TEXT,
  UNIQUE (counter_id, shift_date),
  CHECK (previous_closing_lr IS NULL OR continuation_mode = 'manual_book_switch' OR opening_lr_number = previous_closing_lr + 1)
);

-- Append-only leaf lifecycle tracking.
-- Distinguishes unused physical leaf cancellations from issued-booking voids; never allows silent reuse.
CREATE TABLE lr_leaf_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lr_book_id      UUID NOT NULL REFERENCES lr_books(id),
  lr_prefix       VARCHAR(10) NOT NULL,
  lr_number       INTEGER NOT NULL,
  event_type      VARCHAR(32) NOT NULL CHECK (event_type IN (
                    'issued',
                    'unused_leaf_cancelled', -- Unused physical paper leaf cancelled before booking
                    'spoiled_leaf',
                    'skipped_leaf',
                    'unused_quarantined'
                  )),
  reason          TEXT,
  actor_user_id   UUID NOT NULL REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (lr_prefix, lr_number),
  CHECK (event_type = 'issued' OR (reason IS NOT NULL AND length(trim(reason)) >= 10))
);

-- Mandatory End-of-Day Physical LR Book Reconciliation
-- Keeps closing_gate_status separate from discrepancy_status so authorizing a closing exception
-- NEVER hides or marks unresolved discrepancies as resolved.
CREATE TABLE physical_lr_reconciliations (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  depot_id                    UUID NOT NULL REFERENCES depots(id),
  counter_id                  UUID NOT NULL REFERENCES booking_counters(id),
  lr_book_id                  UUID NOT NULL REFERENCES lr_books(id),
  shift_date                  DATE NOT NULL, -- IST date
  expected_last_issued_lr     INTEGER,
  reported_last_issued_lr     INTEGER,
  expected_next_unused_lr     INTEGER NOT NULL,
  reported_next_unused_lr     INTEGER NOT NULL,
  digital_issued_count        INTEGER NOT NULL CHECK (digital_issued_count >= 0),
  digital_voided_count        INTEGER NOT NULL CHECK (digital_voided_count >= 0),
  unused_cancelled_count      INTEGER NOT NULL CHECK (unused_cancelled_count >= 0),
  skipped_spoiled_count       INTEGER NOT NULL CHECK (skipped_spoiled_count >= 0),
  has_discrepancy             BOOLEAN NOT NULL,
  discrepancy_status          VARCHAR(24) NOT NULL CHECK (discrepancy_status IN (
                                'none', 'open_discrepancy', 'admin_verified'
                              )),
  discrepancy_summary         TEXT,
  closing_gate_status         VARCHAR(32) NOT NULL CHECK (closing_gate_status IN (
                                'pending_photos',
                                'matched',
                                'blocked_discrepancy',
                                'admin_verified',
                                'exception_authorized'
                              )),
  submitted_by                UUID NOT NULL REFERENCES users(id),
  submitted_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_by                 UUID REFERENCES users(id),
  verified_at                 TIMESTAMPTZ,
  verification_notes          TEXT,
  exception_authorized_by     UUID REFERENCES users(id),
  exception_authorized_at     TIMESTAMPTZ,
  exception_reason            TEXT,
  version                     INTEGER NOT NULL DEFAULT 1,
  UNIQUE (counter_id, lr_book_id, shift_date),
  CHECK (NOT has_discrepancy OR (discrepancy_summary IS NOT NULL AND length(trim(discrepancy_summary)) >= 5)),
  CHECK (
    closing_gate_status <> 'exception_authorized'
    OR (exception_authorized_by IS NOT NULL AND exception_reason IS NOT NULL AND length(trim(exception_reason)) >= 15)
  ),
  CHECK (discrepancy_status <> 'admin_verified' OR (verified_by IS NOT NULL AND verified_at IS NOT NULL))
);

-- Individual physical LR discrepancies / already-used physical LR referrals (retained visibly until Admin verifies)
CREATE TABLE lr_discrepancy_items (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reconciliation_id     UUID REFERENCES physical_lr_reconciliations(id),
  depot_id              UUID NOT NULL REFERENCES depots(id),
  lr_book_id            UUID REFERENCES lr_books(id),
  lr_prefix             VARCHAR(10) NOT NULL DEFAULT 'CBE',
  lr_number             INTEGER NOT NULL,
  discrepancy_type      VARCHAR(40) NOT NULL CHECK (discrepancy_type IN (
                          'already_used_without_digital',
                          'missing_physical_leaf',
                          'uncertain_migration_record',
                          'counter_sequence_mismatch',
                          'unexplained_skip_or_cancel'
                        )),
  digital_search_summary JSONB NOT NULL, -- Results of checking waybills, lr_leaf_events, audit_logs, migration_record_logs
  resolution_status     VARCHAR(32) NOT NULL DEFAULT 'unresolved_admin_review'
                        CHECK (resolution_status IN (
                          'unresolved_admin_review',
                          'reconciled_existing_booking',
                          'historical_record_created',
                          'classified_qa',
                          'classified_cancelled_leaf',
                          'classified_unused_quarantined'
                        )),
  resolved_waybill_id   UUID, -- Populated when matched or historical record created
  referred_by           UUID NOT NULL REFERENCES users(id),
  referred_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_by           UUID REFERENCES users(id),
  resolved_at           TIMESTAMPTZ,
  resolution_notes      TEXT,
  CHECK (resolution_status = 'unresolved_admin_review' OR (resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND resolution_notes IS NOT NULL))
);

CREATE INDEX idx_lr_discrepancy_open
  ON lr_discrepancy_items (depot_id, resolution_status)
  WHERE resolution_status = 'unresolved_admin_review';

-- Immutable physical LR book photographic evidence
CREATE TABLE physical_lr_evidence_photos (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reconciliation_id   UUID REFERENCES physical_lr_reconciliations(id),
  discrepancy_item_id UUID REFERENCES lr_discrepancy_items(id),
  depot_id            UUID NOT NULL REFERENCES depots(id),
  counter_id          UUID NOT NULL REFERENCES booking_counters(id),
  lr_book_id          UUID NOT NULL REFERENCES lr_books(id),
  shift_date          DATE NOT NULL,
  operator_user_id    UUID NOT NULL REFERENCES users(id),
  photo_role          VARCHAR(32) NOT NULL CHECK (photo_role IN (
                        'latest_used_lr_page',
                        'next_unused_lr_page',
                        'already_used_leaf_proof',
                        'cancelled_leaf_proof',
                        'exception_proof'
                      )),
  storage_object_key  TEXT NOT NULL,
  sha256_checksum     CHAR(64) NOT NULL,
  mime_type           VARCHAR(64) NOT NULL,
  file_size_bytes     INTEGER NOT NULL CHECK (file_size_bytes > 0),
  captured_at         TIMESTAMPTZ NOT NULL,
  uploaded_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  audit_identity_ref  TEXT NOT NULL,
  client_mutation_id  UUID UNIQUE,
  CHECK (reconciliation_id IS NOT NULL OR discrepancy_item_id IS NOT NULL)
);

CREATE INDEX idx_phys_lr_photos_reconciliation
  ON physical_lr_evidence_photos (reconciliation_id, photo_role);
```

### 3.3 Smart AI Voice Typing Transcripts (Transcript-Only, Zero Audio Retention)

```sql
CREATE TABLE ai_voice_transcripts (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_scope            VARCHAR(24) NOT NULL CHECK (workflow_scope IN (
                              'voice_booking', 'delivery_report', 'driver_update'
                            )),
  actor_user_id             UUID NOT NULL REFERENCES users(id),
  depot_id                  UUID NOT NULL REFERENCES depots(id),
  raw_transcript            TEXT NOT NULL,
  cleaned_transcript        TEXT NOT NULL,
  source_language           VARCHAR(16) NOT NULL CHECK (source_language IN ('en', 'ta', 'kn', 'mixed')),
  output_language           VARCHAR(16) NOT NULL,
  capabilities_applied      TEXT[] NOT NULL DEFAULT '{}', -- {'punctuation_capitalization','filler_removal','self_correction','list_formatting','grammar_translation'}
  structured_draft_jsonb    JSONB,
  critical_fields_jsonb     JSONB, -- Highlighted LR numbers, phones, quantities, weights, monetary amounts requiring confirmation
  processing_status         VARCHAR(24) NOT NULL CHECK (processing_status IN (
                              'ai_cleaned', 'fallback_raw', 'offline_raw_pending'
                            )),
  model_provider            TEXT,
  zdr_policy_verified       BOOLEAN NOT NULL DEFAULT FALSE, -- Must be TRUE before cloud AI invocation
  audio_retained            BOOLEAN NOT NULL DEFAULT FALSE CHECK (audio_retained = FALSE), -- Original audio recordings are NEVER stored
  operator_consent_at       TIMESTAMPTZ NOT NULL,
  user_confirmed            BOOLEAN NOT NULL DEFAULT FALSE,
  critical_fields_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  confirmed_at              TIMESTAMPTZ,
  linked_entity_type        VARCHAR(32),
  linked_entity_id          UUID,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (NOT user_confirmed OR confirmed_at IS NOT NULL)
);

CREATE INDEX idx_ai_voice_actor_time ON ai_voice_transcripts (actor_user_id, created_at DESC);
```

### 3.4 Optional Reference Pricing, Waybills, Historical Freight & Parcel Items

```sql
-- Optional advisory reference rates ONLY; never compulsory or restrictive on booking freight
CREATE TABLE tariff_rules (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  destination_code          VARCHAR(10) NOT NULL, -- 'THL', 'CMR', 'NJG', 'MYS', 'CONN'
  destination_label         TEXT NOT NULL,
  destination_city          TEXT NOT NULL,
  badge_text                TEXT NOT NULL,
  base_rate_per_pkg_paise   BIGINT NOT NULL CHECK (base_rate_per_pkg_paise > 0),
  pkg_multiplier_bps        INTEGER NOT NULL DEFAULT 7200,  -- 0.72
  weight_rate_paise_per_kg  INTEGER NOT NULL DEFAULT 220,   -- Rs 2.20/kg
  min_freight_paise         BIGINT NOT NULL DEFAULT 15000,  -- Rs 150.00 minimum
  door_surcharge_paise      BIGINT NOT NULL DEFAULT 15000,  -- Rs 150.00 door delivery reference
  stationery_fee_paise      BIGINT NOT NULL DEFAULT 2000,   -- Rs 20.00 reference when applied
  rounding_unit_paise       INTEGER NOT NULL DEFAULT 1000,  -- Nearest Rs 10
  is_advisory_only          BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_advisory_only = TRUE),
  effective_from            TIMESTAMPTZ NOT NULL DEFAULT now(),
  active                    BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE waybills (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_mutation_id      UUID UNIQUE,
  record_classification   VARCHAR(16) NOT NULL DEFAULT 'live'
                          CHECK (record_classification IN ('live', 'seed', 'qa', 'uncertain')),
  record_source           VARCHAR(36) NOT NULL DEFAULT 'digital_booking'
                          CHECK (record_source IN (
                            'digital_booking',
                            'offline_sync',
                            'browser_migration',
                            'physical_book_reconciliation'
                          )),
  depot_id                UUID NOT NULL REFERENCES depots(id),
  counter_id              UUID REFERENCES booking_counters(id),
  destination_depot_id    UUID REFERENCES depots(id),
  shift_date              DATE NOT NULL, -- IST operational date (00:00–23:59 IST)
  original_booking_date   DATE NOT NULL, -- Preserves physical book original date for reconciliation entries
  lr_book_id              UUID REFERENCES lr_books(id),
  lr_prefix               VARCHAR(10) NOT NULL DEFAULT 'CBE',
  lr_number               INTEGER NOT NULL CHECK (lr_number BETWEEN 1 AND 999999),
  lr_code                 VARCHAR(24) GENERATED ALWAYS AS (lr_prefix || '-' || lr_number::text) STORED,
  origin_label            TEXT NOT NULL,
  destination_code        VARCHAR(10) NOT NULL,
  destination_city        TEXT NOT NULL,
  sender_name             TEXT NOT NULL,
  sender_phone            VARCHAR(20) NOT NULL,
  receiver_name           TEXT NOT NULL,
  receiver_phone          VARCHAR(20) NOT NULL,
  delivery_mode           VARCHAR(16) NOT NULL CHECK (delivery_mode IN ('depot', 'office', 'door')),
  door_address            TEXT,
  total_packages          INTEGER NOT NULL CHECK (total_packages > 0),
  total_weight_kg         NUMERIC(10,2) NOT NULL CHECK (total_weight_kg >= 0),
  -- Flexible Freight Pricing Metadata (advisory references + final operator-agreed freight)
  reference_tariff_rule_id UUID REFERENCES tariff_rules(id), -- Optional reference only
  reference_waybill_id     UUID REFERENCES waybills(id),     -- Optional prior customer LR referenced as suggestion
  suggested_freight_paise  BIGINT CHECK (suggested_freight_paise IS NULL OR suggested_freight_paise >= 0),
  pricing_mode             VARCHAR(32) NOT NULL DEFAULT 'custom_operator' CHECK (pricing_mode IN (
                             'historical_customer_rate',
                             'modified_suggestion',
                             'custom_operator',
                             'ignored_history',
                             'reference_formula',
                             'legacy_preserved'
                           )),
  base_freight_paise      BIGINT NOT NULL CHECK (base_freight_paise >= 0), -- Final operator-decided base freight; immutable across future rate updates
  door_surcharge_paise    BIGINT NOT NULL DEFAULT 0 CHECK (door_surcharge_paise >= 0),
  stationery_paise        BIGINT NOT NULL DEFAULT 0 CHECK (stationery_paise >= 0),
  total_freight_paise     BIGINT NOT NULL CHECK (
                            total_freight_paise = base_freight_paise + door_surcharge_paise + stationery_paise
                          ),
  -- Optional Owner Oral Consultation Note (strictly optional; never compulsory digital approval; record ONLY if consultation occurred)
  owner_consulted             BOOLEAN NOT NULL DEFAULT FALSE,
  owner_consultation_note     TEXT,
  owner_consulted_recorded_by UUID REFERENCES users(id),
  owner_consulted_at          TIMESTAMPTZ,
  payment_type            VARCHAR(16) NOT NULL CHECK (payment_type IN ('paid', 'to-pay', 'account')),
  paid_instrument         VARCHAR(16),
  eway_attached           BOOLEAN NOT NULL DEFAULT FALSE,
  eway_number             VARCHAR(20),
  current_status          VARCHAR(32) NOT NULL CHECK (current_status IN (
                            'Booked & Manifested',
                            'In Transit',
                            'Received At CMR',
                            'Connecting Transit',
                            'Connecting Mysuru',
                            'Delivery Attempted',
                            'Delivered',
                            'Voided'
                          )),
  delivery_confirmed      BOOLEAN NOT NULL DEFAULT FALSE, -- Physical delivery flag (independent of payment)
  payment_settled         BOOLEAN NOT NULL DEFAULT FALSE, -- Payment flag (independent of delivery)
  voice_transcript_id     UUID REFERENCES ai_voice_transcripts(id),
  sms_ack                 BOOLEAN NOT NULL DEFAULT FALSE,
  is_voided               BOOLEAN NOT NULL DEFAULT FALSE,
  void_reason             TEXT,
  voided_by               UUID REFERENCES users(id),
  voided_at               TIMESTAMPTZ,
  created_by              UUID NOT NULL REFERENCES users(id),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  version                 INTEGER NOT NULL DEFAULT 1,
  UNIQUE (lr_prefix, lr_number),
  CHECK (
    (payment_type = 'paid' AND paid_instrument IN ('cash', 'upi'))
    OR (payment_type <> 'paid' AND paid_instrument IS NULL)
  ),
  CHECK (delivery_mode <> 'door' OR (door_address IS NOT NULL AND length(trim(door_address)) > 0)),
  CHECK (NOT is_voided OR (void_reason IS NOT NULL AND length(trim(void_reason)) >= 10 AND current_status = 'Voided')),
  CHECK (
    NOT owner_consulted
    OR (
      owner_consultation_note IS NOT NULL
      AND length(trim(owner_consultation_note)) >= 5
      AND owner_consulted_recorded_by IS NOT NULL
      AND owner_consulted_at IS NOT NULL
    )
  )
);

ALTER TABLE lr_discrepancy_items
  ADD CONSTRAINT fk_lr_discrepancy_waybill
  FOREIGN KEY (resolved_waybill_id) REFERENCES waybills(id);

CREATE INDEX idx_waybills_shift_depot_live
  ON waybills (depot_id, shift_date, record_classification)
  WHERE is_voided = FALSE;

-- Historical Freight Lookup Index (remembers previous customer, destination, delivery mode & parcel freight for advisory suggestions)
CREATE INDEX idx_waybills_customer_freight_history
  ON waybills (sender_phone, destination_code, delivery_mode, created_at DESC)
  WHERE record_classification = 'live' AND is_voided = FALSE;

CREATE INDEX idx_waybills_sender_name_freight_history
  ON waybills (lower(sender_name), destination_code, created_at DESC)
  WHERE record_classification = 'live' AND is_voided = FALSE;

CREATE TABLE waybill_items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  waybill_id      UUID NOT NULL REFERENCES waybills(id) ON DELETE CASCADE,
  line_no         SMALLINT NOT NULL CHECK (line_no >= 1),
  parcel_type     VARCHAR(32) NOT NULL CHECK (parcel_type IN (
                    'Carton Box', 'Poly Bag', 'Gunny Bag', 'Wooden Box', 'Rod (Length)', 'Other'
                  )),
  qty             INTEGER NOT NULL CHECK (qty > 0),
  unit_label      VARCHAR(24) NOT NULL,
  description     TEXT NOT NULL,
  weight_kg       NUMERIC(10,2) CHECK (weight_kg IS NULL OR weight_kg >= 0),
  volume_label    TEXT NOT NULL,
  handling_tag    TEXT NOT NULL,
  UNIQUE (waybill_id, line_no)
);

-- Index supporting parcel-type/size/weight historical freight lookups across items
CREATE INDEX idx_waybill_items_freight_lookup
  ON waybill_items (parcel_type, volume_label, waybill_id);

-- Append-only Freight Change & Consultation Audit History
-- Captures initial agreed freight and any audited freight adjustment; historical amounts are never silently overwritten
CREATE TABLE waybill_freight_history (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  waybill_id                  UUID NOT NULL REFERENCES waybills(id),
  event_type                  VARCHAR(24) NOT NULL CHECK (event_type IN (
                                'initial_booking', 'operator_adjusted', 'reopened_correction'
                              )),
  pricing_mode                VARCHAR(32) NOT NULL,
  previous_base_paise         BIGINT,
  previous_door_paise         BIGINT,
  previous_stationery_paise   BIGINT,
  previous_total_paise        BIGINT,
  new_base_paise              BIGINT NOT NULL CHECK (new_base_paise >= 0),
  new_door_paise              BIGINT NOT NULL CHECK (new_door_paise >= 0),
  new_stationery_paise        BIGINT NOT NULL CHECK (new_stationery_paise >= 0),
  new_total_paise             BIGINT NOT NULL CHECK (new_total_paise = new_base_paise + new_door_paise + new_stationery_paise),
  reference_waybill_id        UUID REFERENCES waybills(id),
  suggested_freight_paise     BIGINT,
  owner_consulted             BOOLEAN NOT NULL DEFAULT FALSE,
  owner_consultation_note     TEXT,
  change_reason               TEXT,
  actor_user_id               UUID NOT NULL REFERENCES users(id),
  changed_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  client_mutation_id          UUID UNIQUE,
  CHECK (event_type = 'initial_booking' OR (change_reason IS NOT NULL AND length(trim(change_reason)) >= 5))
);

CREATE INDEX idx_wfh_waybill_time ON waybill_freight_history (waybill_id, changed_at DESC);
```

### 3.5 Trips, Assignment History, Custody Chain, Delivery Confirmation, Payments & Incidents

```sql
CREATE TABLE trips (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_classification VARCHAR(16) NOT NULL DEFAULT 'live'
                        CHECK (record_classification IN ('live', 'seed', 'qa', 'uncertain')),
  shift_date            DATE NOT NULL, -- IST date
  vehicle_plate         VARCHAR(20) NOT NULL,
  driver_user_id        UUID REFERENCES users(id),
  driver_name           TEXT NOT NULL,
  driver_phone          VARCHAR(20) NOT NULL,
  origin_depot_id       UUID NOT NULL REFERENCES depots(id),
  current_depot_id      UUID NOT NULL REFERENCES depots(id),
  route_status          TEXT NOT NULL,
  eta_text              TEXT,
  capacity_packages     INTEGER NOT NULL CHECK (capacity_packages > 0),
  trip_status           VARCHAR(24) NOT NULL DEFAULT 'en_route'
                        CHECK (trip_status IN ('planned', 'loading', 'en_route', 'arrived', 'closed')),
  voice_transcript_id   UUID REFERENCES ai_voice_transcripts(id),
  created_by            UUID NOT NULL REFERENCES users(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  version               INTEGER NOT NULL DEFAULT 1
);

-- Trip manifest assignment history
CREATE TABLE waybill_trip_assignments (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  waybill_id        UUID NOT NULL REFERENCES waybills(id),
  trip_id           UUID NOT NULL REFERENCES trips(id),
  assigned_depot_id UUID NOT NULL REFERENCES depots(id),
  assigned_by       UUID NOT NULL REFERENCES users(id),
  assigned_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  unassigned_by     UUID REFERENCES users(id),
  unassigned_at     TIMESTAMPTZ,
  assignment_reason TEXT NOT NULL DEFAULT 'Initial manifest load',
  is_current        BOOLEAN NOT NULL DEFAULT TRUE,
  CHECK (is_current OR unassigned_at IS NOT NULL)
);

CREATE UNIQUE INDEX uq_waybill_current_trip
  ON waybill_trip_assignments (waybill_id)
  WHERE is_current = TRUE;

-- Strictly append-only Delivery Responsibility Assignment & Reassignment History
CREATE TABLE waybill_delivery_assignment_events (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  waybill_id          UUID NOT NULL REFERENCES waybills(id),
  assignment_stage    VARCHAR(24) NOT NULL CHECK (assignment_stage IN ('booking_initial', 'reassigned')),
  assignee_role       VARCHAR(32) NOT NULL CHECK (assignee_role IN ('delivering_operator', 'driver')),
  assignee_user_id    UUID NOT NULL REFERENCES users(id),
  previous_user_id    UUID REFERENCES users(id),
  depot_id            UUID REFERENCES depots(id),
  trip_id             UUID REFERENCES trips(id),
  assigned_by         UUID NOT NULL REFERENCES users(id),
  reassignment_reason TEXT,
  client_mutation_id  UUID UNIQUE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (assignment_stage <> 'reassigned' OR (reassignment_reason IS NOT NULL AND length(trim(reassignment_reason)) >= 5))
);

CREATE INDEX idx_wdae_waybill_time ON waybill_delivery_assignment_events (waybill_id, created_at DESC);

-- Current Delivery Assignee projection (1:1 per waybill; updated atomically so previous assignee immediately loses access)
CREATE TABLE waybill_current_delivery (
  waybill_id        UUID PRIMARY KEY REFERENCES waybills(id),
  latest_event_id   UUID NOT NULL REFERENCES waybill_delivery_assignment_events(id),
  assignee_role     VARCHAR(32) NOT NULL CHECK (assignee_role IN ('delivering_operator', 'driver')),
  assignee_user_id  UUID NOT NULL REFERENCES users(id),
  depot_id          UUID REFERENCES depots(id),
  trip_id           UUID REFERENCES trips(id),
  assigned_at       TIMESTAMPTZ NOT NULL,
  version           INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX idx_wcd_assignee ON waybill_current_delivery (assignee_user_id, depot_id);

-- Separate append-only physical parcel custody transfer workflow
CREATE TABLE parcel_custody_transfers (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  waybill_id              UUID NOT NULL REFERENCES waybills(id),
  from_custodian_type     VARCHAR(24) NOT NULL CHECK (from_custodian_type IN ('counter', 'driver', 'depot', 'connecting_carrier')),
  from_user_id            UUID REFERENCES users(id),
  from_depot_id           UUID REFERENCES depots(id),
  from_trip_id            UUID REFERENCES trips(id),
  to_custodian_type       VARCHAR(24) NOT NULL CHECK (to_custodian_type IN ('counter', 'driver', 'depot', 'connecting_carrier', 'consignee')),
  to_user_id              UUID REFERENCES users(id),
  to_depot_id             UUID REFERENCES depots(id),
  to_trip_id              UUID REFERENCES trips(id),
  external_carrier_name   TEXT,
  external_handover_ref   TEXT,
  packages_transferred    INTEGER NOT NULL CHECK (packages_transferred > 0),
  condition_status        VARCHAR(16) NOT NULL DEFAULT 'intact' CHECK (condition_status IN ('intact', 'partial', 'damaged')),
  handover_notes          TEXT,
  acknowledgment_status   VARCHAR(24) NOT NULL DEFAULT 'acknowledged'
                          CHECK (acknowledgment_status IN ('pending_ack', 'acknowledged', 'disputed_shortage')),
  acknowledged_by         UUID NOT NULL REFERENCES users(id), -- Receiving employee (or delivery consignee receiver log)
  acknowledged_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_by             UUID NOT NULL REFERENCES users(id),
  occurred_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  gps_status              VARCHAR(20) NOT NULL DEFAULT 'unavailable' CHECK (gps_status IN ('captured', 'unavailable', 'denied', 'offline_cached')),
  gps_lat                 NUMERIC(9,6),
  gps_lng                 NUMERIC(9,6),
  gps_accuracy_m          NUMERIC(8,2),
  client_mutation_id      UUID UNIQUE,
  CHECK (gps_status <> 'captured' OR (gps_lat BETWEEN -90 AND 90 AND gps_lng BETWEEN -180 AND 180))
);

CREATE INDEX idx_custody_waybill_time ON parcel_custody_transfers (waybill_id, recorded_at);

-- Separate Physical Delivery Confirmation (independent of payment collection)
CREATE TABLE delivery_confirmations (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  waybill_id            UUID NOT NULL UNIQUE REFERENCES waybills(id),
  depot_id              UUID NOT NULL REFERENCES depots(id),
  trip_id               UUID REFERENCES trips(id),
  delivered_by_user_id  UUID NOT NULL REFERENCES users(id),
  recipient_name        TEXT NOT NULL,
  recipient_phone       VARCHAR(20),
  proof_type            VARCHAR(24) NOT NULL CHECK (proof_type IN ('signature', 'otp', 'photo', 'manual_ack')),
  proof_reference       TEXT,
  delivered_packages    INTEGER NOT NULL CHECK (delivered_packages > 0),
  delivery_remarks      TEXT,
  voice_transcript_id   UUID REFERENCES ai_voice_transcripts(id),
  gps_status            VARCHAR(20) NOT NULL DEFAULT 'unavailable' CHECK (gps_status IN ('captured', 'unavailable', 'denied', 'offline_cached')),
  gps_lat               NUMERIC(9,6),
  gps_lng               NUMERIC(9,6),
  gps_accuracy_m        NUMERIC(8,2),
  delivered_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  client_mutation_id    UUID UNIQUE,
  CHECK (gps_status <> 'captured' OR (gps_lat BETWEEN -90 AND 90 AND gps_lng BETWEEN -180 AND 180))
);

-- Separate Waybill Payment Collection Records (independent of physical delivery confirmation)
CREATE TABLE waybill_payment_collections (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_classification VARCHAR(16) NOT NULL DEFAULT 'live'
                        CHECK (record_classification IN ('live', 'seed', 'qa', 'uncertain')),
  waybill_id            UUID NOT NULL REFERENCES waybills(id),
  depot_id              UUID NOT NULL REFERENCES depots(id),
  shift_date            DATE NOT NULL, -- IST date of payment receipt
  trip_id               UUID REFERENCES trips(id),
  collected_by_user_id  UUID NOT NULL REFERENCES users(id),
  payment_channel       VARCHAR(16) NOT NULL CHECK (payment_channel IN ('cash', 'upi')),
  collection_stage      VARCHAR(32) NOT NULL CHECK (collection_stage IN (
                          'booking_counter', 'en_route_driver', 'destination_depot', 'post_delivery_settlement'
                        )),
  amount_paise          BIGINT NOT NULL CHECK (amount_paise > 0),
  upi_reference         TEXT,
  receipt_notes         TEXT,
  collected_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  client_mutation_id    UUID UNIQUE
);

CREATE INDEX idx_wpc_waybill ON waybill_payment_collections (waybill_id, collected_at);

-- Failed delivery & refusal incidents (append-only; preserves custody & collection balances; never completes delivery)
CREATE TABLE delivery_incidents (
  id                            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  waybill_id                    UUID NOT NULL REFERENCES waybills(id),
  depot_id                      UUID NOT NULL REFERENCES depots(id),
  trip_id                       UUID REFERENCES trips(id),
  driver_user_id                UUID REFERENCES users(id),
  reported_by_user_id           UUID NOT NULL REFERENCES users(id),
  failed_delivery_reason        VARCHAR(40) NOT NULL CHECK (failed_delivery_reason IN (
                                  'receiver_unavailable',
                                  'receiver_did_not_turn_up',
                                  'receiver_refused_parcel',
                                  'receiver_refused_payment',
                                  'receiver_requested_later_delivery',
                                  'incorrect_receiver_contact',
                                  'other'
                                )),
  explanation                   TEXT,
  refused_by_name               TEXT,
  attempted_packages            INTEGER NOT NULL CHECK (attempted_packages > 0),
  outstanding_at_incident_paise BIGINT NOT NULL DEFAULT 0 CHECK (outstanding_at_incident_paise >= 0),
  supporting_photo_key          TEXT,
  supporting_photo_sha256       CHAR(64),
  voice_transcript_id           UUID REFERENCES ai_voice_transcripts(id),
  incident_occurred_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  gps_status                    VARCHAR(20) NOT NULL CHECK (gps_status IN ('captured', 'unavailable', 'denied', 'offline_cached')),
  gps_lat                       NUMERIC(9,6),
  gps_lng                       NUMERIC(9,6),
  gps_accuracy_m                NUMERIC(8,2),
  gps_captured_at               TIMESTAMPTZ,
  client_mutation_id            UUID UNIQUE,
  -- Mandatory written explanation >= 15 characters for parcel refusal, payment refusal, and 'other'
  CHECK (
    failed_delivery_reason NOT IN ('receiver_refused_parcel', 'receiver_refused_payment', 'other')
    OR (explanation IS NOT NULL AND length(trim(explanation)) >= 15)
  ),
  CHECK (gps_status <> 'captured' OR (gps_lat BETWEEN -90 AND 90 AND gps_lng BETWEEN -180 AND 180))
);

CREATE INDEX idx_delivery_incidents_waybill ON delivery_incidents (waybill_id, incident_occurred_at DESC);

-- Append-only LR status transition history
CREATE TABLE waybill_status_history (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  waybill_id          UUID NOT NULL REFERENCES waybills(id),
  from_status         VARCHAR(32),
  to_status           VARCHAR(32) NOT NULL,
  depot_id            UUID NOT NULL REFERENCES depots(id),
  trip_id             UUID REFERENCES trips(id),
  actor_user_id       UUID NOT NULL REFERENCES users(id),
  notes               TEXT,
  client_mutation_id  UUID UNIQUE,
  occurred_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_wsh_waybill_time ON waybill_status_history (waybill_id, recorded_at);
```

### 3.6 Exceptions, Driver Cash Settlements & Financial Ledger

```sql
CREATE TABLE logistics_exceptions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_classification VARCHAR(16) NOT NULL DEFAULT 'live'
                        CHECK (record_classification IN ('live', 'seed', 'qa', 'uncertain')),
  depot_id              UUID NOT NULL REFERENCES depots(id),
  shift_date            DATE NOT NULL,
  waybill_id            UUID REFERENCES waybills(id),
  incident_id           UUID REFERENCES delivery_incidents(id),
  lr_number             INTEGER NOT NULL,
  title                 TEXT NOT NULL,
  detail                TEXT NOT NULL,
  action_label          VARCHAR(16) NOT NULL CHECK (action_label IN ('Hold', 'Retry', 'Verify')),
  severity              VARCHAR(16) NOT NULL CHECK (severity IN ('warning', 'danger')),
  resolved              BOOLEAN NOT NULL DEFAULT FALSE,
  resolution_note       TEXT,
  resolved_by           UUID REFERENCES users(id),
  resolved_at           TIMESTAMPTZ,
  version               INTEGER NOT NULL DEFAULT 1
);

-- Trip-linked driver cash reconciliation & carry-forward across shifts
CREATE TABLE driver_cash_settlements (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_classification     VARCHAR(16) NOT NULL DEFAULT 'live'
                            CHECK (record_classification IN ('live', 'seed', 'qa', 'uncertain')),
  trip_id                   UUID NOT NULL REFERENCES trips(id),
  depot_id                  UUID NOT NULL REFERENCES depots(id),
  origin_shift_date         DATE NOT NULL, -- Dispatch shift date when To-Pay expectation originated
  shift_date                DATE NOT NULL, -- Current settlement shift date (IST)
  expected_topay_paise      BIGINT NOT NULL CHECK (expected_topay_paise >= 0),
  actual_collected_paise    BIGINT NOT NULL DEFAULT 0 CHECK (actual_collected_paise >= 0),
  approved_deduction_paise  BIGINT NOT NULL DEFAULT 0 CHECK (approved_deduction_paise >= 0),
  outstanding_paise         BIGINT GENERATED ALWAYS AS (
                              GREATEST(0, expected_topay_paise - actual_collected_paise - approved_deduction_paise)
                            ) STORED,
  variance_paise            BIGINT GENERATED ALWAYS AS (
                              actual_collected_paise + approved_deduction_paise - expected_topay_paise
                            ) STORED,
  status                    VARCHAR(20) NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending', 'partial', 'settled', 'verified', 'disputed')),
  settled_by                UUID REFERENCES users(id),
  settled_at                TIMESTAMPTZ,
  verified_by               UUID REFERENCES users(id),
  verified_at               TIMESTAMPTZ,
  remarks                   TEXT,
  version                   INTEGER NOT NULL DEFAULT 1,
  UNIQUE (trip_id, depot_id, origin_shift_date)
);

CREATE TABLE driver_cash_settlement_events (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_id           UUID NOT NULL REFERENCES driver_cash_settlements(id),
  event_type              VARCHAR(24) NOT NULL CHECK (event_type IN (
                            'expectation_refreshed', 'cash_received', 'verified', 'dispute_flagged', 'adjusted', 'carried_forward'
                          )),
  settlement_shift_date   DATE NOT NULL, -- IST shift date when cash was actually deposited/recorded
  amount_paise            BIGINT NOT NULL,
  expected_snapshot_paise BIGINT NOT NULL,
  actor_user_id           UUID NOT NULL REFERENCES users(id),
  notes                   TEXT,
  client_mutation_id      UUID UNIQUE,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Append-only financial ledger distinguishing all account buckets
CREATE TABLE ledger_entries (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_classification VARCHAR(16) NOT NULL DEFAULT 'live'
                        CHECK (record_classification IN ('live', 'seed', 'qa', 'uncertain')),
  depot_id              UUID NOT NULL REFERENCES depots(id),
  shift_date            DATE NOT NULL, -- IST date
  account_bucket        VARCHAR(32) NOT NULL CHECK (account_bucket IN (
                          'paid_cash',
                          'paid_upi',
                          'to_pay_receivable',
                          'driver_cash_collected',
                          'account_credit',
                          'physical_counter_cash',
                          'cash_variance',
                          'void_reversal',
                          'closing_adjustment'
                        )),
  direction             VARCHAR(10) NOT NULL CHECK (direction IN ('debit', 'credit')),
  amount_paise          BIGINT NOT NULL CHECK (amount_paise >= 0),
  waybill_id            UUID REFERENCES waybills(id),
  payment_collection_id UUID REFERENCES waybill_payment_collections(id),
  settlement_id         UUID REFERENCES driver_cash_settlements(id),
  closing_id            UUID, -- FK added after daily_closings
  reference_code        TEXT,
  reason                TEXT,
  actor_user_id         UUID NOT NULL REFERENCES users(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_ledger_depot_shift_bucket
  ON ledger_entries (depot_id, shift_date, account_bucket)
  WHERE record_classification = 'live';
```

### 3.7 Daily Closing, Controlled Reopening/Reapproval, Audit Logs, Sync & Migration

```sql
CREATE TABLE daily_closings (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  depot_id                    UUID NOT NULL REFERENCES depots(id),
  shift_date                  DATE NOT NULL, -- IST 00:00–23:59
  revision_no                 INTEGER NOT NULL DEFAULT 1,
  status                      VARCHAR(16) NOT NULL CHECK (status IN (
                                'open', 'submitted', 'approved', 'reopened'
                              )),
  total_lrs                   INTEGER NOT NULL CHECK (total_lrs >= 0),
  total_packages              INTEGER NOT NULL CHECK (total_packages >= 0),
  paid_cash_paise             BIGINT NOT NULL CHECK (paid_cash_paise >= 0),
  paid_upi_paise              BIGINT NOT NULL CHECK (paid_upi_paise >= 0),
  to_pay_due_paise            BIGINT NOT NULL CHECK (to_pay_due_paise >= 0),
  account_credit_paise        BIGINT NOT NULL CHECK (account_credit_paise >= 0),
  grand_total_paise           BIGINT NOT NULL CHECK (grand_total_paise >= 0),
  driver_cash_expected_paise  BIGINT NOT NULL CHECK (driver_cash_expected_paise >= 0),
  driver_cash_settled_paise   BIGINT NOT NULL CHECK (driver_cash_settled_paise >= 0),
  driver_cash_pending_paise   BIGINT NOT NULL CHECK (driver_cash_pending_paise >= 0),
  physical_counter_cash_paise BIGINT NOT NULL CHECK (physical_counter_cash_paise >= 0),
  counter_cash_variance_paise BIGINT GENERATED ALWAYS AS (
                                physical_counter_cash_paise - paid_cash_paise
                              ) STORED,
  lr_reconciliation_id        UUID REFERENCES physical_lr_reconciliations(id),
  submitted_by                UUID REFERENCES users(id),
  submitted_at                TIMESTAMPTZ,
  approved_by                 UUID REFERENCES users(id),
  approved_at                 TIMESTAMPTZ,
  reopened_by                 UUID REFERENCES users(id),
  reopened_at                 TIMESTAMPTZ,
  reopen_reason               TEXT,
  audit_identity_ref          TEXT,
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  version                     INTEGER NOT NULL DEFAULT 1,
  UNIQUE (depot_id, shift_date),
  CHECK (status <> 'reopened' OR (reopen_reason IS NOT NULL AND length(trim(reopen_reason)) >= 10)),
  CHECK (status <> 'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);

ALTER TABLE ledger_entries
  ADD CONSTRAINT fk_ledger_closing
  FOREIGN KEY (closing_id) REFERENCES daily_closings(id);

-- Preserves every approved snapshot, reopening, correction recalculation, and reapproval permanently
CREATE TABLE daily_closing_events (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  closing_id          UUID NOT NULL REFERENCES daily_closings(id),
  revision_no         INTEGER NOT NULL,
  action              VARCHAR(24) NOT NULL CHECK (action IN (
                        'submitted', 'approved', 'reopened', 'resubmitted', 'reapproved', 'exported_csv', 'exported_pdf'
                      )),
  actor_user_id       UUID NOT NULL REFERENCES users(id),
  audit_identity_ref  TEXT NOT NULL,
  reason              TEXT,
  snapshot_jsonb      JSONB NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id                  BIGSERIAL PRIMARY KEY,
  actor_user_id       UUID REFERENCES users(id),
  actor_role          VARCHAR(32),
  depot_id            UUID REFERENCES depots(id),
  action              VARCHAR(40) NOT NULL,
  entity_type         VARCHAR(40) NOT NULL,
  entity_id           TEXT NOT NULL,
  before_state        JSONB,
  after_state         JSONB,
  reason              TEXT,
  voice_transcript_id UUID REFERENCES ai_voice_transcripts(id),
  client_mutation_id  UUID,
  audit_identity_ref  TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_entity ON audit_logs (entity_type, entity_id, created_at DESC);

CREATE TABLE sync_idempotency_keys (
  client_mutation_id  UUID PRIMARY KEY,
  user_id             UUID NOT NULL REFERENCES users(id),
  mutation_type       VARCHAR(40) NOT NULL,
  status_code         SMALLINT NOT NULL,
  response_body       JSONB NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE migration_batches (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_name         TEXT NOT NULL, -- e.g. 'localStorage:rajagopal_roadways_state_v1'
  executed_by         UUID NOT NULL REFERENCES users(id),
  status              VARCHAR(24) NOT NULL CHECK (status IN ('dry_run', 'committed', 'partial_review', 'failed')),
  total_inspected     INTEGER NOT NULL DEFAULT 0,
  imported_count      INTEGER NOT NULL DEFAULT 0,
  duplicate_count     INTEGER NOT NULL DEFAULT 0,
  rejected_count      INTEGER NOT NULL DEFAULT 0,
  uncertain_count     INTEGER NOT NULL DEFAULT 0,
  source_backup_json  JSONB NOT NULL,
  started_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at        TIMESTAMPTZ
);

CREATE TABLE migration_record_logs (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id                UUID NOT NULL REFERENCES migration_batches(id),
  source_entity_type      VARCHAR(32) NOT NULL,
  source_record_id        TEXT NOT NULL,
  lr_code                 VARCHAR(24),
  outcome                 VARCHAR(24) NOT NULL CHECK (outcome IN (
                            'imported', 'skipped_duplicate', 'rejected_invalid', 'quarantined_uncertain'
                          )),
  assigned_classification VARCHAR(16) NOT NULL CHECK (assigned_classification IN ('live', 'seed', 'qa', 'uncertain')),
  target_uuid             UUID,
  note                    TEXT,
  raw_record_json         JSONB NOT NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

### 3.8 Immutability, Monotonic LR & Period-Lock Triggers

```sql
CREATE OR REPLACE FUNCTION fn_reject_mutation_on_append_only()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; % operations are prohibited.', TG_TABLE_NAME, TG_OP
    USING ERRCODE = '42501';
END;
$$;

-- Append-only guarantees
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

CREATE TRIGGER trg_ledger_entries_immutable
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

CREATE TRIGGER trg_waybill_status_history_immutable
  BEFORE UPDATE OR DELETE ON waybill_status_history
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

CREATE TRIGGER trg_waybill_delivery_assignments_immutable
  BEFORE UPDATE OR DELETE ON waybill_delivery_assignment_events
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

CREATE TRIGGER trg_daily_closing_events_immutable
  BEFORE UPDATE OR DELETE ON daily_closing_events
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

CREATE TRIGGER trg_parcel_custody_transfers_immutable
  BEFORE UPDATE OR DELETE ON parcel_custody_transfers
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

CREATE TRIGGER trg_delivery_incidents_immutable
  BEFORE UPDATE OR DELETE ON delivery_incidents
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

CREATE TRIGGER trg_driver_cash_settlement_events_immutable
  BEFORE UPDATE OR DELETE ON driver_cash_settlement_events
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

CREATE TRIGGER trg_lr_leaf_events_immutable
  BEFORE UPDATE OR DELETE ON lr_leaf_events
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

CREATE TRIGGER trg_physical_lr_evidence_photos_immutable
  BEFORE UPDATE OR DELETE ON physical_lr_evidence_photos
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

CREATE TRIGGER trg_waybill_freight_history_immutable
  BEFORE UPDATE OR DELETE ON waybill_freight_history
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

-- Monotonic LR progression (no silent reuse of skipped/cancelled/unused LR numbers)
CREATE OR REPLACE FUNCTION fn_guard_lr_book_monotonic()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.next_number < OLD.next_number THEN
    RAISE EXCEPTION 'lr_books.next_number cannot move backwards (% -> %); LR numbers cannot be reused.',
      OLD.next_number, NEW.next_number
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_lr_books_monotonic
  BEFORE UPDATE ON lr_books
  FOR EACH ROW EXECUTE FUNCTION fn_guard_lr_book_monotonic();

-- Enforce completed Physical LR Reconciliation (and required photos) or authorized exception before closing
CREATE OR REPLACE FUNCTION fn_assert_lr_reconciliation_before_closing()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  v_rec RECORD;
  v_has_used_photo BOOLEAN;
  v_has_unused_photo BOOLEAN;
BEGIN
  IF NEW.status IN ('submitted', 'approved') THEN
    IF NEW.lr_reconciliation_id IS NULL THEN
      RAISE EXCEPTION 'Daily closing requires a completed Physical LR Reconciliation or authorized exception.'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_rec
    FROM physical_lr_reconciliations
    WHERE id = NEW.lr_reconciliation_id
      AND depot_id = NEW.depot_id
      AND shift_date = NEW.shift_date;

    IF NOT FOUND OR v_rec.closing_gate_status NOT IN ('matched', 'admin_verified', 'exception_authorized') THEN
      RAISE EXCEPTION 'Physical LR Reconciliation % must be matched, Admin-verified, or exception-authorized.',
        NEW.lr_reconciliation_id
        USING ERRCODE = 'P0001';
    END IF;

    IF v_rec.closing_gate_status <> 'exception_authorized' THEN
      SELECT EXISTS (
        SELECT 1 FROM physical_lr_evidence_photos
        WHERE reconciliation_id = v_rec.id AND photo_role = 'latest_used_lr_page'
      ) INTO v_has_used_photo;
      SELECT EXISTS (
        SELECT 1 FROM physical_lr_evidence_photos
        WHERE reconciliation_id = v_rec.id AND photo_role = 'next_unused_lr_page'
      ) INTO v_has_unused_photo;

      IF NOT (v_has_used_photo AND v_has_unused_photo) THEN
        RAISE EXCEPTION 'Physical LR Reconciliation % requires photos of both latest used and next unused LR pages.',
          v_rec.id
          USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_daily_closings_require_lr_reconciliation
  BEFORE INSERT OR UPDATE ON daily_closings
  FOR EACH ROW EXECUTE FUNCTION fn_assert_lr_reconciliation_before_closing();

-- Period lock enforcement for 'submitted' and 'approved' closings
CREATE OR REPLACE FUNCTION fn_assert_shift_unlocked(p_depot_id UUID, p_shift_date DATE)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_status VARCHAR(16);
BEGIN
  SELECT status INTO v_status
  FROM daily_closings
  WHERE depot_id = p_depot_id AND shift_date = p_shift_date;

  IF v_status IN ('submitted', 'approved') THEN
    RAISE EXCEPTION 'Shift % for depot % is locked (status=%). Owner/Admin reopening is required.',
      p_shift_date, p_depot_id, v_status
      USING ERRCODE = 'P0001';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION fn_guard_shift_row_period_lock()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF (TG_OP IN ('INSERT', 'UPDATE')) THEN
    PERFORM fn_assert_shift_unlocked(NEW.depot_id, NEW.shift_date);
  END IF;
  IF (TG_OP IN ('UPDATE', 'DELETE')) THEN
    PERFORM fn_assert_shift_unlocked(OLD.depot_id, OLD.shift_date);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_waybills_period_lock
  BEFORE INSERT OR UPDATE OR DELETE ON waybills
  FOR EACH ROW
  WHEN (
    (TG_OP IN ('INSERT', 'UPDATE') AND NEW.record_classification = 'live')
    OR (TG_OP IN ('UPDATE', 'DELETE') AND OLD.record_classification = 'live')
  )
  EXECUTE FUNCTION fn_guard_shift_row_period_lock();

CREATE TRIGGER trg_settlements_period_lock
  BEFORE INSERT OR UPDATE OR DELETE ON driver_cash_settlements
  FOR EACH ROW
  WHEN (
    (TG_OP IN ('INSERT', 'UPDATE') AND NEW.record_classification = 'live')
    OR (TG_OP IN ('UPDATE', 'DELETE') AND OLD.record_classification = 'live')
  )
  EXECUTE FUNCTION fn_guard_shift_row_period_lock();

CREATE TRIGGER trg_payment_collections_period_lock
  BEFORE INSERT OR UPDATE OR DELETE ON waybill_payment_collections
  FOR EACH ROW
  WHEN (
    (TG_OP IN ('INSERT', 'UPDATE') AND NEW.record_classification = 'live')
    OR (TG_OP IN ('UPDATE', 'DELETE') AND OLD.record_classification = 'live')
  )
  EXECUTE FUNCTION fn_guard_shift_row_period_lock();

CREATE TRIGGER trg_ledger_entries_period_lock
  BEFORE INSERT ON ledger_entries
  FOR EACH ROW
  WHEN (NEW.record_classification = 'live')
  EXECUTE FUNCTION fn_guard_shift_row_period_lock();

CREATE OR REPLACE FUNCTION fn_guard_waybill_items_period_lock()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  v_wb RECORD;
BEGIN
  SELECT depot_id, shift_date, record_classification INTO v_wb
  FROM waybills
  WHERE id = COALESCE(NEW.waybill_id, OLD.waybill_id);

  IF v_wb.record_classification = 'live' THEN
    PERFORM fn_assert_shift_unlocked(v_wb.depot_id, v_wb.shift_date);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_waybill_items_period_lock
  BEFORE INSERT OR UPDATE OR DELETE ON waybill_items
  FOR EACH ROW EXECUTE FUNCTION fn_guard_waybill_items_period_lock();
```

---

## 4. Roles, Permissions & Financial Visibility Matrix

Every authenticated user logs in with individual credentials (`employee_code` + password -> short-lived JWT access token + HTTP-only refresh session). Fastify enforces permissions server-side by `role`, `user_depot_scopes`, `trips.driver_user_id`, and `waybill_current_delivery.assignee_user_id`:

| Capability / Data Scope | `owner` | `admin` | `booking_operator` | `delivering_operator` | `driver` |
|---|---|---|---|---|---|
| **Company-Wide Financial Totals & Reports** (`paidCash`, `paidUpi`, `accountCredit`, `grandTotal`, Daily Closings, full `ledger_entries`, CSV/PDF exports) | **Allowed (All Depots)** | **Allowed (All Depots)** | **DENIED (`403` / Redacted)** | **DENIED (`403` / Redacted)** | **DENIED (`403` / Redacted)** |
| **Assigned Shipment Collection & Outstanding Balance** | **Allowed** | **Allowed** | Own receipt at booking | **Allowed** (`waybill_current_delivery` / depot) | **Allowed** (assigned trip / LRs) |
| **Create LR Bookings & Decide Final Freight** (`CBE-C1`) | Allowed | Allowed | **Allowed** (decides final freight using advisory history/ref rates; optional Owner consultation note; zero digital approval gate) | Denied | Denied |
| **Daily LR Opening & Auto-Continuation** | Allowed | Allowed | **Allowed** (authorized counter) | Denied | Denied |
| **EOD Physical LR Reconciliation (Photos + Counts)** | Verify / Authorize Exception | Verify / Authorize Exception | **Submit** (authorized counter) | Denied | Denied |
| **Already-Used Physical LR Referral / Resolution** | Resolve / Verify | Resolve / Verify | Refer discrepancy + photo | Denied | Denied |
| **Unused Leaf Cancellation vs Issued LR Void** | Both allowed | Both allowed | Unused physical skip/cancel (`>=10` chars) | Denied | Denied |
| **Assign / Reassign Delivery Responsibility** | Allowed | Allowed | **Booking-time assignment** | **Reassign within depot** | Handover request only |
| **Physical Parcel Custody Transfer (With Ack)** | Allowed | Allowed | Origin counter handover | Depot receive / dispatch | En-route pickup / handover |
| **Delivery Confirmation (POD)** | Allowed | Allowed | Denied | **Allowed** (if current assignee) | **Allowed** (if current assignee) |
| **Collect & Record Payment** | Allowed | Allowed | Counter Paid/UPI on booking | **Allowed** (assigned depot) | **Allowed** (assigned trip) |
| **Failed Delivery / Refusal Incident Report** | Allowed | Allowed | Denied | **Allowed** (assigned shipments) | **Allowed** (assigned shipments) |
| **Driver Cash Settlement & Verification** | Approve / Verify | Settle / Verify | Denied | Handover support | View own trip cash status |
| **Daily Closing Submit / Approve / Reopen / Reapprove** | **Submit / Approve / Reopen / Reapprove** | **Submit / Approve / Reopen / Reapprove** | Denied | Denied | Denied |
| **Smart AI Voice Typing Scopes** | All 3 allowed scopes | All 3 allowed scopes | `voice_booking` only | `delivery_report` only | `driver_update`, `delivery_report` |

> **Strict Access Revocation Rule:** Whenever `waybill_delivery_assignment_events` records a reassignment and updates `waybill_current_delivery`, the previous `delivering_operator` or `driver` immediately loses access to confirm delivery, report attempts, or collect `To-Pay` amounts on that shipment.

---

## 5. Formal Business-Rule Specification

### 5.1 Daily LR Opening, Physical Reconciliation & Already-Used Physical LR Rules
1. **Single Counter & IST Continuation (`CBE-C1`):**
   - Only counter `CBE-C1` is enabled at launch (`uq_single_enabled_counter_initial`).
   - Operational day runs **00:00–23:59 IST**. Each day's opening LR in `daily_lr_openings` automatically continues from `previous_closing_lr + 1` (`continuation_mode = 'auto_continued'`), never moving backwards (`trg_lr_books_monotonic`).
2. **Cancellation Distinction:**
   - **Unused Physical Leaf Cancellation (`lr_leaf_events.event_type = 'unused_leaf_cancelled'`):** Records a cancelled/spoiled/skipped preprinted paper leaf before booking (`reason >= 10` chars, no financial booking or ledger reversal created, number permanently blocked from reuse).
   - **Issued Booking Void (`POST /api/waybills/:id/void`):** Requires `owner` or `admin` on an unlocked shift, mandatory `void_reason >= 10` chars, sets `is_voided = TRUE`, `current_status = 'Voided'`, writes a `'void_reversal'` in `ledger_entries`, and writes `audit_logs`. Original booking rows are never deleted or overwritten.
3. **End-of-Day Physical LR Reconciliation:**
   - Mandatory capture & upload of two photographs: `latest_used_lr_page` and `next_unused_lr_page`, persisted append-only with `depot_id`, `counter_id`, `lr_book_id`, `shift_date`, `operator_user_id`, `captured_at`, `uploaded_at`, `sha256_checksum`, and `audit_identity_ref`.
   - Operator enters `reported_last_issued_lr` and `reported_next_unused_lr`. Server reconciles against `waybills`, voids, `lr_leaf_events`, and `lr_books.next_number`.
   - Any mismatch sets `has_discrepancy = TRUE`, `discrepancy_status = 'open_discrepancy'`, `closing_gate_status = 'blocked_discrepancy'`, and creates visible rows in `lr_discrepancy_items`.
   - Authorizing a closing exception (`closing_gate_status = 'exception_authorized'` with `>= 15`-char reason by `owner`/`admin`) permits closing submission while **keeping `discrepancy_status = 'open_discrepancy'` and all `lr_discrepancy_items` visibly unresolved until verified by Admin/Owner**.
4. **If a Physical LR Is Already Used (10-Step Mandatory Workflow):**
   1. Photograph the original physical LR page (`photo_role = 'already_used_leaf_proof'`, append-only with SHA-256).
   2. Server searches `waybills`, `lr_leaf_events`, `audit_logs`, and `migration_record_logs` for `(lr_prefix, lr_number)` and stores search findings in `lr_discrepancy_items.digital_search_summary`.
   3. If a matching digital booking exists, reconcile it (`resolution_status = 'reconciled_existing_booking'`).
   4. If no digital record exists, create an Admin referral (`resolution_status = 'unresolved_admin_review'`, `discrepancy_type = 'already_used_without_digital'`).
   5. If verified as genuine by `owner`/`admin`, insert a historical/migration `waybills` row using the **original LR number** (`UNIQUE` guarantees no duplicates).
   6. Set `waybills.record_source = 'physical_book_reconciliation'`.
   7. Preserve `original_booking_date` and all available sender, receiver, destination, and parcel item details (`waybill_items`).
   8. If verification is incomplete, retain `resolution_status = 'unresolved_admin_review'` visibly.
   9. Never create a duplicate booking for `(lr_prefix, lr_number)`.
   10. Never reuse that physical LR number in `lr_books`.
5. **Treatment of `CBE-40895` (Founder Decision #6):**
   - Kept in `record_classification = 'uncertain'`, excluded from live financial totals, never assumed live or QA. Resolved in Stage 5B.4 via physical book inspection + digital reconciliation into one of: `issued` (`'live'`), `'qa'`, `cancelled` (`lr_leaf_events`), or `unused_quarantined` (`lr_leaf_events`) with photo proof. LR `40895` is never reused.

### 5.2 Flexible Operator-Decided Freight Pricing & Historical Preservation (Task 5B.1-R1 + Decision #1)

1. **Booking Operator Authority & Commercial Reality:**
   - The **Booking Operator** (`booking_operator`, `admin`, or `owner` at `CBE-C1`) is responsible for determining the final agreed freight amount during booking.
   - Freight varies legitimately by regular vs. occasional customer relationship, commercial circumstances, parcel type, parcel size (`volume_label`), weight, quantity, and destination.
   - There is **no compulsory fixed tariff** (`tariff_rules.is_advisory_only = TRUE`) and **no mandatory Owner digital approval workflow** for routine bookings.
2. **Advisory Historical Freight & Optional Reference Suggestions:**
   - During booking, the system queries prior committed `waybills` + `waybill_items` (indexed by `sender_phone`, `sender_name`, `destination_code`, `delivery_mode`, `parcel_type`, and `volume_label`) alongside optional `tariff_rules` calculation (`calculateBaseFreight` in paise, deprecating the hardcoded `₹850` prototype check in `NewBookingView.tsx:143-152`).
   - All displayed historical rates and suggested calculations are **strictly advisory only** — never restricting or overriding operator entry.
   - The Booking Operator explicitly chooses one of four options recorded in `waybills.pricing_mode`:
     1. **Use a previously charged amount** (`'historical_customer_rate'`, optionally linking `reference_waybill_id`).
     2. **Modify a suggested amount** (`'modified_suggestion'`).
     3. **Enter a completely new amount** (`'custom_operator'`).
     4. **Ignore historical pricing** (`'ignored_history'`).
3. **Optional Owner Oral Consultation Note:**
   - When uncertain on a commercial rate, the Booking Operator obtains oral confirmation from the Owner outside any blocking digital approval gate.
   - UI provides an **optional** consultation toggle/note (`owner_consulted = TRUE`, `owner_consultation_note`, `owner_consulted_recorded_by`, `owner_consulted_at`).
   - **Truthfulness rule:** Never pre-fill, auto-check, or fabricate an Owner consultation that did not occur.
4. **Immutable Historical Freight & Freight Change Audit Trail:**
   - Once a booking is confirmed, its agreed freight (`base_freight_paise`, `door_surcharge_paise`, `stationery_paise`, `total_freight_paise`) is preserved permanently on `waybills`. Future `tariff_rules` edits or subsequent customer quotes **must never** retroactively alter prior bookings.
   - Initial agreed freight and any permitted freight adjustment (on unlocked/reopened shifts only) append a row to immutable `waybill_freight_history` (`trg_waybill_freight_history_immutable`) and `audit_logs`, recording operator identity, timestamp, prior/new amounts, consultation note, and reason.
   - **`owner` and `admin`** retain full company-wide financial visibility across all freight decisions and adjustments.

**Legacy Freight Audit Preservation (Four Identified Discrepancies):**
Per Task 5B.1-R1, the four legacy seed freight discrepancies identified during formula verification reflect valid historical/manual variance under flexible pricing rules. **Do NOT overwrite those historical freight amounts or invent replacement amounts** (`pricing_mode = 'legacy_preserved'`, retaining exact stored `base_freight_paise`):

| Code Reference | Route & Cargo | Preserved Historical Value | Advisory `calculateBaseFreight` Reference | Documented Discrepancy | Preserved Accounting & Pricing Rule |
|---|---|---|---|---|---|
| `NewBookingView.tsx:62-83, 144-150` (`DEFAULT_PARCEL_ITEMS`) | `MYS` — `4` Boxes (`80 kg`) + `2` Bags (`null` -> `30 kg` est. = `110 kg`, `6` Pkgs) | `₹850` | `6 × 101 + Math.round(110 × 2.2) = 848` -> **`₹850`** | **`₹0`** (Hardcoded override omitted `items[1].weightKg` check, freezing freight at `₹850` if weight edited) | Hardcoded `isInitialTwoItems` override deprecated; formula remains advisory `reference_formula` while operator decides final freight. |
| `initialData.ts:29-59` (`wb-40892`) | `MYS` — `6` Carton Boxes (`95 kg`) | **`₹1,450`** | `815` -> `₹820` (advisory) | `₹630` | **Preserved verbatim (`₹1,450`)** as `legacy_preserved`; never overwritten or replaced. |
| `initialData.ts:62-91` (`wb-40889`) | `CONN` — `4` Gunny Bags (`70 kg`) | **`₹820`** | `658` -> `₹660` (advisory) | `₹160` | **Preserved verbatim (`₹820`)** as `legacy_preserved`; never overwritten or replaced. |
| `initialData.ts:93-123` (`wb-40881`) | `CMR` — `6` Gunny Bags (`140 kg`) | **`₹2,100`** | `806` -> `₹810` (advisory) | `₹1,290` | **Preserved verbatim (`₹2,100`)** as `legacy_preserved`; never overwritten or replaced. |
| `initialData.ts:125-154` (`wb-40875`) | `NJG` — `3` Poly Bags (`48 kg`) | **`₹680`** | `388` -> `₹390` (advisory) | `₹290` | **Preserved verbatim (`₹680`)** as `legacy_preserved`; never overwritten or replaced. |

### 5.3 Delivery Responsibility, Custody Transfer & Failed Delivery Rules
1. **Booking-Time Assignment & Immutable Reassignment:** Every booking assigns initial delivery responsibility (`booking_initial`) to a `Driver` or `Delivering Operator` (`waybill_delivery_assignment_events` + `waybill_current_delivery`). Reassignments append a new immutable event with `reassignment_reason` and atomically update `waybill_current_delivery`, immediately revoking the previous assignee's access.
2. **Physical Custody Transfer:** `parcel_custody_transfers` logs each physical handover, requires receiving employee acknowledgment (`acknowledged_by`, `acknowledged_at`), and never modifies LR freight or `waybill_payment_collections`.
3. **Failed Delivery & Refusal Enforcement:**
   - Supports all 7 reasons: `receiver_unavailable`, `receiver_did_not_turn_up`, `receiver_refused_parcel`, `receiver_refused_payment`, `receiver_requested_later_delivery`, `incorrect_receiver_contact`, `other`.
   - `receiver_refused_parcel`, `receiver_refused_payment`, and `other` require a written explanation (`>= 15` chars enforced by SQL `CHECK`), automatic `incident_occurred_at` / `recorded_at`, device GPS telemetry (`gps_status = 'captured'` only when hardware provides valid coordinates, else `'unavailable'`/`'denied'`), driver/operator identity, original `waybill_id`, optional supporting photograph, preservation of parcel custody and outstanding balance, and status `'Delivery Attempted'` (never auto-marked `'Delivered'`).
4. **Delivery Confirmation vs Payment Collection:** `delivery_confirmations` marks `waybills.delivery_confirmed = TRUE` without settling payment; `waybill_payment_collections` marks `waybills.payment_settled = TRUE` without confirming delivery.

### 5.4 Pending Driver Cash, Daily Closing, Reopening & Reapproval (Founder Decisions #2, #3, #4)
1. **IST Daily Shift (`00:00–23:59 IST`):** All `shift_date` groupings derive from `(timestamptz AT TIME ZONE 'Asia/Kolkata')::date`.
2. **Pending Driver Cash (Founder Decision #3):**
   - Daily closing may be submitted while driver `To-Pay` cash remains pending.
   - `driver_cash_pending_paise` stays explicitly separated from `driver_cash_settled_paise` and `physical_counter_cash_paise` — unsettled cash is **never** included in depot cash deposited (`paid_cash_paise` / `physical_counter_cash_paise`).
   - Pending `driver_cash_settlements` (`status IN ('pending', 'partial', 'disputed')`) carry forward across shifts with original `origin_shift_date` preserved alongside subsequent `settlement_shift_date` collection events in `driver_cash_settlement_events`.
3. **Controlled Reopening & Mandatory Reapproval (Founder Decision #4):**
   - Both **`owner`** and **`admin`** may submit, approve, reopen (with mandatory `reopen_reason >= 10` chars + actor + timestamp + `audit_identity_ref`), and reapprove closings.
   - Opening transition `'approved'` -> `'reopened'` preserves the original approved `snapshot_jsonb` untouched in `daily_closing_events`, clears `approved_by`/`approved_at` on `daily_closings`, increments `revision_no`, requires audited compensating transactions (`ledger_entries`, never mutating prior rows) for any correction, recalculates shift balances, and enforces `'reopened'` -> `'resubmitted'` -> **mandatory `'reapproved'`** to relock the shift.

### 5.5 Smart AI Voice Typing Safeguards (Founder Decision #5 + 5 Capabilities)
1. **Allowed Scopes ONLY:** `voice_booking`, `delivery_report`, `driver_update`. Server rejects AI requests for accounts closing, ledger edits, tariffs, LR books, or user management.
2. **All 5 Required Capabilities:** (1) Punctuation & capitalization, (2) Filler-word removal, (3) Speech self-correction resolution, (4) Spoken-list formatting, (5) Grammar correction & translation (`en`, `ta`, `kn`, mixed/code-switched; extensible locale registry decoupled from core schema).
3. **Transcript-Only, No Audio Storage & ZDR Policies:**
   - **No original audio retention:** Audio is transcribed ephemerally; `ai_voice_transcripts.audio_retained` is constrained `FALSE`. Both `raw_transcript` and `cleaned_transcript` are stored in PostgreSQL.
   - **Operator Consent & Data Handling:** UI displays microphone/voice-processing notice and records `operator_consent_at` before enabling voice capture; payload excludes bank/auth secrets and PII beyond necessary consignment/delivery notes.
   - **Server-Side Keys & Verified Zero-Data-Retention (`zdr_policy_verified`):** Fastify holds AI provider credentials exclusively on the server and blocks cloud AI dispatch unless `zdr_policy_verified = TRUE` is configured for a vetted provider tier (no model training on Rajagopal Roadways transcripts).
   - **Retention Policy:** Transcripts linked to committed transactions inherit financial audit retention (`>= 7` years); abandoned unconfirmed drafts auto-purge on a configurable TTL (e.g., `30` days).
4. **Human Confirmation & Non-Mutation Rules:**
   - Cleaned text & structured draft are shown side-by-side; user must confirm (`user_confirmed = TRUE`).
   - Critical fields (`lr_number`, phone numbers, `qty`, `weight_kg`, monetary amounts) can **never** be silently modified by AI and require explicit human verification (`critical_fields_confirmed = TRUE`).
   - AI endpoints return suggestions only and can never execute delivery completion, payment settlement, cash reconciliation, or ledger/closing changes.
5. **Offline, Timeout (`<= 5s`) & Provider Error Handling:** Offline devices or timed-out/failed AI calls seamlessly fall back to `'offline_raw_pending'` or `'fallback_raw'`, allowing operator confirmation and submission of editable raw text via IndexedDB outbox without data loss or blocking corridor dispatch.

---

## 6. Security, Permission & Quality Safety Review

| Verification Area | Schema & Rule Control Verified |
|---|---|
| **Backend-Enforced Permissions** | 5 roles (`owner`, `admin`, `booking_operator`, `delivering_operator`, `driver`), `user_depot_scopes`, `trips.driver_user_id`, `waybill_current_delivery` (instant revocation on reassignment), and DTO financial redaction hiding company totals from non-`owner`/`admin` staff. |
| **LR Uniqueness & Concurrency** | `uq_single_enabled_counter_initial`, `ex_lr_books_no_overlap` (`btree_gist`), `uq_one_active_lr_book_per_counter`, `daily_lr_openings` continuation, `trg_lr_books_monotonic`, `lr_leaf_events` cancellation distinction + non-reuse, `physical_lr_reconciliations` + `lr_discrepancy_items` + immutable `physical_lr_evidence_photos` gating daily closing, `UNIQUE (lr_prefix, lr_number)`, and `version` locking. |
| **Delivery Assignment & Custody** | `waybill_delivery_assignment_events` (append-only) + `waybill_current_delivery`, `parcel_custody_transfers` (immutable + receiver ack + GPS), `delivery_confirmations` separate from `waybill_payment_collections`, and `delivery_incidents` (all 7 reasons, `>=15`-char explanation on refusals/`other`, auto timestamp/GPS). |
| **Financial Ledger & Flexible Freight Integrity** | Integer paise `BIGINT`, advisory `tariff_rules` (`is_advisory_only = TRUE`) + customer historical suggestions without forcing rates, operator-decided booking freight locked per booking, immutable `waybill_freight_history` + optional Owner consultation audit, legacy seed freight preserved verbatim (`legacy_preserved`), pending driver cash carried forward cleanly, `trg_ledger_entries_immutable`, and `record_classification = 'live'` filtering. |
| **Period-Lock & Reapproval** | `fn_assert_shift_unlocked` guards `waybills`, `waybill_items`, `waybill_payment_collections`, `driver_cash_settlements`, and `ledger_entries`; reopening preserves approved `snapshot_jsonb` in `daily_closing_events` and requires `resubmitted` -> `reapproved`. |
| **Idempotent Offline Sync** | `sync_idempotency_keys` (`client_mutation_id`), per-table unique keys, and safe `409` conflict queue without data loss. |
| **Migration & `CBE-40895`** | `migration_batches` (`source_backup_json`) + `migration_record_logs`, keeping `CBE-40895` in `'uncertain'` until physical verification resolves it; `record_source = 'physical_book_reconciliation'` preserves genuine physical-only LRs without duplicates. |
| **AI Privacy & Security** | Transcript-only (`audio_retained = FALSE`), server-only API keys, `zdr_policy_verified` guard, consent + 5 capabilities across 3 scopes only, critical field confirmation, offline raw fallback. |

---

## 7. Incorporated Founder Decisions & Pre-Cutover Sign-Off Status

All **6 Founder Decisions** are resolved and incorporated into this specification:

| # | Decision Topic | Approved Policy (Incorporated) | Remaining Pre-Cutover Operational Check (Before Live Cutover) |
|---|---|---|---|
| **1** | **Flexible Freight Pricing & Mysore Override (`Task 5B.1-R1`)** | Hardcoded `₹850` override (`NewBookingView.tsx:144-150`) **deprecated**; `tariff_rules` is **advisory only (`is_advisory_only = TRUE`)**. Booking Operator decides final freight (`pricing_mode`), can reuse/modify/enter new/ignore history, and optionally logs Owner oral consultation (`owner_consulted`); agreed booking freight is preserved immutably; 4 legacy freight values (`₹1,450`, `₹820`, `₹2,100`, `₹680`) preserved verbatim. | None — finalized (`tariff_rules` requires no compulsory pricing lock). |
| **2** | **Daily Shift Window** | **`00:00–23:59 IST`** (`Asia/Kolkata`) applied uniformly across bookings, trips, collections, settlements, LR reconciliation, and daily closing. | None — finalized. |
| **3** | **Pending Driver Cash** | **Allowed at closing submission.** Pending driver collections stay in `driver_cash_pending_paise`, excluded from depot cash deposited, carried forward across shifts with original & settlement history intact. | None — finalized. |
| **4** | **Reopening Approved Closing** | **Both `owner` and `admin`** may reopen with mandatory reason (`>= 10` chars), actor, timestamp, and audit identity; preserves approved snapshot; requires audited correction entries, balance recalculation, and **mandatory reapproval**. | None — finalized. |
| **5** | **AI Voice Storage & ZDR** | **Transcript-only** (`raw_transcript` + `cleaned_transcript`; `audio_retained = FALSE`), server-side keys only, **verified zero-data-retention** provider required, consent/privacy policy enforced, user confirmation mandatory. | Confirm and execute ZDR vendor agreement prior to enabling cloud AI endpoint in production. |
| **6** | **`CBE-40895` Classification** | Preserved as **`record_classification = 'uncertain'`** (never assumed QA or live; excluded from live ledger) until **Stage 5B.4** physical LR book + digital reconciliation establishes `issued` / `qa` / `cancelled` / `unused_quarantined`; LR `40895` never reused. | Execute physical book page photography and Admin review during Stage 5B.4 migration. |

---

## 8. Stage 5B.1 Final Quality Audit & Approval-Readiness Report

- **Specification Completeness:** Every schema entity, SQL `CHECK` constraint, `EXCLUDE USING gist` overlap guard, append-only trigger, period-lock trigger, RBAC projection rule, physical LR reconciliation workflow, custody/delivery/payment/refusal workflow, and Smart AI Voice Typing safeguard is specified end-to-end with zero internal contradictions.
- **Codebase Parity Verified:** Actual project files (`src/App.tsx`, `src/types.ts`, `src/data/initialData.ts`, `src/components/NewBookingView.tsx`, `src/utils/dailyClosing.ts`, `src/components/AccountsView.tsx`) were re-inspected directly. Existing freight calculation discrepancies (`NewBookingView.tsx:144-150` `item-2` weight check omission + 4 legacy seed freight figures preserved verbatim under `legacy_preserved`) are explicitly documented without overwriting historical amounts.
- **Safety & Baseline Integrity Verified:** Zero application source files modified, zero packages installed, `localStorage` untouched, `vitest run` (`10/10` passing) verified.
- **Stage 5B.1 Status:** **READY FOR FOUNDER SIGN-OFF TO PROCEED TO STAGE 5B.2 (Cloud PostgreSQL & Fastify Backend Foundation).**
