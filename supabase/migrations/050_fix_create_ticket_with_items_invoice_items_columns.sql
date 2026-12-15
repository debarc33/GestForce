-- 050_fix_create_ticket_with_items_invoice_items_columns.sql
--
-- Hallazgo de Deisy (15 dic 2026): al "Emitir Ticket" desde Ventas -> Nuevo
-- ticket, fallaba con el error de Postgres:
--   column "product_name" of relation "invoice_items" does not exist
--
-- La tabla invoice_items real (creada originalmente fuera de las migraciones
-- rastreadas) nunca tuvo columnas product_name/sku -- lo confirman
-- approve_quote e issue_invoice (migracion 048), que consultan el nombre y
-- SKU del producto desde la tabla products por product_id en vez de leerlos
-- de invoice_items. Pero create_ticket_with_items (migraciones 024/025)
-- siempre intento insertar product_name y sku directamente en
-- invoice_items -- un error de fabrica en esa función, nunca antes
-- detectado porque nadie habia probado el flujo de "Nuevo ticket".
--
-- Se corrige quitando esas dos columnas del INSERT (igual que el resto del
-- sistema), y se cambia el JOIN a LEFT JOIN para que un item sin
-- product_id (si alguna vez se permite un item libre sin producto
-- asociado) no desaparezca silenciosamente del ticket.

CREATE OR REPLACE FUNCTION public.create_ticket_with_items(p_company_id uuid, p_customer_id uuid, p_issue_date date, p_notes text, p_subtotal numeric, p_tax numeric, p_total numeric, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_invoice_id   uuid;
  v_number       text;
  v_count        int;
  v_item_json    jsonb;
  v_product_id   uuid;
  v_quantity     numeric;
  v_stock_before numeric;
  v_stock_after  numeric;
BEGIN
  SELECT COUNT(*) INTO v_count
    FROM invoices
   WHERE company_id = p_company_id
     AND document_type = 'ticket';
  v_number := 'TKT-' || LPAD((v_count + 1)::text, 6, '0');

  INSERT INTO invoices (
    company_id, customer_id, document_type, invoice_number,
    issue_date, status, subtotal, tax, total, notes
  ) VALUES (
    p_company_id, p_customer_id, 'ticket', v_number,
    p_issue_date, 'issued', p_subtotal, p_tax, p_total, p_notes
  ) RETURNING id INTO v_invoice_id;

  INSERT INTO invoice_items (
    invoice_id, product_id,
    quantity, unit_price, discount, tax_rate, subtotal, tax, total
  )
  SELECT
    v_invoice_id,
    (item->>'product_id')::uuid,
    (item->>'quantity')::numeric,
    (item->>'unit_price')::numeric,
    (item->>'discount')::numeric,
    (item->>'tax_rate')::numeric,
    (item->>'subtotal')::numeric,
    (item->>'tax')::numeric,
    (item->>'total')::numeric
  FROM jsonb_array_elements(p_items) AS item
  LEFT JOIN products p ON p.id = (item->>'product_id')::uuid;

  -- Descontar stock y registrar movimiento de inventario (antes no se hacía
  -- en absoluto para un tiquet creado por este camino directo).
  FOR v_item_json IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_product_id := (v_item_json->>'product_id')::uuid;
    IF v_product_id IS NOT NULL THEN
      v_quantity := (v_item_json->>'quantity')::numeric;
      SELECT stock INTO v_stock_before FROM products WHERE id = v_product_id;
      v_stock_after := v_stock_before - v_quantity;

      UPDATE products SET stock = v_stock_after WHERE id = v_product_id;

      INSERT INTO inventory_movements (
        company_id, product_id, movement_type,
        quantity, stock_before, stock_after,
        reference_type, reference_id, reference_no, created_by
      ) VALUES (
        p_company_id, v_product_id, 'sale',
        -v_quantity, v_stock_before, v_stock_after,
        'invoice', v_invoice_id, v_number, auth.uid()
      );
    END IF;
  END LOOP;

  -- Comprobante contable automático (función compartida)
  PERFORM public._post_sale_journal_entry(v_invoice_id);

  RETURN v_invoice_id;
END;
$function$;
