'use client'

import { useMemo, useState, useEffect } from 'react'
import { useRouter, useParams } from 'next/navigation'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, AlertCircle, Loader2, FileText, Printer, Ban, Link2, Receipt, FileMinus, FilePlus, AlertTriangle, ShieldAlert } from 'lucide-react'
import { useCustomers } from '@/modules/customers/queries'
import { useCommissionAgents } from '@/modules/payroll/queries'
import { useCompanyStore } from '@/store/useCompanyStore'
import {
  useInvoice, useInvoiceItems, cancelInvoice, updateInvoiceAgent, useReceipts,
  useCreditDebitNotes, useCreditDebitNoteItems, voidInvoice, voidCreditDebitNote, useCanVoidDocuments,
  type CreditDebitNote,
} from '@/modules/sales/queries'
import { DocumentViewer, type DocData } from '@/modules/sales/components/document-viewer'
import { CreditDebitNoteForm } from '@/modules/sales/components/credit-debit-note-form'
import { useCompany, getDianAlerts, isIvaResponsible } from '@/modules/company/queries'
import { CustomerSearch } from '@/components/ui/customer-search'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import type { SaleItemValues } from '@/modules/sales/schemas'
import { useCanEditModule } from '@/modules/roles/queries'
import { alertNoEditAccess } from '@/lib/permissions'

// ─── Helpers ──────────────────────────────────────────────────────────────

const fmt = (n: number) =>
  '$' + Number(n).toLocaleString('es-CO', { minimumFractionDigits: 0 })

const STATUS_CFG: Record<string, { label: string; cls: string }> = {
  draft:     { label: 'Borrador', cls: 'bg-zinc-100 text-zinc-600' },
  issued:    { label: 'Emitida',  cls: 'bg-blue-100 text-blue-700' },
  cancelled: { label: 'Anulada', cls: 'bg-red-100 text-red-600' },
}

const inputRoCls =
  'w-full rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2 text-sm text-zinc-700 cursor-default'

// ─── Página ───────────────────────────────────────────────────────────────

export default function EditInvoicePage() {
  const router = useRouter()
  const params = useParams()
  const id     = params.id as string
  const { activeCompanyId } = useCompanyStore()
  const queryClient = useQueryClient()
  const canEdit = useCanEditModule('ventas')

  const [initialized, setInitialized] = useState(false)
  const [items, setItems]             = useState<SaleItemValues[]>([])
  const [error, setError]             = useState<string | null>(null)
  const [showDoc, setShowDoc]             = useState(false)
  const [autoPrint, setAutoPrint]         = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [confirmVoid, setConfirmVoid]     = useState(false)
  const [voidReason, setVoidReason]       = useState('')
  const [voidingNote, setVoidingNote]     = useState<CreditDebitNote | null>(null)
  const [voidNoteReason, setVoidNoteReason] = useState('')
  const [noteType, setNoteType]           = useState<'credit' | 'debit' | null>(null)
  const [viewingNoteId, setViewingNoteId] = useState<string | null>(null)
  const [agentSaved, setAgentSaved]       = useState(false)

  const { data: invoice,      isLoading: loadingInvoice } = useInvoice(id)
  const { data: invoiceItems = [], isLoading: loadingItems } = useInvoiceItems(id)
  const { data: customers    = [] } = useCustomers(activeCompanyId ?? undefined)
  const { data: company            } = useCompany(activeCompanyId)
  const { data: allReceipts = []   } = useReceipts(activeCompanyId ?? undefined)
  const { data: creditDebitNotes = [] } = useCreditDebitNotes(id)
  const viewingNote = useMemo(
    () => creditDebitNotes.find(n => n.id === viewingNoteId) ?? null,
    [creditDebitNotes, viewingNoteId]
  )
  const { data: noteItems = []     } = useCreditDebitNoteItems(viewingNote?.id)
  const { data: commissionAgents = [] } = useCommissionAgents(activeCompanyId ?? undefined)
  const { data: canVoid } = useCanVoidDocuments(activeCompanyId ?? undefined)

  const agentMut = useMutation({
    mutationFn: (agentId: string | null) => updateInvoiceAgent(id, agentId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['invoice', id] })
      setAgentSaved(true)
      setTimeout(() => setAgentSaved(false), 2000)
    },
  })
  const invoiceReceipts = allReceipts.filter(r => r.invoice_id === id)
  const invoiceAmountPaid = invoiceReceipts[0]?.amount_paid ?? 0

  const { expiryAlert, certAlert } = getDianAlerts(company)
  const ivaMode         = isIvaResponsible(company?.fiscal_regime)
  const buyerThreshold  = company?.buyer_threshold ?? 212000

  useEffect(() => {
    if (!initialized && invoice && !loadingItems) {
      setItems(invoiceItems.map(ii => ({
        product_id:   ii.product_id ?? '',
        product_name: ii.product_name,
        sku:          ii.sku,
        quantity:     Number(ii.quantity),
        unit_price:   Number(ii.unit_price),
        discount:     Number(ii.discount),
        tax_rate:     Number(ii.tax_rate),
        subtotal:     Number(ii.subtotal),
        tax:          Number(ii.tax),
        total:        Number(ii.total),
        stock:        ii.stock,
      })))
      setInitialized(true)
    }
  }, [invoice, invoiceItems, loadingItems, initialized])

  // Facturas siempre en modo lectura — la edición se hace en la cotización
  const isDraft = invoice?.status === 'draft'
  // Elegible para "Anular" (documento ya emitido, migraciones 056-058):
  // nunca enviado a la DIAN, sin notas asociadas, y el usuario actual
  // tiene permiso (admin o can_void_documents). La función SQL vuelve a
  // validar todo esto del lado del servidor -- esto solo decide si se
  // muestra el botón.
  const canVoidThis = !!invoice
    && invoice.status === 'issued'
    && !invoice.voided_at
    && !invoice.fe_dian_status
    && !invoice.fe_sent_at
    && creditDebitNotes.length === 0
    && invoiceAmountPaid === 0
    && !!canVoid

  const totals = useMemo(() => ({
    subtotal: items.reduce((s, i) => s + i.subtotal, 0),
    tax:      items.reduce((s, i) => s + i.tax,      0),
    total:    items.reduce((s, i) => s + i.total,    0),
  }), [items])

  const cancelMut = useMutation({
    mutationFn: () => cancelInvoice(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['invoices', activeCompanyId] })
      queryClient.invalidateQueries({ queryKey: ['invoice',  id] })
      router.push('/sales')
    },
    onError: (e: Error) => setError(e.message),
  })

  // Anular factura/ticket ya emitida (migraciones 056-058, 17 dic 2026).
  // Distinto del "Anular" de arriba (cancelMut), que solo existe para
  // borradores heredados del sistema anterior -- este es para documentos
  // YA EMITIDOS que nunca se enviaron a la DIAN. La función SQL
  // void_invoice valida de nuevo todas las condiciones (permiso, no
  // enviado a la DIAN, sin pagos, sin notas) del lado del servidor --
  // este botón solo se oculta en la UI cuando ya sabemos que no aplica.
  const voidMut = useMutation({
    mutationFn: () => voidInvoice(id, voidReason.trim() || 'Sin motivo especificado'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['invoices', activeCompanyId] })
      queryClient.invalidateQueries({ queryKey: ['invoice',  id] })
      setConfirmVoid(false)
      setVoidReason('')
    },
    onError: (e: Error) => setError(e.message),
  })

  const voidNoteMut = useMutation({
    mutationFn: (noteId: string) => voidCreditDebitNote(noteId, voidNoteReason.trim() || 'Sin motivo especificado'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['credit_debit_notes', id] })
      queryClient.invalidateQueries({ queryKey: ['invoice', id] })
      setVoidingNote(null)
      setVoidNoteReason('')
    },
    onError: (e: Error) => setError(e.message),
  })

  // DocData para el visor
  const docData: DocData | null = invoice ? {
    id:                 invoice.id,
    type:               'invoice',
    document_type:      invoice.document_type ?? 'invoice',
    is_tax_responsible: company?.fiscal_regime === 'iva' || company?.fiscal_regime === 'gran_contribuyente',
    number:     invoice.invoice_number,
    issue_date: invoice.issue_date,
    due_date:   invoice.due_date,
    payment_form: invoice.payment_form ?? 'contado',
    status:     invoice.status,
    subtotal:   Number(invoice.subtotal),
    tax:        Number(invoice.tax),
    total:      Number(invoice.total),
    notes:           invoice.notes,
    fe_software_id:  company?.fe_software_id  ?? null,
    fe_test_mode:    company?.fe_test_mode    ?? true,
    // Fase F: CUFE + QR -- ya se calculan y persisten desde la Fase C
    // (botón "XML DIAN"); aquí solo se leen para mostrarlos.
    cufe:            invoice.cufe             ?? null,
    fe_generated_at: invoice.fe_generated_at  ?? null,
    // Fase E: estado del envío a la DIAN -- habilita/rotula el botón
    // "Enviar a la DIAN" en el visor.
    fe_xml_signed:   invoice.fe_xml_signed    ?? null,
    fe_track_id:     invoice.fe_track_id      ?? null,
    fe_dian_status:  invoice.fe_dian_status   ?? null,
    fe_sent_at:      invoice.fe_sent_at       ?? null,
    fe_dian_response: invoice.fe_dian_response ?? null,
    company:    company ? { ...company, dian_resolution: company.dian_resolution ?? null } : null,
    customer:   invoice.customer ? {
      name:       invoice.customer.name,
      doc_type:   invoice.customer.doc_type ?? null,
      doc_number: invoice.customer.doc_number ?? null,
      email:      invoice.customer.email ?? null,
      phone:      invoice.customer.phone ?? null,
      address:    invoice.customer.address ?? null,
      city:       invoice.customer.city ?? null,
    } : null,
    items: invoiceItems.map(ii => ({
      product_name: ii.product_name, sku: ii.sku,
      quantity: Number(ii.quantity), unit_price: Number(ii.unit_price), discount: Number(ii.discount),
      tax_rate: Number(ii.tax_rate), subtotal: Number(ii.subtotal), tax: Number(ii.tax), total: Number(ii.total),
    })),
  } : null

  // ── Loading / not found ────────────────────────────────────────────────

  if (loadingInvoice) {
    return (
      <div className="flex items-center justify-center h-60">
        <Loader2 className="h-6 w-6 animate-spin text-zinc-400" />
      </div>
    )
  }

  if (!invoice) {
    return (
      <div className="flex flex-col items-center justify-center h-60 gap-3 text-zinc-400">
        <p className="text-sm">Factura no encontrada.</p>
        <button onClick={() => router.push('/sales')} className="text-xs text-primary underline">Volver</button>
      </div>
    )
  }

  const statusCfg = invoice.voided_at
    ? { label: 'Anulada', cls: 'bg-red-100 text-red-600' }
    : STATUS_CFG[invoice.status] ?? { label: invoice.status, cls: 'bg-zinc-100 text-zinc-600' }
  const isTicket  = invoice.document_type === 'ticket'

  return (
    <div className="max-w-5xl mx-auto space-y-4 pb-10">

      {/* 1 · Barra superior */}
      <div className="flex items-center justify-between py-2">
        <div className="flex items-center gap-3">
          <button onClick={() => router.push('/sales')}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 transition-colors">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <p className="text-[10px] font-bold tracking-widest uppercase leading-none mb-0.5
              text-zinc-400">
              {isTicket ? 'Ticket de Venta' : 'Factura de Venta'}
            </p>
            <h1 className="text-xl font-semibold text-foreground font-mono leading-none">{invoice.invoice_number}</h1>
          </div>
          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${statusCfg.cls}`}>
            {statusCfg.label}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Notas Crédito / Débito — solo facturas emitidas */}
          {invoice.status === 'issued' && !invoice.voided_at && !isTicket && (
            <>
              <button onClick={() => canEdit ? setNoteType('credit') : alertNoEditAccess()}
                className="flex items-center gap-1.5 rounded-lg border border-orange-200 px-3 py-2 text-xs font-medium text-orange-600 hover:bg-orange-50 transition-colors">
                <FileMinus className="h-4 w-4" />
                Nota Crédito
              </button>
              <button onClick={() => canEdit ? setNoteType('debit') : alertNoEditAccess()}
                className="flex items-center gap-1.5 rounded-lg border border-blue-200 px-3 py-2 text-xs font-medium text-primary hover:bg-blue-50 transition-colors">
                <FilePlus className="h-4 w-4" />
                Nota Débito
              </button>
            </>
          )}
          {/* Anular — solo borradores heredados del sistema anterior */}
          {isDraft && !confirmCancel && (
            <button onClick={() => canEdit ? setConfirmCancel(true) : alertNoEditAccess()}
              className="flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 transition-colors">
              <Ban className="h-4 w-4" />
              Anular
            </button>
          )}
          {isDraft && confirmCancel && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2">
              <span className="text-xs text-red-700 font-medium">¿Confirmar anulación?</span>
              <button onClick={() => cancelMut.mutate()} disabled={cancelMut.isPending}
                className="text-xs font-semibold text-red-600 hover:text-red-800 disabled:opacity-40">
                {cancelMut.isPending ? <Loader2 className="h-3 w-3 animate-spin inline" /> : 'Sí, anular'}
              </button>
              <button onClick={() => setConfirmCancel(false)} className="text-xs text-zinc-500 hover:text-zinc-700">
                No
              </button>
            </div>
          )}
          {/* Anular factura/ticket ya emitida -- solo admin o usuario
              autorizado, y solo si nunca se envió a la DIAN (migraciones
              056-058) */}
          {canVoidThis && (
            <button onClick={() => setConfirmVoid(true)}
              className="flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 transition-colors">
              <ShieldAlert className="h-4 w-4" />
              Anular {isTicket ? 'ticket' : 'factura'}
            </button>
          )}
          <button onClick={() => { setAutoPrint(false); setShowDoc(true) }}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-50 transition-colors">
            <FileText className="h-4 w-4" />
            Ver documento
          </button>
          <button onClick={() => { setAutoPrint(true); setShowDoc(true) }}
            className="flex items-center gap-1.5 rounded-lg bg-zinc-800 px-3 py-2 text-xs font-medium text-white hover:bg-zinc-700 transition-colors">
            <Printer className="h-4 w-4" />
            {isTicket ? 'Imprimir ticket' : 'Imprimir / PDF'}
          </button>
        </div>
      </div>

      {/* 1b · Alerta resolución DIAN vencida */}
      {expiryAlert === 'expired' && (
        <div className="flex items-center gap-2 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 -mt-2">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          La resolución DIAN está vencida. Los documentos emitidos no tendrán validez fiscal.
          <button onClick={() => router.push('/settings')} className="underline font-medium ml-1">Ir a Configuración</button>
        </div>
      )}
      {expiryAlert === 'warning' && (
        <div className="flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-700 -mt-2">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          La resolución DIAN está próxima a vencer. Renuévala antes de que se agote.
        </div>
      )}

      {/* 1b-bis · Alerta certificado digital de firma (Fase D) */}
      {certAlert === 'expired' && (
        <div className="flex items-center gap-2 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 -mt-2">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          El certificado digital de firma está vencido. No se podrán firmar nuevos documentos electrónicos.
          <button onClick={() => router.push('/settings')} className="underline font-medium ml-1">Ir a Configuración</button>
        </div>
      )}
      {certAlert === 'warning' && (
        <div className="flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-700 -mt-2">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          El certificado digital de firma está próximo a vencer (menos de 7 días). Renuévalo para no quedarte sin poder facturar.
          <button onClick={() => router.push('/settings')} className="underline font-medium ml-1">Ir a Configuración</button>
        </div>
      )}

      {/* 1c · Documentos relacionados */}
      {(invoice.quote_id || invoiceReceipts.length > 0 || creditDebitNotes.length > 0) && (
        <div className="flex items-center gap-2 flex-wrap -mt-2">
          <Link2 className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
          <span className="text-xs text-zinc-400">Relacionado:</span>
          {invoice.quote_id && (
            <button
              onClick={() => router.push(`/sales/quotes/${invoice.quote_id!}`)}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-mono font-medium text-zinc-600 bg-zinc-100 hover:bg-zinc-200 transition-colors">
              <ArrowLeft className="h-3 w-3" />
              {invoice.quote_number ?? invoice.quote_id}
            </button>
          )}
          {invoiceReceipts.map(r => (
            <button key={r.id}
              onClick={() => router.push(`/sales?tab=receipts&openReceipt=${r.id}`)}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-mono font-medium text-green-700 bg-green-50 hover:bg-green-100 transition-colors">
              <Receipt className="h-3 w-3" />
              {r.receipt_number}
            </button>
          ))}
          {creditDebitNotes.map(n => {
            const noteCanVoid = !n.voided_at && !n.fe_dian_status && !n.fe_sent_at && invoiceAmountPaid === 0 && !!canVoid
            return (
              <span key={n.id} className="inline-flex items-center gap-0.5">
                <button onClick={() => setViewingNoteId(n.id)}
                  className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-mono font-medium transition-colors ${
                    n.voided_at
                      ? 'text-zinc-400 bg-zinc-100 line-through'
                      : n.type === 'credit'
                        ? 'text-orange-700 bg-orange-50 hover:bg-orange-100'
                        : 'text-blue-700 bg-blue-50 hover:bg-blue-100'
                  }`}>
                  {n.type === 'credit' ? <FileMinus className="h-3 w-3" /> : <FilePlus className="h-3 w-3" />}
                  {n.note_number}
                </button>
                {noteCanVoid && (
                  <button onClick={() => setVoidingNote(n)} title={`Anular ${n.note_number}`}
                    className="rounded-md p-1 text-red-400 hover:bg-red-50 hover:text-red-600 transition-colors">
                    <ShieldAlert className="h-3 w-3" />
                  </button>
                )}
              </span>
            )
          })}
        </div>
      )}

      {/* Banner borrador heredado */}
      {isDraft && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          Esta es una factura en borrador del sistema anterior. Si ya no la necesitas, usa el botón <strong>Anular</strong>.
        </div>
      )}

      {/* Banner: documento anulado */}
      {invoice.voided_at && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          {isTicket ? 'Este ticket' : 'Esta factura'} fue anulada el {new Date(invoice.voided_at).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' })}.
          {invoice.void_reason && <> Motivo: <strong>{invoice.void_reason}</strong>.</>}
          {' '}Se revirtió el inventario y el comprobante contable que había generado.
        </div>
      )}

      {/* 2 · Encabezado */}
      <div className="rounded-xl border border-zinc-200 bg-white p-3 space-y-3">
        <div className="grid grid-cols-4 gap-3">
          <div className="col-span-2">
            <label className="block text-xs font-medium text-zinc-500 mb-1">Cliente</label>
            <CustomerSearch customers={customers} value={invoice.customer_id ?? ''} onChange={() => {}} readOnly />
            {invoice.customer && (() => {
              const c = invoice.customer!
              const docStr = (c.doc_type && c.doc_number) ? `${c.doc_type} ${c.doc_number}` : null
              const locStr = [c.address, c.city].filter(Boolean).join(' · ')
              return (docStr || locStr) ? (
                <p className="mt-1 text-[11px] text-zinc-400 leading-snug">
                  {[docStr, locStr].filter(Boolean).join('  ·  ')}
                </p>
              ) : null
            })()}
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-500 mb-1">Fecha emisión</label>
            <input type="date" value={invoice.issue_date} readOnly className={inputRoCls} />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-500 mb-1">Fecha vencimiento</label>
            <input type="date" value={invoice.due_date ?? ''} readOnly className={inputRoCls} />
          </div>
        </div>

        {/* Agente de venta — siempre visible, no aparece en el documento del cliente */}
        <div className="border-t border-zinc-100 pt-3">
            <div className="flex items-center gap-4 flex-wrap">
              <div className="flex-1 min-w-48">
                <label className="block text-xs font-medium text-zinc-500 mb-1">
                  Agente de venta
                </label>
                <select
                  value={invoice.agent_id ?? ''}
                  onChange={e => canEdit ? agentMut.mutate(e.target.value === '' ? null : e.target.value) : alertNoEditAccess()}
                  disabled={agentMut.isPending || !canEdit}
                  className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15 transition-colors disabled:opacity-60"
                >
                  <option value="">— Sin agente —</option>
                  {commissionAgents.map(a => (
                    <option key={a.id} value={a.id}>
                      {a.name}{a.commission_rate != null ? ` (${a.commission_rate}%)` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Comisión calculada */}
              {invoice.agent && invoice.agent.commission_rate != null && (
                <div className="rounded-lg bg-indigo-50 border border-indigo-200 px-3 py-2 min-w-40">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-indigo-500 mb-0.5">
                    Comisión estimada
                  </p>
                  <p className="text-sm font-bold text-indigo-700 tabular-nums">
                    {fmt(invoice.total * invoice.agent.commission_rate / 100)}
                  </p>
                  <p className="text-[10px] text-indigo-400">
                    {invoice.agent.commission_rate}% de {fmt(invoice.total)}
                  </p>
                </div>
              )}

              {/* Confirmación de guardado */}
              {agentSaved && (
                <span className="text-xs font-medium text-emerald-600 flex items-center gap-1">
                  ✓ Agente guardado
                </span>
              )}
            </div>
        </div>
      </div>

      {/* 3 · Tabla de ítems */}
      <div className="rounded-xl border border-zinc-200 bg-white overflow-visible">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-200 bg-zinc-50/70">
              <th className="w-10 px-3 py-2.5 text-left text-[11px] font-semibold text-zinc-400 uppercase tracking-wide">#</th>
              <th className="w-24 px-3 py-2.5 text-left text-[11px] font-semibold text-zinc-400 uppercase tracking-wide">Ref.</th>
              <th className="px-3 py-2.5 text-left text-[11px] font-semibold text-zinc-400 uppercase tracking-wide">Descripción</th>
              <th className="w-32 px-2 py-2.5 text-center text-[11px] font-semibold text-zinc-400 uppercase tracking-wide">Cant.</th>
              <th className="w-28 px-2 py-2.5 text-right text-[11px] font-semibold text-zinc-400 uppercase tracking-wide">Precio unit.</th>
              <th className="w-16 px-2 py-2.5 text-center text-[11px] font-semibold text-zinc-400 uppercase tracking-wide">Desc%</th>
              <th className="w-20 px-2 py-2.5 text-center text-[11px] font-semibold text-zinc-400 uppercase tracking-wide">IVA</th>
              <th className="w-24 px-3 py-2.5 text-right text-[11px] font-semibold text-zinc-400 uppercase tracking-wide">Total</th>
              <th className="w-9 px-2 py-2.5"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">

            {/* Empty state */}
            {items.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-10 text-center text-sm text-zinc-400">
                  Esta factura no tiene productos registrados
                </td>
              </tr>
            )}

            {/* Item rows — solo lectura */}
            {items.map((item, idx) => (
              <tr key={`${item.product_id}-${idx}`} className="hover:bg-zinc-50/50 transition-colors">
                <td className="px-3 py-2 text-xs text-zinc-400 tabular-nums">{idx + 1}</td>
                <td className="px-3 py-2 text-xs font-mono text-zinc-500">{item.sku ?? '—'}</td>
                <td className="px-3 py-2 text-sm font-medium text-zinc-900">{item.product_name}</td>
                <td className="px-2 py-2 text-center text-sm text-zinc-700">{item.quantity}</td>
                <td className="px-2 py-2 text-right text-sm text-zinc-700">{fmt(item.unit_price)}</td>
                <td className="px-2 py-2 text-center text-sm text-zinc-500">{item.discount > 0 ? `${item.discount}%` : '—'}</td>
                <td className="px-2 py-2 text-center text-xs text-zinc-500">{(item.tax_rate * 100).toFixed(0)}%</td>
                <td className="px-3 py-2 text-right text-sm font-semibold text-zinc-900">{fmt(item.total)}</td>
                <td className="px-2 py-1.5"></td>
              </tr>
            ))}

          </tbody>
        </table>
      </div>

      {/* 3b · Advertencia umbral comprador */}
      {totals.total > buyerThreshold && !invoice.customer_id && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          Esta venta supera <strong>{fmt(buyerThreshold)}</strong>. La DIAN requiere identificar al comprador para documentos válidos.
        </div>
      )}

      {/* 4 · Notas + Totales */}
      <div className="grid grid-cols-[1fr_300px] gap-4 items-start">
        <div>
          <label className="block text-xs font-medium text-zinc-500 mb-1.5">Notas / observaciones</label>
          <textarea value={invoice.notes ?? ''} readOnly rows={4}
            className={`${inputRoCls} resize-none`} />
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4 space-y-2">
          <div className="flex justify-between text-sm text-zinc-600">
            <span>Subtotal</span><span>{fmt(totals.subtotal)}</span>
          </div>
          <div className="flex justify-between text-sm text-zinc-600">
            <span>IVA</span><span>{fmt(totals.tax)}</span>
          </div>
          <div className="flex justify-between text-base font-bold text-zinc-900 pt-2 border-t border-zinc-200">
            <span>Total</span><span>{fmt(totals.total)}</span>
          </div>
        </div>
      </div>

      {/* 5 · Acciones */}
      <div className="flex items-center justify-end gap-3">
        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 flex-1">
            <AlertCircle className="h-4 w-4 shrink-0" /><span>{error}</span>
          </div>
        )}
        <button onClick={() => router.push('/sales')}
          className="rounded-xl border border-zinc-200 px-5 py-2.5 text-sm font-medium text-zinc-600 hover:bg-zinc-50 transition-colors">
          Volver
        </button>
      </div>

      {/* Visor de documento */}
      {docData && (
        <DocumentViewer
          open={showDoc}
          onClose={() => { setShowDoc(false); setAutoPrint(false) }}
          doc={docData}
          autoPrint={autoPrint}
        />
      )}

      {/* Modal: confirmar anulación de factura/ticket */}
      <Dialog open={confirmVoid} onOpenChange={(open) => { if (!open) { setConfirmVoid(false); setVoidReason('') } }}>
        <DialogContent className="sm:max-w-[480px] rounded-2xl shadow-xl border-zinc-100">
          <DialogTitle className="text-base font-semibold text-zinc-900">
            Anular {isTicket ? 'ticket' : 'factura'} {invoice.invoice_number}
          </DialogTitle>
          <div className="space-y-3 pt-1">
            <p className="text-sm text-zinc-600">
              Esta acción revertirá el stock de los productos vendidos y el comprobante
              contable que esta {isTicket ? 'venta' : 'factura'} había generado. El documento
              no se borra: queda marcado como anulado, con el motivo que escribas abajo, para
              que quede el rastro de qué pasó.
            </p>
            <div>
              <label className="block text-xs font-medium text-zinc-500 mb-1">Motivo de la anulación</label>
              <textarea
                value={voidReason}
                onChange={e => setVoidReason(e.target.value)}
                rows={3}
                placeholder="Ej.: Factura duplicada, error en el cliente, venta de prueba..."
                className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-red-400 focus:outline-none focus:ring-2 focus:ring-red-400/15 transition-colors"
              />
            </div>
            {error && (
              <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" /><span>{error}</span>
              </div>
            )}
            <div className="flex items-center justify-end gap-2 pt-1">
              <button onClick={() => { setConfirmVoid(false); setVoidReason('') }}
                className="rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-50 transition-colors">
                Cancelar
              </button>
              <button onClick={() => voidMut.mutate()} disabled={voidMut.isPending}
                className="flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50 transition-colors">
                {voidMut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Sí, anular {isTicket ? 'ticket' : 'factura'}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal: confirmar anulación de Nota Crédito/Débito */}
      <Dialog open={!!voidingNote} onOpenChange={(open) => { if (!open) { setVoidingNote(null); setVoidNoteReason('') } }}>
        <DialogContent className="sm:max-w-[480px] rounded-2xl shadow-xl border-zinc-100">
          <DialogTitle className="text-base font-semibold text-zinc-900">
            Anular {voidingNote?.type === 'credit' ? 'Nota Crédito' : 'Nota Débito'} {voidingNote?.note_number}
          </DialogTitle>
          <div className="space-y-3 pt-1">
            <p className="text-sm text-zinc-600">
              Esto revierte el ajuste que esta nota había hecho al saldo de la factura
              {voidingNote?.type === 'credit' && voidingNote && ['return', 'cancellation', 'defective'].includes(voidingNote.reason)
                ? ' y el stock que había devuelto al inventario.'
                : '.'}
              {' '}La nota no se borra: queda marcada como anulada.
            </p>
            <div>
              <label className="block text-xs font-medium text-zinc-500 mb-1">Motivo de la anulación</label>
              <textarea
                value={voidNoteReason}
                onChange={e => setVoidNoteReason(e.target.value)}
                rows={3}
                placeholder="Ej.: Nota creada por error, duplicada..."
                className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-red-400 focus:outline-none focus:ring-2 focus:ring-red-400/15 transition-colors"
              />
            </div>
            {error && (
              <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" /><span>{error}</span>
              </div>
            )}
            <div className="flex items-center justify-end gap-2 pt-1">
              <button onClick={() => { setVoidingNote(null); setVoidNoteReason('') }}
                className="rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-50 transition-colors">
                Cancelar
              </button>
              <button onClick={() => voidingNote && voidNoteMut.mutate(voidingNote.id)} disabled={voidNoteMut.isPending}
                className="flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50 transition-colors">
                {voidNoteMut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Sí, anular nota
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal: Nota Crédito / Débito */}
      <Dialog open={!!noteType} onOpenChange={(open) => !open && setNoteType(null)}>
        <DialogContent className="sm:max-w-[680px] p-0 rounded-2xl shadow-xl border-zinc-100 overflow-hidden">
          <DialogTitle className="sr-only">
            {noteType === 'credit' ? 'Crear Nota Crédito' : 'Crear Nota Débito'}
          </DialogTitle>
          {noteType && (
            <CreditDebitNoteForm
              invoice={invoice}
              invoiceItems={invoiceItems.map(ii => ({
                id: ii.id ?? '', note_id: '', product_id: ii.product_id ?? null,
                product_name: ii.product_name, sku: ii.sku ?? null,
                quantity: Number(ii.quantity), unit_price: Number(ii.unit_price),
                discount: Number(ii.discount), tax_rate: Number(ii.tax_rate),
                subtotal: Number(ii.subtotal), tax: Number(ii.tax), total: Number(ii.total),
              }))}
              noteType={noteType}
              companyId={activeCompanyId!}
              onClose={() => setNoteType(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Visor nota crédito/débito */}
      {viewingNote && (
        <DocumentViewer
          open={!!viewingNote}
          onClose={() => setViewingNoteId(null)}
          doc={{
            id:                  viewingNote.id,
            type:                viewingNote.type === 'credit' ? 'credit_note' : 'debit_note',
            number:              viewingNote.note_number,
            issue_date:          viewingNote.issue_date,
            status:              viewingNote.status,
            subtotal:            Number(viewingNote.subtotal),
            tax:                 Number(viewingNote.tax),
            total:               Number(viewingNote.total),
            notes:               viewingNote.notes,
            referenced_invoice:  invoice.invoice_number,
            note_reason:         viewingNote.reason,
            is_tax_responsible:  ivaMode,
            fe_software_id:      company?.fe_software_id ?? null,
            fe_test_mode:        company?.fe_test_mode ?? true,
            // Fase G: CUDE + QR -- mismo patrón que cufe/fe_generated_at en
            // el visor de la factura, arriba.
            cude:                viewingNote.cude             ?? null,
            fe_generated_at:     viewingNote.fe_generated_at  ?? null,
            // Fase E: estado del envío a la DIAN -- mismo patrón que la factura, arriba.
            fe_xml_signed:       viewingNote.fe_xml_signed    ?? null,
            fe_track_id:         viewingNote.fe_track_id      ?? null,
            fe_dian_status:      viewingNote.fe_dian_status   ?? null,
            fe_sent_at:          viewingNote.fe_sent_at       ?? null,
            fe_dian_response:    viewingNote.fe_dian_response ?? null,
            company: company ? { ...company, dian_resolution: company.dian_resolution ?? null } : null,
            customer: invoice.customer ? {
              name:       invoice.customer.name,
              doc_type:   invoice.customer.doc_type ?? null,
              doc_number: invoice.customer.doc_number ?? null,
              email:      invoice.customer.email ?? null,
              phone:      invoice.customer.phone ?? null,
              address:    invoice.customer.address ?? null,
              city:       invoice.customer.city ?? null,
            } : null,
            items: noteItems.map(ni => ({
              product_name: ni.product_name,
              sku:          ni.sku,
              quantity:     Number(ni.quantity),
              unit_price:   Number(ni.unit_price),
              discount:     Number(ni.discount),
              tax_rate:     Number(ni.tax_rate),
              subtotal:     Number(ni.subtotal),
              tax:          Number(ni.tax),
              total:        Number(ni.total),
            })),
          }}
        />
      )}
    </div>
  )
}
