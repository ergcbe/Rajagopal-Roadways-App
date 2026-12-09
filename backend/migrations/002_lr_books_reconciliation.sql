-- Stage 5B.2-D2 Migration 002: LR Books, Daily Openings, Leaf Lifecycle & Physical LR Reconciliation

CREATE TABLE IF NOT EXISTS lr_books (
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
  CONSTRAINT ex_lr_books_no_overlap EXCLUDE USING gist (
    lr_prefix WITH =,
    int4range(range_start, range_end, '[]') WITH &&
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_one_active_lr_book_per_counter
  ON lr_books (counter_id)
  WHERE status = 'active';

CREATE TABLE IF NOT EXISTS daily_lr_openings (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  depot_id                UUID NOT NULL REFERENCES depots(id),
  counter_id              UUID NOT NULL REFERENCES booking_counters(id),
  lr_book_id              UUID NOT NULL REFERENCES lr_books(id),
  shift_date              DATE NOT NULL, -- IST operational date (00:00–23:59 IST)
  previous_closing_lr     INTEGER,
  opening_lr_number       INTEGER NOT NULL,
  continuation_mode       VARCHAR(24) NOT NULL CHECK (continuation_mode IN (
                            'initial_opening', 'auto_continued', 'manual_book_switch'
                          )),
  physical_leaf_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  opened_by               UUID NOT NULL REFERENCES users(id),
  opened_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  notes                   TEXT,
  UNIQUE (counter_id, shift_date),
  CHECK (
    previous_closing_lr IS NULL
    OR continuation_mode = 'manual_book_switch'
    OR opening_lr_number = previous_closing_lr + 1
  )
);

CREATE TABLE IF NOT EXISTS lr_leaf_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lr_book_id      UUID NOT NULL REFERENCES lr_books(id),
  lr_prefix       VARCHAR(10) NOT NULL,
  lr_number       INTEGER NOT NULL,
  event_type      VARCHAR(32) NOT NULL CHECK (event_type IN (
                    'issued',
                    'unused_leaf_cancelled',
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

CREATE TABLE IF NOT EXISTS physical_lr_reconciliations (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  depot_id                UUID NOT NULL REFERENCES depots(id),
  counter_id              UUID NOT NULL REFERENCES booking_counters(id),
  lr_book_id              UUID NOT NULL REFERENCES lr_books(id),
  shift_date              DATE NOT NULL,
  expected_last_issued_lr INTEGER,
  reported_last_issued_lr INTEGER,
  expected_next_unused_lr INTEGER NOT NULL,
  reported_next_unused_lr INTEGER NOT NULL,
  digital_issued_count    INTEGER NOT NULL CHECK (digital_issued_count >= 0),
  digital_voided_count    INTEGER NOT NULL CHECK (digital_voided_count >= 0),
  unused_cancelled_count  INTEGER NOT NULL CHECK (unused_cancelled_count >= 0),
  skipped_spoiled_count   INTEGER NOT NULL CHECK (skipped_spoiled_count >= 0),
  has_discrepancy         BOOLEAN NOT NULL,
  discrepancy_status      VARCHAR(24) NOT NULL CHECK (discrepancy_status IN (
                            'none', 'open_discrepancy', 'admin_verified'
                          )),
  discrepancy_summary     TEXT,
  closing_gate_status     VARCHAR(32) NOT NULL CHECK (closing_gate_status IN (
                            'pending_photos',
                            'matched',
                            'blocked_discrepancy',
                            'admin_verified',
                            'exception_authorized'
                          )),
  submitted_by            UUID NOT NULL REFERENCES users(id),
  submitted_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_by             UUID REFERENCES users(id),
  verified_at             TIMESTAMPTZ,
  verification_notes      TEXT,
  exception_authorized_by UUID REFERENCES users(id),
  exception_authorized_at TIMESTAMPTZ,
  exception_reason        TEXT,
  version                 INTEGER NOT NULL DEFAULT 1,
  UNIQUE (counter_id, lr_book_id, shift_date),
  CHECK (NOT has_discrepancy OR (discrepancy_summary IS NOT NULL AND length(trim(discrepancy_summary)) >= 5)),
  CHECK (
    closing_gate_status <> 'exception_authorized'
    OR (exception_authorized_by IS NOT NULL AND exception_reason IS NOT NULL AND length(trim(exception_reason)) >= 15)
  ),
  CHECK (discrepancy_status <> 'admin_verified' OR (verified_by IS NOT NULL AND verified_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS lr_discrepancy_items (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reconciliation_id      UUID REFERENCES physical_lr_reconciliations(id),
  depot_id               UUID NOT NULL REFERENCES depots(id),
  lr_book_id             UUID REFERENCES lr_books(id),
  lr_prefix              VARCHAR(10) NOT NULL DEFAULT 'CBE',
  lr_number              INTEGER NOT NULL,
  discrepancy_type       VARCHAR(40) NOT NULL CHECK (discrepancy_type IN (
                           'already_used_without_digital',
                           'missing_physical_leaf',
                           'uncertain_migration_record',
                           'counter_sequence_mismatch',
                           'unexplained_skip_or_cancel'
                         )),
  digital_search_summary JSONB NOT NULL,
  resolution_status      VARCHAR(32) NOT NULL DEFAULT 'unresolved_admin_review'
                         CHECK (resolution_status IN (
                           'unresolved_admin_review',
                           'reconciled_existing_booking',
                           'historical_record_created',
                           'classified_qa',
                           'classified_cancelled_leaf',
                           'classified_unused_quarantined'
                         )),
  resolved_waybill_id    UUID, -- FK fk_lr_discrepancy_waybill added in migration 003
  referred_by            UUID NOT NULL REFERENCES users(id),
  referred_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_by            UUID REFERENCES users(id),
  resolved_at            TIMESTAMPTZ,
  resolution_notes       TEXT,
  CHECK (
    resolution_status = 'unresolved_admin_review'
    OR (resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND resolution_notes IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_lr_discrepancy_open
  ON lr_discrepancy_items (depot_id, resolution_status)
  WHERE resolution_status = 'unresolved_admin_review';

CREATE TABLE IF NOT EXISTS physical_lr_evidence_photos (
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

CREATE INDEX IF NOT EXISTS idx_phys_lr_photos_reconciliation
  ON physical_lr_evidence_photos (reconciliation_id, photo_role);
