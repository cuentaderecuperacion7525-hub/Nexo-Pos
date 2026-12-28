import { useMemo, useState } from 'react';
import { useBackTabState } from '../../hooks/useBackStack';
import { Download, Edit2, FileText, MessageCircle, Plus, Printer, ShoppingCart, Trash2, Upload, X } from 'lucide-react';
import { Purchase, StoreSnapshot, Supplier, UNIT_LABELS } from '../../types';
import {
  addDaysISO,
  exportCSV,
  exportExcel,
  formatDateShort,
  formatMoney,
  parseCsvLine,
  parseFlexibleNumber,
  roundMoney,
  todayISO,
  toTimestampMs,
  whatsappUrl,
} from '../../utils/format';
import {
  batchSaveSuppliers,
  cancelPurchaseOrder,
  createPurchaseOrder,
  deleteSupplier,
  formatVariantLabel,
  parseProductVariants,
  PurchaseLineInput,
  receivePurchaseOrder,
  recordPurchase,
  saveSupplier,
  SerializedPurchaseLine,
  SupplierInput,
} from '../../services/posStore';

interface SuppliersPurchasesViewProps {
  storeId: string;
  data: StoreSnapshot;
  canViewCosts?: boolean;
  readOnly?: boolean;
  onReload: () => Promise<void>;
}

const EMPTY_SUP: SupplierInput = {
  name: '',
  contactName: '',
  phone: '',
  email: '',
  address: '',
  paymentTermsDays: 15,
  notes: '',
};

export function SuppliersPurchasesView({ storeId, data, canViewCosts = true, readOnly = false, onReload }: SuppliersPurchasesViewProps) {
  const [tab, setTab] = useBackTabState<'compras' | 'resurtido' | 'proveedores'>('compras', 10);
  const [supModal, setSupModal] = useState(false);
  const [editingSupId, setEditingSupId] = useState<string | null>(null);
  const [supForm, setSupForm] = useState<SupplierInput>(EMPTY_SUP);
  const [statementSup, setStatementSup] = useState<Supplier | null>(null);
  const [restockSupId, setRestockSupId] = useState('');
  const [restockWindowDays, setRestockWindowDays] = useState<7 | 15 | 30>(30);
  const [restockCoverageDays, setRestockCoverageDays] = useState<7 | 15 | 30>(15);
  const [restockFilter, setRestockFilter] = useState<'riesgo' | 'bajo_minimo'>('riesgo');

  const [buyModal, setBuyModal] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [paymentType, setPaymentType] = useState<'contado' | 'credito'>('credito');
  const [dueDate, setDueDate] = useState(addDaysISO(todayISO(), 15));
  const [lines, setLines] = useState<PurchaseLineInput[]>([]);
  const [boxModeIds, setBoxModeIds] = useState<Record<string, boolean>>({});
  const [pickProductId, setPickProductId] = useState('');
  const [buyNotes, setBuyNotes] = useState('');
  const [buyMode, setBuyMode] = useState<'recibida' | 'pendiente'>('recibida');
  const [receivingPO, setReceivingPO] = useState<{
    purchase: Purchase;
    invoiceNumber: string;
    dueDate: string;
    notes: string;
    lines: PurchaseLineInput[];
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvRows, setCsvRows] = useState<SupplierInput[]>([]);
  const [csvMsg, setCsvMsg] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const currency = data.store?.currency ?? 'MXN';
  const costMethod = data.store?.costMethod ?? 'ultimo_costo';
  const money = (v: number) => formatMoney(v, currency);

  type RestockUrgency = 'agotado' | 'critico' | 'pronto' | 'bajo_minimo' | 'planear';
  const URGENCY_RANK: Record<RestockUrgency, number> = {
    agotado: 0,
    critico: 1,
    pronto: 2,
    bajo_minimo: 3,
    planear: 4,
  };
  const URGENCY_LABEL: Record<RestockUrgency, string> = {
    agotado: 'Agotado',
    critico: 'Crítico',
    pronto: 'Pronto',
    bajo_minimo: 'Bajo mínimo',
    planear: 'Planear',
  };
  const URGENCY_CLASS: Record<RestockUrgency, string> = {
    agotado: 'text-[#B91C1C] font-semibold',
    critico: 'text-[#B91C1C] font-semibold',
    pronto: 'text-[#B45309] font-semibold',
    bajo_minimo: 'text-[#B45309] font-semibold',
    planear: 'text-[#0D6E62] font-semibold',
  };

  const restockWindowLimited = data.inventoryMoves.length >= 150;

  const restockItems = useMemo(() => {
    const reversedMoveIds = new Set<string>();
    for (const m of data.inventoryMoves) {
      if (m.reversedMoveId) reversedMoveIds.add(m.reversedMoveId);
    }

    const cutoffMs = Date.now() - restockWindowDays * 86_400_000;
    const soldByProduct = new Map<string, number>();

    for (const m of data.inventoryMoves) {
      if (m.type !== 'venta') continue;
      if (m.isReversal || reversedMoveIds.has(m.id)) continue;
      const ts = toTimestampMs(m.createdAt);
      if (ts <= 0 || ts < cutoffMs) continue;
      const qtySold = Math.abs(Number(m.qty) || 0);
      if (qtySold <= 0) continue;
      soldByProduct.set(m.productId, (soldByProduct.get(m.productId) ?? 0) + qtySold);
    }

    return data.products
      .filter((p) => p.active)
      .map((p) => {
        const soldInWindow = soldByProduct.get(p.id) ?? 0;
        const avgDailySales = soldInWindow / restockWindowDays;
        const daysRemaining =
          p.stock <= 0 ? 0 : avgDailySales > 0 ? p.stock / avgDailySales : null;
        const isBelowMin = p.stock <= p.minStock;
        const isAtRiskByVelocity =
          daysRemaining !== null && daysRemaining <= restockCoverageDays;

        let urgency: RestockUrgency = 'planear';
        if (p.stock <= 0) {
          urgency = 'agotado';
        } else if (daysRemaining !== null && daysRemaining <= 3) {
          urgency = 'critico';
        } else if (daysRemaining !== null && daysRemaining <= 7) {
          urgency = 'pronto';
        } else if (isBelowMin) {
          urgency = 'bajo_minimo';
        }

        const minStockTarget = Math.max(p.minStock * 2, p.minStock + 1);
        const velocityTarget = avgDailySales * restockCoverageDays;
        const targetStock = Math.max(velocityTarget, isBelowMin ? minStockTarget : 0);
        const suggestedQty = Math.max(1, Math.ceil(targetStock - p.stock));

        return {
          product: p,
          soldInWindow,
          avgDailySales,
          daysRemaining,
          isBelowMin,
          isAtRiskByVelocity,
          urgency,
          suggestedQty,
          estimatedCost: suggestedQty * p.costPrice,
        };
      })
      .filter((item) =>
        restockFilter === 'bajo_minimo'
          ? item.isBelowMin
          : item.isBelowMin || item.isAtRiskByVelocity,
      )
      .sort((a, b) => {
        const rankDiff = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
        if (rankDiff !== 0) return rankDiff;
        const aDays = a.daysRemaining ?? Number.POSITIVE_INFINITY;
        const bDays = b.daysRemaining ?? Number.POSITIVE_INFINITY;
        if (aDays !== bDays) return aDays - bDays;
        if (b.avgDailySales !== a.avgDailySales) return b.avgDailySales - a.avgDailySales;
        return a.product.name.localeCompare(b.product.name, 'es');
      });
  }, [data.inventoryMoves, data.products, restockCoverageDays, restockFilter, restockWindowDays]);

  const restockStats = useMemo(() => {
    let agotados = 0;
    let criticos = 0;
    let pronto = 0;
    let bajoMinimo = 0;
    for (const r of restockItems) {
      if (r.urgency === 'agotado') agotados += 1;
      else if (r.urgency === 'critico') criticos += 1;
      else if (r.urgency === 'pronto') pronto += 1;
      if (r.isBelowMin) bajoMinimo += 1;
    }
    return { agotados, criticos, pronto, bajoMinimo };
  }, [restockItems]);

  const formatDaysLeft = (daysRemaining: number | null, stock: number): string => {
    if (stock <= 0) return '0 días';
    if (daysRemaining === null) return 'Sin ventas';
    if (daysRemaining < 1) return '< 1 día';
    if (daysRemaining < 10) return `${daysRemaining.toFixed(1)} días`;
    return `${Math.round(daysRemaining)} días`;
  };

  const formatDailyRate = (avgDailySales: number): string => {
    if (avgDailySales <= 0) return '0';
    if (avgDailySales < 10) return avgDailySales.toFixed(1);
    return String(Math.round(avgDailySales));
  };

  const restockTotal = restockItems.reduce((acc, r) => acc + r.estimatedCost, 0);
  const restockSupplier = data.suppliers.find((s) => s.id === restockSupId);
  const restockWaMsg = [
    `*${data.store?.name ?? 'Nexo POS'}* — Orden de compra / Resurtido`,
    restockSupplier ? `Proveedor: ${restockSupplier.name}` : '',
    `Fecha: ${todayISO()}`,
    `Cobertura objetivo: ${restockCoverageDays} días (base de ventas: ${restockWindowDays} días)`,
    '',
    ...restockItems.map((r) => {
      const daysTag = r.daysRemaining !== null ? ` [${formatDaysLeft(r.daysRemaining, r.product.stock)}]` : '';
      return `• ${r.suggestedQty} ${UNIT_LABELS[r.product.unit]} x ${r.product.name} (${r.product.sku})${daysTag}`;
    }),
    ...(canViewCosts ? ['', `Inversión estimada: ${money(restockTotal)}`] : []),
  ]
    .filter(Boolean)
    .join('\n');

  const openEditSup = (s: Supplier) => {
    setEditingSupId(s.id);
    setSupForm({
      name: s.name,
      contactName: s.contactName ?? '',
      phone: s.phone,
      email: s.email ?? '',
      address: s.address ?? '',
      paymentTermsDays: s.paymentTermsDays,
      notes: s.notes ?? '',
    });
    setSupModal(true);
  };

  const handleSaveSup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supForm.name.trim()) return;
    setSaving(true);
    try {
      await saveSupplier(storeId, supForm, editingSupId ?? undefined);
      setSupModal(false);
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const addLine = () => {
    const prod = data.products.find((p) => p.id === pickProductId);
    if (!prod) return;
    setLines((prev) => {
      if (prev.some((l) => l.product.id === prod.id)) return prev;
      return [...prev, { product: prod, qty: 1, unitCost: prod.costPrice }];
    });
    setPickProductId('');
  };

  const purchaseTotal = lines.reduce((acc, l) => acc + l.qty * l.unitCost, 0);

  const handleSavePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const sup = data.suppliers.find((s) => s.id === supplierId);
    if (!sup || lines.length === 0) return;
    setSaving(true);
    try {
      if (buyMode === 'pendiente') {
        await createPurchaseOrder(storeId, sup, invoiceNumber, paymentType, lines, buyNotes);
      } else {
        await recordPurchase(storeId, sup, invoiceNumber, paymentType, dueDate, lines, buyNotes, costMethod);
      }
      setBuyModal(false);
      setLines([]);
      setInvoiceNumber('');
      setBuyNotes('');
      setBuyMode('recibida');
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const openReceivePO = (purchase: Purchase) => {
    let parsedLines: PurchaseLineInput[] = [];
    if (purchase.linesJson) {
      try {
        const raw = JSON.parse(purchase.linesJson) as SerializedPurchaseLine[];
        parsedLines = raw
          .map((item) => {
            const prod = data.products.find((p) => p.id === item.productId);
            if (!prod) return null;
            return {
              product: prod,
              qty: Math.max(0, Number(item.qty) || 0),
              unitCost: Math.max(0, Number(item.unitCost) || prod.costPrice),
              ...(item.incomingSerials ? { incomingSerials: item.incomingSerials } : {}),
              ...(item.variantAdds ? { variantAdds: item.variantAdds } : {}),
            };
          })
          .filter((x): x is PurchaseLineInput => x !== null);
      } catch {
        parsedLines = [];
      }
    }
    const sup = data.suppliers.find((s) => s.id === purchase.supplierId);
    setReceivingPO({
      purchase,
      invoiceNumber: purchase.invoiceNumber,
      dueDate: addDaysISO(todayISO(), sup?.paymentTermsDays || 15),
      notes: purchase.notes ?? '',
      lines: parsedLines,
    });
  };

  const handleConfirmReceivePO = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receivingPO || receivingPO.lines.filter((l) => l.qty > 0).length === 0) return;
    const sup = data.suppliers.find((s) => s.id === receivingPO.purchase.supplierId);
    setSaving(true);
    try {
      await receivePurchaseOrder(
        storeId,
        receivingPO.purchase,
        sup,
        receivingPO.invoiceNumber,
        receivingPO.dueDate,
        receivingPO.lines,
        receivingPO.notes,
        costMethod,
      );
      setReceivingPO(null);
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const handleCancelPO = async (purchase: Purchase) => {
    setSaving(true);
    try {
      await cancelPurchaseOrder(storeId, purchase);
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const exportPurchasesExcel = () => {
    exportExcel(
      `nexo_pos_compras_${todayISO()}.xlsx`,
      ['Folio', 'Factura', 'Proveedor', 'TipoPago', 'Estado', 'Fecha', 'Articulos', 'CantidadItems', 'Total', 'Sucursal', 'Notas'],
      data.purchases.map((p) => [
        p.folio,
        p.invoiceNumber,
        p.supplierName,
        p.paymentType,
        p.status,
        formatDateShort(p.createdAt),
        p.itemsSummary,
        p.itemCount,
        p.total,
        p.branchName ?? '',
        p.notes ?? '',
      ]),
      'Compras',
    );
  };

  const exportRestockExcel = () => {
    exportExcel(
      `nexo_pos_resurtido_${todayISO()}.xlsx`,
      canViewCosts
        ? [
            'SKU',
            'Producto',
            'StockActual',
            'StockMinimo',
            `Vendidos${restockWindowDays}d`,
            'VentaDiaria',
            'DiasRestantes',
            'Estado',
            'SugeridoPedir',
            'Unidad',
            'CostoUnitario',
            'InversionEstimada',
          ]
        : [
            'SKU',
            'Producto',
            'StockActual',
            'StockMinimo',
            `Vendidos${restockWindowDays}d`,
            'VentaDiaria',
            'DiasRestantes',
            'Estado',
            'SugeridoPedir',
            'Unidad',
          ],
      restockItems.map(
        ({ product, soldInWindow, avgDailySales, daysRemaining, urgency, suggestedQty, estimatedCost }) => [
          product.sku,
          product.name,
          product.stock,
          product.minStock,
          roundMoney(soldInWindow),
          roundMoney(avgDailySales),
          daysRemaining === null ? 'Sin ventas' : roundMoney(daysRemaining),
          URGENCY_LABEL[urgency],
          suggestedQty,
          UNIT_LABELS[product.unit],
          ...(canViewCosts ? [product.costPrice, roundMoney(estimatedCost)] : []),
        ],
      ),
      'Resurtido',
    );
  };

  const exportSuppliersExcel = () => {
    exportExcel(
      `nexo_pos_proveedores_${todayISO()}.xlsx`,
      ['Proveedor', 'Contacto', 'Telefono', 'Correo', 'Direccion', 'DiasCredito', 'SaldoPorPagar', 'Notas'],
      data.suppliers.map((s) => [
        s.name,
        s.contactName ?? '',
        s.phone,
        s.email ?? '',
        s.address ?? '',
        s.paymentTermsDays,
        s.balanceOwed,
        s.notes ?? '',
      ]),
      'Proveedores',
    );
  };

  const downloadSupTemplate = () => {
    exportCSV(
      'plantilla_proveedores_nexo_pos.csv',
      ['nombre', 'contacto', 'telefono', 'correo', 'direccion', 'dias_credito', 'saldo_inicial', 'notas'],
      [
        ['Distribuidora Central SA', 'Roberto Gómez', '5511223344', 'ventas@central.mx', 'Central de Abastos Nave B', 15, 0, 'Entrega martes y viernes'],
        ['Textiles del Norte', 'Ana Martínez', '5544332211', 'pedidos@textilesnorte.mx', 'Calle Industria 88', 30, 1200, 'Descuento por volumen'],
      ],
    );
  };

  const handleSupCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setCsvMsg(null);
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '').replace(/^\uFEFF/, '');
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length < 2) {
        setCsvRows([]);
        setCsvMsg('El archivo CSV debe incluir encabezados y al menos una fila de proveedor.');
        return;
      }
      const parsed: SupplierInput[] = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i]);
        const name = (cols[0] ?? '').trim();
        if (!name) continue;
        parsed.push({
          name,
          contactName: (cols[1] ?? '').trim(),
          phone: (cols[2] ?? '').trim(),
          email: (cols[3] ?? '').trim(),
          address: (cols[4] ?? '').trim(),
          paymentTermsDays: Math.max(0, Math.round(parseFlexibleNumber(cols[5], 15))),
          balanceOwed: Math.max(0, parseFlexibleNumber(cols[6], 0)),
          notes: (cols[7] ?? '').trim(),
        });
      }
      setCsvRows(parsed);
      setCsvMsg(
        parsed.length > 0
          ? `Listos ${parsed.length} proveedores para importar.`
          : 'No se encontraron filas válidas con nombre.',
      );
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleConfirmSupCsvImport = async () => {
    if (csvRows.length === 0) return;
    setImporting(true);
    try {
      const count = await batchSaveSuppliers(storeId, csvRows);
      setCsvOpen(false);
      setCsvRows([]);
      setCsvMsg(null);
      setImportNotice(`Se importaron ${count} proveedores correctamente.`);
      await onReload();
    } catch (err) {
      setCsvMsg(err instanceof Error ? err.message : 'No se pudieron importar los proveedores.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-5">
      {importNotice && (
        <div className="flex items-center justify-between gap-3 bg-[#E6F4F2] border border-[#0D6E62]/30 text-[#0A584E] text-xs font-medium px-4 py-2.5 rounded-lg">
          <span>{importNotice}</span>
          <button type="button" onClick={() => setImportNotice(null)} className="text-[#0A584E] cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
          <button
            type="button"
            onClick={() => setTab('compras')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
              tab === 'compras' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Compras ({data.purchases.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('resurtido')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
              tab === 'resurtido' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Resurtido ({restockItems.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('proveedores')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
              tab === 'proveedores' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Proveedores ({data.suppliers.length})
          </button>
        </div>

        {tab === 'compras' ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={exportPurchasesExcel}
              disabled={data.purchases.length === 0}
              className="min-h-[40px] flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold rounded-lg px-3.5 cursor-pointer"
            >
              <Download className="w-4 h-4 text-[#0D6E62]" />
              <span>Exportar Excel</span>
            </button>
            {!readOnly && (
              <button
                type="button"
                onClick={() => setBuyModal(true)}
                className="min-h-[40px] flex items-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg px-4 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Registrar compra</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {tab === 'proveedores' && (
              <>
                <button
                  type="button"
                  onClick={exportSuppliersExcel}
                  disabled={data.suppliers.length === 0}
                  className="min-h-[40px] flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold rounded-lg px-3.5 cursor-pointer"
                >
                  <Download className="w-4 h-4 text-[#0D6E62]" />
                  <span>Exportar Excel</span>
                </button>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      setCsvRows([]);
                      setCsvMsg(null);
                      setCsvOpen(true);
                    }}
                    className="min-h-[40px] flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg px-3.5 cursor-pointer"
                  >
                    <Upload className="w-4 h-4 text-[#0D6E62]" />
                    <span>Importar CSV</span>
                  </button>
                )}
              </>
            )}
            {!readOnly && (
              <button
                type="button"
                onClick={() => {
                  setEditingSupId(null);
                  setSupForm(EMPTY_SUP);
                  setSupModal(true);
                }}
                className="min-h-[40px] flex items-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg px-4 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Nuevo proveedor</span>
              </button>
            )}
          </div>
        )}
      </div>

      {tab === 'compras' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {data.purchases.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-500">
              Aún no has registrado compras. Al registrar una compra se actualiza el inventario, el Kardex y se genera la Cuenta por Pagar si es a crédito.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500">
                    <th className="text-left font-medium px-5 py-2.5">Folio / Factura</th>
                    <th className="text-left font-medium px-3 py-2.5">Proveedor</th>
                    <th className="text-left font-medium px-3 py-2.5">Artículos</th>
                    <th className="text-left font-medium px-3 py-2.5">Pago</th>
                    <th className="text-left font-medium px-3 py-2.5">Estado</th>
                    <th className="text-left font-medium px-3 py-2.5">Fecha</th>
                    <th className="text-right font-medium px-5 py-2.5">Total / Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {data.purchases.map((p) => (
                    <tr key={p.id}>
                      <td className="px-5 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {p.folio} · {p.invoiceNumber}
                      </td>
                      <td className="px-3 py-3 text-slate-800">{p.supplierName}</td>
                      <td className="px-3 py-3 text-slate-600 max-w-[260px] truncate">{p.itemsSummary}</td>
                      <td className="px-3 py-3 capitalize text-slate-600">{p.paymentType}</td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {p.status === 'pendiente' && (
                          <span className="font-semibold text-[#B45309]">OC pendiente</span>
                        )}
                        {p.status === 'recibida' && (
                          <span className="font-semibold text-[#0D6E62]">Recibida</span>
                        )}
                        {p.status === 'cancelada' && (
                          <span className="font-semibold text-slate-400">Cancelada</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-slate-500 whitespace-nowrap">{formatDateShort(p.createdAt)}</td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <div className="font-mono tabular-nums font-bold text-slate-900">
                          {money(p.total)}
                        </div>
                        {!readOnly && p.status === 'pendiente' && (
                          <div className="mt-1 inline-flex items-center gap-1.5">
                            {p.linesJson && (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => openReceivePO(p)}
                                className="min-h-[28px] px-2.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-[11px] font-semibold rounded-md cursor-pointer disabled:opacity-50"
                              >
                                Recibir
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleCancelPO(p)}
                              className="min-h-[28px] px-2 border border-slate-200 hover:bg-slate-50 text-slate-600 text-[11px] rounded-md cursor-pointer disabled:opacity-50"
                            >
                              Cancelar
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'resurtido' && (
        <div className="space-y-4">
          {/* Summary KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Agotados</div>
              <div className={`mt-1 font-mono text-xl font-bold tabular-nums ${restockStats.agotados > 0 ? 'text-[#B91C1C]' : 'text-slate-900'}`}>
                {restockStats.agotados}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Críticos (≤ 3 días)</div>
              <div className={`mt-1 font-mono text-xl font-bold tabular-nums ${restockStats.criticos > 0 ? 'text-[#B91C1C]' : 'text-slate-900'}`}>
                {restockStats.criticos}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Pronto (≤ 7 días)</div>
              <div className={`mt-1 font-mono text-xl font-bold tabular-nums ${restockStats.pronto > 0 ? 'text-[#B45309]' : 'text-slate-900'}`}>
                {restockStats.pronto}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] font-medium text-slate-500">
                {canViewCosts ? 'Inversión est.' : 'Bajo mínimo'}
              </div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 truncate">
                {canViewCosts ? money(restockTotal) : restockStats.bajoMinimo}
              </div>
            </div>
          </div>

          <div className="no-print bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={restockSupId}
                onChange={(e) => setRestockSupId(e.target.value)}
                className="min-h-[38px] text-xs border border-slate-200 rounded-lg px-3 bg-white text-slate-700"
              >
                <option value="">Elegir proveedor para el pedido...</option>
                {data.suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                <span>Base ventas:</span>
                <select
                  value={restockWindowDays}
                  onChange={(e) => setRestockWindowDays(Number(e.target.value) as 7 | 15 | 30)}
                  className="min-h-[38px] text-xs font-medium border border-slate-200 rounded-lg px-2.5 bg-white text-slate-800"
                >
                  <option value={7}>7 días</option>
                  <option value={15}>15 días</option>
                  <option value={30}>30 días</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                <span>Cubrir:</span>
                <select
                  value={restockCoverageDays}
                  onChange={(e) => setRestockCoverageDays(Number(e.target.value) as 7 | 15 | 30)}
                  className="min-h-[38px] text-xs font-medium border border-slate-200 rounded-lg px-2.5 bg-white text-slate-800"
                >
                  <option value={7}>7 días</option>
                  <option value={15}>15 días</option>
                  <option value={30}>30 días</option>
                </select>
              </label>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setRestockFilter('riesgo')}
                  className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md cursor-pointer whitespace-nowrap ${
                    restockFilter === 'riesgo' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Riesgo + mínimo
                </button>
                <button
                  type="button"
                  onClick={() => setRestockFilter('bajo_minimo')}
                  className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md cursor-pointer whitespace-nowrap ${
                    restockFilter === 'bajo_minimo' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Solo bajo mínimo
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="text-[11px] text-slate-500">
                {restockWindowLimited
                  ? `Ritmo de venta calculado con los últimos 150 movimientos registrados (ventana ${restockWindowDays} días).`
                  : `Ritmo de venta calculado con tus ventas reales de los últimos ${restockWindowDays} días.`}
              </div>
              <div className="flex flex-wrap gap-2">
                {!readOnly && (
                  <>
                    <button
                      type="button"
                      disabled={restockItems.length === 0}
                      onClick={() => {
                        setSupplierId(restockSupId || (data.suppliers[0]?.id ?? ''));
                        setLines(
                          restockItems.map((r) => ({
                            product: r.product,
                            qty: r.suggestedQty,
                            unitCost: r.product.costPrice,
                          })),
                        );
                        setBuyNotes(
                          `Orden sugerida para ${restockCoverageDays} días de cobertura (base ${restockWindowDays} días)`,
                        );
                        setBuyMode('pendiente');
                        setBuyModal(true);
                      }}
                      className="min-h-[38px] inline-flex items-center gap-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3.5 cursor-pointer disabled:opacity-50"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#0D6E62]" />
                      <span>Crear OC pendiente</span>
                    </button>
                    <button
                      type="button"
                      disabled={restockItems.length === 0}
                      onClick={() => {
                        setSupplierId(restockSupId || (data.suppliers[0]?.id ?? ''));
                        setLines(
                          restockItems.map((r) => ({
                            product: r.product,
                            qty: r.suggestedQty,
                            unitCost: r.product.costPrice,
                          })),
                        );
                        setBuyNotes(
                          `Pedido sugerido para ${restockCoverageDays} días de cobertura (base ${restockWindowDays} días)`,
                        );
                        setBuyMode('recibida');
                        setBuyModal(true);
                      }}
                      className="min-h-[38px] inline-flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg px-3.5 cursor-pointer disabled:opacity-50"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      <span>Cargar en compra</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  disabled={restockItems.length === 0}
                  onClick={exportRestockExcel}
                  className="min-h-[38px] inline-flex items-center gap-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3.5 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                  <span>Exportar Excel</span>
                </button>
                <button
                  type="button"
                  disabled={restockItems.length === 0}
                  onClick={() => window.print()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3.5 cursor-pointer disabled:opacity-50"
                >
                  <Printer className="w-3.5 h-3.5 text-[#0D6E62]" />
                  <span>Imprimir</span>
                </button>
                <a
                  href={restockItems.length > 0 ? whatsappUrl(restockSupplier?.phone, restockWaMsg) : '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`min-h-[38px] inline-flex items-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg px-3.5 ${
                    restockItems.length === 0 ? 'pointer-events-none opacity-50' : ''
                  }`}
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Enviar pedido</span>
                </a>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {restockItems.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-slate-500">
                {restockFilter === 'bajo_minimo'
                  ? 'Excelente: todos los productos activos están por encima de su stock mínimo.'
                  : `Sin riesgo de desabasto: ningún producto está bajo mínimo ni proyecta agotarse en los próximos ${restockCoverageDays} días.`}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                      <th className="text-left font-medium px-5 py-2.5">Producto</th>
                      <th className="text-left font-medium px-3 py-2.5">Estado</th>
                      <th className="text-right font-medium px-3 py-2.5">Stock actual</th>
                      <th className="text-right font-medium px-3 py-2.5">Mínimo</th>
                      <th className="text-right font-medium px-3 py-2.5">Venta/día</th>
                      <th className="text-right font-medium px-3 py-2.5">Días restantes</th>
                      <th className="text-right font-medium px-3 py-2.5">Sugerido pedir</th>
                      {canViewCosts && <th className="text-right font-medium px-3 py-2.5">Costo unit.</th>}
                      {canViewCosts && <th className="text-right font-medium px-5 py-2.5">Est. inversión</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {restockItems.map(
                      ({
                        product,
                        soldInWindow,
                        avgDailySales,
                        daysRemaining,
                        isBelowMin,
                        urgency,
                        suggestedQty,
                        estimatedCost,
                      }) => (
                        <tr key={product.id}>
                          <td className="px-5 py-3">
                            <div className="font-semibold text-slate-900">{product.name}</div>
                            <div className="font-mono text-[11px] text-slate-500">{product.sku}</div>
                          </td>
                          <td className={`px-3 py-3 whitespace-nowrap ${URGENCY_CLASS[urgency]}`}>
                            {URGENCY_LABEL[urgency]}
                          </td>
                          <td
                            className={`px-3 py-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                              product.stock <= 0
                                ? 'text-[#B91C1C]'
                                : isBelowMin
                                  ? 'text-[#B45309]'
                                  : 'text-slate-800'
                            }`}
                          >
                            {product.stock} {UNIT_LABELS[product.unit]}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-500">
                            {product.minStock}
                          </td>
                          <td className="px-3 py-3 text-right whitespace-nowrap">
                            <div className="font-mono tabular-nums font-semibold text-slate-800">
                              {formatDailyRate(avgDailySales)}
                            </div>
                            <div className="text-[10px] text-slate-400 tabular-nums">
                              {roundMoney(soldInWindow)} en {restockWindowDays}d
                            </div>
                          </td>
                          <td
                            className={`px-3 py-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                              product.stock <= 0 || (daysRemaining !== null && daysRemaining <= 3)
                                ? 'text-[#B91C1C]'
                                : daysRemaining !== null && daysRemaining <= 7
                                  ? 'text-[#B45309]'
                                  : 'text-slate-700'
                            }`}
                          >
                            {formatDaysLeft(daysRemaining, product.stock)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-[#0D6E62] whitespace-nowrap">
                            {suggestedQty} {UNIT_LABELS[product.unit]}
                          </td>
                          {canViewCosts && (
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {money(product.costPrice)}
                            </td>
                          )}
                          {canViewCosts && (
                            <td className="px-5 py-3 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                              {money(estimatedCost)}
                            </td>
                          )}
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'proveedores' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {data.suppliers.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-500">
              Registra tus proveedores para llevar compras y cuentas por pagar.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500">
                    <th className="text-left font-medium px-5 py-2.5">Proveedor</th>
                    <th className="text-left font-medium px-3 py-2.5">Contacto</th>
                    <th className="text-left font-medium px-3 py-2.5">Teléfono</th>
                    <th className="text-right font-medium px-3 py-2.5">Días crédito</th>
                    <th className="text-right font-medium px-3 py-2.5">Saldo por pagar</th>
                    <th className="text-right font-medium px-5 py-2.5">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {data.suppliers.map((s) => (
                    <tr key={s.id}>
                      <td className="px-5 py-3 font-semibold text-slate-900">{s.name}</td>
                      <td className="px-3 py-3 text-slate-600">{s.contactName || '—'}</td>
                      <td className="px-3 py-3 font-mono text-slate-600">{s.phone || '—'}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600">{s.paymentTermsDays}</td>
                      <td className={`px-3 py-3 text-right font-mono tabular-nums font-semibold ${s.balanceOwed > 0 ? 'text-[#B91C1C]' : 'text-slate-500'}`}>
                        {money(s.balanceOwed)}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setStatementSup(s)}
                          className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                          title="Estado de cuenta"
                        >
                          <FileText className="w-4 h-4" />
                        </button>
                        {!readOnly && (
                          <>
                            <button type="button" onClick={() => openEditSup(s)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer" title="Editar">
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await deleteSupplier(storeId, s.id);
                                await onReload();
                              }}
                              className="p-1.5 rounded-lg text-slate-400 hover:bg-red-50 hover:text-[#B91C1C] cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SUPPLIER MODAL */}
      {supModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleSaveSup} className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-3.5 text-sm">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                {editingSupId ? 'Editar proveedor' : 'Nuevo proveedor'}
              </h3>
              <button type="button" onClick={() => setSupModal(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              required
              type="text"
              placeholder="Nombre o razón social *"
              value={supForm.name}
              onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
              className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                placeholder="Contacto"
                value={supForm.contactName}
                onChange={(e) => setSupForm({ ...supForm, contactName: e.target.value })}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
              />
              <input
                type="text"
                placeholder="Teléfono"
                value={supForm.phone}
                onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="email"
                placeholder="Correo"
                value={supForm.email}
                onChange={(e) => setSupForm({ ...supForm, email: e.target.value })}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
              />
              <div>
                <input
                  type="number"
                  min="0"
                  placeholder="Días crédito"
                  value={supForm.paymentTermsDays}
                  onChange={(e) => setSupForm({ ...supForm, paymentTermsDays: Number(e.target.value) })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
                />
              </div>
            </div>
            <input
              type="text"
              placeholder="Dirección"
              value={supForm.address}
              onChange={(e) => setSupForm({ ...supForm, address: e.target.value })}
              className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setSupModal(false)} className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg cursor-pointer">
                Cancelar
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] text-white rounded-lg cursor-pointer disabled:opacity-50">
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SUPPLIERS CSV IMPORT MODAL */}
      {csvOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden text-sm">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">Importar proveedores desde CSV</h3>
                <p className="text-xs text-slate-500">Carga tu directorio de proveedores desde Excel o archivo CSV.</p>
              </div>
              <button type="button" onClick={() => setCsvOpen(false)} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                <div className="text-slate-600 max-w-sm">
                  Descarga la plantilla con columnas listas (nombre, contacto, teléfono, correo, dirección, días de crédito, saldo inicial y notas).
                </div>
                <button
                  type="button"
                  onClick={downloadSupTemplate}
                  className="min-h-[36px] inline-flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 font-semibold px-3 rounded-lg cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                  <span>Descargar plantilla CSV</span>
                </button>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1.5">Selecciona tu archivo CSV</label>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleSupCsvFile}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-[#E6F4F2] file:text-[#0D6E62] hover:file:bg-[#d5ece8] cursor-pointer"
                />
              </div>

              {csvMsg && (
                <div className={`rounded-lg px-3 py-2 font-medium ${csvRows.length > 0 ? 'bg-[#E6F4F2] text-[#0A584E]' : 'bg-amber-50 text-amber-800 border border-amber-200'}`}>
                  {csvMsg}
                </div>
              )}

              {csvRows.length > 0 && (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-600 border-b border-slate-200">
                    Vista previa (primeros {Math.min(10, csvRows.length)} de {csvRows.length})
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11px]">
                      <thead>
                        <tr className="border-b border-slate-100 text-slate-500">
                          <th className="text-left px-3 py-1.5 font-medium">Proveedor</th>
                          <th className="text-left px-2 py-1.5 font-medium">Contacto</th>
                          <th className="text-left px-2 py-1.5 font-medium">Teléfono</th>
                          <th className="text-right px-2 py-1.5 font-medium">Crédito</th>
                          <th className="text-right px-3 py-1.5 font-medium">Saldo ini.</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {csvRows.slice(0, 10).map((row, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-1.5 font-semibold text-slate-800">{row.name}</td>
                            <td className="px-2 py-1.5 text-slate-600">{row.contactName || '—'}</td>
                            <td className="px-2 py-1.5 font-mono text-slate-600">{row.phone || '—'}</td>
                            <td className="px-2 py-1.5 text-right font-mono tabular-nums">{row.paymentTermsDays}d</td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">{money(row.balanceOwed ?? 0)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCsvOpen(false)}
                className="px-4 py-2 text-xs font-medium border border-slate-200 bg-white rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={csvRows.length === 0 || importing}
                onClick={handleConfirmSupCsvImport}
                className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] hover:bg-[#0A584E] text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                {importing ? 'Importando...' : `Importar ${csvRows.length} proveedores`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PURCHASE MODAL */}
      {buyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleSavePurchase} className="bg-white rounded-2xl border border-slate-200 max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                {buyMode === 'pendiente' ? 'Crear orden de compra pendiente' : 'Registrar recepción de compra'}
              </h3>
              <button type="button" onClick={() => setBuyModal(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                <button
                  type="button"
                  onClick={() => setBuyMode('recibida')}
                  className={`py-2 rounded-md font-semibold cursor-pointer ${
                    buyMode === 'recibida' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Recepción inmediata
                </button>
                <button
                  type="button"
                  onClick={() => setBuyMode('pendiente')}
                  className={`py-2 rounded-md font-semibold cursor-pointer ${
                    buyMode === 'pendiente' ? 'bg-white text-[#0D6E62] shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Orden pendiente (por recibir)
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Proveedor *</label>
                  <select
                    required
                    value={supplierId}
                    onChange={(e) => {
                      setSupplierId(e.target.value);
                      const sup = data.suppliers.find((s) => s.id === e.target.value);
                      if (sup) setDueDate(addDaysISO(todayISO(), sup.paymentTermsDays || 15));
                    }}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white"
                  >
                    <option value="">Selecciona proveedor...</option>
                    {data.suppliers.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Núm. de factura / nota</label>
                  <input
                    type="text"
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    placeholder="FAC-00123"
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Condición de pago</label>
                  <select
                    value={paymentType}
                    onChange={(e) => setPaymentType(e.target.value as 'contado' | 'credito')}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white"
                  >
                    <option value="credito">Crédito (genera CxP)</option>
                    <option value="contado">Contado</option>
                  </select>
                </div>
                {paymentType === 'credito' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Fecha vencimiento</label>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                    />
                  </div>
                )}
              </div>

              <div className="flex gap-2">
                <select
                  value={pickProductId}
                  onChange={(e) => setPickProductId(e.target.value)}
                  className="flex-1 min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white text-xs"
                >
                  <option value="">Agregar producto a recibir...</option>
                  {data.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (Stock: {p.stock})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={addLine}
                  className="px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Agregar
                </button>
              </div>

              {lines.length > 0 && (
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                  {lines.map((l, idx) => {
                    const packSize = l.product.packSize ?? 0;
                    const hasBox = packSize > 1;
                    const inBoxes = hasBox && Boolean(boxModeIds[l.product.id]);
                    const displayQty = inBoxes ? Math.max(0.1, roundMoney(l.qty / packSize)) : l.qty;
                    const displayCost = inBoxes ? roundMoney(l.unitCost * packSize) : l.unitCost;
                    return (
                      <div key={l.product.id} className="p-3 space-y-1.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex-1 min-w-[140px]">
                            <span className="font-semibold text-slate-900">{l.product.name}</span>
                            {hasBox && (
                              <button
                                type="button"
                                onClick={() =>
                                  setBoxModeIds((prev) => ({
                                    ...prev,
                                    [l.product.id]: !prev[l.product.id],
                                  }))
                                }
                                className={`ml-2 px-1.5 py-0.5 rounded border text-[10px] font-medium cursor-pointer ${
                                  inBoxes
                                    ? 'border-[#0D6E62] bg-[#E6F4F2] text-[#0D6E62]'
                                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                                }`}
                              >
                                {inBoxes ? `En cajas (×${packSize})` : `Por ${UNIT_LABELS[l.product.unit]}`}
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min="0.1"
                              step="0.1"
                              value={displayQty}
                              onChange={(e) => {
                                const raw = Math.max(0.1, Number(e.target.value) || 0.1);
                                const nextQty = inBoxes ? roundMoney(raw * packSize) : raw;
                                const next = [...lines];
                                next[idx] = { ...l, qty: nextQty };
                                setLines(next);
                              }}
                              className="w-16 border border-slate-200 rounded px-2 py-1 font-mono text-right"
                              aria-label={inBoxes ? 'Cajas' : 'Cantidad'}
                            />
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={displayCost}
                              onChange={(e) => {
                                const raw = Math.max(0, Number(e.target.value) || 0);
                                const nextCost = inBoxes ? roundMoney(raw / packSize) : raw;
                                const next = [...lines];
                                next[idx] = { ...l, unitCost: nextCost };
                                setLines(next);
                              }}
                              className="w-24 border border-slate-200 rounded px-2 py-1 font-mono text-right"
                              aria-label={inBoxes ? 'Costo por caja' : 'Costo unitario'}
                            />
                            <button
                              type="button"
                              onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                              className="text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        {inBoxes && (
                          <div className="text-[11px] font-mono text-[#0D6E62]">
                            Conversión: +{l.qty} {UNIT_LABELS[l.product.unit]} en inventario ({money(l.unitCost)} / {UNIT_LABELS[l.product.unit]})
                          </div>
                        )}
                        {costMethod === 'promedio_ponderado' && (() => {
                          let prevTotal = Math.max(0, Number(l.product.stock) || 0);
                          if (l.product.branchStocksJson) {
                            try {
                              const map = JSON.parse(l.product.branchStocksJson) as Record<string, number>;
                              const sum = Object.values(map).reduce((a, b) => a + Math.max(0, Number(b) || 0), 0);
                              if (sum > 0 || Object.keys(map).length > 0) prevTotal = roundMoney(sum);
                            } catch {
                              // keep fallback stock
                            }
                          }
                          const prevCost = Math.max(0, Number(l.product.costPrice) || 0);
                          const incomingCost = Math.max(0, roundMoney(l.unitCost));
                          const nextCost = prevTotal + l.qty > 0
                            ? roundMoney((prevTotal * prevCost + l.qty * incomingCost) / (prevTotal + l.qty))
                            : incomingCost;
                          return (
                            <div className="text-[11px] font-mono text-slate-500">
                              Costo promedio ponderado: {money(prevCost)} → <span className="font-semibold text-[#0D6E62]">{money(nextCost)}</span>
                            </div>
                          );
                        })()}
                        {(() => {
                          const vars = parseProductVariants(l.product.variantsJson);
                          const showSerials = Boolean(l.product.trackSerial);
                          if (vars.length === 0 && !showSerials) return null;
                          return (
                            <div className="pt-1.5 space-y-1.5 border-t border-slate-100">
                              {vars.length > 0 && (
                                <div className="space-y-1">
                                  <div className="text-[10px] font-medium text-slate-500">Distribución por talla / color (opcional):</div>
                                  <div className="flex flex-wrap gap-1.5">
                                    {vars.map((v, vIdx) => {
                                      const lbl = formatVariantLabel(v);
                                      const curVal = l.variantAdds?.find((va) => va.label === lbl)?.qty ?? 0;
                                      return (
                                        <label key={`${lbl}-${vIdx}`} className="inline-flex items-center gap-1 border border-slate-200 rounded px-1.5 py-0.5 bg-slate-50 text-[10px]">
                                          <span className="text-slate-600">{lbl}</span>
                                          <input
                                            type="number"
                                            min="0"
                                            step="1"
                                            value={curVal || ''}
                                            placeholder="0"
                                            onChange={(e) => {
                                              const qVal = Math.max(0, Number(e.target.value) || 0);
                                              const prevAdds = (l.variantAdds ?? []).filter((va) => va.label !== lbl);
                                              const nextAdds = qVal > 0 ? [...prevAdds, { label: lbl, qty: qVal }] : prevAdds;
                                              const sumVars = nextAdds.reduce((a, b) => a + b.qty, 0);
                                              const next = [...lines];
                                              next[idx] = {
                                                ...l,
                                                variantAdds: nextAdds,
                                                ...(sumVars > 0 ? { qty: sumVars } : {}),
                                              };
                                              setLines(next);
                                            }}
                                            className="w-11 text-center font-mono bg-white border border-slate-200 rounded px-1 py-0.5"
                                          />
                                        </label>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                              {showSerials && (
                                <div>
                                  <input
                                    type="text"
                                    placeholder="Series entrantes separadas por coma (ej. SN-001, SN-002)"
                                    value={(l.incomingSerials ?? []).join(', ')}
                                    onChange={(e) => {
                                      const parsed = e.target.value
                                        .split(/[,;\n]+/)
                                        .map((s) => s.trim())
                                        .filter(Boolean);
                                      const next = [...lines];
                                      next[idx] = { ...l, incomingSerials: parsed };
                                      setLines(next);
                                    }}
                                    className="w-full border border-slate-200 rounded px-2 py-1 font-mono text-[11px]"
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    );
                  })}
                </div>
              )}

              <input
                type="text"
                placeholder="Notas (opcional)"
                value={buyNotes}
                onChange={(e) => setBuyNotes(e.target.value)}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
              />
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
              <div>
                <div className="font-mono text-sm font-bold text-slate-900">
                  Total: {money(purchaseTotal)}
                </div>
                <div className="text-[11px] text-slate-500">
                  Costeo: {costMethod === 'promedio_ponderado' ? 'Promedio ponderado' : 'Último costo'}
                </div>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setBuyModal(false)} className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg cursor-pointer">
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving || !supplierId || lines.length === 0}
                  className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] text-white rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {buyMode === 'pendiente' ? 'Guardar orden pendiente' : 'Recibir mercancía'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* RECEIVE PENDING PURCHASE ORDER MODAL */}
      {receivingPO && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleConfirmReceivePO} className="bg-white rounded-2xl border border-slate-200 max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  Recibir orden · {receivingPO.purchase.folio}
                </h3>
                <p className="text-xs text-slate-500">
                  {receivingPO.purchase.supplierName} · Ajusta cantidades o costos reales antes de ingresar al inventario.
                </p>
              </div>
              <button type="button" onClick={() => setReceivingPO(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Factura / remisión</label>
                  <input
                    type="text"
                    value={receivingPO.invoiceNumber}
                    onChange={(e) => setReceivingPO({ ...receivingPO, invoiceNumber: e.target.value })}
                    className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 font-mono"
                  />
                </div>
                {receivingPO.purchase.paymentType === 'credito' && (
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Vencimiento CxP</label>
                    <input
                      type="date"
                      value={receivingPO.dueDate}
                      onChange={(e) => setReceivingPO({ ...receivingPO, dueDate: e.target.value })}
                      className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3"
                    />
                  </div>
                )}
              </div>

              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                {receivingPO.lines.map((l, idx) => {
                  const vars = parseProductVariants(l.product.variantsJson);
                  const showSerials = Boolean(l.product.trackSerial);
                  return (
                    <div key={l.product.id} className="p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-[140px] flex-1">
                          <div className="font-semibold text-slate-900">{l.product.name}</div>
                          <div className="text-[11px] font-mono text-slate-500">{l.product.sku}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            value={l.qty}
                            onChange={(e) => {
                              const next = [...receivingPO.lines];
                              next[idx] = { ...l, qty: Math.max(0, Number(e.target.value) || 0) };
                              setReceivingPO({ ...receivingPO, lines: next });
                            }}
                            className="w-16 border border-slate-200 rounded px-2 py-1 font-mono text-right"
                            aria-label="Cantidad recibida"
                          />
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={l.unitCost}
                            onChange={(e) => {
                              const next = [...receivingPO.lines];
                              next[idx] = { ...l, unitCost: Math.max(0, Number(e.target.value) || 0) };
                              setReceivingPO({ ...receivingPO, lines: next });
                            }}
                            className="w-24 border border-slate-200 rounded px-2 py-1 font-mono text-right"
                            aria-label="Costo real"
                          />
                        </div>
                      </div>
                      {(vars.length > 0 || showSerials) && (
                        <div className="pt-1.5 space-y-1.5 border-t border-slate-100">
                          {vars.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {vars.map((v, vIdx) => {
                                const lbl = formatVariantLabel(v);
                                const curVal = l.variantAdds?.find((va) => va.label === lbl)?.qty ?? 0;
                                return (
                                  <label key={`${lbl}-${vIdx}`} className="inline-flex items-center gap-1 border border-slate-200 rounded px-1.5 py-0.5 bg-slate-50 text-[10px]">
                                    <span className="text-slate-600">{lbl}</span>
                                    <input
                                      type="number"
                                      min="0"
                                      step="1"
                                      value={curVal || ''}
                                      placeholder="0"
                                      onChange={(e) => {
                                        const qVal = Math.max(0, Number(e.target.value) || 0);
                                        const prevAdds = (l.variantAdds ?? []).filter((va) => va.label !== lbl);
                                        const nextAdds = qVal > 0 ? [...prevAdds, { label: lbl, qty: qVal }] : prevAdds;
                                        const sumVars = nextAdds.reduce((a, b) => a + b.qty, 0);
                                        const next = [...receivingPO.lines];
                                        next[idx] = {
                                          ...l,
                                          variantAdds: nextAdds,
                                          ...(sumVars > 0 ? { qty: sumVars } : {}),
                                        };
                                        setReceivingPO({ ...receivingPO, lines: next });
                                      }}
                                      className="w-11 text-center font-mono bg-white border border-slate-200 rounded px-1 py-0.5"
                                    />
                                  </label>
                                );
                              })}
                            </div>
                          )}
                          {showSerials && (
                            <input
                              type="text"
                              placeholder="Series recibidas separadas por coma (ej. SN-001, SN-002)"
                              value={(l.incomingSerials ?? []).join(', ')}
                              onChange={(e) => {
                                const parsed = e.target.value
                                  .split(/[,;\n]+/)
                                  .map((s) => s.trim())
                                  .filter(Boolean);
                                const next = [...receivingPO.lines];
                                next[idx] = { ...l, incomingSerials: parsed };
                                setReceivingPO({ ...receivingPO, lines: next });
                              }}
                              className="w-full border border-slate-200 rounded px-2 py-1 font-mono text-[11px]"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <input
                type="text"
                placeholder="Notas de recepción (opcional)"
                value={receivingPO.notes}
                onChange={(e) => setReceivingPO({ ...receivingPO, notes: e.target.value })}
                className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3"
              />
            </div>
            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="font-mono text-sm font-bold text-slate-900">
                Total: {money(receivingPO.lines.reduce((acc, l) => acc + l.qty * l.unitCost, 0))}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setReceivingPO(null)}
                  className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving || receivingPO.lines.filter((l) => l.qty > 0).length === 0}
                  className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] text-white rounded-lg cursor-pointer disabled:opacity-50"
                >
                  Confirmar entrada
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* SUPPLIER STATEMENT MODAL */}
      {statementSup && (() => {
        const supPurchases = data.purchases.filter((p) => p.supplierId === statementSup.id);
        const supPayables = data.payables.filter((p) => p.supplierId === statementSup.id);
        const totalBought = supPurchases.reduce((acc, p) => acc + p.total, 0);
        const pendingBalance = supPayables.reduce((acc, p) => acc + p.balanceDue, 0);
        const waSupMsg = `Hola ${statementSup.contactName || statementSup.name}, te escribimos de ${data.store?.name ?? 'Nexo POS'} para revisar nuestro estado de cuenta. Saldo pendiente actual: ${money(pendingBalance)}.`;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="bg-white rounded-2xl border border-slate-200 max-w-xl w-full max-h-[88vh] flex flex-col overflow-hidden">
              <div className="no-print px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h3 className="font-display text-base font-bold text-slate-900">
                    Proveedor · {statementSup.name}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {statementSup.phone || 'Sin teléfono'} · Crédito {statementSup.paymentTermsDays} días
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStatementSup(null)}
                  className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 overflow-y-auto space-y-4 text-xs">
                <div className="grid grid-cols-3 gap-3">
                  <div className="border border-slate-200 rounded-xl p-3">
                    <div className="text-[11px] text-slate-500">Compras totales</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">{money(totalBought)}</div>
                  </div>
                  <div className="border border-slate-200 rounded-xl p-3">
                    <div className="text-[11px] text-slate-500">Facturas</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">{supPayables.length}</div>
                  </div>
                  <div className="border border-slate-200 rounded-xl p-3">
                    <div className="text-[11px] text-slate-500">Saldo por pagar</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-[#B91C1C] tabular-nums">{money(pendingBalance)}</div>
                  </div>
                </div>

                <div>
                  <h4 className="font-display text-sm font-bold text-slate-900 mb-2">Facturas CxP ({supPayables.length})</h4>
                  {supPayables.length === 0 ? (
                    <div className="text-slate-400">Sin facturas registradas.</div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                      {supPayables.map((fp) => (
                        <div key={fp.id} className="px-3 py-2 flex justify-between gap-2">
                          <div>
                            <div className="font-mono font-semibold text-slate-900">{fp.invoiceNumber}</div>
                            <div className="text-[11px] text-slate-500">{fp.concept} · Vence {formatDateShort(fp.dueDate)}</div>
                          </div>
                          <div className="text-right font-mono tabular-nums">
                            <div className="font-bold text-slate-900">{money(fp.balanceDue)}</div>
                            <div className="text-[10px] text-slate-400">de {money(fp.originalAmount)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h4 className="font-display text-sm font-bold text-slate-900 mb-2">Recepciones ({supPurchases.length})</h4>
                  {supPurchases.length === 0 ? (
                    <div className="text-slate-400">Sin compras registradas.</div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                      {supPurchases.slice(0, 10).map((cp) => (
                        <div key={cp.id} className="px-3 py-2 flex justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-mono font-semibold text-slate-900">{cp.folio}</div>
                            <div className="text-[11px] text-slate-500 truncate">{cp.itemsSummary}</div>
                          </div>
                          <div className="text-right font-mono tabular-nums shrink-0 font-bold text-slate-900">
                            {money(cp.total)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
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
                  href={whatsappUrl(statementSup.phone, waSupMsg)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 min-h-[40px] flex items-center justify-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>WhatsApp</span>
                </a>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
