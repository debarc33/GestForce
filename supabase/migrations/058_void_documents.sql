-- ============================================================================
-- MIGRACIÓN 058: funciones void_invoice() y void_credit_debit_note()
-- ============================================================================
-- 17 dic 2026 -- Implementa "Anular documento" para factura/ticket/NC/ND,
-- según el diseño acordado con Deisy:
--
--   - Puede anular: el Administrador de la empresa, o cualquier usuario al
--     que un administrador le haya activado company_users.can_void_documents
--     (migración 056).
--   - Solo se puede anular un documento que NUNCA se envió a la DIAN
--     (fe_dian_status y fe_sent_at ambos NULL). Una vez enviado a la DIAN,
--     ya no hay vuelta atrás desde GestForce -- regla explícita de Deisy:
--     "Todo documento despues de enviado a la DIAN no se puede anular."
--   - No se anula si ya tiene pagos registrados (evita la complejidad de
--     revertir pagos parciales en esta primera versión).
--   - Anular NO borra el registro: lo marca con voided_at/voided_by/
--     void_reason (migración 057), se excluye de saldos/reportes, y se
--     revierte su efecto en inventario y contabilidad con movimientos/
--     asientos NUEVOS que cancelan a los originales -- nunca se borra ni se
--     edita un movimiento o asiento ya existente (así queda rastro de
--     auditoría completo de qué pasó y cuándo).
--
-- void_invoice(): factura o ticket (misma tabla invoices, mismo código para
-- ambos documentos -- un ticket nunca se envía a la DIAN, así que esa
-- condición siempre se cumple para tickets).
--
-- void_credit_debit_note(): revierte exactamente el ajuste de saldo que
-- create_credit_debit_note (migración 055) había aplicado -- y si la razón
-- de la nota había devuelto stock (return/cancellation/defective), también
-- revierte esa devolución de stock.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.void_invoice(p_invoice_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_invoice       invoices%ROWTYPE;
  v_item          invoice_items%ROWTYPE;
  v_line          journal_entry_lines%ROWTYPE;
  v_stock_before  numeric;
  v_stock_after   numeric;
  v_amount_paid   numeric;
  v_orig_entry_id uuid;
  v_je_id         uuid;
  v_je_year       text;
  v_je_seq        integer;
  v_je_number     text;
BEGIN
  SELECT * INTO v_invoice FROM invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Documento no encontrado';
  END IF;

  IF v_invoice.company_id NOT IN (SELECT user_company_ids()) THEN
    RAISE EXCEPTION 'Acceso denegado';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM company_users
    WHERE user_id = auth.uid()
      AND company_id = v_invoice.company_id
      AND (role = 'admin' OR can_void_documents = true)
  ) THEN
    RAISE EXCEPTION 'No tiene permiso para anular documentos';
  END IF;

  IF v_invoice.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'Este documento ya fue anulado';
  END IF;

  IF v_invoice.status <> 'issued' THEN
    RAISE EXCEPTION 'Solo se pueden anular documentos emitidos (los borradores se eliminan, no se anulan)';
  END IF;

  IF v_invoice.fe_dian_status IS NOT NULL OR v_invoice.fe_sent_at IS NOT NULL THEN
    RAISE EXCEPTION 'No se puede anular: este documento ya fue enviado a la DIAN';
  END IF;

  IF EXISTS (SELECT 1 FROM credit_debit_notes WHERE invoice_id = p_invoice_id) THEN
    RAISE EXCEPTION 'No se puede anular: tiene notas crédito/débito asociadas. Anule primero esas notas';
  END IF;

  SELECT amount_paid INTO v_amount_paid FROM receipts WHERE invoice_id = p_invoice_id FOR UPDATE;
  IF FOUND AND v_amount_paid > 0 THEN
    RAISE EXCEPTION 'No se puede anular: ya tiene pagos registrados';
  END IF;

  -- ── Revertir inventario: devolver el stock de cada ítem con producto ──
  FOR v_item IN SELECT * FROM invoice_items WHERE invoice_id = p_invoice_id
  LOOP
    IF v_item.product_id IS NOT NULL THEN
      SELECT stock INTO v_stock_before FROM products WHERE id = v_item.product_id FOR UPDATE;
      IF FOUND THEN
        v_stock_after := v_stock_before + v_item.quantity;

        UPDATE products SET stock = v_stock_after WHERE id = v_item.product_id;

        INSERT INTO inventory_movements (
          company_id, product_id, movement_type,
          quantity, stock_before, stock_after,
          reference_type, reference_id, reference_no, created_by
        ) VALUES (
          v_invoice.company_id, v_item.product_id, 'void_reversal',
          v_item.quantity, v_stock_before, v_stock_after,
          'invoice', p_invoice_id, v_invoice.invoice_number, auth.uid()
        );
      END IF;
    END IF;
  END LOOP;

  -- ── Revertir el comprobante contable: un asiento nuevo que cancela el
  --    original (nunca se borra ni se edita el asiento ya existente) ──
  SELECT id INTO v_orig_entry_id FROM journal_entries
    WHERE reference_id = p_invoice_id AND entry_type = 'sale'
    ORDER BY created_at LIMIT 1;

  IF v_orig_entry_id IS NOT NULL THEN
    v_je_year := to_char(now(), 'YYYY');
    SELECT COALESCE(count(*), 0) + 1 INTO v_je_seq FROM journal_entries
      WHERE company_id = v_invoice.company_id
        AND entry_date >= (v_je_year || '-01-01')::date
        AND entry_date <= (v_je_year || '-12-31')::date;
    v_je_number := 'CE-' || v_je_year || '-' || LPAD(v_je_seq::text, 4, '0');

    INSERT INTO journal_entries
      (company_id, entry_number, entry_date, entry_type, description, reference_id, status, created_by)
    VALUES
      (v_invoice.company_id, v_je_number, now()::date, 'void',
       'Anulación de ' || v_invoice.invoice_number, p_invoice_id, 'posted', auth.uid())
    RETURNING id INTO v_je_id;

    FOR v_line IN SELECT * FROM journal_entry_lines WHERE entry_id = v_orig_entry_id
    LOOP
      -- débito y crédito invertidos: cancela exactamente el asiento original
      INSERT INTO journal_entry_lines (entry_id, account_code, description, debit, credit)
      VALUES (v_je_id, v_line.account_code, 'Reversión anulación ' || v_invoice.invoice_number,
              v_line.credit, v_line.debit);
    END LOOP;
  END IF;

  -- El recibo asociado ya tenía amount_paid = 0 (se validó arriba); se marca
  -- cancelado para que no aparezca como pendiente de cobro.
  UPDATE receipts SET status = 'cancelled' WHERE invoice_id = p_invoice_id;

  UPDATE invoices SET
    voided_at   = now(),
    voided_by   = auth.uid(),
    void_reason = p_reason
  WHERE id = p_invoice_id;
END;
$function$;


CREATE OR REPLACE FUNCTION public.void_credit_debit_note(p_note_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_note                credit_debit_notes%ROWTYPE;
  v_note_item           credit_debit_note_items%ROWTYPE;
  v_stock_before         numeric;
  v_stock_after          numeric;
  v_amount_paid          numeric;
  v_delta                numeric;
  v_invoice_balance      numeric;
  v_invoice_total        numeric;
  v_new_invoice_balance  numeric;
  v_receipt_id           uuid;
  v_receipt_total        numeric;
  v_receipt_paid         numeric;
  v_new_receipt_total    numeric;
  v_new_receipt_balance  numeric;
BEGIN
  SELECT * INTO v_note FROM credit_debit_notes WHERE id = p_note_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Nota no encontrada';
  END IF;

  IF v_note.company_id NOT IN (SELECT user_company_ids()) THEN
    RAISE EXCEPTION 'Acceso denegado';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM company_users
    WHERE user_id = auth.uid()
      AND company_id = v_note.company_id
      AND (role = 'admin' OR can_void_documents = true)
  ) THEN
    RAISE EXCEPTION 'No tiene permiso para anular documentos';
  END IF;

  IF v_note.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'Esta nota ya fue anulada';
  END IF;

  IF v_note.fe_dian_status IS NOT NULL OR v_note.fe_sent_at IS NOT NULL THEN
    RAISE EXCEPTION 'No se puede anular: esta nota ya fue enviada a la DIAN';
  END IF;

  SELECT amount_paid INTO v_amount_paid FROM receipts WHERE invoice_id = v_note.invoice_id FOR UPDATE;
  IF FOUND AND v_amount_paid > 0 THEN
    RAISE EXCEPTION 'No se puede anular: la factura relacionada ya tiene pagos registrados';
  END IF;

  -- ── Revertir la devolución de stock, si esta nota la había hecho ──
  IF v_note.type = 'credit' AND v_note.reason IN ('return', 'cancellation', 'defective') THEN
    FOR v_note_item IN SELECT * FROM credit_debit_note_items WHERE note_id = p_note_id
    LOOP
      IF v_note_item.product_id IS NOT NULL AND v_note_item.quantity <> 0 THEN
        SELECT stock INTO v_stock_before FROM products WHERE id = v_note_item.product_id FOR UPDATE;
        IF FOUND THEN
          v_stock_after := v_stock_before - v_note_item.quantity;

          UPDATE products SET stock = v_stock_after WHERE id = v_note_item.product_id;

          INSERT INTO inventory_movements (
            company_id, product_id, movement_type, quantity,
            stock_before, stock_after,
            reference_type, reference_id, reference_no, created_by
          ) VALUES (
            v_note.company_id, v_note_item.product_id, 'void_reversal', -v_note_item.quantity,
            v_stock_before, v_stock_after,
            'credit_debit_note', p_note_id, v_note.note_number, auth.uid()
          );
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- ── Revertir el ajuste de saldo exacto que esta nota había aplicado
  --    (misma fórmula que create_credit_debit_note, migración 055, pero
  --    restada en vez de sumada) ──
  v_delta := CASE WHEN v_note.type = 'credit' THEN -v_note.total ELSE v_note.total END;

  SELECT balance_due, total INTO v_invoice_balance, v_invoice_total
    FROM invoices WHERE id = v_note.invoice_id FOR UPDATE;

  v_new_invoice_balance := v_invoice_balance - v_delta;

  UPDATE invoices SET
    balance_due = v_new_invoice_balance,
    payment_status = CASE
      WHEN v_new_invoice_balance <= 0 THEN 'paid'
      WHEN v_new_invoice_balance < v_invoice_total THEN 'partial'
      ELSE 'unpaid'
    END
  WHERE id = v_note.invoice_id;

  SELECT id, total_amount, amount_paid INTO v_receipt_id, v_receipt_total, v_receipt_paid
    FROM receipts WHERE invoice_id = v_note.invoice_id FOR UPDATE;

  IF FOUND THEN
    v_new_receipt_total   := GREATEST(v_receipt_total - v_delta, 0);
    v_new_receipt_balance := v_new_receipt_total - v_receipt_paid;

    UPDATE receipts SET
      total_amount = v_new_receipt_total,
      balance      = v_new_receipt_balance,
      status       = CASE
        WHEN v_new_receipt_balance <= 0 THEN 'paid'
        WHEN v_receipt_paid > 0          THEN 'partial'
        ELSE 'pending'
      END
    WHERE id = v_receipt_id;
  END IF;

  UPDATE credit_debit_notes SET
    voided_at   = now(),
    voided_by   = auth.uid(),
    void_reason = p_reason
  WHERE id = p_note_id;
END;
$function$;
