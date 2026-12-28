import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download, Plus, Trash2 } from 'lucide-react';
import {
  EXPENSE_CATEGORY_LABELS,
  ExpenseCategory,
  SimplePaymentMethod,
  StoreSnapshot,
} from '../../types';
import { exportExcel, formatDateShort, formatMoney, isDateInClosedPeriod, todayISO, toTimestampMs } from '../../utils/format';
import { createExpense, deleteExpense } from '../../services/posStore';

interface ExpensesViewProps {
  storeId: string;
  data: StoreSnapshot;
  readOnly?: boolean;
  onReload: () => Promise<void>;
}

export function ExpensesView({ storeId, data, readOnly = false, onReload }: ExpensesViewProps) {
  const [category, setCategory] = useState<ExpenseCategory>('renta');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<SimplePaymentMethod>('efectivo');
  const [date, setDate] = useState(todayISO());
  const [recurring, setRecurring] = useState(false);
  const [monthFilter, setMonthFilter] = useState<string>('todos');
  const [catFilter, setCatFilter] = useState<'todas' | ExpenseCategory>('todas');
  const [saving, setSaving] = useState(false);
  const [periodError, setPeriodError] = useState<string | null>(null);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);
  const activeCashSession = data.cashSessions.find((s) => s.status === 'abierta') ?? null;

  const toMonthKey = (val: unknown): string => {
    const ms = toTimestampMs(val);
    if (!ms) return '';
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    data.expenses.forEach((e) => {
      if (e.date && e.date.length >= 7) set.add(e.date.slice(0, 7));
    });
    data.sales.forEach((s) => {
      const mk = toMonthKey(s.createdAt);
      if (mk) set.add(mk);
    });
    data.purchases.forEach((p) => {
      const mk = toMonthKey(p.createdAt);
      if (mk) set.add(mk);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [data.expenses, data.sales, data.purchases]);

  const filteredExpenses = useMemo(() => {
    return data.expenses.filter((e) => {
      if (monthFilter !== 'todos' && !e.date.startsWith(monthFilter)) return false;
      if (catFilter !== 'todas' && e.category !== catFilter) return false;
      return true;
    });
  }, [data.expenses, monthFilter, catFilter]);

  const pnl = useMemo(() => {
    const validSales = data.sales.filter((s) => {
      if (s.status === 'cancelada' || s.saleType === 'cotizacion') return false;
      if (monthFilter !== 'todos' && toMonthKey(s.createdAt) !== monthFilter) return false;
      return true;
    });
    const monthPurchases = data.purchases.filter((p) => {
      if (monthFilter !== 'todos' && toMonthKey(p.createdAt) !== monthFilter) return false;
      return true;
    });
    const revenue = validSales.reduce((acc, s) => acc + s.total, 0);
    const purchasesTotal = monthPurchases.reduce((acc, p) => acc + p.total, 0);
    const expensesTotal = filteredExpenses.reduce((acc, e) => acc + e.amount, 0);
    const balance = revenue - purchasesTotal - expensesTotal;

    const byCat = new Map<ExpenseCategory, number>();
    for (const ex of filteredExpenses) {
      byCat.set(ex.category, (byCat.get(ex.category) ?? 0) + ex.amount);
    }
    const chartData = Array.from(byCat.entries())
      .map(([cat, total]) => ({
        categoria: EXPENSE_CATEGORY_LABELS[cat],
        monto: Math.round(total * 100) / 100,
      }))
      .sort((a, b) => b.monto - a.monto);

    return { revenue, purchasesTotal, expensesTotal, balance, chartData };
  }, [data.sales, data.purchases, filteredExpenses, monthFilter]);

  const downloadFilteredExcel = () => {
    exportExcel(
      `nexo_pos_gastos_${monthFilter}.xlsx`,
      ['Fecha', 'Categoria', 'Descripcion', 'Metodo', 'Monto', 'Recurrente'],
      filteredExpenses.map((e) => [
        e.date,
        EXPENSE_CATEGORY_LABELS[e.category],
        e.description,
        e.method,
        e.amount,
        e.recurring ? 'Sí' : 'No',
      ]),
      'Gastos',
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((Number(amount) || 0) <= 0) return;
    if (isDateInClosedPeriod(date || todayISO(), data.store?.closedPeriodUntil)) {
      setPeriodError(`Periodo cerrado hasta ${data.store?.closedPeriodUntil}: elige una fecha posterior para registrar el gasto.`);
      return;
    }
    setPeriodError(null);
    setSaving(true);
    try {
      await createExpense(
        storeId,
        {
          category,
          description: description || EXPENSE_CATEGORY_LABELS[category],
          amount: Number(amount),
          method,
          date,
          recurring,
        },
        activeCashSession,
      );
      setDescription('');
      setAmount('');
      setRecurring(false);
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="min-h-[38px] text-xs font-medium bg-white border border-slate-200 rounded-lg px-3 text-slate-700"
          >
            <option value="todos">Todos los meses</option>
            {availableMonths.map((mk) => (
              <option key={mk} value={mk}>{mk}</option>
            ))}
          </select>
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value as 'todas' | ExpenseCategory)}
            className="min-h-[38px] text-xs font-medium bg-white border border-slate-200 rounded-lg px-3 text-slate-700"
          >
            <option value="todas">Todas las categorías</option>
            {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={downloadFilteredExcel}
          className="min-h-[38px] inline-flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3.5 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
          <span>Exportar Excel</span>
        </button>
      </div>

      {/* Estado de resultados resumido */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Ingresos por ventas</div>
          <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">{money(pnl.revenue)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Compras de mercancía</div>
          <div className="mt-1 font-mono text-xl font-bold text-slate-700 tabular-nums">-{money(pnl.purchasesTotal)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Gastos operativos</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#B91C1C] tabular-nums">-{money(pnl.expensesTotal)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Flujo neto estimado</div>
          <div className={`mt-1 font-mono text-xl font-bold tabular-nums ${pnl.balance >= 0 ? 'text-[#0D6E62]' : 'text-[#B91C1C]'}`}>
            {money(pnl.balance)}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {!readOnly && (
        <form onSubmit={handleCreate} className="xl:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3.5 h-fit">
          <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
            <Plus className="w-4 h-4 text-[#0D6E62]" />
            <span>Registrar gasto</span>
          </h2>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Categoría</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
              className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm bg-white"
            >
              {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </div>
          <input
            required
            type="text"
            placeholder="Descripción (ej. Recibo de luz diciembre)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm"
          />
          <div className="grid grid-cols-2 gap-3">
            <input
              required
              type="number"
              step="0.01"
              min="0.01"
              placeholder="Monto $"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-sm"
            />
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value as SimplePaymentMethod)}
              className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs bg-white"
            >
              <option value="efectivo">Efectivo</option>
              <option value="transferencia">Transferencia</option>
              <option value="tarjeta">Tarjeta</option>
            </select>
          </div>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
          />
          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={recurring}
              onChange={(e) => setRecurring(e.target.checked)}
              className="accent-[#0D6E62]"
            />
            <span>Gasto recurrente mensual</span>
          </label>
          {periodError && (
            <div className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {periodError}
            </div>
          )}
          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[42px] bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50"
          >
            Guardar gasto
          </button>
        </form>
        )}

        <div className={`${readOnly ? 'xl:col-span-12' : 'xl:col-span-8'} space-y-5`}>
          {pnl.chartData.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="font-display text-base font-bold text-slate-900 mb-3">Distribución por categoría</h2>
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={pnl.chartData} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="categoria" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} width={54} />
                    <Tooltip formatter={(value) => [money(Number(value ?? 0)), 'Gasto']} />
                    <Bar dataKey="monto" fill="#B45309" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-slate-900">
              Historial de gastos ({filteredExpenses.length})
            </h2>
          </div>
          {filteredExpenses.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-slate-500">Sin gastos registrados en este filtro.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                    <th className="text-left font-medium px-5 py-2.5">Fecha</th>
                    <th className="text-left font-medium px-3 py-2.5">Categoría</th>
                    <th className="text-left font-medium px-3 py-2.5">Descripción</th>
                    <th className="text-left font-medium px-3 py-2.5">Método</th>
                    <th className="text-right font-medium px-3 py-2.5">Monto</th>
                    <th className="text-right font-medium px-5 py-2.5"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredExpenses.map((ex) => (
                    <tr key={ex.id}>
                      <td className="px-5 py-3 text-slate-500 whitespace-nowrap">{formatDateShort(ex.date)}</td>
                      <td className="px-3 py-3 text-slate-700">{EXPENSE_CATEGORY_LABELS[ex.category]}</td>
                      <td className="px-3 py-3 font-medium text-slate-900">
                        {ex.description}
                        {ex.recurring ? <span className="text-slate-400"> · Mensual</span> : null}
                      </td>
                      <td className="px-3 py-3 capitalize text-slate-600">{ex.method}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-slate-900">
                        {money(ex.amount)}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {!readOnly && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (isDateInClosedPeriod(ex.date, data.store?.closedPeriodUntil)) {
                                setPeriodError(`Periodo cerrado hasta ${data.store?.closedPeriodUntil}: no se pueden eliminar gastos de fechas cerradas.`);
                                return;
                              }
                              setPeriodError(null);
                              await deleteExpense(storeId, ex.id, ex);
                              await onReload();
                            }}
                            className="p-1.5 text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
