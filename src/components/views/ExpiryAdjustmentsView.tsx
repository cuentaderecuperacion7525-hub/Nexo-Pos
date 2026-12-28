import { useMemo, useState } from 'react';
import { useBackTabState } from '../../hooks/useBackStack';
import {
  AlertTriangle,
  Barcode,
  CalendarClock,
  Camera,
  CheckCircle2,
  Download,
  History,
  Minus,
  Plus,
  Printer,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  Product,
  ProductCategory,
  ProductUnit,
  StoreSnapshot,
  UNIT_LABELS,
} from '../../types';
import {
  daysUntil,
  exportExcel,
  formatDateShort,
  formatDateTime,
  formatMoney,
  roundMoney,
  todayISO,
} from '../../utils/format';
import {
  batchApplyInventoryAdjustments,
  InventoryAdjustmentEntry,
  saveProduct,
  savePromotion,
  updateProductFields,
} from '../../services/posStore';
import { BarcodeScannerModal } from '../BarcodeScannerModal';

interface ExpiryAdjustmentsViewProps {
  storeId: string;
  data: StoreSnapshot;
  onReload: () => Promise<void>;
  mode?: 'caducidad' | 'ajustes';
  canAdjustInventory?: boolean;
  canViewCosts?: boolean;
  onRequestSupervisorAuth?: (onAuthorized: () => void) => void;
}

type TabKey = 'caducidad' | 'ajustes' | 'codigos' | 'historial';

interface DraftAdjustment {
  productId: string;
  mode: 'agregar' | 'quitar' | 'fijar';
  qty: string;
  reasonKey: string;
  customNote: string;
}

const REASON_OPTIONS: { key: string; label: string; moveType: 'entrada' | 'salida' | 'merma' | 'ajuste'; defaultMode?: 'agregar' | 'quitar' | 'fijar' }[] = [
  { key: 'caducidad', label: 'Merma por caducidad', moveType: 'merma', defaultMode: 'quitar' },
  { key: 'danado', label: 'Producto dañado / roto', moveType: 'merma', defaultMode: 'quitar' },
  { key: 'mal_estado', label: 'Empaque abierto / merma operativa', moveType: 'merma', defaultMode: 'quitar' },
  { key: 'robo', label: 'Robo / extravío', moveType: 'merma', defaultMode: 'quitar' },
  { key: 'dev_proveedor', label: 'Devolución a proveedor', moveType: 'salida', defaultMode: 'quitar' },
  { key: 'muestra', label: 'Muestra / cortesía / degustación', moveType: 'salida', defaultMode: 'quitar' },
  { key: 'donacion', label: 'Donación / obsequio', moveType: 'salida', defaultMode: 'quitar' },
  { key: 'uso_produccion', label: 'Consumo interno / reempaque', moveType: 'salida', defaultMode: 'quitar' },
  { key: 'consumo', label: 'Consumo interno de la tienda', moveType: 'salida', defaultMode: 'quitar' },
  { key: 'error', label: 'Error de captura', moveType: 'ajuste', defaultMode: 'fijar' },
  { key: 'sobrante', label: 'Sobrante encontrado', moveType: 'entrada', defaultMode: 'agregar' },
  { key: 'ingreso', label: 'Ingreso / alta manual', moveType: 'entrada', defaultMode: 'agregar' },
];

const MOVE_TYPE_LABELS: Record<string, string> = {
  entrada: 'Entrada (+)',
  salida: 'Salida (-)',
  merma: 'Merma (-)',
  ajuste: 'Ajuste',
  venta: 'Venta',
  compra: 'Compra',
  devolucion: 'Devolución',
};

export function ExpiryAdjustmentsView({
  storeId,
  data,
  onReload,
  mode = 'ajustes',
  canAdjustInventory = true,
  canViewCosts = true,
  onRequestSupervisorAuth,
}: ExpiryAdjustmentsViewProps) {
  const [tab, setTab] = useBackTabState<TabKey>(mode === 'caducidad' ? 'caducidad' : 'ajustes', 10);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [scannerTarget, setScannerTarget] = useState<'ajuste' | 'codigo' | null>(null);

  // Expiry tab state
  const [expiryFilter, setExpiryFilter] = useState<'todos' | 'vencidos' | 'd7' | 'd15' | 'd30'>('todos');
  const [expiryDateModal, setExpiryDateModal] = useState<{ product: Product; date: string } | null>(null);
  const [promoModal, setPromoModal] = useState<{ product: Product; pct: string; days: string } | null>(null);
  const [mermaModal, setMermaModal] = useState<{ product: Product; qty: string; reason: string } | null>(null);
  const [savingMerma, setSavingMerma] = useState(false);

  // Batch adjustments tab state
  const [adjSearch, setAdjSearch] = useState('');
  const [adjRows, setAdjRows] = useState<DraftAdjustment[]>([]);
  const [savingAdj, setSavingAdj] = useState(false);

  // New barcode / quick product tab state
  const [codeInput, setCodeInput] = useState('');
  const [codeMode, setCodeMode] = useState<'nuevo' | 'asignar'>('nuevo');
  const [assignProductId, setAssignProductId] = useState('');
  const [newName, setNewName] = useState('');
  const [newSku, setNewSku] = useState('');
  const [newCategory, setNewCategory] = useState<ProductCategory>('abarrotes');
  const [newUnit, setNewUnit] = useState<ProductUnit>('pieza');
  const [newCost, setNewCost] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newStock, setNewStock] = useState('1');
  const [newMinStock, setNewMinStock] = useState('2');
  const [newExpiry, setNewExpiry] = useState('');
  const [savingCode, setSavingCode] = useState(false);

  // History tab state
  const [histMonth, setHistMonth] = useState(todayISO().slice(0, 7));
  const [histType, setHistType] = useState<'todos' | 'entrada' | 'salida' | 'merma' | 'ajuste'>('todos');
  const [histReason, setHistReason] = useState<string>('todos');
  const [histSearch, setHistSearch] = useState('');

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);

  const productMap = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of data.products) m.set(p.id, p);
    return m;
  }, [data.products]);

  const showSuccess = (msg: string) => {
    setErrorMsg(null);
    setNotice(msg);
  };

  // --- EXPIRY DATA ---
  const expiryData = useMemo(() => {
    const withExpiry = data.products
      .filter((p) => p.active && p.expiryDate)
      .map((p) => ({ product: p, days: daysUntil(p.expiryDate!) }))
      .filter((r) => r.days <= 30)
      .sort((a, b) => a.days - b.days);

    const calc = (arr: typeof withExpiry) => ({
      count: arr.length,
      costRisk: roundMoney(arr.reduce((acc, r) => acc + Math.max(0, r.product.stock) * r.product.costPrice, 0)),
    });

    const vencidos = withExpiry.filter((r) => r.days < 0);
    const d7 = withExpiry.filter((r) => r.days >= 0 && r.days <= 7);
    const d15 = withExpiry.filter((r) => r.days > 7 && r.days <= 15);
    const d30 = withExpiry.filter((r) => r.days > 15 && r.days <= 30);

    const filtered =
      expiryFilter === 'vencidos'
        ? vencidos
        : expiryFilter === 'd7'
        ? d7
        : expiryFilter === 'd15'
        ? d15
        : expiryFilter === 'd30'
        ? d30
        : withExpiry;

    return {
      all: withExpiry,
      filtered,
      stats: {
        vencidos: calc(vencidos),
        d7: calc(d7),
        d15: calc(d15),
        d30: calc(d30),
      },
    };
  }, [data.products, expiryFilter]);

  const sendToMermaAdjustment = (p: Product) => {
    setMermaModal({
      product: p,
      qty: String(Math.max(1, p.stock)),
      reason: p.expiryDate ? `Merma por caducidad (${formatDateShort(p.expiryDate)})` : 'Merma por caducidad',
    });
    setNotice(null);
    setErrorMsg(null);
  };

  const handleConfirmMerma = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mermaModal) return;
    const qty = Math.max(0.01, Number(mermaModal.qty) || 0);
    const execute = async () => {
      setSavingMerma(true);
      setErrorMsg(null);
      try {
        await batchApplyInventoryAdjustments(storeId, [
          {
            product: mermaModal.product,
            mode: 'quitar',
            qty,
            moveType: 'merma',
            reason: mermaModal.reason.trim() || 'Merma por caducidad',
          },
        ]);
        const name = mermaModal.product.name;
        setMermaModal(null);
        await onReload();
        showSuccess(`Baja por caducidad aplicada a "${name}" (-${qty} ${UNIT_LABELS[mermaModal.product.unit]}).`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'No se pudo registrar la merma.');
      } finally {
        setSavingMerma(false);
      }
    };
    if (!canAdjustInventory && onRequestSupervisorAuth) {
      onRequestSupervisorAuth(() => void execute());
    } else {
      void execute();
    }
  };

  const handleUpdateExpiryDate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expiryDateModal) return;
    await updateProductFields(storeId, expiryDateModal.product.id, {
      expiryDate: expiryDateModal.date,
    });
    const name = expiryDateModal.product.name;
    setExpiryDateModal(null);
    await onReload();
    showSuccess(`Fecha de caducidad actualizada para "${name}".`);
  };

  const handleCreateQuickPromo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoModal) return;
    const pct = Math.max(1, Math.min(90, Number(promoModal.pct) || 20));
    const days = Math.max(1, Math.round(Number(promoModal.days) || 7));
    const start = todayISO();
    const endObj = new Date();
    endObj.setDate(endObj.getDate() + days);
    const end = endObj.toISOString().slice(0, 10);

    await savePromotion(storeId, {
      name: `Remate ${promoModal.product.name.slice(0, 28)} (-${pct}%)`,
      kind: 'porcentaje',
      value: pct,
      scope: promoModal.product.category,
      minAmount: 0,
      startDate: start,
      endDate: end,
      active: true,
      notes: `Liquidación por caducidad próxima (${promoModal.product.expiryDate ?? ''})`,
    });
    const prodName = promoModal.product.name;
    setPromoModal(null);
    await onReload();
    showSuccess(`Promoción de remate creada para "${prodName}" (-${pct}% por ${days} días).`);
  };

  const exportExpiryExcel = () => {
    exportExcel(
      `nexo_pos_caducidad_${todayISO()}.xlsx`,
      canViewCosts
        ? ['Producto', 'SKU', 'CodigoBarras', 'Categoria', 'Stock', 'CostoUnitario', 'ValorEnRiesgo', 'FechaCaducidad', 'DiasRestantes']
        : ['Producto', 'SKU', 'CodigoBarras', 'Categoria', 'Stock', 'FechaCaducidad', 'DiasRestantes'],
      expiryData.filtered.map(({ product: p, days }) => [
        p.name,
        p.sku,
        p.barcode ?? '',
        CATEGORY_LABELS[p.category],
        p.stock,
        ...(canViewCosts ? [p.costPrice, roundMoney(Math.max(0, p.stock) * p.costPrice)] : []),
        p.expiryDate ?? '',
        days,
      ]),
      'Caducidades',
    );
  };

  // --- ADJUSTMENTS LOGIC ---
  const adjSearchResults = useMemo(() => {
    const q = adjSearch.trim().toLowerCase();
    if (!q) return [];
    return data.products
      .filter(
        (p) =>
          p.active &&
          (p.name.toLowerCase().includes(q) ||
            p.sku.toLowerCase().includes(q) ||
            (p.barcode ?? '').toLowerCase().includes(q)),
      )
      .slice(0, 8);
  }, [data.products, adjSearch]);

  const addProductToAdjustment = (p: Product, defaultMode: 'agregar' | 'quitar' | 'fijar' = 'agregar', defaultReason = 'ingreso') => {
    setErrorMsg(null);
    setAdjRows((prev) => {
      if (prev.some((r) => r.productId === p.id)) return prev;
      return [
        ...prev,
        {
          productId: p.id,
          mode: defaultMode,
          qty: defaultMode === 'fijar' ? String(p.stock) : '1',
          reasonKey: defaultReason,
          customNote: '',
        },
      ];
    });
    setAdjSearch('');
  };

  const updateAdjRow = (productId: string, patch: Partial<DraftAdjustment>) => {
    setAdjRows((prev) => prev.map((r) => (r.productId === productId ? { ...r, ...patch } : r)));
  };

  const removeAdjRow = (productId: string) => {
    setAdjRows((prev) => prev.filter((r) => r.productId !== productId));
  };

  const adjSummary = useMemo(() => {
    let addedCost = 0;
    let lostCost = 0;
    let changedCount = 0;
    const computed = adjRows
      .map((row) => {
        const product = productMap.get(row.productId);
        if (!product) return null;
        const rawQty = Math.max(0, Number(row.qty) || 0);
        const newStock =
          row.mode === 'agregar'
            ? roundMoney(product.stock + rawQty)
            : row.mode === 'quitar'
            ? roundMoney(Math.max(0, product.stock - rawQty))
            : roundMoney(rawQty);
        const delta = roundMoney(newStock - product.stock);
        const costImpact = roundMoney(delta * product.costPrice);
        if (Math.abs(delta) >= 0.001) {
          changedCount += 1;
          if (costImpact > 0) addedCost += costImpact;
          else lostCost += Math.abs(costImpact);
        }
        return { row, product, newStock, delta, costImpact };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    return { computed, addedCost: roundMoney(addedCost), lostCost: roundMoney(lostCost), changedCount };
  }, [adjRows, productMap]);

  const executeBatchAdjustments = async () => {
    const entries: InventoryAdjustmentEntry[] = adjSummary.computed
      .filter((item) => Math.abs(item.delta) >= 0.001)
      .map(({ row, product }) => {
        const reasonMeta = REASON_OPTIONS.find((o) => o.key === row.reasonKey) ?? REASON_OPTIONS[0];
        const moveType =
          row.mode === 'agregar' && reasonMeta.moveType === 'merma'
            ? 'entrada'
            : row.mode === 'fijar'
            ? 'ajuste'
            : reasonMeta.moveType;
        const fullReason = row.customNote.trim()
          ? `${reasonMeta.label} · ${row.customNote.trim()}`
          : reasonMeta.label;
        return {
          product,
          mode: row.mode,
          qty: Math.max(0, Number(row.qty) || 0),
          moveType,
          reason: fullReason,
        };
      });

    if (entries.length === 0) {
      setErrorMsg('No hay cambios de stock válidos para aplicar.');
      return;
    }

    setSavingAdj(true);
    setErrorMsg(null);
    try {
      const count = await batchApplyInventoryAdjustments(storeId, entries);
      setAdjRows([]);
      await onReload();
      showSuccess(`Ajuste aplicado correctamente en ${count} producto(s). Kardex actualizado.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo aplicar el ajuste.');
    } finally {
      setSavingAdj(false);
    }
  };

  const handleApplyClick = () => {
    if (!canAdjustInventory && onRequestSupervisorAuth) {
      onRequestSupervisorAuth(() => {
        void executeBatchAdjustments();
      });
    } else {
      void executeBatchAdjustments();
    }
  };

  // --- NEW BARCODE / QUICK PRODUCT ---
  const duplicateProduct = useMemo(() => {
    const q = codeInput.trim().toLowerCase();
    if (!q) return null;
    return (
      data.products.find(
        (p) => (p.barcode && p.barcode.toLowerCase() === q) || p.sku.toLowerCase() === q,
      ) ?? null
    );
  }, [data.products, codeInput]);

  const handleSaveNewProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const barcode = codeInput.trim();
    if (!newName.trim()) {
      setErrorMsg('Escribe el nombre del producto.');
      return;
    }
    if (duplicateProduct) {
      setErrorMsg(`El código ya existe en "${duplicateProduct.name}".`);
      return;
    }
    const doSave = async () => {
      setSavingCode(true);
      try {
        await saveProduct(storeId, {
          name: newName.trim(),
          sku: newSku.trim() || barcode || `SKU-${Date.now().toString().slice(-5)}`,
          barcode,
          category: newCategory,
          unit: newUnit,
          costPrice: Math.max(0, Number(newCost) || 0),
          salePrice: Math.max(0, Number(newPrice) || 0),
          stock: Math.max(0, Number(newStock) || 0),
          minStock: Math.max(0, Number(newMinStock) || 0),
          expiryDate: newExpiry,
          active: true,
        });
        const savedName = newName.trim();
        setCodeInput('');
        setNewName('');
        setNewSku('');
        setNewCost('');
        setNewPrice('');
        setNewStock('1');
        setNewExpiry('');
        await onReload();
        showSuccess(`Producto "${savedName}" agregado al catálogo${barcode ? ` con código ${barcode}` : ''}.`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'No se pudo guardar el producto.');
      } finally {
        setSavingCode(false);
      }
    };

    if (!canAdjustInventory && onRequestSupervisorAuth) {
      onRequestSupervisorAuth(() => void doSave());
    } else {
      void doSave();
    }
  };

  const handleAssignBarcode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const barcode = codeInput.trim();
    const target = productMap.get(assignProductId);
    if (!barcode || !target) {
      setErrorMsg('Ingresa un código y selecciona el producto.');
      return;
    }
    if (duplicateProduct && duplicateProduct.id !== target.id) {
      setErrorMsg(`Ese código ya pertenece a "${duplicateProduct.name}".`);
      return;
    }
    const doAssign = async () => {
      setSavingCode(true);
      try {
        await updateProductFields(storeId, target.id, { barcode });
        setCodeInput('');
        setAssignProductId('');
        await onReload();
        showSuccess(`Código ${barcode} vinculado a "${target.name}".`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'No se pudo vincular el código.');
      } finally {
        setSavingCode(false);
      }
    };

    if (!canAdjustInventory && onRequestSupervisorAuth) {
      onRequestSupervisorAuth(() => void doAssign());
    } else {
      void doAssign();
    }
  };

  // --- HISTORY ---
  const historyRows = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return data.inventoryMoves
      .filter((m) => ['entrada', 'salida', 'merma', 'ajuste'].includes(m.type))
      .filter((m) => {
        if (histType !== 'todos' && m.type !== histType) return false;
        if (histReason !== 'todos') {
          const opt = REASON_OPTIONS.find((o) => o.key === histReason);
          if (opt && !m.reason.toLowerCase().includes(opt.label.toLowerCase())) return false;
        }
        if (histMonth) {
          const ts = m.createdAt as { toDate?: () => Date } | string | undefined;
          const d =
            typeof ts === 'string'
              ? ts.slice(0, 7)
              : ts && typeof ts === 'object' && typeof ts.toDate === 'function'
              ? ts.toDate().toISOString().slice(0, 7)
              : '';
          if (d && d !== histMonth) return false;
        }
        if (!q) return true;
        return (
          m.productName.toLowerCase().includes(q) ||
          m.reason.toLowerCase().includes(q) ||
          m.userName.toLowerCase().includes(q)
        );
      })
      .map((m) => {
        const prod = productMap.get(m.productId);
        const unitCost = typeof m.unitCost === 'number' ? m.unitCost : (prod?.costPrice ?? 0);
        const impact = typeof m.totalCost === 'number' ? m.totalCost : roundMoney(m.qty * unitCost);
        return { move: m, unitCost, impact };
      });
  }, [data.inventoryMoves, histMonth, histType, histReason, histSearch, productMap]);

  const historySummary = useMemo(() => {
    let addedVal = 0;
    let lostVal = 0;
    for (const r of historyRows) {
      if (r.impact > 0) addedVal += r.impact;
      else lostVal += Math.abs(r.impact);
    }
    return {
      count: historyRows.length,
      addedVal: roundMoney(addedVal),
      lostVal: roundMoney(lostVal),
    };
  }, [historyRows]);

  const exportHistoryExcel = () => {
    exportExcel(
      `nexo_pos_ajustes_${histMonth || 'todos'}.xlsx`,
      canViewCosts
        ? ['Fecha', 'Producto', 'Tipo', 'Cantidad', 'StockAnterior', 'StockNuevo', 'CostoUnitario', 'ImpactoCosto', 'Motivo', 'Usuario']
        : ['Fecha', 'Producto', 'Tipo', 'Cantidad', 'StockAnterior', 'StockNuevo', 'Motivo', 'Usuario'],
      historyRows.map(({ move, unitCost, impact }) => [
        formatDateTime(move.createdAt),
        move.productName,
        MOVE_TYPE_LABELS[move.type] ?? move.type,
        move.qty,
        move.previousStock,
        move.newStock,
        ...(canViewCosts ? [unitCost, impact] : []),
        move.reason,
        move.userName,
      ]),
      'Ajustes y mermas',
    );
  };

  return (
    <div className="space-y-5">
      {/* Only show sub-tabs inside the Ajustes y Códigos module */}
      {mode === 'ajustes' && (
        <div className="no-print grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-full sm:w-fit">
          {([
            ['ajustes', 'Ajustar stock'],
            ['codigos', 'Agregar códigos'],
            ['historial', 'Historial y mermas'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setErrorMsg(null);
              }}
              className={`px-3 sm:px-3.5 py-2 sm:py-1.5 text-xs font-semibold rounded-md cursor-pointer text-center whitespace-nowrap ${
                tab === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {notice && (
        <div className="no-print flex items-center justify-between gap-2 text-xs text-[#0D6E62] bg-[#E6F4F2] border border-[#0D6E62]/30 rounded-xl px-4 py-2.5">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </span>
          <button type="button" onClick={() => setNotice(null)} className="p-0.5 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="no-print text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
          {errorMsg}
        </div>
      )}

      {/* TAB 1: EXPIRY ALERTS */}
      {tab === 'caducidad' && (
        <div className="space-y-4">
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {([
              ['vencidos', 'Vencidos', expiryData.stats.vencidos, 'text-[#B91C1C] border-red-200 bg-red-50/40'],
              ['d7', '1–7 días', expiryData.stats.d7, 'text-[#B91C1C] border-red-100 bg-white'],
              ['d15', '8–15 días', expiryData.stats.d15, 'text-[#B45309] border-amber-200 bg-white'],
              ['d30', '16–30 días', expiryData.stats.d30, 'text-slate-900 border-slate-200 bg-white'],
            ] as const).map(([key, label, stat, cls]) => (
              <button
                key={key}
                type="button"
                onClick={() => setExpiryFilter(expiryFilter === key ? 'todos' : key)}
                className={`text-left border rounded-xl p-4 cursor-pointer transition-all ${cls} ${
                  expiryFilter === key ? 'ring-2 ring-[#0D6E62]' : ''
                }`}
              >
                <div className="text-xs text-slate-600">{label}</div>
                <div className="mt-1 font-mono text-xl font-bold tabular-nums">{stat.count}</div>
                {canViewCosts && (
                  <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                    En riesgo: {money(stat.costRisk)}
                  </div>
                )}
              </button>
            ))}
          </section>

          <div className="no-print flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-500">
              {expiryFilter === 'todos'
                ? 'Mostrando todos los productos vencidos o por vencer en 30 días.'
                : `Filtro activo: ${expiryFilter === 'vencidos' ? 'Vencidos' : expiryFilter === 'd7' ? '1–7 días' : expiryFilter === 'd15' ? '8–15 días' : '16–30 días'}`}
              {expiryFilter !== 'todos' && (
                <button
                  type="button"
                  onClick={() => setExpiryFilter('todos')}
                  className="ml-2 text-[#0D6E62] font-semibold underline cursor-pointer"
                >
                  Ver todos
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={exportExpiryExcel}
                className="min-h-[38px] flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                <span>Exportar Excel</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[38px] flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg px-3 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir</span>
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {expiryData.filtered.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-slate-500">
                No hay productos vencidos ni próximos a vencer en este rango.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                      <th className="text-left font-medium px-5 py-2.5">Producto</th>
                      <th className="text-left font-medium px-3 py-2.5">Caducidad</th>
                      <th className="text-center font-medium px-3 py-2.5">Stock</th>
                      {canViewCosts && <th className="text-right font-medium px-3 py-2.5">Valor en riesgo</th>}
                      <th className="no-print text-right font-medium px-5 py-2.5">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {expiryData.filtered.map(({ product: p, days }) => {
                      const risk = roundMoney(Math.max(0, p.stock) * p.costPrice);
                      return (
                        <tr key={p.id} className="hover:bg-slate-50/70">
                          <td className="px-5 py-3">
                            <div className="font-semibold text-slate-900">{p.name}</div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {p.sku}{p.barcode ? ` · ${p.barcode}` : ''} · {CATEGORY_LABELS[p.category]}
                            </div>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <div className={`font-mono font-semibold ${days < 0 || days <= 7 ? 'text-[#B91C1C]' : days <= 15 ? 'text-[#B45309]' : 'text-slate-700'}`}>
                              {formatDateShort(p.expiryDate)}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {days < 0 ? `Venció hace ${Math.abs(days)} día(s)` : days === 0 ? 'Vence hoy' : `En ${days} día(s)`}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-center font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {p.stock} {UNIT_LABELS[p.unit]}
                          </td>
                          {canViewCosts && (
                            <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                              {money(risk)}
                            </td>
                          )}
                          <td className="no-print px-5 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => sendToMermaAdjustment(p)}
                                className="px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-[#B91C1C] border border-red-200 rounded-lg text-[11px] font-semibold cursor-pointer"
                              >
                                Dar baja
                              </button>
                              <button
                                type="button"
                                onClick={() => setPromoModal({ product: p, pct: '25', days: '7' })}
                                className="p-1.5 rounded-lg border border-slate-200 text-[#0D6E62] hover:bg-[#E6F4F2] cursor-pointer"
                                title="Crear remate / promoción"
                              >
                                <Tag className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setExpiryDateModal({ product: p, date: p.expiryDate ?? todayISO() })}
                                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                                title="Actualizar fecha de caducidad"
                              >
                                <CalendarClock className="w-3.5 h-3.5" />
                              </button>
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
        </div>
      )}

      {/* TAB 2: BATCH INVENTORY ADJUSTMENT */}
      {tab === 'ajustes' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Buscar producto por nombre, SKU o código para agregar o quitar stock..."
                  value={adjSearch}
                  onChange={(e) => setAdjSearch(e.target.value)}
                  className="w-full min-h-[42px] border border-slate-200 rounded-lg pl-9 pr-3 text-xs focus:outline-none focus:border-[#0D6E62]"
                />
              </div>
              <button
                type="button"
                onClick={() => setScannerTarget('ajuste')}
                className="min-h-[42px] px-4 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer shrink-0"
              >
                <Camera className="w-4 h-4 text-[#0D6E62]" />
                <span>Escanear</span>
              </button>
            </div>

            {adjSearchResults.length > 0 && (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-56 overflow-y-auto">
                {adjSearchResults.map((p) => (
                  <div key={p.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-slate-50">
                    <div>
                      <div className="font-semibold text-slate-900">{p.name}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        Stock actual: {p.stock} {UNIT_LABELS[p.unit]}
                        {canViewCosts ? ` · Costo: ${money(p.costPrice)}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => addProductToAdjustment(p, 'agregar', 'ingreso')}
                        className="px-2.5 py-1 bg-[#E6F4F2] text-[#0D6E62] font-semibold rounded-md inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Agregar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => addProductToAdjustment(p, 'quitar', 'danado')}
                        className="px-2.5 py-1 bg-red-50 text-[#B91C1C] font-semibold rounded-md inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                        <span>Quitar</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {adjSummary.computed.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-slate-500">
                Busca o escanea uno o varios productos para{' '}
                <strong className="font-semibold text-slate-700">agregar (+)</strong>,{' '}
                <strong className="font-semibold text-slate-700">quitar (-)</strong> o{' '}
                <strong className="font-semibold text-slate-700">fijar su stock exacto</strong>.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {adjSummary.computed.map(({ row, product, newStock, delta, costImpact }) => (
                  <div key={product.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">{product.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          Actual: {product.stock} {UNIT_LABELS[product.unit]} → Nuevo:{' '}
                          <span className={`font-bold ${delta < 0 ? 'text-[#B91C1C]' : delta > 0 ? 'text-[#0D6E62]' : 'text-slate-700'}`}>
                            {newStock}
                          </span>{' '}
                          ({delta >= 0 ? `+${delta}` : delta})
                          {canViewCosts && (
                            <>
                              {' '}· Impacto:{' '}
                              <span className={`font-bold ${costImpact < 0 ? 'text-[#B91C1C]' : costImpact > 0 ? 'text-[#0D6E62]' : 'text-slate-600'}`}>
                                {costImpact >= 0 ? `+${money(costImpact)}` : money(costImpact)}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeAdjRow(product.id)}
                        className="p-1.5 text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
                      <div className="sm:col-span-3 grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                        {([
                          ['agregar', '+'],
                          ['quitar', '−'],
                          ['fijar', '='],
                        ] as const).map(([m, sym]) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => updateAdjRow(product.id, { mode: m })}
                            className={`py-1.5 rounded-md font-bold cursor-pointer ${
                              row.mode === m
                                ? m === 'quitar'
                                  ? 'bg-[#B91C1C] text-white'
                                  : 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600'
                            }`}
                            title={m === 'agregar' ? 'Agregar unidades' : m === 'quitar' ? 'Quitar unidades' : 'Fijar stock exacto'}
                          >
                            {sym}
                          </button>
                        ))}
                      </div>
                      <input
                        type="number"
                        min="0"
                        step="0.05"
                        value={row.qty}
                        onChange={(e) => updateAdjRow(product.id, { qty: e.target.value })}
                        className="sm:col-span-2 min-h-[38px] border border-slate-200 rounded-lg px-2.5 font-mono text-center"
                        placeholder="Cant."
                      />
                      <select
                        value={row.reasonKey}
                        onChange={(e) => {
                          const opt = REASON_OPTIONS.find((o) => o.key === e.target.value);
                          updateAdjRow(product.id, {
                            reasonKey: e.target.value,
                            ...(opt?.defaultMode ? { mode: opt.defaultMode } : {}),
                          });
                        }}
                        className="sm:col-span-4 min-h-[38px] border border-slate-200 rounded-lg px-2.5 bg-white"
                      >
                        {REASON_OPTIONS.map((o) => (
                          <option key={o.key} value={o.key}>{o.label}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        placeholder="Nota opcional"
                        value={row.customNote}
                        onChange={(e) => updateAdjRow(product.id, { customNote: e.target.value })}
                        className="sm:col-span-3 min-h-[38px] border border-slate-200 rounded-lg px-2.5"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {adjSummary.computed.length > 0 && (
              <div className="px-4 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
                  <span className="text-[#0D6E62] font-semibold">Agregado: +{money(adjSummary.addedCost)}</span>
                  <span className="text-[#B91C1C] font-semibold">Merma / Baja: -{money(adjSummary.lostCost)}</span>
                </div>
                <button
                  type="button"
                  disabled={savingAdj || adjSummary.changedCount === 0}
                  onClick={handleApplyClick}
                  className="min-h-[40px] px-5 bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-40 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {savingAdj ? 'Aplicando...' : `Aplicar ${adjSummary.changedCount} ajuste(s)`}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: ADD NEW BARCODES / QUICK PRODUCTS */}
      {tab === 'codigos' && (
        <div className="max-w-2xl space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Barcode className="w-5 h-5 text-[#0D6E62]" />
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Registrar nuevo código de barras
                </h3>
                <p className="text-[11px] text-slate-500">
                  Escanea o escribe el código para dar de alta un producto nuevo o asignarlo a uno ya existente.
                </p>
              </div>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Escanea o teclea el código de barras / SKU..."
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                className="flex-1 min-h-[42px] border border-slate-200 rounded-lg px-3 font-mono text-sm focus:outline-none focus:border-[#0D6E62]"
              />
              <button
                type="button"
                onClick={() => setScannerTarget('codigo')}
                className="min-h-[42px] px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg flex items-center gap-2 cursor-pointer shrink-0"
              >
                <Camera className="w-4 h-4" />
                <span>Cámara</span>
              </button>
            </div>

            {duplicateProduct && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-start gap-2 text-[#B45309]">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">Este código ya está registrado</div>
                    <div>
                      Pertenece a <strong>{duplicateProduct.name}</strong> (Stock: {duplicateProduct.stock} {UNIT_LABELS[duplicateProduct.unit]}).
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    addProductToAdjustment(duplicateProduct, 'agregar', 'ingreso');
                    setTab('ajustes');
                  }}
                  className="px-3 py-1.5 bg-white border border-amber-300 text-[#B45309] font-semibold rounded-lg cursor-pointer"
                >
                  Ajustar stock
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setCodeMode('nuevo')}
                className={`py-2 text-xs font-semibold rounded-md cursor-pointer ${
                  codeMode === 'nuevo' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Crear producto nuevo
              </button>
              <button
                type="button"
                onClick={() => setCodeMode('asignar')}
                className={`py-2 text-xs font-semibold rounded-md cursor-pointer ${
                  codeMode === 'asignar' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Asignar a producto existente
              </button>
            </div>

            {codeMode === 'nuevo' ? (
              <form onSubmit={handleSaveNewProduct} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Nombre del producto *</label>
                    <input required type="text" value={newName} onChange={(e) => setNewName(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">SKU interno (opcional)</label>
                    <input type="text" value={newSku} onChange={(e) => setNewSku(e.target.value)} placeholder="Se genera automático" className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Categoría</label>
                    <select value={newCategory} onChange={(e) => setNewCategory(e.target.value as ProductCategory)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white">
                      {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>{v}</option>
                      ))}
                    </select>
                  </div>
                  {canViewCosts && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Costo ($)</label>
                      <input type="number" min="0" step="0.01" value={newCost} onChange={(e) => setNewCost(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono" />
                    </div>
                  )}
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Precio venta ($) *</label>
                    <input required type="number" min="0" step="0.01" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Unidad</label>
                    <select value={newUnit} onChange={(e) => setNewUnit(e.target.value as ProductUnit)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white">
                      {Object.entries(UNIT_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>{v}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Stock inicial</label>
                    <input type="number" min="0" step="0.05" value={newStock} onChange={(e) => setNewStock(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Stock mínimo</label>
                    <input type="number" min="0" step="1" value={newMinStock} onChange={(e) => setNewMinStock(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Caducidad (opcional)</label>
                    <input type="date" value={newExpiry} onChange={(e) => setNewExpiry(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3" />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={savingCode || Boolean(duplicateProduct)}
                  className="w-full min-h-[42px] bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-40 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {savingCode ? 'Guardando...' : 'Guardar nuevo producto y código'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleAssignBarcode} className="space-y-3 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Producto del catálogo que recibirá este código *
                  </label>
                  <select
                    required
                    value={assignProductId}
                    onChange={(e) => setAssignProductId(e.target.value)}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white"
                  >
                    <option value="">Selecciona un producto...</option>
                    {data.products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.barcode ? `(Actual: ${p.barcode})` : '(Sin código)'}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={savingCode || !codeInput.trim() || !assignProductId || Boolean(duplicateProduct && duplicateProduct.id !== assignProductId)}
                  className="w-full min-h-[42px] bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-40 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {savingCode ? 'Vinculando...' : 'Asignar código al producto'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: ADJUSTMENT & MERMA HISTORY */}
      {tab === 'historial' && (
        <div className="space-y-4">
          <section className="grid grid-cols-3 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Movimientos</div>
              <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">{historySummary.count}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Valor agregado</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#0D6E62] tabular-nums">+{money(historySummary.addedVal)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Pérdidas / mermas</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#B91C1C] tabular-nums">-{money(historySummary.lostVal)}</div>
            </div>
          </section>

          <div className="no-print flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="month"
                value={histMonth}
                onChange={(e) => setHistMonth(e.target.value)}
                className="min-h-[38px] bg-white border border-slate-200 rounded-lg px-2.5 text-xs"
              />
              <select
                value={histType}
                onChange={(e) => setHistType(e.target.value as typeof histType)}
                className="min-h-[38px] bg-white border border-slate-200 rounded-lg px-2.5 text-xs"
              >
                <option value="todos">Todos los tipos</option>
                <option value="entrada">Entradas (+)</option>
                <option value="salida">Salidas (-)</option>
                <option value="merma">Mermas (-)</option>
                <option value="ajuste">Ajustes</option>
              </select>
              <select
                value={histReason}
                onChange={(e) => setHistReason(e.target.value)}
                className="min-h-[38px] bg-white border border-slate-200 rounded-lg px-2.5 text-xs"
              >
                <option value="todos">Todos los motivos</option>
                {REASON_OPTIONS.map((o) => (
                  <option key={o.key} value={o.key}>{o.label}</option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Buscar producto o motivo..."
                value={histSearch}
                onChange={(e) => setHistSearch(e.target.value)}
                className="min-h-[38px] w-44 bg-white border border-slate-200 rounded-lg px-3 text-xs"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={exportHistoryExcel}
                className="min-h-[38px] flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold rounded-lg px-3 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                <span>Exportar Excel</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[38px] flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg px-3 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir</span>
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {historyRows.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
                <History className="w-5 h-5 text-slate-400" />
                <span>No hay ajustes o mermas registrados en este periodo.</span>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                      <th className="text-left font-medium px-5 py-2.5">Fecha</th>
                      <th className="text-left font-medium px-3 py-2.5">Producto</th>
                      <th className="text-left font-medium px-3 py-2.5">Tipo / Motivo</th>
                      <th className="text-right font-medium px-3 py-2.5">Cantidad</th>
                      {canViewCosts && <th className="text-right font-medium px-3 py-2.5">Costo unit.</th>}
                      {canViewCosts && <th className="text-right font-medium px-3 py-2.5">Impacto $</th>}
                      <th className="text-left font-medium px-5 py-2.5">Usuario</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {historyRows.map(({ move, unitCost, impact }) => (
                      <tr key={move.id}>
                        <td className="px-5 py-2.5 text-slate-500 whitespace-nowrap">{formatDateTime(move.createdAt)}</td>
                        <td className="px-3 py-2.5 font-semibold text-slate-900">{move.productName}</td>
                        <td className="px-3 py-2.5">
                          <span className={`font-semibold ${move.type === 'merma' || move.type === 'salida' ? 'text-[#B91C1C]' : move.type === 'entrada' ? 'text-[#0D6E62]' : 'text-slate-700'}`}>
                            {MOVE_TYPE_LABELS[move.type] ?? move.type}
                          </span>
                          <div className="text-[11px] text-slate-500">{move.reason}</div>
                        </td>
                        <td className={`px-3 py-2.5 text-right font-mono tabular-nums font-bold ${move.qty < 0 ? 'text-[#B91C1C]' : 'text-[#0D6E62]'}`}>
                          {move.qty > 0 ? `+${move.qty}` : move.qty}
                        </td>
                        {canViewCosts && (
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                            {money(unitCost)}
                          </td>
                        )}
                        {canViewCosts && (
                          <td className={`px-3 py-2.5 text-right font-mono tabular-nums font-semibold ${impact < 0 ? 'text-[#B91C1C]' : 'text-[#0D6E62]'}`}>
                            {impact > 0 ? `+${money(impact)}` : money(impact)}
                          </td>
                        )}
                        <td className="px-5 py-2.5 text-slate-600 whitespace-nowrap">{move.userName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Update Expiry Date Modal */}
      {expiryDateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleUpdateExpiryDate} className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">Actualizar caducidad</h3>
              <button type="button" onClick={() => setExpiryDateModal(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600 font-semibold">{expiryDateModal.product.name}</div>
            <input
              type="date"
              value={expiryDateModal.date}
              onChange={(e) => setExpiryDateModal({ ...expiryDateModal, date: e.target.value })}
              className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setExpiryDateModal(null)} className="px-4 py-2 text-xs border border-slate-200 rounded-lg cursor-pointer">
                Cancelar
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] text-white rounded-lg cursor-pointer">
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Markdown Promo Modal */}
      {promoModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleCreateQuickPromo} className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">Rematar por caducidad</h3>
              <button type="button" onClick={() => setPromoModal(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600">
              Crea una promoción rápida para <strong>{promoModal.product.name}</strong> y aplícala en Caja POS.
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Descuento (%)</label>
                <input
                  required
                  type="number"
                  min="1"
                  max="90"
                  value={promoModal.pct}
                  onChange={(e) => setPromoModal({ ...promoModal, pct: e.target.value })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Vigencia (días)</label>
                <input
                  required
                  type="number"
                  min="1"
                  max="60"
                  value={promoModal.days}
                  onChange={(e) => setPromoModal({ ...promoModal, days: e.target.value })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPromoModal(null)} className="px-4 py-2 text-xs border border-slate-200 rounded-lg cursor-pointer">
                Cancelar
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] text-white rounded-lg cursor-pointer">
                Crear promoción
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Merma Write-Off Modal (used directly from Caducidades) */}
      {mermaModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleConfirmMerma} className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">Dar baja por caducidad</h3>
              <button type="button" onClick={() => setMermaModal(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600">
              Se descontará de <strong>{mermaModal.product.name}</strong> y quedará registrado en el historial de mermas y Kardex.
              <div className="mt-1 font-mono text-[11px] text-slate-500">
                Stock actual: {mermaModal.product.stock} {UNIT_LABELS[mermaModal.product.unit]}
              </div>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Cantidad a descontar</label>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={Math.max(0.01, mermaModal.product.stock)}
                  value={mermaModal.qty}
                  onChange={(e) => setMermaModal({ ...mermaModal, qty: e.target.value })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Motivo / nota</label>
                <input
                  type="text"
                  maxLength={200}
                  value={mermaModal.reason}
                  onChange={(e) => setMermaModal({ ...mermaModal, reason: e.target.value })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setMermaModal(null)} className="px-4 py-2 text-xs border border-slate-200 rounded-lg cursor-pointer">
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingMerma}
                className="px-4 py-2 text-xs font-semibold bg-[#B91C1C] text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                {savingMerma ? 'Aplicando...' : 'Aplicar baja'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Barcode Scanner Modal */}
      {scannerTarget && (
        <BarcodeScannerModal
          title={scannerTarget === 'codigo' ? 'Escanear nuevo código' : 'Escanear producto para ajustar'}
          onDetected={(code) => {
            const q = code.trim().toLowerCase();
            if (scannerTarget === 'codigo') {
              setCodeInput(code.trim());
            } else {
              const exact = data.products.find(
                (p) => p.active && ((p.barcode && p.barcode.toLowerCase() === q) || p.sku.toLowerCase() === q),
              );
              if (exact) {
                addProductToAdjustment(exact, 'agregar', 'ingreso');
              } else {
                setCodeInput(code.trim());
                setTab('codigos');
                setErrorMsg(`El código "${code}" no existe aún. Puedes darlo de alta o asignarlo aquí.`);
              }
            }
            setScannerTarget(null);
          }}
          onClose={() => setScannerTarget(null)}
        />
      )}
    </div>
  );
}
