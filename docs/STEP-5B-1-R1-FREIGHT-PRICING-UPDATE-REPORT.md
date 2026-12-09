# Task 5B.1-R1 – Flexible Freight Pricing Update Report

**Project:** Rajagopal Roadways  
**Repository:** `D:\AI-PROJECTS\rajagopal-roadways-app` (`main`)  
**Target Updated:** `docs/STEP-5B-1-SCHEMA-AND-BUSINESS-RULES-SPEC.md`  
**Date:** 2026-12-09

---

## 1. Exact Sections Updated in `docs/STEP-5B-1-SCHEMA-AND-BUSINESS-RULES-SPEC.md`

Only freight-pricing and directly coupled schema/audit sections were updated; all unrelated business rules remain unchanged:

1. **Section 1 (`#2: Money, Flexible Freight & Numeric Precision`)** — Replaced server-computed compulsory freight wording with Booking Operator final freight authority, advisory-only reference pricing, arithmetic integrity validation (`total = base + door + stationery`), and immutable booking freight lock.
2. **Section 2 (`Entity-Relationship Overview`)** — Added `waybill_freight_history` under `waybills` and marked `tariff_rules` explicitly as optional reference pricing suggestions only (never compulsory or authoritative).
3. **Section 3.4 (`Optional Reference Pricing, Waybills, Historical Freight & Parcel Items`)** — Updated `tariff_rules`, `waybills`, `waybill_items`, indexes, and added `waybill_freight_history`.
4. **Section 3.8 (`Immutability, Monotonic LR & Period-Lock Triggers`)** — Added append-only immutability trigger `trg_waybill_freight_history_immutable` on `waybill_freight_history`.
5. **Section 4 (`Roles, Permissions & Financial Visibility Matrix`)** — Clarified `Create LR Bookings & Decide Final Freight` for `booking_operator`, `admin`, and `owner` while preserving `owner`/`admin` company-wide financial visibility.
6. **Section 5.2 (`Flexible Operator-Decided Freight Pricing & Historical Preservation`)** — Replaced compulsory fixed-tariff wording with the 12 approved flexible pricing rules and preserved the four legacy freight audit figures verbatim.
7. **Section 6 (`Security, Permission & Quality Safety Review`)** — Updated the `Financial Ledger & Flexible Freight Integrity` row.
8. **Section 7 (`Decision #1`) & Section 8 (`Stage 5B.1 Final Quality Audit & Approval-Readiness Report`)** — Removed the obsolete mandatory tariff-constant pricing lock gate and documented preservation of historical freight values.

---

## 2. Final Freight-Pricing Workflow

1. **Historical & Optional Reference Lookup (Advisory Only):**
   - When the Booking Operator enters customer details (`sender_phone` / `sender_name`), `destination_code`, `delivery_mode`, and parcels (`parcel_type`, `volume_label`, `qty`, `weight_kg`), the system queries prior committed `waybills` + `waybill_items` and optionally calculates an advisory reference from `tariff_rules` (`calculateBaseFreight` in paise; prototype `₹850` Mysuru special-case override deprecated).
   - Both historical rates and reference estimates are strictly **advisory** and never restrict operator entry.
2. **Operator Final Freight Choice (`pricing_mode`):**
   - The Booking Operator explicitly selects and submits the final commercial freight using one of four modes:
     - `'historical_customer_rate'` — Reuse a previously charged customer freight amount (`reference_waybill_id`).
     - `'modified_suggestion'` — Adjust an advisory historical/reference amount (`suggested_freight_paise` recorded alongside final amount).
     - `'custom_operator'` — Enter a completely new agreed amount.
     - `'ignored_history'` — Ignore historical pricing and enter custom commercial freight.
3. **Optional Oral Owner Consultation (No Digital Gate):**
   - When uncertain, the Booking Operator may obtain oral confirmation from the Owner without any mandatory digital approval pause.
   - An optional note (`owner_consulted = TRUE`, `owner_consultation_note`, `owner_consulted_recorded_by`, `owner_consulted_at`) records that consultation occurred — and is **never** populated or checked unless the operator actually consulted the Owner.
4. **Immutable Lock & Audited Changes:**
   - Upon booking confirmation, `base_freight_paise`, `door_surcharge_paise`, `stationery_paise`, and `total_freight_paise` are locked onto `waybills` and logged in `waybill_freight_history` (`'initial_booking'`). Future `tariff_rules` or later customer bookings never alter historical bookings.
   - Any permitted adjustment on an unlocked/reopened shift appends an immutable record to `waybill_freight_history` (`'operator_adjusted'` or `'reopened_correction'`) and `audit_logs` with actor identity, timestamp, and reason.
   - **`owner` and `admin`** retain complete company-wide financial visibility across all bookings and adjustments.

---

## 3. Database Implications

- **`tariff_rules` (Optional Reference Only):** Added `is_advisory_only BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_advisory_only = TRUE)` and made reference link `waybills.reference_tariff_rule_id` nullable/optional.
- **Customer & Parcel Historical Freight Indexes:** Added `idx_waybills_customer_freight_history`, `idx_waybills_sender_name_freight_history`, and `idx_waybill_items_freight_lookup` to surface historical rates by customer phone/name, destination, delivery mode, parcel type, parcel size (`volume_label`), weight, and quantity.
- **Operator Freight & Consultation Columns on `waybills`:** Added `reference_tariff_rule_id`, `reference_waybill_id`, `suggested_freight_paise`, `pricing_mode`, `owner_consulted`, `owner_consultation_note`, `owner_consulted_recorded_by`, `owner_consulted_at`, plus SQL `CHECK` ensuring consultation notes require explicit operator attribution and timestamp when `owner_consulted = TRUE`.
- **Append-Only Freight Change Audit (`waybill_freight_history` + `trg_waybill_freight_history_immutable`):** Permanently records initial agreed freight and any audited adjustment (prior/new base, door, stationery, total paise, reference link, consultation note, actor, timestamp, and reason `>= 5` chars on edits).

---

## 4. Confirmation That Historical Freight Is Preserved

Confirmed in Section 5.2, Section 7 (Decision #1), and Section 8:
- Historical and migrated bookings retain their original agreed `base_freight_paise` (`pricing_mode = 'legacy_preserved'`) and are **never retroactively recalculated or overwritten** by future `tariff_rules` changes.
- All four legacy seed freight audit findings from `src/data/initialData.ts` are preserved verbatim without inventing replacement amounts:
  - `wb-40892` (`MYS`, `6` Carton Boxes / `95 kg`): **`₹1,450`** preserved (`₹820` advisory reference, discrepancy `₹630`).
  - `wb-40889` (`CONN`, `4` Gunny Bags / `70 kg`): **`₹820`** preserved (`₹660` advisory reference, discrepancy `₹160`).
  - `wb-40881` (`CMR`, `6` Gunny Bags / `140 kg`): **`₹2,100`** preserved (`₹810` advisory reference, discrepancy `₹1,290`).
  - `wb-40875` (`NJG`, `3` Poly Bags / `48 kg`): **`₹680`** preserved (`₹390` advisory reference, discrepancy `₹290`).

---

## 5. `git diff --name-only`

```text
(empty — zero modified tracked files)
```

## 6. `git status --short`

```text
?? docs/STEP-5A-OPERATIONAL-DATA-RELIABILITY-AUDIT.md
?? docs/STEP-5B-1-SCHEMA-AND-BUSINESS-RULES-SPEC.md
?? docs/STEP-5B-1-R1-FREIGHT-PRICING-UPDATE-REPORT.md
```

---

## 7. Confirmation That No Application Files Were Modified

Verified directly via `git diff --name-only` and `git status --short`: **zero** files under `src/`, `package.json`, `package-lock.json`, `index.html`, `vite.config.ts`, `tsconfig.json`, `vitest.config.ts`, or browser `localStorage` were modified; no packages were installed, no database or cloud infrastructure was provisioned, and no Git commits or pushes were executed.
