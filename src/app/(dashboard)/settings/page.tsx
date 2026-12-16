'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Plus, Pencil, Trash2, Check, X, Building2,
  ShieldCheck, Zap, AlertTriangle, AlertCircle, Settings2,
  Upload, Image as ImageIcon, Star, CreditCard,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { DOC_TYPES } from '@/modules/customers/schemas'
import {
  usePaymentMethods, createPaymentMethod, updatePaymentMethod, deletePaymentMethod,
  type PaymentMethod,
} from '@/modules/sales/queries'
import {
  useCompany, updateCompany, isIvaResponsible, getDianAlerts, useFeStatus,
  uploadCertificate,
  useCompanyBankAccounts, createCompanyBankAccount,
  deleteCompanyBankAccount, setCompanyBankAccountPrimary,
  type CompanyProfileUpdate, type CompanyBankAccount,
} from '@/modules/company/queries'
import { useCompanyStore } from '@/store/useCompanyStore'
import { AppearanceTab } from '@/modules/settings/appearance-tab'
import { UsersTable } from '@/modules/team'
import { RolesPermissionsPanel } from '@/modules/roles/components/roles-permissions-panel'
import { SettingsAccordion } from '@/components/settings/settings-accordion'
import { SubscriptionSection } from '@/components/settings/subscription-section'

// ─── Constantes ────────────────────────────────────────────────────────────

const TYPE_LABELS: Record<string, string> = {
  cash: 'Efectivo', transfer: 'Transferencia', card: 'Tarjeta',
  check: 'Cheque', other: 'Otro',
}

const FISCAL_LABELS: Record<string, string> = {
  iva:               'Responsable de IVA',
  no_iva:            'No Responsable de IVA',
  gran_contribuyente: 'Gran Contribuyente',
}

const inputCls =
  'rounded-lg border border-[var(--glass-border)] bg-[var(--glass)] px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 transition-colors'
const fieldCls = 'w-full ' + inputCls
const lbl = 'block text-xs font-medium text-muted-foreground mb-1.5'

// ─── Fila editable de medio de pago ────────────────────────────────────────

function PaymentMethodRow({
  method, companyId, onDone,
}: { method?: PaymentMethod; companyId: string; onDone: () => void }) {
  const queryClient = useQueryClient()
  const [name, setName] = useState(method?.name ?? '')
  const [type, setType] = useState<string>(method?.type ?? 'cash')
  const [error, setError] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: () => {
      if (!name.trim()) { setError('El nombre es requerido'); return Promise.reject() }
      if (method) return updatePaymentMethod(method.id, { name: name.trim(), type })
      return createPaymentMethod({ company_id: companyId, name: name.trim(), type })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payment_methods', companyId] })
      onDone()
    },
    onError: (e: Error) => setError(e?.message ?? 'Error'),
  })

  return (
    <div className="flex items-center gap-2 p-3 rounded-xl glass-surface border border-primary/20">
      <input type="text" value={name} onChange={e => setName(e.target.value)}
        onKeyDown={e => e.key === 'Enter' && mutation.mutate()}
        placeholder="Ej. Efectivo, Nequi, Daviplata..."
        className={`${inputCls} flex-1`} autoFocus />
      <select value={type} onChange={e => setType(e.target.value)} className={inputCls}>
        {Object.entries(TYPE_LABELS).map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
      <button onClick={() => mutation.mutate()} disabled={mutation.isPending}
        className="rounded-lg p-2 text-green-600 hover:bg-green-500/10 transition-colors disabled:opacity-40">
        <Check className="h-4 w-4" />
      </button>
      <button onClick={onDone} className="rounded-lg p-2 text-muted-foreground hover:bg-[var(--glass)] transition-colors">
        <X className="h-4 w-4" />
      </button>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  )
}

// ─── Badge de estado DIAN ──────────────────────────────────────────────────

function DianRangeBadge({ alert }: { alert: 'warning' | 'critical' | null }) {
  if (!alert) return <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-green-500/10 border border-green-500/20 text-green-700"><Check className="h-3 w-3" />Vigente</span>
  if (alert === 'warning') return <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-amber-500/10 border border-amber-500/20 text-amber-700"><AlertTriangle className="h-3 w-3" />Por agotar</span>
  return <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-red-500/10 border border-red-500/20 text-red-700"><AlertCircle className="h-3 w-3" />Crítico</span>
}

function DianExpiryBadge({ alert }: { alert: 'warning' | 'expired' | null }) {
  if (!alert) return <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-green-500/10 border border-green-500/20 text-green-700"><Check className="h-3 w-3" />Vigente</span>
  if (alert === 'warning') return <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-amber-500/10 border border-amber-500/20 text-amber-700"><AlertTriangle className="h-3 w-3" />Por vencer</span>
  return <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-red-500/10 border border-red-500/20 text-red-700"><AlertCircle className="h-3 w-3" />Vencida</span>
}

function DianCertBadge({ alert, configured }: { alert: 'warning' | 'expired' | null; configured: boolean }) {
  if (!configured) return <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-[var(--glass)] border border-[var(--glass-border)] text-muted-foreground"><Settings2 className="h-3 w-3" />Sin certificado</span>
  if (!alert) return <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-green-500/10 border border-green-500/20 text-green-700"><Check className="h-3 w-3" />Vigente</span>
  if (alert === 'warning') return <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-amber-500/10 border border-amber-500/20 text-amber-700"><AlertTriangle className="h-3 w-3" />Por vencer</span>
  return <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-red-500/10 border border-red-500/20 text-red-700"><AlertCircle className="h-3 w-3" />Vencido</span>
}

function FEBadge({ configured, testMode }: { configured: boolean; testMode: boolean }) {
  if (!configured) return <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-[var(--glass)] border border-[var(--glass-border)] text-muted-foreground"><Settings2 className="h-3 w-3" />Sin configurar</span>
  if (testMode)    return <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-amber-500/10 border border-amber-500/20 text-amber-700"><Zap className="h-3 w-3" />Habilitación</span>
  return <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-green-500/10 border border-green-500/20 text-green-700"><ShieldCheck className="h-3 w-3" />Producción</span>
}

// ─── Página principal ──────────────────────────────────────────────────────

export default function SettingsPage() {
  const router = useRouter()
  const { activeCompanyId } = useCompanyStore()
  const queryClient = useQueryClient()

  const [addingNew, setAddingNew]           = useState(false)
  const [editingId, setEditingId]           = useState<string | null>(null)
  const [editingCompany, setEditingCompany] = useState(false)
  const [editingDian, setEditingDian]       = useState(false)
  const [editingFE, setEditingFE]           = useState(false)
  const [editingThreshold, setEditingThreshold] = useState(false)
  const [editingIca, setEditingIca]             = useState(false)
  const [editingPayroll, setEditingPayroll]     = useState(false)
  const [editingLogo, setEditingLogo]           = useState(false)
  const [editingPrint, setEditingPrint]         = useState(false)
  const [editingCosteo, setEditingCosteo]       = useState(false)
  const [activeGroup, setActiveGroup]           = useState('Empresa')
  const [companyForm, setCompanyForm]       = useState<CompanyProfileUpdate>({})
  const [companyError, setCompanyError]     = useState<string | null>(null)

  // Logo upload state
  const [logoFile, setLogoFile]         = useState<File | null>(null)
  const [logoPreview, setLogoPreview]   = useState<string | null>(null)
  const [logoUploading, setLogoUploading] = useState(false)
  const [logoError, setLogoError]       = useState<string | null>(null)

  // Certificado digital de firma (Fase D)
  const [editingCert, setEditingCert]   = useState(false)
  const [certFile, setCertFile]         = useState<File | null>(null)
  const [certPassword, setCertPassword] = useState('')
  const [certUploading, setCertUploading] = useState(false)
  const [certError, setCertError]       = useState<string | null>(null)
  const logoInputRef                    = useRef<HTMLInputElement>(null)

  // Bank accounts state
  const [addingBank, setAddingBank]     = useState(false)
  const [bankForm, setBankForm]         = useState({
    bank_name: '', account_type: 'ahorros', account_number: '',
    account_holder: '', is_primary: false, is_active: true,
  })
  const [bankError, setBankError]       = useState<string | null>(null)

  useEffect(() => {
    if (!activeCompanyId) router.replace('/select-company')
  }, [activeCompanyId, router])

  // Al volver de la pasarela de pago (?payment=success|cancelled), abrir Suscripción.
  // Corre después del efecto de SubscriptionSection (hijo), que lee el mismo parámetro.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const payment = params.get('payment')
    if (payment === 'success' || payment === 'cancelled') {
      setActiveGroup('Suscripción')
      params.delete('payment')
      const qs = params.toString()
      window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''))
    }
  }, [])

  const { data: company, isLoading: loadingCompany } = useCompany(activeCompanyId)
  const { data: paymentMethods = [], isLoading } = usePaymentMethods(activeCompanyId ?? undefined)
  const { data: bankAccounts = [], isLoading: loadingBanks } = useCompanyBankAccounts(activeCompanyId)

  useEffect(() => {
    if (company) {
      setCompanyForm({
        name:                 company.name,
        nit:                  company.nit                  ?? '',
        legal_name:           company.legal_name           ?? '',
        address:              company.address              ?? '',
        postal_code:          company.postal_code          ?? '',
        city:                 company.city                 ?? '',
        department:           company.department           ?? '',
        phone:                company.phone                ?? '',
        email:                company.email                ?? '',
        fiscal_regime:        company.fiscal_regime        ?? 'iva',
        legal_organization_type: company.legal_organization_type ?? 'natural',
        id_doc_type:          company.id_doc_type          ?? 'NIT',
        ciiu_code:            company.ciiu_code            ?? '',
        dian_resolution:      company.dian_resolution      ?? '',
        dian_resolution_date: company.dian_resolution_date ?? '',
        dian_prefix:          company.dian_prefix          ?? '',
        dian_from_number:     company.dian_from_number     ?? undefined,
        dian_to_number:       company.dian_to_number       ?? undefined,
        dian_validity_from:   company.dian_validity_from   ?? '',
        dian_validity_to:     company.dian_validity_to     ?? '',
        fe_test_set_id:       company.fe_test_set_id       ?? '',
        fe_software_id:       company.fe_software_id       ?? '',
        fe_software_pin:      company.fe_software_pin      ?? '',
        fe_api_url:           company.fe_api_url           ?? '',
        fe_test_mode:         company.fe_test_mode         ?? true,
        fe_technical_key:     company.fe_technical_key     ?? '',
        buyer_threshold:      company.buyer_threshold      ?? 212000,
        ica_rate:             company.ica_rate             ?? 0.00414,
        smlv:                 company.smlv                 ?? 1750905,
        transport_allowance:  company.transport_allowance  ?? 249095,
        costing_method:       company.costing_method       ?? 'weighted_avg',
        invoice_footer:         company.invoice_footer         ?? '',
        quote_terms:            company.quote_terms            ?? '',
        print_paper_size:       company.print_paper_size       ?? 'carta',
        print_show_logo:        company.print_show_logo        ?? true,
        print_auto_dian_footer: company.print_auto_dian_footer ?? true,
        print_legal_lines:      company.print_legal_lines      ?? '',
      })
    }
  }, [company])

  const deleteMut   = useMutation({
    mutationFn: deletePaymentMethod,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['payment_methods', activeCompanyId] }),
  })
  const toggleActive = useMutation({
    mutationFn: ({ id, is_active }: { id: string; is_active: boolean }) =>
      updatePaymentMethod(id, { is_active }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['payment_methods', activeCompanyId] }),
  })

  // Logo upload
  function handleLogoFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 2 * 1024 * 1024) { setLogoError('El archivo no puede superar 2 MB.'); return }
    if (!file.type.startsWith('image/')) { setLogoError('Solo se aceptan imágenes (PNG, JPG, WebP).'); return }
    setLogoFile(file)
    setLogoError(null)
    const reader = new FileReader()
    reader.onload = ev => setLogoPreview(ev.target?.result as string)
    reader.readAsDataURL(file)
  }

  async function uploadLogo() {
    if (!logoFile || !activeCompanyId) return
    setLogoUploading(true)
    setLogoError(null)
    try {
      const supabase = createClient()
      const ext  = logoFile.name.split('.').pop()
      const path = `${activeCompanyId}/logo.${ext}`
      const { error: upErr } = await supabase.storage
        .from('company-assets')
        .upload(path, logoFile, { upsert: true, contentType: logoFile.type })
      if (upErr) throw new Error(upErr.message)
      const { data: { publicUrl } } = supabase.storage
        .from('company-assets')
        .getPublicUrl(path)
      await updateCompany(activeCompanyId, { logo_url: publicUrl })
      queryClient.invalidateQueries({ queryKey: ['company', activeCompanyId] })
      setLogoFile(null)
      setLogoPreview(null)
      setEditingLogo(false)
    } catch (e: unknown) {
      setLogoError(e instanceof Error ? e.message : 'Error al subir el logo')
    } finally {
      setLogoUploading(false)
    }
  }

  // Certificado digital de firma (Fase D, claude/plan-accion-facturacion-dian.md)
  function handleCertFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    if (!/\.(p12|pfx)$/i.test(file.name)) { setCertError('El archivo debe ser .p12 o .pfx.'); return }
    if (file.size > 5 * 1024 * 1024) { setCertError('El archivo no puede superar 5 MB.'); return }
    setCertFile(file)
    setCertError(null)
  }

  async function uploadCert() {
    if (!activeCompanyId || certUploading) return
    // Validación básica antes de intentar cargar nada (Deisy, 5 nov 2026):
    // no llamar al servidor si falta el archivo o la contraseña viene vacía.
    if (!certFile) { setCertError('Selecciona el archivo del certificado (.p12/.pfx).'); return }
    if (!certPassword) { setCertError('La contraseña del certificado no puede estar vacía.'); return }
    setCertUploading(true)
    setCertError(null)
    try {
      const fileBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          const result = reader.result as string
          resolve(result.split(',')[1] ?? '')
        }
        reader.onerror = () => reject(new Error('No se pudo leer el archivo del certificado'))
        reader.readAsDataURL(certFile)
      })
      // La contraseña viaja una sola vez, por HTTPS, al servidor -- este
      // componente nunca la guarda ni la reutiliza después de esta llamada.
      await uploadCertificate(activeCompanyId, { fileBase64, fileName: certFile.name, password: certPassword })
      queryClient.invalidateQueries({ queryKey: ['company', activeCompanyId] })
      setCertFile(null)
      setCertPassword('')
      setEditingCert(false)
    } catch (e: unknown) {
      // El servidor ya devuelve mensajes especificos (contraseña vacía,
      // contraseña incorrecta, archivo invalido) -- se muestran tal cual.
      setCertError(e instanceof Error ? e.message : 'Error al subir el certificado')
    } finally {
      setCertUploading(false)
    }
  }

  const saveCompany = (closeSection: () => void) => useMutation({
    mutationFn: () => updateCompany(activeCompanyId!, companyForm),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['company', activeCompanyId] })
      closeSection()
      setCompanyError(null)
    },
    onError: (e: Error) => setCompanyError(e.message),
  })

  // Un mutation único para todo — la función es la misma, cambia quién lo llama
  const companyMut = useMutation({
    mutationFn: () => updateCompany(activeCompanyId!, companyForm),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['company', activeCompanyId] })
      // 8 nov 2026: antes solo se invalidaba 'company', no 'fe-status' -- por
      // eso, al guardar el Software-PIN o la Llave Técnica en esta sección,
      // la fila PIN/Llave Técnica de abajo seguía mostrando el valor viejo
      // ("No configurado" aunque ya se hubiera guardado) hasta recargar la
      // página a mano. El dato SÍ quedaba bien guardado -- era solo la
      // pantalla la que no se refrescaba sola.
      queryClient.invalidateQueries({ queryKey: ['fe-status', activeCompanyId] })
      setEditingCompany(false)
      setEditingDian(false)
      setEditingFE(false)
      setEditingThreshold(false)
      setEditingIca(false)
      setEditingPayroll(false)
      setEditingLogo(false)
      setEditingPrint(false)
      setCompanyError(null)
    },
    onError: (e: Error) => setCompanyError(e.message),
  })

  // Bank account mutations
  const bankCreateMut = useMutation({
    mutationFn: () => {
      if (!bankForm.bank_name.trim()) throw new Error('El banco es requerido')
      if (!bankForm.account_number.trim()) throw new Error('El número de cuenta es requerido')
      return createCompanyBankAccount(activeCompanyId!, {
        bank_name:       bankForm.bank_name.trim(),
        account_type:    bankForm.account_type,
        account_number:  bankForm.account_number.trim(),
        account_holder:  bankForm.account_holder.trim() || null,
        is_primary:      bankForm.is_primary,
        is_active:       true,
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['company_bank_accounts', activeCompanyId] })
      setAddingBank(false)
      setBankForm({ bank_name: '', account_type: 'ahorros', account_number: '', account_holder: '', is_primary: false, is_active: true })
      setBankError(null)
    },
    onError: (e: Error) => setBankError(e.message),
  })

  const bankDeleteMut = useMutation({
    mutationFn: deleteCompanyBankAccount,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['company_bank_accounts', activeCompanyId] }),
  })

  const bankPrimaryMut = useMutation({
    mutationFn: (id: string) => setCompanyBankAccountPrimary(id, activeCompanyId!),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['company_bank_accounts', activeCompanyId] }),
  })

  const cf = (field: keyof CompanyProfileUpdate) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setCompanyForm(prev => ({ ...prev, [field]: e.target.value }))

  const cfNum = (field: keyof CompanyProfileUpdate) =>
    (e: React.ChangeEvent<HTMLInputElement>) =>
      setCompanyForm(prev => ({ ...prev, [field]: e.target.value === '' ? undefined : Number(e.target.value) }))

  const cfBool = (field: keyof CompanyProfileUpdate, value: boolean) =>
    setCompanyForm(prev => ({ ...prev, [field]: value }))

  const ivaMode    = isIvaResponsible(company?.fiscal_regime)
  const { rangeAlert, expiryAlert, certAlert } = getDianAlerts(company)
  // Fase C (claude/plan-accion-facturacion-dian.md): getDianAlerts() ya no
  // puede confirmar la Llave Técnica (no llega al cliente desde la Fase A),
  // así que el estado real "FE configurada" se pregunta al servidor.
  const { data: feStatus } = useFeStatus(company?.id)
  const feConfigured = feStatus?.configured ?? false

  // El título de cada sección lo provee el acordeón (SettingsAccordion); aquí
  // solo mostramos la descripción + badge + acciones para no repetir el nombre.
  const SectionHeader = ({ sub, editing, onEdit, onSave, onCancel, badge }: {
    title?: string; sub: string; editing: boolean
    onEdit: () => void; onSave: () => void; onCancel: () => void
    badge?: React.ReactNode
  }) => (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2 min-w-0">
        <p className="text-sm text-muted-foreground">{sub}</p>
        {badge}
      </div>
      {!editing ? (
        <button onClick={onEdit}
          className="flex items-center gap-1.5 rounded-lg border border-[var(--glass-border)] px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-[var(--glass)] transition-colors">
          <Pencil className="h-3.5 w-3.5" />Editar
        </button>
      ) : (
        <div className="flex items-center gap-2">
          <button onClick={onCancel}
            className="rounded-lg border border-[var(--glass-border)] px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-[var(--glass)] transition-colors">
            Cancelar
          </button>
          <button onClick={onSave} disabled={companyMut.isPending}
            className="rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors">
            {companyMut.isPending ? 'Guardando...' : 'Guardar'}
          </button>
        </div>
      )}
    </div>
  )

  const NAV_GROUPS = [
    { label: 'Empresa', items: [
      { id: 'empresa',     label: 'Perfil' },
      { id: 'logo',        label: 'Logo y documentos' },
      { id: 'bancos',      label: 'Cuentas bancarias' },
    ]},
    { label: 'Fiscal', items: [
      { id: 'dian',        label: 'Resolución DIAN' },
      { id: 'fe',          label: 'Facturación Electrónica' },
      { id: 'ica',         label: 'ICA municipal' },
      { id: 'umbrales',    label: 'Umbrales' },
    ]},
    { label: 'Equipo', items: [
      { id: 'usuarios',    label: 'Usuarios y roles' },
      { id: 'nomina',      label: 'Valores de nómina' },
    ]},
    { label: 'Documentos', items: [
      { id: 'impresion',   label: 'Formatos de impresión' },
      { id: 'medios_pago', label: 'Medios de pago' },
    ]},
    { label: 'Inventario', items: [
      { id: 'costeo',      label: 'Costeo de compras' },
    ]},
    { label: 'Suscripción', items: [
      { id: 'suscripcion', label: 'Plan y pagos' },
    ]},
    { label: 'Personalización', items: [
      { id: 'apariencia',  label: 'Apariencia' },
    ]},
  ]

  return (
    <div>
      <div className="flex gap-8 items-start">

        {/* ── Navegación lateral ─────────────────────────────────────── */}
        <nav className="w-48 shrink-0 sticky top-6 rounded-xl border border-[var(--glass-border)] glass-surface p-3 space-y-1">
          {NAV_GROUPS.map(group => (
            <button
              key={group.label}
              onClick={() => setActiveGroup(group.label)}
              className={`w-full text-left px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                activeGroup === group.label
                  ? 'bg-primary/10 text-primary font-semibold'
                  : 'text-muted-foreground hover:bg-[var(--glass-hover)] hover:text-foreground'
              }`}
            >
              {group.label}
            </button>
          ))}
        </nav>

        {/* ── Contenido ──────────────────────────────────────────────── */}
        <div className="flex-1 min-w-0">

      {/* ══ 1. Perfil de empresa ══════════════════════════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Empresa' ? ' hidden' : ''}`}>
        <SettingsAccordion title="Perfil" defaultOpen>
        <SectionHeader
          title="Perfil de empresa" sub="Datos que aparecen en documentos y facturas."
          editing={editingCompany}
          onEdit={() => setEditingCompany(true)}
          onSave={() => companyMut.mutate()}
          onCancel={() => { setEditingCompany(false); setCompanyError(null) }}
        />

        {loadingCompany ? (
          <div className="h-40 animate-pulse rounded-xl bg-[var(--glass-hover)]" />
        ) : editingCompany ? (
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-5 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div><label className={lbl}>Nombre comercial</label>
                <input value={companyForm.name ?? ''} onChange={cf('name')} className={fieldCls} placeholder="Mi Empresa S.A.S." /></div>
              <div><label className={lbl}>NIT</label>
                <input value={companyForm.nit ?? ''} onChange={cf('nit')} className={fieldCls} placeholder="900123456-7" /></div>
            </div>
            <div>
              <label className={lbl}>
                Tipo de documento del Emisor
                <span className="text-muted-foreground font-normal ml-1">(como figura ante la DIAN)</span>
              </label>
              <select value={companyForm.id_doc_type ?? 'NIT'} onChange={cf('id_doc_type')} className={fieldCls}>
                {DOC_TYPES.map(dt => (
                  <option key={dt.value} value={dt.value}>{dt.value} — {dt.label}</option>
                ))}
              </select>
              {companyForm.id_doc_type !== 'NIT' && (
                <p className="text-xs text-muted-foreground mt-1">
                  Este tipo de documento no usa dígito de verificación -- el campo NIT de arriba debe tener solo el número, sin guion.
                </p>
              )}
            </div>
            <div><label className={lbl}>Razón social</label>
              <input value={companyForm.legal_name ?? ''} onChange={cf('legal_name')} className={fieldCls} placeholder="Mi Empresa S.A.S." /></div>
            <div><label className={lbl}>Dirección</label>
              <input value={companyForm.address ?? ''} onChange={cf('address')} className={fieldCls} placeholder="Calle 10 # 5-30" /></div>
            <div><label className={lbl}>Código postal</label>
              <input value={companyForm.postal_code ?? ''} onChange={cf('postal_code')} className={fieldCls} placeholder="050001" maxLength={6} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className={lbl}>Ciudad</label>
                <input value={companyForm.city ?? ''} onChange={cf('city')} className={fieldCls} placeholder="Medellín" /></div>
              <div><label className={lbl}>Departamento</label>
                <input value={companyForm.department ?? ''} onChange={cf('department')} className={fieldCls} placeholder="Antioquia" /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className={lbl}>Teléfono</label>
                <input value={companyForm.phone ?? ''} onChange={cf('phone')} className={fieldCls} placeholder="+57 604 123 4567" /></div>
              <div><label className={lbl}>Email</label>
                <input value={companyForm.email ?? ''} onChange={cf('email')} type="email" className={fieldCls} placeholder="info@miempresa.com" /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={lbl}>Régimen fiscal</label>
                <select value={companyForm.fiscal_regime ?? 'iva'} onChange={cf('fiscal_regime')} className={fieldCls}>
                  <option value="iva">Responsable de IVA</option>
                  <option value="no_iva">No Responsable de IVA</option>
                  <option value="gran_contribuyente">Gran Contribuyente</option>
                </select>
              </div>
              <div>
                <label className={lbl}>
                  Tipo de organización
                  <span className="text-muted-foreground font-normal ml-1">(para la DIAN)</span>
                </label>
                <select value={companyForm.legal_organization_type ?? 'natural'} onChange={cf('legal_organization_type')} className={fieldCls}>
                  <option value="natural">Persona Natural</option>
                  <option value="juridica">Persona Jurídica</option>
                </select>
              </div>
              <div>
                <label className={lbl}>
                  Cód. Actividad Económica (CIIU)
                  <span className="text-muted-foreground font-normal ml-1">(opcional)</span>
                </label>
                <input value={companyForm.ciiu_code ?? ''} onChange={cf('ciiu_code')}
                  className={fieldCls} placeholder="Ej. 4711" maxLength={10} />
              </div>
            </div>
            {companyError && <p className="text-xs text-[var(--danger)] bg-[var(--danger-bg)] border border-[var(--danger-border)] rounded-lg px-3 py-2">{companyError}</p>}
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--glass-border)] glass-surface p-5">
            {company ? (
              <div className="space-y-3">
                <div className="flex items-start gap-3">
                  <div className="h-10 w-10 rounded-xl bg-primary/20 flex items-center justify-center shrink-0">
                    <Building2 className="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <p className="font-semibold text-foreground">{company.name}</p>
                    {company.legal_name && company.legal_name !== company.name && (
                      <p className="text-xs text-muted-foreground">{company.legal_name}</p>
                    )}
                    {company.nit && <p className="text-xs text-muted-foreground mt-0.5">NIT: <span className="font-mono">{company.nit}</span></p>}
                    {company.id_doc_type && company.id_doc_type !== 'NIT' && <p className="text-xs text-muted-foreground mt-0.5">Tipo doc.: <span className="font-mono">{company.id_doc_type}</span></p>}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm border-t border-[var(--glass-border)]/50 pt-3">
                  {company.address && (<div><p className="text-xs text-muted-foreground">Dirección</p><p className="text-foreground">{company.address}</p></div>)}
                  {company.postal_code && (<div><p className="text-xs text-muted-foreground">Código postal</p><p className="text-foreground font-mono">{company.postal_code}</p></div>)}
                  {(company.city || company.department) && (<div><p className="text-xs text-muted-foreground">Ciudad</p><p className="text-foreground">{[company.city, company.department].filter(Boolean).join(', ')}</p></div>)}
                  {company.phone && (<div><p className="text-xs text-muted-foreground">Teléfono</p><p className="text-foreground">{company.phone}</p></div>)}
                  {company.email && (<div><p className="text-xs text-muted-foreground">Email</p><p className="text-foreground">{company.email}</p></div>)}
                  <div><p className="text-xs text-muted-foreground">Régimen fiscal</p><p className="text-foreground">{FISCAL_LABELS[company.fiscal_regime] ?? company.fiscal_regime}</p></div>
                  {company.ciiu_code && (<div><p className="text-xs text-muted-foreground">CIIU</p><p className="text-foreground font-mono">{company.ciiu_code}</p></div>)}
                </div>
                {!company.nit && (
                  <p className="text-xs text-[var(--warning)] bg-[var(--warning-bg)] rounded-lg px-3 py-2 border border-[var(--warning-border)]">
                    Completa el perfil para que tus datos aparezcan en los documentos.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground text-center py-4">No se pudo cargar el perfil.</p>
            )}
          </div>
        )}
        </SettingsAccordion>
      </section>

      {/* ══ 2. Resolución DIAN ═══════════════════════════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Fiscal' ? ' hidden' : ''}`}>
        <SettingsAccordion title="Resolución DIAN" defaultOpen>
        <SectionHeader
          title="Resolución DIAN"
          sub="Rango de numeración autorizado y vigencia. Aplica para todos los regímenes que emitan facturas."
          editing={editingDian}
          onEdit={() => setEditingDian(true)}
          onSave={() => companyMut.mutate()}
          onCancel={() => { setEditingDian(false); setCompanyError(null) }}
          badge={
            company?.dian_resolution ? (
              <div className="flex items-center gap-1.5">
                <DianRangeBadge alert={rangeAlert} />
                <DianExpiryBadge alert={expiryAlert} />
              </div>
            ) : undefined
          }
        />

        {editingDian ? (
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-5 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div><label className={lbl}>Número de resolución</label>
                <input value={companyForm.dian_resolution ?? ''} onChange={cf('dian_resolution')}
                  className={fieldCls} placeholder="Ej. 18764000999271" /></div>
              <div><label className={lbl}>Fecha de la resolución</label>
                <input type="date" value={companyForm.dian_resolution_date ?? ''} onChange={cf('dian_resolution_date')} className={fieldCls} /></div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div><label className={lbl}>Prefijo autorizado</label>
                <input value={companyForm.dian_prefix ?? ''} onChange={cf('dian_prefix')}
                  className={fieldCls} placeholder="FV" maxLength={10} /></div>
              <div><label className={lbl}>Desde #</label>
                <input type="number" min={1} value={companyForm.dian_from_number ?? ''} onChange={cfNum('dian_from_number')} className={fieldCls} placeholder="1" /></div>
              <div><label className={lbl}>Hasta #</label>
                <input type="number" min={1} value={companyForm.dian_to_number ?? ''} onChange={cfNum('dian_to_number')} className={fieldCls} placeholder="1000" /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className={lbl}>Vigencia desde</label>
                <input type="date" value={companyForm.dian_validity_from ?? ''} onChange={cf('dian_validity_from')} className={fieldCls} /></div>
              <div><label className={lbl}>Vigencia hasta</label>
                <input type="date" value={companyForm.dian_validity_to ?? ''} onChange={cf('dian_validity_to')} className={fieldCls} /></div>
            </div>
            <div>
              <label className={lbl}>Identificador del set de pruebas (TestSetId — DIAN)</label>
              <input value={companyForm.fe_test_set_id ?? ''} onChange={cf('fe_test_set_id')}
                className={fieldCls} placeholder="Ej. a7c0170f-4a2c-4f9c-bbd8-e6d07a..." />
              <p className="text-xs text-muted-foreground mt-1">
                El código que la DIAN entrega al registrar el modo de operación &quot;Desarrollo propio&quot;. Se usa al enviar el set de pruebas (Habilitación) al servicio web de la DIAN desde el botón &quot;Enviar a la DIAN&quot; de cada factura.
              </p>
            </div>
            {companyError && <p className="text-xs text-[var(--danger)] bg-[var(--danger-bg)] border border-[var(--danger-border)] rounded-lg px-3 py-2">{companyError}</p>}
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--glass-border)] glass-surface p-5">
            {company?.dian_resolution ? (
              <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
                <div><p className="text-xs text-muted-foreground">Resolución</p><p className="font-mono text-foreground">{company.dian_resolution}</p></div>
                {company.dian_resolution_date && <div><p className="text-xs text-muted-foreground">Fecha resolución</p><p className="text-foreground">{new Date(company.dian_resolution_date + 'T12:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: 'long', year: 'numeric' })}</p></div>}
                {company.dian_prefix && <div><p className="text-xs text-muted-foreground">Prefijo</p><p className="font-mono text-foreground">{company.dian_prefix}</p></div>}
                {(company.dian_from_number || company.dian_to_number) && (
                  <div><p className="text-xs text-muted-foreground">Rango autorizado</p>
                    <p className="font-mono text-foreground">{company.dian_from_number?.toLocaleString()} — {company.dian_to_number?.toLocaleString()}</p>
                  </div>
                )}
                {company.dian_validity_from && <div><p className="text-xs text-muted-foreground">Vigencia desde</p><p className="text-foreground">{new Date(company.dian_validity_from + 'T12:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' })}</p></div>}
                {company.dian_validity_to && <div><p className="text-xs text-muted-foreground">Vigencia hasta</p><p className="text-foreground">{new Date(company.dian_validity_to + 'T12:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' })}</p></div>}
                {company.fe_test_set_id && <div className="col-span-2"><p className="text-xs text-muted-foreground">Set de pruebas (TestSetId)</p><p className="font-mono text-foreground break-all">{company.fe_test_set_id}</p></div>}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground text-center py-3">No hay resolución configurada. Haz clic en Editar para agregarla.</p>
            )}
          </div>
        )}
        </SettingsAccordion>
      </section>

      {/* ══ 3. Facturación Electrónica ═══════════════════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Fiscal' ? ' hidden' : ''}`}>
        <SettingsAccordion title="Facturación Electrónica">
          <SectionHeader
            title="Facturación Electrónica"
            sub="Credenciales de facturación electrónica (desarrollo propio) autorizado por la DIAN para emitir facturas."
            editing={editingFE}
            onEdit={() => setEditingFE(true)}
            onSave={() => companyMut.mutate()}
            onCancel={() => { setEditingFE(false); setCompanyError(null) }}
            badge={<FEBadge configured={feConfigured} testMode={company?.fe_test_mode ?? true} />}
          />

          {editingFE ? (
            <div className="rounded-xl border border-primary/30 bg-primary/5 p-5 space-y-4">
              {/* Modo */}
              <div>
                <p className={lbl}>Modo de operación</p>
                <div className="flex gap-3">
                  <button type="button"
                    onClick={() => cfBool('fe_test_mode', true)}
                    className={`flex-1 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors ${companyForm.fe_test_mode ? 'border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning)]' : 'border-[var(--glass-border)] glass-surface text-muted-foreground hover:bg-[var(--glass)]'}`}>
                    🔶 Habilitación (pruebas)
                  </button>
                  <button type="button"
                    onClick={() => cfBool('fe_test_mode', false)}
                    className={`flex-1 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors ${!companyForm.fe_test_mode ? 'border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success)]' : 'border-[var(--glass-border)] glass-surface text-muted-foreground hover:bg-[var(--glass)]'}`}>
                    ✅ Producción
                  </button>
                </div>
              </div>
              <div><label className={lbl}>URL del servicio web de la DIAN</label>
                <input value={companyForm.fe_api_url ?? ''} onChange={cf('fe_api_url')}
                  className={fieldCls} placeholder="https://vpfe-hab.dian.gov.co/WcfDianCustomerServices.svc" /></div>
              {/* Seguridad (Fase A, 4 nov 2026): autoComplete="off"/"new-password" --
                  sin esto Chrome detecta "campo de texto + campo de contraseña uno
                  al lado del otro" como un formulario de login y autocompleta los
                  tres con el correo/contraseña REALES de inicio de sesión guardados
                  en el navegador. Confirmado en vivo (4 nov 2026): sin este atributo,
                  Chrome rellenaba "ID de Software" con el correo de login y "PIN del
                  Software" con la contraseña real de la cuenta -- si alguien le daba
                  Guardar sin fijarse, su contraseña real de GestForce habría quedado
                  guardada en texto plano en la columna fe_software_pin. */}
              <div className="grid grid-cols-2 gap-3">
                <div><label className={lbl}>ID de Software</label>
                  <input value={companyForm.fe_software_id ?? ''} onChange={cf('fe_software_id')}
                    className={fieldCls} autoComplete="off" /></div>
                <div><label className={lbl}>PIN del Software</label>
                  <input type="password" value={companyForm.fe_software_pin ?? ''} onChange={cf('fe_software_pin')}
                    className={fieldCls} autoComplete="new-password"
                    placeholder="Déjalo vacío para no cambiar el valor guardado" /></div>
              </div>
              <div><label className={lbl}>Llave Técnica</label>
                <input type="password" value={companyForm.fe_technical_key ?? ''} onChange={cf('fe_technical_key')}
                  className={fieldCls} autoComplete="new-password"
                  placeholder="Déjalo vacío para no cambiar el valor guardado" /></div>
              {/* Seguridad (Fase A, 4 nov 2026): el PIN y la llave tecnica ya no se
                  traen al navegador, por eso estos dos campos siempre aparecen
                  vacios al editar -- dejarlos vacios conserva el valor guardado. */}
              <p className="text-xs text-muted-foreground rounded-lg bg-[var(--glass)] border border-[var(--glass-border)]/50 px-3 py-2">
                El CUFE/CUDE y el XML se generan en el servidor al hacer clic en &quot;XML DIAN&quot;
                dentro de una factura o nota — las credenciales nunca viajan al navegador.
              </p>
              {companyError && <p className="text-xs text-[var(--danger)] bg-[var(--danger-bg)] border border-[var(--danger-border)] rounded-lg px-3 py-2">{companyError}</p>}
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--glass-border)] glass-surface p-5">
              {feConfigured ? (
                <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
                  <div><p className="text-xs text-muted-foreground">URL del servicio DIAN</p><p className="text-foreground truncate">{company?.fe_api_url ?? '—'}</p></div>
                  <div><p className="text-xs text-muted-foreground">ID de Software</p><p className="font-mono text-foreground">{company?.fe_software_id ?? '—'}</p></div>
                  {/* Hallazgo 7 nov 2026: el PIN (para CUDE de notas crédito/débito) es
                      un secreto aparte de la Llave Técnica (para CUFE de facturas) --
                      antes esta fila mostraba "••••••••" solo por tener Llave Técnica
                      configurada, aunque el PIN nunca se hubiera guardado. */}
                  <div><p className="text-xs text-muted-foreground">PIN</p><p className="text-foreground">
                    {feStatus?.pinConfigured
                      ? '••••••••'
                      : <span className="text-[var(--warning)]">No configurado</span>}
                  </p></div>
                  <div><p className="text-xs text-muted-foreground">Llave Técnica</p><p className="text-foreground">••••••••</p></div>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground text-center py-3">
                  Configura tus credenciales de facturación electrónica para habilitarte ante la DIAN.
                </p>
              )}
            </div>
          )}
        </SettingsAccordion>
        </section>

      {/* ══ 3b. Certificado digital de firma (Fase D) ════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Fiscal' ? ' hidden' : ''}`}>
        <SettingsAccordion title="Certificado digital de firma">
          <SectionHeader
            title="Certificado digital de firma"
            sub="Certificado .p12/.pfx propio de esta empresa, usado para firmar tus documentos electrónicos ante la DIAN."
            editing={editingCert}
            onEdit={() => setEditingCert(true)}
            onSave={uploadCert}
            onCancel={() => { setEditingCert(false); setCertFile(null); setCertPassword(''); setCertError(null) }}
            badge={<DianCertBadge alert={certAlert} configured={!!company?.fe_cert_valid_to} />}
          />

          {editingCert ? (
            <div className="rounded-xl border border-primary/30 bg-primary/5 p-5 space-y-4">
              <div>
                <label className={lbl}>Archivo del certificado (.p12 / .pfx)</label>
                <input type="file" accept=".p12,.pfx" onChange={handleCertFileChange}
                  className={fieldCls} />
                {certFile && <p className="text-xs text-muted-foreground mt-1">Seleccionado: {certFile.name}</p>}
              </div>
              <div>
                <label className={lbl}>Contraseña del certificado</label>
                {/* Campo tipo password -- oculta los caracteres mientras se
                    escriben. La contraseña viaja una sola vez al servidor
                    para validar el certificado y cifrarla; nunca se guarda
                    en texto plano (ver claude/plan-accion-facturacion-dian.md,
                    Fase D). */}
                <input type="password" value={certPassword} onChange={e => setCertPassword(e.target.value)}
                  className={fieldCls} autoComplete="new-password"
                  placeholder="Contraseña del archivo .p12/.pfx" />
              </div>
              <p className="text-xs text-muted-foreground rounded-lg bg-[var(--glass)] border border-[var(--glass-border)]/50 px-3 py-2">
                Las fechas de vigencia se toman automáticamente del propio certificado al subirlo
                (no hay que escribirlas a mano) -- así se evita un error de digitación en algo tan importante.
                La contraseña se cifra antes de guardarse y nunca queda en texto plano en la base de datos.
              </p>
              {certError && <p className="text-xs text-[var(--danger)] bg-[var(--danger-bg)] border border-[var(--danger-border)] rounded-lg px-3 py-2">{certError}</p>}
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--glass-border)] glass-surface p-5">
              {company?.fe_cert_valid_to ? (
                <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
                  <div><p className="text-xs text-muted-foreground">Archivo</p><p className="text-foreground truncate">{company?.fe_cert_filename ?? '—'}</p></div>
                  <div><p className="text-xs text-muted-foreground">Contraseña</p><p className="text-foreground">••••••••</p></div>
                  <div><p className="text-xs text-muted-foreground">Vigente desde</p><p className="text-foreground">{company?.fe_cert_valid_from ?? '—'}</p></div>
                  <div><p className="text-xs text-muted-foreground">Vigente hasta</p><p className="text-foreground">{company?.fe_cert_valid_to ?? '—'}</p></div>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground text-center py-3">
                  Sube el certificado digital .p12/.pfx de esta empresa para habilitar la firma de documentos electrónicos.
                </p>
              )}
            </div>
          )}
        </SettingsAccordion>
      </section>

      {/* ══ 4. ICA municipal ════════════════════════════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Fiscal' ? ' hidden' : ''}`}>
        <SettingsAccordion title="ICA municipal">
        <SectionHeader
          title="ICA municipal"
          sub="Tasa del Impuesto de Industria y Comercio según tu municipio y actividad económica."
          editing={editingIca}
          onEdit={() => setEditingIca(true)}
          onSave={() => companyMut.mutate()}
          onCancel={() => { setEditingIca(false); setCompanyError(null) }}
        />
        {editingIca ? (
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-5 space-y-4">
            <div>
              <label className={lbl}>
                Tasa ICA municipal (%)
              </label>
              <input
                type="number"
                min={0}
                step={0.001}
                value={companyForm.ica_rate != null ? Number((companyForm.ica_rate * 100).toFixed(4)) : 0.414}
                onChange={e =>
                  setCompanyForm(prev => ({ ...prev, ica_rate: Number(e.target.value) / 100 }))
                }
                className={fieldCls}
                placeholder="0.414"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Ingresa el porcentaje (%). Ej: Bogotá comercio = 0.414%, industria = 0.966%.
                Consulta la tarifa con tu contador o en el sitio web de tu alcaldía.
              </p>
            </div>
            {companyError && <p className="text-xs text-[var(--danger)] bg-[var(--danger-bg)] border border-[var(--danger-border)] rounded-lg px-3 py-2">{companyError}</p>}
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--glass-border)] glass-surface px-5 py-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Tasa ICA configurada</span>
              <span className="font-mono font-medium text-foreground">
                {((company?.ica_rate ?? 0.00414) * 100).toFixed(3)}%
              </span>
            </div>
          </div>
        )}
        </SettingsAccordion>
      </section>

      {/* ══ 5. Usuarios y roles ══════════════════════════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Equipo' ? ' hidden' : ''}`}>
        <SettingsAccordion title="Usuarios y roles" defaultOpen>
        <p className="text-sm text-muted-foreground">Gestiona los usuarios de tu empresa y sus permisos.</p>
        {activeCompanyId && (
          <>
            <div className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-bg)] p-4 text-sm text-foreground">
              <p className="font-medium">ℹ️ Gestiona tu equipo aquí</p>
              <p className="mt-1 text-muted-foreground">Invita colaboradores a tu empresa, asigna roles y permisos. Usa el botón &quot;Invitar colaborador&quot; para comenzar.</p>
            </div>
            <div>
              <h3 className="text-sm font-semibold text-foreground mb-3">Usuarios actuales</h3>
              <UsersTable companyId={activeCompanyId} />
            </div>
          </>
        )}
        </SettingsAccordion>
      </section>

      {/* ══ 5b. Roles y permisos ═══════════════════════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Equipo' ? ' hidden' : ''}`}>
        <SettingsAccordion title="Roles y permisos">
        <p className="text-sm text-muted-foreground">
          Crea roles, renómbralos y elige qué puede ver y editar cada uno en cada módulo activo de tu empresa.
        </p>
        {activeCompanyId && <RolesPermissionsPanel companyId={activeCompanyId} />}
        </SettingsAccordion>
      </section>

      {/* ══ 6. Nómina ═══════════════════════════════════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Equipo' ? ' hidden' : ''}`}>
        <SettingsAccordion title="Valores de nómina">
        <SectionHeader
          title="Nómina"
          sub="Valores legales de nómina. Actualizar cada año según decreto del gobierno."
          editing={editingPayroll}
          onEdit={() => setEditingPayroll(true)}
          onSave={() => companyMut.mutate()}
          onCancel={() => { setEditingPayroll(false); setCompanyError(null) }}
        />
        {editingPayroll ? (
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-5 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={lbl}>SMLV — Salario mínimo mensual (COP)</label>
                <input type="number" min={0} step={1000}
                  value={companyForm.smlv ?? 1750905}
                  onChange={cfNum('smlv')}
                  className={fieldCls} placeholder="1750905" />
              </div>
              <div>
                <label className={lbl}>Auxilio de transporte (COP)</label>
                <input type="number" min={0} step={1000}
                  value={companyForm.transport_allowance ?? 249095}
                  onChange={cfNum('transport_allowance')}
                  className={fieldCls} placeholder="249095" />
                <p className="text-xs text-muted-foreground mt-1">
                  Se aplica a empleados con salario ≤ 2 SMLV.
                </p>
              </div>
            </div>
            {companyError && <p className="text-xs text-[var(--danger)] bg-[var(--danger-bg)] border border-[var(--danger-border)] rounded-lg px-3 py-2">{companyError}</p>}
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--glass-border)] glass-surface px-5 py-4">
            <div className="grid grid-cols-2 gap-6 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">SMLV mensual</span>
                <span className="font-mono font-medium text-foreground">
                  ${(company?.smlv ?? 1750905).toLocaleString('es-CO')} COP
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Auxilio de transporte</span>
                <span className="font-mono font-medium text-foreground">
                  ${(company?.transport_allowance ?? 249095).toLocaleString('es-CO')} COP
                </span>
              </div>
            </div>
          </div>
        )}
        </SettingsAccordion>
      </section>

      {/* ══ 6. Formatos de impresión ════════════════════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Documentos' ? ' hidden' : ''}`}>
        <SettingsAccordion title="Formatos de impresión" defaultOpen>
        <SectionHeader
          title="Formatos de impresión"
          sub="Tamaño de papel, logo y textos legales que aparecen al pie de facturas y cotizaciones."
          editing={editingPrint}
          onEdit={() => setEditingPrint(true)}
          onSave={() => companyMut.mutate()}
          onCancel={() => { setEditingPrint(false); setCompanyError(null) }}
        />

        {editingPrint ? (
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-5 space-y-5">

            {/* Tamaño de papel */}
            <div>
              <p className={lbl}>Tamaño de papel predeterminado</p>
              <div className="flex gap-2 flex-wrap">
                {([
                  { value: 'carta',        label: 'Carta',         hint: '216 × 279 mm' },
                  { value: 'media_carta',  label: 'Media carta',   hint: '216 × 140 mm' },
                  { value: 'tiquete_80mm', label: 'Tiquete 80 mm', hint: 'Impresora térmica' },
                ] as const).map(p => (
                  <button key={p.value} type="button"
                    onClick={() => setCompanyForm(prev => ({ ...prev, print_paper_size: p.value }))}
                    className={`flex flex-col items-center rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors ${
                      companyForm.print_paper_size === p.value
                        ? 'border-primary/40 bg-primary/10 text-primary'
                        : 'border-[var(--glass-border)] glass-surface text-muted-foreground hover:bg-[var(--glass)]'
                    }`}
                  >
                    <span>{p.label}</span>
                    <span className="text-[10px] font-normal opacity-60 mt-0.5">{p.hint}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Opciones toggle */}
            <div className="space-y-3">
              <label className="flex items-center gap-3 cursor-pointer group">
                <div
                  onClick={() => cfBool('print_show_logo', !(companyForm.print_show_logo ?? true))}
                  className={`h-5 w-9 rounded-full transition-colors relative cursor-pointer ${companyForm.print_show_logo ?? true ? 'bg-primary' : 'bg-muted'}`}
                >
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full glass-surface shadow transition-transform ${companyForm.print_show_logo ?? true ? 'translate-x-4' : 'translate-x-0.5'}`} />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Mostrar logo en documentos</p>
                  <p className="text-xs text-muted-foreground">Aparece junto al nombre de la empresa en facturas y cotizaciones</p>
                </div>
              </label>
              <label className="flex items-center gap-3 cursor-pointer group">
                <div
                  onClick={() => cfBool('print_auto_dian_footer', !(companyForm.print_auto_dian_footer ?? true))}
                  className={`h-5 w-9 rounded-full transition-colors relative cursor-pointer ${companyForm.print_auto_dian_footer ?? true ? 'bg-primary' : 'bg-muted'}`}
                >
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full glass-surface shadow transition-transform ${companyForm.print_auto_dian_footer ?? true ? 'translate-x-4' : 'translate-x-0.5'}`} />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Incluir resolución DIAN automática</p>
                  <p className="text-xs text-muted-foreground">
                    Genera: &quot;Resolución de Facturación DIAN No. X del fecha, autoriza del FV-1 al FV-1000, vigente hasta...&quot;
                  </p>
                </div>
              </label>
            </div>

            {/* Líneas legales */}
            <div>
              <label className={lbl}>
                Líneas legales adicionales
                <span className="font-normal text-muted-foreground ml-1">(una por línea)</span>
              </label>
              <textarea
                value={companyForm.print_legal_lines ?? ''}
                onChange={cf('print_legal_lines')}
                rows={5}
                placeholder={'No somos autorretenedores de renta\nNo somos grandes contribuyentes\nActuamos como agentes de retención de IVA'}
                className={`${fieldCls} resize-none`}
              />
              <p className="text-xs text-muted-foreground mt-1">
                Estas líneas aparecen al pie de facturas y cotizaciones, después de la resolución DIAN.
              </p>
            </div>

            {/* Preview del pie */}
            {(companyForm.print_auto_dian_footer || companyForm.print_legal_lines) && (
              <div className="rounded-lg bg-[var(--glass)] border border-[var(--glass-border)] px-4 py-3 space-y-1">
                <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider mb-2">Vista previa del pie</p>
                {companyForm.print_auto_dian_footer && company?.dian_resolution && (
                  <p className="text-[10px] text-muted-foreground text-center">
                    Resolución de Facturación DIAN No. {company.dian_resolution}
                    {company.dian_resolution_date ? ` del ${new Date(company.dian_resolution_date + 'T12:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: 'long', year: 'numeric' })}` : ''}
                    {company.dian_prefix && company.dian_from_number && company.dian_to_number
                      ? `, autoriza del ${company.dian_prefix}${company.dian_from_number} al ${company.dian_prefix}${company.dian_to_number}`
                      : ''}
                    {company.dian_validity_to ? `. Vigente hasta ${new Date(company.dian_validity_to + 'T12:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: 'long', year: 'numeric' })}` : '.'}
                  </p>
                )}
                {companyForm.print_auto_dian_footer && !company?.dian_resolution && (
                  <p className="text-[10px] text-muted-foreground italic text-center">
                    (Configura la resolución DIAN para ver la línea automática)
                  </p>
                )}
                {(companyForm.print_legal_lines ?? '').split('\n').filter(l => l.trim()).map((line, i) => (
                  <p key={i} className="text-[10px] text-muted-foreground text-center">{line.trim()}</p>
                ))}
              </div>
            )}

            {companyError && <p className="text-xs text-[var(--danger)] bg-[var(--danger-bg)] border border-[var(--danger-border)] rounded-lg px-3 py-2">{companyError}</p>}
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--glass-border)] glass-surface px-5 py-4 space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Tamaño de papel</span>
              <span className="font-medium text-foreground">
                {company?.print_paper_size === 'media_carta' ? 'Media carta' :
                 company?.print_paper_size === 'tiquete_80mm' ? 'Tiquete 80 mm' : 'Carta'}
              </span>
            </div>
            <div className="flex items-center justify-between text-sm border-t border-[var(--glass-border)]/50 pt-3">
              <span className="text-muted-foreground">Logo en documentos</span>
              <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${company?.print_show_logo !== false ? 'bg-[var(--success-bg)] text-[var(--success)]' : 'bg-[var(--glass-hover)] text-muted-foreground'}`}>
                {company?.print_show_logo !== false ? 'Activado' : 'Desactivado'}
              </span>
            </div>
            <div className="flex items-center justify-between text-sm border-t border-[var(--glass-border)]/50 pt-3">
              <span className="text-muted-foreground">Resolución DIAN automática</span>
              <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${company?.print_auto_dian_footer !== false ? 'bg-[var(--success-bg)] text-[var(--success)]' : 'bg-[var(--glass-hover)] text-muted-foreground'}`}>
                {company?.print_auto_dian_footer !== false ? 'Activado' : 'Desactivado'}
              </span>
            </div>
            {company?.print_legal_lines && (
              <div className="border-t border-[var(--glass-border)]/50 pt-3">
                <p className="text-xs text-muted-foreground mb-1">Líneas legales</p>
                <div className="space-y-0.5">
                  {company.print_legal_lines.split('\n').filter(l => l.trim()).map((line, i) => (
                    <p key={i} className="text-xs text-muted-foreground">• {line.trim()}</p>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        </SettingsAccordion>
      </section>

      {/* ══ 7. Logo y documentos ════════════════════════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Empresa' ? ' hidden' : ''}`}>
        <SettingsAccordion title="Logo y documentos">
        <SectionHeader
          title="Logo y documentos"
          sub="Logo de la empresa y textos que aparecen en facturas y cotizaciones."
          editing={editingLogo}
          onEdit={() => setEditingLogo(true)}
          onSave={() => companyMut.mutate()}
          onCancel={() => {
            setEditingLogo(false)
            setLogoFile(null)
            setLogoPreview(null)
            setLogoError(null)
            setCompanyError(null)
          }}
        />

        {editingLogo ? (
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-5 space-y-5">
            {/* Logo upload */}
            <div>
              <p className="block text-xs font-medium text-muted-foreground mb-3">Logo de la empresa</p>
              <div className="flex items-center gap-5">
                {/* Preview */}
                <div className="h-24 w-24 rounded-xl border-2 border-dashed border-[var(--glass-border)] glass-surface flex items-center justify-center overflow-hidden shrink-0">
                  {(logoPreview ?? company?.logo_url) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={logoPreview ?? company?.logo_url ?? ''}
                      alt="Logo preview"
                      className="h-full w-full object-contain p-1"
                    />
                  ) : (
                    <ImageIcon className="h-8 w-8 text-muted-foreground/40" />
                  )}
                </div>
                <div className="space-y-2 flex-1">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleLogoFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="flex items-center gap-2 rounded-lg border border-[var(--glass-border)] glass-surface px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-[var(--glass)] transition-colors"
                  >
                    <Upload className="h-4 w-4" />
                    {company?.logo_url ? 'Cambiar logo' : 'Subir logo'}
                  </button>
                  {logoFile && (
                    <button
                      type="button"
                      onClick={uploadLogo}
                      disabled={logoUploading}
                      className="flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
                    >
                      {logoUploading ? 'Subiendo...' : 'Confirmar subida'}
                    </button>
                  )}
                  <p className="text-xs text-muted-foreground">PNG, JPG o WebP · máx. 2 MB</p>
                  {logoError && <p className="text-xs text-red-600">{logoError}</p>}
                </div>
              </div>
            </div>

            {/* Pie de factura */}
            <div>
              <label className={lbl}>Pie de página en facturas y OC</label>
              <textarea
                value={companyForm.invoice_footer ?? ''}
                onChange={cf('invoice_footer')}
                rows={3}
                placeholder="Ej. Consigne a Bancolombia Cta Ahorros 123-456789-00 a nombre de Mi Empresa S.A.S."
                className={`${fieldCls} resize-none`}
              />
              <p className="text-xs text-muted-foreground mt-1">Aparece al pie de cada factura y orden de compra impresa o en PDF.</p>
            </div>

            {/* Términos cotizaciones */}
            <div>
              <label className={lbl}>Términos y condiciones en cotizaciones</label>
              <textarea
                value={companyForm.quote_terms ?? ''}
                onChange={cf('quote_terms')}
                rows={4}
                placeholder="Ej. Esta cotización tiene validez de 15 días. Los precios no incluyen IVA. El tiempo de entrega es de 5 días hábiles..."
                className={`${fieldCls} resize-none`}
              />
            </div>

            {companyError && <p className="text-xs text-[var(--danger)] bg-[var(--danger-bg)] border border-[var(--danger-border)] rounded-lg px-3 py-2">{companyError}</p>}
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--glass-border)] glass-surface p-5 space-y-4">
            <div className="flex items-center gap-4">
              <div className="h-16 w-16 rounded-xl border border-[var(--glass-border)] bg-[var(--glass)] flex items-center justify-center overflow-hidden shrink-0">
                {company?.logo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={company.logo_url} alt="Logo" className="h-full w-full object-contain p-1" />
                ) : (
                  <ImageIcon className="h-7 w-7 text-muted-foreground/40" />
                )}
              </div>
              <div className="text-sm">
                <p className="font-medium text-foreground">{company?.logo_url ? 'Logo cargado' : 'Sin logo'}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {company?.logo_url ? 'Aparece en encabezados de documentos' : 'Agrega tu logo para documentos profesionales'}
                </p>
              </div>
            </div>
            {(company?.invoice_footer || company?.quote_terms) && (
              <div className="border-t border-[var(--glass-border)]/50 pt-3 space-y-2 text-sm">
                {company.invoice_footer && (
                  <div>
                    <p className="text-xs text-muted-foreground">Pie de facturas</p>
                    <p className="text-foreground text-xs mt-0.5 leading-relaxed">{company.invoice_footer}</p>
                  </div>
                )}
                {company.quote_terms && (
                  <div>
                    <p className="text-xs text-muted-foreground">Términos en cotizaciones</p>
                    <p className="text-foreground text-xs mt-0.5 leading-relaxed line-clamp-2">{company.quote_terms}</p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        </SettingsAccordion>
      </section>

      {/* ══ 7. Cuentas bancarias ═════════════════════════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Empresa' ? ' hidden' : ''}`}>
        <SettingsAccordion title="Cuentas bancarias">
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            Cuentas de la empresa para recibir pagos. Aparecen en el pie de facturas.
          </p>
          {!addingBank && (
            <button
              onClick={() => { setAddingBank(true); setBankError(null) }}
              className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors shadow-sm"
            >
              <Plus className="h-4 w-4" />Agregar
            </button>
          )}
        </div>

        {/* Formulario nueva cuenta */}
        {addingBank && (
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={lbl}>Banco</label>
                <input
                  value={bankForm.bank_name}
                  onChange={e => setBankForm(p => ({ ...p, bank_name: e.target.value }))}
                  placeholder="Ej. Bancolombia, Davivienda..."
                  className={fieldCls}
                  autoFocus
                />
              </div>
              <div>
                <label className={lbl}>Tipo de cuenta</label>
                <select
                  value={bankForm.account_type}
                  onChange={e => setBankForm(p => ({ ...p, account_type: e.target.value }))}
                  className={fieldCls}
                >
                  <option value="ahorros">Ahorros</option>
                  <option value="corriente">Corriente</option>
                  <option value="nequi">Nequi</option>
                  <option value="daviplata">Daviplata</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={lbl}>Número de cuenta</label>
                <input
                  value={bankForm.account_number}
                  onChange={e => setBankForm(p => ({ ...p, account_number: e.target.value }))}
                  placeholder="123-456789-00"
                  className={fieldCls}
                />
              </div>
              <div>
                <label className={lbl}>Titular <span className="text-muted-foreground font-normal">(opcional)</span></label>
                <input
                  value={bankForm.account_holder}
                  onChange={e => setBankForm(p => ({ ...p, account_holder: e.target.value }))}
                  placeholder={company?.legal_name ?? company?.name ?? ''}
                  className={fieldCls}
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bankForm.is_primary}
                  onChange={e => setBankForm(p => ({ ...p, is_primary: e.target.checked }))}
                  className="rounded"
                />
                <span className="text-xs text-muted-foreground">Marcar como cuenta principal</span>
              </label>
            </div>
            {bankError && <p className="text-xs text-[var(--danger)] bg-[var(--danger-bg)] border border-[var(--danger-border)] rounded-lg px-3 py-2">{bankError}</p>}
            <div className="flex items-center gap-2 pt-1">
              <button
                onClick={() => bankCreateMut.mutate()}
                disabled={bankCreateMut.isPending}
                className="rounded-lg bg-primary px-4 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
              >
                {bankCreateMut.isPending ? 'Guardando...' : 'Guardar cuenta'}
              </button>
              <button
                onClick={() => { setAddingBank(false); setBankError(null) }}
                className="rounded-lg border border-[var(--glass-border)] px-4 py-2 text-xs font-medium text-muted-foreground hover:bg-[var(--glass)] transition-colors"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}

        {loadingBanks ? (
          <div className="space-y-2">{[1,2].map(i => <div key={i} className="h-16 animate-pulse rounded-xl bg-[var(--glass-hover)]" />)}</div>
        ) : bankAccounts.length === 0 && !addingBank ? (
          <div className="rounded-xl border border-[var(--glass-border)] glass-surface p-8 text-center">
            <CreditCard className="h-9 w-9 text-muted-foreground/40 mx-auto mb-2" />
            <p className="text-sm text-muted-foreground">No hay cuentas bancarias configuradas.</p>
            <p className="text-xs text-muted-foreground mt-1">Agrega la cuenta donde tus clientes te consignarán.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {bankAccounts.map(acc => (
              <div
                key={acc.id}
                className={`flex items-center justify-between rounded-xl border px-4 py-3 glass-surface transition-colors ${acc.is_primary ? 'border-primary/30 bg-primary/10/30' : 'border-[var(--glass-border)]'}`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 ${acc.is_primary ? 'bg-primary/20' : 'bg-[var(--glass-hover)]'}`}>
                    <CreditCard className={`h-4 w-4 ${acc.is_primary ? 'text-primary' : 'text-muted-foreground'}`} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium text-foreground truncate">{acc.bank_name}</p>
                      {acc.is_primary && (
                        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-primary/20 text-primary">
                          <Star className="h-3 w-3" />Principal
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground font-mono">
                      {acc.account_type.charAt(0).toUpperCase() + acc.account_type.slice(1)} · {acc.account_number}
                      {acc.account_holder && <span className="font-sans ml-1.5 text-muted-foreground">— {acc.account_holder}</span>}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {!acc.is_primary && (
                    <button
                      onClick={() => bankPrimaryMut.mutate(acc.id)}
                      title="Marcar como principal"
                      className="rounded-md p-1.5 text-muted-foreground hover:bg-[var(--glass-hover)] hover:text-primary transition-colors"
                    >
                      <Star className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    onClick={() => { if (confirm('¿Eliminar esta cuenta bancaria?')) bankDeleteMut.mutate(acc.id) }}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-red-50 hover:text-red-500 transition-colors"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        </SettingsAccordion>
      </section>

      {/* ══ 8. Medios de pago ════════════════════════════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Documentos' ? ' hidden' : ''}`}>
        <SettingsAccordion title="Medios de pago">
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">Métodos disponibles al registrar pagos en recibos.</p>
          {!addingNew && (
            <button onClick={() => setAddingNew(true)}
              className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors shadow-sm">
              <Plus className="h-4 w-4" />Agregar
            </button>
          )}
        </div>

        {addingNew && activeCompanyId && (
          <PaymentMethodRow companyId={activeCompanyId} onDone={() => setAddingNew(false)} />
        )}

        {isLoading ? (
          <div className="space-y-2">{[1, 2, 3].map(i => <div key={i} className="h-14 animate-pulse rounded-xl bg-[var(--glass-hover)]" />)}</div>
        ) : paymentMethods.length === 0 && !addingNew ? (
          <div className="rounded-xl border border-[var(--glass-border)] glass-surface p-8 text-center">
            <p className="text-sm text-muted-foreground">No hay medios de pago configurados.</p>
            <p className="text-xs text-muted-foreground mt-1">Agrega Efectivo, Transferencia, etc.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {paymentMethods.map(method => {
              if (editingId === method.id && activeCompanyId) {
                return <PaymentMethodRow key={method.id} method={method} companyId={activeCompanyId} onDone={() => setEditingId(null)} />
              }
              return (
                <div key={method.id}
                  className="flex items-center justify-between rounded-xl border border-[var(--glass-border)] glass-surface px-4 py-3">
                  <div className="flex items-center gap-3">
                    <button onClick={() => toggleActive.mutate({ id: method.id, is_active: !method.is_active })}
                      title={method.is_active ? 'Desactivar' : 'Activar'}
                      className={`h-5 w-9 rounded-full transition-colors relative ${method.is_active ? 'bg-primary' : 'bg-muted'}`}>
                      <span className={`absolute top-0.5 h-4 w-4 rounded-full glass-surface shadow transition-transform ${method.is_active ? 'translate-x-4' : 'translate-x-0.5'}`} />
                    </button>
                    <div>
                      <p className="text-sm font-medium text-foreground">{method.name}</p>
                      <p className="text-xs text-muted-foreground">{TYPE_LABELS[method.type] ?? method.type}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button onClick={() => setEditingId(method.id)}
                      className="rounded-md p-1.5 text-muted-foreground hover:bg-[var(--glass-hover)] hover:text-muted-foreground transition-colors">
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button onClick={() => deleteMut.mutate(method.id)}
                      className="rounded-md p-1.5 text-muted-foreground hover:bg-red-50 hover:text-red-500 transition-colors">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
        </SettingsAccordion>
      </section>

      {/* ══ 9. Umbrales y comportamiento ════════════════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Fiscal' ? ' hidden' : ''}`}>
        <SettingsAccordion title="Umbrales">
        <SectionHeader
          title="Umbrales y comportamiento"
          sub="Límites que activan advertencias y validaciones automáticas."
          editing={editingThreshold}
          onEdit={() => setEditingThreshold(true)}
          onSave={() => companyMut.mutate()}
          onCancel={() => { setEditingThreshold(false); setCompanyError(null) }}
        />
        {editingThreshold ? (
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-5 space-y-4">
            <div>
              <label className={lbl}>
                Umbral identificación del comprador (COP)
              </label>
              <input type="number" min={0} step={1000}
                value={companyForm.buyer_threshold ?? 212000} onChange={cfNum('buyer_threshold')}
                className={fieldCls} />
              <p className="text-xs text-muted-foreground mt-1">
                Cuando una factura o ticket supere este valor sin cliente identificado, aparecerá una advertencia.
                La DIAN exige identificar al comprador cuando el monto supera ~$212.000 COP.
              </p>
            </div>
            {companyError && <p className="text-xs text-[var(--danger)] bg-[var(--danger-bg)] border border-[var(--danger-border)] rounded-lg px-3 py-2">{companyError}</p>}
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--glass-border)] glass-surface px-5 py-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Umbral identificación comprador</span>
              <span className="font-mono font-medium text-foreground">
                ${(company?.buyer_threshold ?? 212000).toLocaleString('es-CO')} COP
              </span>
            </div>
          </div>
        )}
        </SettingsAccordion>
      </section>

      {/* ══ Inventario — Costeo de compras ═════════════════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Inventario' ? ' hidden' : ''}`}>
        <SettingsAccordion title="Costeo de compras" defaultOpen>
        <SectionHeader
          title="Costeo de compras"
          sub="Cómo se recalcula el precio de Compra de un producto cada vez que recibes una orden de compra."
          editing={editingCosteo}
          onEdit={() => setEditingCosteo(true)}
          onSave={() => companyMut.mutate()}
          onCancel={() => { setEditingCosteo(false); setCompanyError(null) }}
        />
        {editingCosteo ? (
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-5 space-y-3">
            <label className={`flex items-start gap-3 rounded-lg border px-3.5 py-3 cursor-pointer transition-colors ${
              (companyForm.costing_method ?? 'weighted_avg') === 'weighted_avg'
                ? 'border-primary/40 bg-primary/5' : 'border-[var(--glass-border)] glass-surface'
            }`}>
              <input type="radio" name="costing_method" className="mt-1"
                checked={(companyForm.costing_method ?? 'weighted_avg') === 'weighted_avg'}
                onChange={() => setCompanyForm(prev => ({ ...prev, costing_method: 'weighted_avg' }))} />
              <div>
                <p className="text-sm font-medium text-foreground">Promedio ponderado (recomendado)</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Mezcla el costo que ya tenías en inventario con el de la compra nueva, ponderado por cantidades.
                  Refleja el costo real de todo el stock aunque hayas comprado a precios distintos en momentos distintos.
                </p>
              </div>
            </label>
            <label className={`flex items-start gap-3 rounded-lg border px-3.5 py-3 cursor-pointer transition-colors ${
              companyForm.costing_method === 'last_price'
                ? 'border-primary/40 bg-primary/5' : 'border-[var(--glass-border)] glass-surface'
            }`}>
              <input type="radio" name="costing_method" className="mt-1"
                checked={companyForm.costing_method === 'last_price'}
                onChange={() => setCompanyForm(prev => ({ ...prev, costing_method: 'last_price' }))} />
              <div>
                <p className="text-sm font-medium text-foreground">Precio por proveedor (último precio)</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  El precio de Compra del producto siempre queda igual al de la última compra recibida, sin mezclar
                  con lo que tenías antes.
                </p>
              </div>
            </label>
            <p className="text-xs text-muted-foreground">
              En ambos casos, el precio de Venta se recalcula junto con el de Compra usando el margen de ganancia
              configurado en cada producto.
            </p>
            {companyError && <p className="text-xs text-[var(--danger)] bg-[var(--danger-bg)] border border-[var(--danger-border)] rounded-lg px-3 py-2">{companyError}</p>}
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--glass-border)] glass-surface px-5 py-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Método de costeo</span>
              <span className="font-medium text-foreground">
                {(company?.costing_method ?? 'weighted_avg') === 'last_price'
                  ? 'Precio por proveedor (último precio)'
                  : 'Promedio ponderado'}
              </span>
            </div>
          </div>
        )}
        </SettingsAccordion>
      </section>

      {/* ══ 10. Suscripción ═════════════════════════════════════════ */}
      <section className={`border-b border-[var(--glass-border)]${activeGroup !== 'Suscripción' ? ' hidden' : ''}`}>
        <SettingsAccordion title="Plan y pagos" defaultOpen>
          {activeCompanyId && <SubscriptionSection companyId={activeCompanyId} />}
        </SettingsAccordion>
      </section>

      {/* ══ Apariencia ═════════════════════════════════════════════════════════ */}
      <section className={`space-y-4${activeGroup !== 'Personalización' ? ' hidden' : ''}`}>
        <div>
          <h2 className="text-base font-semibold text-foreground">Apariencia</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Personaliza los temas, colores y fondos de tu espacio de trabajo.
          </p>
        </div>
        <AppearanceTab />
      </section>

        </div>{/* content */}
      </div>{/* flex */}
    </div>
  )
}
