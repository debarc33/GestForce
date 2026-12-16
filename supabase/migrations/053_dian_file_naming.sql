-- 053_dian_file_naming.sql
--
-- Hallazgo 16 dic 2026: el nombre de archivo que GestForce le manda a la
-- DIAN en SendTestSetAsync/SendBillSync (campo `fileName`, el nombre del
-- .zip, y el nombre del .xml adentro de ese zip) NO seguia el formato que
-- exige el Anexo Tecnico (numerales 6.5.7 y 6.5.8, paginas 302-304):
--
--   XML:  fv|nc|nd|ar|ad + nnnnnnnnnn (NIT/cedula sin DV, 10 digitos, cero
--         a la izquierda) + ppp (codigo PT, 3 digitos -- "000" para
--         Software Propio) + aa (2 digitos del año) + dddddddd (8 digitos
--         HEXADECIMALES del consecutivo de archivos de ESE tipo enviados
--         en el año, reiniciado en 1 cada 1 de enero)
--   ZIP:  z + los mismos 10+3+2 dígitos + dddddddd (8 hex, consecutivo
--         PROPIO del paquete .zip, independiente del consecutivo del XML)
--
-- Ejemplo del Anexo: "Fv08001972680001900000011.xml" (NIT 800197268,
-- Software Propio "000", año "19", consecutivo undecimo).
--
-- GestForce en cambio mandaba algo como "40362094SETP990000001.xml" --
-- el NIT/cedula seguido directo del numero de factura visible para el
-- cliente (SETP990000001). Esto no cumple el patron exigido en NADA:
-- longitud distinta, sin el prefijo fv/nc/nd, sin el codigo PT, sin año,
-- consecutivo no numerico. Es un candidato muy fuerte para explicar el
-- codigo 66 persistente ("TrackId no existe"): si la DIAN valida/indexa
-- el envio en parte a partir de este nombre, un nombre que no calza con
-- el patron podria explicar que el sobre SOAP "se reciba" (ZipKey +
-- errorMessageList vacio) pero nunca quede indexado para GetStatus.
--
-- Esta tabla guarda, por empresa + tipo de documento + año, el ultimo
-- consecutivo usado -- 4 contadores independientes por empresa:
-- fv (facturas), nc (notas credito), nd (notas debito) y z (paquetes
-- .zip enviados, que es UN CONSECUTIVO DISTINTO al de cada xml segun el
-- propio Anexo). Se reinician solos cada año porque la clave incluye el
-- año (no hace falta un job de fin de año).

CREATE TABLE IF NOT EXISTS dian_file_sequences (
  company_id  UUID    NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  doc_type    TEXT    NOT NULL CHECK (doc_type IN ('fv','nc','nd','ar','ad','z')),
  year        SMALLINT NOT NULL,
  last_number INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, doc_type, year)
);

COMMENT ON TABLE dian_file_sequences IS
  'Consecutivo (por empresa, tipo de documento DIAN y año) usado para armar el nombre de archivo que exige el Anexo Tecnico 6.5.7/6.5.8 -- NO tiene relacion con el numero de factura/NC/ND visible para el cliente (ese vive en dian_numbering).';

-- Incrementa y devuelve el siguiente consecutivo de forma atomica (evita
-- que dos envios simultaneos de la misma empresa/tipo/año se pisen).
CREATE OR REPLACE FUNCTION dian_next_file_sequence(p_company_id UUID, p_doc_type TEXT, p_year SMALLINT)
RETURNS INTEGER
LANGUAGE sql
AS $$
  INSERT INTO dian_file_sequences (company_id, doc_type, year, last_number)
  VALUES (p_company_id, p_doc_type, p_year, 1)
  ON CONFLICT (company_id, doc_type, year)
  DO UPDATE SET last_number = dian_file_sequences.last_number + 1
  RETURNING last_number;
$$;

-- Verificación (no hace nada, solo confirma que la función quedó creada):
SELECT proname FROM pg_proc WHERE proname = 'dian_next_file_sequence';
