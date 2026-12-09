-- Stage 5B.2-D2 Migration 001: Extensions, Core Depots, RBAC Users & Single Booking Counter

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS depots (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code            VARCHAR(10) UNIQUE NOT NULL, -- 'CBE-01', 'THL', 'CMR', 'NJG', 'MYS'
  stop_code       VARCHAR(10) NOT NULL,        -- 'CBE', 'THL', 'CMR', 'NJG', 'MYS'
  name            TEXT NOT NULL,
  is_origin_hub   BOOLEAN NOT NULL DEFAULT FALSE,
  corridor_order  SMALLINT NOT NULL UNIQUE CHECK (corridor_order BETWEEN 1 AND 10),
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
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

CREATE TABLE IF NOT EXISTS user_depot_scopes (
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

CREATE TABLE IF NOT EXISTS refresh_sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash      TEXT UNIQUE NOT NULL,
  device_label    TEXT,
  expires_at      TIMESTAMPTZ NOT NULL,
  revoked_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS booking_counters (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  depot_id        UUID NOT NULL REFERENCES depots(id),
  counter_code    VARCHAR(20) UNIQUE NOT NULL, -- Initial rollout: 'CBE-C1'
  name            TEXT NOT NULL,
  is_enabled      BOOLEAN NOT NULL DEFAULT FALSE, -- Only 'CBE-C1' = TRUE at initial launch
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Initial rollout guard: enforce at most 1 enabled booking counter until multi-counter phase is approved
CREATE UNIQUE INDEX IF NOT EXISTS uq_single_enabled_counter_initial
  ON booking_counters ((is_enabled))
  WHERE is_enabled = TRUE;
