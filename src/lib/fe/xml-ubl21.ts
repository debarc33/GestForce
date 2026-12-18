/**
 * Generador de XML UBL 2.1 para Facturación Electrónica DIAN Colombia
 * Según Anexo Técnico DIAN versión 1.9 — Esquema UBL 2.1
 *
 * Genera el XML base SIN firma digital. GestForce opera bajo el modo
 * "Desarrollo propio" (no hay Proveedor Tecnológico intermediario) -- la
 * firma XAdES-EPES se aplica después, del lado del servidor, con
 * src/lib/fe/xades.ts (Fase D.2 del plan de facturación electrónica),
 * usando el certificado .p12 propio de cada empresa.
 *
 * Por eso ext:UBLExtensions siempre trae DOS <ext:UBLExtension>: el
 * segundo es donde xades.ts inserta la firma (buscarlo por posición, no
 * por contenido). El primero, antes vacío, ahora lleva el bloque
 * obligatorio `sts:DianExtensions` (hallazgo 26 nov 2026, comparando
 * contra una factura real aceptada por la DIAN -- ver
 * claude/plan-accion-facturacion-dian.md): sin este bloque la DIAN no
 * tiene forma de validar la resolución de numeración, el origen del
 * documento ni el software que lo generó, aunque el resto del XML esté
 * bien formado.
 *
 * Fuentes usadas para la estructura exacta de sts:DianExtensions (no hay
 * una copia en texto plano fácilmente citable del Anexo Técnico oficial):
 *  - XSD "DIAN_UBL_Structures.xsd" (targetNamespace
 *    "dian:gov:co:facturaelectronica:Structures-2-1"), que define el
 *    orden exacto: InvoiceControl? / InvoiceSource / SoftwareProvider /
 *    SoftwareSecurityCode / AuthorizationProvider / QRCode.
 *  - Dos implementaciones independientes (generador_factura_electronica_2020
 *    y el módulo Odoo l10n_co_e-invoice) que coinciden en esa misma
 *    estructura y en los atributos schemeAgencyID="195"/schemeID/schemeName
 *    de ProviderID y AuthorizationProviderID.
 *  - Anexo Técnico DIAN "Mecanismos del Sistema Técnico de Control
 *    Fiscal... CUFE, UUID, QR y Software Security Code": el
 *    SoftwareSecurityCode es SHA384(IdSoftware + PIN), sin separador --
 *    ver calculateSoftwareSecurityCode() en cufe.ts.
 *
 * InvoiceControl (resolución/prefijo/rango/vigencia) es el único
 * sub-bloque opcional dentro de DianExtensions según ese XSD -- por eso,
 * si a la empresa todavía le falta configurar la Resolución DIAN en
 * Configuración → Fiscal, se omite entero en vez de emitir un XML
 * inválido con campos vacíos (mismo criterio que ya usaba el pie de
 * página del documento impreso).
 */

import type { DocCompany, DocCustomer, DocItem } from '@/modules/sales/components/document-viewer'
import { buildVerificationUrl } from './qr'
import { DEPARTMENT_NAME_TO_DANE_CODE, MUNICIPALITY_NAME_TO_DANE_CODE } from './dane-codes'

/**
 * Normaliza un nombre (departamento o municipio) para buscarlo en las
 * tablas DANE: mayúsculas, sin tildes/diacríticos, espacios colapsados.
 * GestForce guarda `company.city`/`company.department` como texto libre
 * (Configuración → Empresa, sin validar contra la lista oficial), así
 * que la normalización es necesaria para que coincidan con las claves
 * de dane-codes.ts aunque el usuario haya tecleado tildes de forma
 * distinta (ej. "Bogotá" vs "BOGOTA").
 */
function normalizeDaneName(s: string): string {
  return s
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
}

/**
 * Hallazgo 15 dic 2026 (revisión completa del Anexo Técnico v1.9, tablas
 * "13.4.2 Departamentos" y "13.4.3 Municipios-CityName"): el Emisor de
 * TODOS los documentos enviados hasta hoy le faltaban tres campos
 * obligatorios con nivel "Rechazo" explícito -- ver dane-codes.ts para
 * el detalle completo (numerales FAJ09/FAJ12/FAJ32). Esta función
 * resuelve los códigos DANE reales a partir del departamento/ciudad que
 * ya tiene configurados la empresa (texto libre), sin tocar nada de
 * Configuración. Si el nombre no coincide con ningún valor oficial
 * (error de tipeo, abreviatura, etc.), devuelve null para ese código en
 * vez de inventar un valor -- xml-ubl21.ts omite el elemento entero en
 * ese caso (igual de rechazado que hoy, pero sin arriesgar un valor
 * incorrecto que sea más difícil de diagnosticar).
 */
function resolveDaneCodes(department: string | null | undefined, city: string | null | undefined): { departmentCode: string | null; cityCode: string | null } {
  const deptKey = department ? normalizeDaneName(department) : ''
  const departmentCode = DEPARTMENT_NAME_TO_DANE_CODE[deptKey] ?? null
  const cityKey = city ? normalizeDaneName(city) : ''
  const cityCode = (departmentCode && MUNICIPALITY_NAME_TO_DANE_CODE[departmentCode]?.[cityKey]) || null
  return { departmentCode, cityCode }
}

/** NIT de la propia DIAN (800.197.268-4), usado como AuthorizationProviderID
 *  -- la entidad que autoriza la numeración es siempre la DIAN misma, sin
 *  importar la empresa emisora. Dato público, confirmado contra dos
 *  implementaciones independientes (ver comentario de archivo). */
const DIAN_NIT    = '800197268'
const DIAN_NIT_DV = '4'

/**
 * Calcula el Digito de Verificacion (DV) de un NIT colombiano con el
 * algoritmo modulo 11 oficial (pesos 3,7,13,17,19,23,29,37,41,43,47,53,
 * 59,67,71 de derecha a izquierda). Se usa EXCLUSIVAMENTE para
 * sts:SoftwareProvider/sts:ProviderID: el Anexo Tecnico exige ahi, de
 * forma literal (reglas FAB22b/FAB23), @schemeName="31" (NIT) y su DV
 * bien calculado -- sin importar si la empresa esta identificada ante la
 * DIAN por cedula en el resto del XML (company.id_doc_type). Confirmado
 * manualmente por Deisy contra el portal DIAN para la cedula 40362094
 * ("el digito de verificacion de ella es -0"), que coincide exactamente
 * con el resultado de este calculo (DV=0).
 */
function calculateNitDV(nit: string): string {
  const digits  = nit.replace(/[^0-9]/g, '')
  const weights = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71]
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    sum += Number(digits[digits.length - 1 - i]) * (weights[i] ?? 0)
  }
  const mod = sum % 11
  return String(mod > 1 ? 11 - mod : mod)
}

export interface XMLInvoiceParams {
  invoiceNumber: string
  /** CUFE (facturas) o CUDE (notas crédito/débito) ya calculado. El nombre
   *  del campo se conserva por compatibilidad; el esquema del UUID (abajo)
   *  sí distingue cuál es según invoiceTypeCode. */
  cufe:          string
  issueDate:     string   // YYYY-MM-DD
  issueTime:     string   // HH:mm:ss-05:00
  dueDate?:      string | null
  /** 'contado' | 'credito' -- forma de pago (hallazgo 20 nov 2026: antes no
   *  existia este campo en absoluto, el XML nunca declaraba forma de pago). */
  paymentForm?:  'contado' | 'credito' | null
  tipAmb:        '1' | '2'   // 1=producción, 2=habilitación
  softwareId:    string
  /** Código de Seguridad del Software ya calculado (SHA384 de ID+PIN) --
   *  se recibe ya calculado porque el hash se hace con Web Crypto (async)
   *  y esta función es síncrona; ver calculateSoftwareSecurityCode() en
   *  cufe.ts y su uso en route.ts. */
  softwareSecurityCode: string
  /** 01=Factura Venta, 91=Nota Crédito, 92=Nota Débito */
  invoiceTypeCode: '01' | '91' | '92'
  /** Número de factura referenciada (para NC/ND) */
  referencedInvoice?: string | null
  /** CUFE de la factura referenciada */
  referencedCUFE?:    string | null
  /** Codigo interno de razon de la nota (reason en credit_debit_notes,
   *  p.ej. 'return', 'discount', 'interest') -- hallazgo 16 dic 2026: se
   *  traduce a cac:DiscrepancyResponse/cbc:ResponseCode + cbc:Description
   *  usando CREDIT_REASON_TO_DISCREPANCY / DEBIT_REASON_TO_DISCREPANCY. */
  reason?: string | null
  company:   DocCompany & {
    nit: string; ciiu_code?: string | null; dian_prefix?: string | null
    legal_organization_type?: string | null  // 'juridica' | 'natural' -- cbc:AdditionalAccountID del Emisor (ver migracion 051)
    id_doc_type?: string | null  // 'NIT' | 'CC' | 'CE' | 'PA' | 'TI' | ... -- tipo de documento del Emisor ante la DIAN (ver migracion 052)
    /** Campos de la Resolución de Facturación DIAN (Configuración → Fiscal).
     *  Si falta alguno, se omite sts:InvoiceControl entero (ver comentario
     *  de archivo) -- no se envía un bloque a medias. */
    dian_resolution?:      string | null
    dian_from_number?:     number | null
    dian_to_number?:       number | null
    dian_validity_from?:   string | null
    dian_validity_to?:     string | null
  }
  customer:  DocCustomer & { doc_number?: string | null; doc_type?: string | null }
  items:     DocItem[]
  subtotal:  number
  taxTotal:  number
  total:     number
  notes?:    string | null
}

const esc = (s: string | null | undefined) =>
  (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const fmt2 = (n: number) => n.toFixed(2)
const fmt6 = (n: number) => n.toFixed(6)

/**
 * Hallazgo 18 dic 2026 (aviso no bloqueante FAZ09, visto en la aceptacion de
 * SETP990000005 el 16 dic): cac:Item/cac:StandardItemIdentification nunca se
 * generaba. El Anexo Tecnico (numerales FAZ09-FAZ15, tabla 13.3.5 'Productos
 * @schemeID, @schemeName, @schemeAgencyID') exige el grupo, pero no exige que
 * el contribuyente use UNSPSC/GTIN/partida arancelaria -- existe justamente un
 * codigo @schemeID='999' ('Estandar de adopcion del contribuyente') para
 * cuando se usa un codigo propio: la tabla dice explicitamente que con
 * schemeID=999 el valor de @schemeName NO se valida y @schemeAgencyID NO debe
 * usarse. No hace falta entonces clasificar cada producto contra el catalogo
 * UNSPSC (miles de codigos) -- basta con declarar el propio SKU de GestForce
 * como 'estandar propio'. Si el producto no tiene SKU cargado, se usa su
 * nombre (truncado a 50 caracteres, mismo limite visto en
 * SellersItemIdentification/cbc:ID) para que el grupo nunca quede vacio.
 */
function standardItemCode(sku: string | null | undefined, productName: string): string {
  const raw = (sku && sku.trim()) || productName
  return raw.trim().slice(0, 50)
}

/** Mapa tipo documento DIAN */
const DOC_TYPE_MAP: Record<string, { code: string; name: string }> = {
  CC:  { code: '13', name: 'Cédula de ciudadanía' },
  NIT: { code: '31', name: 'NIT' },
  CE:  { code: '22', name: 'Cédula de extranjería' },
  PA:  { code: '41', name: 'Pasaporte' },
  TI:  { code: '12', name: 'Tarjeta de identidad' },
}

/**
 * Hallazgo 15 dic 2026 (revisión completa del Anexo Técnico v1.9,
 * Resolución 000165, tabla "13.2.6.1 Responsabilidades fiscales.xlsx"):
 * cac:PartyTaxScheme/cbc:TaxLevelCode del Emisor es un campo OBLIGATORIO
 * (cardinalidad 1..1, reglas CAJ26/CAK26/DAJ26/DAK26 según tipo de
 * documento) que la DIAN valida contra esta lista exacta y RECHAZA si el
 * valor no está en ella ("Responsabilidad informada por emisor no válido
 * según lista"). Antes de este fix, xml-ubl21.ts no leía `fiscal_regime`
 * en absoluto para este campo -- en su lugar, reusaba por error la misma
 * etiqueta TaxLevelCode para el código CIIU (ver más abajo, ahora corregido
 * a su propio elemento cbc:IndustryClassificationCode), así que el
 * elemento obligatorio de responsabilidad tributaria del emisor o faltaba
 * del todo, o traía un valor con formato de CIIU (ej. "4711") que nunca
 * podía coincidir con esta lista -- causa adicional, independiente del
 * ProfileID, de rechazo de TODAS las facturas/notas enviadas.
 */
const FISCAL_REGIME_TO_TAX_LEVEL_CODE: Record<string, string> = {
  iva:                'O-48', // Impuesto sobre las ventas (Responsable de IVA)
  no_iva:             'O-49', // No responsable de IVA
  gran_contribuyente: 'O-13', // Gran contribuyente
}

/**
 * Hallazgo 15 dic 2026 (revisión completa del Anexo Técnico v1.9, tabla
 * "13.2.3. Tipo de organización jurídica (Personas Natural y Juridica)
 * cbc AdditionalAccountID" -- código 1=Persona Jurídica, 2=Persona Natural,
 * cardinalidad 1..1, numerales CAJ02/FAJ-equiv./DAJ-equiv.: "Rechazo: Si
 * este elemento no corresponde a un valor de la columna Código"):
 *
 * cac:AccountingSupplierParty/cbc:AdditionalAccountID describe el tipo de
 * organización jurídica del EMISOR -- un dato FIJO de la propia empresa,
 * que nunca cambia de una factura a otra. Antes de este fix, xml-ubl21.ts
 * reusaba por error la misma variable `isFinal` (que describe si el
 * CLIENTE de esa venta en particular tiene o no doc_number) también para
 * el Emisor -- así que el tipo de organización de la empresa cambiaba
 * según el cliente de cada factura, en vez de ser un valor constante.
 * Se agrega legal_organization_type en Configuración (migración 051) como
 * fuente correcta y fija para este campo del Emisor.
 */
const LEGAL_ORG_TYPE_TO_ADDITIONAL_ACCOUNT_ID: Record<string, string> = {
  juridica: '1',
  natural:  '2',
}

/**
 * Hallazgo 15 dic 2026 (revisión completa del Anexo Técnico v1.9, tabla
 * "13.3.6 Unidades de Cantidad @unitCode" -- 367 códigos oficiales, y
 * numerales FAV05 / FBB05 (ambos nivel "R" = Rechazo): "La unidad de la
 * cantidad utilizada no existe en la lista de unidades"):
 *
 * TODAS las líneas de TODOS los documentos que GestForce ha enviado
 * alguna vez usaban unitCode="NAL" -- un código que NO aparece en ningún
 * lugar de las 367 filas de esa tabla oficial, ni en ninguna otra parte
 * de las 753 páginas del Anexo Técnico (verificado por búsqueda de texto
 * completo). Esto aplica tanto a cbc:InvoicedQuantity/CreditedQuantity/
 * DebitedQuantity (FAV05/CAV.../DAV...) como a cac:Price/cbc:BaseQuantity
 * (FBB05) -- ambos elementos, en cada línea, con nivel "Rechazo" explícito.
 * Es decir: antes de este fix, cada línea de cada factura/nota enviada
 * tenía DOS motivos de rechazo garantizados, independientes de ProfileID,
 * TaxLevelCode o cualquier otro hallazgo de esta sesión -- posiblemente
 * la causa más fundamental de todas, porque se dispara en cada línea sin
 * excepción, no solo una vez por documento.
 *
 * GestForce ya tiene su propio campo `unit` por producto (ver
 * src/modules/products/schemas.ts, UNITS), pero nunca se mapeaba al
 * código oficial de la DIAN -- se ignoraba del todo y se usaba el literal
 * fijo "NAL". Este mapeo traduce cada valor interno de GestForce al
 * código real de la tabla 13.3.6 (ej. 'kg' -> 'KGM', 'hora' -> 'HUR').
 * 'und'/'otro'/cualquier valor no mapeado cae al código genérico oficial
 * de "Unidad" (94).
 */
const UNIT_TO_DIAN_UNIT_CODE: Record<string, string> = {
  und:    '94',  // Unidad
  kg:     'KGM', // Kilogramo
  g:      'GRM', // Gramo
  lt:     'LTR', // Litro
  ml:     'MLT', // Mililitro
  m:      'MTR', // Metro
  m2:     'MTK', // Metro cuadrado
  m3:     'MTQ', // Metro cúbico
  caja:   'BX',  // Caja
  par:    'PR',  // Par
  docena: 'DZN', // Docena
  hora:   'HUR', // Hora
  otro:   '94',  // Sin equivalente directo -> Unidad (fallback seguro)
}

/**
 * Hallazgo 16 dic 2026 (revision del Anexo Tecnico, numerales CBF01-04
 * para Nota Credito y DBF01-04 para Nota Debito, tabla "13.3.12... no, 13.2.4
 * Concepto de Correccion para Notas credito" / "13.2.5 ... Notas debito"):
 * cac:DiscrepancyResponse es "Obligatorio si CustomizationID = 20 (Nota
 * Credito) / 30 (Nota Debito)" -- y GestForce enviaba CustomizationID="10"
 * (el de Factura) para TODO documento, notas incluidas, y nunca emitia
 * este grupo en absoluto. Dos causas de Rechazo en cada nota credito/debito
 * jamas aceptada: CAD02/DAD02 ("CustomizationID no indica un valor valido
 * para el tipo de operacion") + CBF03/DBF03 (ResponseCode obligatorio
 * ausente). El codigo interno `reason` (p.ej. 'return', 'discount') nunca
 * se traducia al codigo oficial de estas tablas -- este mapa lo hace,
 * usando el texto EXACTO de la columna "Descripcion" oficial (la regla
 * CBF04/DBF04 es "Rechazo: si la descripcion no corresponde al codigo").
 */
const CREDIT_REASON_TO_DISCREPANCY: Record<string, { code: string; description: string }> = {
  return:           { code: '1', description: 'Devolución parcial de los bienes y/o no aceptación parcial del servicio' },
  cancellation:      { code: '2', description: 'Anulación de factura electrónica' },
  discount:          { code: '3', description: 'Rebaja o descuento parcial o total' },
  price_adjustment:  { code: '4', description: 'Ajuste de precio' },
  // La tabla oficial de Notas Credito no tiene un codigo "Otros" (a
  // diferencia de la de Notas Debito, que si lo tiene en 4) -- se usa el
  // codigo 3 (Rebaja o descuento) como opcion generica mas cercana.
  other:             { code: '3', description: 'Rebaja o descuento parcial o total' },
}

const DEBIT_REASON_TO_DISCREPANCY: Record<string, { code: string; description: string }> = {
  interest:      { code: '1', description: 'Intereses' },
  extra_cost:    { code: '2', description: 'Gastos por cobrar' },
  price_increase: { code: '3', description: 'Cambio del valor' },
  other:         { code: '4', description: 'Otros' },
}

/**
 * Forma de pago (hallazgo 20 nov 2026, comparado contra Siigo): antes este
 * bloque <cac:PaymentMeans> no existia en absoluto -- la DIAN nunca recibia
 * si la venta era de contado o a credito.
 *
 * Hallazgo 15 dic 2026 (revision completa del Anexo Tecnico, tabla
 * "13.3.4.1 Formas de Pago cbc PaymentMeans ID": 1=Contado, 2=Credito,
 * numeral FAN02/CAN02/DAN02, ruta exacta /Invoice/cac:PaymentMeans/cbc:ID
 * -- cac:PaymentTerms NO existe en ningun lugar del Anexo Tecnico, es un
 * elemento inventado que esta sesion habia agregado por error): el codigo
 * Contado/Credito habia quedado en <cac:PaymentMeans><cbc:ID> SIEMPRE fijo
 * en "1" (Contado), y el codigo real (segun p.paymentForm) se escribia en
 * cambio dentro de un bloque <cac:PaymentTerms><cbc:PaymentMeansID>
 * inexistente en el estandar de la DIAN -- es decir, cualquier venta a
 * credito se reportaba igual como "Contado" en el XML real enviado a la
 * DIAN. Corregido: el codigo 1/2 ahora va en cac:PaymentMeans/cbc:ID (la
 * ruta correcta) y se elimino el bloque cac:PaymentTerms inventado.
 *
 * Segundo hallazgo, el mismo dia, revisando los numerales CAN01-05/DAN01-05
 * (Notas Credito/Debito): el grupo <cac:PaymentMeans> completo es
 * OBLIGATORIO tambien para notas credito y debito ("Rechazo si grupo no
 * informado" -- nivel R, rechazo real, no solo notificacion), exactamente
 * igual que para facturas. El codigo anterior SOLO emitia este bloque
 * cuando invoiceTypeCode === '01' (factura) -- las notas (91/92) jamas
 * llevaron este grupo obligatorio en ningun XML enviado hasta hoy. Esto es
 * un motivo de rechazo garantizado e independiente de todo lo demas para
 * las 10 notas credito + 10 notas debito del set de pruebas -- muy
 * probablemente la explicacion real de por que las notas se quedan en 0
 * aceptadas en el grafico de la DIAN, incluso cuando las facturas sí
 * llegan a evaluarse (aunque sea para ser rechazadas). Corregido quitando
 * la condicion invoiceTypeCode === '01' -- el bloque ahora se emite
 * siempre, para los 3 tipos de documento.
 */
export function generateXMLUBL21(p: XMLInvoiceParams): string {
  const nitOFE   = (p.company.nit ?? '').split('-')[0].replace(/[^0-9]/g, '')
  // Hallazgo 16dic2026: no toda empresa esta identificada ante la DIAN por
  // NIT -- Montoya Taller de Mecanica (Sandra), por ejemplo, esta
  // registrada directamente con su CEDULA (su certificado digital tambien
  // quedo emitido solo con la cedula). company.id_doc_type (migracion 052)
  // declara el tipo real; reusa el mismo DOC_TYPE_MAP que ya se usa para
  // el Adquiriente. @schemeName lleva el codigo numerico del tipo de
  // documento (31=NIT, 13=CC, etc.); @schemeID (el DV) SOLO aplica cuando
  // el tipo es NIT -- la DIAN rechaza explicitamente si @schemeID=31 y no
  // se informa el DV (regla CAJ24a), pero un DV no tiene sentido para
  // ningun otro tipo de documento.
  const emisorDocType = DOC_TYPE_MAP[p.company.id_doc_type ?? 'NIT'] ?? DOC_TYPE_MAP.NIT
  // Dígito de verificación (DV) del NIT propio, si el usuario lo escribió
  // con guion en Configuración (ej. "900123456-7", el placeholder que ya
  // usa esa pantalla). Nunca se recalcula con el algoritmo módulo 11 para
  // no arriesgar un valor distinto al que la empresa ya tiene registrado
  // ante la DIAN; si el usuario no escribió el guion, este campo queda
  // vacío y, siendo NIT, el documento seguirá siendo rechazado por la
  // regla CAJ24a hasta que lo complete. Si el tipo NO es NIT, se omite
  // siempre (sin sentido para cédula/CE/etc.).
  const nitDV = emisorDocType.code === '31' && (p.company.nit ?? '').includes('-')
    ? (p.company.nit ?? '').split('-').pop()!.replace(/[^0-9]/g, '')
    : ''
  const numAdq   = (p.customer.doc_number ?? '222222222222').replace(/[^0-9]/g, '')
  const docType  = DOC_TYPE_MAP[p.customer.doc_type ?? 'CC'] ?? { code: '13', name: 'Cédula de ciudadanía' }
  // Hallazgo 15 dic 2026: el tipo de organización del ADQUIRIENTE (1..1,
  // mismo numeral 13.2.3) tampoco es "tiene o no doc_number" -- depende del
  // TIPO de documento: NIT => persona jurídica: cualquier otro (CC/CE/TI/
  // PA, incluido el consumidor final sin identificar) => persona natural.
  const customerAdditionalAccountId = p.customer.doc_type === 'NIT' ? '1' : '2'

  // Códigos DANE del Emisor (ver dane-codes.ts y resolveDaneCodes arriba
  // -- hallazgo 15 dic 2026, FAJ09/FAJ12/FAJ32, los tres "Rechazo").
  const emisorDane = resolveDaneCodes(p.company.department, p.company.city)

  // Fase G: antes esto SIEMPRE caía en 'CreditNote' para invoiceTypeCode
  // '92' (Nota Débito) -- bug real, no solo de notas débito "pendientes":
  // el XML de una nota débito habría salido con el tag raíz y el esquema
  // UBL de una nota crédito. Corregido aquí, antes de que notas débito
  // generen su primer XML real. Estas constantes se declaran ARRIBA de
  // invoiceLines (no donde antes vivían, más abajo) porque invoiceLines ya
  // las usa dentro de su propio template -- declararlas después causaba un
  // ReferenceError en tiempo de ejecución (temporal dead zone de `const`).
  const rootTag    = p.invoiceTypeCode === '01' ? 'Invoice'
    : p.invoiceTypeCode === '91' ? 'CreditNote' : 'DebitNote'
  const nsInvoice  = p.invoiceTypeCode === '01'
    ? 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2'
    : p.invoiceTypeCode === '91'
    ? 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2'
    : 'urn:oasis:names:specification:ubl:schema:xsd:DebitNote-2'
  // Anexo Técnico v1.9 (Resolución 000165), pág. 27: "Rechazo: Si este
  // elemento no equivale al literal..." -- ProfileID debe ser el literal
  // EXACTO según tipo de documento, no solo "DIAN 2.1". Antes de este fix,
  // los tres tipos de documento mandaban solo "DIAN 2.1" (incompleto),
  // causando rechazo automático de TODAS las facturas y notas enviadas.
  const profileId  = p.invoiceTypeCode === '01'
    ? 'DIAN 2.1: Factura Electrónica de Venta'
    : p.invoiceTypeCode === '91'
    ? 'DIAN 2.1: Nota Crédito de Factura Electrónica de Venta'
    : 'DIAN 2.1: Nota Débito de Factura Electrónica de Venta'
  // Hallazgo 16 dic 2026: CustomizationID identifica el "tipo de operacion"
  // del documento y es distinto por esquema (tabla de valores del numeral
  // 0 del Anexo) -- 10=Factura de Venta nacional, 20=Nota Credito,
  // 30=Nota Debito ("Rechazo: Si contiene un valor distinto a los
  // definidos" / "CustomizationID debe ser igual a 20/30"). Antes se
  // mandaba "10" fijo para los tres tipos de documento, incluidas las
  // notas -- causa de Rechazo adicional e independiente en cada nota.
  const customizationId = p.invoiceTypeCode === '01' ? '10'
    : p.invoiceTypeCode === '91' ? '20' : '30'
  // cac:DiscrepancyResponse -- "Obligatorio si CustomizationID = 20/30"
  // (CBF01/DBF01). Grupo con 3 subelementos, todos 1..1 una vez presente
  // el grupo: ReferenceID (identifica la seccion de la factura original a
  // la que aplica la correccion -- "1" = el documento completo, unico
  // valor con sentido aqui ya que la factura referenciada completa ya se
  // identifica aparte via cac:BillingReference/DiscrepancyResponse),
  // ResponseCode y Description (deben corresponder exactamente a la tabla
  // oficial 13.2.4/13.2.5 -- ver CREDIT_REASON_TO_DISCREPANCY arriba).
  const discrepancyMap = p.invoiceTypeCode === '91' ? CREDIT_REASON_TO_DISCREPANCY
    : p.invoiceTypeCode === '92' ? DEBIT_REASON_TO_DISCREPANCY : null
  const discrepancy = discrepancyMap ? (discrepancyMap[p.reason ?? 'other'] ?? discrepancyMap.other) : null
  const discrepancyResponseXml = discrepancy ? `
  <cac:DiscrepancyResponse>
    <cbc:ReferenceID>1</cbc:ReferenceID>
    <cbc:ResponseCode>${discrepancy.code}</cbc:ResponseCode>
    <cbc:Description>${esc(discrepancy.description)}</cbc:Description>
  </cac:DiscrepancyResponse>` : ''
  // El esquema UBL de CreditNote/DebitNote nombra sus líneas y su cantidad
  // distinto al de Invoice (CreditNoteLine/CreditedQuantity,
  // DebitNoteLine/DebitedQuantity) -- antes el código reusaba siempre
  // InvoiceLine/InvoicedQuantity, lo que habría invalidado el XML de
  // cualquier nota contra el XSD de la DIAN.
  const lineTag    = p.invoiceTypeCode === '01' ? 'InvoiceLine'
    : p.invoiceTypeCode === '91' ? 'CreditNoteLine' : 'DebitNoteLine'
  const qtyTag     = p.invoiceTypeCode === '01' ? 'InvoicedQuantity'
    : p.invoiceTypeCode === '91' ? 'CreditedQuantity' : 'DebitedQuantity'
  // Hallazgo 15 dic 2026, misma familia de bug que lineTag/qtyTag arriba
  // (nombres de elementos propios de cada esquema UBL) pero a nivel del
  // propio documento: el UBL 2.1 Invoice.xsd define cbc:InvoiceTypeCode,
  // pero CreditNote.xsd define cbc:CreditNoteTypeCode y DebitNote.xsd
  // define cbc:DebitNoteTypeCode -- son elementos DISTINTOS, ninguno de
  // los tres esquemas declara los otros dos nombres en esa posición. El
  // código emitía SIEMPRE <cbc:InvoiceTypeCode> sin importar el rootTag,
  // así que toda nota (root <CreditNote>/<DebitNote>) traía un elemento
  // que no pertenece a ese esquema -- muy probablemente la causa más
  // básica y determinante de que absolutamente ninguna nota (ni crédito
  // ni débito) haya sido nunca procesada: esto falla la validación de
  // esquema XSD, un paso anterior a cualquier regla de negocio del Anexo
  // Técnico (como el PaymentMeans faltante, corregido más abajo).
  const typeCodeTag = p.invoiceTypeCode === '01' ? 'InvoiceTypeCode'
    : p.invoiceTypeCode === '91' ? 'CreditNoteTypeCode' : 'DebitNoteTypeCode'
  // El VALOR de CreditNoteTypeCode/DebitNoteTypeCode no es el mismo código
  // "91"/"92" de la tabla 13.1.3 (Tipo de Documento -- esos dos códigos son,
  // según su propia columna "Uso", "Exclusivo en referencias a documentos",
  // es decir para cuando OTRO documento referencia a esta nota, no para
  // el propio tipo de la nota). El valor de este campo sale de las tablas
  // 13.1.5.2/13.1.5.3 (Documento CreditNote/DebitNote): 20/30 = con
  // referencia a una factura electrónica (el default de la DIAN si no se
  // informa), 22/32 = sin referencia -- GestForce siempre genera la nota
  // ligada a una factura, así que usa 20/30 salvo que no haya
  // referencedInvoice.
  const typeCodeValue = p.invoiceTypeCode === '01' ? p.invoiceTypeCode
    : p.invoiceTypeCode === '91' ? (p.referencedInvoice ? '20' : '22')
    : (p.referencedInvoice ? '30' : '32')
  // El Anexo Técnico llama "CUDE" (no "CUFE") al código de notas -- el
  // esquema del UUID debe decirlo, aunque el valor del hash viaja en el
  // mismo campo `cufe` de este tipo por compatibilidad.
  const codeSchemeName = p.invoiceTypeCode === '01' ? 'CUFE-SHA384' : 'CUDE-SHA384'

  // Calcular IVA por tasa para TaxSubtotal
  const taxByRate = p.items.reduce<Record<number, { base: number; tax: number }>>((acc, item) => {
    const rate = item.tax_rate
    if (!acc[rate]) acc[rate] = { base: 0, tax: 0 }
    acc[rate].base += item.subtotal
    acc[rate].tax  += item.tax
    return acc
  }, {})

  const taxSubtotals = Object.entries(taxByRate).map(([rate, { base, tax }]) => `
      <cac:TaxSubtotal>
        <cbc:TaxableAmount currencyID="COP">${fmt2(base)}</cbc:TaxableAmount>
        <cbc:TaxAmount currencyID="COP">${fmt2(tax)}</cbc:TaxAmount>
        <cac:TaxCategory>
          <cbc:Percent>${(Number(rate) * 100).toFixed(2)}</cbc:Percent>
          <cac:TaxScheme>
            <cbc:ID>01</cbc:ID>
            <cbc:Name>IVA</cbc:Name>
          </cac:TaxScheme>
        </cac:TaxCategory>
      </cac:TaxSubtotal>`).join('')

  const invoiceLines = p.items.map((item, i) => {
    const dianUnitCode = UNIT_TO_DIAN_UNIT_CODE[item.unit ?? 'und'] ?? '94'
    // Regla Schematron FAV06/CAV06/DAV06 (Rechazo), confirmada idéntica para
    // Factura/NC/ND en el Anexo Técnico: si la línea NO tiene cac:AllowanceCharge,
    // LineExtensionAmount debe ser EXACTAMENTE igual a Price.PriceAmount *
    // Price.BaseQuantity. GestForce mandaba BaseQuantity="1" fijo (en vez de la
    // cantidad real, ver FBB04 "la cantidad real sobre la cual el precio aplica"),
    // así que esta regla fallaba en cualquier línea con cantidad != 1 -- hallazgo
    // 15 dic 2026, probablemente el más determinante de toda la auditoría por
    // aplicar a prácticamente cualquier factura real con más de 1 unidad por línea.
    // Si además el ítem tiene descuento (item.discount > 0), hace falta el grupo
    // cac:AllowanceCharge (FBE01-08) para que la ecuación siga cuadrando, porque
    // subtotal ya viene neto de descuento (ver *-new/page.tsx: quantity*unit_price*(1-discount/100)).
    const baseAmount = item.quantity * item.unit_price
    const hasDiscount = item.discount > 0
    const discountAmount = hasDiscount ? baseAmount * (item.discount / 100) : 0
    const allowanceChargeXml = hasDiscount ? `
      <cac:AllowanceCharge>
        <cbc:ID>1</cbc:ID>
        <cbc:ChargeIndicator>false</cbc:ChargeIndicator>
        <cbc:AllowanceChargeReason>Descuento comercial</cbc:AllowanceChargeReason>
        <cbc:MultiplierFactorNumeric>${(item.discount / 100).toFixed(2)}</cbc:MultiplierFactorNumeric>
        <cbc:Amount currencyID="COP">${fmt2(discountAmount)}</cbc:Amount>
        <cbc:BaseAmount currencyID="COP">${fmt2(baseAmount)}</cbc:BaseAmount>
      </cac:AllowanceCharge>` : ''
    return `
    <cac:${lineTag}>
      <cbc:ID>${i + 1}</cbc:ID>
      <cbc:${qtyTag} unitCode="${dianUnitCode}">${item.quantity}</cbc:${qtyTag}>
      <cbc:LineExtensionAmount currencyID="COP">${fmt2(item.subtotal)}</cbc:LineExtensionAmount>${allowanceChargeXml}
      <cac:TaxTotal>
        <cbc:TaxAmount currencyID="COP">${fmt2(item.tax)}</cbc:TaxAmount>
        <cac:TaxSubtotal>
          <cbc:TaxableAmount currencyID="COP">${fmt2(item.subtotal)}</cbc:TaxableAmount>
          <cbc:TaxAmount currencyID="COP">${fmt2(item.tax)}</cbc:TaxAmount>
          <cac:TaxCategory>
            <cbc:Percent>${(item.tax_rate * 100).toFixed(2)}</cbc:Percent>
            <cac:TaxScheme>
              <cbc:ID>01</cbc:ID>
              <cbc:Name>IVA</cbc:Name>
            </cac:TaxScheme>
          </cac:TaxCategory>
        </cac:TaxSubtotal>
      </cac:TaxTotal>
      <cac:Item>
        <cbc:Description>${esc(item.product_name)}</cbc:Description>
        ${item.sku ? `<cac:SellersItemIdentification><cbc:ID>${esc(item.sku)}</cbc:ID></cac:SellersItemIdentification>` : ''}
        <cac:StandardItemIdentification>
          <cbc:ID schemeID="999" schemeName="Código interno">${esc(standardItemCode(item.sku, item.product_name))}</cbc:ID>
        </cac:StandardItemIdentification>
      </cac:Item>
      <cac:Price>
        <cbc:PriceAmount currencyID="COP">${fmt6(item.unit_price)}</cbc:PriceAmount>
        <cbc:BaseQuantity unitCode="${dianUnitCode}">${item.quantity}</cbc:BaseQuantity>
      </cac:Price>
    </cac:${lineTag}>`
  }).join('')

  const billingReference = p.referencedInvoice ? `
  <cac:BillingReference>
    <cac:InvoiceDocumentReference>
      <cbc:ID>${esc(p.referencedInvoice)}</cbc:ID>
      ${p.referencedCUFE ? `<cbc:UUID schemeName="CUFE-SHA384">${p.referencedCUFE}</cbc:UUID>` : ''}
    </cac:InvoiceDocumentReference>
  </cac:BillingReference>` : ''

  // sts:DianExtensions -- ver comentario de cabecera del archivo. Solo
  // InvoiceControl es condicional (requiere los 6 campos de la Resolución
  // DIAN completos); el resto siempre va, porque solo depende de datos que
  // ya son obligatorios para llegar hasta acá (NIT, Software ID, PIN).
  const hasResolution = !!(
    p.company.dian_resolution && p.company.dian_prefix &&
    p.company.dian_from_number && p.company.dian_to_number &&
    p.company.dian_validity_from && p.company.dian_validity_to
  )

  const invoiceControl = hasResolution ? `
    <sts:InvoiceControl>
      <sts:InvoiceAuthorization>${esc(p.company.dian_resolution)}</sts:InvoiceAuthorization>
      <sts:AuthorizationPeriod>
        <cbc:StartDate>${p.company.dian_validity_from}</cbc:StartDate>
        <cbc:EndDate>${p.company.dian_validity_to}</cbc:EndDate>
      </sts:AuthorizationPeriod>
      <sts:AuthorizedInvoices>
        <sts:Prefix>${esc(p.company.dian_prefix)}</sts:Prefix>
        <sts:From>${p.company.dian_from_number}</sts:From>
        <sts:To>${p.company.dian_to_number}</sts:To>
      </sts:AuthorizedInvoices>
    </sts:InvoiceControl>` : ''

  const dianExtensions = `
      <sts:DianExtensions>${invoiceControl}
        <sts:InvoiceSource>
          <cbc:IdentificationCode listAgencyID="6" listAgencyName="United Nations Economic Commission for Europe" listSchemeURI="urn:oasis:names:specification:ubl:codelist:gc:CountryIdentificationCode-2.1">CO</cbc:IdentificationCode>
        </sts:InvoiceSource>
        <sts:SoftwareProvider>
          <sts:ProviderID schemeAgencyID="195" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)" schemeID="${calculateNitDV(nitOFE)}" schemeName="31">${nitOFE}</sts:ProviderID>
          <sts:SoftwareID schemeAgencyID="195" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)">${esc(p.softwareId)}</sts:SoftwareID>
        </sts:SoftwareProvider>
        <sts:SoftwareSecurityCode schemeAgencyID="195" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)">${p.softwareSecurityCode}</sts:SoftwareSecurityCode>
        <sts:AuthorizationProvider>
          <sts:AuthorizationProviderID schemeAgencyID="195" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)" schemeID="${DIAN_NIT_DV}" schemeName="31">${DIAN_NIT}</sts:AuthorizationProviderID>
        </sts:AuthorizationProvider>
        <sts:QRCode>${esc(buildVerificationUrl(p.cufe, p.tipAmb === '2'))}</sts:QRCode>
      </sts:DianExtensions>`

  return `<?xml version="1.0" encoding="UTF-8"?>
<${rootTag} xmlns="${nsInvoice}"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
  xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"
  xmlns:sts="dian:gov:co:facturaelectronica:Structures-2-1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">

  <ext:UBLExtensions>
    <ext:UBLExtension>
      <ext:ExtensionContent>${dianExtensions}
      </ext:ExtensionContent>
    </ext:UBLExtension>
    <ext:UBLExtension>
      <ext:ExtensionContent/>
    </ext:UBLExtension>
  </ext:UBLExtensions>

  <cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>${customizationId}</cbc:CustomizationID>
  <cbc:ProfileID>${profileId}</cbc:ProfileID>
  <cbc:ProfileExecutionID>${p.tipAmb}</cbc:ProfileExecutionID>
  <cbc:ID>${esc(p.invoiceNumber)}</cbc:ID>
  <cbc:UUID schemeID="${p.tipAmb}" schemeName="${codeSchemeName}">${p.cufe}</cbc:UUID>
  <cbc:IssueDate>${p.issueDate}</cbc:IssueDate>
  <cbc:IssueTime>${p.issueTime}</cbc:IssueTime>
  <cbc:${typeCodeTag}>${typeCodeValue}</cbc:${typeCodeTag}>
  ${p.notes ? `<cbc:Note>${esc(p.notes)}</cbc:Note>` : ''}
  <cbc:DocumentCurrencyCode>COP</cbc:DocumentCurrencyCode>
  <cbc:LineCountNumeric>${p.items.length}</cbc:LineCountNumeric>

  ${p.dueDate ? `<cac:InvoicePeriod><cbc:EndDate>${p.dueDate}</cbc:EndDate></cac:InvoicePeriod>` : ''}
  ${discrepancyResponseXml}
  ${billingReference}

  <!-- Identificación del software (Software ID) -->
  <cac:AdditionalDocumentReference>
    <cbc:ID>${esc(p.softwareId)}</cbc:ID>
    <cbc:DocumentTypeCode>18</cbc:DocumentTypeCode>
  </cac:AdditionalDocumentReference>

  <!-- Emisor -->
  <cac:AccountingSupplierParty>
    <cbc:AdditionalAccountID>${LEGAL_ORG_TYPE_TO_ADDITIONAL_ACCOUNT_ID[p.company.legal_organization_type ?? 'natural'] ?? '2'}</cbc:AdditionalAccountID>
    <cac:Party>
      ${p.company.ciiu_code ? `<cbc:IndustryClassificationCode>${esc(p.company.ciiu_code)}</cbc:IndustryClassificationCode>` : ''}
      <cac:PartyIdentification>
        <cbc:ID ${nitDV ? `schemeID="${nitDV}" ` : ''}schemeName="${emisorDocType.code}">${nitOFE}</cbc:ID>
      </cac:PartyIdentification>
      <cac:PartyName><cbc:Name>${esc(p.company.name)}</cbc:Name></cac:PartyName>
      <cac:PhysicalLocation>
        <cac:Address>
          ${emisorDane.cityCode ? `<cbc:ID>${emisorDane.cityCode}</cbc:ID>` : ''}
          <cbc:CityName>${esc(p.company.city)}</cbc:CityName>
          ${p.company.postal_code ? `<cbc:PostalZone>${esc(p.company.postal_code)}</cbc:PostalZone>` : ''}
          <cbc:CountrySubentity>${esc(p.company.department)}</cbc:CountrySubentity>
          ${emisorDane.departmentCode ? `<cbc:CountrySubentityCode>${emisorDane.departmentCode}</cbc:CountrySubentityCode>` : ''}
          ${p.company.address ? `<cac:AddressLine><cbc:Line>${esc(p.company.address)}</cbc:Line></cac:AddressLine>` : ''}
          <cac:Country>
            <cbc:IdentificationCode>CO</cbc:IdentificationCode>
            <cbc:Name languageID="es">Colombia</cbc:Name>
          </cac:Country>
        </cac:Address>
      </cac:PhysicalLocation>
      <cac:PartyTaxScheme>
        <cbc:RegistrationName>${esc(p.company.legal_name ?? p.company.name)}</cbc:RegistrationName>
        <cbc:CompanyID ${nitDV ? `schemeID="${nitDV}" ` : ''} schemeAgencyID="195" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)" schemeName="${emisorDocType.code}">${nitOFE}</cbc:CompanyID>
        <cbc:TaxLevelCode>${FISCAL_REGIME_TO_TAX_LEVEL_CODE[p.company.fiscal_regime ?? 'iva'] ?? 'O-48'}</cbc:TaxLevelCode>
        <cac:RegistrationAddress>
          ${emisorDane.cityCode ? `<cbc:ID>${emisorDane.cityCode}</cbc:ID>` : ''}
          <cbc:CityName>${esc(p.company.city)}</cbc:CityName>
          ${p.company.postal_code ? `<cbc:PostalZone>${esc(p.company.postal_code)}</cbc:PostalZone>` : ''}
          <cbc:CountrySubentity>${esc(p.company.department)}</cbc:CountrySubentity>
          ${emisorDane.departmentCode ? `<cbc:CountrySubentityCode>${emisorDane.departmentCode}</cbc:CountrySubentityCode>` : ''}
          ${p.company.address ? `<cac:AddressLine><cbc:Line>${esc(p.company.address)}</cbc:Line></cac:AddressLine>` : ''}
          <cac:Country>
            <cbc:IdentificationCode>CO</cbc:IdentificationCode>
            <cbc:Name languageID="es">Colombia</cbc:Name>
          </cac:Country>
        </cac:RegistrationAddress>
        <cac:TaxScheme><cbc:ID>01</cbc:ID><cbc:Name>IVA</cbc:Name></cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${esc(p.company.legal_name ?? p.company.name)}</cbc:RegistrationName>
        <cbc:CompanyID ${nitDV ? `schemeID="${nitDV}" ` : ''} schemeAgencyID="195" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)" schemeName="${emisorDocType.code}">${nitOFE}</cbc:CompanyID>
        ${p.company.dian_prefix ? `<cac:CorporateRegistrationScheme><cbc:ID>${esc(p.company.dian_prefix)}</cbc:ID></cac:CorporateRegistrationScheme>` : ''}
      </cac:PartyLegalEntity>
      ${p.company.phone ? `<cac:Contact><cbc:Telephone>${esc(p.company.phone)}</cbc:Telephone>${p.company.email ? `<cbc:ElectronicMail>${esc(p.company.email)}</cbc:ElectronicMail>` : ''}</cac:Contact>` : ''}
    </cac:Party>
  </cac:AccountingSupplierParty>

  <!-- Adquiriente -->
  <cac:AccountingCustomerParty>
    <cbc:AdditionalAccountID>${customerAdditionalAccountId}</cbc:AdditionalAccountID>
    <cac:Party>
      <cac:PartyIdentification>
        <cbc:ID schemeName="${docType.code}">${numAdq}</cbc:ID>
      </cac:PartyIdentification>
      <cac:PartyName><cbc:Name>${esc(p.customer.name)}</cbc:Name></cac:PartyName>
      <cac:PartyTaxScheme>
        <cbc:RegistrationName>${esc(p.customer.name)}</cbc:RegistrationName>
        <cbc:CompanyID schemeAgencyID="195" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)" schemeName="${docType.code}">${numAdq}</cbc:CompanyID>
        ${p.customer.doc_type !== 'NIT' ? `<cbc:TaxLevelCode>R-99-PN</cbc:TaxLevelCode>` : ''}
        <cac:TaxScheme><cbc:ID>01</cbc:ID><cbc:Name>IVA</cbc:Name></cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${esc(p.customer.name)}</cbc:RegistrationName>
        <cbc:CompanyID schemeAgencyID="195" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)" schemeName="${docType.code}">${numAdq}</cbc:CompanyID>
      </cac:PartyLegalEntity>
      ${p.customer.email ? `<cac:Contact><cbc:ElectronicMail>${esc(p.customer.email)}</cbc:ElectronicMail></cac:Contact>` : ''}
    </cac:Party>
  </cac:AccountingCustomerParty>

  <!-- Forma de pago -->
  <cac:PaymentMeans>
    <cbc:ID>${p.paymentForm === 'credito' ? '2' : '1'}</cbc:ID>
    <cbc:PaymentMeansCode>${p.paymentForm === 'credito' ? '1' : '10'}</cbc:PaymentMeansCode>
    ${p.dueDate ? `<cbc:PaymentDueDate>${p.dueDate}</cbc:PaymentDueDate>` : ''}
  </cac:PaymentMeans>

  <!-- Totales de impuesto -->
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="COP">${fmt2(p.taxTotal)}</cbc:TaxAmount>
    ${taxSubtotals}
  </cac:TaxTotal>

  <!-- Totales monetarios -->
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="COP">${fmt2(p.subtotal)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="COP">${fmt2(p.subtotal)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="COP">${fmt2(p.total)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="COP">${fmt2(p.total)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>

  <!-- Líneas -->
  ${invoiceLines}

</${rootTag}>`
}

/** Descarga el XML como archivo .xml */
export function downloadXML(xml: string, filename: string) {
  const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href     = url
  a.download = filename + '.xml'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
