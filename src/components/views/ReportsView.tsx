import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Download,
  Lock,
  PackageX,
  Printer,
  Search,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  EXPENSE_CATEGORY_LABELS,
  ExpenseCategory,
  Product,
  ProductCategory,
  Sale,
  SaleItem,
  StoreSnapshot,
} from '../../types';
import { DEFAULT_BRANCH_ID, getSaleItems } from '../../services/posStore';
import {
  addDaysISO,
  exportExcel,
  formatDateShort,
  formatMoney,
  roundMoney,
  todayISO,
  toTimestampMs,
} from '../../utils/format';

interface ReportsViewProps {
  storeId: string;
  data: StoreSnapshot;
  allData?: StoreSnapshot;
  canViewCosts?: boolean;
}

type PeriodPreset = 'hoy' | '7d' | '30d' | 'mes' | 'todo' | 'custom';
type ReportTab = 'pnl' | 'products' | 'rotation' | 'abc' | 'operations';
type AbcMetric = 'ventas' | 'inventario';
type ProductSort = 'profit_desc' | 'margin_desc' | 'margin_asc' | 'qty_desc' | 'revenue_desc';
type StagnantThreshold = 15 | 30 | 60 | 90 | 'never';

function msToLocalISO(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getRecordISO(val: unknown): string {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  }
  const ms = toTimestampMs(val);
  return ms > 0 ? msToLocalISO(ms) : '';
}

function inDateRange(isoDate: string, from: string, to: string): boolean {
  if (!from && !to) return true;
  if (!isoDate) return false;
  if (from && isoDate < from) return false;
  if (to && isoDate > to) return false;
  return true;
}

export function ReportsView({ storeId, data, allData, canViewCosts = true }: ReportsViewProps) {
  const [activeTab, setActiveTab] = useState<ReportTab>(canViewCosts ? 'pnl' : 'operations');
  const [period, setPeriod] = useState<PeriodPreset>('30d');
  const [customFrom, setCustomFrom] = useState(() => addDaysISO(todayISO(), -29));
  const [customTo, setCustomTo] = useState(() => todayISO());
  const configuredCommissionPct = Math.max(
    0,
    Math.min(100, Number(data.store?.defaultSellerCommissionPct ?? 5)),
  );

  const [productSearch, setProductSearch] = useState('');
  const [productCat, setProductCat] = useState<'todas' | ProductCategory>('todas');
  const [productSort, setProductSort] = useState<ProductSort>('profit_desc');
  const [stagnantDays, setStagnantDays] = useState<StagnantThreshold>(30);
  const [abcMetric, setAbcMetric] = useState<AbcMetric>('ventas');
  const [abcClassFilter, setAbcClassFilter] = useState<'todas' | 'A' | 'B' | 'C'>('todas');
  const [abcSearch, setAbcSearch] = useState('');

  const [saleItemsMap, setSaleItemsMap] = useState<Record<string, SaleItem[]>>({});
  const loadedSaleIdsRef = useRef<Set<string>>(new Set());
  const [loadingCosts, setLoadingCosts] = useState(false);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);
  const branchSource = allData ?? data;

  const dateBounds = useMemo(() => {
    const today = todayISO();
    switch (period) {
      case 'hoy':
        return { from: today, to: today, label: `Hoy (${formatDateShort(today)})` };
      case '7d': {
        const from = addDaysISO(today, -6);
        return { from, to: today, label: 'Últimos 7 días' };
      }
      case '30d': {
        const from = addDaysISO(today, -29);
        return { from, to: today, label: 'Últimos 30 días' };
      }
      case 'mes': {
        const from = `${today.slice(0, 7)}-01`;
        return { from, to: today, label: 'Este mes' };
      }
      case 'custom':
        return {
          from: customFrom,
          to: customTo,
          label: `${customFrom ? formatDateShort(customFrom) : 'Inicio'} — ${customTo ? formatDateShort(customTo) : 'Hoy'}`,
        };
      case 'todo':
      default:
        return { from: '', to: '', label: 'Todo el historial cargado' };
    }
  }, [period, customFrom, customTo]);

  useEffect(() => {
    loadedSaleIdsRef.current = new Set();
    setSaleItemsMap({});
  }, [storeId]);

  const productMap = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of data.products) {
      m.set(p.id, p);
    }
    return m;
  }, [data.products]);

  const validPeriodSales = useMemo(() => {
    return data.sales.filter((s) => {
      if (s.status === 'cancelada' || s.saleType === 'cotizacion') return false;
      const iso = getRecordISO(s.createdAt);
      return inDateRange(iso, dateBounds.from, dateBounds.to);
    });
  }, [data.sales, dateBounds]);

  // Fetch exact sale items (including historical costPrice) for valid sales in period
  useEffect(() => {
    const missing = validPeriodSales
      .filter((s) => !loadedSaleIdsRef.current.has(s.id))
      .map((s) => s.id);
    if (missing.length === 0) return;

    let cancelled = false;
    setLoadingCosts(true);

    (async () => {
      const additions: Record<string, SaleItem[]> = {};
      const chunkSize = 10;
      for (let i = 0; i < missing.length; i += chunkSize) {
        if (cancelled) return;
        const slice = missing.slice(i, i + chunkSize);
        const results = await Promise.all(
          slice.map(async (saleId) => {
            try {
              const items = await getSaleItems(storeId, saleId);
              return { saleId, items };
            } catch {
              return { saleId, items: [] as SaleItem[] };
            }
          }),
        );
        for (const r of results) {
          loadedSaleIdsRef.current.add(r.saleId);
          additions[r.saleId] = r.items;
        }
      }
      if (!cancelled) {
        setSaleItemsMap((prev) => ({ ...prev, ...additions }));
        setLoadingCosts(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [storeId, validPeriodSales]);

  // Build synthetic fallback lines from inventoryMoves for sales with no subcollection items
  const movesBySaleId = useMemo(() => {
    const m = new Map<string, typeof data.inventoryMoves>();
    for (const mv of data.inventoryMoves) {
      if (mv.type !== 'venta' || !mv.referenceId) continue;
      const arr = m.get(mv.referenceId) ?? [];
      arr.push(mv);
      m.set(mv.referenceId, arr);
    }
    return m;
  }, [data.inventoryMoves]);

  const getEffectiveSaleItems = (sale: Sale): SaleItem[] => {
    const loaded = saleItemsMap[sale.id];
    if (loaded && loaded.length > 0) return loaded;
    const moves = movesBySaleId.get(sale.id);
    if (moves && moves.length > 0) {
      return moves.map((mv) => {
        const prod = productMap.get(mv.productId);
        const qty = Math.abs(mv.qty);
        const unitPrice = prod?.salePrice ?? 0;
        const costPrice = prod?.costPrice ?? 0;
        return {
          productId: mv.productId,
          productName: mv.productName,
          sku: prod?.sku ?? '',
          category: prod?.category ?? 'otros',
          unit: prod?.unit ?? 'pieza',
          qty,
          unitPrice,
          costPrice,
          discount: 0,
          total: roundMoney(qty * unitPrice),
        };
      });
    }
    return [];
  };

  // Core Profit & Loss + Operational Summary for selected period
  const summary = useMemo(() => {
    const byType = { contado: 0, credito: 0, apartado: 0 };
    let totalSales = 0;
    let grossSalesSubtotal = 0;
    let totalDiscounts = 0;
    let totalTaxCollected = 0;
    let shippingIncome = 0;
    let totalCollectedCash = 0;
    let totalCollectedCard = 0;
    let totalCollectedTransfer = 0;
    let totalCollectedVoucher = 0;

    for (const s of validPeriodSales) {
      totalSales += s.total;
      grossSalesSubtotal += s.subtotal;
      totalDiscounts += s.discount;
      totalTaxCollected += s.tax;
      const merchNet = Math.max(0, s.subtotal - s.discount);
      const exTaxTotal = Math.max(0, s.total - s.tax);
      if (exTaxTotal > merchNet + 0.01) {
        shippingIncome += exTaxTotal - merchNet;
      }
      if (s.saleType === 'contado') byType.contado += s.total;
      else if (s.saleType === 'credito') byType.credito += s.total;
      else if (s.saleType === 'apartado') byType.apartado += s.total;

      totalCollectedCash += s.paymentBreakdownCash ?? 0;
      totalCollectedCard += s.paymentBreakdownCard ?? 0;
      totalCollectedTransfer += s.paymentBreakdownTransfer ?? 0;
      totalCollectedVoucher += s.paymentBreakdownVoucher ?? 0;
    }

    const netMerchandiseSales = roundMoney(Math.max(0, grossSalesSubtotal - totalDiscounts));
    shippingIncome = roundMoney(shippingIncome);
    const totalOperatingRevenue = roundMoney(netMerchandiseSales + shippingIncome);

    // Aggregate COGS and Product Margins
    let totalCogs = 0;
    let salesWithCostData = 0;

    interface ProductAcc {
      key: string;
      productId: string;
      name: string;
      sku: string;
      category: ProductCategory;
      qtySold: number;
      grossRevenue: number;
      discount: number;
      netRevenue: number;
      totalCost: number;
    }
    const prodAgg = new Map<string, ProductAcc>();
    const catAgg: Record<
      ProductCategory,
      { revenue: number; cost: number; qty: number; profit: number; marginPct: number }
    > = {
      abarrotes: { revenue: 0, cost: 0, qty: 0, profit: 0, marginPct: 0 },
      ropa: { revenue: 0, cost: 0, qty: 0, profit: 0, marginPct: 0 },
      muebles: { revenue: 0, cost: 0, qty: 0, profit: 0, marginPct: 0 },
      linea_blanca: { revenue: 0, cost: 0, qty: 0, profit: 0, marginPct: 0 },
      electrodomesticos: { revenue: 0, cost: 0, qty: 0, profit: 0, marginPct: 0 },
      otros: { revenue: 0, cost: 0, qty: 0, profit: 0, marginPct: 0 },
    };

    for (const s of validPeriodSales) {
      const items = getEffectiveSaleItems(s);
      if (items.length === 0) continue;
      salesWithCostData += 1;

      const itemsNetSum = items.reduce(
        (acc, it) => acc + Math.max(0, it.qty * it.unitPrice - (it.discount ?? 0)),
        0,
      );
      const itemDiscSum = items.reduce((acc, it) => acc + (it.discount ?? 0), 0);
      const ticketExtraDiscount = Math.max(0, s.discount - itemDiscSum);

      for (const it of items) {
        const prod = productMap.get(it.productId);
        const unitCost = it.costPrice > 0 ? it.costPrice : prod?.costPrice ?? 0;
        const lineCost = roundMoney(it.qty * unitCost);
        totalCogs += lineCost;

        const lineGross = roundMoney(it.qty * it.unitPrice);
        const lineAfterItemDisc = Math.max(0, lineGross - (it.discount ?? 0));
        const extraShare =
          itemsNetSum > 0 && ticketExtraDiscount > 0
            ? (lineAfterItemDisc / itemsNetSum) * ticketExtraDiscount
            : 0;
        const lineDisc = roundMoney((it.discount ?? 0) + extraShare);
        const lineNet = roundMoney(Math.max(0, lineGross - lineDisc));

        const cat = ((prod?.category ?? it.category ?? 'otros') as ProductCategory) in catAgg
          ? ((prod?.category ?? it.category ?? 'otros') as ProductCategory)
          : 'otros';

        const key = it.productId || it.productName;
        const cur = prodAgg.get(key) ?? {
          key,
          productId: it.productId,
          name: it.productName,
          sku: it.sku || prod?.sku || '',
          category: cat,
          qtySold: 0,
          grossRevenue: 0,
          discount: 0,
          netRevenue: 0,
          totalCost: 0,
        };
        cur.qtySold = roundMoney(cur.qtySold + it.qty);
        cur.grossRevenue = roundMoney(cur.grossRevenue + lineGross);
        cur.discount = roundMoney(cur.discount + lineDisc);
        cur.netRevenue = roundMoney(cur.netRevenue + lineNet);
        cur.totalCost = roundMoney(cur.totalCost + lineCost);
        prodAgg.set(key, cur);

        catAgg[cat].revenue = roundMoney(catAgg[cat].revenue + lineNet);
        catAgg[cat].cost = roundMoney(catAgg[cat].cost + lineCost);
        catAgg[cat].qty = roundMoney(catAgg[cat].qty + it.qty);
      }
    }

    totalCogs = roundMoney(totalCogs);
    for (const cat of Object.keys(catAgg) as ProductCategory[]) {
      catAgg[cat].profit = roundMoney(catAgg[cat].revenue - catAgg[cat].cost);
      catAgg[cat].marginPct =
        catAgg[cat].revenue > 0
          ? roundMoney((catAgg[cat].profit / catAgg[cat].revenue) * 100)
          : 0;
    }

    const productMargins = Array.from(prodAgg.values()).map((p) => {
      const profit = roundMoney(p.netRevenue - p.totalCost);
      const marginPct = p.netRevenue > 0 ? roundMoney((profit / p.netRevenue) * 100) : 0;
      return { ...p, profit, marginPct };
    });

    // Operating expenses in period
    const periodExpenses = data.expenses.filter((e) =>
      inDateRange(getRecordISO(e.date || e.createdAt), dateBounds.from, dateBounds.to),
    );
    const expensesByCategory: Record<ExpenseCategory, number> = {
      renta: 0,
      luz: 0,
      agua: 0,
      internet: 0,
      sueldos: 0,
      transporte: 0,
      limpieza: 0,
      papeleria: 0,
      mantenimiento: 0,
      otro: 0,
    };
    let totalExpenses = 0;
    for (const e of periodExpenses) {
      expensesByCategory[e.category] = roundMoney(
        (expensesByCategory[e.category] ?? 0) + e.amount,
      );
      totalExpenses += e.amount;
    }
    totalExpenses = roundMoney(totalExpenses);

    // Cash/transfer returns refunded in period (credit notes applied later already discount new sales)
    const periodReturns = data.returns.filter((r) =>
      inDateRange(getRecordISO(r.createdAt), dateBounds.from, dateBounds.to),
    );
    const directRefunds = roundMoney(
      periodReturns
        .filter((r) => r.resolution === 'efectivo' || r.resolution === 'transferencia')
        .reduce((acc, r) => acc + r.amount, 0),
    );
    const totalReturnsAmount = roundMoney(periodReturns.reduce((acc, r) => acc + r.amount, 0));

    // Inventory shrinkage / damage / expiry write-offs in period
    const periodShrinkageMoves = data.inventoryMoves.filter((mv) => {
      if (mv.type !== 'merma' && !(mv.type === 'ajuste' && mv.qty < 0)) return false;
      return inDateRange(getRecordISO(mv.createdAt), dateBounds.from, dateBounds.to);
    });
    const shrinkageLoss = roundMoney(
      periodShrinkageMoves.reduce((acc, mv) => {
        const unitCost = productMap.get(mv.productId)?.costPrice ?? 0;
        return acc + Math.abs(mv.qty) * unitCost;
      }, 0),
    );

    const grossProfit = roundMoney(totalOperatingRevenue - totalCogs);
    const grossMarginPct =
      totalOperatingRevenue > 0 ? roundMoney((grossProfit / totalOperatingRevenue) * 100) : 0;
    const totalOperatingDeductions = roundMoney(totalExpenses + directRefunds + shrinkageLoss);
    const netProfit = roundMoney(grossProfit - totalOperatingDeductions);
    const netMarginPct =
      totalOperatingRevenue > 0 ? roundMoney((netProfit / totalOperatingRevenue) * 100) : 0;

    // Inventory valuation (current snapshot)
    const invCost = roundMoney(data.products.reduce((acc, p) => acc + Math.max(0, p.stock) * p.costPrice, 0));
    const invSale = roundMoney(data.products.reduce((acc, p) => acc + Math.max(0, p.stock) * p.salePrice, 0));
    const potentialProfit = roundMoney(invSale - invCost);

    const invByCat: Record<ProductCategory, { count: number; value: number }> = {
      abarrotes: { count: 0, value: 0 },
      ropa: { count: 0, value: 0 },
      muebles: { count: 0, value: 0 },
      linea_blanca: { count: 0, value: 0 },
      electrodomesticos: { count: 0, value: 0 },
      otros: { count: 0, value: 0 },
    };
    for (const p of data.products) {
      invByCat[p.category].count += 1;
      invByCat[p.category].value = roundMoney(
        invByCat[p.category].value + Math.max(0, p.stock) * p.costPrice,
      );
    }

    const transitList = data.stockTransfers.filter((t) => t.status === 'en_transito');
    const inTransitUnits = roundMoney(
      transitList.reduce((acc, t) => acc + Math.max(0, t.qty - (Number(t.receivedQty) || 0)), 0),
    );
    const inTransitValue = roundMoney(
      transitList.reduce(
        (acc, t) => acc + Math.max(0, t.qty - (Number(t.receivedQty) || 0)) * (Number(t.unitCost) || 0),
        0,
      ),
    );
    const transitByProductMap = new Map<string, { name: string; sku: string; qty: number; value: number }>();
    for (const t of transitList) {
      const pending = Math.max(0, t.qty - (Number(t.receivedQty) || 0));
      if (pending <= 0) continue;
      const cur = transitByProductMap.get(t.productId) ?? {
        name: t.productName,
        sku: t.sku ?? '',
        qty: 0,
        value: 0,
      };
      cur.qty = roundMoney(cur.qty + pending);
      cur.value = roundMoney(cur.value + pending * (Number(t.unitCost) || 0));
      transitByProductMap.set(t.productId, cur);
    }
    const inTransitRows = Array.from(transitByProductMap.values()).sort((a, b) => b.value - a.value);

    // Seller commissions for selected period
    const rate = configuredCommissionPct;
    const sellerMap = new Map<
      string,
      { name: string; count: number; total: number; commission: number }
    >();
    for (const s of validPeriodSales) {
      const name = s.userName?.trim() || 'Sin asignar';
      const current = sellerMap.get(name) ?? { name, count: 0, total: 0, commission: 0 };
      current.count += 1;
      current.total = roundMoney(current.total + s.total);
      current.commission = roundMoney(current.total * (rate / 100));
      sellerMap.set(name, current);
    }
    const bySeller = Array.from(sellerMap.values()).sort((a, b) => b.total - a.total);
    const totalCommissions = roundMoney(bySeller.reduce((acc, s) => acc + s.commission, 0));

    const avgTicket = validPeriodSales.length > 0 ? totalSales / validPeriodSales.length : 0;

    // Top products in period
    const topProducts = [...productMargins]
      .sort((a, b) => b.qtySold - a.qtySold)
      .slice(0, 8)
      .map((p) => ({ name: p.name, qty: p.qtySold, profit: p.profit }));

    return {
      salesCount: validPeriodSales.length,
      salesWithCostData,
      totalSales: roundMoney(totalSales),
      grossSalesSubtotal: roundMoney(grossSalesSubtotal),
      totalDiscounts: roundMoney(totalDiscounts),
      netMerchandiseSales,
      shippingIncome,
      totalOperatingRevenue,
      totalTaxCollected: roundMoney(totalTaxCollected),
      totalCogs,
      grossProfit,
      grossMarginPct,
      expensesByCategory,
      totalExpenses,
      directRefunds,
      totalReturnsAmount,
      returnsCount: periodReturns.length,
      shrinkageLoss,
      shrinkageCount: periodShrinkageMoves.length,
      totalOperatingDeductions,
      netProfit,
      netMarginPct,
      avgTicket,
      byType,
      totalCollectedCash: roundMoney(totalCollectedCash),
      totalCollectedCard: roundMoney(totalCollectedCard),
      totalCollectedTransfer: roundMoney(totalCollectedTransfer),
      totalCollectedVoucher: roundMoney(totalCollectedVoucher),
      invCost,
      invSale,
      potentialProfit,
      invByCat,
      inTransitUnits,
      inTransitValue,
      inTransitRows,
      catAgg,
      productMargins,
      bySeller,
      totalCommissions,
      topProducts,
      rate,
    };
  }, [validPeriodSales, saleItemsMap, movesBySaleId, productMap, data.expenses, data.returns, data.inventoryMoves, data.products, data.stockTransfers, dateBounds, configuredCommissionPct]);

  // Filtered & sorted product profitability table
  const filteredProductMargins = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    const list = summary.productMargins.filter((p) => {
      if (productCat !== 'todas' && p.category !== productCat) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.sku.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      switch (productSort) {
        case 'margin_desc':
          return b.marginPct - a.marginPct;
        case 'margin_asc':
          return a.marginPct - b.marginPct;
        case 'qty_desc':
          return b.qtySold - a.qtySold;
        case 'revenue_desc':
          return b.netRevenue - a.netRevenue;
        case 'profit_desc':
        default:
          return b.profit - a.profit;
      }
    });
  }, [summary.productMargins, productSearch, productCat, productSort]);

  // Dead stock / Slow-moving products analysis
  const deadStockAnalysis = useMemo(() => {
    const lastSaleByProductId = new Map<string, number>();

    for (const mv of data.inventoryMoves) {
      if (mv.type !== 'venta') continue;
      const ms = toTimestampMs(mv.createdAt);
      if (ms > 0) {
        const prev = lastSaleByProductId.get(mv.productId) ?? 0;
        if (ms > prev) lastSaleByProductId.set(mv.productId, ms);
      }
    }

    for (const s of data.sales) {
      if (s.status === 'cancelada' || s.saleType === 'cotizacion') continue;
      const ms = toTimestampMs(s.createdAt);
      if (ms <= 0) continue;
      const items = saleItemsMap[s.id];
      if (!items) continue;
      for (const it of items) {
        const prev = lastSaleByProductId.get(it.productId) ?? 0;
        if (ms > prev) lastSaleByProductId.set(it.productId, ms);
      }
    }

    const now = Date.now();
    const rows = data.products
      .filter((p) => p.active && p.stock > 0)
      .map((p) => {
        const lastMs = lastSaleByProductId.get(p.id) ?? 0;
        const daysWithoutSale =
          lastMs > 0 ? Math.max(0, Math.floor((now - lastMs) / (1000 * 60 * 60 * 24))) : null;
        const tiedCapital = roundMoney(p.stock * p.costPrice);
        const potentialSaleValue = roundMoney(p.stock * p.salePrice);
        return {
          product: p,
          lastMs,
          daysWithoutSale,
          tiedCapital,
          potentialSaleValue,
        };
      })
      .filter((row) => {
        if (stagnantDays === 'never') return row.daysWithoutSale === null;
        return row.daysWithoutSale === null || row.daysWithoutSale >= stagnantDays;
      })
      .sort((a, b) => b.tiedCapital - a.tiedCapital);

    const totalTiedCapital = roundMoney(rows.reduce((acc, r) => acc + r.tiedCapital, 0));
    const totalUnits = roundMoney(rows.reduce((acc, r) => acc + r.product.stock, 0));
    const totalPotentialValue = roundMoney(rows.reduce((acc, r) => acc + r.potentialSaleValue, 0));

    return { rows, totalTiedCapital, totalUnits, totalPotentialValue };
  }, [data.products, data.inventoryMoves, data.sales, saleItemsMap, stagnantDays]);

  const branchComparison = useMemo(() => {
    if (branchSource.branches.length <= 1) return [];
    const defaultBranchId =
      branchSource.branches.find((b) => b.isDefault)?.id ?? DEFAULT_BRANCH_ID;
    const validSales = branchSource.sales.filter(
      (s) => s.status !== 'cancelada' && s.saleType !== 'cotizacion',
    );
    return branchSource.branches.map((b) => {
      const bSales = validSales.filter((s) => (s.branchId || defaultBranchId) === b.id);
      const bExpenses = branchSource.expenses.filter(
        (e) => (e.branchId || defaultBranchId) === b.id,
      );
      const openSession =
        branchSource.cashSessions.find(
          (c) => c.status === 'abierta' && (c.branchId || defaultBranchId) === b.id,
        ) ?? null;
      const salesTotal = roundMoney(bSales.reduce((acc, s) => acc + s.total, 0));
      const expensesTotal = roundMoney(bExpenses.reduce((acc, e) => acc + e.amount, 0));
      return {
        id: b.id,
        name: b.name,
        active: b.active,
        isDefault: b.isDefault,
        salesCount: bSales.length,
        salesTotal,
        expensesTotal,
        netFlow: roundMoney(salesTotal - expensesTotal),
        hasOpenCash: Boolean(openSession),
        openCashExpected: openSession ? roundMoney(openSession.expectedCash ?? 0) : 0,
      };
    });
  }, [branchSource]);

  const downloadPnLExcel = () => {
    const expenseRows = (Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[])
      .filter((cat) => summary.expensesByCategory[cat] > 0)
      .map((cat) => [`(-) Gasto: ${EXPENSE_CATEGORY_LABELS[cat]}`, -summary.expensesByCategory[cat], '']);

    exportExcel(
      `nexo_pos_estado_resultados_${todayISO()}.xlsx`,
      ['Concepto', 'Monto', 'Porcentaje'],
      [
        ['Periodo', dateBounds.label, ''],
        ['(+) Ventas brutas (sin impuestos)', summary.grossSalesSubtotal, ''],
        ['(-) Descuentos y promociones', -summary.totalDiscounts, ''],
        ['(+) Ingresos por envíos / fletes', summary.shippingIncome, ''],
        ['(=) Ingresos netos operativos', summary.totalOperatingRevenue, '100.0%'],
        ['(-) Costo de ventas (mercancía vendida)', -summary.totalCogs, ''],
        ['(=) Utilidad Bruta', summary.grossProfit, `${summary.grossMarginPct.toFixed(1)}%`],
        ...expenseRows,
        ['(-) Reembolsos por devoluciones (efectivo/transf.)', -summary.directRefunds, ''],
        ['(-) Mermas y bajas de inventario', -summary.shrinkageLoss, ''],
        ['(=) Utilidad Neta del Periodo', summary.netProfit, `${summary.netMarginPct.toFixed(1)}%`],
        ['Nota: IVA cobrado en tickets (informativo)', summary.totalTaxCollected, ''],
      ],
      'Estado de Resultados',
    );
  };

  const downloadProductMarginsExcel = () => {
    exportExcel(
      `nexo_pos_rentabilidad_productos_${todayISO()}.xlsx`,
      ['Producto', 'SKU', 'Categoria', 'UnidadesVendidas', 'IngresoBruto', 'Descuento', 'IngresoNeto', 'CostoReal', 'UtilidadBruta', 'MargenPct'],
      filteredProductMargins.map((p) => [
        p.name,
        p.sku,
        CATEGORY_LABELS[p.category],
        p.qtySold,
        p.grossRevenue,
        p.discount,
        p.netRevenue,
        p.totalCost,
        p.profit,
        p.marginPct,
      ]),
      'Rentabilidad',
    );
  };

  const downloadDeadStockExcel = () => {
    exportExcel(
      `nexo_pos_sin_rotacion_${todayISO()}.xlsx`,
      canViewCosts
        ? ['SKU', 'Producto', 'Categoria', 'StockActual', 'CostoUnitario', 'PrecioVenta', 'CapitalInmovilizado', 'ValorPotencialVenta', 'UltimaVenta', 'DiasSinVenta']
        : ['SKU', 'Producto', 'Categoria', 'StockActual', 'PrecioVenta', 'ValorPotencialVenta', 'UltimaVenta', 'DiasSinVenta'],
      deadStockAnalysis.rows.map((r) =>
        canViewCosts
          ? [
              r.product.sku,
              r.product.name,
              CATEGORY_LABELS[r.product.category],
              r.product.stock,
              r.product.costPrice,
              r.product.salePrice,
              r.tiedCapital,
              r.potentialSaleValue,
              r.lastMs > 0 ? formatDateShort(new Date(r.lastMs)) : 'Nunca vendido',
              r.daysWithoutSale ?? 'Sin ventas',
            ]
          : [
              r.product.sku,
              r.product.name,
              CATEGORY_LABELS[r.product.category],
              r.product.stock,
              r.product.salePrice,
              r.potentialSaleValue,
              r.lastMs > 0 ? formatDateShort(new Date(r.lastMs)) : 'Nunca vendido',
              r.daysWithoutSale ?? 'Sin ventas',
            ],
      ),
      'Sin Rotacion',
    );
  };

  const abcAnalysis = useMemo(() => {
    const revByProductId = new Map<string, number>();
    for (const pm of summary.productMargins) {
      revByProductId.set(pm.productId, roundMoney(pm.netRevenue));
    }
    const base = data.products
      .filter((p) => p.active)
      .map((p) => {
        const effectiveMetric = canViewCosts ? abcMetric : 'ventas';
        const value =
          effectiveMetric === 'ventas'
            ? (revByProductId.get(p.id) ?? 0)
            : roundMoney(Math.max(0, p.stock) * Math.max(0, p.costPrice));
        return { product: p, value };
      })
      .sort((a, b) => b.value - a.value);

    const totalValue = roundMoney(base.reduce((acc, item) => acc + item.value, 0));
    let running = 0;
    const rows = base.map((item, idx) => {
      running = roundMoney(running + item.value);
      const sharePct = totalValue > 0 ? roundMoney((item.value / totalValue) * 100) : 0;
      const cumPct = totalValue > 0 ? roundMoney((running / totalValue) * 100) : 0;
      const cls: 'A' | 'B' | 'C' =
        item.value <= 0
          ? 'C'
          : idx === 0 || cumPct <= 80
          ? 'A'
          : cumPct <= 95
          ? 'B'
          : 'C';
      const lowStock = item.product.stock <= item.product.minStock;
      return { ...item, sharePct, cumPct, cls, lowStock };
    });

    const stats = {
      A: { count: 0, value: 0, lowStockCount: 0 },
      B: { count: 0, value: 0, lowStockCount: 0 },
      C: { count: 0, value: 0, lowStockCount: 0 },
    };
    for (const r of rows) {
      stats[r.cls].count += 1;
      stats[r.cls].value = roundMoney(stats[r.cls].value + r.value);
      if (r.lowStock) stats[r.cls].lowStockCount += 1;
    }

    return { rows, totalValue, stats };
  }, [data.products, summary.productMargins, abcMetric, canViewCosts]);

  const filteredAbcRows = useMemo(() => {
    const q = abcSearch.trim().toLowerCase();
    return abcAnalysis.rows.filter((r) => {
      if (abcClassFilter !== 'todas' && r.cls !== abcClassFilter) return false;
      if (!q) return true;
      return (
        r.product.name.toLowerCase().includes(q) ||
        r.product.sku.toLowerCase().includes(q) ||
        (r.product.brand ?? '').toLowerCase().includes(q)
      );
    });
  }, [abcAnalysis.rows, abcClassFilter, abcSearch]);

  const downloadAbcExcel = () => {
    exportExcel(
      `nexo_pos_analisis_abc_${abcMetric}_${todayISO()}.xlsx`,
      ['Clase', 'SKU', 'Producto', 'Categoria', 'Stock', 'StockMinimo', 'Valor', 'ParticipacionPct', 'AcumuladoPct'],
      filteredAbcRows.map((r) => [
        r.cls,
        r.product.sku,
        r.product.name,
        CATEGORY_LABELS[r.product.category],
        r.product.stock,
        r.product.minStock,
        r.value,
        r.sharePct,
        r.cumPct,
      ]),
      'Analisis ABC',
    );
  };

  const downloadSalesExcel = () => {
    exportExcel(
      'nexo_pos_ventas.xlsx',
      ['Folio', 'Fecha', 'Tipo', 'Cliente', 'Metodo', 'Subtotal', 'Descuento', 'IVA', 'Total', 'Enganche', 'Pagado', 'Saldo', 'Estado'],
      data.sales.map((s) => [
        s.folio,
        formatDateShort(s.createdAt),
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
      ]),
      'Ventas',
    );
  };

  const downloadInventoryExcel = () => {
    exportExcel(
      'nexo_pos_inventario.xlsx',
      canViewCosts
        ? ['SKU', 'Barcode', 'Producto', 'Categoria', 'Unidad', 'Costo', 'PrecioContado', 'PrecioCredito', 'Stock', 'StockMin', 'ValorCosto', 'Caducidad']
        : ['SKU', 'Barcode', 'Producto', 'Categoria', 'Unidad', 'PrecioContado', 'PrecioCredito', 'Stock', 'StockMin', 'Caducidad'],
      data.products.map((p) =>
        canViewCosts
          ? [
              p.sku,
              p.barcode ?? '',
              p.name,
              p.category,
              p.unit,
              p.costPrice,
              p.salePrice,
              p.creditPrice ?? p.salePrice,
              p.stock,
              p.minStock,
              Math.round(p.stock * p.costPrice * 100) / 100,
              p.expiryDate ?? '',
            ]
          : [
              p.sku,
              p.barcode ?? '',
              p.name,
              p.category,
              p.unit,
              p.salePrice,
              p.creditPrice ?? p.salePrice,
              p.stock,
              p.minStock,
              p.expiryDate ?? '',
            ],
      ),
      'Inventario',
    );
  };

  const downloadCxCExcel = () => {
    exportExcel(
      'nexo_pos_cuentas_por_cobrar.xlsx',
      ['Folio', 'Cliente', 'Telefono', 'Tipo', 'Total', 'Enganche', 'FinanciadoConInteres', 'Abonado', 'Saldo', 'PagosHechos', 'TotalPagos', 'ProxVencimiento', 'Estado'],
      data.receivables.map((r) => [
        r.folio,
        r.customerName,
        r.customerPhone ?? '',
        r.kind,
        r.originalAmount,
        r.downPayment,
        r.totalWithInterest,
        r.paidAmount,
        r.balanceDue,
        r.paidInstallments,
        r.installmentCount,
        r.nextDueDate,
        r.status,
      ]),
      'Cuentas por cobrar',
    );
  };

  const downloadCxPExcel = () => {
    exportExcel(
      'nexo_pos_cuentas_por_pagar.xlsx',
      ['Factura', 'Proveedor', 'Concepto', 'Emision', 'Vencimiento', 'Original', 'Pagado', 'Saldo', 'Estado'],
      data.payables.map((p) => [
        p.invoiceNumber,
        p.supplierName,
        p.concept,
        p.issueDate,
        p.dueDate,
        p.originalAmount,
        p.paidAmount,
        p.balanceDue,
        p.status,
      ]),
      'Cuentas por pagar',
    );
  };

  const downloadExpensesExcel = () => {
    exportExcel(
      'nexo_pos_gastos.xlsx',
      ['Fecha', 'Categoria', 'Descripcion', 'Metodo', 'Monto', 'Recurrente'],
      data.expenses.map((e) => [e.date, e.category, e.description, e.method, e.amount, e.recurring ? 'Sí' : 'No']),
      'Gastos',
    );
  };

  const downloadCommissionsExcel = () => {
    exportExcel(
      'nexo_pos_comisiones.xlsx',
      ['Vendedor', 'Ventas', 'TotalVendido', 'PorcentajeComision', 'Comision'],
      summary.bySeller.map((s) => [s.name, s.count, Math.round(s.total * 100) / 100, summary.rate, s.commission]),
      'Comisiones',
    );
  };

  const downloadCashCutsExcel = () => {
    exportExcel(
      'nexo_pos_cortes_caja.xlsx',
      ['Apertura', 'Cierre', 'Estado', 'Responsable', 'FondoInicial', 'VentasEfectivo', 'Tarjeta', 'Transferencia', 'Esperado', 'Contado', 'Diferencia'],
      data.cashSessions.map((c) => [
        c.openedAt,
        c.closedAt ?? '',
        c.status,
        c.closedBy || c.openedBy,
        c.openingFund,
        c.cashSales,
        c.cardSales,
        c.transferSales,
        c.expectedCash,
        c.countedCash ?? '',
        c.difference ?? '',
      ]),
      'Cortes de caja',
    );
  };

  const downloadBranchesExcel = () => {
    exportExcel(
      'nexo_pos_comparativo_sucursales.xlsx',
      ['Sucursal', 'Estado', 'CajaAbierta', 'EfectivoEnCaja', 'Ventas', 'TotalVendido', 'Gastos', 'BalanceNeto'],
      branchComparison.map((b) => [
        b.name,
        b.active ? 'Activa' : 'Pausada',
        b.hasOpenCash ? 'Sí' : 'No',
        b.openCashExpected,
        b.salesCount,
        b.salesTotal,
        b.expensesTotal,
        b.netFlow,
      ]),
      'Sucursales',
    );
  };

  const lowMarginCount = useMemo(
    () => summary.productMargins.filter((p) => p.marginPct < 15).length,
    [summary.productMargins],
  );

  return (
    <div className="space-y-5">
      {/* Period filter + Navigation tabs */}
      <div className="no-print bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar className="w-4 h-4 text-[#0D6E62] mr-1" />
            {(
              [
                ['hoy', 'Hoy'],
                ['7d', '7 días'],
                ['30d', '30 días'],
                ['mes', 'Este mes'],
                ['todo', 'Todo'],
                ['custom', 'Rango'],
              ] as [PeriodPreset, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setPeriod(id)}
                className={`min-h-[32px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  period === id
                    ? 'bg-[#0D6E62] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="text-[11px] text-slate-500">
            Periodo activo: <span className="font-semibold text-slate-800">{dateBounds.label}</span>
            {loadingCosts && <span className="ml-2 text-[#0D6E62]">Calculando costos...</span>}
          </div>
        </div>

        {period === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-slate-100 text-xs">
            <label className="flex items-center gap-1.5 text-slate-600">
              <span>Desde</span>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="min-h-[34px] border border-slate-200 rounded-lg px-2.5 text-xs"
              />
            </label>
            <label className="flex items-center gap-1.5 text-slate-600">
              <span>Hasta</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="min-h-[34px] border border-slate-200 rounded-lg px-2.5 text-xs"
              />
            </label>
          </div>
        )}

        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
          {(
            (
              canViewCosts
                ? [
                    ['pnl', 'Rentabilidad y Estado de Resultados'],
                    ['products', `Margen por Producto (${summary.productMargins.length})`],
                    ['rotation', `Sin Rotación (${deadStockAnalysis.rows.length})`],
                    ['abc', `Análisis ABC (${abcAnalysis.stats.A.count}A)`],
                    ['operations', 'Ventas, Comisiones y Excel'],
                  ]
                : [
                    ['rotation', `Sin Rotación (${deadStockAnalysis.rows.length})`],
                    ['abc', `Análisis ABC (${abcAnalysis.stats.A.count}A)`],
                    ['operations', 'Ventas, Comisiones y Excel'],
                  ]
            ) as [ReportTab, string][]
          ).map(([tabId, label]) => (
            <button
              key={tabId}
              type="button"
              onClick={() => setActiveTab(tabId)}
              className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                activeTab === tabId
                  ? 'border-[#0D6E62] bg-[#E6F4F2] text-[#0D6E62]'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {validPeriodSales.length === 0 && data.sales.length > 0 && period !== 'todo' && (
        <div className="no-print bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-xs text-[#B45309] flex flex-wrap items-center justify-between gap-2">
          <span>No hay ventas en "{dateBounds.label}", pero tienes {data.sales.length} registro(s) en tu historial.</span>
          <button
            type="button"
            onClick={() => setPeriod('todo')}
            className="font-semibold underline cursor-pointer"
          >
            Ver todo el historial
          </button>
        </div>
      )}

      {!canViewCosts && (activeTab === 'pnl' || activeTab === 'products') && (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
          <div className="w-10 h-10 mx-auto rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
          <h3 className="font-display text-sm font-bold text-slate-900">Costos y utilidades restringidos</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Tu rol no tiene permiso para ver costos, márgenes ni utilidades. Consulta las pestañas de Sin Rotación, Análisis ABC o Ventas y Comisiones.
          </p>
        </div>
      )}

      {/* TAB 1: PROFITABILITY & P&L */}
      {canViewCosts && activeTab === 'pnl' && (
        <div className="space-y-6">
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Ingresos netos ({summary.salesCount} ventas)</div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {money(summary.totalOperatingRevenue)}
              </div>
              <div className="mt-1.5 text-[11px] text-slate-500 font-mono tabular-nums">
                Ticket prom: {money(summary.avgTicket)}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Costo de ventas (COGS)</div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {money(summary.totalCogs)}
              </div>
              <div className="mt-1.5 text-[11px] text-slate-500">
                Mercancía vendida a costo real
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Utilidad bruta</span>
                <TrendingUp className="w-4 h-4 text-[#0D6E62]" />
              </div>
              <div className={`mt-1 font-mono text-2xl font-bold tabular-nums ${summary.grossProfit >= 0 ? 'text-[#0D6E62]' : 'text-[#B91C1C]'}`}>
                {money(summary.grossProfit)}
              </div>
              <div className="mt-1.5 text-[11px] font-mono font-semibold text-slate-600 tabular-nums">
                Margen bruto: {summary.grossMarginPct.toFixed(1)}%
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Utilidad neta operativa</span>
                {summary.netProfit >= 0 ? (
                  <TrendingUp className="w-4 h-4 text-[#0D6E62]" />
                ) : (
                  <TrendingDown className="w-4 h-4 text-[#B91C1C]" />
                )}
              </div>
              <div className={`mt-1 font-mono text-2xl font-bold tabular-nums ${summary.netProfit >= 0 ? 'text-[#0D6E62]' : 'text-[#B91C1C]'}`}>
                {money(summary.netProfit)}
              </div>
              <div className="mt-1.5 text-[11px] font-mono font-semibold text-slate-600 tabular-nums">
                Margen neto: {summary.netMarginPct.toFixed(1)}% · Gastos: {money(summary.totalOperatingDeductions)}
              </div>
            </div>
          </section>

          {/* P&L Statement */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Estado de Resultados (P&L)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {dateBounds.label} · Calculado con costo capturado en cada ticket y gastos del periodo.
                </p>
              </div>
              <div className="no-print flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[36px] flex items-center gap-1.5 border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-slate-600" />
                  <span>Imprimir</span>
                </button>
                <button
                  type="button"
                  onClick={downloadPnLExcel}
                  className="min-h-[36px] flex items-center gap-1.5 border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                  <span>Exportar Excel</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="text-left font-medium px-5 py-2.5">Concepto contable</th>
                    <th className="text-right font-medium px-4 py-2.5">Monto</th>
                    <th className="text-right font-medium px-5 py-2.5">% s/ Ingresos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  <tr>
                    <td className="font-sans px-5 py-2.5 text-slate-800">(+) Ventas brutas (antes de descuentos)</td>
                    <td className="px-4 py-2.5 text-right text-slate-900">{money(summary.grossSalesSubtotal)}</td>
                    <td className="px-5 py-2.5 text-right text-slate-400">
                      {summary.totalOperatingRevenue > 0
                        ? `${((summary.grossSalesSubtotal / summary.totalOperatingRevenue) * 100).toFixed(1)}%`
                        : '—'}
                    </td>
                  </tr>
                  <tr>
                    <td className="font-sans px-5 py-2.5 text-slate-600">(-) Descuentos, promociones y notas aplicadas</td>
                    <td className="px-4 py-2.5 text-right text-[#B45309]">-{money(summary.totalDiscounts)}</td>
                    <td className="px-5 py-2.5 text-right text-slate-400">
                      {summary.totalOperatingRevenue > 0
                        ? `${((summary.totalDiscounts / summary.totalOperatingRevenue) * 100).toFixed(1)}%`
                        : '—'}
                    </td>
                  </tr>
                  {summary.shippingIncome > 0 && (
                    <tr>
                      <td className="font-sans px-5 py-2.5 text-slate-600">(+) Ingresos por fletes y entregas</td>
                      <td className="px-4 py-2.5 text-right text-slate-900">{money(summary.shippingIncome)}</td>
                      <td className="px-5 py-2.5 text-right text-slate-400">
                        {summary.totalOperatingRevenue > 0
                          ? `${((summary.shippingIncome / summary.totalOperatingRevenue) * 100).toFixed(1)}%`
                          : '—'}
                      </td>
                    </tr>
                  )}
                  <tr className="bg-slate-50/70 font-semibold">
                    <td className="font-sans px-5 py-2.5 text-slate-900">(=) Ingresos netos operativos</td>
                    <td className="px-4 py-2.5 text-right text-slate-900">{money(summary.totalOperatingRevenue)}</td>
                    <td className="px-5 py-2.5 text-right text-slate-700">100.0%</td>
                  </tr>
                  <tr>
                    <td className="font-sans px-5 py-2.5 text-slate-700">(-) Costo de ventas (mercancía vendida)</td>
                    <td className="px-4 py-2.5 text-right text-[#B91C1C]">-{money(summary.totalCogs)}</td>
                    <td className="px-5 py-2.5 text-right text-slate-500">
                      {summary.totalOperatingRevenue > 0
                        ? `${((summary.totalCogs / summary.totalOperatingRevenue) * 100).toFixed(1)}%`
                        : '0.0%'}
                    </td>
                  </tr>
                  <tr className="bg-[#E6F4F2]/50 font-bold">
                    <td className="font-sans px-5 py-3 text-slate-900">(=) Utilidad Bruta</td>
                    <td className={`px-4 py-3 text-right ${summary.grossProfit >= 0 ? 'text-[#0D6E62]' : 'text-[#B91C1C]'}`}>
                      {money(summary.grossProfit)}
                    </td>
                    <td className={`px-5 py-3 text-right ${summary.grossProfit >= 0 ? 'text-[#0D6E62]' : 'text-[#B91C1C]'}`}>
                      {summary.grossMarginPct.toFixed(1)}%
                    </td>
                  </tr>

                  {(Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[])
                    .filter((cat) => summary.expensesByCategory[cat] > 0)
                    .map((cat) => (
                      <tr key={cat}>
                        <td className="font-sans px-5 py-2 text-slate-600">
                          (-) Gasto operativo: {EXPENSE_CATEGORY_LABELS[cat]}
                        </td>
                        <td className="px-4 py-2 text-right text-[#B91C1C]">
                          -{money(summary.expensesByCategory[cat])}
                        </td>
                        <td className="px-5 py-2 text-right text-slate-400">
                          {summary.totalOperatingRevenue > 0
                            ? `${((summary.expensesByCategory[cat] / summary.totalOperatingRevenue) * 100).toFixed(1)}%`
                            : '—'}
                        </td>
                      </tr>
                    ))}

                  {summary.totalExpenses === 0 && (
                    <tr>
                      <td className="font-sans px-5 py-2 text-slate-400">(-) Gastos operativos del periodo</td>
                      <td className="px-4 py-2 text-right text-slate-400">{money(0)}</td>
                      <td className="px-5 py-2 text-right text-slate-400">0.0%</td>
                    </tr>
                  )}

                  {summary.directRefunds > 0 && (
                    <tr>
                      <td className="font-sans px-5 py-2 text-slate-600">
                        (-) Reembolsos por devoluciones en efectivo/transferencia
                      </td>
                      <td className="px-4 py-2 text-right text-[#B91C1C]">-{money(summary.directRefunds)}</td>
                      <td className="px-5 py-2 text-right text-slate-400">
                        {summary.totalOperatingRevenue > 0
                          ? `${((summary.directRefunds / summary.totalOperatingRevenue) * 100).toFixed(1)}%`
                          : '—'}
                      </td>
                    </tr>
                  )}

                  {summary.shrinkageLoss > 0 && (
                    <tr>
                      <td className="font-sans px-5 py-2 text-slate-600">
                        (-) Mermas, daño y caducidades ({summary.shrinkageCount} mov.)
                      </td>
                      <td className="px-4 py-2 text-right text-[#B91C1C]">-{money(summary.shrinkageLoss)}</td>
                      <td className="px-5 py-2 text-right text-slate-400">
                        {summary.totalOperatingRevenue > 0
                          ? `${((summary.shrinkageLoss / summary.totalOperatingRevenue) * 100).toFixed(1)}%`
                          : '—'}
                      </td>
                    </tr>
                  )}

                  <tr className={`border-t-2 border-slate-200 font-bold text-sm ${summary.netProfit >= 0 ? 'bg-[#E6F4F2]' : 'bg-red-50'}`}>
                    <td className="font-sans px-5 py-3.5 text-slate-900">(=) Utilidad Neta Operativa</td>
                    <td className={`px-4 py-3.5 text-right ${summary.netProfit >= 0 ? 'text-[#0D6E62]' : 'text-[#B91C1C]'}`}>
                      {money(summary.netProfit)}
                    </td>
                    <td className={`px-5 py-3.5 text-right ${summary.netProfit >= 0 ? 'text-[#0D6E62]' : 'text-[#B91C1C]'}`}>
                      {summary.netMarginPct.toFixed(1)}%
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            {summary.totalTaxCollected > 0 && (
              <div className="px-5 py-2.5 bg-slate-50 border-t border-slate-100 text-[11px] text-slate-500 flex justify-between">
                <span>Nota informativa: IVA cobrado en tickets del periodo (no incluido en ingresos netos)</span>
                <span className="font-mono font-semibold text-slate-700">{money(summary.totalTaxCollected)}</span>
              </div>
            )}
          </section>

          {/* Margin by Category */}
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="font-display text-base font-bold text-slate-900 mb-3">
              Rentabilidad por giro / categoría ({dateBounds.label})
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              {(Object.keys(summary.catAgg) as ProductCategory[]).map((cat) => {
                const c = summary.catAgg[cat];
                return (
                  <div key={cat} className="border border-slate-200 rounded-lg p-3.5 space-y-1">
                    <div className="text-slate-500 font-medium">{CATEGORY_LABELS[cat]}</div>
                    <div className="font-mono text-base font-bold text-slate-900 tabular-nums">
                      {money(c.profit)}
                    </div>
                    <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-500">
                      <span>Venta: {money(c.revenue)}</span>
                      <span className={c.marginPct >= 15 ? 'text-[#0D6E62] font-semibold' : 'text-[#B45309] font-semibold'}>
                        {c.marginPct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400">{c.qty} unid. vendidas</div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Cobros del periodo por método</div>
              <div className="mt-2.5 text-xs text-slate-700 space-y-1.5 font-mono tabular-nums">
                <div className="flex justify-between"><span>Efectivo</span><span className="font-semibold">{money(summary.totalCollectedCash)}</span></div>
                <div className="flex justify-between"><span>Tarjeta</span><span className="font-semibold">{money(summary.totalCollectedCard)}</span></div>
                <div className="flex justify-between"><span>Transferencia</span><span className="font-semibold">{money(summary.totalCollectedTransfer)}</span></div>
                {summary.totalCollectedVoucher > 0 && (
                  <div className="flex justify-between"><span>Vales</span><span className="font-semibold">{money(summary.totalCollectedVoucher)}</span></div>
                )}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Valorización actual de inventario</div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">{money(summary.invCost)}</div>
              <div className="mt-1.5 text-xs text-slate-600 space-y-0.5 font-mono tabular-nums">
                <div>Valor a venta: {money(summary.invSale)}</div>
                <div className="text-[#0D6E62] font-semibold">Margen potencial en bodega: {money(summary.potentialProfit)}</div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: PRODUCT PROFITABILITY */}
      {canViewCosts && activeTab === 'products' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Buscar producto o SKU..."
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  className="w-full min-h-[38px] border border-slate-200 rounded-lg pl-9 pr-3 text-xs focus:outline-none focus:border-[#0D6E62]"
                />
              </div>
              <select
                value={productCat}
                onChange={(e) => setProductCat(e.target.value as 'todas' | ProductCategory)}
                className="min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs bg-white"
              >
                <option value="todas">Todas las categorías</option>
                {(Object.keys(CATEGORY_LABELS) as ProductCategory[]).map((cat) => (
                  <option key={cat} value={cat}>{CATEGORY_LABELS[cat]}</option>
                ))}
              </select>
              <select
                value={productSort}
                onChange={(e) => setProductSort(e.target.value as ProductSort)}
                className="min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs bg-white"
              >
                <option value="profit_desc">Mayor utilidad ($)</option>
                <option value="margin_desc">Mayor margen (%)</option>
                <option value="margin_asc">Menor margen (%)</option>
                <option value="qty_desc">Más unidades vendidas</option>
                <option value="revenue_desc">Mayor ingreso</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              {lowMarginCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[#B45309] text-[11px] font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {lowMarginCount} con margen &lt; 15%
                </span>
              )}
              <button
                type="button"
                onClick={downloadProductMarginsExcel}
                className="min-h-[38px] flex items-center gap-1.5 border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                <span>Exportar Excel</span>
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredProductMargins.length === 0 ? (
              <div className="px-6 py-12 text-center text-xs text-slate-500">
                {loadingCosts
                  ? 'Cargando detalle de costos de ventas...'
                  : 'No hay productos vendidos en el periodo seleccionado.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                      <th className="text-left font-medium px-4 py-2.5">Producto</th>
                      <th className="text-left font-medium px-3 py-2.5">Giro</th>
                      <th className="text-right font-medium px-3 py-2.5">Unidades</th>
                      <th className="text-right font-medium px-3 py-2.5">Ingreso neto</th>
                      <th className="text-right font-medium px-3 py-2.5">Costo total</th>
                      <th className="text-right font-medium px-3 py-2.5">Utilidad ($)</th>
                      <th className="text-right font-medium px-4 py-2.5">Margen (%)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredProductMargins.map((p) => {
                      const marginColor =
                        p.marginPct <= 0
                          ? 'text-[#B91C1C]'
                          : p.marginPct < 15
                          ? 'text-[#B45309]'
                          : 'text-[#0D6E62]';
                      return (
                        <tr key={p.key} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5">
                            <div className="font-semibold text-slate-900">{p.name}</div>
                            {p.sku && <div className="text-[10px] font-mono text-slate-400">{p.sku}</div>}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">{CATEGORY_LABELS[p.category]}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">{p.qtySold}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900">{money(p.netRevenue)}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">{money(p.totalCost)}</td>
                          <td className={`px-3 py-2.5 text-right font-mono tabular-nums font-bold ${p.profit >= 0 ? 'text-[#0D6E62]' : 'text-[#B91C1C]'}`}>
                            {money(p.profit)}
                          </td>
                          <td className={`px-4 py-2.5 text-right font-mono tabular-nums font-bold ${marginColor}`}>
                            {p.marginPct.toFixed(1)}%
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
      )}

      {/* TAB 3: DEAD STOCK / SLOW MOVING */}
      {activeTab === 'rotation' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <PackageX className="w-4 h-4 text-[#B45309] mr-1" />
              <span className="text-xs font-medium text-slate-700 mr-1">Sin ventas desde hace:</span>
              {(
                [
                  [15, '15+ días'],
                  [30, '30+ días'],
                  [60, '60+ días'],
                  [90, '90+ días'],
                  ['never', 'Nunca vendidos'],
                ] as [StagnantThreshold, string][]
              ).map(([val, label]) => (
                <button
                  key={String(val)}
                  type="button"
                  onClick={() => setStagnantDays(val)}
                  className={`min-h-[32px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                    stagnantDays === val
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={downloadDeadStockExcel}
              className="min-h-[36px] flex items-center gap-1.5 border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
              <span>Exportar Excel</span>
            </button>
          </div>

          <section className={`grid grid-cols-1 ${canViewCosts ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-4`}>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Productos sin rotación</div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {deadStockAnalysis.rows.length}
              </div>
              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                {deadStockAnalysis.totalUnits} unidades en existencia
              </div>
            </div>
            {canViewCosts && (
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Capital inmovilizado (a costo)</div>
                <div className="mt-1 font-mono text-2xl font-bold text-[#B45309] tabular-nums">
                  {money(deadStockAnalysis.totalTiedCapital)}
                </div>
                <div className="text-[11px] text-slate-500">Dinero detenido en anaquel</div>
              </div>
            )}
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Valor potencial si se liquida</div>
              <div className="mt-1 font-mono text-2xl font-bold text-[#0D6E62] tabular-nums">
                {money(deadStockAnalysis.totalPotentialValue)}
              </div>
              <div className="text-[11px] text-slate-500">Ideal para crear promociones o combos</div>
            </div>
          </section>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {deadStockAnalysis.rows.length === 0 ? (
              <div className="px-6 py-12 text-center text-xs text-slate-500">
                ¡Excelente! No hay mercancía con stock detenida bajo este criterio.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                      <th className="text-left font-medium px-4 py-2.5">Producto</th>
                      <th className="text-left font-medium px-3 py-2.5">Giro</th>
                      <th className="text-right font-medium px-3 py-2.5">Stock</th>
                      {canViewCosts && <th className="text-right font-medium px-3 py-2.5">Costo unit.</th>}
                      {canViewCosts && <th className="text-right font-medium px-3 py-2.5">Capital detenido</th>}
                      <th className="text-right font-medium px-4 py-2.5">Última venta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {deadStockAnalysis.rows.map((r) => (
                      <tr key={r.product.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-900">{r.product.name}</div>
                          <div className="text-[10px] font-mono text-slate-400">{r.product.sku}</div>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{CATEGORY_LABELS[r.product.category]}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900">{r.product.stock}</td>
                        {canViewCosts && (
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">{money(r.product.costPrice)}</td>
                        )}
                        {canViewCosts && (
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-[#B45309]">
                            {money(r.tiedCapital)}
                          </td>
                        )}
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                          {r.daysWithoutSale === null ? (
                            <span className="text-[#B91C1C] font-sans font-semibold">Sin ventas recientes</span>
                          ) : (
                            <span>Hace {r.daysWithoutSale} días</span>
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
      )}

      {/* TAB 3B: ABC PARETO ANALYSIS */}
      {activeTab === 'abc' && (
        <div className="space-y-5">
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {(['A', 'B', 'C'] as const).map((cls) => {
              const s = abcAnalysis.stats[cls];
              const pctVal = abcAnalysis.totalValue > 0 ? roundMoney((s.value / abcAnalysis.totalValue) * 100) : 0;
              const pctSku = abcAnalysis.rows.length > 0 ? roundMoney((s.count / abcAnalysis.rows.length) * 100) : 0;
              const meta =
                cls === 'A'
                  ? { title: 'Clase A · Top 80%', desc: 'Productos clave: nunca deben agotarse', color: 'text-[#0D6E62]' }
                  : cls === 'B'
                  ? { title: 'Clase B · Siguiente 15%', desc: 'Importancia media: control periódico', color: 'text-[#B45309]' }
                  : { title: 'Clase C · Último 5%', desc: 'Baja rotación: evita sobreinventario', color: 'text-slate-600' };
              return (
                <button
                  key={cls}
                  type="button"
                  onClick={() => setAbcClassFilter(abcClassFilter === cls ? 'todas' : cls)}
                  className={`text-left bg-white border rounded-xl p-5 cursor-pointer transition-colors ${
                    abcClassFilter === cls ? 'border-[#0D6E62] ring-1 ring-[#0D6E62]/30' : 'border-slate-200 hover:bg-slate-50/70'
                  }`}
                >
                  <div className={`text-xs font-bold ${meta.color}`}>{meta.title}</div>
                  <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {s.count} SKU <span className="text-xs font-normal text-slate-500">({pctSku}%)</span>
                  </div>
                  <div className="mt-1 text-xs font-mono text-slate-700 tabular-nums">
                    {money(s.value)} ({pctVal}%)
                  </div>
                  <div className="mt-1.5 text-[11px] text-slate-500">
                    {meta.desc}
                    {cls === 'A' && s.lowStockCount > 0 ? ` · ${s.lowStockCount} con stock bajo` : ''}
                  </div>
                </button>
              );
            })}
          </section>

          <div className="no-print bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex p-1 bg-slate-100 rounded-lg text-xs">
                <button
                  type="button"
                  onClick={() => setAbcMetric('ventas')}
                  className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                    abcMetric === 'ventas' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Por ventas del periodo
                </button>
                {canViewCosts && (
                  <button
                    type="button"
                    onClick={() => setAbcMetric('inventario')}
                    className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                      abcMetric === 'inventario' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Por valor en inventario
                  </button>
                )}
              </div>
              <select
                value={abcClassFilter}
                onChange={(e) => setAbcClassFilter(e.target.value as 'todas' | 'A' | 'B' | 'C')}
                className="min-h-[36px] border border-slate-200 rounded-lg px-2.5 text-xs bg-white"
              >
                <option value="todas">Todas las clases</option>
                <option value="A">Solo Clase A</option>
                <option value="B">Solo Clase B</option>
                <option value="C">Solo Clase C</option>
              </select>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={abcSearch}
                  onChange={(e) => setAbcSearch(e.target.value)}
                  placeholder="Buscar producto o SKU..."
                  className="min-h-[36px] w-44 pl-8 pr-2.5 border border-slate-200 rounded-lg text-xs"
                />
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={downloadAbcExcel}
                className="min-h-[36px] inline-flex items-center gap-1.5 border border-slate-200 hover:bg-slate-50 rounded-lg px-3 text-xs font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                <span>Exportar Excel</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[36px] inline-flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg px-3 text-xs font-semibold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir</span>
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredAbcRows.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-slate-500">
                No hay productos que coincidan con el filtro ABC.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                      <th className="text-center font-medium px-3 py-2.5">Clase</th>
                      <th className="text-left font-medium px-3 py-2.5">Producto</th>
                      <th className="text-right font-medium px-3 py-2.5">Stock / Mín.</th>
                      <th className="text-right font-medium px-3 py-2.5">
                        {abcMetric === 'ventas' ? 'Ventas netas' : 'Valor a costo'}
                      </th>
                      <th className="text-right font-medium px-3 py-2.5">% Part.</th>
                      <th className="text-right font-medium px-5 py-2.5">% Acum.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAbcRows.map((r) => (
                      <tr key={r.product.id} className="hover:bg-slate-50/60">
                        <td className="px-3 py-2.5 text-center font-mono font-bold">
                          <span className={r.cls === 'A' ? 'text-[#0D6E62]' : r.cls === 'B' ? 'text-[#B45309]' : 'text-slate-500'}>
                            {r.cls}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-900">{r.product.name}</div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {r.product.sku} · {CATEGORY_LABELS[r.product.category]}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className={r.lowStock ? 'font-bold text-[#B91C1C]' : 'text-slate-700'}>
                            {r.product.stock}
                          </span>
                          <span className="text-slate-400"> / {r.product.minStock}</span>
                          {r.cls === 'A' && r.lowStock && (
                            <div className="text-[10px] font-sans font-semibold text-[#B91C1C]">Resurtir urgente</div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {money(r.value)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                          {r.sharePct.toFixed(1)}%
                        </td>
                        <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-600">
                          {r.cumPct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: OPERATIONS, COMMISSIONS, BRANCHES & ALL CSV EXPORTS */}
      {activeTab === 'operations' && (
        <div className="space-y-6">
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Ventas del periodo ({summary.salesCount})</div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">{money(summary.totalSales)}</div>
              <div className="mt-2 text-xs text-slate-600 space-y-0.5 font-mono tabular-nums">
                <div>Ticket promedio: {money(summary.avgTicket)}</div>
                <div>Contado: {money(summary.byType.contado)}</div>
                <div>Crédito: {money(summary.byType.credito)} · Apartado: {money(summary.byType.apartado)}</div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Cobros por método</div>
              <div className="mt-2 text-xs text-slate-700 space-y-1.5 font-mono tabular-nums">
                <div className="flex justify-between"><span>Efectivo</span><span className="font-semibold">{money(summary.totalCollectedCash)}</span></div>
                <div className="flex justify-between"><span>Tarjeta</span><span className="font-semibold">{money(summary.totalCollectedCard)}</span></div>
                <div className="flex justify-between"><span>Transferencia</span><span className="font-semibold">{money(summary.totalCollectedTransfer)}</span></div>
                {summary.totalCollectedVoucher > 0 && (
                  <div className="flex justify-between"><span>Vales</span><span className="font-semibold">{money(summary.totalCollectedVoucher)}</span></div>
                )}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Valorización de inventario actual</div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {money(canViewCosts ? summary.invCost : summary.invSale)}
              </div>
              <div className="mt-2 text-xs text-slate-600 space-y-0.5 font-mono tabular-nums">
                {canViewCosts ? (
                  <>
                    <div>Valor a venta: {money(summary.invSale)}</div>
                    <div className="text-[#0D6E62] font-semibold">Margen potencial: {money(summary.potentialProfit)}</div>
                  </>
                ) : (
                  <div>Valor total a precio de venta</div>
                )}
                {summary.inTransitUnits > 0 && (
                  <div className="text-amber-700 font-semibold">
                    En tránsito: {summary.inTransitUnits} pzs{canViewCosts ? ` (${money(summary.inTransitValue)})` : ''}
                  </div>
                )}
              </div>
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="font-display text-base font-bold text-slate-900 mb-3">Inventario actual por giro</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              {(Object.keys(summary.invByCat) as ProductCategory[]).map((cat) => (
                <div key={cat} className="border border-slate-200 rounded-lg p-3.5">
                  <div className="text-slate-500">{CATEGORY_LABELS[cat]}</div>
                  <div className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                    {money(summary.invByCat[cat].value)}
                  </div>
                  <div className="text-[11px] text-slate-500">{summary.invByCat[cat].count} productos</div>
                </div>
              ))}
            </div>
          </section>

          {summary.inTransitRows.length > 0 && (
            <section className="bg-white border border-amber-200 rounded-xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h2 className="font-display text-base font-bold text-slate-900">Mercancía en tránsito entre sucursales</h2>
                <span className="font-mono text-xs font-semibold text-amber-800">
                  {summary.inTransitUnits} pzs{canViewCosts ? ` · ${money(summary.inTransitValue)}` : ''}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="text-left font-medium py-2 pr-3">Producto</th>
                      <th className="text-left font-medium py-2 px-3">SKU</th>
                      <th className="text-right font-medium py-2 px-3">Unidades</th>
                      {canViewCosts && <th className="text-right font-medium py-2 pl-3">Valor costo</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.inTransitRows.map((row, idx) => (
                      <tr key={idx}>
                        <td className="py-2 pr-3 font-medium text-slate-900">{row.name}</td>
                        <td className="py-2 px-3 font-mono text-slate-500">{row.sku || '—'}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{row.qty}</td>
                        {canViewCosts && (
                          <td className="py-2 pl-3 text-right font-mono tabular-nums font-semibold">{money(row.value)}</td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">Comisiones por vendedor</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Calculado sobre ventas completadas en {dateBounds.label.toLowerCase()}.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="min-h-[36px] flex items-center gap-1.5 bg-slate-100 border border-slate-200 rounded-lg px-3 text-xs text-slate-600">
                  <Lock className="w-3 h-3 text-slate-400" />
                  <span>Comisión configurada:</span>
                  <span className="font-mono font-bold text-slate-900 tabular-nums">{configuredCommissionPct}%</span>
                </div>
                <button
                  type="button"
                  onClick={downloadCommissionsExcel}
                  className="min-h-[36px] flex items-center gap-1.5 border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                  <span>Exportar Excel</span>
                </button>
              </div>
            </div>

            {summary.bySeller.length === 0 ? (
              <div className="text-xs text-slate-400 py-4 text-center">
                Aún no hay ventas registradas en el periodo para calcular comisiones.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-slate-500">
                      <th className="py-2 pr-3 font-medium">Vendedor</th>
                      <th className="py-2 px-3 font-medium text-right">Ventas</th>
                      <th className="py-2 px-3 font-medium text-right">Total vendido</th>
                      <th className="py-2 pl-3 font-medium text-right">Comisión ({summary.rate}%)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.bySeller.map((s) => (
                      <tr key={s.name}>
                        <td className="py-2.5 pr-3 font-medium text-slate-900">{s.name}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">{s.count}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">{money(s.total)}</td>
                        <td className="py-2.5 pl-3 text-right font-mono tabular-nums font-semibold text-[#0D6E62]">
                          {money(s.commission)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-slate-200 font-semibold">
                      <td className="py-2.5 pr-3 text-slate-900">Total</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">{summary.salesCount}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">{money(summary.totalSales)}</td>
                      <td className="py-2.5 pl-3 text-right font-mono tabular-nums text-[#0D6E62]">
                        {money(summary.totalCommissions)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          {summary.topProducts.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="font-display text-base font-bold text-slate-900 mb-3">Productos más vendidos del periodo</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                {summary.topProducts.map((tp, idx) => (
                  <div key={tp.name} className="border border-slate-200 rounded-lg p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-mono text-slate-400">#{idx + 1}</div>
                      <div className="font-semibold text-slate-900 truncate">{tp.name}</div>
                      {canViewCosts && (
                        <div className="text-[10px] font-mono text-[#0D6E62]">Utilidad: {money(tp.profit)}</div>
                      )}
                    </div>
                    <span className="font-mono text-sm font-bold text-[#0D6E62] tabular-nums shrink-0">{tp.qty}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {branchComparison.length > 1 && (
            <section className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-[#0D6E62]" />
                  <div>
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Desempeño por sucursal
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Comparativo acumulado entre todas tus sucursales registradas.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={downloadBranchesExcel}
                  className="min-h-[36px] flex items-center gap-1.5 border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                  <span>Exportar Excel</span>
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-slate-500">
                      <th className="py-2 pr-3 font-medium">Sucursal</th>
                      <th className="py-2 px-3 font-medium">Caja actual</th>
                      <th className="py-2 px-3 font-medium text-right">Ventas</th>
                      <th className="py-2 px-3 font-medium text-right">Vendido</th>
                      <th className="py-2 px-3 font-medium text-right">Gastos</th>
                      <th className="py-2 pl-3 font-medium text-right">Balance neto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {branchComparison.map((b) => (
                      <tr key={b.id}>
                        <td className="py-2.5 pr-3 font-medium text-slate-900">
                          <span>{b.name}</span>
                          {b.isDefault && (
                            <span className="ml-1.5 text-[10px] font-semibold text-[#0D6E62]">
                              Principal
                            </span>
                          )}
                          {!b.active && (
                            <span className="ml-1.5 text-[10px] text-slate-400">Pausada</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">
                          {b.hasOpenCash ? (
                            <span className="text-[#0D6E62] font-semibold">
                              Abierta · {money(b.openCashExpected)}
                            </span>
                          ) : (
                            <span className="text-slate-400">Cerrada</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                          {b.salesCount}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 font-semibold">
                          {money(b.salesTotal)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#B91C1C]">
                          {money(b.expensesTotal)}
                        </td>
                        <td
                          className={`py-2.5 pl-3 text-right font-mono tabular-nums font-semibold ${
                            b.netFlow >= 0 ? 'text-[#0D6E62]' : 'text-[#B91C1C]'
                          }`}
                        >
                          {money(b.netFlow)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="font-display text-base font-bold text-slate-900">Exportar reportes a Excel (.xlsx)</h2>
            <p className="text-xs text-slate-500 mt-1 mb-4">
              Descarga libros reales de Excel (.xlsx) con columnas formateadas para tus análisis o tu contador.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {[
                ['Estado de Resultados', downloadPnLExcel],
                ['Rentabilidad Productos', downloadProductMarginsExcel],
                ['Sin Rotación', downloadDeadStockExcel],
                ['Análisis ABC', downloadAbcExcel],
                ['Ventas', downloadSalesExcel],
                ['Inventario', downloadInventoryExcel],
                ['Cuentas por Cobrar', downloadCxCExcel],
                ['Cuentas por Pagar', downloadCxPExcel],
                ['Gastos', downloadExpensesExcel],
                ['Comisiones', downloadCommissionsExcel],
                ['Cortes de Caja', downloadCashCutsExcel],
                ...(branchComparison.length > 1
                  ? [['Comparativo Sucursales', downloadBranchesExcel] as [string, () => void]]
                  : []),
              ].map(([label, handler]) => (
                <button
                  key={label as string}
                  type="button"
                  onClick={handler as () => void}
                  className="min-h-[44px] flex items-center justify-center gap-2 border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                  <span>{label as string}</span>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
