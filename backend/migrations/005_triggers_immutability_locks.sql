-- Stage 5B.2-D2 Migration 005: Immutability Triggers, Monotonic LR Guard, Period Locks & PostgREST Lockdown

CREATE OR REPLACE FUNCTION fn_reject_mutation_on_append_only()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; % operations are prohibited.', TG_TABLE_NAME, TG_OP
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

DROP TRIGGER IF EXISTS trg_ledger_entries_immutable ON ledger_entries;
CREATE TRIGGER trg_ledger_entries_immutable
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

DROP TRIGGER IF EXISTS trg_waybill_status_history_immutable ON waybill_status_history;
CREATE TRIGGER trg_waybill_status_history_immutable
  BEFORE UPDATE OR DELETE ON waybill_status_history
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

DROP TRIGGER IF EXISTS trg_waybill_delivery_assignments_immutable ON waybill_delivery_assignment_events;
CREATE TRIGGER trg_waybill_delivery_assignments_immutable
  BEFORE UPDATE OR DELETE ON waybill_delivery_assignment_events
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

DROP TRIGGER IF EXISTS trg_daily_closing_events_immutable ON daily_closing_events;
CREATE TRIGGER trg_daily_closing_events_immutable
  BEFORE UPDATE OR DELETE ON daily_closing_events
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

DROP TRIGGER IF EXISTS trg_parcel_custody_transfers_immutable ON parcel_custody_transfers;
CREATE TRIGGER trg_parcel_custody_transfers_immutable
  BEFORE UPDATE OR DELETE ON parcel_custody_transfers
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

DROP TRIGGER IF EXISTS trg_delivery_incidents_immutable ON delivery_incidents;
CREATE TRIGGER trg_delivery_incidents_immutable
  BEFORE UPDATE OR DELETE ON delivery_incidents
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

DROP TRIGGER IF EXISTS trg_driver_cash_settlement_events_immutable ON driver_cash_settlement_events;
CREATE TRIGGER trg_driver_cash_settlement_events_immutable
  BEFORE UPDATE OR DELETE ON driver_cash_settlement_events
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

DROP TRIGGER IF EXISTS trg_lr_leaf_events_immutable ON lr_leaf_events;
CREATE TRIGGER trg_lr_leaf_events_immutable
  BEFORE UPDATE OR DELETE ON lr_leaf_events
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

DROP TRIGGER IF EXISTS trg_physical_lr_evidence_photos_immutable ON physical_lr_evidence_photos;
CREATE TRIGGER trg_physical_lr_evidence_photos_immutable
  BEFORE UPDATE OR DELETE ON physical_lr_evidence_photos
  FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation_on_append_only();

DROP TRIGGER IF EXISTS trg_waybill_freight_history_immutable ON waybill_freight_history;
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

DROP TRIGGER IF EXISTS trg_lr_books_monotonic ON lr_books;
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

DROP TRIGGER IF EXISTS trg_daily_closings_require_lr_reconciliation ON daily_closings;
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
  IF (TG_OP IN ('INSERT', 'UPDATE')) AND NEW.record_classification = 'live' THEN
    PERFORM fn_assert_shift_unlocked(NEW.depot_id, NEW.shift_date);
  END IF;
  IF (TG_OP IN ('UPDATE', 'DELETE')) AND OLD.record_classification = 'live' THEN
    PERFORM fn_assert_shift_unlocked(OLD.depot_id, OLD.shift_date);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_waybills_period_lock ON waybills;
CREATE TRIGGER trg_waybills_period_lock
  BEFORE INSERT OR UPDATE OR DELETE ON waybills
  FOR EACH ROW
  EXECUTE FUNCTION fn_guard_shift_row_period_lock();

DROP TRIGGER IF EXISTS trg_settlements_period_lock ON driver_cash_settlements;
CREATE TRIGGER trg_settlements_period_lock
  BEFORE INSERT OR UPDATE OR DELETE ON driver_cash_settlements
  FOR EACH ROW
  EXECUTE FUNCTION fn_guard_shift_row_period_lock();

DROP TRIGGER IF EXISTS trg_payment_collections_period_lock ON waybill_payment_collections;
CREATE TRIGGER trg_payment_collections_period_lock
  BEFORE INSERT OR UPDATE OR DELETE ON waybill_payment_collections
  FOR EACH ROW
  EXECUTE FUNCTION fn_guard_shift_row_period_lock();

DROP TRIGGER IF EXISTS trg_ledger_entries_period_lock ON ledger_entries;
CREATE TRIGGER trg_ledger_entries_period_lock
  BEFORE INSERT ON ledger_entries
  FOR EACH ROW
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

DROP TRIGGER IF EXISTS trg_waybill_items_period_lock ON waybill_items;
CREATE TRIGGER trg_waybill_items_period_lock
  BEFORE INSERT OR UPDATE OR DELETE ON waybill_items
  FOR EACH ROW EXECUTE FUNCTION fn_guard_waybill_items_period_lock();

-- Pin search_path on all trigger functions to the active schema + extensions (safe in both public & test_isolated)
DO $$
DECLARE
  v_schema TEXT := current_schema();
BEGIN
  EXECUTE format('ALTER FUNCTION fn_reject_mutation_on_append_only() SET search_path = %I, extensions, pg_temp', v_schema);
  EXECUTE format('ALTER FUNCTION fn_guard_lr_book_monotonic() SET search_path = %I, extensions, pg_temp', v_schema);
  EXECUTE format('ALTER FUNCTION fn_assert_lr_reconciliation_before_closing() SET search_path = %I, extensions, pg_temp', v_schema);
  EXECUTE format('ALTER FUNCTION fn_assert_shift_unlocked(UUID, DATE) SET search_path = %I, extensions, pg_temp', v_schema);
  EXECUTE format('ALTER FUNCTION fn_guard_shift_row_period_lock() SET search_path = %I, extensions, pg_temp', v_schema);
  EXECUTE format('ALTER FUNCTION fn_guard_waybill_items_period_lock() SET search_path = %I, extensions, pg_temp', v_schema);
END $$;

-- Lock down direct PostgREST access (anon/authenticated) when deployed in Supabase exposed schema;
-- Fastify connects exclusively via the backend PostgreSQL pool role.
DO $$
DECLARE
  v_tbl RECORD;
  v_schema TEXT := current_schema();
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon', 'authenticated')) THEN
    FOR v_tbl IN
      SELECT tablename FROM pg_tables WHERE schemaname = v_schema
    LOOP
      EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', v_schema, v_tbl.tablename);
      EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM anon, authenticated', v_schema, v_tbl.tablename);
    END LOOP;
  END IF;
END $$;
