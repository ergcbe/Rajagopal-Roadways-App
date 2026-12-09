-- Stage 5B.2-D2 Migration 006: Initial Corridor Depots, Single Counter CBE-C1 & Optional Advisory Tariff References

INSERT INTO depots (code, stop_code, name, is_origin_hub, corridor_order, active)
VALUES
  ('CBE-01', 'CBE', 'Coimbatore Main Hub CBE-01', TRUE, 1, TRUE),
  ('THL',    'THL', 'Thalavadi Mountain Depot',   FALSE, 2, TRUE),
  ('CMR',    'CMR', 'Chamarajanagar Depot',       FALSE, 3, TRUE),
  ('NJG',    'NJG', 'Nanjangud Industrial Hub',   FALSE, 4, TRUE),
  ('MYS',    'MYS', 'Mysuru Central Terminus',    FALSE, 5, TRUE)
ON CONFLICT (code) DO NOTHING;

INSERT INTO booking_counters (depot_id, counter_code, name, is_enabled)
SELECT id, 'CBE-C1', 'Coimbatore Main Counter CBE-C1', TRUE
FROM depots
WHERE code = 'CBE-01'
ON CONFLICT (counter_code) DO NOTHING;

-- Optional advisory tariff reference rates ONLY (is_advisory_only = TRUE; never compulsory)
INSERT INTO tariff_rules (
  destination_code,
  destination_label,
  destination_city,
  badge_text,
  base_rate_per_pkg_paise,
  pkg_multiplier_bps,
  weight_rate_paise_per_kg,
  min_freight_paise,
  door_surcharge_paise,
  stationery_fee_paise,
  rounding_unit_paise,
  is_advisory_only,
  active
)
VALUES
  ('THL',  'Thalavadi (THL)',             'Thalavadi',        'THALAVADI DELIVERY',      9500,  7200, 220, 15000, 15000, 2000, 1000, TRUE, TRUE),
  ('CMR',  'Chamarajanagar (CMR)',        'Chamarajanagar',   'CHAMARAJANAGAR DELIVERY', 11500, 7200, 220, 15000, 15000, 2000, 1000, TRUE, TRUE),
  ('NJG',  'Nanjangud (NJG)',             'Nanjangud',        'NANJANGUD DELIVERY',      13000, 7200, 220, 15000, 15000, 2000, 1000, TRUE, TRUE),
  ('MYS',  'Mysuru (Direct MYS)',         'Mysuru',           'MYSURU DELIVERY',         14000, 7200, 220, 15000, 15000, 2000, 1000, TRUE, TRUE),
  ('CONN', 'Beyond Mysuru (Connecting)',  'Hassan / Hubballi','CONNECTING FORWARDING',   17500, 7200, 220, 15000, 15000, 2000, 1000, TRUE, TRUE)
ON CONFLICT (destination_code) WHERE active = TRUE DO NOTHING;
