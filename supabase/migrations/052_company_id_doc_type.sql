-- Hallazgo 16 dic 2026: GestForce siempre armaba la identificacion del
-- EMISOR en el XML asumiendo NIT (codigo 31, con digito de verificacion).
-- Pero no todas las empresas estan registradas asi ante la DIAN: Montoya
-- Taller de Mecanica (Sandra), por ejemplo, esta identificada en la DIAN
-- directamente por su CEDULA de ciudadania -- su certificado digital
-- tambien quedo emitido solo con la cedula, sin NIT. En ese caso el
-- Anexo Tecnico exige @schemeName="13" (Cedula de ciudadania) en vez de
-- "31" (NIT), y NO debe informarse ningun digito de verificacion (el DV
-- solo existe para NIT).
--
-- Se agrega esta columna para que cada empresa declare el tipo de
-- documento con el que REALMENTE esta identificada ante la DIAN (mismo
-- catalogo que ya se usa para clientes/proveedores: CC/NIT/CE/PA/TI/RC/
-- TE/PEP -- ver src/modules/customers/schemas.ts DOC_TYPES). Default
-- 'NIT' para no cambiar el comportamiento de ninguna empresa existente.

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS id_doc_type TEXT NOT NULL DEFAULT 'NIT'
    CHECK (id_doc_type IN ('CC','NIT','CE','PA','TI','RC','TE','PEP'));

COMMENT ON COLUMN companies.id_doc_type IS
  'Tipo de documento con el que el EMISOR esta identificado ante la DIAN (cbc:PartyIdentification/cbc:ID/@schemeName y PartyTaxScheme|PartyLegalEntity/cbc:CompanyID/@schemeName). "NIT" exige digito de verificacion en @schemeID; cualquier otro tipo (CC, CE, etc.) no lo usa.';

-- Caso puntual de Montoya Taller de Mecanica (Sandra): esta identificada
-- en la DIAN por cedula, no por NIT -- se corrige su registro.
UPDATE companies
SET id_doc_type = 'CC'
WHERE nit = '40362094';

-- Verificacion
SELECT id, name, nit, id_doc_type FROM companies WHERE nit = '40362094';
