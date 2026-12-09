-- Stage 5B.2-D2 Migration 003: Advisory Reference Pricing, Waybills, Flexible Freight, Trips, Custody, Delivery & Incidents

-- Transcript-only Smart AI Voice audit log (referenced by waybills, trips, confirmations, incidents)
CREATE TABLE IF NOT EXISTS ai_voice_transcripts (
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
  capabilities_applied      TEXT[] NOT NULL DEFAULT '{}',
  structured_draft_jsonb    JSONB,
  critical_fields_jsonb     JSONB,
  processing_status         VARCHAR(24) NOT NULL CHECK (processing_status IN (
                              'ai_cleaned', 'fallback_raw', 'offline_raw_pending'
                            )),
  model_provider            TEXT,
  zdr_policy_verified       BOOLEAN NOT NULL DEFAULT FALSE,
  audio_retained            BOOLEAN NOT NULL DEFAULT FALSE CHECK (audio_retained = FALSE),
  operator_consent_at       TIMESTAMPTZ NOT NULL,
  user_confirmed            BOOLEAN NOT NULL DEFAULT FALSE,
  critical_fields_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  confirmed_at              TIMESTAMPTZ,
  linked_entity_type        VARCHAR(32),
  linked_entity_id          UUID,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (NOT user_confirmed OR confirmed_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_ai_voice_actor_time
  ON ai_voice_transcripts (actor_user_id, created_at DESC);

-- Optional advisory reference rates ONLY; never compulsory or restrictive on booking freight
CREATE TABLE IF NOT EXISTS tariff_rules (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  destination_code         VARCHAR(10) NOT NULL,
  destination_label        TEXT NOT NULL,
  destination_city         TEXT NOT NULL,
  badge_text               TEXT NOT NULL,
  base_rate_per_pkg_paise  BIGINT NOT NULL CHECK (base_rate_per_pkg_paise > 0),
  pkg_multiplier_bps       INTEGER NOT NULL DEFAULT 7200,
  weight_rate_paise_per_kg INTEGER NOT NULL DEFAULT 220,
  min_freight_paise        BIGINT NOT NULL DEFAULT 15000,
  door_surcharge_paise     BIGINT NOT NULL DEFAULT 15000,
  stationery_fee_paise     BIGINT NOT NULL DEFAULT 2000,
  rounding_unit_paise      INTEGER NOT NULL DEFAULT 1000,
  is_advisory_only         BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_advisory_only = TRUE),
  effective_from           TIMESTAMPTZ NOT NULL DEFAULT now(),
  active                   BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tariff_rules_active_dest
  ON tariff_rules (destination_code)
  WHERE active = TRUE;

CREATE TABLE IF NOT EXISTS waybills (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_mutation_id          UUID UNIQUE,
  record_classification       VARCHAR(16) NOT NULL DEFAULT 'live'
                              CHECK (record_classification IN ('live', 'seed', 'qa', 'uncertain')),
  record_source               VARCHAR(36) NOT NULL DEFAULT 'digital_booking'
                              CHECK (record_source IN (
                                'digital_booking',
                                'offline_sync',
                                'browser_migration',
                                'physical_book_reconciliation'
                              )),
  depot_id                    UUID NOT NULL REFERENCES depots(id),
  counter_id                  UUID REFERENCES booking_counters(id),
  destination_depot_id        UUID REFERENCES depots(id),
  shift_date                  DATE NOT NULL, -- IST operational date (00:00–23:59 IST)
  original_booking_date       DATE NOT NULL,
  lr_book_id                  UUID REFERENCES lr_books(id),
  lr_prefix                   VARCHAR(10) NOT NULL DEFAULT 'CBE',
  lr_number                   INTEGER NOT NULL CHECK (lr_number BETWEEN 1 AND 999999),
  lr_code                     VARCHAR(24) GENERATED ALWAYS AS (lr_prefix || '-' || lr_number::text) STORED,
  origin_label                TEXT NOT NULL,
  destination_code            VARCHAR(10) NOT NULL,
  destination_city            TEXT NOT NULL,
  sender_name                 TEXT NOT NULL,
  sender_phone                VARCHAR(20) NOT NULL,
  receiver_name               TEXT NOT NULL,
  receiver_phone              VARCHAR(20) NOT NULL,
  delivery_mode               VARCHAR(16) NOT NULL CHECK (delivery_mode IN ('depot', 'office', 'door')),
  door_address                TEXT,
  total_packages              INTEGER NOT NULL CHECK (total_packages > 0),
  total_weight_kg             NUMERIC(10,2) NOT NULL CHECK (total_weight_kg >= 0),
  reference_tariff_rule_id    UUID REFERENCES tariff_rules(id),
  reference_waybill_id        UUID REFERENCES waybills(id),
  suggested_freight_paise     BIGINT CHECK (suggested_freight_paise IS NULL OR suggested_freight_paise >= 0),
  pricing_mode                VARCHAR(32) NOT NULL DEFAULT 'custom_operator' CHECK (pricing_mode IN (
                                'historical_customer_rate',
                                'modified_suggestion',
                                'custom_operator',
                                'ignored_history',
                                'reference_formula',
                                'legacy_preserved'
                              )),
  base_freight_paise          BIGINT NOT NULL CHECK (base_freight_paise >= 0),
  door_surcharge_paise        BIGINT NOT NULL DEFAULT 0 CHECK (door_surcharge_paise >= 0),
  stationery_paise            BIGINT NOT NULL DEFAULT 0 CHECK (stationery_paise >= 0),
  total_freight_paise         BIGINT NOT NULL CHECK (
                                total_freight_paise = base_freight_paise + door_surcharge_paise + stationery_paise
                              ),
  owner_consulted             BOOLEAN NOT NULL DEFAULT FALSE,
  owner_consultation_note     TEXT,
  owner_consulted_recorded_by UUID REFERENCES users(id),
  owner_consulted_at          TIMESTAMPTZ,
  payment_type                VARCHAR(16) NOT NULL CHECK (payment_type IN ('paid', 'to-pay', 'account')),
  paid_instrument             VARCHAR(16),
  eway_attached               BOOLEAN NOT NULL DEFAULT FALSE,
  eway_number                 VARCHAR(20),
  current_status              VARCHAR(32) NOT NULL CHECK (current_status IN (
                                'Booked & Manifested',
                                'In Transit',
                                'Received At CMR',
                                'Connecting Transit',
                                'Connecting Mysuru',
                                'Delivery Attempted',
                                'Delivered',
                                'Voided'
                              )),
  delivery_confirmed          BOOLEAN NOT NULL DEFAULT FALSE,
  payment_settled             BOOLEAN NOT NULL DEFAULT FALSE,
  voice_transcript_id         UUID REFERENCES ai_voice_transcripts(id),
  sms_ack                     BOOLEAN NOT NULL DEFAULT FALSE,
  is_voided                   BOOLEAN NOT NULL DEFAULT FALSE,
  void_reason                 TEXT,
  voided_by                   UUID REFERENCES users(id),
  voided_at                   TIMESTAMPTZ,
  created_by                  UUID NOT NULL REFERENCES users(id),
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  version                     INTEGER NOT NULL DEFAULT 1,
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

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.table_constraints
    WHERE constraint_schema = current_schema()
      AND table_name = 'lr_discrepancy_items'
      AND constraint_name = 'fk_lr_discrepancy_waybill'
  ) THEN
    ALTER TABLE lr_discrepancy_items
      ADD CONSTRAINT fk_lr_discrepancy_waybill
      FOREIGN KEY (resolved_waybill_id) REFERENCES waybills(id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_waybills_shift_depot_live
  ON waybills (depot_id, shift_date, record_classification)
  WHERE is_voided = FALSE;

CREATE INDEX IF NOT EXISTS idx_waybills_customer_freight_history
  ON waybills (sender_phone, destination_code, delivery_mode, created_at DESC)
  WHERE record_classification = 'live' AND is_voided = FALSE;

CREATE INDEX IF NOT EXISTS idx_waybills_sender_name_freight_history
  ON waybills (lower(sender_name), destination_code, created_at DESC)
  WHERE record_classification = 'live' AND is_voided = FALSE;

CREATE TABLE IF NOT EXISTS waybill_items (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  waybill_id   UUID NOT NULL REFERENCES waybills(id) ON DELETE CASCADE,
  line_no      SMALLINT NOT NULL CHECK (line_no >= 1),
  parcel_type  VARCHAR(32) NOT NULL CHECK (parcel_type IN (
                 'Carton Box', 'Poly Bag', 'Gunny Bag', 'Wooden Box', 'Rod (Length)', 'Other'
               )),
  qty          INTEGER NOT NULL CHECK (qty > 0),
  unit_label   VARCHAR(24) NOT NULL,
  description  TEXT NOT NULL,
  weight_kg    NUMERIC(10,2) CHECK (weight_kg IS NULL OR weight_kg >= 0),
  volume_label TEXT NOT NULL,
  handling_tag TEXT NOT NULL,
  UNIQUE (waybill_id, line_no)
);

CREATE INDEX IF NOT EXISTS idx_waybill_items_freight_lookup
  ON waybill_items (parcel_type, volume_label, waybill_id);

CREATE TABLE IF NOT EXISTS waybill_freight_history (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  waybill_id               UUID NOT NULL REFERENCES waybills(id),
  event_type               VARCHAR(24) NOT NULL CHECK (event_type IN (
                             'initial_booking', 'operator_adjusted', 'reopened_correction'
                           )),
  pricing_mode             VARCHAR(32) NOT NULL,
  previous_base_paise      BIGINT,
  previous_door_paise      BIGINT,
  previous_stationery_paise BIGINT,
  previous_total_paise     BIGINT,
  new_base_paise           BIGINT NOT NULL CHECK (new_base_paise >= 0),
  new_door_paise           BIGINT NOT NULL CHECK (new_door_paise >= 0),
  new_stationery_paise     BIGINT NOT NULL CHECK (new_stationery_paise >= 0),
  new_total_paise          BIGINT NOT NULL CHECK (new_total_paise = new_base_paise + new_door_paise + new_stationery_paise),
  reference_waybill_id     UUID REFERENCES waybills(id),
  suggested_freight_paise  BIGINT,
  owner_consulted          BOOLEAN NOT NULL DEFAULT FALSE,
  owner_consultation_note  TEXT,
  change_reason            TEXT,
  actor_user_id            UUID NOT NULL REFERENCES users(id),
  changed_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  client_mutation_id       UUID UNIQUE,
  CHECK (event_type = 'initial_booking' OR (change_reason IS NOT NULL AND length(trim(change_reason)) >= 5))
);

CREATE INDEX IF NOT EXISTS idx_wfh_waybill_time
  ON waybill_freight_history (waybill_id, changed_at DESC);

CREATE TABLE IF NOT EXISTS trips (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_classification VARCHAR(16) NOT NULL DEFAULT 'live'
                        CHECK (record_classification IN ('live', 'seed', 'qa', 'uncertain')),
  shift_date            DATE NOT NULL,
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

CREATE TABLE IF NOT EXISTS waybill_trip_assignments (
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

CREATE UNIQUE INDEX IF NOT EXISTS uq_waybill_current_trip
  ON waybill_trip_assignments (waybill_id)
  WHERE is_current = TRUE;

CREATE INDEX IF NOT EXISTS idx_wta_trip_current
  ON waybill_trip_assignments (trip_id)
  WHERE is_current = TRUE;

CREATE TABLE IF NOT EXISTS waybill_delivery_assignment_events (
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

CREATE INDEX IF NOT EXISTS idx_wdae_waybill_time
  ON waybill_delivery_assignment_events (waybill_id, created_at DESC);

CREATE TABLE IF NOT EXISTS waybill_current_delivery (
  waybill_id       UUID PRIMARY KEY REFERENCES waybills(id),
  latest_event_id  UUID NOT NULL REFERENCES waybill_delivery_assignment_events(id),
  assignee_role    VARCHAR(32) NOT NULL CHECK (assignee_role IN ('delivering_operator', 'driver')),
  assignee_user_id UUID NOT NULL REFERENCES users(id),
  depot_id         UUID REFERENCES depots(id),
  trip_id          UUID REFERENCES trips(id),
  assigned_at      TIMESTAMPTZ NOT NULL,
  version          INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_wcd_assignee
  ON waybill_current_delivery (assignee_user_id, depot_id);

CREATE TABLE IF NOT EXISTS parcel_custody_transfers (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  waybill_id            UUID NOT NULL REFERENCES waybills(id),
  from_custodian_type   VARCHAR(24) NOT NULL CHECK (from_custodian_type IN ('counter', 'driver', 'depot', 'connecting_carrier')),
  from_user_id          UUID REFERENCES users(id),
  from_depot_id         UUID REFERENCES depots(id),
  from_trip_id          UUID REFERENCES trips(id),
  to_custodian_type     VARCHAR(24) NOT NULL CHECK (to_custodian_type IN ('counter', 'driver', 'depot', 'connecting_carrier', 'consignee')),
  to_user_id            UUID REFERENCES users(id),
  to_depot_id           UUID REFERENCES depots(id),
  to_trip_id            UUID REFERENCES trips(id),
  external_carrier_name TEXT,
  external_handover_ref TEXT,
  packages_transferred  INTEGER NOT NULL CHECK (packages_transferred > 0),
  condition_status      VARCHAR(16) NOT NULL DEFAULT 'intact' CHECK (condition_status IN ('intact', 'partial', 'damaged')),
  handover_notes        TEXT,
  acknowledgment_status VARCHAR(24) NOT NULL DEFAULT 'acknowledged'
                        CHECK (acknowledgment_status IN ('pending_ack', 'acknowledged', 'disputed_shortage')),
  acknowledged_by       UUID NOT NULL REFERENCES users(id),
  acknowledged_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_by           UUID NOT NULL REFERENCES users(id),
  occurred_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  gps_status            VARCHAR(20) NOT NULL DEFAULT 'unavailable' CHECK (gps_status IN ('captured', 'unavailable', 'denied', 'offline_cached')),
  gps_lat               NUMERIC(9,6),
  gps_lng               NUMERIC(9,6),
  gps_accuracy_m        NUMERIC(8,2),
  client_mutation_id    UUID UNIQUE,
  CHECK (gps_status <> 'captured' OR (gps_lat BETWEEN -90 AND 90 AND gps_lng BETWEEN -180 AND 180))
);

CREATE INDEX IF NOT EXISTS idx_custody_waybill_time
  ON parcel_custody_transfers (waybill_id, recorded_at);

CREATE TABLE IF NOT EXISTS delivery_confirmations (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  waybill_id           UUID NOT NULL UNIQUE REFERENCES waybills(id),
  depot_id             UUID NOT NULL REFERENCES depots(id),
  trip_id              UUID REFERENCES trips(id),
  delivered_by_user_id UUID NOT NULL REFERENCES users(id),
  recipient_name       TEXT NOT NULL,
  recipient_phone      VARCHAR(20),
  proof_type           VARCHAR(24) NOT NULL CHECK (proof_type IN ('signature', 'otp', 'photo', 'manual_ack')),
  proof_reference      TEXT,
  delivered_packages   INTEGER NOT NULL CHECK (delivered_packages > 0),
  delivery_remarks     TEXT,
  voice_transcript_id  UUID REFERENCES ai_voice_transcripts(id),
  gps_status           VARCHAR(20) NOT NULL DEFAULT 'unavailable' CHECK (gps_status IN ('captured', 'unavailable', 'denied', 'offline_cached')),
  gps_lat              NUMERIC(9,6),
  gps_lng              NUMERIC(9,6),
  gps_accuracy_m       NUMERIC(8,2),
  delivered_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  client_mutation_id   UUID UNIQUE,
  CHECK (gps_status <> 'captured' OR (gps_lat BETWEEN -90 AND 90 AND gps_lng BETWEEN -180 AND 180))
);

CREATE TABLE IF NOT EXISTS waybill_payment_collections (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_classification VARCHAR(16) NOT NULL DEFAULT 'live'
                        CHECK (record_classification IN ('live', 'seed', 'qa', 'uncertain')),
  waybill_id            UUID NOT NULL REFERENCES waybills(id),
  depot_id              UUID NOT NULL REFERENCES depots(id),
  shift_date            DATE NOT NULL,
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

CREATE INDEX IF NOT EXISTS idx_wpc_waybill
  ON waybill_payment_collections (waybill_id, collected_at);

CREATE TABLE IF NOT EXISTS delivery_incidents (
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
  CHECK (
    failed_delivery_reason NOT IN ('receiver_refused_parcel', 'receiver_refused_payment', 'other')
    OR (explanation IS NOT NULL AND length(trim(explanation)) >= 15)
  ),
  CHECK (gps_status <> 'captured' OR (gps_lat BETWEEN -90 AND 90 AND gps_lng BETWEEN -180 AND 180))
);

CREATE INDEX IF NOT EXISTS idx_delivery_incidents_waybill
  ON delivery_incidents (waybill_id, incident_occurred_at DESC);

CREATE TABLE IF NOT EXISTS waybill_status_history (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  waybill_id         UUID NOT NULL REFERENCES waybills(id),
  from_status        VARCHAR(32),
  to_status          VARCHAR(32) NOT NULL,
  depot_id           UUID NOT NULL REFERENCES depots(id),
  trip_id            UUID REFERENCES trips(id),
  actor_user_id      UUID NOT NULL REFERENCES users(id),
  notes              TEXT,
  client_mutation_id UUID UNIQUE,
  occurred_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wsh_waybill_time
  ON waybill_status_history (waybill_id, recorded_at);

CREATE TABLE IF NOT EXISTS logistics_exceptions (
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
