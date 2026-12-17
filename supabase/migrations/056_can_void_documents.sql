-- ============================================================================
-- MIGRACIÓN 056: permiso "Puede anular documentos"
-- ============================================================================
-- 17 dic 2026 -- Deisy pidió una función de anular factura/ticket/NC/ND
-- restringida: siempre disponible para el Administrador, y opcionalmente
-- para otro usuario puntual que el administrador designe ("o un admin que
-- el designe, puede verla y usarla").
--
-- En vez de usar el sistema de permisos por módulo (company_role_permissions,
-- con niveles 'none'/'view'/'edit'), que es por MÓDULO completo, se agrega
-- una bandera booleana propia en company_users: esto es una acción puntual
-- sobre un documento, no el acceso a todo un módulo.
--
-- Seguro de correr varias veces: ADD COLUMN IF NOT EXISTS no falla si ya
-- existe, y el DEFAULT false no cambia el comportamiento actual de nadie.
-- ============================================================================

ALTER TABLE public.company_users
  ADD COLUMN IF NOT EXISTS can_void_documents boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.company_users.can_void_documents IS
  'Si es true, este usuario puede anular facturas/tickets/NC/ND aunque no sea Administrador. El Administrador siempre puede anular, tenga o no esta bandera en true.';
