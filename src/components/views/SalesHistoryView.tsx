import { useMemo, useState } from 'react';
import { useBackTabState } from '../../hooks/useBackStack';
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  Download,
  Plus,
  Printer,
  Search,
  X,
} from 'lucide-react';
import {
  Receivable,
  Sale,
  SaleItem,
  SaleType,
  StoreSnapshot,
} from '../../types';
import { addDaysISO, exportExcel, formatDateShort, formatDateTime, formatMoney, isDateInClosedPeriod, todayISO, toTimestampMs } from '../../utils/format';
import { cancelSaleWithReversal, fetchSalesHistory, getSaleItems, logAuditEvent } from '../../services/posStore';
import { TicketModal } from '../TicketModal';

interface SalesHistoryViewProps {
  storeId: string;
  data: StoreSnapshot;
  onReload: () => Promise<void>;
  onLoadQuoteToPos: (sale: Sale, items: SaleItem[]) => void;
  onCreateQuote?: () => void;
  canCancelSales?: boolean;
  readOnly?: boolean;
  onRequestSupervisorCancel?: (onAuthorized: () => void) => void;
}

export function SalesHistoryView({
  storeId,
  data,
  onReload,
  onLoadQuoteToPos,
  onCreateQuote,
  canCancelSales = true,
  readOnly = false,
  onRequestSupervisorCancel,
}: SalesHistoryViewProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useBackTabState<'todas' | SaleType>('todas', 10);
  const [statusFilter, setStatusFilter] = useState<'todos' | 'completada' | 'pendiente' | 'cancelada'>('todos');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [visibleCount, setVisibleCount] = useState(30);
  const [extraSales, setExtraSales] = useState<Sale[] | null>(null);
  const [salesFetchLimit, setSalesFetchLimit] = useState(150);
  const [loadingMore, setLoadingMore] = useState(false);

  const [loadingTicketId, setLoadingTicketId] = useState<string | null>(null);
  const [loadingQuoteId, setLoadingQuoteId] = useState<string | null>(null);
  const [ticket, setTicket] = useState<{
    sale: Sale;
    items: SaleItem[];
    receivable?: Receivable;
    customerPhone?: string;
  } | null>(null);

  const [cancelTarget, setCancelTarget] = useState<Sale | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);

  const allSales = extraSales ?? data.sales;
  const mayHaveMoreInCloud = allSales.length >= salesFetchLimit;

  const stats = useMemo(() => {
    const valid = allSales.filter((s) => s.status !== 'cancelada' && s.saleType !== 'cotizacion');
    const quotes = allSales.filter((s) => s.saleType === 'cotizacion' && s.status !== 'cancelada');
    const cancelled = allSales.filter((s) => s.status === 'cancelada');
    return {
      validCount: valid.length,
      validTotal: valid.reduce((acc, s) => acc + s.total, 0),
      quotesCount: quotes.length,
      quotesTotal: quotes.reduce((acc, s) => acc + s.total, 0),
      cancelledCount: cancelled.length,
    };
  }, [allSales]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : 0;
    const toMs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : 0;
    return allSales.filter((s) => {
      if (typeFilter !== 'todas' && s.saleType !== typeFilter) return false;
      if (statusFilter !== 'todos' && s.status !== statusFilter) return false;
      if (fromMs || toMs) {
        const ts = toTimestampMs(s.createdAt);
        if (fromMs && ts < fromMs) return false;
        if (toMs && ts > toMs) return false;
      }
      if (!q) return true;
      return (
        s.folio.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        s.itemsSummary.toLowerCase().includes(q) ||
        s.userName.toLowerCase().includes(q)
      );
    });
  }, [allSales, search, typeFilter, statusFilter, dateFrom, dateTo]);

  const visibleSales = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);

  const exportSalesExcel = () => {
    exportExcel(
      `nexo_pos_ventas_historial_${todayISO()}.xlsx`,
      ['Folio', 'Fecha', 'Tipo', 'Cliente', 'MetodoPago', 'Subtotal', 'Descuento', 'IVA', 'Total', 'Enganche', 'Pagado', 'Saldo', 'Estado', 'Cajero', 'Sucursal', 'Articulos'],
      filtered.map((s) => [
        s.folio,
        formatDateTime(s.createdAt),
        s.saleType,
        s.customerName,
        s.paymentMethod,
        s.subtotal,
        s.discount,
        s.tax,
        s.total,
        s.downPayment,
        s.amountPaid,
        s.balanceDue,
        s.status,
        s.userName,
        s.branchName ?? '',
        s.itemsSummary,
      ]),
      'Ventas y cotizaciones',
    );
  };

  const handleLoadMoreFromCloud = async () => {
    setLoadingMore(true);
    setFeedback(null);
    const nextLimit = salesFetchLimit + 150;
    try {
      const rows = await fetchSalesHistory(storeId, nextLimit);
      setExtraSales(rows);
      setSalesFetchLimit(nextLimit);
      setVisibleCount((prev) => prev + 30);
    } catch {
      setFeedback({ kind: 'error', text: 'No se pudo cargar más historial de la nube.' });
    } finally {
      setLoadingMore(false);
    }
  };

  const applyDatePreset = (preset: 'todo' | 'hoy' | '7d' | '30d') => {
    const today = todayISO();
    setVisibleCount(30);
    if (preset === 'todo') {
      setDateFrom('');
      setDateTo('');
    } else if (preset === 'hoy') {
      setDateFrom(today);
      setDateTo(today);
    } else if (preset === '7d') {
      setDateFrom(addDaysISO(today, -6));
      setDateTo(today);
    } else {
      setDateFrom(addDaysISO(today, -29));
      setDateTo(today);
    }
  };

  const openTicket = async (sale: Sale) => {
    setFeedback(null);
    setLoadingTicketId(sale.id);
    try {
      const items = await getSaleItems(storeId, sale.id);
      const receivable = data.receivables.find((r) => r.saleId === sale.id);
      const customer = sale.customerId ? data.customers.find((c) => c.id === sale.customerId) : undefined;
      setTicket({
        sale,
        items,
        receivable,
        customerPhone: customer?.phone,
      });
    } catch {
      setFeedback({ kind: 'error', text: 'No se pudieron cargar las partidas del ticket.' });
    } finally {
      setLoadingTicketId(null);
    }
  };

  const handleConvertQuote = async (sale: Sale) => {
    setFeedback(null);
    setLoadingQuoteId(sale.id);
    try {
      const items = await getSaleItems(storeId, sale.id);
      if (items.length === 0) {
        setFeedback({ kind: 'error', text: 'Esta cotización no tiene partidas guardadas para cargar a caja.' });
        return;
      }
      onLoadQuoteToPos(sale, items);
    } catch {
      setFeedback({ kind: 'error', text: 'No se pudo cargar la cotización a Caja POS.' });
    } finally {
      setLoadingQuoteId(null);
    }
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    if (isDateInClosedPeriod(cancelTarget.createdAt, data.store?.closedPeriodUntil)) {
      setCancelTarget(null);
      setFeedback({
        kind: 'error',
        text: `Periodo cerrado hasta ${data.store?.closedPeriodUntil}: no se pueden cancelar ventas de fechas cerradas.`,
      });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const receivable = data.receivables.find((r) => r.saleId === cancelTarget.id);
      const customer = cancelTarget.customerId
        ? data.customers.find((c) => c.id === cancelTarget.customerId)
        : undefined;
      const activeCashSession = data.cashSessions.find((s) => s.status === 'abierta') ?? null;

      const summary = await cancelSaleWithReversal(storeId, {
        sale: cancelTarget,
        products: data.products,
        receivable,
        customer,
        activeCashSession,
        reason: cancelReason,
      });

      const details: string[] = [];
      if (summary.restockedUnits > 0) {
        details.push(`inventario +${summary.restockedUnits} u.`);
      }
      if (summary.cashAdjusted > 0) {
        details.push(`caja -${money(summary.cashAdjusted)}`);
      }
      if (summary.creditReversed > 0) {
        details.push(`crédito -${money(summary.creditReversed)}`);
      }
      const folio = cancelTarget.folio;
      setCancelTarget(null);
      setCancelReason('');
      setFeedback({
        kind: 'ok',
        text:
          details.length > 0
            ? `Venta ${folio} cancelada y revertida (${details.join(' · ')}).`
            : `Venta ${folio} marcada como cancelada.`,
      });
      setExtraSales(null);
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo cancelar la venta.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Ventas vigentes ({stats.validCount})</div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {money(stats.validTotal)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Cotizaciones activas ({stats.quotesCount})</div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#0D6E62] tabular-nums">
            {money(stats.quotesTotal)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Canceladas</div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-500 tabular-nums">
            {stats.cancelledCount}
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`text-xs border rounded-xl px-4 py-2.5 flex items-center justify-between gap-2 ${
            feedback.kind === 'error'
              ? 'text-[#B91C1C] bg-red-50 border-red-200'
              : 'text-[#0D6E62] bg-[#E6F4F2] border-[#0D6E62]/20'
          }`}
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {feedback.text}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setVisibleCount(30);
              }}
              placeholder="Buscar por folio, cliente, producto o cajero..."
              className="w-full min-h-[40px] pl-9 pr-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0D6E62]"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value as 'todas' | SaleType);
                setVisibleCount(30);
              }}
              className="min-h-[40px] text-xs border border-slate-200 rounded-lg px-3 bg-white text-slate-700"
            >
              <option value="todas">Todos los tipos</option>
              <option value="contado">Contado</option>
              <option value="credito">Crédito</option>
              <option value="apartado">Apartado</option>
              <option value="cotizacion">Cotizaciones</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as 'todos' | 'completada' | 'pendiente' | 'cancelada');
                setVisibleCount(30);
              }}
              className="min-h-[40px] text-xs border border-slate-200 rounded-lg px-3 bg-white text-slate-700"
            >
              <option value="todos">Todos los estados</option>
              <option value="completada">Completada</option>
              <option value="pendiente">Pendiente</option>
              <option value="cancelada">Cancelada</option>
            </select>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">Desde</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setVisibleCount(30);
              }}
              className="min-h-[34px] border border-slate-200 rounded-lg px-2 text-xs bg-white"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">Hasta</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setVisibleCount(30);
              }}
              className="min-h-[34px] border border-slate-200 rounded-lg px-2 text-xs bg-white"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1 ml-auto">
            {([
              ['todo', 'Todo'],
              ['hoy', 'Hoy'],
              ['7d', '7 días'],
              ['30d', '30 días'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => applyDatePreset(key)}
                className="min-h-[32px] px-2.5 border border-slate-200 hover:bg-slate-50 rounded-lg text-[11px] font-medium text-slate-700 cursor-pointer"
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={exportSalesExcel}
              disabled={filtered.length === 0}
              className="min-h-[32px] inline-flex items-center gap-1.5 px-3 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 rounded-lg text-[11px] font-semibold text-slate-700 cursor-pointer ml-1"
            >
              <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
              <span>Exportar Excel</span>
            </button>
            {!readOnly && onCreateQuote && (
              <button
                type="button"
                onClick={onCreateQuote}
                className="min-h-[32px] inline-flex items-center gap-1.5 px-3 bg-[#0D6E62] hover:bg-[#0A584E] text-white rounded-lg text-[11px] font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nueva cotización</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            No se encontraron ventas o cotizaciones con los filtros actuales.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500">
                  <th className="text-left font-medium px-5 py-2.5">Folio / Fecha</th>
                  <th className="text-left font-medium px-3 py-2.5">Cliente / Resumen</th>
                  <th className="text-left font-medium px-3 py-2.5">Tipo / Método</th>
                  <th className="text-left font-medium px-3 py-2.5">Estado</th>
                  <th className="text-right font-medium px-3 py-2.5">Total</th>
                  <th className="text-right font-medium px-5 py-2.5">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleSales.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3 whitespace-nowrap">
                      <div className="font-mono text-xs font-semibold text-slate-900">{s.folio}</div>
                      <div className="text-[11px] text-slate-500">{formatDateShort(s.createdAt)}</div>
                    </td>
                    <td className="px-3 py-3 max-w-[260px]">
                      <div className="text-xs font-semibold text-slate-900 truncate">{s.customerName}</div>
                      <div className="text-[11px] text-slate-500 truncate">{s.itemsSummary}</div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-xs text-slate-600 capitalize">
                      <div>{s.saleType === 'cotizacion' ? 'Cotización' : s.saleType}</div>
                      <div className="text-[11px] text-slate-400">{s.paymentMethod}</div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-xs">
                      <span
                        className={`font-medium capitalize ${
                          s.status === 'cancelada'
                            ? 'text-[#B91C1C]'
                            : s.status === 'pendiente'
                            ? 'text-[#B45309]'
                            : 'text-[#0D6E62]'
                        }`}
                      >
                        {s.status}
                      </span>
                      {s.invoiceStatus === 'emitida' && s.saleType !== 'cotizacion' && (
                        <div className="text-[11px] text-slate-500">
                          Facturada · {s.invoiceFolio || 'Emitida'}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap">
                      <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                        {money(s.total)}
                      </div>
                      {s.balanceDue > 0.01 && s.status !== 'cancelada' && (
                        <div className="font-mono text-[10px] text-[#B45309] tabular-nums">
                          Saldo: {money(s.balanceDue)}
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {!readOnly && s.saleType === 'cotizacion' && s.status !== 'cancelada' && (
                          <button
                            type="button"
                            onClick={() => handleConvertQuote(s)}
                            disabled={loadingQuoteId === s.id}
                            className="px-2.5 py-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <span>{loadingQuoteId === s.id ? '...' : 'Cobrar'}</span>
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openTicket(s)}
                          disabled={loadingTicketId === s.id}
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                          title={s.saleType === 'cotizacion' ? 'Imprimir cotización / Enviar PDF por WhatsApp' : 'Imprimir ticket de compra'}
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                        {!readOnly && s.status !== 'cancelada' && (
                          <button
                            type="button"
                            onClick={() => {
                              const openCancel = () => {
                                setCancelTarget(s);
                                setCancelReason('');
                              };
                              if (!canCancelSales && onRequestSupervisorCancel) {
                                onRequestSupervisorCancel(openCancel);
                              } else {
                                openCancel();
                              }
                            }}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-[#B91C1C] hover:border-red-200 cursor-pointer"
                            title="Cancelar venta"
                          >
                            <Ban className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(filtered.length > visibleCount || mayHaveMoreInCloud) && (
          <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              Mostrando <strong className="font-mono text-slate-700">{visibleSales.length}</strong> de{' '}
              <strong className="font-mono text-slate-700">{filtered.length}</strong> registros filtrados
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {filtered.length > visibleCount && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + 30)}
                  className="min-h-[34px] px-3.5 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-semibold rounded-lg cursor-pointer"
                >
                  Mostrar 30 más
                </button>
              )}
              {mayHaveMoreInCloud && (
                <button
                  type="button"
                  onClick={handleLoadMoreFromCloud}
                  disabled={loadingMore}
                  className="min-h-[34px] px-3.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white font-semibold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {loadingMore ? 'Cargando...' : 'Cargar más historial'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Ticket reprint / WhatsApp modal */}
      {ticket && data.store && (
        <TicketModal
          store={data.store}
          sale={ticket.sale}
          items={ticket.items}
          receivable={ticket.receivable}
          customer={
            ticket.sale.customerId
              ? data.customers.find((c) => c.id === ticket.sale.customerId) ?? null
              : null
          }
          customerPhone={ticket.customerPhone}
          products={data.products}
          mode={ticket.sale.saleType === 'cotizacion' ? 'quote' : 'ticket'}
          onPrint={() => {
            void logAuditEvent(
              storeId,
              'reimprimir_ticket',
              'sale',
              ticket.sale.id,
              `Reimpresión de ticket ${ticket.sale.folio} · ${ticket.sale.customerName}`,
              {
                category: 'reimpresion',
                afterValue: `Total ${money(ticket.sale.total)}`,
              },
            );
          }}
          onClose={() => setTicket(null)}
        />
      )}

      {/* Cancel confirmation modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleConfirmCancel} className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-6 space-y-4">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">
                Cancelar {cancelTarget.folio}
              </h3>
              <p className="text-xs text-slate-600 mt-1">
                {cancelTarget.customerName} · {money(cancelTarget.total)} · {formatDateTime(cancelTarget.createdAt)}.
                Se devolverán automáticamente las unidades al inventario (Kardex), se ajustará la caja abierta si aplica y se cancelará cualquier saldo pendiente en cuentas por cobrar.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Motivo (opcional)</label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Ej. Cliente desistió / error de captura"
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm focus:outline-none focus:border-[#0D6E62]"
              />
            </div>
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="min-h-[38px] px-4 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 cursor-pointer"
              >
                Volver
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[38px] px-4 bg-[#B91C1C] hover:bg-red-800 text-white rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Cancelando...' : 'Confirmar cancelación'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
