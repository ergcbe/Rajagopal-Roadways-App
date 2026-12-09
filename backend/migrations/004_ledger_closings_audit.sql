-- Stage 5B.2-D2 Migration 004: Driver Settlements, Financial Ledger, Daily Closings, Audit & Migration Logs

CREATE TABLE IF NOT EXISTS driver_cash_settlements (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_classification    VARCHAR(16) NOT NULL DEFAULT 'live'
                           CHECK (record_classification IN ('live', 'seed', 'qa', 'uncertain')),
  trip_id                  UUID NOT NULL REFERENCES trips(id),
  depot_id                 UUID NOT NULL REFERENCES depots(id),
  origin_shift_date        DATE NOT NULL,
  shift_date               DATE NOT NULL,
  expected_topay_paise     BIGINT NOT NULL CHECK (expected_topay_paise >= 0),
  actual_collected_paise   BIGINT NOT NULL DEFAULT 0 CHECK (actual_collected_paise >= 0),
  approved_deduction_paise BIGINT NOT NULL DEFAULT 0 CHECK (approved_deduction_paise >= 0),
  outstanding_paise        BIGINT GENERATED ALWAYS AS (
                             GREATEST(0, expected_topay_paise - actual_collected_paise - approved_deduction_paise)
                           ) STORED,
  variance_paise           BIGINT GENERATED ALWAYS AS (
                             actual_collected_paise + approved_deduction_paise - expected_topay_paise
                           ) STORED,
  status                   VARCHAR(20) NOT NULL DEFAULT 'pending'
                           CHECK (status IN ('pending', 'partial', 'settled', 'verified', 'disputed')),
  settled_by               UUID REFERENCES users(id),
  settled_at               TIMESTAMPTZ,
  verified_by              UUID REFERENCES users(id),
  verified_at              TIMESTAMPTZ,
  remarks                  TEXT,
  version                  INTEGER NOT NULL DEFAULT 1,
  UNIQUE (trip_id, depot_id, origin_shift_date)
);

CREATE TABLE IF NOT EXISTS driver_cash_settlement_events (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_id           UUID NOT NULL REFERENCES driver_cash_settlements(id),
  event_type              VARCHAR(24) NOT NULL CHECK (event_type IN (
                            'expectation_refreshed', 'cash_received', 'verified', 'dispute_flagged', 'adjusted', 'carried_forward'
                          )),
  settlement_shift_date   DATE NOT NULL,
  amount_paise            BIGINT NOT NULL,
  expected_snapshot_paise BIGINT NOT NULL,
  actor_user_id           UUID NOT NULL REFERENCES users(id),
  notes                   TEXT,
  client_mutation_id      UUID UNIQUE,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS daily_closings (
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

CREATE TABLE IF NOT EXISTS ledger_entries (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_classification VARCHAR(16) NOT NULL DEFAULT 'live'
                        CHECK (record_classification IN ('live', 'seed', 'qa', 'uncertain')),
  depot_id              UUID NOT NULL REFERENCES depots(id),
  shift_date            DATE NOT NULL,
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
  closing_id            UUID REFERENCES daily_closings(id),
  reference_code        TEXT,
  reason                TEXT,
  actor_user_id         UUID NOT NULL REFERENCES users(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ledger_depot_shift_bucket
  ON ledger_entries (depot_id, shift_date, account_bucket)
  WHERE record_classification = 'live';

CREATE TABLE IF NOT EXISTS daily_closing_events (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  closing_id         UUID NOT NULL REFERENCES daily_closings(id),
  revision_no        INTEGER NOT NULL,
  action             VARCHAR(24) NOT NULL CHECK (action IN (
                       'submitted', 'approved', 'reopened', 'resubmitted', 'reapproved', 'exported_csv', 'exported_pdf'
                     )),
  actor_user_id      UUID NOT NULL REFERENCES users(id),
  audit_identity_ref TEXT NOT NULL,
  reason             TEXT,
  snapshot_jsonb     JSONB NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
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

CREATE INDEX IF NOT EXISTS idx_audit_entity
  ON audit_logs (entity_type, entity_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sync_idempotency_keys (
  client_mutation_id UUID PRIMARY KEY,
  user_id            UUID NOT NULL REFERENCES users(id),
  mutation_type      VARCHAR(40) NOT NULL,
  status_code        SMALLINT NOT NULL,
  response_body      JSONB NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS migration_batches (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_name        TEXT NOT NULL,
  executed_by        UUID NOT NULL REFERENCES users(id),
  status             VARCHAR(24) NOT NULL CHECK (status IN ('dry_run', 'committed', 'partial_review', 'failed')),
  total_inspected    INTEGER NOT NULL DEFAULT 0,
  imported_count     INTEGER NOT NULL DEFAULT 0,
  duplicate_count    INTEGER NOT NULL DEFAULT 0,
  rejected_count     INTEGER NOT NULL DEFAULT 0,
  uncertain_count    INTEGER NOT NULL DEFAULT 0,
  source_backup_json JSONB NOT NULL,
  started_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at       TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS migration_record_logs (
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
