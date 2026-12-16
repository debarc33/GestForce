/**
 * Nombres de archivo que exige el Anexo Técnico de Facturación Electrónica
 * (Resolución 000165, numerales 6.5.7 "Estándar del nombre de los
 * documentos electrónicos XML" y 6.5.8 "Guía del nombre del archivo ZIP",
 * páginas 302-304) para el XML dentro del zip y para el .zip que se sube
 * en el campo `fileName` del contrato SOAP (SendTestSetAsync/SendBillSync).
 *
 * Ver el comentario en dian-client.ts para el hallazgo completo: antes de
 * este archivo, GestForce mandaba el NIT/cédula seguido directo del
 * número de factura visible para el cliente (p. ej.
 * "40362094SETP990000001.xml"), que no respeta el patrón del Anexo en
 * nada -- candidato fuerte para el código 66 persistente ("TrackId no
 * existe en los registros de la DIAN").
 *
 * Patrón exacto (ejemplo del propio Anexo para la 11a factura del
 * facturador con NIT 800197268, Software Propio, año 2019):
 *   "Fv08001972680001900000011.xml"
 *    fv 0800197268  000  19  00000011
 *    │  │           │    │   └ consecutivo del TIPO de doc. en el año (8 díg. HEX)
 *    │  │           │    └ año calendario (2 díg.)
 *    │  │           └ código PT (3 díg. -- "000" Software Propio, "001" facturación gratuita DIAN)
 *    │  └ NIT/cédula del facturador SIN DV (10 díg., ceros a la izquierda)
 *    └ tipo: fv factura, nc nota crédito, nd nota débito, ar ApplicationResponse, ad Attached Document
 *
 * El .zip usa el mismo NIT+PT+año pero con el prefijo "z" y su PROPIO
 * consecutivo, independiente del consecutivo del xml (6.5.8): el Anexo
 * llama a estos dos consecutivos cosas distintas -- "consecutivo de
 * archivos enviados" (xml, por tipo) vs. "consecutivo del paquete de
 * archivos comprimidos enviados" (zip) -- por eso NO se puede derivar uno
 * del otro cambiando la extensión, como hacía el código anterior.
 */

export type DianDocKind = 'invoice' | 'credit' | 'debit'

const DOC_TYPE_PREFIX: Record<DianDocKind, 'fv' | 'nc' | 'nd'> = {
  invoice: 'fv',
  credit:  'nc',
  debit:   'nd',
}

/** El tipo de contador que se guarda en dian_file_sequences.doc_type para cada tipo de documento. */
export const DIAN_SEQ_TYPE: Record<DianDocKind, 'fv' | 'nc' | 'nd'> = DOC_TYPE_PREFIX

/** Código PT (Proveedor Tecnológico) para Software Propio -- GestForce siempre opera así (no es facturación gratuita de la DIAN, código "001"). */
export const PT_CODE_SOFTWARE_PROPIO = '000'

function hex8(n: number): string {
  if (!Number.isFinite(n) || n < 1) throw new Error(`Consecutivo DIAN inválido: ${n}`)
  const h = Math.trunc(n).toString(16).toUpperCase()
  if (h.length > 8) throw new Error(`Consecutivo DIAN se desbordó de 8 dígitos hex (año terminó, debía reiniciar en 1): ${h}`)
  return h.padStart(8, '0')
}

export function buildDianFileNames(params: {
  docKind: DianDocKind
  /** NIT o cédula del facturador -- puede venir con guion/DV, acá se limpia. */
  idNumber: string
  /** Año calendario de 4 dígitos (p. ej. 2026) con el que se está enviando. */
  year: number
  /** Consecutivo (decimal, ya tomado de dian_next_file_sequence) para el tipo de documento (fv/nc/nd) en ese año. */
  xmlSeq: number
  /** Consecutivo (decimal, ya tomado de dian_next_file_sequence con doc_type='z') del paquete .zip en ese año. */
  zipSeq: number
}): { xmlFileName: string; zipFileName: string } {
  const idPadded = params.idNumber.replace(/[^0-9]/g, '').padStart(10, '0').slice(-10)
  const yy = String(((params.year % 100) + 100) % 100).padStart(2, '0')
  const prefix = DOC_TYPE_PREFIX[params.docKind]
  const xmlFileName = `${prefix}${idPadded}${PT_CODE_SOFTWARE_PROPIO}${yy}${hex8(params.xmlSeq)}.xml`
  const zipFileName = `z${idPadded}${PT_CODE_SOFTWARE_PROPIO}${yy}${hex8(params.zipSeq)}.zip`
  return { xmlFileName, zipFileName }
}
