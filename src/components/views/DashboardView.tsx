import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  Clock,
  Landmark,
  MessageCircle,
  Package,
  Plus,
  Receipt,
  ShieldCheck,
  Store,
  Target,
  TrendingDown,
  TrendingUp,
  Truck,
  Wallet,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  EXPENSE_CATEGORY_LABELS,
  ExpenseCategory,
  NavModule,
  ProductCategory,
  StoreSnapshot,
  UNIT_LABELS,
} from '../../types';
import {
  addDaysISO,
  daysUntil,
  formatDateShort,
  formatMoney,
  isOverdue,
  roundMoney,
  todayISO,
  toTimestampMs,
  whatsappUrl,
} from '../../utils/format';

interface DashboardViewProps {
  data: StoreSnapshot;
  onNavigate: (mod: NavModule) => void;
  onSeedSample: () => Promise<void>;
  canViewCosts?: boolean;
}

type PeriodKey = 'hoy' | '7d' | '30d' | 'mes';
type FlowMode = 'ingresos' | 'comparativo';
type DonutMode = 'modalidad' | 'giro';
type ActivityTab = 'ventas' | 'compras' | 'gastos';
type RightListTab = 'productos' | 'equipo' | 'sucursales';

const DONUT_PALETTE = ['#38BDF8', '#10B981', '#8B5CF6', '#F59E0B', '#6366F1', '#EC4899'];

const CATEGORY_TILE_STYLES: Record<ProductCategory, string> = {
  abarrotes: 'bg-emerald-100/80 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  ropa: 'bg-violet-100/80 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300',
  muebles: 'bg-amber-100/80 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  linea_blanca: 'bg-sky-100/80 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
  electrodomesticos: 'bg-indigo-100/80 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  otros: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
};

function toLocalISO(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getRecordISO(val: unknown): string {
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) {
    return val.slice(0, 10);
  }
  const ms = toTimestampMs(val);
  return ms > 0 ? toLocalISO(ms) : '';
}

function getPeriodBounds(period: PeriodKey): {
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  label: string;
  daysCount: number;
} {
  const today = todayISO();
  if (period === 'hoy') {
    const yesterday = addDaysISO(today, -1);
    return {
      from: today,
      to: today,
      prevFrom: yesterday,
      prevTo: yesterday,
      label: 'Hoy',
      daysCount: 1,
    };
  }
  if (period === '7d') {
    return {
      from: addDaysISO(today, -6),
      to: today,
      prevFrom: addDaysISO(today, -13),
      prevTo: addDaysISO(today, -7),
      label: 'Últimos 7 días',
      daysCount: 7,
    };
  }
  if (period === '30d') {
    return {
      from: addDaysISO(today, -29),
      to: today,
      prevFrom: addDaysISO(today, -59),
      prevTo: addDaysISO(today, -30),
      label: 'Últimos 30 días',
      daysCount: 30,
    };
  }
  const now = new Date();
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const daysElapsed = Math.max(1, now.getDate());
  const prevMonthEnd = addDaysISO(monthStart, -1);
  const prevMonthStart = `${prevMonthEnd.slice(0, 7)}-01`;
  const prevCapDay = Math.min(Number(prevMonthEnd.slice(8, 10)) || 28, daysElapsed);
  const prevTo = `${prevMonthEnd.slice(0, 7)}-${String(prevCapDay).padStart(2, '0')}`;
  return {
    from: monthStart,
    to: today,
    prevFrom: prevMonthStart,
    prevTo,
    label: 'Este mes',
    daysCount: daysElapsed,
  };
}

function formatAxisCompact(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}k`;
  return `${sign}$${Math.round(abs)}`;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PR';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function DashboardView({ data, onNavigate, onSeedSample, canViewCosts = true }: DashboardViewProps) {
  const [seeding, setSeeding] = useState(false);
  const [period, setPeriod] = useState<PeriodKey>('7d');
  const [flowMode, setFlowMode] = useState<FlowMode>('ingresos');
  const [donutMode, setDonutMode] = useState<DonutMode>('modalidad');
  const [activityTab, setActivityTab] = useState<ActivityTab>('ventas');
  const [rightTab, setRightTab] = useState<RightListTab>('productos');

  const dailyGoal = Math.max(0, Number(data.store?.dailySalesGoal ?? 5000));
  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);

  const bounds = useMemo(() => getPeriodBounds(period), [period]);

  const metrics = useMemo(() => {
    const inRange = (iso: string, from: string, to: string) => Boolean(iso && iso >= from && iso <= to);
    const productMap = new Map(data.products.map((p) => [p.id, p]));

    const validSales = data.sales.filter((s) => s.status !== 'cancelada' && s.saleType !== 'cotizacion');
    const periodSales = validSales.filter((s) => inRange(getRecordISO(s.createdAt), bounds.from, bounds.to));
    const prevSales = validSales.filter((s) => inRange(getRecordISO(s.createdAt), bounds.prevFrom, bounds.prevTo));

    const periodRevenue = roundMoney(periodSales.reduce((acc, s) => acc + s.total, 0));
    const prevRevenue = roundMoney(prevSales.reduce((acc, s) => acc + s.total, 0));
    const revenueDeltaPct =
      prevRevenue > 0 ? roundMoney(((periodRevenue - prevRevenue) / prevRevenue) * 100) : null;
    const avgTicket = periodSales.length > 0 ? roundMoney(periodRevenue / periodSales.length) : 0;

    const contadoSales = periodSales.filter((s) => s.saleType === 'contado');
    const creditoSales = periodSales.filter((s) => s.saleType === 'credito');
    const apartadoSales = periodSales.filter((s) => s.saleType === 'apartado');

    const contadoRevenue = roundMoney(contadoSales.reduce((acc, s) => acc + s.total, 0));
    const creditoRevenue = roundMoney(creditoSales.reduce((acc, s) => acc + s.total, 0));
    const apartadoRevenue = roundMoney(apartadoSales.reduce((acc, s) => acc + s.total, 0));

    // COGS & sold items from inventoryMoves tied to completed sales
    const saleMovesBySaleId = new Map<string, typeof data.inventoryMoves>();
    for (const mv of data.inventoryMoves) {
      if (mv.type !== 'venta' || !mv.referenceId) continue;
      const list = saleMovesBySaleId.get(mv.referenceId) ?? [];
      list.push(mv);
      saleMovesBySaleId.set(mv.referenceId, list);
    }

    let totalCogs = 0;
    let salesWithCost = 0;
    const topProdAgg = new Map<
      string,
      {
        productId: string;
        name: string;
        sku: string;
        category: ProductCategory;
        qty: number;
        cost: number;
        estRevenue: number;
        stock: number;
        unit: string;
      }
    >();
    const categorySoldAgg = new Map<ProductCategory, number>();

    for (const s of periodSales) {
      const moves = saleMovesBySaleId.get(s.id) ?? [];
      if (moves.length > 0) {
        salesWithCost += 1;
        for (const mv of moves) {
          const prod = productMap.get(mv.productId);
          const q = Math.abs(mv.qty);
          const unitCost = mv.unitCost ?? prod?.costPrice ?? 0;
          const mvCost = mv.totalCost !== undefined ? Math.abs(mv.totalCost) : roundMoney(q * unitCost);
          const estLineRev = roundMoney(q * (prod?.salePrice ?? unitCost));
          const cat: ProductCategory = prod?.category ?? 'otros';
          totalCogs = roundMoney(totalCogs + mvCost);

          const cur = topProdAgg.get(mv.productId) ?? {
            productId: mv.productId,
            name: mv.productName || prod?.name || 'Producto',
            sku: prod?.sku ?? '',
            category: cat,
            qty: 0,
            cost: 0,
            estRevenue: 0,
            stock: prod?.stock ?? 0,
            unit: prod ? UNIT_LABELS[prod.unit] : 'pza',
          };
          cur.qty = roundMoney(cur.qty + q);
          cur.cost = roundMoney(cur.cost + mvCost);
          cur.estRevenue = roundMoney(cur.estRevenue + estLineRev);
          topProdAgg.set(mv.productId, cur);

          categorySoldAgg.set(cat, roundMoney((categorySoldAgg.get(cat) ?? 0) + estLineRev));
        }
      }
    }

    const topProducts = Array.from(topProdAgg.values())
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 6);

    // Operating expenses in period
    const periodExpenses = data.expenses.filter((e) =>
      inRange(getRecordISO(e.date || e.createdAt), bounds.from, bounds.to),
    );
    const totalExpenses = roundMoney(periodExpenses.reduce((acc, e) => acc + e.amount, 0));
    const prevExpenses = data.expenses.filter((e) =>
      inRange(getRecordISO(e.date || e.createdAt), bounds.prevFrom, bounds.prevTo),
    );
    const prevExpensesTotal = roundMoney(prevExpenses.reduce((acc, e) => acc + e.amount, 0));

    const expenseByCatMap = new Map<ExpenseCategory, number>();
    for (const e of periodExpenses) {
      expenseByCatMap.set(e.category, roundMoney((expenseByCatMap.get(e.category) ?? 0) + e.amount));
    }
    const topExpenseCategories = Array.from(expenseByCatMap.entries())
      .map(([cat, total]) => ({ cat, label: EXPENSE_CATEGORY_LABELS[cat] ?? cat, total }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 3);

    // Purchases & pending purchase orders
    const periodPurchases = data.purchases.filter(
      (p) => p.status !== 'cancelada' && inRange(getRecordISO(p.createdAt), bounds.from, bounds.to),
    );
    const totalPurchases = roundMoney(periodPurchases.reduce((acc, p) => acc + p.total, 0));
    const pendingPOs = data.purchases.filter((p) => p.status === 'pendiente');

    // Refunds & shrinkage
    const periodReturns = data.returns.filter((r) => inRange(getRecordISO(r.createdAt), bounds.from, bounds.to));
    const directRefunds = roundMoney(
      periodReturns
        .filter((r) => r.resolution === 'efectivo' || r.resolution === 'transferencia')
        .reduce((acc, r) => acc + r.amount, 0),
    );
    const periodShrinkageMoves = data.inventoryMoves.filter(
      (mv) =>
        (mv.type === 'merma' || (mv.type === 'ajuste' && mv.qty < 0)) &&
        inRange(getRecordISO(mv.createdAt), bounds.from, bounds.to),
    );
    const shrinkageLoss = roundMoney(
      periodShrinkageMoves.reduce((acc, mv) => {
        const unitCost = mv.unitCost ?? productMap.get(mv.productId)?.costPrice ?? 0;
        return acc + Math.abs(mv.qty) * unitCost;
      }, 0),
    );

    const grossProfit = roundMoney(periodRevenue - totalCogs);
    const grossMarginPct = periodRevenue > 0 ? roundMoney((grossProfit / periodRevenue) * 100) : 0;
    const netProfit = roundMoney(grossProfit - totalExpenses - directRefunds - shrinkageLoss);
    const netMarginPct = periodRevenue > 0 ? roundMoney((netProfit / periodRevenue) * 100) : 0;

    // Liquidity, Receivables, Payables
    const activeBanks = data.bankAccounts.filter((b) => b.active);
    const totalBankBalance = roundMoney(activeBanks.reduce((acc, b) => acc + b.currentBalance, 0));

    const openCxC = data.receivables.filter((r) => r.balanceDue > 0.01);
    const totalCxC = roundMoney(openCxC.reduce((acc, r) => acc + r.balanceDue, 0));
    const overdueCxC = openCxC.filter((r) => isOverdue(r.nextDueDate, r.balanceDue));
    const overdueCxCAmount = roundMoney(overdueCxC.reduce((acc, r) => acc + r.balanceDue, 0));

    const openCxP = data.payables.filter((p) => p.balanceDue > 0.01);
    const totalCxP = roundMoney(openCxP.reduce((acc, p) => acc + p.balanceDue, 0));
    const overdueCxP = openCxP.filter((p) => isOverdue(p.dueDate, p.balanceDue));
    const overdueCxPAmount = roundMoney(overdueCxP.reduce((acc, p) => acc + p.balanceDue, 0));

    const netFinancialPosition = roundMoney(totalBankBalance + totalCxC - totalCxP);

    // Inventory & Risk Items
    const activeProducts = data.products.filter((p) => p.active);
    const outOfStock = activeProducts.filter((p) => p.stock <= 0);
    const lowStock = activeProducts.filter((p) => p.stock > 0 && p.stock <= p.minStock);
    const criticalStockList = [...outOfStock, ...lowStock]
      .sort((a, b) => a.stock - b.stock)
      .slice(0, 6);
    const expiringSoon = activeProducts.filter((p) => p.expiryDate && daysUntil(p.expiryDate) <= 30);

    const inventoryCostValue = roundMoney(
      data.products.reduce((acc, p) => acc + Math.max(0, p.stock) * p.costPrice, 0),
    );
    const inventorySaleValue = roundMoney(
      data.products.reduce((acc, p) => acc + Math.max(0, p.stock) * p.salePrice, 0),
    );
    const potentialInventoryMargin = roundMoney(inventorySaleValue - inventoryCostValue);

    const overdueDaysThreshold = Math.max(1, Number(data.store?.transferOverdueDays) || 10);
    const inTransitTransfers = data.stockTransfers.filter((t) => t.status === 'en_transito');
    const inTransitUnits = roundMoney(
      inTransitTransfers.reduce((acc, t) => acc + Math.max(0, t.qty - (Number(t.receivedQty) || 0)), 0),
    );
    const inTransitValue = roundMoney(
      inTransitTransfers.reduce(
        (acc, t) => acc + Math.max(0, t.qty - (Number(t.receivedQty) || 0)) * (Number(t.unitCost) || 0),
        0,
      ),
    );
    const overdueTransfers = inTransitTransfers.filter((t) => {
      const ms = toTimestampMs(t.createdAt);
      if (!ms) return false;
      return Math.floor((Date.now() - ms) / 86400000) >= overdueDaysThreshold;
    }).length;
    const openDiscrepancies = data.stockTransfers.filter((t) => t.status === 'con_discrepancia').length;

    const pendingDeliveries = data.deliveries.filter(
      (d) => d.status === 'pendiente' || d.status === 'en_ruta',
    ).length;
    const openWarranties = data.warranties.filter(
      (w) => w.status !== 'entregado' && w.status !== 'rechazado',
    ).length;

    // Daily flow buckets for AreaChart
    const chartSpan = period === 'hoy' ? 7 : bounds.daysCount;
    const chartStart = addDaysISO(todayISO(), -(chartSpan - 1));
    const flowBuckets: { iso: string; dia: string; ingresos: number; egresos: number }[] = [];
    for (let i = 0; i < chartSpan; i++) {
      const iso = addDaysISO(chartStart, i);
      const d = new Date(`${iso}T12:00:00`);
      const dia =
        chartSpan <= 10
          ? d.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric' }).replace('.', '')
          : d.toLocaleDateString('es-MX', { day: '2-digit', month: 'short' }).replace('.', '');
      flowBuckets.push({ iso, dia, ingresos: 0, egresos: 0 });
    }
    const flowMap = new Map(flowBuckets.map((b) => [b.iso, b]));
    for (const s of validSales) {
      const b = flowMap.get(getRecordISO(s.createdAt));
      if (b) b.ingresos = roundMoney(b.ingresos + s.total);
    }
    for (const e of data.expenses) {
      const b = flowMap.get(getRecordISO(e.date || e.createdAt));
      if (b) b.egresos = roundMoney(b.egresos + e.amount);
    }
    for (const p of data.purchases) {
      if (p.status === 'cancelada') continue;
      const b = flowMap.get(getRecordISO(p.createdAt));
      if (b) b.egresos = roundMoney(b.egresos + p.total);
    }

    // Donut dataset 1: Sales by payment/sale modality
    const modalityDonutRaw = [
      { name: 'Contado', value: contadoRevenue, count: contadoSales.length },
      { name: 'Crédito', value: creditoRevenue, count: creditoSales.length },
      { name: 'Apartado', value: apartadoRevenue, count: apartadoSales.length },
    ].filter((d) => d.value > 0);
    const modalityTotal = modalityDonutRaw.reduce((acc, d) => acc + d.value, 0);
    const modalityDonut = modalityDonutRaw.map((d, i) => ({
      ...d,
      pct: modalityTotal > 0 ? Math.round((d.value / modalityTotal) * 100) : 0,
      color: DONUT_PALETTE[i % DONUT_PALETTE.length],
    }));

    // Donut dataset 2: Sales by category (or inventory capital by category if 0 sales in period)
    const soldCatEntries = (Object.keys(CATEGORY_LABELS) as ProductCategory[])
      .map((cat) => ({
        name: CATEGORY_LABELS[cat],
        value: categorySoldAgg.get(cat) ?? 0,
      }))
      .filter((c) => c.value > 0)
      .sort((a, b) => b.value - a.value);

    const stockCatEntries = (Object.keys(CATEGORY_LABELS) as ProductCategory[])
      .map((cat) => {
        const prods = data.products.filter((p) => p.category === cat);
        const val = roundMoney(prods.reduce((acc, p) => acc + Math.max(0, p.stock) * p.costPrice, 0));
        return { name: CATEGORY_LABELS[cat], value: val };
      })
      .filter((c) => c.value > 0)
      .sort((a, b) => b.value - a.value);

    const usingStockFallbackForGiro = soldCatEntries.length === 0;
    const rawGiro = usingStockFallbackForGiro ? stockCatEntries : soldCatEntries;
    const giroTotal = rawGiro.reduce((acc, d) => acc + d.value, 0);
    const giroDonut = rawGiro.slice(0, 6).map((d, i) => ({
      ...d,
      pct: giroTotal > 0 ? Math.round((d.value / giroTotal) * 100) : 0,
      color: DONUT_PALETTE[i % DONUT_PALETTE.length],
    }));

    // Customers & Team ranking
    const custAgg = new Map<string, { name: string; ops: number; total: number }>();
    const sellerAgg = new Map<string, { name: string; ops: number; total: number }>();
    for (const s of periodSales) {
      const cName = s.customerName?.trim() || 'Público general';
      const cCur = custAgg.get(cName) ?? { name: cName, ops: 0, total: 0 };
      cCur.ops += 1;
      cCur.total = roundMoney(cCur.total + s.total);
      custAgg.set(cName, cCur);

      const uName = s.userName?.trim() || 'Sin asignar';
      const uCur = sellerAgg.get(uName) ?? { name: uName, ops: 0, total: 0 };
      uCur.ops += 1;
      uCur.total = roundMoney(uCur.total + s.total);
      sellerAgg.set(uName, uCur);
    }
    const topCustomers = Array.from(custAgg.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);
    const topSellers = Array.from(sellerAgg.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);

    // Multi-branch performance
    const activeBranches = data.branches.filter((b) => b.active);
    const branchPerf = activeBranches.map((b) => {
      const bSales = periodSales.filter((s) => (s.branchId || b.id) === b.id || (!s.branchId && b.isDefault));
      const bExpenses = periodExpenses.filter((e) => (e.branchId || b.id) === b.id || (!e.branchId && b.isDefault));
      const bRevenue = roundMoney(bSales.reduce((acc, s) => acc + s.total, 0));
      const bExpTotal = roundMoney(bExpenses.reduce((acc, e) => acc + e.amount, 0));
      return {
        id: b.id,
        name: b.name,
        isDefault: b.isDefault,
        ops: bSales.length,
        revenue: bRevenue,
        expenses: bExpTotal,
      };
    });

    const upcomingCxC = openCxC
      .filter((r) => daysUntil(r.nextDueDate) <= 7)
      .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate))
      .slice(0, 5);
    const upcomingCxP = openCxP
      .filter((p) => daysUntil(p.dueDate) <= 7)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, 5);

    return {
      periodRevenue,
      revenueDeltaPct,
      salesCount: periodSales.length,
      avgTicket,
      contadoRevenue,
      creditoRevenue,
      apartadoRevenue,
      totalCogs,
      salesWithCost,
      grossProfit,
      grossMarginPct,
      totalExpenses,
      prevExpensesTotal,
      expensesCount: periodExpenses.length,
      topExpenseCategories,
      totalPurchases,
      purchasesCount: periodPurchases.length,
      pendingPOsCount: pendingPOs.length,
      directRefunds,
      shrinkageLoss,
      netProfit,
      netMarginPct,
      activeBanks,
      totalBankBalance,
      openCxCCount: openCxC.length,
      totalCxC,
      overdueCxCCount: overdueCxC.length,
      overdueCxCAmount,
      openCxPCount: openCxP.length,
      totalCxP,
      overdueCxPCount: overdueCxP.length,
      overdueCxPAmount,
      netFinancialPosition,
      activeProductsCount: activeProducts.length,
      outOfStockCount: outOfStock.length,
      lowStockCount: lowStock.length,
      criticalStockList,
      expiringSoon,
      inventoryCostValue,
      inventorySaleValue,
      potentialInventoryMargin,
      inTransitUnits,
      inTransitValue,
      overdueTransfers,
      openDiscrepancies,
      pendingDeliveries,
      openWarranties,
      flowBuckets,
      modalityDonut,
      giroDonut,
      giroTotal,
      usingStockFallbackForGiro,
      topProducts,
      topCustomers,
      topSellers,
      branchPerf,
      upcomingCxC,
      upcomingCxP,
    };
  }, [data, bounds, period]);

  const periodGoal = roundMoney(dailyGoal * bounds.daysCount);
  const goalPct = periodGoal > 0 ? Math.min(100, Math.round((metrics.periodRevenue / periodGoal) * 100)) : 0;

  const activeDonut = donutMode === 'modalidad' ? metrics.modalityDonut : metrics.giroDonut;
  const donutCenterLabel =
    donutMode === 'modalidad'
      ? `${metrics.salesCount}`
      : metrics.usingStockFallbackForGiro
        ? formatAxisCompact(metrics.giroTotal)
        : formatAxisCompact(metrics.giroTotal);
  const donutCenterSub =
    donutMode === 'modalidad'
      ? 'operaciones'
      : metrics.usingStockFallbackForGiro
        ? 'en inventario'
        : 'vendido';

  const handleSeed = async () => {
    setSeeding(true);
    try {
      await onSeedSample();
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Executive Bar */}
      <section className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl px-5 py-3.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#0D6E62] text-white flex items-center justify-center shrink-0">
            <Store className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-base font-bold text-slate-900 truncate">
              {data.store?.name ?? 'Mi Negocio'}
            </h1>
            <p className="text-xs text-slate-500 truncate tabular-nums">
              Dirección general · {metrics.activeProductsCount} productos activos · {data.customers.length} clientes
              {data.branches.length > 1 ? ` · ${data.branches.filter((b) => b.active).length} sucursales` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
            <Calendar className="w-3.5 h-3.5 text-slate-400 ml-2 mr-0.5 hidden sm:block" />
            {([
              ['hoy', 'Hoy'],
              ['7d', '7 días'],
              ['30d', '30 días'],
              ['mes', 'Este mes'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPeriod(key)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  period === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="min-h-[36px] px-4 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Estado de resultados
          </button>
        </div>
      </section>

      {/* Onboarding Banner if Catalog Empty */}
      {data.products.length === 0 && (
        <section className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">Tu negocio está listo para comenzar</h2>
            <p className="text-sm text-slate-600 mt-1">
              Da de alta tu inventario inicial o carga un catálogo de ejemplo para visualizar tus métricas ejecutivas y gráficas en vivo.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleSeed}
              disabled={seeding}
              className="min-h-[42px] px-4 py-2 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer disabled:opacity-60"
            >
              {seeding ? 'Cargando...' : 'Cargar catálogo de ejemplo'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('catalog')}
              className="min-h-[42px] px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-medium rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Crear producto</span>
            </button>
          </div>
        </section>
      )}

      {/* Row 1: Pastel KPI Cards */}
      <section className={`grid grid-cols-1 sm:grid-cols-2 ${canViewCosts ? 'xl:grid-cols-4' : 'xl:grid-cols-3'} gap-4`}>
        {/* KPI 1: Ingresos */}
        <button
          type="button"
          onClick={() => onNavigate('sales')}
          className="text-left rounded-2xl border border-sky-200/75 dark:border-sky-800/40 bg-sky-50/85 dark:bg-sky-950/35 p-5 transition-colors hover:border-sky-300 dark:hover:border-sky-700 cursor-pointer flex items-start gap-3.5"
        >
          <div className="w-11 h-11 rounded-xl bg-white dark:bg-slate-900 border border-sky-100 dark:border-sky-900/60 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0">
            <TrendingUp className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
              Ingresos · {bounds.label}
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums truncate">
              {money(metrics.periodRevenue)}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs font-mono tabular-nums">
              {metrics.revenueDeltaPct !== null ? (
                <span
                  className={`inline-flex items-center gap-0.5 font-semibold ${
                    metrics.revenueDeltaPct >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-[#B91C1C]'
                  }`}
                >
                  {metrics.revenueDeltaPct >= 0 ? (
                    <TrendingUp className="w-3 h-3" />
                  ) : (
                    <TrendingDown className="w-3 h-3" />
                  )}
                  {metrics.revenueDeltaPct >= 0 ? '+' : ''}
                  {metrics.revenueDeltaPct}%
                </span>
              ) : (
                <span className="text-slate-500">Sin base previa</span>
              )}
              <span className="text-slate-400">·</span>
              <span className="text-slate-600 dark:text-slate-300">{metrics.salesCount} ops</span>
            </div>
          </div>
        </button>

        {/* KPI 2: Utilidad neta */}
        {canViewCosts && (
        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className="text-left rounded-2xl border border-emerald-200/75 dark:border-emerald-800/40 bg-emerald-50/85 dark:bg-emerald-950/35 p-5 transition-colors hover:border-emerald-300 dark:hover:border-emerald-700 cursor-pointer flex items-start gap-3.5"
        >
          <div className="w-11 h-11 rounded-xl bg-white dark:bg-slate-900 border border-emerald-100 dark:border-emerald-900/60 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
            <Wallet className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
              Utilidad neta operativa
            </div>
            <div
              className={`mt-1 font-mono text-2xl font-bold tabular-nums truncate ${
                metrics.netProfit >= 0 ? 'text-slate-900' : 'text-[#B91C1C]'
              }`}
            >
              {money(metrics.netProfit)}
            </div>
            <div className="mt-1.5 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 truncate">
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                Margen {metrics.netMarginPct.toFixed(1)}%
              </span>{' '}
              · Bruta {formatAxisCompact(metrics.grossProfit)}
            </div>
          </div>
        </button>
        )}

        {/* KPI 3: Posición financiera neta */}
        <button
          type="button"
          onClick={() => onNavigate('banking')}
          className="text-left rounded-2xl border border-violet-200/75 dark:border-violet-800/40 bg-violet-50/85 dark:bg-violet-950/35 p-5 transition-colors hover:border-violet-300 dark:hover:border-violet-700 cursor-pointer flex items-start gap-3.5"
        >
          <div className="w-11 h-11 rounded-xl bg-white dark:bg-slate-900 border border-violet-100 dark:border-violet-900/60 flex items-center justify-center text-violet-600 dark:text-violet-400 shrink-0">
            <Landmark className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
              Posición financiera neta
            </div>
            <div
              className={`mt-1 font-mono text-2xl font-bold tabular-nums truncate ${
                metrics.netFinancialPosition >= 0 ? 'text-slate-900' : 'text-[#B91C1C]'
              }`}
            >
              {money(metrics.netFinancialPosition)}
            </div>
            <div className="mt-1.5 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 truncate">
              Bancos {formatAxisCompact(metrics.totalBankBalance)} · CxC {formatAxisCompact(metrics.totalCxC)}
            </div>
          </div>
        </button>

        {/* KPI 4: Cumplimiento de meta (with progress bar like reference Card 4) */}
        <div className="rounded-2xl border border-amber-200/75 dark:border-amber-800/40 bg-amber-50/85 dark:bg-amber-950/35 p-5 flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-white dark:bg-slate-900 border border-amber-100 dark:border-amber-900/60 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
            <Target className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
                Meta del período
              </span>
              <span className="text-[11px] font-mono text-slate-500 shrink-0" title="Configurada en Configuración → Tienda">
                {formatAxisCompact(periodGoal)}
              </span>
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="font-mono text-2xl font-bold text-slate-900 tabular-nums">{goalPct}%</span>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums truncate">
                Prom. {money(metrics.avgTicket)}
              </span>
            </div>
            <div className="mt-2 h-2 w-full bg-amber-200/60 dark:bg-amber-900/40 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-500 rounded-full transition-all"
                style={{ width: `${goalPct}%` }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Row 2: Smooth Area Chart + Donut Distribution */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Revenue Smooth Area Chart */}
        <div className="xl:col-span-8 bg-white border border-slate-200 rounded-2xl p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                {flowMode === 'ingresos' ? 'Resumen de ingresos' : 'Ingresos vs Compras y gastos'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {flowMode === 'ingresos'
                  ? `Facturación diaria · Total ${money(metrics.periodRevenue)}`
                  : `Comparativo diario · Ingresos ${money(metrics.periodRevenue)} vs Egresos ${money(roundMoney(metrics.totalExpenses + metrics.totalPurchases))}`}
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl shrink-0">
              <button
                type="button"
                onClick={() => setFlowMode('ingresos')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                  flowMode === 'ingresos' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Ingresos
              </button>
              <button
                type="button"
                onClick={() => setFlowMode('comparativo')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                  flowMode === 'comparativo' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                vs Egresos
              </button>
            </div>
          </div>

          <div className="h-64 w-full flex-1 min-h-[250px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={metrics.flowBuckets} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="revAreaFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#3B82F6" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="expAreaFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="dia" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis
                  tickFormatter={formatAxisCompact}
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  width={54}
                />
                <Tooltip
                  formatter={(value, name) => [
                    money(Number(value ?? 0)),
                    name === 'ingresos' ? 'Ingresos' : 'Compras y gastos',
                  ]}
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #E2E8F0',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="ingresos"
                  stroke="#2563EB"
                  strokeWidth={2.5}
                  fill="url(#revAreaFill)"
                  dot={{ r: 3.5, fill: '#FFFFFF', stroke: '#2563EB', strokeWidth: 2 }}
                  activeDot={{ r: 5, fill: '#2563EB', stroke: '#FFFFFF', strokeWidth: 2 }}
                />
                {flowMode === 'comparativo' && (
                  <Area
                    type="monotone"
                    dataKey="egresos"
                    stroke="#D97706"
                    strokeWidth={2}
                    strokeDasharray="4 3"
                    fill="url(#expAreaFill)"
                    dot={{ r: 3, fill: '#FFFFFF', stroke: '#D97706', strokeWidth: 1.75 }}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Right: Donut Chart with Centered Total + Vertical Breakdown */}
        <div className="xl:col-span-4 bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="font-display text-base font-bold text-slate-900">
              {donutMode === 'modalidad' ? 'Ventas por modalidad' : 'Distribución por giro'}
            </h2>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => setDonutMode('modalidad')}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                  donutMode === 'modalidad' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Modalidad
              </button>
              <button
                type="button"
                onClick={() => setDonutMode('giro')}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                  donutMode === 'giro' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Por giro
              </button>
            </div>
          </div>

          {activeDonut.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-10 text-center text-xs text-slate-400">
              Sin operaciones registradas en {bounds.label.toLowerCase()}.
            </div>
          ) : (
            <div className="flex-1 flex flex-col sm:flex-row xl:flex-col 2xl:flex-row items-center gap-4">
              <div className="relative w-44 h-44 shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={activeDonut}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={76}
                      paddingAngle={3}
                      cornerRadius={4}
                      stroke="none"
                    >
                      {activeDonut.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val) => [money(Number(val ?? 0)), 'Monto']}
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #E2E8F0',
                        fontSize: '12px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <span className="font-mono text-lg font-bold text-slate-900 tabular-nums leading-tight">
                    {donutCenterLabel}
                  </span>
                  <span className="text-[11px] text-slate-500">{donutCenterSub}</span>
                </div>
              </div>

              <div className="w-full flex-1 space-y-2.5">
                {activeDonut.map((item) => (
                  <div key={item.name} className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="text-slate-700 truncate font-medium">{item.name}</span>
                    </div>
                    <div className="font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                      {item.pct}%
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500 font-mono tabular-nums">
            <span>{donutMode === 'giro' && metrics.usingStockFallbackForGiro ? 'Valor inventario' : `Período: ${bounds.label}`}</span>
            <span className="font-semibold text-slate-900">
              {donutMode === 'modalidad' ? money(metrics.periodRevenue) : money(metrics.giroTotal)}
            </span>
          </div>
        </div>
      </section>

      {/* Row 3: Commercial Activity Table (Left) + Top Products / Team / Branches (Right) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Recent Commercial Activity */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-bold text-slate-900 mr-1">Actividad reciente</h2>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
                {([
                  ['ventas', 'Facturación'],
                  ['compras', 'Compras'],
                  ['gastos', 'Gastos'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActivityTab(key)}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                      activityTab === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onNavigate(
                  activityTab === 'compras' ? 'purchases' : activityTab === 'gastos' ? 'expenses' : 'sales',
                )
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0D6E62] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Ver todo</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {activityTab === 'ventas' && (
            data.sales.length === 0 ? (
              <div className="flex-1 flex items-center justify-center py-10 text-xs text-slate-400">
                Aún no hay operaciones registradas en el historial.
              </div>
            ) : (
              <div className="overflow-x-auto flex-1">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="text-left font-medium py-2 pr-3">Folio</th>
                      <th className="text-left font-medium py-2 px-3">Cliente</th>
                      <th className="text-right font-medium py-2 px-3">Artículos</th>
                      <th className="text-right font-medium py-2 px-3">Monto</th>
                      <th className="text-right font-medium py-2 pl-3">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.sales.slice(0, 6).map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {s.folio}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-800 truncate max-w-[180px]">{s.customerName}</div>
                          <div className="text-[11px] text-slate-400">{formatDateShort(s.createdAt)}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                          {s.itemCount} {s.itemCount === 1 ? 'art.' : 'arts.'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          {money(s.total)}
                        </td>
                        <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                          <span
                            className={`font-semibold capitalize ${
                              s.status === 'cancelada'
                                ? 'text-slate-400 line-through'
                                : s.balanceDue > 0
                                  ? 'text-[#B45309]'
                                  : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {s.status === 'cancelada'
                              ? 'Cancelada'
                              : s.saleType === 'cotizacion'
                                ? 'Cotización'
                                : s.balanceDue > 0
                                  ? `${s.saleType} · Saldo`
                                  : s.saleType}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}

          {activityTab === 'compras' && (
            data.purchases.length === 0 ? (
              <div className="flex-1 flex items-center justify-center py-10 text-xs text-slate-400">
                Aún no hay compras ni órdenes registradas.
              </div>
            ) : (
              <div className="overflow-x-auto flex-1">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="text-left font-medium py-2 pr-3">Folio</th>
                      <th className="text-left font-medium py-2 px-3">Proveedor</th>
                      <th className="text-left font-medium py-2 px-3">Pago</th>
                      <th className="text-right font-medium py-2 px-3">Total</th>
                      <th className="text-right font-medium py-2 pl-3">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.purchases.slice(0, 6).map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {p.folio}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-800 truncate max-w-[180px]">{p.supplierName}</div>
                          <div className="text-[11px] text-slate-400">{formatDateShort(p.createdAt)}</div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 capitalize whitespace-nowrap">{p.paymentType}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          {money(p.total)}
                        </td>
                        <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                          <span
                            className={`font-semibold capitalize ${
                              p.status === 'pendiente'
                                ? 'text-[#B45309]'
                                : p.status === 'cancelada'
                                  ? 'text-slate-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {p.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}

          {activityTab === 'gastos' && (
            data.expenses.length === 0 ? (
              <div className="flex-1 flex items-center justify-center py-10 text-xs text-slate-400">
                Aún no hay gastos operativos registrados.
              </div>
            ) : (
              <div className="overflow-x-auto flex-1">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="text-left font-medium py-2 pr-3">Categoría</th>
                      <th className="text-left font-medium py-2 px-3">Concepto</th>
                      <th className="text-left font-medium py-2 px-3">Método</th>
                      <th className="text-right font-medium py-2 pl-3">Monto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.expenses.slice(0, 6).map((e) => (
                      <tr key={e.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pr-3 font-semibold text-slate-900 whitespace-nowrap">
                          {EXPENSE_CATEGORY_LABELS[e.category] ?? e.category}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="text-slate-800 truncate max-w-[200px]">{e.description}</div>
                          <div className="text-[11px] text-slate-400">{formatDateShort(e.date || e.createdAt)}</div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 capitalize whitespace-nowrap">{e.method}</td>
                        <td className="py-2.5 pl-3 text-right font-mono font-bold text-[#B91C1C] tabular-nums whitespace-nowrap">
                          {money(e.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </div>

        {/* Right: Top Products (thumbnail style) / Team & Customers / Branches */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
              {([
                ['productos', 'Top productos'],
                ['equipo', 'Clientes y equipo'],
                ...(data.branches.length > 1 ? ([['sucursales', 'Sucursales']] as const) : []),
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setRightTab(key)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                    rightTab === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => onNavigate(rightTab === 'equipo' ? 'customers' : 'catalog')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0D6E62] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Ver detalle</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {rightTab === 'productos' && (
            metrics.topProducts.length === 0 ? (
              <div className="flex-1 flex items-center justify-center py-10 text-xs text-slate-400">
                Sin desplazamientos de producto en {bounds.label.toLowerCase()}.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 flex-1">
                {metrics.topProducts.map((tp) => (
                  <div key={tp.productId} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center font-display text-xs font-bold shrink-0 ${CATEGORY_TILE_STYLES[tp.category]}`}
                      >
                        {getInitials(tp.name)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 truncate">{tp.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono truncate">
                          {CATEGORY_LABELS[tp.category]}
                          {tp.sku ? ` · ${tp.sku}` : ''}
                          {` · Stock ${tp.stock}`}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                        {tp.qty} {tp.unit}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {money(tp.estRevenue)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )
          )}

          {rightTab === 'equipo' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-4 flex-1">
              <div>
                <h3 className="text-xs font-bold text-slate-700 mb-2">Mejores clientes · {bounds.label}</h3>
                {metrics.topCustomers.length === 0 ? (
                  <div className="text-xs text-slate-400 py-2">Sin ventas en este período.</div>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {metrics.topCustomers.slice(0, 4).map((c) => (
                      <div key={c.name} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">{c.name}</div>
                          <div className="text-[11px] font-mono text-slate-400">{c.ops} operaciones</div>
                        </div>
                        <span className="font-mono font-bold text-slate-900 tabular-nums shrink-0">
                          {money(c.total)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="pt-3 border-t border-slate-100">
                <h3 className="text-xs font-bold text-slate-700 mb-2">Equipo comercial · {bounds.label}</h3>
                {metrics.topSellers.length === 0 ? (
                  <div className="text-xs text-slate-400 py-2">Sin operaciones en este período.</div>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {metrics.topSellers.slice(0, 4).map((u) => (
                      <div key={u.name} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">{u.name}</div>
                          <div className="text-[11px] font-mono text-slate-400">{u.ops} ops</div>
                        </div>
                        <span className="font-mono font-bold text-slate-900 tabular-nums shrink-0">
                          {money(u.total)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {rightTab === 'sucursales' && (
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-500">
                    <th className="text-left font-medium py-2 pr-3">Sucursal</th>
                    <th className="text-right font-medium py-2 px-3">Ops.</th>
                    <th className="text-right font-medium py-2 px-3">Ingresos</th>
                    <th className="text-right font-medium py-2 pl-3">Gastos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {metrics.branchPerf.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3 font-semibold text-slate-900">
                        {b.name}{b.isDefault ? ' (Principal)' : ''}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">{b.ops}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-slate-900">
                        {money(b.revenue)}
                      </td>
                      <td className="py-2.5 pl-3 text-right font-mono tabular-nums text-slate-600">
                        {money(b.expenses)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Row 4: Financial Status 4-Tile Block + P&L (Left) & Inventory / Control Alerts (Right) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: 4 Pastel Status Tiles + Compact P&L */}
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between space-y-5">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <h2 className="font-display text-base font-bold text-slate-900">Salud financiera y cartera</h2>
              <button
                type="button"
                onClick={() => onNavigate('banking')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0D6E62] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Ver bancos</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <button
                type="button"
                onClick={() => onNavigate('banking')}
                className="rounded-xl bg-emerald-50/90 dark:bg-emerald-950/35 border border-emerald-200/60 dark:border-emerald-800/40 p-3 text-center hover:border-emerald-300 transition-colors cursor-pointer"
              >
                <Landmark className="w-4 h-4 mx-auto text-emerald-700 dark:text-emerald-400" />
                <div className="mt-1.5 font-mono text-sm font-bold text-slate-900 tabular-nums truncate">
                  {formatAxisCompact(metrics.totalBankBalance)}
                </div>
                <div className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300 mt-0.5 truncate">
                  Bancos ({metrics.activeBanks.length})
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('receivables')}
                className="rounded-xl bg-sky-50/90 dark:bg-sky-950/35 border border-sky-200/60 dark:border-sky-800/40 p-3 text-center hover:border-sky-300 transition-colors cursor-pointer"
              >
                <ArrowDownLeft className="w-4 h-4 mx-auto text-sky-700 dark:text-sky-400" />
                <div className="mt-1.5 font-mono text-sm font-bold text-slate-900 tabular-nums truncate">
                  {formatAxisCompact(metrics.totalCxC)}
                </div>
                <div className="text-[11px] font-medium text-sky-800 dark:text-sky-300 mt-0.5 truncate">
                  Por cobrar ({metrics.openCxCCount})
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('payables')}
                className="rounded-xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200/60 dark:border-amber-800/40 p-3 text-center hover:border-amber-300 transition-colors cursor-pointer"
              >
                <ArrowUpRight className="w-4 h-4 mx-auto text-amber-700 dark:text-amber-400" />
                <div className="mt-1.5 font-mono text-sm font-bold text-slate-900 tabular-nums truncate">
                  {formatAxisCompact(metrics.totalCxP)}
                </div>
                <div className="text-[11px] font-medium text-amber-800 dark:text-amber-300 mt-0.5 truncate">
                  Por pagar ({metrics.openCxPCount})
                </div>
              </button>

              {canViewCosts && (
              <button
                type="button"
                onClick={() => onNavigate('catalog')}
                className="rounded-xl bg-rose-50/90 dark:bg-rose-950/35 border border-rose-200/60 dark:border-rose-800/40 p-3 text-center hover:border-rose-300 transition-colors cursor-pointer"
              >
                <Package className="w-4 h-4 mx-auto text-rose-700 dark:text-rose-400" />
                <div className="mt-1.5 font-mono text-sm font-bold text-slate-900 tabular-nums truncate">
                  {formatAxisCompact(metrics.inventoryCostValue)}
                </div>
                <div className="text-[11px] font-medium text-rose-800 dark:text-rose-300 mt-0.5 truncate">
                  Inventario costo
                </div>
              </button>
              )}
            </div>
          </div>

          {/* Executive P&L Breakdown */}
          <div className="pt-4 border-t border-slate-100">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-700">
                {canViewCosts ? `Estado de resultados · ${bounds.label}` : `Resumen operativo · ${bounds.label}`}
              </span>
              {canViewCosts && (
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {metrics.salesWithCost}/{metrics.salesCount} ops costeadas
                </span>
              )}
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              <div className="py-1.5 flex items-center justify-between gap-2">
                <span className="text-slate-600">Contado / Crédito y apartados</span>
                <span className="font-mono text-slate-900 tabular-nums">
                  {money(metrics.contadoRevenue)} / {money(roundMoney(metrics.creditoRevenue + metrics.apartadoRevenue))}
                </span>
              </div>
              {canViewCosts && (
                <div className="py-1.5 flex items-center justify-between gap-2">
                  <span className="text-slate-600">Costo de ventas ({metrics.grossMarginPct.toFixed(1)}% margen bruto)</span>
                  <span className="font-mono text-slate-700 tabular-nums">-{money(metrics.totalCogs)}</span>
                </div>
              )}
              <div className="py-1.5 flex items-center justify-between gap-2">
                <span className="text-slate-600">
                  Gastos operativos ({metrics.expensesCount})
                  {metrics.topExpenseCategories[0] ? ` · ${metrics.topExpenseCategories[0].label}` : ''}
                </span>
                <span className="font-mono text-[#B91C1C] tabular-nums">-{money(metrics.totalExpenses)}</span>
              </div>
              {(metrics.directRefunds > 0 || metrics.shrinkageLoss > 0) && (
                <div className="py-1.5 flex items-center justify-between gap-2">
                  <span className="text-slate-600">Devoluciones y mermas</span>
                  <span className="font-mono text-[#B91C1C] tabular-nums">
                    -{money(roundMoney(metrics.directRefunds + metrics.shrinkageLoss))}
                  </span>
                </div>
              )}
              {canViewCosts && (
                <div className="pt-2 flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900">Utilidad operativa neta</span>
                  <span className={`font-mono font-bold tabular-nums ${metrics.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-[#B91C1C]'}`}>
                    {money(metrics.netProfit)}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right: Inventory & Control Alerts (matching Inventory Alerts style) */}
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-2xl p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-3.5">
            <h2 className="font-display text-base font-bold text-slate-900">Alertas de inventario y control</h2>
            <button
              type="button"
              onClick={() => onNavigate('catalog')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0D6E62] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Ver inventario</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-100 flex-1">
            {/* Critical Stock Rows */}
            {metrics.criticalStockList.slice(0, 3).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onNavigate('purchases')}
                className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 rounded-lg px-1 -mx-1 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200/70 dark:border-amber-800/40 flex items-center justify-center text-amber-700 dark:text-amber-400 shrink-0">
                    <Package className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">{p.name}</div>
                    <div className="text-[11px] font-mono text-slate-400 truncate">
                      Mínimo {p.minStock} {UNIT_LABELS[p.unit]} · {CATEGORY_LABELS[p.category]}
                    </div>
                  </div>
                </div>
                <span
                  className={`font-mono text-xs font-bold tabular-nums shrink-0 ${
                    p.stock <= 0 ? 'text-[#B91C1C]' : 'text-[#B45309]'
                  }`}
                >
                  {p.stock <= 0 ? 'Agotado' : `${p.stock} ${UNIT_LABELS[p.unit]} rest.`}
                </span>
              </button>
            ))}

            {metrics.criticalStockList.length === 0 && (
              <div className="py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 flex items-center justify-center text-emerald-700 dark:text-emerald-400 shrink-0">
                    <Package className="w-4 h-4" />
                  </div>
                  <span className="text-sm font-medium text-slate-800">Existencias en niveles óptimos</span>
                </div>
                <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">Sin faltantes</span>
              </div>
            )}

            {/* Overdue CxC */}
            <button
              type="button"
              onClick={() => onNavigate('receivables')}
              className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 rounded-lg px-1 -mx-1 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200/70 dark:border-red-800/40 flex items-center justify-center text-[#B91C1C] shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900">Cartera vencida (CxC)</div>
                  <div className="text-[11px] font-mono text-slate-400">
                    {metrics.overdueCxCCount > 0 ? `${metrics.overdueCxCCount} cuentas vencidas` : 'Sin atrasos vencidos'}
                  </div>
                </div>
              </div>
              <span className={`font-mono text-xs font-bold tabular-nums shrink-0 ${metrics.overdueCxCCount > 0 ? 'text-[#B91C1C]' : 'text-slate-500'}`}>
                {metrics.overdueCxCCount > 0 ? money(metrics.overdueCxCAmount) : 'Al corriente'}
              </span>
            </button>

            {/* Overdue CxP */}
            <button
              type="button"
              onClick={() => onNavigate('payables')}
              className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 rounded-lg px-1 -mx-1 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200/70 dark:border-amber-800/40 flex items-center justify-center text-[#B45309] shrink-0">
                  <Receipt className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900">Facturas de proveedor (CxP)</div>
                  <div className="text-[11px] font-mono text-slate-400">
                    {metrics.pendingPOsCount} órdenes de compra pendientes
                  </div>
                </div>
              </div>
              <span className={`font-mono text-xs font-bold tabular-nums shrink-0 ${metrics.overdueCxPCount > 0 ? 'text-[#B91C1C]' : 'text-slate-700'}`}>
                {metrics.overdueCxPCount > 0 ? `${metrics.overdueCxPCount} venc. · ${money(metrics.overdueCxPAmount)}` : money(metrics.totalCxP)}
              </span>
            </button>

            {/* In-Transit Transfers */}
            <button
              type="button"
              onClick={() => onNavigate('transfers')}
              className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 rounded-lg px-1 -mx-1 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200/70 dark:border-sky-800/40 flex items-center justify-center text-sky-700 dark:text-sky-400 shrink-0">
                  <Truck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900">Mercancía en tránsito y entregas</div>
                  <div className="text-[11px] font-mono text-slate-400">
                    {metrics.pendingDeliveries} entregas a domicilio · {metrics.openDiscrepancies} discrepancias
                  </div>
                </div>
              </div>
              <span className={`font-mono text-xs font-bold tabular-nums shrink-0 ${metrics.overdueTransfers > 0 ? 'text-[#B45309]' : 'text-slate-700'}`}>
                {metrics.inTransitUnits > 0 ? `${metrics.inTransitUnits} pzs · ${money(metrics.inTransitValue)}` : 'Sin envíos'}
              </span>
            </button>

            {/* Expiries & Warranties */}
            <button
              type="button"
              onClick={() => onNavigate(metrics.expiringSoon.length > 0 ? 'expiries' : 'warranties')}
              className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 rounded-lg px-1 -mx-1 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-violet-50 dark:bg-violet-950/50 border border-violet-200/70 dark:border-violet-800/40 flex items-center justify-center text-violet-700 dark:text-violet-400 shrink-0">
                  {metrics.expiringSoon.length > 0 ? <Clock className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900">Caducidades y garantías</div>
                  <div className="text-[11px] font-mono text-slate-400">
                    {metrics.openWarranties} garantías abiertas en taller
                  </div>
                </div>
              </div>
              <span className={`font-mono text-xs font-bold tabular-nums shrink-0 ${metrics.expiringSoon.length > 0 ? 'text-[#B45309]' : 'text-slate-600'}`}>
                {metrics.expiringSoon.length > 0 ? `${metrics.expiringSoon.length} por caducar` : `${metrics.openWarranties} abiertas`}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* Row 5: Actionable 7-Day Collections (CxC with WhatsApp) & Vendor Due Dates (CxP) */}
      {(metrics.upcomingCxC.length > 0 || metrics.upcomingCxP.length > 0) && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-bold text-slate-900">Cobranza próxima y vencida (CxC)</h2>
              <button
                type="button"
                onClick={() => onNavigate('receivables')}
                className="text-xs font-semibold text-[#0D6E62] hover:underline cursor-pointer"
              >
                Ver cartera
              </button>
            </div>
            {metrics.upcomingCxC.length === 0 ? (
              <div className="text-xs text-slate-400 py-3">Sin vencimientos de clientes en los próximos 7 días.</div>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {metrics.upcomingCxC.map((r) => {
                  const late = isOverdue(r.nextDueDate, r.balanceDue);
                  const msg = `Hola ${r.customerName}, te recordamos tu pago de ${money(Math.min(r.balanceDue, r.installmentAmount || r.balanceDue))} en ${data.store?.name ?? 'nuestra tienda'} (Folio ${r.folio}), vencimiento ${formatDateShort(r.nextDueDate)}. Saldo total: ${money(r.balanceDue)}.`;
                  return (
                    <div key={r.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{r.customerName}</div>
                        <div className={`text-[11px] font-mono ${late ? 'text-[#B91C1C] font-semibold' : 'text-slate-500'}`}>
                          {r.folio} · {formatDateShort(r.nextDueDate)}{late ? ' · Vencida' : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono font-bold text-slate-900 tabular-nums">{money(r.balanceDue)}</span>
                        <a
                          href={whatsappUrl(r.customerPhone, msg)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-lg text-[#0D6E62] hover:bg-[#E6F4F2]"
                          title="Enviar recordatorio por WhatsApp"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-bold text-slate-900">Pagos próximos a proveedores (CxP)</h2>
              <button
                type="button"
                onClick={() => onNavigate('payables')}
                className="text-xs font-semibold text-[#0D6E62] hover:underline cursor-pointer"
              >
                Ver facturas
              </button>
            </div>
            {metrics.upcomingCxP.length === 0 ? (
              <div className="text-xs text-slate-400 py-3">Sin facturas por vencer en los próximos 7 días.</div>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {metrics.upcomingCxP.map((p) => {
                  const late = isOverdue(p.dueDate, p.balanceDue);
                  return (
                    <div key={p.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{p.supplierName}</div>
                        <div className={`text-[11px] font-mono ${late ? 'text-[#B91C1C] font-semibold' : 'text-slate-500'}`}>
                          {p.invoiceNumber} · {formatDateShort(p.dueDate)}{late ? ' · Vencida' : ''}
                        </div>
                      </div>
                      <span className="font-mono font-bold text-slate-900 tabular-nums shrink-0">
                        {money(p.balanceDue)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
