import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Banknote,
  Check,
  ChevronRight,
  ChevronUp,
  CreditCard,
  Lock,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import {
  CashSession,
  Customer,
  Receivable,
  SaleItem,
  SimplePaymentMethod,
  StoreSnapshot,
  UNIT_LABELS,
} from '../types';
import {
  formatDateShort,
  formatMoney,
  isDateInClosedPeriod,
  isOverdue,
  roundMoney,
  todayISO,
} from '../utils/format';
import {
  getSaleItems,
  MultiPaymentReceiptResult,
  recordMultiReceivablePayment,
} from '../services/posStore';

interface CajaAbonosPanelProps {
  storeId: string;
  data: StoreSnapshot;
  activeCashSession: CashSession | null;
  readOnly?: boolean;
  getAutoLateFee: (r: Receivable) => number;
  selectedCustomerId: string;
  onSelectCustomerId: (customerId: string) => void;
  onPaymentSuccess: (receipt: MultiPaymentReceiptResult) => void;
  onReload: () => Promise<void>;
  onGoToCash?: () => void;
}

interface AllocationRow {
  receivable: Receivable;
  included: boolean;
  overdue: boolean;
  lateFee: number;
  minimumDue: number;
  maxPayable: number;
  applied: number;
  newBalance: number;
  settled: boolean;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function buildQuickBillSuggestions(amount: number): number[] {
  if (amount <= 0) return [100, 200, 500];
  const candidates = [50, 100, 200, 300, 400, 500, 600, 700, 800, 1000, 1200, 1500, 2000, 2500, 3000, 4000, 5000, 10000];
  const higher = candidates.filter((v) => v > amount + 0.01);
  if (higher.length >= 3) return higher.slice(0, 3);
  const roundedBase = Math.ceil(amount / 500) * 500;
  const fallback = [roundedBase, roundedBase + 500, roundedBase + 1000].filter((v) => v > amount + 0.01);
  return Array.from(new Set([...higher, ...fallback])).slice(0, 3);
}

const METHOD_OPTIONS: Array<{
  id: SimplePaymentMethod;
  label: string;
  ctaLabel: string;
  Icon: typeof Banknote;
}> = [
  { id: 'efectivo', label: 'Efectivo', ctaLabel: 'Cobrar en efectivo', Icon: Banknote },
  { id: 'tarjeta', label: 'Tarjeta', ctaLabel: 'Cobrar con tarjeta', Icon: CreditCard },
  { id: 'transferencia', label: 'Transferencia', ctaLabel: 'Cobrar transferencia', Icon: ArrowLeftRight },
];

export function CajaAbonosPanel({
  storeId,
  data,
  activeCashSession,
  readOnly = false,
  getAutoLateFee,
  selectedCustomerId,
  onSelectCustomerId,
  onPaymentSuccess,
  onReload,
  onGoToCash,
}: CajaAbonosPanelProps) {
  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);
  const periodClosed = isDateInClosedPeriod(todayISO(), data.store?.closedPeriodUntil);

  // Customer search combobox state
  const [searchQuery, setSearchQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  // Ticket selection & expansion state
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [itemsCache, setItemsCache] = useState<Record<string, SaleItem[]>>({});
  const [loadingSaleIds, setLoadingSaleIds] = useState<Set<string>>(() => new Set());
  const [itemsErrorIds, setItemsErrorIds] = useState<Record<string, string>>({});

  // Payment panel state
  const [amountInput, setAmountInput] = useState('');
  const [amountPreset, setAmountPreset] = useState<'vencido' | 'minimo' | 'total' | 'custom'>('minimo');
  const [method, setMethod] = useState<SimplePaymentMethod>('efectivo');
  const [cashReceivedInput, setCashReceivedInput] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const customer: Customer | undefined = useMemo(
    () => data.customers.find((c) => c.id === selectedCustomerId),
    [data.customers, selectedCustomerId],
  );

  // Pending receivables sorted FIFO (oldest due date first, then folio)
  const customerTickets = useMemo(() => {
    if (!selectedCustomerId) return [];
    return data.receivables
      .filter((r) => r.customerId === selectedCustomerId && r.balanceDue > 0.01)
      .sort((a, b) => {
        const dueCmp = (a.nextDueDate || '').localeCompare(b.nextDueDate || '');
        if (dueCmp !== 0) return dueCmp;
        return (a.folio || '').localeCompare(b.folio || '');
      });
  }, [data.receivables, selectedCustomerId]);

  // Customer summary metrics
  const metrics = useMemo(() => {
    const overdueTickets = customerTickets.filter((r) => isOverdue(r.nextDueDate, r.balanceDue));
    const overdueAmount = roundMoney(
      overdueTickets.reduce((acc, r) => acc + Math.min(r.balanceDue, r.installmentAmount || r.balanceDue), 0),
    );
    const totalDebt = roundMoney(
      customerTickets.length > 0
        ? customerTickets.reduce((acc, r) => acc + r.balanceDue, 0)
        : Math.max(0, customer?.creditBalance ?? 0),
    );
    const creditLimit = roundMoney(Math.max(0, customer?.creditLimit ?? 0));
    const availableCredit = roundMoney(Math.max(0, creditLimit - totalDebt));
    const usagePct = creditLimit > 0 ? Math.min(100, Math.round((totalDebt / creditLimit) * 100)) : totalDebt > 0 ? 100 : 0;
    return {
      overdueCount: overdueTickets.length,
      overdueAmount,
      totalDebt,
      creditLimit,
      availableCredit,
      usagePct,
    };
  }, [customer, customerTickets]);

  // Precompute per-customer overdue badge for quick-pick suggestions
  const customerSummaries = useMemo(() => {
    const byCustomer = new Map<string, { balance: number; count: number; overdueCount: number }>();
    for (const r of data.receivables) {
      if (r.balanceDue <= 0.01) continue;
      const entry = byCustomer.get(r.customerId) ?? { balance: 0, count: 0, overdueCount: 0 };
      entry.balance = roundMoney(entry.balance + r.balanceDue);
      entry.count += 1;
      if (isOverdue(r.nextDueDate, r.balanceDue)) entry.overdueCount += 1;
      byCustomer.set(r.customerId, entry);
    }
    return byCustomer;
  }, [data.receivables]);

  const matchingCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = data.customers.filter((c) => {
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.phone ?? '').toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q)
      );
    });
    // Sort: overdue first, then highest balance, then name
    return [...list]
      .sort((a, b) => {
        const sa = customerSummaries.get(a.id);
        const sb = customerSummaries.get(b.id);
        const overdueDiff = (sb?.overdueCount ?? 0) - (sa?.overdueCount ?? 0);
        if (overdueDiff !== 0) return overdueDiff;
        const balDiff = (sb?.balance ?? a.creditBalance) - (sa?.balance ?? b.creditBalance);
        if (balDiff !== 0) return balDiff;
        return a.name.localeCompare(b.name);
      })
      .slice(0, 12);
  }, [data.customers, searchQuery, customerSummaries]);

  const suggestedCustomers = useMemo(() => {
    return data.customers
      .filter((c) => (customerSummaries.get(c.id)?.count ?? 0) > 0)
      .sort((a, b) => {
        const sa = customerSummaries.get(a.id);
        const sb = customerSummaries.get(b.id);
        const overdueDiff = (sb?.overdueCount ?? 0) - (sa?.overdueCount ?? 0);
        if (overdueDiff !== 0) return overdueDiff;
        return (sb?.balance ?? 0) - (sa?.balance ?? 0);
      })
      .slice(0, 6);
  }, [data.customers, customerSummaries]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (ev: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(ev.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Reset per-customer state when switching customer
  useEffect(() => {
    setExcludedIds(new Set());
    setExpandedIds(new Set());
    setError(null);
    setReference('');
    setNotes('');
    setCashReceivedInput('');
    if (!selectedCustomerId) {
      setAmountInput('');
      setAmountPreset('minimo');
      return;
    }
    const tickets = data.receivables
      .filter((r) => r.customerId === selectedCustomerId && r.balanceDue > 0.01);
    const minTotal = roundMoney(
      tickets.reduce((acc, r) => {
        const fee = getAutoLateFee(r);
        return acc + Math.min(r.balanceDue + fee, (r.installmentAmount || r.balanceDue) + fee);
      }, 0),
    );
    setAmountPreset('minimo');
    setAmountInput(minTotal > 0 ? minTotal.toFixed(2) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCustomerId]);

  // Sync preset values for currently included tickets
  const includedTickets = useMemo(
    () => customerTickets.filter((r) => !excludedIds.has(r.id)),
    [customerTickets, excludedIds],
  );

  const presetAmounts = useMemo(() => {
    let overdueSum = 0;
    let minSum = 0;
    let totalSum = 0;
    for (const r of includedTickets) {
      const fee = getAutoLateFee(r);
      const maxP = roundMoney(r.balanceDue + fee);
      const minDue = roundMoney(Math.min(maxP, (r.installmentAmount || r.balanceDue) + fee));
      if (isOverdue(r.nextDueDate, r.balanceDue)) {
        overdueSum = roundMoney(overdueSum + minDue);
      }
      minSum = roundMoney(minSum + minDue);
      totalSum = roundMoney(totalSum + maxP);
    }
    return { overdueSum, minSum, totalSum };
  }, [includedTickets, getAutoLateFee]);

  const parsedAmount = roundMoney(Math.max(0, Number(amountInput) || 0));

  // FIFO allocation preview across checked tickets
  const allocationPreview = useMemo<{
    rows: AllocationRow[];
    totalApplied: number;
    totalLateFee: number;
    settledFolios: string[];
    remainingDebtAfter: number;
  }>(() => {
    let remaining = parsedAmount;
    const pass1Applied = new Map<string, number>();

    const meta = customerTickets.map((r) => {
      const included = !excludedIds.has(r.id);
      const overdue = isOverdue(r.nextDueDate, r.balanceDue);
      const lateFee = included ? getAutoLateFee(r) : 0;
      const maxPayable = roundMoney(r.balanceDue + lateFee);
      const minimumDue = roundMoney(Math.min(maxPayable, (r.installmentAmount || r.balanceDue) + lateFee));
      return { receivable: r, included, overdue, lateFee, minimumDue, maxPayable };
    });

    // Pass 1: Cover minimum installment (+ late fee) of each included ticket from oldest to newest
    for (const item of meta) {
      if (!item.included || remaining <= 0) {
        pass1Applied.set(item.receivable.id, 0);
        continue;
      }
      const take = roundMoney(Math.min(remaining, item.minimumDue));
      pass1Applied.set(item.receivable.id, take);
      remaining = roundMoney(Math.max(0, remaining - take));
    }

    // Pass 2: Any surplus advances principal balance from oldest to newest
    const finalApplied = new Map<string, number>(pass1Applied);
    for (const item of meta) {
      if (!item.included || remaining <= 0) continue;
      const already = finalApplied.get(item.receivable.id) ?? 0;
      const room = roundMoney(Math.max(0, item.maxPayable - already));
      if (room <= 0) continue;
      const extra = roundMoney(Math.min(remaining, room));
      finalApplied.set(item.receivable.id, roundMoney(already + extra));
      remaining = roundMoney(Math.max(0, remaining - extra));
    }

    let totalApplied = 0;
    let totalLateFee = 0;
    const settledFolios: string[] = [];
    let remainingDebtAfter = 0;

    const rows: AllocationRow[] = meta.map((item) => {
      const applied = finalApplied.get(item.receivable.id) ?? 0;
      const effectiveLateFee = applied > 0 ? item.lateFee : 0;
      const newBalance = roundMoney(Math.max(0, item.receivable.balanceDue + effectiveLateFee - applied));
      const settled = item.included && applied > 0 && newBalance <= 0.01;
      if (applied > 0) {
        totalApplied = roundMoney(totalApplied + applied);
        totalLateFee = roundMoney(totalLateFee + effectiveLateFee);
      }
      if (settled) settledFolios.push(item.receivable.folio);
      remainingDebtAfter = roundMoney(remainingDebtAfter + newBalance);
      return {
        ...item,
        lateFee: effectiveLateFee,
        applied,
        newBalance,
        settled,
      };
    });

    return { rows, totalApplied, totalLateFee, settledFolios, remainingDebtAfter };
  }, [customerTickets, excludedIds, parsedAmount, getAutoLateFee]);

  const parsedCashReceived =
    cashReceivedInput.trim() === ''
      ? 0
      : roundMoney(Math.max(0, Number(cashReceivedInput) || 0));

  const changeDue =
    method === 'efectivo' && allocationPreview.totalApplied > 0 && parsedCashReceived >= allocationPreview.totalApplied
      ? roundMoney(parsedCashReceived - allocationPreview.totalApplied)
      : 0;

  const cashShortfall =
    method === 'efectivo' &&
    allocationPreview.totalApplied > 0 &&
    cashReceivedInput.trim() !== '' &&
    parsedCashReceived < allocationPreview.totalApplied
      ? roundMoney(allocationPreview.totalApplied - parsedCashReceived)
      : 0;

  const quickBills = useMemo(
    () => buildQuickBillSuggestions(allocationPreview.totalApplied),
    [allocationPreview.totalApplied],
  );

  // Lazy load sale items when expanding a ticket row
  const ensureSaleItemsLoaded = async (saleId: string) => {
    if (!saleId || itemsCache[saleId] || loadingSaleIds.has(saleId)) return;
    setLoadingSaleIds((prev) => new Set(prev).add(saleId));
    setItemsErrorIds((prev) => {
      const next = { ...prev };
      delete next[saleId];
      return next;
    });
    try {
      const items = await getSaleItems(storeId, saleId);
      setItemsCache((prev) => ({ ...prev, [saleId]: items }));
    } catch {
      setItemsErrorIds((prev) => ({ ...prev, [saleId]: 'No se pudieron cargar los artículos.' }));
    } finally {
      setLoadingSaleIds((prev) => {
        const next = new Set(prev);
        next.delete(saleId);
        return next;
      });
    }
  };

  const toggleExpand = (r: Receivable) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(r.id)) {
        next.delete(r.id);
      } else {
        next.add(r.id);
        if (r.saleId) void ensureSaleItemsLoaded(r.saleId);
      }
      return next;
    });
  };

  const allExpandableTickets = useMemo(() => customerTickets.filter((r) => Boolean(r.saleId)), [customerTickets]);
  const allExpanded =
    allExpandableTickets.length > 0 && allExpandableTickets.every((r) => expandedIds.has(r.id));

  const toggleExpandAll = () => {
    if (allExpanded) {
      setExpandedIds(new Set());
      return;
    }
    const next = new Set<string>();
    for (const r of allExpandableTickets) {
      next.add(r.id);
      if (r.saleId) void ensureSaleItemsLoaded(r.saleId);
    }
    setExpandedIds(next);
  };

  const toggleInclude = (receivableId: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(receivableId)) next.delete(receivableId);
      else next.add(receivableId);
      return next;
    });
  };

  const allChecked = customerTickets.length > 0 && excludedIds.size === 0;
  const toggleAllInclude = () => {
    if (allChecked) {
      setExcludedIds(new Set(customerTickets.map((r) => r.id)));
    } else {
      setExcludedIds(new Set());
    }
  };

  const applyPreset = (preset: 'vencido' | 'minimo' | 'total') => {
    const val =
      preset === 'vencido'
        ? presetAmounts.overdueSum
        : preset === 'minimo'
          ? presetAmounts.minSum
          : presetAmounts.totalSum;
    setAmountPreset(preset);
    setAmountInput(val > 0 ? val.toFixed(2) : '');
    setError(null);
  };

  const handleClearCapture = () => {
    setExcludedIds(new Set());
    setAmountInput('');
    setAmountPreset('custom');
    setCashReceivedInput('');
    setReference('');
    setNotes('');
    setError(null);
  };

  const selectCustomer = (c: Customer) => {
    onSelectCustomerId(c.id);
    setSearchQuery('');
    setDropdownOpen(false);
  };

  const cashBlockedByClosedSession = method === 'efectivo' && !activeCashSession;
  const cashInsufficient =
    method === 'efectivo' &&
    allocationPreview.totalApplied > 0 &&
    cashReceivedInput.trim() !== '' &&
    parsedCashReceived < allocationPreview.totalApplied;

  const canSubmit =
    !readOnly &&
    !saving &&
    !periodClosed &&
    !cashBlockedByClosedSession &&
    !cashInsufficient &&
    Boolean(customer) &&
    allocationPreview.totalApplied > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer || !canSubmit) return;
    setError(null);

    if (periodClosed) {
      setError(`Periodo cerrado hasta ${data.store?.closedPeriodUntil}: no puedes registrar abonos en fechas cerradas.`);
      return;
    }
    if (method === 'efectivo' && !activeCashSession) {
      setError('La caja está cerrada. Abre un turno antes de cobrar en efectivo.');
      return;
    }
    if (allocationPreview.totalApplied <= 0) {
      setError('Ingresa una cantidad a abonar mayor a $0.00.');
      return;
    }

    const effectiveCashReceived =
      method === 'efectivo'
        ? cashReceivedInput.trim() === ''
          ? allocationPreview.totalApplied
          : parsedCashReceived
        : allocationPreview.totalApplied;

    if (method === 'efectivo' && effectiveCashReceived < allocationPreview.totalApplied) {
      setError('El efectivo recibido es menor al total a abonar.');
      return;
    }

    const toApply = allocationPreview.rows
      .filter((row) => row.applied > 0)
      .map((row) => ({
        receivable: row.receivable,
        amount: row.applied,
        lateFeeAdded: row.lateFee,
      }));

    setSaving(true);
    try {
      const receipt = await recordMultiReceivablePayment(
        storeId,
        customer,
        toApply,
        method,
        notes,
        activeCashSession,
        {
          cashReceived: effectiveCashReceived,
          reference,
        },
      );
      setAmountInput('');
      setAmountPreset('custom');
      setCashReceivedInput('');
      setReference('');
      setNotes('');
      setExcludedIds(new Set());
      await onReload();
      onPaymentSuccess(receipt);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar el abono.');
    } finally {
      setSaving(false);
    }
  };

  const activeMethodMeta = METHOD_OPTIONS.find((m) => m.id === method) ?? METHOD_OPTIONS[0];
  const surplusHint =
    parsedAmount > allocationPreview.totalApplied && allocationPreview.totalApplied > 0
      ? roundMoney(parsedAmount - allocationPreview.totalApplied)
      : 0;

  return (
    <section className="no-print space-y-4">
      {/* Top search / header strip */}
      <div className="bg-white border border-slate-200 rounded-2xl px-4 sm:px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#0D6E62] text-white flex items-center justify-center shrink-0">
            <Wallet className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 truncate">
              Caja de abonos
            </h2>
            <p className="text-[11px] text-slate-500 truncate">
              Selecciona un cliente, marca sus tickets y aplica un solo pago con comprobante.
            </p>
          </div>
        </div>

        <div ref={searchBoxRef} className="relative w-full md:max-w-md">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setDropdownOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setDropdownOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setDropdownOpen(false);
                  if (e.key === 'Enter' && matchingCustomers.length > 0) {
                    e.preventDefault();
                    selectCustomer(matchingCustomers[0]);
                  }
                }}
                placeholder={
                  customer
                    ? `Cliente: ${customer.name} (buscar otro...)`
                    : 'Buscar cliente por nombre o teléfono...'
                }
                className="min-h-[40px] w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0D6E62] focus:ring-2 focus:ring-[#0D6E62]/15"
              />
              {(searchQuery || customer) && (
                <button
                  type="button"
                  onClick={() => {
                    if (searchQuery) {
                      setSearchQuery('');
                    } else {
                      onSelectCustomerId('');
                    }
                    setDropdownOpen(true);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                  aria-label="Limpiar búsqueda"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                if (matchingCustomers.length > 0 && searchQuery.trim()) {
                  selectCustomer(matchingCustomers[0]);
                } else {
                  setDropdownOpen((o) => !o);
                }
              }}
              className="min-h-[40px] px-4 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-xl cursor-pointer whitespace-nowrap"
            >
              Buscar
            </button>
          </div>

          {dropdownOpen && (
            <div className="absolute z-30 left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-lg max-h-72 overflow-y-auto divide-y divide-slate-100">
              {matchingCustomers.length === 0 ? (
                <div className="px-4 py-5 text-center text-xs text-slate-500">
                  No se encontraron clientes para “{searchQuery}”.
                </div>
              ) : (
                matchingCustomers.map((c) => {
                  const summary = customerSummaries.get(c.id);
                  const isSelected = c.id === selectedCustomerId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => selectCustomer(c)}
                      className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#E6F4F2]' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-900 truncate">{c.name}</span>
                          {(summary?.overdueCount ?? 0) > 0 && (
                            <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-red-50 text-[#B91C1C] shrink-0">
                              {summary?.overdueCount} venc.
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono truncate">
                          {c.phone || 'Sin teléfono'} · {summary?.count ?? 0} ticket{(summary?.count ?? 0) === 1 ? '' : 's'}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                          {money(summary?.balance ?? c.creditBalance)}
                        </div>
                        <div className="text-[10px] text-slate-400">Saldo</div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {/* Empty state when no customer is selected */}
      {!customer ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 text-center space-y-4">
          <div className="mx-auto w-11 h-11 rounded-2xl bg-[#E6F4F2] text-[#0D6E62] flex items-center justify-center">
            <Search className="w-5 h-5" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="font-display text-sm font-bold text-slate-900">
              Busca o elige un cliente para abrir su caja de abonos
            </h3>
            <p className="text-xs text-slate-500">
              Verás su límite de crédito, barra de uso, tickets vencidos con sus artículos y el cálculo automático de cambio o referencia.
            </p>
          </div>
          {suggestedCustomers.length > 0 && (
            <div className="pt-2">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
                Clientes con saldo pendiente
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-left max-w-4xl mx-auto">
                {suggestedCustomers.map((c) => {
                  const s = customerSummaries.get(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => selectCustomer(c)}
                      className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 bg-slate-50 hover:bg-[#E6F4F2] border border-slate-200 hover:border-[#0D6E62]/30 rounded-xl transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-white border border-slate-200 flex items-center justify-center text-[11px] font-bold text-[#0D6E62] shrink-0">
                          {getInitials(c.name)}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">{c.name}</div>
                          <div className="text-[10.5px] text-slate-500">
                            {s?.count ?? 0} ticket{(s?.count ?? 0) === 1 ? '' : 's'}
                            {(s?.overdueCount ?? 0) > 0 && (
                              <span className="ml-1 text-[#B91C1C] font-semibold">
                                · {s?.overdueCount} venc.
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-bold text-slate-900 tabular-nums shrink-0">
                        {money(s?.balance ?? c.creditBalance)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Main Proposal 3 2-column layout */
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
          {/* LEFT COLUMN: Customer KPI card + Tickets pendientes table */}
          <div className="space-y-4 min-w-0">
            {/* Customer Summary Card */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-[#E6F4F2] text-[#0D6E62] font-display text-sm font-bold flex items-center justify-center shrink-0">
                    {getInitials(customer.name)}
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 truncate">
                      {customer.name}
                    </h3>
                    <div className="text-xs text-slate-500 truncate">
                      {customer.phone || 'Sin teléfono'} · Socio desde {formatDateShort(customer.createdAt)}
                      {customer.address ? ` · ${customer.address}` : ''}
                    </div>
                  </div>
                </div>

                {metrics.overdueCount > 0 ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-50 border border-red-200 text-[#B91C1C] text-xs font-semibold tabular-nums whitespace-nowrap">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#B91C1C]" />
                    {metrics.overdueCount} vencido{metrics.overdueCount === 1 ? '' : 's'} · {money(metrics.overdueAmount)}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E6F4F2] border border-[#0D6E62]/25 text-[#0D6E62] text-xs font-semibold whitespace-nowrap">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#0D6E62]" />
                    Al corriente
                  </span>
                )}
              </div>

              {/* 4 aligned KPIs on a single baseline */}
              <div className="pt-4 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="sm:pr-3 sm:border-r sm:border-slate-100">
                  <div className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
                    Límite de crédito
                  </div>
                  <div className="mt-1 font-mono text-base sm:text-lg font-bold text-slate-900 tabular-nums">
                    {money(metrics.creditLimit)}
                  </div>
                </div>
                <div className="sm:pr-3 sm:border-r sm:border-slate-100">
                  <div className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
                    Deuda total
                  </div>
                  <div className="mt-1 font-mono text-base sm:text-lg font-bold text-slate-900 tabular-nums">
                    {money(metrics.totalDebt)}
                  </div>
                </div>
                <div className="sm:pr-3 sm:border-r sm:border-slate-100">
                  <div className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
                    Crédito disponible
                  </div>
                  <div className="mt-1 font-mono text-base sm:text-lg font-bold text-slate-900 tabular-nums">
                    {money(metrics.availableCredit)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
                    Monto vencido
                  </div>
                  <div
                    className={`mt-1 font-mono text-base sm:text-lg font-bold tabular-nums ${
                      metrics.overdueAmount > 0 ? 'text-[#B91C1C]' : 'text-[#0D6E62]'
                    }`}
                  >
                    {money(metrics.overdueAmount)}
                  </div>
                </div>
              </div>

              {/* Thin credit utilization bar */}
              <div className="space-y-1">
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      metrics.usagePct >= 95
                        ? 'bg-[#B91C1C]'
                        : metrics.usagePct >= 75
                          ? 'bg-[#B45309]'
                          : 'bg-[#0D6E62]'
                    }`}
                    style={{ width: `${metrics.usagePct}%` }}
                  />
                </div>
                <div className="flex justify-between text-[10.5px] text-slate-500 tabular-nums">
                  <span>{metrics.usagePct}% del crédito utilizado</span>
                  <span>
                    {customerTickets.length} ticket{customerTickets.length === 1 ? '' : 's'} pendiente{customerTickets.length === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
            </div>

            {/* Tickets pendientes structured table */}
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h4 className="font-display text-sm sm:text-base font-bold text-slate-900">
                    Tickets pendientes
                  </h4>
                  <p className="text-xs text-slate-500">
                    Prioridad: del más antiguo al más nuevo. El sobrante adelanta saldo.
                  </p>
                </div>
                {customerTickets.length > 0 && (
                  <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                    {includedTickets.length} de {customerTickets.length} incluido{includedTickets.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>

              {customerTickets.length === 0 ? (
                <div className="px-6 py-10 border-t border-slate-100 text-center text-xs text-slate-500">
                  Este cliente no tiene tickets pendientes. Su cuenta está al corriente.
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto border-t border-slate-200">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase tracking-wider text-slate-500">
                          <th className="w-10 px-4 py-2.5 text-left">
                            <button
                              type="button"
                              onClick={toggleAllInclude}
                              aria-label={allChecked ? 'Desmarcar todos' : 'Marcar todos'}
                              className={`w-4 h-4 rounded flex items-center justify-center border cursor-pointer transition-colors ${
                                allChecked
                                  ? 'bg-[#0D6E62] border-[#0D6E62] text-white'
                                  : 'bg-white border-slate-300 text-transparent hover:border-[#0D6E62]'
                              }`}
                            >
                              <Check className="w-3 h-3" strokeWidth={3} />
                            </button>
                          </th>
                          <th className="px-2 py-2.5 text-left font-semibold">Ticket</th>
                          <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Vencimiento</th>
                          <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Saldo</th>
                          <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Abono</th>
                          <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Queda</th>
                          <th className="w-9 px-3 py-2.5" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {allocationPreview.rows.map((row) => {
                          const r = row.receivable;
                          const isExpanded = expandedIds.has(r.id);
                          const cachedItems = r.saleId ? itemsCache[r.saleId] : undefined;
                          const isLoadingItems = r.saleId ? loadingSaleIds.has(r.saleId) : false;
                          const itemsErr = r.saleId ? itemsErrorIds[r.saleId] : undefined;
                          const accentClass = row.overdue
                            ? 'border-l-[3px] border-l-[#B91C1C]'
                            : 'border-l-[3px] border-l-transparent';
                          const rowBgClass = !row.included
                            ? 'bg-slate-50/60 opacity-65'
                            : row.overdue
                              ? 'bg-red-50/50 hover:bg-red-50/80'
                              : 'hover:bg-slate-50/80';

                          return (
                            <FragmentRow
                              key={r.id}
                              row={row}
                              accentClass={accentClass}
                              rowBgClass={rowBgClass}
                              isExpanded={isExpanded}
                              cachedItems={cachedItems}
                              isLoadingItems={isLoadingItems}
                              itemsErr={itemsErr}
                              money={money}
                              onToggleInclude={() => toggleInclude(r.id)}
                              onToggleExpand={() => toggleExpand(r)}
                            />
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Table footer */}
                  <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-500">
                      {includedTickets.length} ticket{includedTickets.length === 1 ? '' : 's'} incluido{includedTickets.length === 1 ? '' : 's'}
                      {allExpandableTickets.length > 0 && (
                        <>
                          {' · '}
                          <button
                            type="button"
                            onClick={toggleExpandAll}
                            className="font-semibold text-[#0D6E62] hover:underline cursor-pointer"
                          >
                            {allExpanded ? 'Contraer artículos' : 'Expandir todos los artículos'}
                          </button>
                        </>
                      )}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      Sugerido: <strong className="text-slate-800">{money(presetAmounts.minSum)}</strong>
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: Sticky Resumen del abono checkout card */}
          <form
            onSubmit={handleSubmit}
            className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 xl:sticky xl:top-20"
          >
            <h4 className="font-display text-base font-bold text-slate-900">
              Resumen del abono
            </h4>

            {periodClosed && (
              <div className="px-3 py-2.5 rounded-xl bg-red-50 border border-red-200 text-[11px] text-[#B91C1C] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Periodo cerrado hasta <strong>{data.store?.closedPeriodUntil}</strong>. No se pueden registrar abonos hoy.
                </span>
              </div>
            )}

            {/* Cantidad a abonar */}
            <div className="space-y-2">
              <label
                htmlFor="caja-abono-amount"
                className="block text-xs font-medium text-slate-600"
              >
                Cantidad a abonar
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-lg font-semibold text-slate-400">
                  $
                </span>
                <input
                  id="caja-abono-amount"
                  type="number"
                  step="0.01"
                  min="0"
                  inputMode="decimal"
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setAmountPreset('custom');
                    setError(null);
                  }}
                  placeholder="0.00"
                  className="w-full min-h-[50px] bg-white border border-slate-200 rounded-xl pl-9 pr-3.5 font-mono text-xl font-bold text-slate-900 tabular-nums focus:outline-none focus:border-[#0D6E62] focus:ring-2 focus:ring-[#0D6E62]/15"
                />
              </div>

              {/* Quick preset segmented chips */}
              <div className="grid grid-cols-3 gap-1.5">
                {([
                  ['vencido', 'Vencido', presetAmounts.overdueSum],
                  ['minimo', 'Mínimo', presetAmounts.minSum],
                  ['total', 'Total', presetAmounts.totalSum],
                ] as const).map(([key, label, value]) => {
                  const active = amountPreset === key;
                  const disabled = value <= 0;
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={disabled}
                      onClick={() => applyPreset(key)}
                      className={`min-h-[32px] px-2 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        active
                          ? 'bg-[#E6F4F2] text-[#0D6E62] border border-[#0D6E62]/30'
                          : 'bg-slate-50 text-slate-600 border border-transparent hover:bg-slate-100'
                      }`}
                      title={value > 0 ? money(value) : undefined}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {surplusHint > 0 && (
                <div className="text-[11px] text-[#B45309]">
                  Excedente no aplicado: {money(surplusHint)} (el máximo para los tickets seleccionados es {money(presetAmounts.totalSum)}).
                </div>
              )}
            </div>

            {/* Método de pago (3 métodos permitidos por firestore.rules) */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-600">Método de pago</div>
              <div className="grid grid-cols-3 gap-2">
                {METHOD_OPTIONS.map(({ id, label, Icon }) => {
                  const selected = method === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setMethod(id);
                        setError(null);
                      }}
                      className={`min-h-[42px] px-2 py-2 rounded-xl border text-[11px] font-semibold flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                        selected
                          ? 'bg-[#E6F4F2] border-[#0D6E62] text-[#0D6E62] shadow-xs'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate max-w-full">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Contextual Cash / Reference section */}
            {method === 'efectivo' ? (
              <div className="space-y-2">
                {!activeCashSession && (
                  <div className="px-3 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-[#B45309] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div>
                        La caja está cerrada. Abre un turno para cobrar en <strong>efectivo</strong> (tarjeta y transferencia siguen disponibles).
                      </div>
                      {onGoToCash && (
                        <button
                          type="button"
                          onClick={onGoToCash}
                          className="font-semibold underline cursor-pointer"
                        >
                          Ir a Cortes de Caja
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <label
                  htmlFor="caja-abono-cash"
                  className="block text-xs font-medium text-slate-600"
                >
                  Efectivo recibido
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-base font-semibold text-slate-400">
                    $
                  </span>
                  <input
                    id="caja-abono-cash"
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    value={cashReceivedInput}
                    onChange={(e) => {
                      setCashReceivedInput(e.target.value);
                      setError(null);
                    }}
                    placeholder={allocationPreview.totalApplied > 0 ? allocationPreview.totalApplied.toFixed(2) : '0.00'}
                    className="w-full min-h-[44px] bg-white border border-slate-200 rounded-xl pl-8 pr-3 font-mono text-base font-bold text-slate-900 tabular-nums focus:outline-none focus:border-[#0D6E62] focus:ring-2 focus:ring-[#0D6E62]/15"
                  />
                </div>

                {/* Quick MXN bill chips */}
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    disabled={allocationPreview.totalApplied <= 0}
                    onClick={() => {
                      setCashReceivedInput(allocationPreview.totalApplied.toFixed(2));
                      setError(null);
                    }}
                    className={`min-h-[30px] px-1.5 rounded-lg text-[10.5px] font-semibold border cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      cashReceivedInput !== '' &&
                      Math.abs(parsedCashReceived - allocationPreview.totalApplied) < 0.01
                        ? 'bg-[#E6F4F2] border-[#0D6E62]/30 text-[#0D6E62]'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Exacto
                  </button>
                  {quickBills.map((bill) => {
                    const selected =
                      cashReceivedInput !== '' && Math.abs(parsedCashReceived - bill) < 0.01;
                    return (
                      <button
                        key={bill}
                        type="button"
                        onClick={() => {
                          setCashReceivedInput(bill.toFixed(2));
                          setError(null);
                        }}
                        className={`min-h-[30px] px-1.5 rounded-lg text-[10.5px] font-mono font-semibold border tabular-nums cursor-pointer ${
                          selected
                            ? 'bg-[#E6F4F2] border-[#0D6E62]/30 text-[#0D6E62]'
                            : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        ${bill.toLocaleString('es-MX')}
                      </button>
                    );
                  })}
                </div>

                {/* Change or shortfall strip */}
                {cashShortfall > 0 ? (
                  <div className="px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#B91C1C]">Falta por recibir</span>
                    <span className="font-mono text-sm font-bold text-[#B91C1C] tabular-nums">
                      {money(cashShortfall)}
                    </span>
                  </div>
                ) : (
                  <div className="px-3.5 py-2.5 rounded-xl bg-[#E6F4F2] border border-[#0D6E62]/25 flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#0D6E62]">Cambio a entregar</span>
                    <span className="font-mono text-sm font-bold text-[#0D6E62] tabular-nums">
                      {money(changeDue)}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <label
                  htmlFor="caja-abono-ref"
                  className="block text-xs font-medium text-slate-600"
                >
                  Folio o referencia <span className="text-slate-400 font-normal">(opcional)</span>
                </label>
                <input
                  id="caja-abono-ref"
                  type="text"
                  maxLength={60}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder={method === 'transferencia' ? 'Ej. SPEI-849201' : 'Ej. Auth. 482910'}
                  className="w-full min-h-[42px] bg-white border border-slate-200 rounded-xl px-3 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0D6E62] focus:ring-2 focus:ring-[#0D6E62]/15"
                />
              </div>
            )}

            {/* Summary breakdown */}
            <div className="pt-3 border-t border-slate-100 space-y-1.5 text-xs">
              <div className="flex justify-between gap-2 text-slate-600">
                <span>Capital aplicado</span>
                <span className="font-mono tabular-nums text-slate-800">
                  {money(roundMoney(Math.max(0, allocationPreview.totalApplied - allocationPreview.totalLateFee)))}
                </span>
              </div>
              {allocationPreview.totalLateFee > 0 && (
                <div className="flex justify-between gap-2 text-[#B91C1C]">
                  <span>Mora incluida</span>
                  <span className="font-mono tabular-nums font-semibold">
                    {money(allocationPreview.totalLateFee)}
                  </span>
                </div>
              )}
              <div className="flex justify-between gap-2 text-slate-600">
                <span>Tickets liquidados</span>
                <span className="font-medium text-slate-800 text-right">
                  {allocationPreview.settledFolios.length === 0
                    ? 'Ninguno'
                    : `${allocationPreview.settledFolios.length} (${allocationPreview.settledFolios.slice(0, 2).join(', ')}${allocationPreview.settledFolios.length > 2 ? '…' : ''})`}
                </span>
              </div>
              <div className="pt-1.5 border-t border-slate-100 flex justify-between gap-2 font-semibold text-slate-900">
                <span>Deuda restante</span>
                <span className="font-mono text-sm font-bold tabular-nums">
                  {money(allocationPreview.remainingDebtAfter)}
                </span>
              </div>
            </div>

            {error && (
              <div className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-[11px] text-[#B91C1C]">
                {error}
              </div>
            )}

            {/* Optional quick note */}
            <input
              type="text"
              maxLength={140}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Nota opcional para el comprobante..."
              className="w-full min-h-[36px] bg-slate-50 border border-slate-200 rounded-xl px-3 text-[11px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0D6E62]"
            />

            {/* Primary CTA */}
            <button
              type="submit"
              disabled={!canSubmit}
              className="w-full min-h-[46px] px-4 rounded-xl bg-[#0D6E62] hover:bg-[#0A584E] disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed tabular-nums"
            >
              {saving
                ? 'Registrando abono...'
                : allocationPreview.totalApplied > 0
                  ? `${activeMethodMeta.ctaLabel} · ${money(allocationPreview.totalApplied)}`
                  : activeMethodMeta.ctaLabel}
            </button>

            <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <Lock className="w-3 h-3 shrink-0" />
                <span>Genera ticket imprimible y WhatsApp</span>
              </span>
              {(amountInput || reference || notes || excludedIds.size > 0) && (
                <button
                  type="button"
                  onClick={handleClearCapture}
                  className="font-semibold text-slate-600 hover:text-slate-900 underline cursor-pointer shrink-0"
                >
                  Limpiar
                </button>
              )}
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

interface FragmentRowProps {
  row: AllocationRow;
  accentClass: string;
  rowBgClass: string;
  isExpanded: boolean;
  cachedItems?: SaleItem[];
  isLoadingItems: boolean;
  itemsErr?: string;
  money: (v: number) => string;
  onToggleInclude: () => void;
  onToggleExpand: () => void;
}

function FragmentRow({
  row,
  accentClass,
  rowBgClass,
  isExpanded,
  cachedItems,
  isLoadingItems,
  itemsErr,
  money,
  onToggleInclude,
  onToggleExpand,
}: FragmentRowProps) {
  const r = row.receivable;
  const itemCountLabel =
    cachedItems !== undefined
      ? `${cachedItems.length} artículo${cachedItems.length === 1 ? '' : 's'}`
      : r.saleId
        ? 'Ver artículos'
        : 'Sin detalle';
  const itemsTotal = cachedItems
    ? roundMoney(cachedItems.reduce((acc, it) => acc + it.total, 0))
    : 0;

  return (
    <>
      <tr className={`transition-colors ${accentClass} ${rowBgClass}`}>
        <td className="px-4 py-3 align-middle">
          <button
            type="button"
            onClick={onToggleInclude}
            aria-label={row.included ? `Excluir ${r.folio}` : `Incluir ${r.folio}`}
            className={`w-4 h-4 rounded flex items-center justify-center border cursor-pointer transition-colors ${
              row.included
                ? 'bg-[#0D6E62] border-[#0D6E62] text-white'
                : 'bg-white border-slate-300 text-transparent hover:border-[#0D6E62]'
            }`}
          >
            <Check className="w-3 h-3" strokeWidth={3} />
          </button>
        </td>
        <td
          onClick={onToggleExpand}
          className="px-2 py-3 cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono font-bold text-slate-900">{r.folio}</span>
            {row.overdue && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-red-50 text-[#B91C1C] text-[10px] font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-[#B91C1C]" />
                Vencido
              </span>
            )}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {r.createdAt ? `Compra ${formatDateShort(r.createdAt)} · ` : `${r.kind} · `}
            <span className={r.saleId ? 'text-[#0D6E62] font-medium' : ''}>{itemCountLabel}</span>
            {row.lateFee > 0 && (
              <span className="ml-1.5 text-[#B91C1C] font-semibold">
                · +mora {money(row.lateFee)}
              </span>
            )}
          </div>
        </td>
        <td
          onClick={onToggleExpand}
          className={`px-3 py-3 whitespace-nowrap font-mono cursor-pointer ${
            row.overdue ? 'text-[#B91C1C] font-semibold' : 'text-slate-600'
          }`}
        >
          {formatDateShort(r.nextDueDate)}
        </td>
        <td
          onClick={onToggleExpand}
          className="px-3 py-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap cursor-pointer"
        >
          {money(r.balanceDue)}
        </td>
        <td
          onClick={onToggleExpand}
          className={`px-3 py-3 text-right font-mono tabular-nums font-bold whitespace-nowrap cursor-pointer ${
            row.applied > 0 ? 'text-[#0D6E62]' : 'text-slate-400'
          }`}
        >
          {row.included ? money(row.applied) : '—'}
        </td>
        <td
          onClick={onToggleExpand}
          className="px-3 py-3 text-right whitespace-nowrap cursor-pointer"
        >
          <div className="font-mono tabular-nums font-semibold text-slate-900">
            {money(row.newBalance)}
          </div>
          {row.settled && (
            <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-[#E6F4F2] text-[#0D6E62] text-[10px] font-bold">
              Liquidado
            </span>
          )}
          {!row.included && (
            <span className="inline-block mt-0.5 text-[10px] text-slate-400">
              No incluido
            </span>
          )}
        </td>
        <td className="px-3 py-3 text-right align-middle">
          <button
            type="button"
            onClick={onToggleExpand}
            aria-label={isExpanded ? `Ocultar artículos de ${r.folio}` : `Ver artículos de ${r.folio}`}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-200/60 cursor-pointer"
          >
            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
        </td>
      </tr>

      {isExpanded && (
        <tr className={`bg-slate-50/80 ${accentClass}`}>
          <td colSpan={7} className="px-4 sm:px-6 py-3">
            {!r.saleId ? (
              <div className="text-[11px] text-slate-500 py-1">
                Esta cuenta ({r.kind}) no está vinculada a un ticket de venta. Concepto:{' '}
                <strong className="text-slate-800">{r.notes || 'Saldo manual'}</strong>.
              </div>
            ) : isLoadingItems ? (
              <div className="text-[11px] text-slate-500 py-2">Cargando artículos del ticket...</div>
            ) : itemsErr ? (
              <div className="text-[11px] text-[#B91C1C] py-2">{itemsErr}</div>
            ) : !cachedItems || cachedItems.length === 0 ? (
              <div className="text-[11px] text-slate-500 py-2">
                No se encontraron artículos registrados para {r.folio}.
              </div>
            ) : (
              <div className="space-y-2">
                <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                  <table className="w-full text-[11px]">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-3 py-1.5 text-left font-semibold">Artículo</th>
                        <th className="px-2 py-1.5 text-right font-semibold">Cant.</th>
                        <th className="px-2 py-1.5 text-right font-semibold hidden sm:table-cell">Precio u.</th>
                        <th className="px-3 py-1.5 text-right font-semibold">Importe</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {cachedItems.map((it, idx) => (
                        <tr key={idx}>
                          <td className="px-3 py-1.5">
                            <div className="font-medium text-slate-900">{it.productName}</div>
                            {(it.sku || it.variant) && (
                              <div className="text-[10px] text-slate-400 font-mono">
                                {[it.sku, it.variant].filter(Boolean).join(' · ')}
                              </div>
                            )}
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {it.qty}{' '}
                            {it.unit ? UNIT_LABELS[it.unit as keyof typeof UNIT_LABELS] || it.unit : ''}
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap hidden sm:table-cell">
                            {money(it.unitPrice)}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                            {money(it.total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-4 text-[11px] tabular-nums px-1">
                  {Math.abs(itemsTotal - r.balanceDue) > 0.01 && (
                    <span className="text-slate-500">
                      Saldo pendiente: <strong className="font-mono text-slate-800">{money(r.balanceDue)}</strong>
                    </span>
                  )}
                  <span className="text-slate-600">
                    Total del ticket ({cachedItems.length} artículo{cachedItems.length === 1 ? '' : 's'}):{' '}
                    <strong className="font-mono text-slate-900">{money(itemsTotal)}</strong>
                  </span>
                </div>
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
