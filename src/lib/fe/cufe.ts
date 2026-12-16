/**
 * Cálculo del CUFE (Código Único de Factura Electrónica)
 * Según Anexo Técnico DIAN versión 1.9 — SHA-384
 *
 * Fórmula: SHA384(NumFac + FecFac + HorFac + ValFac + CodImp1 + ValImp1 +
 *          CodImp2 + ValImp2 + CodImp3 + ValImp3 + ValTot + NitOFE + NumAdq + ClTec + tipAmb)
 */

export interface CUFEParams {
  /** Número de la factura, ej. "FV-0001" */
  numFac:   string
  /** Fecha de emisión YYYY-MM-DD */
  fecFac:   string
  /** Hora de emisión HH:mm:ss-05:00 */
  horFac:   string
  /** Valor base (subtotal sin IVA) */
  valFac:   number
  /** Valor total IVA */
  valImp1:  number
  /** Valor total (con IVA) */
  valTot:   number
  /** NIT del emisor sin guión ni puntos, ej. "900123456" */
  nitOFE:   string
  /** NIT / cédula del adquiriente, o "222222222222" si es consumidor final */
  numAdq:   string
  /** Llave técnica del Proveedor Tecnológico */
  clTec:    string
  /** "1" = Producción, "2" = Habilitación/Pruebas */
  tipAmb:   '1' | '2'
  /** Valor total de ICA (impuesto de industria y comercio), si la empresa
   *  lo cobra en este documento. Antes siempre se enviaba en 0 -- ver Fase C
   *  de claude/plan-accion-facturacion-dian.md. Opcional: por defecto 0,
   *  igual que el comportamiento anterior. */
  valImp3?: number
}

/**
 * Calcula el CUFE usando la Web Crypto API (compatible con browsers y Node 18+).
 * Retorna el hash SHA-384 en hexadecimal.
 */
export async function calculateCUFE(params: CUFEParams): Promise<string> {
  const fmt = (n: number) => n.toFixed(2)

  // Cadena de concatenación según spec DIAN
  const raw = [
    params.numFac,
    params.fecFac,
    params.horFac,
    fmt(params.valFac),
    '01',             // CodImp1 = IVA
    fmt(params.valImp1),
    '04',             // CodImp2 = INC (siempre 0 para bienes/servicios generales)
    '0.00',
    '03',             // CodImp3 = ICA
    fmt(params.valImp3 ?? 0),
    fmt(params.valTot),
    params.nitOFE,
    params.numAdq,
    params.clTec,
    params.tipAmb,
  ].join('')

  const encoder  = new TextEncoder()
  const data     = encoder.encode(raw)
  const hashBuf  = await crypto.subtle.digest('SHA-384', data)
  const hashArr  = Array.from(new Uint8Array(hashBuf))
  return hashArr.map(b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Código de Seguridad del Software (SoftwareSecurityCode).
 *
 * Corrección 16 dic 2026 (FAB27b "Huella no corresponde a un software
 * autorizado para este OFE", persistente en TODOS los envios de prueba sin
 * importar que tan correctos estuvieran el ID de Software/PIN): el
 * hallazgo del 26 nov 2026 que dejó esta función solo como
 * SHA384(IdSoftware+PIN) leyó mal el Anexo -- el numeral 11.8 ("Especi-
 * ficación Técnica Del Código De Seguridad Del Software", pag. 677) es
 * explícito: la cadena lleva TRES valores, no dos:
 *
 *   SoftwareSecurityCode := SHA-384(IdSoftware + Pin + NroDocumentos)
 *
 * donde NroDocumentos es el número (cbc:ID) del documento que se está
 * firmando -- la factura, nota débito, nota crédito o ApplicationResponse
 * -- el mismo valor que numFac/num en CUFE/CUDE. Al faltar ese tercer
 * componente, GestForce calculaba SIEMPRE la misma huella para cualquier
 * factura de una empresa (de ahí el comentario "se calcula una sola vez
 * por petición", que ahora ya no aplica: cambia con cada documento).
 */
export async function calculateSoftwareSecurityCode(
  softwareId: string, softwarePin: string, nroDocumento: string,
): Promise<string> {
  const encoder = new TextEncoder()
  const data    = encoder.encode(softwareId + softwarePin + nroDocumento)
  const hashBuf = await crypto.subtle.digest('SHA-384', data)
  const hashArr = Array.from(new Uint8Array(hashBuf))
  return hashArr.map(b => b.toString(16).padStart(2, '0')).join('')
}

/** Hora actual formateada para Colombia (UTC-5) */
export function getColombiaTime(): string {
  const now = new Date()
  // Colombia no cambia de horario, siempre UTC-5
  const col = new Date(now.getTime() - 5 * 60 * 60 * 1000)
  const hh  = String(col.getUTCHours()).padStart(2, '0')
  const mm  = String(col.getUTCMinutes()).padStart(2, '0')
  const ss  = String(col.getUTCSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}-05:00`
}
