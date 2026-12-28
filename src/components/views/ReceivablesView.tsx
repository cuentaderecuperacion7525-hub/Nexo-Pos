import { useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, Download, FileSignature, ListOrdered, MapPin, MessageCircle, Plus, Printer, RotateCcw, Search, Wallet, X } from 'lucide-react';
import {
  PayFrequency,
  Receivable,
  ReceivableKind,
  ReceivablePayment,
  SaleItem,
  SimplePaymentMethod,
  StoreSnapshot,
  UNIT_LABELS,
} from '../../types';
import {
  addFrequencyISO,
  agingBucket,
  daysUntil,
  exportExcel,
  formatDateShort,
  formatDateTime,
  formatMoney,
  isDateInClosedPeriod,
  isOverdue,
  roundMoney,
  todayISO,
  whatsappUrl,
} from '../../utils/format';
import {
  cancelApartadoWithPolicy,
  createManualReceivable,
  getReceivablePayments,
  getSaleItems,
  markApartadoDelivered,
  recordReceivablePayment,
  waiveReceivableLateFee,
} from '../../services/posStore';

interface ReceivablesViewProps {
  storeId: string;
  data: StoreSnapshot;
  canWaiveLateFee?: boolean;
  canOverrideCreditTerms?: boolean;
  readOnly?: boolean;
  onRequestSupervisorAuth?: (proceed: () => void, reason?: string) => void;
  onReload: () => Promise<void>;
  onGoToCash?: () => void;
}

export function ReceivablesView({
  storeId,
  data,
  canWaiveLateFee = true,
  canOverrideCreditTerms = true,
  readOnly = false,
  onRequestSupervisorAuth,
  onReload,
  onGoToCash,
}: ReceivablesViewProps) {
  const [filter, setFilter] = useState<'activas' | 'ruta' | 'vencidas' | 'apartados' | 'liquidadas'>('activas');
  const [search, setSearch] = useState('');
  const [payTarget, setPayTarget] = useState<Receivable | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [lateFeeInput, setLateFeeInput] = useState('0');
  const [payMethod, setPayMethod] = useState<SimplePaymentMethod>('efectivo');
  const [payNotes, setPayNotes] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Receivable | null>(null);
  const [cancelPenalty, setCancelPenalty] = useState('0');
  const [cancelRefundMethod, setCancelRefundMethod] = useState<'nota_credito' | 'efectivo' | 'ninguno'>('nota_credito');
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [historyTarget, setHistoryTarget] = useState<Receivable | null>(null);
  const [historyRows, setHistoryRows] = useState<ReceivablePayment[]>([]);
  const [scheduleTarget, setScheduleTarget] = useState<Receivable | null>(null);
  const [contractTarget, setContractTarget] = useState<Receivable | null>(null);
  const [avalName, setAvalName] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [lookupCustomerId, setLookupCustomerId] = useState('');
  const lookupCustomer = data.customers.find((c) => c.id === lookupCustomerId);
  const lookupCustomerReceivables = useMemo(() => {
    if (!lookupCustomerId) return [];
    return data.receivables.filter((r) => r.customerId === lookupCustomerId && r.balanceDue > 0.01);
  }, [data.receivables, lookupCustomerId]);
  const [itemsTarget, setItemsTarget] = useState<Receivable | null>(null);
  const [saleItemsRows, setSaleItemsRows] = useState<SaleItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);

  const openSaleItems = async (r: Receivable) => {
    if (!r.saleId) return;
    setItemsTarget(r);
    setSaleItemsRows([]);
    setLoadingItems(true);
    try {
      const items = await getSaleItems(storeId, r.saleId);
      setSaleItemsRows(items);
    } finally {
      setLoadingItems(false);
    }
  };

  const defaultLateFeePct = Math.max(0, Math.min(100, Number(data.store?.defaultLateFeePct) || 0));
  const defaultCreditInterestRate = Math.max(0, Math.min(200, Number(data.store?.defaultCreditInterestRate) || 0));
  const defaultCreditInstallments = Math.max(1, Math.min(60, Math.round(Number(data.store?.defaultCreditInstallments) || 4)));
  const defaultCreditFrequency: PayFrequency =
    data.store?.defaultCreditFrequency === 'semanal' || data.store?.defaultCreditFrequency === 'mensual'
      ? data.store.defaultCreditFrequency
      : 'quincenal';

  const [newCustomerId, setNewCustomerId] = useState('');
  const [newKind, setNewKind] = useState<ReceivableKind>('fiado');
  const [newConcept, setNewConcept] = useState('');
  const [newAmount, setNewAmount] = useState('');
  const [newDown, setNewDown] = useState('0');
  const [newInterest, setNewInterest] = useState(() => String(defaultCreditInterestRate));
  const [newCount, setNewCount] = useState(() => String(defaultCreditInstallments));
  const [newFreq, setNewFreq] = useState<PayFrequency>(defaultCreditFrequency);
  const [newDue, setNewDue] = useState(() => addFrequencyISO(todayISO(), defaultCreditFrequency, 1));
  const [saving, setSaving] = useState(false);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);
  const activeCashSession = data.cashSessions.find((s) => s.status === 'abierta') ?? null;

  const getAutoLateFee = (r: Receivable): number => {
    if (!isOverdue(r.nextDueDate, r.balanceDue) || defaultLateFeePct <= 0) return 0;
    const base = Math.min(r.balanceDue, r.installmentAmount || r.balanceDue);
    return roundMoney(base * (defaultLateFeePct / 100));
  };

  const aging = useMemo(() => {
    const totals = { corriente: 0, d30: 0, d60: 0, d60plus: 0, total: 0 };
    for (const r of data.receivables) {
      if (r.balanceDue <= 0.01) continue;
      totals.total += r.balanceDue;
      const b = agingBucket(r.nextDueDate, r.balanceDue);
      if (b === 'corriente') totals.corriente += r.balanceDue;
      else if (b === '1-30') totals.d30 += r.balanceDue;
      else if (b === '31-60') totals.d60 += r.balanceDue;
      else if (b === '+60') totals.d60plus += r.balanceDue;
    }
    return totals;
  }, [data.receivables]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const today = todayISO();
    const rows = data.receivables.filter((r) => {
      if (filter === 'activas' && r.balanceDue <= 0.01) return false;
      if (filter === 'ruta' && (r.balanceDue <= 0.01 || r.nextDueDate.slice(0, 10) > today)) return false;
      if (filter === 'vencidas' && !isOverdue(r.nextDueDate, r.balanceDue)) return false;
      if (filter === 'apartados' && !(r.kind === 'apartado' && r.balanceDue > 0.01)) return false;
      if (filter === 'liquidadas' && r.balanceDue > 0.01) return false;
      if (!q) return true;
      return (
        r.customerName.toLowerCase().includes(q) ||
        r.folio.toLowerCase().includes(q) ||
        (r.notes ?? '').toLowerCase().includes(q)
      );
    });
    if (filter === 'ruta') {
      return [...rows].sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));
    }
    return rows;
  }, [data.receivables, filter, search]);

  const routeSuggestedTotal = useMemo(
    () =>
      roundMoney(
        filtered.reduce(
          (acc, r) => acc + Math.min(r.balanceDue, r.installmentAmount || r.balanceDue),
          0,
        ),
      ),
    [filtered],
  );

  const downloadFilteredCxC = () => {
    exportExcel(
      `nexo_pos_cxc_${filter}.xlsx`,
      ['Folio', 'Cliente', 'Telefono', 'Tipo', 'Total', 'Abonado', 'Saldo', 'ProximoVencimiento', 'Estado'],
      filtered.map((r) => [
        r.folio,
        r.customerName,
        r.customerPhone ?? '',
        r.kind,
        r.totalWithInterest,
        r.paidAmount,
        r.balanceDue,
        r.nextDueDate,
        r.status,
      ]),
      'Cuentas por cobrar',
    );
  };

  const openHistory = async (r: Receivable) => {
    setHistoryTarget(r);
    setHistoryRows([]);
    const rows = await getReceivablePayments(storeId, r.id);
    setHistoryRows(rows);
  };

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setPayError(null);
    if (isDateInClosedPeriod(todayISO(), data.store?.closedPeriodUntil)) {
      setPayError(`Periodo cerrado hasta ${data.store?.closedPeriodUntil}: no puedes registrar abonos en fechas cerradas.`);
      return;
    }
    const amt = Number(payAmount) || 0;
    const lateFee = canOverrideCreditTerms
      ? Math.max(0, roundMoney(Number(lateFeeInput) || 0))
      : getAutoLateFee(payTarget);
    if (amt <= 0) return;
    if (payMethod === 'efectivo' && !activeCashSession) {
      setPayError('La caja está cerrada. Abre un turno antes de registrar abonos en efectivo.');
      return;
    }
    setSaving(true);
    try {
      const cust = data.customers.find((c) => c.id === payTarget.customerId);
      await recordReceivablePayment(storeId, payTarget, cust, amt, payMethod, payNotes, activeCashSession, lateFee);
      setPayTarget(null);
      setPayAmount('');
      setLateFeeInput('0');
      setPayNotes('');
      setPayError(null);
      await onReload();
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'No se pudo registrar el abono.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeliverApartado = async (r: Receivable) => {
    setSaving(true);
    try {
      await markApartadoDelivered(storeId, r, data.products);
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const handleWaiveLateFee = (r: Receivable) => {
    if (isDateInClosedPeriod(todayISO(), data.store?.closedPeriodUntil)) {
      return;
    }
    const waived = roundMoney(Math.max(0, r.lateFeeAmount ?? 0));
    if (waived <= 0) return;
    const run = async () => {
      setSaving(true);
      try {
        const cust = data.customers.find((c) => c.id === r.customerId);
        await waiveReceivableLateFee(storeId, r, cust);
        await onReload();
      } finally {
        setSaving(false);
      }
    };
    if (!canWaiveLateFee && onRequestSupervisorAuth) {
      onRequestSupervisorAuth(
        () => {
          void run();
        },
        `Autorizar condonación de mora por ${money(waived)} en ${r.folio} (${r.customerName}).`,
      );
      return;
    }
    void run();
  };

  const handleCancelApartado = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setCancelError(null);
    setSaving(true);
    try {
      const cust = data.customers.find((c) => c.id === cancelTarget.customerId);
      await cancelApartadoWithPolicy(storeId, cancelTarget, cust, {
        penaltyAmount: Number(cancelPenalty) || 0,
        refundMethod: cancelRefundMethod,
        reason: cancelReason,
        activeCashSession,
        products: data.products,
      });
      setCancelTarget(null);
      setCancelPenalty('0');
      setCancelReason('');
      await onReload();
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : 'No se pudo cancelar el apartado.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cust = data.customers.find((c) => c.id === newCustomerId);
    if (!cust) return;
    setSaving(true);
    try {
      await createManualReceivable(storeId, cust, {
        kind: newKind,
        concept: newConcept || `Saldo ${newKind}`,
        originalAmount: Number(newAmount) || 0,
        downPayment: Number(newDown) || 0,
        interestRate: canOverrideCreditTerms ? Number(newInterest) || 0 : defaultCreditInterestRate,
        installmentCount: canOverrideCreditTerms ? Math.max(1, Number(newCount) || 1) : defaultCreditInstallments,
        frequency: canOverrideCreditTerms ? newFreq : defaultCreditFrequency,
        firstDueDate: newDue,
      });
      setCreateOpen(false);
      setNewConcept('');
      setNewAmount('');
      setNewDown('0');
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Aging Summary */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-500">Cartera total</div>
          <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">{money(aging.total)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Al corriente</div>
          <div className="mt-1 font-mono text-lg font-bold text-[#0D6E62] tabular-nums">{money(aging.corriente)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">1–30 días</div>
          <div className="mt-1 font-mono text-lg font-bold text-[#B45309] tabular-nums">{money(aging.d30)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">31–60 días</div>
          <div className="mt-1 font-mono text-lg font-bold text-[#B91C1C] tabular-nums">{money(aging.d60)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">+60 días</div>
          <div className="mt-1 font-mono text-lg font-bold text-[#B91C1C] tabular-nums">{money(aging.d60plus)}</div>
        </div>
      </section>

      {/* Customer Lookup & Direct Payment Card */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-900">
              Consulta Rápida por Cliente (Perfil y Compras Pendientes)
            </h3>
            <p className="text-xs text-slate-500">
              Ingresa o selecciona un cliente para ver su información, límite de crédito y todas sus compras pendientes por pagar.
            </p>
          </div>
          <select
            value={lookupCustomerId}
            onChange={(e) => setLookupCustomerId(e.target.value)}
            className="min-h-[40px] text-xs border border-slate-200 rounded-xl px-3 bg-white text-slate-800 font-medium max-w-sm w-full"
          >
            <option value="">Elegir cliente por nombre o teléfono...</option>
            {data.customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} {c.phone ? `(${c.phone})` : ''} — Saldo: {money(c.creditBalance)}
              </option>
            ))}
          </select>
        </div>

        {lookupCustomer ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="text-[11px] text-slate-500">Nombre del cliente</div>
                <div className="mt-0.5 text-xs font-bold text-slate-900 truncate">{lookupCustomer.name}</div>
                <div className="text-[10px] text-slate-500 font-mono">{lookupCustomer.phone || 'Sin teléfono'}</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="text-[11px] text-slate-500">Dirección</div>
                <div className="mt-0.5 text-xs font-semibold text-slate-800 truncate">{lookupCustomer.address || '—'}</div>
                <div className="text-[10px] text-slate-400">Socio desde: {formatDateShort(lookupCustomer.createdAt)}</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="text-[11px] text-slate-500">Límite de crédito</div>
                <div className="mt-0.5 font-mono text-xs font-bold text-slate-900 tabular-nums">{money(lookupCustomer.creditLimit)}</div>
                <div className="text-[10px] text-[#0D6E62]">Disponible: {money(Math.max(0, lookupCustomer.creditLimit - lookupCustomer.creditBalance))}</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="text-[11px] text-slate-500">Saldo actual total</div>
                <div className="mt-0.5 font-mono text-xs font-bold text-[#B45309] tabular-nums">{money(lookupCustomer.creditBalance)}</div>
                <div className="text-[10px] text-slate-500">{lookupCustomerReceivables.length} cuenta(s) pendiente(s)</div>
              </div>
            </div>

            <div>
              <div className="text-xs font-bold text-slate-900 mb-2">
                Todas sus compras pendientes por pagar ({lookupCustomerReceivables.length})
              </div>
              {lookupCustomerReceivables.length === 0 ? (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
                  ¡Este cliente no tiene compras pendientes por pagar! Su cuenta está al corriente.
                </div>
              ) : (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="text-left px-4 py-2.5 font-medium">Folio / Concepto</th>
                        <th className="text-left px-3 py-2.5 font-medium">Tipo</th>
                        <th className="text-left px-3 py-2.5 font-medium">Próximo vencimiento</th>
                        <th className="text-right px-3 py-2.5 font-medium">Total</th>
                        <th className="text-right px-3 py-2.5 font-medium">Abonado</th>
                        <th className="text-right px-3 py-2.5 font-medium">Saldo pendiente</th>
                        <th className="text-right px-4 py-2.5 font-medium">Opción de pago</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {lookupCustomerReceivables.map((r) => {
                        const overdue = isOverdue(r.nextDueDate, r.balanceDue);
                        return (
                          <tr key={r.id}>
                            <td className="px-4 py-3">
                              <div className="font-mono font-semibold text-slate-900">{r.folio}</div>
                              <div className="text-[11px] text-slate-500 truncate max-w-xs">{r.notes || r.kind}</div>
                            </td>
                            <td className="px-3 py-3 capitalize text-slate-700">{r.kind}</td>
                            <td className={`px-3 py-3 font-mono ${overdue ? 'text-[#B91C1C] font-semibold' : 'text-slate-600'}`}>
                              {formatDateShort(r.nextDueDate)} {overdue ? '(Vencida)' : ''}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">{money(r.totalWithInterest)}</td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-[#0D6E62]">{money(r.paidAmount)}</td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-slate-900">{money(r.balanceDue)}</td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  const autoFee = getAutoLateFee(r);
                                  setPayError(null);
                                  setPayTarget(r);
                                  setLateFeeInput(String(autoFee));
                                  setPayAmount(
                                    String(roundMoney(Math.min(r.balanceDue + autoFee, (r.installmentAmount || r.balanceDue) + autoFee))),
                                  );
                                }}
                                className="px-3 py-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg cursor-pointer"
                              >
                                Seleccionar cuenta y abonar
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
            Selecciona un cliente arriba para desglosar su información completa (nombre, dirección, socio desde, límite de crédito) y todas sus compras pendientes por pagar.
          </div>
        )}
      </section>

      {/* Filters + Add */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
          {([
            ['activas', 'Activas'],
            ['ruta', 'Ruta de hoy'],
            ['vencidas', 'Vencidas'],
            ['apartados', 'Apartados'],
            ['liquidadas', 'Liquidadas'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
                filter === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Buscar cliente o folio..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="min-h-[40px] w-48 sm:w-56 bg-white border border-slate-200 rounded-lg pl-8 pr-3 text-xs focus:outline-none focus:border-[#0D6E62]"
            />
          </div>
          {filter === 'ruta' && filtered.length > 0 && (
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[40px] flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg px-3 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimir ruta</span>
            </button>
          )}
          <button
            type="button"
            onClick={downloadFilteredCxC}
            className="min-h-[40px] flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
            <span>Exportar Excel</span>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={() => {
                setNewInterest(String(defaultCreditInterestRate));
                setNewCount(String(defaultCreditInstallments));
                setNewFreq(defaultCreditFrequency);
                setNewDue(addFrequencyISO(todayISO(), defaultCreditFrequency, 1));
                setCreateOpen(true);
              }}
              className="min-h-[40px] flex items-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg px-4 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Registrar crédito / fiado</span>
            </button>
          )}
        </div>
      </div>

      {filter === 'ruta' && (
        <div className="bg-[#E6F4F2] border border-[#0D6E62]/30 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="flex items-center gap-2 text-[#0D6E62] font-semibold">
            <MapPin className="w-4 h-4 shrink-0" />
            <span>
              Ruta de cobranza ({filtered.length} cliente{filtered.length === 1 ? '' : 's'} por cobrar hoy o vencidos)
            </span>
          </span>
          <span className="font-mono font-bold text-slate-900">
            Meta sugerida de ruta: {money(routeSuggestedTotal)}
          </span>
        </div>
      )}

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            No hay cuentas por cobrar en esta vista.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500">
                  <th className="text-left font-medium px-5 py-2.5">Folio / Cliente</th>
                  <th className="text-left font-medium px-3 py-2.5">Tipo / Plan</th>
                  <th className="text-left font-medium px-3 py-2.5">Próx. vence</th>
                  <th className="text-right font-medium px-3 py-2.5">Total</th>
                  <th className="text-right font-medium px-3 py-2.5">Abonado</th>
                  <th className="text-right font-medium px-3 py-2.5">Saldo</th>
                  <th className="text-right font-medium px-5 py-2.5">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((r) => {
                  const overdue = isOverdue(r.nextDueDate, r.balanceDue);
                  const daysLate = overdue ? Math.max(1, -daysUntil(r.nextDueDate)) : 0;
                  const cust = data.customers.find((c) => c.id === r.customerId);
                  const suggestedPay = Math.min(r.balanceDue, r.installmentAmount || r.balanceDue);
                  const msg = `Hola ${r.customerName}, te recordamos tu saldo pendiente en ${data.store?.name ?? 'la tienda'} (Folio ${r.folio}): ${money(r.balanceDue)}. Próximo pago sugerido: ${money(suggestedPay)} con vencimiento ${formatDateShort(r.nextDueDate)}.`;
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3">
                        <div className="font-semibold text-slate-900">{r.customerName}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {r.folio} · {r.notes || 'Venta a crédito'}
                        </div>
                        {filter === 'ruta' && (cust?.address || r.customerPhone) && (
                          <div className="text-[11px] text-[#0D6E62] mt-0.5">
                            {cust?.address ? `Dir: ${cust.address}` : ''}
                            {cust?.address && r.customerPhone ? ' · ' : ''}
                            {r.customerPhone ? `Tel: ${r.customerPhone}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-600 whitespace-nowrap">
                        <div>
                          <span className="capitalize">{r.kind}</span> · {r.paidInstallments}/{r.installmentCount} ({r.frequency})
                        </div>
                        {r.kind === 'apartado' && (
                          <div
                            className={`text-[10px] font-semibold mt-0.5 ${
                              r.merchandiseStatus === 'cancelada'
                                ? 'text-[#B91C1C]'
                                : r.merchandiseStatus === 'entregada'
                                ? 'text-[#0D6E62]'
                                : r.balanceDue <= 0.01
                                ? 'text-[#0D6E62]'
                                : 'text-[#B45309]'
                            }`}
                          >
                            {r.merchandiseStatus === 'cancelada'
                              ? 'Apartado cancelado'
                              : r.merchandiseStatus === 'entregada'
                              ? 'Mercancía entregada'
                              : r.balanceDue <= 0.01
                              ? 'Liquidado · Listo para entregar'
                              : 'Mercancía apartada en tienda'}
                          </div>
                        )}
                        {(r.lateFeeAmount ?? 0) > 0 && (
                          <div className="flex items-center gap-2 text-[10px] font-mono text-[#B91C1C]">
                            <span>Mora acumulada: {money(r.lateFeeAmount ?? 0)}</span>
                            {!readOnly && (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => handleWaiveLateFee(r)}
                                className="no-print font-sans font-semibold text-[#0D6E62] hover:underline cursor-pointer disabled:opacity-50"
                              >
                                Condonar
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className={`px-3 py-3 text-xs font-mono whitespace-nowrap ${overdue ? 'text-[#B91C1C] font-semibold' : r.balanceDue <= 0 ? 'text-[#0D6E62]' : 'text-slate-600'}`}>
                        {r.balanceDue <= 0 ? 'Liquidada' : `${formatDateShort(r.nextDueDate)}${overdue ? ` · ${daysLate}d mora` : ''}`}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                        {money(r.totalWithInterest)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-xs text-[#0D6E62] whitespace-nowrap">
                        {money(r.paidAmount)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-xs font-bold text-slate-900 whitespace-nowrap">
                        {money(r.balanceDue)}
                      </td>
                      <td className="no-print px-5 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {!readOnly && r.balanceDue > 0.01 && (
                            <button
                              type="button"
                              onClick={() => {
                                const autoFee = getAutoLateFee(r);
                                setPayError(null);
                                setPayTarget(r);
                                setLateFeeInput(String(autoFee));
                                setPayAmount(
                                  String(roundMoney(Math.min(r.balanceDue + autoFee, suggestedPay + autoFee))),
                                );
                              }}
                              className="px-2.5 py-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg cursor-pointer"
                            >
                              Abonar
                            </button>
                          )}
                          {!readOnly && r.kind === 'apartado' &&
                            r.balanceDue <= 0.01 &&
                            r.merchandiseStatus !== 'entregada' &&
                            r.merchandiseStatus !== 'cancelada' && (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => handleDeliverApartado(r)}
                                className="px-2.5 py-1.5 bg-[#E6F4F2] hover:bg-[#d4ebe8] text-[#0D6E62] text-xs font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer"
                                title="Marcar mercancía como entregada al cliente"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Entregar</span>
                              </button>
                            )}
                          {!readOnly && r.kind === 'apartado' && r.balanceDue > 0.01 && (
                            <button
                              type="button"
                              onClick={() => {
                                setCancelTarget(r);
                                setCancelPenalty('0');
                                setCancelRefundMethod('nota_credito');
                                setCancelReason('');
                                setCancelError(null);
                              }}
                              className="p-1.5 rounded-lg text-[#B91C1C] hover:bg-red-50 cursor-pointer"
                              title="Cancelar apartado con política de devolución"
                            >
                              <RotateCcw className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setScheduleTarget(r)}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                            title="Calendario de pagos"
                          >
                            <CalendarDays className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setContractTarget(r);
                              setAvalName(cust?.guarantorName ?? '');
                            }}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                            title="Pagaré / Contrato de crédito"
                          >
                            <FileSignature className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openHistory(r)}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                            title="Historial de abonos"
                          >
                            <Wallet className="w-4 h-4" />
                          </button>
                          {r.saleId && (
                            <button
                              type="button"
                              onClick={() => openSaleItems(r)}
                              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                              title="Ver artículos y desglose del ticket"
                            >
                              <ListOrdered className="w-4 h-4 text-[#0D6E62]" />
                            </button>
                          )}
                          {r.balanceDue > 0.01 && (
                            <a
                              href={whatsappUrl(r.customerPhone, msg)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 rounded-lg text-[#0D6E62] hover:bg-[#E6F4F2]"
                              title="Recordar por WhatsApp"
                            >
                              <MessageCircle className="w-4 h-4" />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* PAYMENT MODAL */}
      {payTarget && (() => {
        const payOverdue = isOverdue(payTarget.nextDueDate, payTarget.balanceDue);
        const daysLate = payOverdue ? Math.max(1, -daysUntil(payTarget.nextDueDate)) : 0;
        const autoFee = getAutoLateFee(payTarget);
        const lateFee = canOverrideCreditTerms
          ? Math.max(0, roundMoney(Number(lateFeeInput) || 0))
          : autoFee;
        const maxAllowed = roundMoney(payTarget.balanceDue + lateFee);
        const currentAmt = Math.min(maxAllowed, Math.max(0, Number(payAmount) || 0));
        const projectedRemaining = roundMoney(Math.max(0, maxAllowed - currentAmt));
        const feeBase = Math.min(payTarget.balanceDue, payTarget.installmentAmount || payTarget.balanceDue);

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <form onSubmit={handlePay} className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-slate-900">Registrar abono</h3>
                <button type="button" onClick={() => setPayTarget(null)} className="p-1 text-slate-400 cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="text-xs text-slate-600 space-y-1">
                <div className="font-semibold text-slate-900">{payTarget.customerName}</div>
                <div>{payTarget.folio} · Saldo actual: <span className="font-mono font-semibold">{money(payTarget.balanceDue)}</span></div>
                {payOverdue && (
                  <div className="text-[#B91C1C] font-semibold">
                    Atraso de {daysLate} día{daysLate === 1 ? '' : 's'} (vencía {formatDateShort(payTarget.nextDueDate)})
                  </div>
                )}
              </div>

              {payOverdue && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-amber-900">
                      Recargo moratorio ($){!canOverrideCreditTerms ? ` · ${defaultLateFeePct}%` : ''}
                    </label>
                    {canOverrideCreditTerms && (
                      <div className="flex items-center gap-1">
                        {Array.from(new Set([0, 3, 5, 10, ...(defaultLateFeePct > 0 ? [defaultLateFeePct] : [])]))
                          .sort((a, b) => a - b)
                          .map((pct) => {
                            const calc = pct === 0 ? 0 : roundMoney(feeBase * (pct / 100));
                            return (
                              <button
                                key={pct}
                                type="button"
                                onClick={() => {
                                  setLateFeeInput(String(calc));
                                  setPayAmount(String(roundMoney(Math.min(payTarget.balanceDue + calc, feeBase + calc))));
                                }}
                                className="px-2 py-0.5 text-[10px] font-mono rounded border border-amber-300 bg-white text-amber-900 hover:bg-amber-100 cursor-pointer"
                              >
                                {pct === 0 ? '$0' : `${pct}%`}
                              </button>
                            );
                          })}
                      </div>
                    )}
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    readOnly={!canOverrideCreditTerms}
                    disabled={!canOverrideCreditTerms}
                    value={canOverrideCreditTerms ? lateFeeInput : String(lateFee)}
                    onChange={(e) => setLateFeeInput(e.target.value)}
                    className={`w-full min-h-[36px] border border-amber-300 rounded-lg px-2.5 font-mono text-xs ${
                      canOverrideCreditTerms ? 'bg-white' : 'bg-amber-100/70 text-amber-900/80 cursor-not-allowed'
                    }`}
                  />
                  {!canOverrideCreditTerms && (
                    <p className="text-[10px] text-amber-800">
                      Calculado automáticamente desde Configuración → Tienda.
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Monto a abonar</label>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={maxAllowed}
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full min-h-[42px] border border-slate-200 rounded-lg px-3 font-mono text-sm"
                />
                <div className="mt-1 text-[11px] font-mono text-slate-500">
                  Nuevo saldo tras abono: <strong className="text-slate-900">{money(projectedRemaining)}</strong>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Método</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as SimplePaymentMethod)}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm bg-white"
                >
                  <option value="efectivo">Efectivo</option>
                  <option value="tarjeta">Tarjeta</option>
                  <option value="transferencia">Transferencia</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Nota (opcional)</label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm"
                />
              </div>
              {payMethod === 'efectivo' && !activeCashSession && (
                <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-3 py-2.5 text-xs space-y-2">
                  <p>
                    La caja está cerrada. Para recibir abonos en <strong>efectivo</strong> primero abre un turno (tarjeta y transferencia siguen disponibles).
                  </p>
                  {onGoToCash && (
                    <button
                      type="button"
                      onClick={() => {
                        setPayTarget(null);
                        setPayError(null);
                        onGoToCash();
                      }}
                      className="min-h-[34px] px-3 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      Abrir caja
                    </button>
                  )}
                </div>
              )}
              {payError && (
                <div className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {payError}
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPayTarget(null);
                    setPayError(null);
                  }}
                  className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving || (payMethod === 'efectivo' && !activeCashSession)}
                  className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] text-white rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Guardando...' : 'Aplicar abono'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* CANCEL APARTADO MODAL */}
      {cancelTarget && (() => {
        const deposited = roundMoney(cancelTarget.downPayment + cancelTarget.paidAmount);
        const penalty = roundMoney(Math.min(deposited, Math.max(0, Number(cancelPenalty) || 0)));
        const refund = roundMoney(Math.max(0, deposited - penalty));

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <form onSubmit={handleCancelApartado} className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-4 text-sm">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-slate-900">
                  Cancelar apartado · {cancelTarget.folio}
                </h3>
                <button type="button" onClick={() => setCancelTarget(null)} className="p-1 text-slate-400 cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs space-y-1">
                <div className="font-semibold text-slate-900">{cancelTarget.customerName}</div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Total abonado (enganche + pagos):</span>
                  <span className="font-mono font-bold text-slate-900">{money(deposited)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Saldo que quedará cancelado:</span>
                  <span className="font-mono text-slate-600">{money(cancelTarget.balanceDue)}</span>
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-600">Penalización / retención ($)</label>
                  <div className="flex gap-1">
                    {[0, 10, 20].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setCancelPenalty(String(roundMoney(deposited * (pct / 100))))}
                        className="px-2 py-0.5 text-[10px] font-mono rounded border border-slate-200 hover:bg-slate-50 cursor-pointer"
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  min="0"
                  max={deposited}
                  step="0.01"
                  value={cancelPenalty}
                  onChange={(e) => setCancelPenalty(e.target.value)}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Resolución del saldo a favor ({money(refund)})
                </label>
                <select
                  value={cancelRefundMethod}
                  onChange={(e) => setCancelRefundMethod(e.target.value as 'nota_credito' | 'efectivo' | 'ninguno')}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white text-xs"
                >
                  <option value="nota_credito">Generar Nota de crédito canjeable en caja</option>
                  <option value="efectivo">Reembolso en efectivo desde caja</option>
                  <option value="ninguno">Sin devolución (retención total)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Motivo (opcional)</label>
                <input
                  type="text"
                  placeholder="Ej. Cliente desistió de la compra"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                />
              </div>
              {cancelError && (
                <div className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {cancelError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCancelTarget(null)}
                  className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg cursor-pointer"
                >
                  Volver
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold bg-[#B91C1C] hover:bg-[#991B1B] text-white rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Cancelando...' : 'Confirmar cancelación'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* HISTORY MODAL */}
      {historyTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">Abonos de {historyTarget.folio}</h3>
                <p className="text-xs text-slate-500">{historyTarget.customerName}</p>
              </div>
              <button type="button" onClick={() => setHistoryTarget(null)} className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto divide-y divide-slate-100 text-xs">
              {historyRows.length === 0 ? (
                <div className="py-6 text-center text-slate-500">Sin abonos registrados todavía.</div>
              ) : (
                historyRows.map((p) => (
                  <div key={p.id} className="py-3 flex justify-between gap-3">
                    <div>
                      <div className="font-semibold text-slate-900 capitalize">{p.method}</div>
                      <div className="text-slate-500">{formatDateTime(p.createdAt)} · {p.userName}</div>
                      {p.notes && <div className="text-slate-600 mt-0.5">{p.notes}</div>}
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <div className="font-bold text-[#0D6E62]">+{money(p.amount)}</div>
                      <div className="text-slate-400">Resta {money(p.newBalance)}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* MANUAL CREATE MODAL */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleCreate} className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-3.5 text-sm">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">Registrar cuenta por cobrar</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Cliente *</label>
              <select
                required
                value={newCustomerId}
                onChange={(e) => setNewCustomerId(e.target.value)}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white"
              >
                <option value="">Selecciona un cliente...</option>
                {data.customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Modalidad</label>
                <select
                  value={newKind}
                  onChange={(e) => setNewKind(e.target.value as ReceivableKind)}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white"
                >
                  <option value="fiado">Fiado (abarrotes)</option>
                  <option value="credito">Crédito</option>
                  <option value="apartado">Apartado</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Monto total *</label>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="1"
                  value={newAmount}
                  onChange={(e) => setNewAmount(e.target.value)}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
            </div>
            <input
              type="text"
              placeholder="Concepto o descripción de productos"
              value={newConcept}
              onChange={(e) => setNewConcept(e.target.value)}
              className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
            />
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Enganche</label>
                <input
                  type="number"
                  min="0"
                  value={newDown}
                  onChange={(e) => setNewDown(e.target.value)}
                  className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Interés %</label>
                <input
                  type="number"
                  min="0"
                  readOnly={!canOverrideCreditTerms}
                  disabled={!canOverrideCreditTerms}
                  value={canOverrideCreditTerms ? newInterest : String(defaultCreditInterestRate)}
                  onChange={(e) => setNewInterest(e.target.value)}
                  className={`w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 font-mono text-xs ${
                    canOverrideCreditTerms ? '' : 'bg-slate-100 text-slate-500 cursor-not-allowed'
                  }`}
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Pagos</label>
                <input
                  type="number"
                  min="1"
                  readOnly={!canOverrideCreditTerms}
                  disabled={!canOverrideCreditTerms}
                  value={canOverrideCreditTerms ? newCount : String(defaultCreditInstallments)}
                  onChange={(e) => setNewCount(e.target.value)}
                  className={`w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 font-mono text-xs ${
                    canOverrideCreditTerms ? '' : 'bg-slate-100 text-slate-500 cursor-not-allowed'
                  }`}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Frecuencia</label>
                <select
                  disabled={!canOverrideCreditTerms}
                  value={canOverrideCreditTerms ? newFreq : defaultCreditFrequency}
                  onChange={(e) => setNewFreq(e.target.value as PayFrequency)}
                  className={`w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs ${
                    canOverrideCreditTerms ? 'bg-white' : 'bg-slate-100 text-slate-500 cursor-not-allowed'
                  }`}
                >
                  <option value="semanal">Semanal</option>
                  <option value="quincenal">Quincenal</option>
                  <option value="mensual">Mensual</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">1er vencimiento</label>
                <input
                  type="date"
                  value={newDue}
                  onChange={(e) => setNewDue(e.target.value)}
                  className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs"
                />
              </div>
            </div>
            {!canOverrideCreditTerms && (
              <p className="text-[11px] text-slate-500">
                Interés, plazo y frecuencia fijados desde Configuración → Tienda.
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg cursor-pointer">
                Cancelar
              </button>
              <button type="submit" disabled={saving || !newCustomerId} className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] text-white rounded-lg cursor-pointer disabled:opacity-50">
                Guardar cuenta
              </button>
            </div>
          </form>
        </div>
      )}

      {/* AMORTIZATION SCHEDULE MODAL */}
      {scheduleTarget && (() => {
        const count = Math.max(1, scheduleTarget.installmentCount || 1);
        const pendingCount = Math.max(0, count - scheduleTarget.paidInstallments);
        const rows = Array.from({ length: count }, (_, idx) => {
          const num = idx + 1;
          const isPaid = num <= scheduleTarget.paidInstallments || scheduleTarget.balanceDue <= 0.01;
          const offset = num - scheduleTarget.paidInstallments - 1;
          const dateStr = isPaid
            ? 'Pagada'
            : offset === 0
            ? formatDateShort(scheduleTarget.nextDueDate)
            : formatDateShort(addFrequencyISO(scheduleTarget.nextDueDate, scheduleTarget.frequency, offset));
          const amount =
            num === count
              ? Math.max(0, scheduleTarget.totalWithInterest - scheduleTarget.installmentAmount * (count - 1))
              : scheduleTarget.installmentAmount;
          return { num, isPaid, dateStr, amount };
        });

        const waScheduleMsg = [
          `*${data.store?.name ?? 'Nexo POS'}* — Plan de pagos`,
          `Folio: ${scheduleTarget.folio} · Cliente: ${scheduleTarget.customerName}`,
          `Total financiado: ${money(scheduleTarget.totalWithInterest)} · Saldo actual: ${money(scheduleTarget.balanceDue)}`,
          '',
          ...rows.map((r) => `${r.num}. ${r.dateStr} — ${money(r.amount)} ${r.isPaid ? '(Cubierta)' : '(Pendiente)'}`),
          '',
          pendingCount > 0 ? `Pagos restantes: ${pendingCount}` : 'Cuenta liquidada. ¡Gracias!',
        ].join('\n');

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full max-h-[88vh] flex flex-col overflow-hidden">
              <div className="no-print px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h3 className="font-display text-base font-bold text-slate-900">
                    Tabla de pagos · {scheduleTarget.folio}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {scheduleTarget.customerName} · {count} pagos {scheduleTarget.frequency}es
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setScheduleTarget(null)}
                  className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-4">
                <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs">
                  <div>
                    <div className="text-[10px] text-slate-500">Total plan</div>
                    <div className="font-mono font-bold text-slate-900 tabular-nums">{money(scheduleTarget.totalWithInterest)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Abonado</div>
                    <div className="font-mono font-bold text-[#0D6E62] tabular-nums">{money(scheduleTarget.paidAmount)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Resta</div>
                    <div className="font-mono font-bold text-[#B45309] tabular-nums">{money(scheduleTarget.balanceDue)}</div>
                  </div>
                </div>

                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="text-left py-2 font-medium">#</th>
                      <th className="text-left py-2 font-medium">Fecha</th>
                      <th className="text-right py-2 font-medium">Cuota</th>
                      <th className="text-right py-2 font-medium">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((row) => (
                      <tr key={row.num}>
                        <td className="py-2 font-mono text-slate-500">{row.num}</td>
                        <td className="py-2 font-mono text-slate-800">{row.dateStr}</td>
                        <td className="py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {money(row.amount)}
                        </td>
                        <td className={`py-2 text-right font-medium ${row.isPaid ? 'text-[#0D6E62]' : 'text-slate-500'}`}>
                          {row.isPaid ? 'Pagada' : 'Pendiente'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="no-print px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex-1 min-h-[40px] flex items-center justify-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>Imprimir</span>
                </button>
                <a
                  href={whatsappUrl(scheduleTarget.customerPhone, waScheduleMsg)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 min-h-[40px] flex items-center justify-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Enviar plan</span>
                </a>
              </div>
            </div>
          </div>
        );
      })()}

      {/* PAGARE / CONTRATO DE CREDITO MODAL */}
      {contractTarget && (() => {
        const cust = data.customers.find((c) => c.id === contractTarget.customerId);
        const count = Math.max(1, contractTarget.installmentCount || 1);
        const lastDueDate = addFrequencyISO(
          contractTarget.nextDueDate,
          contractTarget.frequency,
          Math.max(0, count - contractTarget.paidInstallments - 1),
        );
        const storeName = data.store?.name ?? 'Nexo POS';
        const storeAddress = data.store?.address ?? '';
        const storePhone = data.store?.phone ?? '';
        const issueDate = formatDateShort(todayISO());
        const docTitle =
          contractTarget.kind === 'apartado' ? 'CONTRATO DE APARTADO' : 'PAGARÉ Y CONTRATO DE CRÉDITO';

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
              <div className="no-print px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h3 className="font-display text-base font-bold text-slate-900">
                    Pagaré / Contrato · {contractTarget.folio}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Documento imprimible para firma del cliente
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setContractTarget(null)}
                  className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="no-print px-5 py-3 bg-slate-50 border-b border-slate-200">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Nombre del aval o testigo (opcional, aparece en la impresión)
                </label>
                <input
                  type="text"
                  placeholder="Ej. María López Hernández"
                  value={avalName}
                  onChange={(e) => setAvalName(e.target.value)}
                  className="w-full min-h-[36px] bg-white border border-slate-200 rounded-lg px-3 text-xs focus:outline-none focus:border-[#0D6E62]"
                />
              </div>

              <div className="p-6 overflow-y-auto space-y-5 text-xs text-slate-800 leading-relaxed">
                {/* Header */}
                <div className="flex items-start justify-between gap-4 border-b-2 border-slate-900 pb-3">
                  <div>
                    <div className="font-display text-base font-bold text-slate-900">{storeName}</div>
                    {storeAddress && <div className="text-[11px] text-slate-600">{storeAddress}</div>}
                    {storePhone && <div className="text-[11px] text-slate-600">Tel: {storePhone}</div>}
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-bold text-slate-900 text-xs">{docTitle}</div>
                    <div className="text-[11px] text-slate-600">Folio: {contractTarget.folio}</div>
                    <div className="text-[11px] text-slate-600">Fecha: {issueDate}</div>
                  </div>
                </div>

                {/* Parties & Summary */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="border border-slate-200 rounded-lg p-3 space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                      Datos del deudor / cliente
                    </div>
                    <div className="font-semibold text-slate-900">{contractTarget.customerName}</div>
                    {contractTarget.customerPhone && (
                      <div className="text-[11px] text-slate-600">Tel: {contractTarget.customerPhone}</div>
                    )}
                    {cust?.address && (
                      <div className="text-[11px] text-slate-600">Domicilio: {cust.address}</div>
                    )}
                    {cust?.rfcOrId && (
                      <div className="text-[11px] text-slate-600 font-mono">RFC / ID: {cust.rfcOrId}</div>
                    )}
                  </div>

                  <div className="border border-slate-200 rounded-lg p-3 space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                      Resumen financiero
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Precio total:</span>
                      <span className="font-mono font-semibold">{money(contractTarget.originalAmount)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Enganche / anticipo:</span>
                      <span className="font-mono">{money(contractTarget.downPayment)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Monto financiado:</span>
                      <span className="font-mono">{money(contractTarget.financedAmount)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Interés pactado:</span>
                      <span className="font-mono">{contractTarget.interestRate}%</span>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-slate-200 font-bold text-slate-900">
                      <span>Total a pagar:</span>
                      <span className="font-mono">{money(contractTarget.totalWithInterest)}</span>
                    </div>
                  </div>
                </div>

                {/* Plan */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50 border border-slate-200 rounded-lg p-3 text-center">
                  <div>
                    <div className="text-[10px] text-slate-500">Núm. pagos</div>
                    <div className="font-mono font-bold text-slate-900">{count} ({contractTarget.frequency})</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Monto por cuota</div>
                    <div className="font-mono font-bold text-slate-900">{money(contractTarget.installmentAmount)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Próx. vencimiento</div>
                    <div className="font-mono font-bold text-slate-900">{formatDateShort(contractTarget.nextDueDate)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Último vencimiento</div>
                    <div className="font-mono font-bold text-slate-900">{formatDateShort(lastDueDate)}</div>
                  </div>
                </div>

                {contractTarget.notes && (
                  <div className="text-[11px] text-slate-700">
                    <span className="font-semibold">Concepto / mercancía:</span> {contractTarget.notes}
                  </div>
                )}

                {/* Promissory clause */}
                <div className="border border-slate-300 rounded-lg p-4 space-y-2 text-[11px] text-slate-800 text-justify">
                  <div className="font-bold uppercase tracking-wide text-slate-900">
                    {contractTarget.kind === 'apartado' ? 'Cláusulas del apartado' : 'Pagaré'}
                  </div>
                  {contractTarget.kind === 'apartado' ? (
                    <p>
                      Por medio del presente documento, <strong className="font-semibold">{contractTarget.customerName}</strong> conviene con{' '}
                      <strong className="font-semibold">{storeName}</strong> el apartado de la mercancía descrita por un importe total de{' '}
                      <strong className="font-mono">{money(contractTarget.originalAmount)}</strong>, dejando un anticipo de{' '}
                      <strong className="font-mono">{money(contractTarget.downPayment)}</strong> y comprometiéndose a liquidar el saldo pendiente de{' '}
                      <strong className="font-mono">{money(contractTarget.balanceDue)}</strong> mediante{' '}
                      <strong>{count}</strong> abonos de frecuencia <strong>{contractTarget.frequency}</strong> por{' '}
                      <strong className="font-mono">{money(contractTarget.installmentAmount)}</strong> cada uno, con fecha límite al{' '}
                      <strong>{formatDateShort(lastDueDate)}</strong>. La mercancía se entregará una vez liquidado el 100% del saldo.
                    </p>
                  ) : (
                    <p>
                      Debo y pagaré incondicionalmente por este pagaré a la orden de{' '}
                      <strong className="font-semibold">{storeName}</strong> en su domicilio ubicado en{' '}
                      <strong>{storeAddress || 'la ciudad correspondiente'}</strong>, la cantidad total de{' '}
                      <strong className="font-mono">{money(contractTarget.totalWithInterest)}</strong> ({currency}), valor recibido en mercancía a mi entera satisfacción.
                      El pago se realizará en <strong>{count}</strong> parcialidades de frecuencia{' '}
                      <strong>{contractTarget.frequency}</strong> por importe de{' '}
                      <strong className="font-mono">{money(contractTarget.installmentAmount)}</strong> cada una, venciendo la siguiente el{' '}
                      <strong>{formatDateShort(contractTarget.nextDueDate)}</strong> y la última el{' '}
                      <strong>{formatDateShort(lastDueDate)}</strong>. La falta de pago oportuno de una o más parcialidades dará por vencido anticipadamente el saldo insoluto total.
                      Saldo actual al día de emisión ({issueDate}):{' '}
                      <strong className="font-mono">{money(contractTarget.balanceDue)}</strong>.
                    </p>
                  )}
                </div>

                {/* Signatures */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-10 text-center text-[11px]">
                  <div>
                    <div className="border-t border-slate-900 pt-1.5 font-semibold text-slate-900">
                      {contractTarget.customerName}
                    </div>
                    <div className="text-slate-500">Firma del cliente / deudor</div>
                  </div>
                  <div>
                    <div className="border-t border-slate-900 pt-1.5 font-semibold text-slate-900">
                      {avalName.trim() || ' '}
                    </div>
                    <div className="text-slate-500">Firma del aval / testigo</div>
                  </div>
                  <div>
                    <div className="border-t border-slate-900 pt-1.5 font-semibold text-slate-900">
                      {storeName}
                    </div>
                    <div className="text-slate-500">Por la tienda</div>
                  </div>
                </div>
              </div>

              <div className="no-print px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setContractTarget(null)}
                  className="px-4 min-h-[40px] text-xs font-medium border border-slate-200 bg-white rounded-lg cursor-pointer hover:bg-slate-100"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[40px] flex items-center justify-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg px-5 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>Imprimir documento</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ITEMS BREAKDOWN MODAL */}
      {itemsTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden text-sm">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  Artículos del ticket · {itemsTarget.folio}
                </h3>
                <p className="text-xs text-slate-500">
                  Cliente: {itemsTarget.customerName} · Saldo pendiente: <strong className="font-mono text-slate-900">{money(itemsTarget.balanceDue)}</strong>
                </p>
              </div>
              <button type="button" onClick={() => setItemsTarget(null)} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3">
              {loadingItems ? (
                <div className="py-8 text-center text-xs text-slate-500">Cargando artículos...</div>
              ) : saleItemsRows.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">No se encontraron artículos para este ticket.</div>
              ) : (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="text-left px-3 py-2 font-medium">Artículo / SKU</th>
                        <th className="text-right px-2 py-2 font-medium">Cant.</th>
                        <th className="text-right px-2 py-2 font-medium">Precio u.</th>
                        <th className="text-right px-3 py-2 font-medium">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {saleItemsRows.map((it, idx) => (
                        <tr key={idx}>
                          <td className="px-3 py-2">
                            <div className="font-semibold text-slate-900">{it.productName}</div>
                            {it.sku && <div className="font-mono text-[10px] text-slate-500">{it.sku}</div>}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums text-slate-700">
                            {it.qty} {it.unit ? UNIT_LABELS[it.unit as keyof typeof UNIT_LABELS] || it.unit : ''}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums text-slate-600">
                            {money(it.unitPrice)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-slate-900">
                            {money(it.total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-[11px] text-slate-500">
                Cada abono realizado se aplica al saldo global de la cuenta por cobrar.
              </p>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end">
              <button type="button" onClick={() => setItemsTarget(null)} className="px-4 py-2 text-xs font-semibold bg-white border border-slate-200 rounded-lg cursor-pointer">
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
