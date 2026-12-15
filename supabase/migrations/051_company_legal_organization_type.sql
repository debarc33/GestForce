-- Hallazgo 15 dic 2026 (revision completa del Anexo Tecnico v1.9, tabla
-- "13.2.3. Tipo de organizacion juridica (Personas Natural y Juridica)
-- cbc AdditionalAccountID" -- codigo 1=Persona Juridica, 2=Persona Natural):
--
-- cac:AccountingSupplierParty/cbc:AdditionalAccountID (el tipo de
-- organizacion juridica del EMISOR, es decir de la propia empresa) es un
-- campo obligatorio (1..1) que la DIAN rechaza si no es "1" o "2"
-- (numerales CAJ02/FAJ-equivalente/DAJ-equivalente). GestForce nunca tuvo
-- una columna para este dato -- xml-ubl21.ts reusaba por error la misma
-- variable `isFinal` que describe al CLIENTE de esa factura (si tiene o no
-- doc_number), asi que el tipo de organizacion del EMISOR cambiaba de
-- factura en factura segun el cliente, en vez de ser un dato fijo de la
-- empresa. Se agrega esta columna para que la empresa declare su propio
-- tipo una sola vez en Configuracion.
--
-- Default 'natural': la mayoria de las empresas que usan GestForce son
-- negocios/talleres de una sola persona (ej. Montoya Taller de Mecanica,
-- NIT 40362094 sin digito de verificacion -- formato tipico de un NIT que
-- es la cedula de una persona natural). Cada empresa debe confirmar/
-- corregir este valor en Configuracion -> Fiscal.

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS legal_organization_type TEXT NOT NULL DEFAULT 'natural'
    CHECK (legal_organization_type IN ('juridica', 'natural'));

COMMENT ON COLUMN companies.legal_organization_type IS
  'Tipo de organizacion juridica del EMISOR para cbc:AdditionalAccountID (DIAN Anexo Tecnico 13.2.3): ''juridica'' -> codigo 1, ''natural'' -> codigo 2. Dato fijo de la empresa, no debe confundirse con el tipo del cliente/adquiriente en cada factura.';
