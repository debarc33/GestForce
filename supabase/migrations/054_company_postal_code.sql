-- 054_company_postal_code.sql
--
-- Hallazgo 16 dic 2026 (rechazo real de la DIAN, regla FAJ08/FAJ28): el
-- Emisor de cada documento le faltaba el campo PostalZone (código
-- postal) en AMBOS grupos de dirección (cac:PhysicalLocation/cac:Address
-- y cac:PartyTaxScheme/cac:RegistrationAddress) -- el Anexo exige el
-- conjunto completo "ID, CityName, CountrySubentity, CountrySubentityCode,
-- PostalZone, AddressLine, Line, Country, IdentificationCode" y rechaza
-- si falta cualquiera de ellos. GestForce nunca tenia un campo para el
-- codigo postal de la empresa.

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS postal_code TEXT;

COMMENT ON COLUMN companies.postal_code IS
  'Codigo postal (6 digitos DANE) de la direccion del Emisor -- se usa en cbc:PostalZone de ambos grupos de direccion del XML UBL (PhysicalLocation/Address y PartyTaxScheme/RegistrationAddress). Sin este dato la DIAN rechaza el documento (regla FAJ08/FAJ28).';
