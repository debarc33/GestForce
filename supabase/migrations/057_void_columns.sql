-- ============================================================================
-- MIGRACIÓN 057: columnas de anulación en invoices y credit_debit_notes
-- ============================================================================
-- 17 dic 2026 -- Soporte para "Anular documento". La anulación NO borra el
-- registro (eso rompería la numeración consecutiva y el rastro de
-- auditoría): lo marca como anulado con estas 3 columnas nuevas, y las
-- funciones de la migración 058 se encargan de revertir inventario y
-- contabilidad.
--
-- Todas las columnas son nullable y aditivas: no afectan ninguna fila
-- existente ni ningún código que no las use todavía. Seguro de correr
-- varias veces (ADD COLUMN IF NOT EXISTS).
-- ============================================================================

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS voided_at   timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by   uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS void_reason text;

ALTER TABLE public.credit_debit_notes
  ADD COLUMN IF NOT EXISTS voided_at   timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by   uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS void_reason text;

COMMENT ON COLUMN public.invoices.voided_at IS
  'Momento en que se anuló esta factura/ticket. NULL = nunca se ha anulado. Una vez anulada, se excluye de saldos y reportes pero el registro se conserva para auditoría.';
COMMENT ON COLUMN public.credit_debit_notes.voided_at IS
  'Momento en que se anuló esta nota crédito/débito. NULL = nunca se ha anulado. Al anular se revierte el efecto que la nota había aplicado sobre el saldo de la factura (y sobre el inventario, si la razón había devuelto stock).';
