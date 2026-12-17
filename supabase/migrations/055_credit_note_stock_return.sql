-- 055_credit_note_stock_return.sql
--
-- A pedido explícito de Deisy (17 dic 2026): "Para garantizar que el
-- inventario esté actualizado cualquier producto que ingrese debe
-- registrarse según su documento incluyendo las notas crédito." Hasta
-- ahora create_credit_debit_note (migración 047) nunca tocaba
-- products.stock ni inventory_movements, sin importar la razón.
--
-- Esta migración agrega la devolución de stock, pero SOLO para las 3
-- razones de Nota Crédito que implican mercancía física de vuelta:
--   - 'return'        (Devolución parcial de bienes)
--   - 'cancellation'  (Anulación total de la factura)
--   - 'defective'     (Producto defectuoso -- razón nueva, agregada de
--                      paso en credit-debit-note-form.tsx)
-- Las demás razones de NC ('discount', 'price_adjustment', 'other') y
-- CUALQUIER razón de Nota Débito siguen sin tocar inventario, porque son
-- ajustes puramente monetarios (confirmado explícitamente con Deisy).
--
-- Solo se devuelve stock de los ítems que sí están ligados a un producto
-- real (product_id no nulo) -- un ítem libre/sin producto asociado no
-- tiene nada que devolver.
--
-- El resto de la función es idéntico a la versión de la migración 047.

CREATE OR REPLACE FUNCTION public.create_credit_debit_note(p_company_id uuid, p_invoice_id uuid, p_type text, p_reason text, p_issue_date date, p_subtotal numeric, p_tax numeric, p_total numeric, p_notes text, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_note_id UUID;
  v_prefix  TEXT;
  v_doc_seq TEXT;
  v_note_number TEXT;
  v_document_type TEXT;
  v_dian_environment TEXT;
  v_dian_active boolean;
  v_dian_result record;
  v_delta             numeric;
  v_invoice_balance    numeric;
  v_invoice_total      numeric;
  v_new_invoice_balance numeric;
  v_receipt_id          uuid;
  v_receipt_total       numeric;
  v_receipt_paid        numeric;
  v_new_receipt_total   numeric;
  v_new_receipt_balance numeric;
  v_item               jsonb;
  v_item_product_id    uuid;
  v_item_quantity      numeric;
  v_stock_before        numeric;
  v_stock_after         numeric;
BEGIN
  IF p_company_id NOT IN (SELECT user_company_ids()) THEN
    RAISE EXCEPTION 'Acceso denegado';
  END IF;

  v_prefix       := CASE p_type WHEN 'credit' THEN 'NC-' ELSE 'ND-' END;
  v_doc_seq      := CASE p_type WHEN 'credit' THEN 'credit_note' ELSE 'debit_note' END;
  v_document_type := v_doc_seq;

  v_dian_environment := CASE
    WHEN (SELECT fe_test_mode FROM companies WHERE id = p_company_id) THEN 'test'
    ELSE 'production'
  END;

  SELECT EXISTS (
    SELECT 1 FROM dian_numbering
    WHERE company_id = p_company_id
      AND document_type = v_document_type
      AND environment = v_dian_environment
      AND status = 'active'
  ) INTO v_dian_active;

  IF v_dian_active THEN
    SELECT * INTO v_dian_result
      FROM next_dian_number(p_company_id, v_document_type, v_dian_environment);
    v_note_number := v_dian_result.full_number;
  ELSE
    v_note_number := next_doc_number(p_company_id, v_doc_seq, v_prefix);
  END IF;

  INSERT INTO credit_debit_notes
    (company_id, invoice_id, note_number, type, reason, issue_date, subtotal, tax, total, notes, created_by)
  VALUES
    (p_company_id, p_invoice_id, v_note_number,
     p_type, p_reason, p_issue_date, p_subtotal, p_tax, p_total, p_notes, auth.uid())
  RETURNING id INTO v_note_id;

  INSERT INTO credit_debit_note_items
    (note_id, product_id, product_name, sku, quantity, unit_price, discount, tax_rate, subtotal, tax, total)
  SELECT
    v_note_id,
    NULLIF(item->>'product_id','')::UUID,
    item->>'product_name',
    NULLIF(item->>'sku',''),
    (item->>'quantity')::NUMERIC,
    (item->>'unit_price')::NUMERIC,
    (item->>'discount')::NUMERIC,
    (item->>'tax_rate')::NUMERIC,
    (item->>'subtotal')::NUMERIC,
    (item->>'tax')::NUMERIC,
    (item->>'total')::NUMERIC
  FROM jsonb_array_elements(p_items) AS item;

  -- ── Devolución de stock (solo NC, solo razones que implican mercancía) ──
  IF p_type = 'credit' AND p_reason IN ('return', 'cancellation', 'defective') THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
      v_item_product_id := NULLIF(v_item->>'product_id', '')::uuid;
      CONTINUE WHEN v_item_product_id IS NULL;

      v_item_quantity := (v_item->>'quantity')::numeric;
      CONTINUE WHEN v_item_quantity IS NULL OR v_item_quantity = 0;

      SELECT stock INTO v_stock_before FROM products
        WHERE id = v_item_product_id FOR UPDATE;
      CONTINUE WHEN NOT FOUND;

      v_stock_after := v_stock_before + v_item_quantity;

      UPDATE products SET stock = v_stock_after WHERE id = v_item_product_id;

      INSERT INTO inventory_movements
        (company_id, product_id, movement_type, quantity,
         stock_before, stock_after,
         reference_type, reference_id, reference_no, created_by)
      VALUES
        (p_company_id, v_item_product_id, 'credit_note_return', v_item_quantity,
         v_stock_before, v_stock_after,
         'credit_debit_note', v_note_id, v_note_number, auth.uid());
    END LOOP;
  END IF;

  -- Ajustar el saldo real de la factura (igual que la migración 047).
  v_delta := CASE WHEN p_type = 'credit' THEN -p_total ELSE p_total END;

  SELECT balance_due, total INTO v_invoice_balance, v_invoice_total
    FROM invoices WHERE id = p_invoice_id FOR UPDATE;

  v_new_invoice_balance := v_invoice_balance + v_delta;

  UPDATE invoices SET
    balance_due = v_new_invoice_balance,
    payment_status = CASE
      WHEN v_new_invoice_balance <= 0 THEN 'paid'
      WHEN v_new_invoice_balance < v_invoice_total THEN 'partial'
      ELSE 'unpaid'
    END
  WHERE id = p_invoice_id;

  SELECT id, total_amount, amount_paid INTO v_receipt_id, v_receipt_total, v_receipt_paid
    FROM receipts WHERE invoice_id = p_invoice_id FOR UPDATE;

  IF FOUND THEN
    v_new_receipt_total   := GREATEST(v_receipt_total + v_delta, 0);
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

  RETURN v_note_id;
END;
$function$;
