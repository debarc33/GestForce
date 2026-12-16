'use client'

import { useRef, useState, useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Printer, Mail, X, FileCode2, Send, RefreshCw } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { downloadXML } from '@/lib/fe/xml-ubl21'
import { buildQrContent, buildQrMatrix, buildQrRects, buildVerificationUrl, isoToColombiaTime } from '@/lib/fe/qr'
import { valorEnLetras } from '@/lib/fe/numero-a-letras'

const fmt = (n: number) => '$' + Number(n).toLocaleString('es-CO', { minimumFractionDigits: 0 })
const fmtDate = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: 'long', year: 'numeric' })
// Fecha/hora exacta del ultimo envio a la DIAN (fe_sent_at), para mostrarla en el
// tooltip del boton -- antes solo se podia ver yendo a Supabase (hallazgo del 27
// nov 2026, mientras se investigaba por que un trackId de Habilitacion seguia
// sin indexar: Deisy no tenia forma de confirmar DESDE GESTFORCE a que hora exacta
// se habia hecho el envio original).
const fmtDateTime = (iso: string) => new Date(iso).toLocaleString('es-CO', {
  dateStyle: 'medium', timeStyle: 'medium', timeZone: 'America/Bogota',
})

const TAX_LABELS: Record<number, string> = { 0: '0%', 0.05: '5%', 0.19: '19%' }

export interface DocCompany {
  name: string
  nit?: string | null
  legal_name?: string | null
  address?: string | null
  postal_code?: string | null  // Codigo postal DANE (6 digitos) -- cbc:PostalZone del Emisor (ver migracion 054, hallazgos FAJ08/FAJ28)
  city?: string | null
  department?: string | null
  phone?: string | null
  email?: string | null
  fiscal_regime?: string | null
  legal_organization_type?: string | null   // 'juridica' | 'natural' -- cbc:AdditionalAccountID del Emisor
  // DIAN
  dian_resolution?: string | null
  dian_resolution_date?: string | null
  dian_prefix?: string | null
  dian_from_number?: number | null
  dian_to_number?: number | null
  dian_validity_to?: string | null
  /** Código CIIU de actividad económica -- hallazgo 26 nov 2026 (comparando
   *  contra Siigo): ya viaja en el XML (TaxLevelCode) pero no se mostraba
   *  en el documento impreso. Se muestra solo el código (no hay en
   *  GestForce una tabla de descripciones CIIU para traducirlo a texto). */
  ciiu_code?: string | null
  // Formatos de impresión
  logo_url?: string | null
  invoice_footer?: string | null
  print_paper_size?: string | null
  print_show_logo?: boolean | null
  print_auto_dian_footer?: boolean | null
  print_legal_lines?: string | null
  // Fase F (CUFE + QR): tasa ICA para calcular ValOtroIm del contenido del QR
  ica_rate?: number | null
}

export interface DocCustomer {
  name: string
  doc_type?: string | null
  doc_number?: string | null
  email?: string | null
  phone?: string | null
  address?: string | null
  city?: string | null
}

export interface DocItem {
  product_name: string
  sku?: string | null
  unit?: string | null   // 'und'/'kg'/'hora'/... -- cbc:InvoicedQuantity/@unitCode (ver mapeo en xml-ubl21.ts, hallazgo 15 dic 2026)
  quantity: number
  unit_price: number
  discount: number
  tax_rate: number
  subtotal: number
  tax: number
  total: number
}

export interface DocData {
  /** Necesario para poder enviarlo por correo vía la API server-side */
  id?: string
  type: 'quote' | 'invoice' | 'credit_note' | 'debit_note'
  document_type?: 'invoice' | 'ticket'
  is_tax_responsible?: boolean
  number: string
  issue_date: string
  expiry_date?: string | null
  due_date?: string | null
  /** 'contado' | 'credito' -- solo facturas. Hallazgo 26 nov 2026
   *  (comparando contra Siigo): sin este dato el documento impreso no
   *  podía mostrar el detalle de cuota de la venta a crédito. */
  payment_form?: 'contado' | 'credito' | null
  status: string
  subtotal: number
  tax: number
  total: number
  notes?: string | null
  company?: DocCompany | null
  customer?: DocCustomer | null
  items: DocItem[]
  /** Solo para NC/ND: número de factura referenciada */
  referenced_invoice?: string | null
  /** Solo para NC/ND: razón */
  note_reason?: string | null
  /** Credenciales FE — para mostrar botón XML. fe_technical_key ya no se usa
   *  aquí (Fase C, claude/plan-accion-facturacion-dian.md): el XML se genera
   *  del lado del servidor, que la lee directo de la base de datos. */
  fe_software_id?: string | null
  fe_test_mode?: boolean
  /** CUFE ya calculado (Fase C) -- si existe, se muestra con su QR (Fase F,
   *  solo facturas). */
  cufe?: string | null
  /** CUDE ya calculado (Fase G) -- equivalente a cufe pero para notas
   *  crédito/débito. */
  cude?: string | null
  /** Momento en que se calculó el CUFE/CUDE (invoices.fe_generated_at o
   *  credit_debit_notes.fe_generated_at). */
  fe_generated_at?: string | null
  /** Fase E (claude/plan-accion-facturacion-dian.md, migración 044): si el
   *  XML ya se firmó (Fase D.2) y, si ya se intentó, el resultado del envío
   *  a la DIAN. Habilita/deshabilita y rotula el botón "Enviar a la DIAN". */
  fe_xml_signed?:  boolean | null
  fe_track_id?:    string | null
  fe_dian_status?: string | null
  fe_sent_at?:     string | null
  /** Respuesta cruda (ya parseada a JSON) de la última llamada a la DIAN
   *  (SendTestSetAsync o GetStatus) -- hallazgo 15 dic 2026: este dato ya
   *  se guardaba en cada envío/consulta pero nunca se mostraba en ningún
   *  lado, solo el resumen de una palabra (fe_dian_status). Puede traer
   *  más detalle que el mensaje amigable (p. ej. errorMessageList). */
  fe_dian_response?: unknown
}

interface Props {
  open:       boolean
  onClose:    () => void
  doc:        DocData
  autoPrint?: boolean
}

export function DocumentViewer({ open, onClose, doc, autoPrint }: Props) {
  const printRef  = useRef<HTMLDivElement>(null)
  const queryClient = useQueryClient()
  const [xmlBusy, setXmlBusy] = useState(false)
  const [emailBusy, setEmailBusy] = useState(false)
  const [dianBusy, setDianBusy] = useState(false)
  const [statusBusy, setStatusBusy] = useState(false)
  const [showDianDetail, setShowDianDetail] = useState(false)

  const companyName = doc.company?.name ?? 'GestForce'
  const isTicket    = doc.document_type === 'ticket'
  const isTaxResp   = doc.is_tax_responsible ?? true
  const isNote      = doc.type === 'credit_note' || doc.type === 'debit_note'
  // Fase C (claude/plan-accion-facturacion-dian.md): el XML/CUFE se genera
  // ahora del lado del servidor (ruta /api/sales/documents/xml, que ahi si
  // puede leer fe_technical_key/fe_software_pin) -- el cliente solo necesita
  // saber que la empresa tiene FE configurada (fe_software_id) y el id del
  // documento para pedirselo al servidor. Fase G extiende esto a notas
  // crédito/débito (mismo botón, mismo endpoint, con { noteId } en vez de
  // { invoiceId }).
  const canGenerateXml = (doc.type === 'invoice' || isNote) && !isTicket
    && !!doc.fe_software_id && !!doc.id

  // Código (CUFE para facturas, CUDE para notas, Fase G) + QR -- solo
  // documentos que ya tengan el código calculado (botón "XML DIAN"). Se
  // calcula de forma síncrona (sin useEffect/estado) para que handlePrint(),
  // que captura el HTML ya renderizado, nunca capture un QR a medio generar.
  const docCode = doc.type === 'invoice' ? doc.cufe : (isNote ? doc.cude : null)
  const cufeData = docCode ? (() => {
    const testMode  = doc.fe_test_mode !== false
    const nitFac    = (doc.company?.nit ?? '').replace(/[^0-9]/g, '')
    const docAdq    = (doc.customer?.doc_number ?? '222222222222').replace(/[^0-9]/g, '')
    // Hallazgo 16 dic 2026 (FAD06, ver src/app/api/sales/documents/xml/route.ts):
    // el QR debe declarar el mismo ValImp3 que el CUFE/CUDE -- el ICA nunca
    // se declara en el XML, así que aquí también es 0.00.
    const valOtroIm = 0
    const horFac    = doc.fe_generated_at ? isoToColombiaTime(doc.fe_generated_at) : '00:00:00-05:00'
    const numLabel  = doc.type === 'credit_note' ? 'NumCr' : doc.type === 'debit_note' ? 'NumDb' : 'NumFac'
    const codeLabel = isNote ? 'CUDE' : 'CUFE'
    const qrText = buildQrContent({
      numFac: doc.number, fecFac: doc.issue_date, horFac, nitFac, docAdq,
      valFac: doc.subtotal, valIva: doc.tax, valOtroIm, valTolFac: doc.total,
      cufe: docCode, testMode, numLabel, codeLabel,
    })
    return { matrix: buildQrMatrix(qrText), url: buildVerificationUrl(docCode, testMode) }
  })() : null

  const docTypeLabel =
    doc.type === 'quote'       ? 'COTIZACIÓN' :
    doc.type === 'credit_note' ? 'NOTA CRÉDITO' :
    doc.type === 'debit_note'  ? 'NOTA DÉBITO' :
    isTicket                   ? 'TICKET POS' :
                                 'FACTURA DE VENTA'

  const barColor =
    doc.type === 'credit_note' ? 'bg-orange-600' :
    doc.type === 'debit_note'  ? 'bg-primary' :
                                 'bg-primary'

  const STATUS_ES: Record<string, string> = {
    draft: 'BORRADOR', sent: 'ENVIADA', approved: 'APROBADA',
    rejected: 'RECHAZADA', expired: 'CADUCADA',
    issued: 'EMITIDA', cancelled: 'ANULADA',
  }

  const REGIME_LABELS: Record<string, string> = {
    iva: 'Responsable de IVA',
    no_iva: 'No Responsable de IVA',
    gran_contribuyente: 'Gran Contribuyente',
  }

  // Modo impresión directa: monta contenido oculto, captura HTML, imprime, cierra
  // El usuario nunca ve el visor — solo aparece el diálogo del sistema
  useEffect(() => {
    if (!open || !autoPrint) return
    const t = setTimeout(() => {
      handlePrint()
      onClose()
    }, 150)
    return () => clearTimeout(t)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, autoPrint])

  const handlePrint = () => {
    const content   = printRef.current?.innerHTML ?? ''
    const paperSize = doc.company?.print_paper_size ?? 'carta'

    // El contenido capturado (DocContent/TicketContent) usa clases de Tailwind
    // (bg-zinc-50, grid, rounded-lg, etc.) para todo su estilo visual. Antes,
    // la ventana de impresion solo tenia un puñado de clases propias escritas
    // a mano (.right, .bold, .title-bar...) que no coinciden con esas clases
    // de Tailwind -- por eso el documento salia impreso sin ningun estilo,
    // como una lista plana de datos. La solucion es copiar las hojas de
    // estilo reales de la pagina (el CSS de Tailwind incluido) a la ventana
    // de impresion, para que las mismas clases se vean igual que en pantalla.
    const pageStyles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))
      .map(el => el.tagName === 'LINK'
        ? `<link rel="stylesheet" href="${(el as HTMLLinkElement).href}">`
        : el.outerHTML)
      .join('\n')

    let printed = false
    const printOnce = (win: Window) => {
      if (printed || win.closed) return
      printed = true
      win.focus()
      win.print()
      win.close()
    }

    const openPrintWindow = (width: number, height: number, extraStyle: string) => {
      const win = window.open('', '_blank', `width=${width},height=${height}`)
      if (!win) return
      win.document.write(`
        <!DOCTYPE html><html><head>
          <meta charset="utf-8"/>
          <title>${doc.number}</title>
          ${pageStyles}
          <style>${extraStyle}</style>
        </head><body>${content}</body></html>
      `)
      win.document.close()
      // Espera a que las hojas de estilo externas (Tailwind) terminen de
      // cargar antes de imprimir; si el navegador no dispara "onload" para
      // esta ventana, el respaldo de abajo imprime de todas formas a los 1.2s.
      win.onload = () => printOnce(win)
      setTimeout(() => printOnce(win), 1200)
    }

    if (isTicket || paperSize === 'tiquete_80mm') {
      openPrintWindow(380, 600, `
        @page { size: 80mm auto; margin: 2mm; }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { font-family: monospace, 'Courier New', Courier; font-size: 11px; color: #000; width: 76mm; }
        .sep { border-top: 1px dashed #000; margin: 4px 0; }
        img { max-width: 100%; height: auto; }
      `)
    } else {
      const pageSize = paperSize === 'media_carta' ? '216mm 139.7mm' : '216mm 279mm'
      const winH     = paperSize === 'media_carta' ? 560 : 700
      openPrintWindow(900, winH, `
        @page { size: ${pageSize}; margin: 12mm 16mm; }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { font-family: -apple-system, sans-serif; font-size: 12px; color: #111; }
        img { max-width: 100%; height: auto; }
      `)
    }
  }

  // Fase C: el CUFE/CUDE y el XML se generan y se guardan del lado del
  // servidor (/api/sales/documents/xml) -- aquí solo se pide el resultado y
  // se descarga. Fase G: la misma ruta acepta { noteId } para notas
  // crédito/débito. Ver la ruta API para el detalle de cómo se calculan.
  const handleDownloadXML = async () => {
    if (!doc.id) return
    setXmlBusy(true)
    try {
      const res = await fetch('/api/sales/documents/xml', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isNote ? { noteId: doc.id } : { invoiceId: doc.id }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error ?? 'No se pudo generar el XML')
      downloadXML(data.xml, doc.number.replace(/[^a-zA-Z0-9-]/g, '_'))
      // Limpieza 23 nov 2026: a diferencia de handleSendDian/handleCheckStatus,
      // esta funcion nunca invalidaba las queries despues de generar el XML --
      // el servidor si guarda fe_xml_signed/cufe/cude/xml_ubl (Fase C/G), pero
      // el visor seguia mostrando los datos viejos (por ejemplo, el boton
      // "Enviar a la DIAN" no aparecia) hasta recargar la pagina a mano.
      queryClient.invalidateQueries({ queryKey: ['invoice', doc.id] })
      queryClient.invalidateQueries({ queryKey: ['credit_debit_notes'] })
    } catch (e) {
      const message = e instanceof Error ? e.message : 'No se pudo generar el XML'
      window.alert(message)
    } finally {
      setXmlBusy(false)
    }
  }

  // Fase E (claude/plan-accion-facturacion-dian.md): transmite el XML ya
  // firmado (fe_xml_signed, Fase D.2) al servicio web de la DIAN --
  // SendTestSetAsync (Habilitación) o SendBillSync (Producción) según el
  // ambiente de la empresa, resuelto del lado del servidor. Mismo patrón
  // que handleDownloadXML/handleEmail: llamada directa, sin estado
  // intermedio en el visor -- el resultado se refleja al invalidar las
  // queries de React Query, que vuelven a traer fe_dian_status/fe_track_id
  // ya actualizados desde la base de datos.
  const handleSendDian = async () => {
    if (!doc.id) return
    setDianBusy(true)
    try {
      const res = await fetch('/api/sales/documents/send-dian', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isNote ? { noteId: doc.id } : { invoiceId: doc.id }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error ?? 'No se pudo enviar el documento a la DIAN')
      const STATUS_LABELS: Record<string, string> = {
        enviado:   'Enviado -- en Habilitación la DIAN responde de forma asíncrona, consulta el estado más tarde.',
        aceptado:  'Aceptado por la DIAN.',
        rechazado: 'Rechazado por la DIAN -- revisa fe_dian_response para el detalle.',
        error:     'No se pudo completar el envío (falló antes de llegar a una respuesta de la DIAN).',
      }
      window.alert(STATUS_LABELS[data.status] ?? `Resultado: ${data.status ?? 'desconocido'}`)
      queryClient.invalidateQueries({ queryKey: ['invoice', doc.id] })
      queryClient.invalidateQueries({ queryKey: ['credit_debit_notes'] })
    } catch (e) {
      const message = e instanceof Error ? e.message : 'No se pudo enviar el documento a la DIAN'
      window.alert(message)
    } finally {
      setDianBusy(false)
    }
  }

  // Consulta el resultado de un envio asincrono anterior (Habilitacion):
  // GetStatus con el fe_track_id ya guardado. Mismo patron que
  // handleSendDian -- llamada directa, invalida las queries para que
  // fe_dian_status se refleje sin recargar a mano.
  const handleCheckStatus = async () => {
    if (!doc.id) return
    setStatusBusy(true)
    try {
      const res = await fetch('/api/sales/documents/send-dian', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isNote ? { noteId: doc.id, checkStatus: true } : { invoiceId: doc.id, checkStatus: true }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error ?? 'No se pudo consultar el estado')
      const STATUS_LABELS: Record<string, string> = {
        aceptado:  'Aceptado por la DIAN.',
        rechazado: 'Rechazado por la DIAN -- revisa el detalle guardado para mas informacion.',
        pendiente: 'La DIAN aun no tiene registrado este envio (trackId no indexado todavia) -- intenta consultar de nuevo en unos minutos.',
        error:     'No se pudo consultar el estado (error de conexion con la DIAN).',
      }
      window.alert(STATUS_LABELS[data.status] ?? `Resultado: ${data.status ?? 'desconocido'}`)
      queryClient.invalidateQueries({ queryKey: ['invoice', doc.id] })
      queryClient.invalidateQueries({ queryKey: ['credit_debit_notes'] })
    } catch (e) {
      const message = e instanceof Error ? e.message : 'No se pudo consultar el estado'
      window.alert(message)
    } finally {
      setStatusBusy(false)
    }
  }

  // Envía el documento por correo desde el servidor: genera el PDF
  // (@react-pdf/renderer) y lo adjunta automáticamente vía Resend. Reemplaza
  // el flujo anterior basado en mailto:, que no podía adjuntar archivos y
  // dependía de que el usuario tuviera un cliente de correo configurado.
  const handleEmail = async () => {
    if (!doc.id) {
      window.alert('No se puede enviar: falta el identificador del documento.')
      return
    }
    if (!doc.customer?.email) {
      window.alert('Este cliente no tiene un correo registrado. Agrega su correo antes de enviarle el documento.')
      return
    }
    setEmailBusy(true)
    try {
      // Fase G: 'credit_note'/'debit_note' viajan tal cual -- send/route.ts
      // ahora también los acepta (antes solo 'quote'/'invoice').
      const documentType = doc.type
      const res = await fetch('/api/sales/documents/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documentType, documentId: doc.id }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error ?? 'No se pudo enviar el correo')
      window.alert(`Correo enviado a ${doc.customer.email} con el PDF adjunto.`)
    } catch (e) {
      const message = e instanceof Error ? e.message : 'No se pudo enviar el correo'
      window.alert(message)
    } finally {
      setEmailBusy(false)
    }
  }

  // ── Ticket POS (58mm) ───────────────────────────────────────────────────
  const TicketContent = () => (
    <div style={{ fontFamily: 'monospace', fontSize: '11px', width: '100%' }}>
      <div className="text-center">
        <p className="font-bold text-sm">{companyName}</p>
        {doc.company?.legal_name && doc.company.legal_name !== doc.company.name && (
          <p className="text-[10px]">{doc.company.legal_name}</p>
        )}
        {doc.company?.nit && <p className="text-[10px]">NIT: {doc.company.nit}</p>}
        {(doc.company?.address || doc.company?.city) && (
          <p className="text-[10px]">{[doc.company.address, doc.company.city].filter(Boolean).join(', ')}</p>
        )}
        {doc.company?.phone && <p className="text-[10px]">Tel: {doc.company.phone}</p>}
      </div>
      <div className="border-t border-dashed border-zinc-600 my-1.5" />
      <div className="text-center text-[10px]">
        <p className="font-bold text-xs">TICKET POS</p>
        <p className="font-bold">{doc.number}</p>
        <p>{fmtDate(doc.issue_date)}</p>
        <p>{new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}</p>
      </div>
      {doc.customer && (
        <>
          <div className="border-t border-dashed border-zinc-600 my-1.5" />
          <div className="text-[10px]">
            <p><span className="font-bold">Cliente:</span> {doc.customer.name}</p>
            {(doc.customer.doc_type && doc.customer.doc_number) && (
              <p>{doc.customer.doc_type}: {doc.customer.doc_number}</p>
            )}
          </div>
        </>
      )}
      <div className="border-t border-dashed border-zinc-600 my-1.5" />
      <table className="w-full text-[10px]" style={{ borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th className="text-left font-semibold pb-0.5">Descripción</th>
            <th className="text-center font-semibold pb-0.5 w-8">Cant</th>
            {isTaxResp && <th className="text-right font-semibold pb-0.5 w-12">IVA</th>}
            <th className="text-right font-semibold pb-0.5 w-14">Total</th>
          </tr>
        </thead>
        <tbody>
          {doc.items.map((item, i) => (
            <tr key={i}>
              <td className="align-top pb-0.5">
                <p className="leading-tight">{item.product_name}</p>
                <p className="text-zinc-500">{fmt(item.unit_price)}{item.discount > 0 ? ` -${item.discount}%` : ''}</p>
              </td>
              <td className="text-center align-top pb-0.5">{item.quantity}</td>
              {isTaxResp && <td className="text-right align-top pb-0.5">{fmt(item.tax)}</td>}
              <td className="text-right align-top font-semibold pb-0.5">{fmt(item.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="border-t border-dashed border-zinc-600 my-1.5" />
      <div className="text-[10px] space-y-0.5">
        {isTaxResp && (
          <>
            <div className="flex justify-between"><span>Subtotal</span><span>{fmt(doc.subtotal)}</span></div>
            <div className="flex justify-between"><span>IVA</span><span>{fmt(doc.tax)}</span></div>
          </>
        )}
        <div className="flex justify-between font-bold text-sm border-t border-dashed border-zinc-600 pt-1 mt-1">
          <span>TOTAL</span><span>{fmt(doc.total)}</span>
        </div>
      </div>
      {doc.notes && (
        <>
          <div className="border-t border-dashed border-zinc-600 my-1.5" />
          <p className="text-[10px] text-zinc-600">{doc.notes}</p>
        </>
      )}
      <div className="border-t border-dashed border-zinc-600 my-1.5" />
      <p className="text-center text-[10px] text-zinc-500">¡Gracias por su compra!</p>
    </div>
  )

  // ── FE / Cotización ─────────────────────────────────────────────────────
  const DocContent = () => (
    <div>
      {/* ── Barra de título resaltada ── */}
      <div className={`${barColor} px-5 py-3 flex items-center justify-between`}>
        <div>
          <p className="text-[10px] font-bold tracking-[0.2em] text-white/70 uppercase">{docTypeLabel}</p>
          <p className="text-xl font-bold font-mono text-white mt-0.5">{doc.number}</p>
          {doc.referenced_invoice && (
            <p className="text-[10px] text-white/60 mt-0.5">
              Ref. factura: <span className="font-mono">{doc.referenced_invoice}</span>
            </p>
          )}
        </div>
        <div className="text-right">
          <div className="inline-block px-2.5 py-1 rounded-full text-[10px] font-bold tracking-wider border border-white/30 text-white bg-white/15">
            {STATUS_ES[doc.status] ?? doc.status}
          </div>
          <p className="text-xs text-blue-200 mt-1">{fmtDate(doc.issue_date)}</p>
        </div>
      </div>

      {/* ── CUFE/CUDE + QR (Fase F facturas, Fase G notas) ── */}
      {cufeData && (
        <div className="flex items-center gap-3 px-5 py-3 border-b border-zinc-100 bg-zinc-50">
          <svg
            viewBox={`0 0 ${cufeData.matrix.size} ${cufeData.matrix.size}`}
            width="64" height="64"
            className="shrink-0 rounded border border-zinc-200 bg-white"
          >
            {buildQrRects(cufeData.matrix).map((r, i) => (
              <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill="#18181b" />
            ))}
          </svg>
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wide">{isNote ? 'CUDE' : 'CUFE'}</p>
            <p className="font-mono text-[10px] text-zinc-600 break-all leading-snug">{docCode}</p>
            <p className="text-[9px] text-zinc-400 mt-0.5 break-all">Verificar en: {cufeData.url}</p>
          </div>
        </div>
      )}

      {/* ── Cuerpo del documento ── */}
      <div className="p-5 space-y-4">

        {/* Empresa + Cliente en 2 columnas */}
        <div className="grid grid-cols-2 gap-4">
          {/* Empresa */}
          <div>
            <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Emisor</p>
            {/* Logo */}
            {doc.company?.print_show_logo !== false && doc.company?.logo_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={doc.company.logo_url}
                alt={companyName}
                className="mb-2 object-contain"
                style={{ maxHeight: '48px', maxWidth: '140px' }}
              />
            )}
            <p className="font-bold text-zinc-900">{companyName}</p>
            {doc.company?.legal_name && doc.company.legal_name !== doc.company.name && (
              <p className="text-xs text-zinc-500">{doc.company.legal_name}</p>
            )}
            {doc.company?.nit && <p className="text-xs text-zinc-500">NIT: {doc.company.nit}</p>}
            {(doc.company?.address || doc.company?.city) && (
              <p className="text-xs text-zinc-400">
                {[doc.company.address, doc.company.city, doc.company.department].filter(Boolean).join(', ')}
              </p>
            )}
            {doc.company?.phone && <p className="text-xs text-zinc-400">Tel: {doc.company.phone}</p>}
            {doc.company?.email && <p className="text-xs text-zinc-400">{doc.company.email}</p>}
            {doc.company?.fiscal_regime && (
              <p className="text-xs text-zinc-400 mt-0.5 italic">
                {REGIME_LABELS[doc.company.fiscal_regime] ?? doc.company.fiscal_regime}
              </p>
            )}
          </div>

          {/* Cliente + Fechas */}
          <div>
            <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Cliente</p>
            {doc.customer ? (
              <>
                <p className="font-bold text-zinc-900">{doc.customer.name}</p>
                {(doc.customer.doc_type && doc.customer.doc_number) && (
                  <p className="text-xs text-zinc-500">{doc.customer.doc_type} {doc.customer.doc_number}</p>
                )}
                {doc.customer.email && <p className="text-xs text-zinc-500">{doc.customer.email}</p>}
                {doc.customer.phone && <p className="text-xs text-zinc-400">{doc.customer.phone}</p>}
                {(doc.customer.address || doc.customer.city) && (
                  <p className="text-xs text-zinc-400">
                    {[doc.customer.address, doc.customer.city].filter(Boolean).join(', ')}
                  </p>
                )}
              </>
            ) : (
              <p className="text-zinc-400 italic text-sm">Sin cliente</p>
            )}
            <div className="mt-2 space-y-0.5 border-t border-zinc-100 pt-2">
              {doc.expiry_date && (
                <div className="flex justify-between text-xs">
                  <span className="text-zinc-400">Válida hasta</span>
                  <span className="font-medium text-zinc-700">{fmtDate(doc.expiry_date)}</span>
                </div>
              )}
              {doc.due_date && (
                <div className="flex justify-between text-xs">
                  <span className="text-zinc-400">Vence</span>
                  <span className="font-medium text-zinc-700">{fmtDate(doc.due_date)}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Items table */}
        <div className="rounded-lg border border-zinc-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-zinc-50 border-b border-zinc-200">
                <th className="text-left px-3 py-2 text-[10px] font-bold text-zinc-500 uppercase tracking-wide">Producto</th>
                <th className="text-center px-2 py-2 text-[10px] font-bold text-zinc-500 uppercase tracking-wide w-14">Cant.</th>
                <th className="text-right px-2 py-2 text-[10px] font-bold text-zinc-500 uppercase tracking-wide w-24">P. Unit.</th>
                <th className="text-right px-2 py-2 text-[10px] font-bold text-zinc-500 uppercase tracking-wide w-16">Desc.</th>
                {isTaxResp && (
                  <th className="text-right px-2 py-2 text-[10px] font-bold text-zinc-500 uppercase tracking-wide w-14">IVA</th>
                )}
                <th className="text-right px-3 py-2 text-[10px] font-bold text-zinc-500 uppercase tracking-wide w-24">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {doc.items.map((item, i) => (
                <tr key={i} className="hover:bg-zinc-50/50">
                  <td className="px-3 py-2">
                    <p className="font-medium text-zinc-900 text-sm">{item.product_name}</p>
                    {item.sku && <p className="text-[10px] font-mono text-zinc-400">{item.sku}</p>}
                  </td>
                  <td className="px-2 py-2 text-center text-zinc-700">{item.quantity}</td>
                  <td className="px-2 py-2 text-right text-zinc-700 text-xs">{fmt(item.unit_price)}</td>
                  <td className="px-2 py-2 text-right text-zinc-500 text-xs">{item.discount > 0 ? `${item.discount}%` : '—'}</td>
                  {isTaxResp && (
                    <td className="px-2 py-2 text-right text-zinc-500 text-xs">
                      {TAX_LABELS[item.tax_rate] ?? `${(item.tax_rate * 100).toFixed(0)}%`}
                    </td>
                  )}
                  <td className="px-3 py-2 text-right font-semibold text-zinc-900">{fmt(item.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Totals + Notes en 2 columnas */}
        <div className="flex gap-4 items-start">
          {/* Notas */}
          <div className="flex-1">
            {doc.notes && (
              <div className="rounded-lg bg-zinc-50 border border-zinc-200 px-3 py-2.5 h-full">
                <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wide mb-1">Notas / Condiciones</p>
                <p className="text-xs text-zinc-600">{doc.notes}</p>
              </div>
            )}
          </div>
          {/* Totales */}
          <div className="w-56 shrink-0 rounded-lg border border-zinc-200 overflow-hidden">
            {isTaxResp && (
              <>
                <div className="flex justify-between px-3 py-2 text-xs text-zinc-500 border-b border-zinc-100">
                  <span>Subtotal</span><span>{fmt(doc.subtotal)}</span>
                </div>
                <div className="flex justify-between px-3 py-2 text-xs text-zinc-500 border-b border-zinc-100">
                  <span>IVA</span><span>{fmt(doc.tax)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between px-3 py-2.5 font-bold text-zinc-900 bg-blue-50 border-t border-blue-100">
              <span>TOTAL</span><span className="text-blue-700">{fmt(doc.total)}</span>
            </div>
          </div>
        </div>

        {/* Valor en letras -- hallazgo 26 nov 2026 (comparado contra Siigo).
            No aplica a cotizaciones (no son un documento legal/tributario,
            solo un estimado). */}
        {doc.type !== 'quote' && (
          <p className="text-[10px] text-zinc-500 italic">
            Valor en Letras: {valorEnLetras(doc.total)}
          </p>
        )}

        {/* Forma de pago a crédito (cuota) -- solo facturas a crédito,
            mismo hallazgo: Siigo muestra "Medio de pago: Pago a crédito -
            Cuota No. 001 vence el ... por $X" y GestForce no mostraba nada
            de esto, solo "Forma de pago: Crédito" en otra parte de la UI
            (no en el documento imprimible). */}
        {doc.type === 'invoice' && doc.payment_form === 'credito' && (
          <p className="text-[10px] text-zinc-600">
            Forma de pago: Crédito
            {doc.due_date && (
              <> — Medio de pago: Pago a crédito - Cuota No. 001 vence el {fmtDate(doc.due_date)} por {fmt(doc.total)}</>
            )}
          </p>
        )}

        {/* Footer legal */}
        <div className="border-t border-zinc-100 pt-3 space-y-1">
          {/* Resolución DIAN (auto-generada) */}
          {doc.type === 'invoice' && doc.company?.dian_resolution &&
           doc.company?.print_auto_dian_footer !== false && (
            <p className="text-[10px] text-zinc-500 font-medium text-center leading-relaxed">
              {'Resolución de Facturación DIAN No. ' + doc.company.dian_resolution}
              {doc.company.dian_resolution_date
                ? ' del ' + fmtDate(doc.company.dian_resolution_date)
                : ''}
              {doc.company.dian_prefix && doc.company.dian_from_number && doc.company.dian_to_number
                ? `, autoriza del ${doc.company.dian_prefix}${doc.company.dian_from_number} al ${doc.company.dian_prefix}${doc.company.dian_to_number}`
                : ''}
              {doc.company.dian_validity_to
                ? '. Vigente hasta ' + fmtDate(doc.company.dian_validity_to)
                : '.'}
            </p>
          )}
          {/* No responsable de IVA */}
          {doc.type === 'invoice' && !isTaxResp && (
            <p className="text-[10px] text-zinc-500 italic text-center">
              No somos responsables de IVA — Régimen No Responsable
            </p>
          )}
          {/* Actividad Económica (CIIU) -- hallazgo 26 nov 2026: el código ya
              viaja en el XML, pero nunca se mostraba en el documento impreso
              (a diferencia de Siigo, que sí muestra esta línea). */}
          {doc.type === 'invoice' && doc.company?.ciiu_code && (
            <p className="text-[10px] text-zinc-500 text-center">
              Actividad Económica: {doc.company.ciiu_code}
            </p>
          )}
          {/* Cláusula de letra de cambio -- hallazgo 26 nov 2026 (comparado
              contra Siigo): solo aplica a facturas de venta a crédito, por
              el artículo 5 de la Ley 1231 de 2008 (que convierte la factura
              en título valor exigible). GestForce no la mostraba. */}
          {doc.type === 'invoice' && doc.payment_form === 'credito' && (
            <p className="text-[10px] text-zinc-500 text-center leading-relaxed">
              A esta factura de venta aplican las normas relativas a la letra de cambio
              (artículo 5 Ley 1231 de 2008).
            </p>
          )}
          {/* Líneas legales configuradas */}
          {doc.company?.print_legal_lines &&
           doc.company.print_legal_lines.split('\n').filter(l => l.trim()).map((line, i) => (
            <p key={i} className="text-[10px] text-zinc-500 text-center">{line.trim()}</p>
          ))}
          {/* Pie de página (datos bancarios, etc.) */}
          {doc.company?.invoice_footer && (
            <div className="mt-1.5 pt-2 border-t border-zinc-100">
              <p className="text-[10px] text-zinc-600 text-center leading-relaxed whitespace-pre-line">
                {doc.company.invoice_footer}
              </p>
            </div>
          )}
          <p className="text-[10px] text-zinc-400 text-center mt-1">
            Documento generado por {companyName} · {new Date().toLocaleDateString('es-CO')}
          </p>
        </div>
      </div>
    </div>
  )

  // Modo impresión directa: div invisible fuera de pantalla (sin Dialog)
  if (open && autoPrint) {
    return (
      <div
        aria-hidden="true"
        style={{ position: 'fixed', left: '-9999px', top: 0, width: '210mm', pointerEvents: 'none', overflow: 'hidden' }}
      >
        <div ref={printRef}>
          {isTicket ? <div className="p-6"><TicketContent /></div> : <DocContent />}
        </div>
      </div>
    )
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-6xl sm:max-w-6xl max-h-[90vh] overflow-y-auto p-0 rounded-2xl border-2 border-blue-100">
        <DialogTitle className="sr-only">{docTypeLabel}</DialogTitle>
        {/* Toolbar -- flex-wrap para que los botones pasen a una segunda
            línea en vez de desbordar y forzar scroll lateral en el modal
            (ya pasaba con muchos botones de Facturación Electrónica
            activos a la vez: correo, XML, Enviar a la DIAN, Consultar
            estado, Imprimir). Hallazgo de uso en vivo, 20 nov 2026. */}
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-y-2 px-4 py-2.5 border-b border-zinc-100 bg-white rounded-t-2xl">
          <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wide">{docTypeLabel}</span>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {doc.customer?.email && (
              <button onClick={handleEmail} disabled={emailBusy}
                className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-primary hover:bg-blue-50 transition-colors border border-blue-200 disabled:opacity-40">
                <Mail className="h-3.5 w-3.5" />
                {emailBusy ? 'Enviando...' : 'Enviar al correo'}
              </button>
            )}
            {canGenerateXml && (
              <button onClick={handleDownloadXML} disabled={xmlBusy}
                className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-green-700 hover:bg-green-50 transition-colors border border-green-300 disabled:opacity-40">
                <FileCode2 className="h-3.5 w-3.5" />
                {xmlBusy ? 'Generando...' : 'XML DIAN'}
              </button>
            )}
            {canGenerateXml && doc.fe_xml_signed && (
              <button onClick={handleSendDian} disabled={dianBusy}
                title={doc.fe_dian_status
                  ? `Último resultado: ${doc.fe_dian_status}` + (doc.fe_sent_at ? ` (enviado ${fmtDateTime(doc.fe_sent_at)})` : '')
                  : undefined}
                className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50 transition-colors border border-indigo-300 disabled:opacity-40">
                <Send className="h-3.5 w-3.5" />
                {dianBusy ? 'Enviando...' : doc.fe_dian_status ? `DIAN: ${doc.fe_dian_status}` : 'Enviar a la DIAN'}
              </button>
            )}
            {canGenerateXml && doc.fe_track_id && (
              <button onClick={handleCheckStatus} disabled={statusBusy}
                title="Consulta el resultado de un envío asíncrono (Habilitación) contra la DIAN"
                className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-50 transition-colors border border-amber-300 disabled:opacity-40">
                <RefreshCw className="h-3.5 w-3.5" />
                {statusBusy ? 'Consultando...' : 'Consultar estado'}
              </button>
            )}
            {/* Hallazgo 15 dic 2026: fe_dian_response ya se guardaba en cada
                envío/consulta pero nunca se mostraba en ningún lado, solo
                el resumen de una palabra (fe_dian_status) -- puede traer
                más detalle (p. ej. errorMessageList) que vale la pena ver
                al diagnosticar por qué un documento no indexa/se rechaza. */}
            {doc.fe_dian_response != null && (
              <button onClick={() => setShowDianDetail((v) => !v)}
                className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 transition-colors border border-zinc-300">
                {showDianDetail ? 'Ocultar detalle técnico' : 'Ver detalle técnico DIAN'}
              </button>
            )}
            <button onClick={handlePrint}
              className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium bg-zinc-800 text-white hover:bg-zinc-700 transition-colors">
              <Printer className="h-3.5 w-3.5" />
              {isTicket ? 'Imprimir ticket' : 'Imprimir / PDF'}
            </button>
            <button onClick={onClose} title="Cerrar" className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 transition-colors">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {showDianDetail && doc.fe_dian_response != null && (
          <div className="px-4 py-3 border-b border-zinc-100 bg-zinc-50">
            <p className="mb-1.5 text-xs font-semibold text-zinc-500 uppercase tracking-wide">
              Respuesta cruda de la DIAN (último envío/consulta)
            </p>
            <pre className="max-h-64 overflow-auto rounded-lg bg-zinc-900 p-3 text-[11px] leading-relaxed text-zinc-100 whitespace-pre-wrap break-all">
              {JSON.stringify(doc.fe_dian_response, null, 2)}
            </pre>
          </div>
        )}

        {/* Document */}
        <div ref={printRef} className="bg-white overflow-hidden">
          {isTicket
            ? <div className="p-6"><TicketContent /></div>
            : <DocContent />
          }
        </div>
      </DialogContent>
    </Dialog>
  )
}
