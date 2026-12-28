import { useMemo, useState } from 'react';
import { Download, MessageCircle, Plus, Search, Wallet, X } from 'lucide-react';
import { Payable, PayablePayment, SimplePaymentMethod, StoreSnapshot } from '../../types';
import {
  addDaysISO,
  agingBucket,
  exportExcel,
  formatDateShort,
  formatDateTime,
  formatMoney,
  isDateInClosedPeriod,
  isOverdue,
  todayISO,
  whatsappUrl,
} from '../../utils/format';
import { createPayable, getPayablePayments, recordPayablePayment } from '../../services/posStore';

interface PayablesViewProps {
  storeId: string;
  data: StoreSnapshot;
  readOnly?: boolean;
  onReload: () => Promise<void>;
}

export function PayablesView({ storeId, data, readOnly = false, onReload }: PayablesViewProps) {
  const [filter, setFilter] = useState<'pendientes' | 'vencidas' | 'pagadas'>('pendientes');
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<Payable | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<SimplePaymentMethod>('transferencia');
  const [paySource, setPaySource] = useState<'caja' | 'banco'>('banco');
  const [payNotes, setPayNotes] = useState('');
  const [historyTarget, setHistoryTarget] = useState<Payable | null>(null);
  const [historyRows, setHistoryRows] = useState<PayablePayment[]>([]);

  const [supplierId, setSupplierId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [concept, setConcept] = useState('');
  const [originalAmount, setOriginalAmount] = useState('');
  const [issueDate, setIssueDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState(addDaysISO(todayISO(), 15));
  const [saving, setSaving] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);
  const activeCashSession = data.cashSessions.find((s) => s.status === 'abierta') ?? null;

  const aging = useMemo(() => {
    const totals = { corriente: 0, d30: 0, d60: 0, d60plus: 0, total: 0 };
    for (const p of data.payables) {
      if (p.balanceDue <= 0.01) continue;
      totals.total += p.balanceDue;
      const b = agingBucket(p.dueDate, p.balanceDue);
      if (b === 'corriente') totals.corriente += p.balanceDue;
      else if (b === '1-30') totals.d30 += p.balanceDue;
      else if (b === '31-60') totals.d60 += p.balanceDue;
      else if (b === '+60') totals.d60plus += p.balanceDue;
    }
    return totals;
  }, [data.payables]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.payables.filter((p) => {
      if (filter === 'pendientes' && p.balanceDue <= 0.01) return false;
      if (filter === 'vencidas' && !isOverdue(p.dueDate, p.balanceDue)) return false;
      if (filter === 'pagadas' && p.balanceDue > 0.01) return false;
      if (!q) return true;
      return (
        p.supplierName.toLowerCase().includes(q) ||
        p.invoiceNumber.toLowerCase().includes(q) ||
        p.concept.toLowerCase().includes(q)
      );
    });
  }, [data.payables, filter, search]);

  const downloadFilteredCxP = () => {
    exportExcel(
      `nexo_pos_cxp_${filter}.xlsx`,
      ['Factura', 'Proveedor', 'Concepto', 'Vencimiento', 'Original', 'Pagado', 'Saldo', 'Estado'],
      filtered.map((p) => [
        p.invoiceNumber,
        p.supplierName,
        p.concept,
        p.dueDate,
        p.originalAmount,
        p.paidAmount,
        p.balanceDue,
        p.status,
      ]),
      'Cuentas por pagar',
    );
  };

  const openHistory = async (p: Payable) => {
    setHistoryTarget(p);
    setHistoryRows([]);
    const rows = await getPayablePayments(storeId, p.id);
    setHistoryRows(rows);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const sup = data.suppliers.find((s) => s.id === supplierId);
    if (!sup) return;
    setSaving(true);
    try {
      await createPayable(storeId, sup, {
        invoiceNumber,
        concept: concept || `Factura ${invoiceNumber}`,
        originalAmount: Number(originalAmount) || 0,
        issueDate,
        dueDate,
      });
      setCreateOpen(false);
      setInvoiceNumber('');
      setConcept('');
      setOriginalAmount('');
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    if (isDateInClosedPeriod(todayISO(), data.store?.closedPeriodUntil)) {
      setPayError(`Periodo cerrado hasta ${data.store?.closedPeriodUntil}: no puedes registrar pagos en fechas cerradas.`);
      return;
    }
    setPayError(null);
    const amt = Number(payAmount) || 0;
    if (amt <= 0) return;
    setSaving(true);
    try {
      const sup = data.suppliers.find((s) => s.id === payTarget.supplierId);
      await recordPayablePayment(storeId, payTarget, sup, amt, payMethod, paySource, payNotes, activeCashSession);
      setPayTarget(null);
      setPayAmount('');
      setPayNotes('');
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-500">Total por pagar</div>
          <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">{money(aging.total)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Por vencer</div>
          <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">{money(aging.corriente)}</div>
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

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          {([
            ['pendientes', 'Pendientes'],
            ['vencidas', 'Vencidas'],
            ['pagadas', 'Pagadas'],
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
              placeholder="Buscar proveedor o factura..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="min-h-[40px] w-48 sm:w-56 bg-white border border-slate-200 rounded-lg pl-8 pr-3 text-xs focus:outline-none focus:border-[#0D6E62]"
            />
          </div>
          <button
            type="button"
            onClick={downloadFilteredCxP}
            className="min-h-[40px] flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
            <span>Exportar Excel</span>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="min-h-[40px] flex items-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg px-4 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Registrar factura por pagar</span>
            </button>
          )}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            No hay cuentas por pagar en esta vista.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500">
                  <th className="text-left font-medium px-5 py-2.5">Proveedor / Factura</th>
                  <th className="text-left font-medium px-3 py-2.5">Concepto</th>
                  <th className="text-left font-medium px-3 py-2.5">Vence</th>
                  <th className="text-right font-medium px-3 py-2.5">Original</th>
                  <th className="text-right font-medium px-3 py-2.5">Pagado</th>
                  <th className="text-right font-medium px-3 py-2.5">Saldo</th>
                  <th className="text-right font-medium px-5 py-2.5">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((p) => {
                  const overdue = isOverdue(p.dueDate, p.balanceDue);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3">
                        <div className="font-semibold text-slate-900">{p.supplierName}</div>
                        <div className="text-[11px] font-mono text-slate-500">{p.invoiceNumber}</div>
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-600 max-w-[260px] truncate">{p.concept}</td>
                      <td className={`px-3 py-3 text-xs font-mono whitespace-nowrap ${overdue ? 'text-[#B91C1C] font-semibold' : p.balanceDue <= 0 ? 'text-[#0D6E62]' : 'text-slate-600'}`}>
                        {p.balanceDue <= 0 ? 'Pagada' : `${formatDateShort(p.dueDate)}${overdue ? ' · Vencida' : ''}`}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                        {money(p.originalAmount)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-xs text-[#0D6E62] whitespace-nowrap">
                        {money(p.paidAmount)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-xs font-bold text-slate-900 whitespace-nowrap">
                        {money(p.balanceDue)}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {!readOnly && p.balanceDue > 0.01 && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayTarget(p);
                                setPayAmount(String(p.balanceDue));
                              }}
                              className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                            >
                              Pagar
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openHistory(p)}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                            title="Historial de pagos"
                          >
                            <Wallet className="w-4 h-4" />
                          </button>
                          {(() => {
                            const sup = data.suppliers.find((s) => s.id === p.supplierId);
                            if (!sup?.phone) return null;
                            const msg = `Hola ${sup.contactName || sup.name}, te escribimos de ${data.store?.name ?? 'Nexo POS'} sobre la factura ${p.invoiceNumber} (${money(p.balanceDue)} pendiente, vence ${formatDateShort(p.dueDate)}).`;
                            return (
                              <a
                                href={whatsappUrl(sup.phone, msg)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1.5 rounded-lg text-[#0D6E62] hover:bg-[#E6F4F2]"
                                title="Contactar proveedor por WhatsApp"
                              >
                                <MessageCircle className="w-4 h-4" />
                              </a>
                            );
                          })()}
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

      {/* CREATE PAYABLE MODAL */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleCreate} className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-3.5 text-sm">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">Nueva cuenta por pagar</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Proveedor *</label>
              <select
                required
                value={supplierId}
                onChange={(e) => {
                  const sid = e.target.value;
                  setSupplierId(sid);
                  const sup = data.suppliers.find((s) => s.id === sid);
                  if (sup) setDueDate(addDaysISO(issueDate, sup.paymentTermsDays || 15));
                }}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white"
              >
                <option value="">Selecciona un proveedor...</option>
                {data.suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Núm. factura / nota *</label>
                <input
                  required
                  type="text"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Monto total *</label>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="1"
                  value={originalAmount}
                  onChange={(e) => setOriginalAmount(e.target.value)}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Concepto</label>
              <input
                required
                type="text"
                value={concept}
                onChange={(e) => setConcept(e.target.value)}
                placeholder="Ej. Pedido semanal abarrotes"
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Emisión</label>
                <input
                  type="date"
                  value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)}
                  className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Vencimiento</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg cursor-pointer">
                Cancelar
              </button>
              <button type="submit" disabled={saving || !supplierId} className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] text-white rounded-lg cursor-pointer disabled:opacity-50">
                Guardar factura
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PAY MODAL */}
      {payTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handlePay} className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">Pagar a proveedor</h3>
              <button type="button" onClick={() => setPayTarget(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600">
              <div className="font-semibold text-slate-900">{payTarget.supplierName}</div>
              <div>Factura {payTarget.invoiceNumber} · Saldo: <span className="font-mono font-semibold">{money(payTarget.balanceDue)}</span></div>
            </div>
            {payError && (
              <div className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {payError}
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Monto a pagar</label>
              <input
                required
                type="number"
                step="0.01"
                min="0.01"
                max={payTarget.balanceDue}
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="w-full min-h-[42px] border border-slate-200 rounded-lg px-3 font-mono text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Origen</label>
                <select
                  value={paySource}
                  onChange={(e) => setPaySource(e.target.value as 'caja' | 'banco')}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm bg-white"
                >
                  <option value="banco">Banco / Externo</option>
                  <option value="caja">Efectivo de caja</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Método</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as SimplePaymentMethod)}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm bg-white"
                >
                  <option value="transferencia">Transferencia</option>
                  <option value="efectivo">Efectivo</option>
                  <option value="tarjeta">Tarjeta</option>
                </select>
              </div>
            </div>
            <input
              type="text"
              placeholder="Referencia o nota (opcional)"
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPayTarget(null)} className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg cursor-pointer">
                Cancelar
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg cursor-pointer disabled:opacity-50">
                Registrar pago
              </button>
            </div>
          </form>
        </div>
      )}

      {/* HISTORY MODAL */}
      {historyTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">Pagos a {historyTarget.invoiceNumber}</h3>
                <p className="text-xs text-slate-500">{historyTarget.supplierName}</p>
              </div>
              <button type="button" onClick={() => setHistoryTarget(null)} className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto divide-y divide-slate-100 text-xs">
              {historyRows.length === 0 ? (
                <div className="py-6 text-center text-slate-500">Sin pagos registrados todavía.</div>
              ) : (
                historyRows.map((p) => (
                  <div key={p.id} className="py-3 flex justify-between gap-3">
                    <div>
                      <div className="font-semibold text-slate-900 capitalize">{p.source} · {p.method}</div>
                      <div className="text-slate-500">{formatDateTime(p.createdAt)} · {p.userName}</div>
                      {p.notes && <div className="text-slate-600 mt-0.5">{p.notes}</div>}
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <div className="font-bold text-slate-900">{money(p.amount)}</div>
                      <div className="text-slate-400">Resta {money(p.newBalance)}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
