import { useMemo, useState } from 'react';
import { useBackTabState } from '../../hooks/useBackStack';
import { ArrowLeftRight, Building2, Camera, Download, Edit2, Plus, Printer, RotateCcw, Search, Trash2, Upload, X } from 'lucide-react';
import {
  CATEGORY_LABELS,
  InventoryMove,
  MoveType,
  PRODUCT_TAX_LABELS,
  Product,
  ProductCategory,
  ProductTaxProfile,
  ProductUnit,
  ProductVariant,
  StoreSnapshot,
  UNIT_LABELS,
} from '../../types';
import { daysUntil, exportCSV, exportExcel, formatDateShort, formatDateTime, formatMoney, roundMoney } from '../../utils/format';
import {
  adjustProductStock,
  batchSaveProducts,
  BranchPriceOverride,
  buildVariantSummary,
  DEFAULT_BRANCH_ID,
  deleteProduct,
  findProductByCode,
  getAvailableStock,
  getProductStockForBranch,
  parseAvailableSerials,
  parseBranchPrices,
  parseProductVariants,
  ProductInput,
  reverseInventoryMove,
  saveProduct,
  serializeAvailableSerials,
  serializeBranchPrices,
  serializeProductVariants,
} from '../../services/posStore';
import { BarcodeScannerModal } from '../BarcodeScannerModal';
import { BranchStockModal } from '../BranchStockModal';
import { Code128Barcode } from '../Code128Barcode';
import { injectPrintPageStyle } from '../../utils/code128';

interface CatalogViewProps {
  storeId: string;
  data: StoreSnapshot;
  rawProducts?: Product[];
  activeBranchId?: string;
  hasMoreProducts?: boolean;
  canViewCosts?: boolean;
  isSupervisor?: boolean;
  onRequestSupervisorAuth?: (proceed: () => void, reason?: string) => void;
  onLoadMoreProducts?: () => Promise<number>;
  onProductFound?: (product: Product) => void;
  onReload: () => Promise<void>;
}

const EMPTY_FORM: ProductInput = {
  name: '',
  sku: '',
  barcode: '',
  category: 'abarrotes',
  subcategory: '',
  brand: '',
  model: '',
  location: '',
  unit: 'pieza',
  packSize: 0,
  taxProfile: 'general',
  iepsRate: 8,
  costPrice: 0,
  salePrice: 0,
  wholesalePrice: 0,
  wholesaleMinQty: 6,
  creditPrice: 0,
  stock: 0,
  minStock: 5,
  variantSummary: '',
  expiryDate: '',
  warrantyMonths: 0,
  trackSerial: false,
  active: true,
};

export function CatalogView({
  storeId,
  data,
  rawProducts,
  activeBranchId = 'matriz',
  hasMoreProducts = false,
  canViewCosts = true,
  isSupervisor = true,
  onRequestSupervisorAuth,
  onLoadMoreProducts,
  onProductFound,
  onReload,
}: CatalogViewProps) {
  const [tab, setTab] = useBackTabState<'productos' | 'kardex' | 'etiquetas'>('productos', 10);
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState<'todas' | ProductCategory>('todas');
  const [filterAlert, setFilterAlert] = useState<'todos' | 'bajo'>('todos');

  const inTransitByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of data.stockTransfers) {
      if (t.status !== 'en_transito') continue;
      const pending = Math.max(0, t.qty - (Number(t.receivedQty) || 0));
      if (pending <= 0) continue;
      map.set(t.productId, (map.get(t.productId) ?? 0) + pending);
    }
    return map;
  }, [data.stockTransfers]);

  const activeBranches = useMemo(
    () => data.branches.filter((b) => b.active),
    [data.branches],
  );
  const defaultBranchId = useMemo(
    () => data.branches.find((b) => b.isDefault)?.id ?? DEFAULT_BRANCH_ID,
    [data.branches],
  );
  const rawProductMap = useMemo(
    () => new Map((rawProducts ?? data.products).map((rp) => [rp.id, rp])),
    [rawProducts, data.products],
  );
  const [stockModalProduct, setStockModalProduct] = useState<Product | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ProductInput>(EMPTY_FORM);
  const [branchPriceDrafts, setBranchPriceDrafts] = useState<
    Record<string, { salePrice: string; wholesalePrice: string; creditPrice: string }>
  >({});
  const [variantDrafts, setVariantDrafts] = useState<ProductVariant[]>([]);
  const [serialDrafts, setSerialDrafts] = useState<string[]>([]);
  const [serialInput, setSerialInput] = useState('');
  const [saving, setSaving] = useState(false);

  const [moveTarget, setMoveTarget] = useState<Product | null>(null);
  const [moveType, setMoveType] = useState<MoveType>('entrada');
  const [moveQty, setMoveQty] = useState('1');
  const [moveInBoxes, setMoveInBoxes] = useState(false);
  const [moveReason, setMoveReason] = useState('');

  const [labelIds, setLabelIds] = useState<string[]>([]);
  const [labelCopies, setLabelCopies] = useState<Record<string, number>>({});
  const labelFormat: 'carta' | 'termica' = data.store?.labelFormat === 'termica' ? 'termica' : 'carta';
  const [showStoreOnLabel, setShowStoreOnLabel] = useState(true);
  const [showSkuOnLabel, setShowSkuOnLabel] = useState(true);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvRows, setCsvRows] = useState<ProductInput[]>([]);
  const [csvMsg, setCsvMsg] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const [kardexProductId, setKardexProductId] = useState('todos');
  const [kardexType, setKardexType] = useState<'todos' | MoveType>('todos');
  const [kardexFrom, setKardexFrom] = useState('');
  const [kardexTo, setKardexTo] = useState('');
  const [kardexSearch, setKardexSearch] = useState('');
  const [reverseTarget, setReverseTarget] = useState<InventoryMove | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseError, setReverseError] = useState<string | null>(null);
  const [kardexNotice, setKardexNotice] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(25);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchingCode, setSearchingCode] = useState(false);
  const [codeLookupMsg, setCodeLookupMsg] = useState<string | null>(null);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.products.filter((p) => {
      if (filterCat !== 'todas' && p.category !== filterCat) return false;
      if (filterAlert === 'bajo' && p.stock > p.minStock) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode ?? '').toLowerCase().includes(q) ||
        (p.brand ?? '').toLowerCase().includes(q) ||
        (p.model ?? '').toLowerCase().includes(q) ||
        (p.subcategory ?? '').toLowerCase().includes(q) ||
        (p.location ?? '').toLowerCase().includes(q) ||
        (p.variantsJson ?? '').toLowerCase().includes(q) ||
        (p.availableSerialsJson ?? '').toLowerCase().includes(q)
      );
    });
  }, [data.products, search, filterCat, filterAlert]);

  const visibleProducts = useMemo(() => filtered.slice(0, visibleLimit), [filtered, visibleLimit]);

  const handleServerCodeLookup = async (rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;
    setSearchingCode(true);
    setCodeLookupMsg(null);
    try {
      const found = await findProductByCode(storeId, code);
      if (found) {
        onProductFound?.(found);
        setSearch(code);
        setCodeLookupMsg(`Producto encontrado en la nube: ${found.name} (${found.sku}).`);
      } else {
        setCodeLookupMsg(`No se encontró ningún producto con código o SKU "${code}".`);
      }
    } finally {
      setSearchingCode(false);
    }
  };

  const handleLoadMore = async () => {
    if (filtered.length > visibleLimit) {
      setVisibleLimit((prev) => prev + 25);
      return;
    }
    if (!hasMoreProducts || !onLoadMoreProducts) return;
    setLoadingMore(true);
    try {
      const added = await onLoadMoreProducts();
      if (added > 0) setVisibleLimit((prev) => prev + added);
    } finally {
      setLoadingMore(false);
    }
  };

  const inventoryKpis = useMemo(() => {
    let totalUnits = 0;
    let totalCostValue = 0;
    let totalSaleValue = 0;
    let lowCount = 0;
    let outCount = 0;
    for (const p of data.products) {
      if (!p.active) continue;
      const qty = Math.max(0, p.stock);
      totalUnits += qty;
      totalCostValue += qty * p.costPrice;
      totalSaleValue += qty * p.salePrice;
      if (p.stock <= 0) outCount += 1;
      else if (p.stock <= p.minStock) lowCount += 1;
    }
    return {
      activeCount: data.products.filter((p) => p.active).length,
      totalUnits: Math.round(totalUnits * 100) / 100,
      totalCostValue,
      totalSaleValue,
      alertCount: lowCount + outCount,
      outCount,
    };
  }, [data.products]);

  const exportInventoryExcel = () => {
    exportExcel(
      `nexo_pos_inventario_${new Date().toISOString().slice(0, 10)}.xlsx`,
      canViewCosts
        ? ['Producto', 'SKU', 'CodigoBarras', 'Categoria', 'Subcategoria', 'Marca', 'Modelo', 'Ubicacion', 'Unidad', 'UnidPorCaja', 'Impuesto', 'StockActual', 'StockMinimo', 'Costo', 'ValorCosto', 'PrecioContado', 'Caducidad']
        : ['Producto', 'SKU', 'CodigoBarras', 'Categoria', 'Subcategoria', 'Marca', 'Modelo', 'Ubicacion', 'Unidad', 'UnidPorCaja', 'Impuesto', 'StockActual', 'StockMinimo', 'PrecioContado', 'Caducidad'],
      filtered.map((p) => [
        p.name,
        p.sku,
        p.barcode ?? '',
        CATEGORY_LABELS[p.category],
        p.subcategory ?? '',
        p.brand ?? '',
        p.model ?? '',
        p.location ?? '',
        UNIT_LABELS[p.unit],
        p.packSize ?? 0,
        p.taxProfile === 'ieps'
          ? `IVA + IEPS ${p.iepsRate ?? 8}%`
          : PRODUCT_TAX_LABELS[p.taxProfile ?? 'general'],
        p.stock,
        p.minStock,
        ...(canViewCosts ? [p.costPrice, Math.max(0, p.stock) * p.costPrice] : []),
        p.salePrice,
        p.expiryDate ?? '',
      ]),
      'Inventario',
    );
  };

  const productMap = useMemo(() => new Map(data.products.map((p) => [p.id, p])), [data.products]);

  const reversedMoveIds = useMemo(() => {
    const s = new Set<string>();
    for (const m of data.inventoryMoves) {
      if (m.reversedMoveId) s.add(m.reversedMoveId);
    }
    return s;
  }, [data.inventoryMoves]);

  const moveDateISO = (raw: unknown): string => {
    if (!raw) return '';
    if (typeof raw === 'object' && raw !== null && 'toDate' in raw && typeof (raw as { toDate: () => Date }).toDate === 'function') {
      return (raw as { toDate: () => Date }).toDate().toISOString().slice(0, 10);
    }
    const d = new Date(raw as string | number);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
  };

  const filteredKardex = useMemo(() => {
    const q = kardexSearch.trim().toLowerCase();
    return data.inventoryMoves.filter((m) => {
      if (kardexProductId !== 'todos' && m.productId !== kardexProductId) return false;
      if (kardexType !== 'todos' && m.type !== kardexType) return false;
      const dStr = moveDateISO(m.createdAt);
      if (kardexFrom && dStr && dStr < kardexFrom) return false;
      if (kardexTo && dStr && dStr > kardexTo) return false;
      if (q) {
        return (
          m.productName.toLowerCase().includes(q) ||
          m.reason.toLowerCase().includes(q) ||
          m.userName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data.inventoryMoves, kardexProductId, kardexType, kardexFrom, kardexTo, kardexSearch]);

  const kardexKpis = useMemo(() => {
    let inValue = 0;
    let outValue = 0;
    for (const m of filteredKardex) {
      const unitCost = m.unitCost ?? productMap.get(m.productId)?.costPrice ?? 0;
      const total = m.totalCost !== undefined ? m.totalCost : m.qty * unitCost;
      if (total > 0) inValue += total;
      else if (total < 0) outValue += Math.abs(total);
    }
    return { count: filteredKardex.length, inValue, outValue };
  }, [filteredKardex, productMap]);

  const exportKardexExcel = () => {
    exportExcel(
      `nexo_pos_kardex_${new Date().toISOString().slice(0, 10)}.xlsx`,
      canViewCosts
        ? ['Fecha', 'Producto', 'Tipo', 'Cantidad', 'Anterior', 'Nuevo', 'CostoUnitario', 'CostoTotal', 'Motivo', 'Usuario', 'Estado']
        : ['Fecha', 'Producto', 'Tipo', 'Cantidad', 'Anterior', 'Nuevo', 'Motivo', 'Usuario', 'Estado'],
      filteredKardex.map((m) => {
        const unitCost = m.unitCost ?? productMap.get(m.productId)?.costPrice ?? 0;
        const totalCost = m.totalCost !== undefined ? m.totalCost : m.qty * unitCost;
        const state = m.isReversal ? 'Reverso' : reversedMoveIds.has(m.id) ? 'Revertido' : 'Vigente';
        return [
          formatDateTime(m.createdAt),
          m.productName,
          m.type,
          m.qty,
          m.previousStock,
          m.newStock,
          ...(canViewCosts ? [unitCost, totalCost] : []),
          m.reason,
          m.userName,
          state,
        ];
      }),
      'Kardex',
    );
  };

  const handleConfirmReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseTarget) return;
    setReverseError(null);
    const prod = rawProducts?.find((p) => p.id === reverseTarget.productId) ?? productMap.get(reverseTarget.productId);
    if (!prod) {
      setReverseError('El producto ya no existe en el catálogo.');
      return;
    }
    setSaving(true);
    try {
      await reverseInventoryMove(storeId, reverseTarget, prod, reverseReason);
      setKardexNotice(`Movimiento de "${reverseTarget.productName}" revertido con un asiento inverso en el Kardex.`);
      setReverseTarget(null);
      setReverseReason('');
      await onReload();
    } catch (err) {
      setReverseError(err instanceof Error ? err.message : 'No se pudo revertir el movimiento.');
    } finally {
      setSaving(false);
    }
  };

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setBranchPriceDrafts({});
    setVariantDrafts([]);
    setSerialDrafts([]);
    setSerialInput('');
    setModalOpen(true);
  };

  const openEdit = (p: Product) => {
    const base = rawProducts?.find((rp) => rp.id === p.id) ?? p;
    setEditingId(base.id);
    setForm({
      name: base.name,
      sku: base.sku,
      barcode: base.barcode ?? '',
      category: base.category,
      subcategory: base.subcategory ?? '',
      brand: base.brand ?? '',
      model: base.model ?? '',
      location: base.location ?? '',
      unit: base.unit,
      packSize: base.packSize ?? 0,
      taxProfile: base.taxProfile ?? 'general',
      iepsRate: base.iepsRate ?? 8,
      costPrice: base.costPrice,
      salePrice: base.salePrice,
      wholesalePrice: base.wholesalePrice ?? 0,
      wholesaleMinQty: base.wholesaleMinQty ?? (base.wholesalePrice && base.wholesalePrice > 0 ? 6 : 0),
      creditPrice: base.creditPrice ?? base.salePrice,
      stock: base.stock,
      branchStocksJson: base.branchStocksJson,
      branchPricesJson: base.branchPricesJson,
      minStock: base.minStock,
      variantSummary: base.variantSummary ?? '',
      expiryDate: base.expiryDate ?? '',
      warrantyMonths: base.warrantyMonths ?? 0,
      trackSerial: Boolean(base.trackSerial),
      active: base.active,
    });
    const parsedPrices = parseBranchPrices(base.branchPricesJson);
    const nextDrafts: Record<string, { salePrice: string; wholesalePrice: string; creditPrice: string }> = {};
    for (const [bId, ov] of Object.entries(parsedPrices)) {
      nextDrafts[bId] = {
        salePrice: ov.salePrice > 0 ? String(ov.salePrice) : '',
        wholesalePrice: ov.wholesalePrice && ov.wholesalePrice > 0 ? String(ov.wholesalePrice) : '',
        creditPrice: ov.creditPrice && ov.creditPrice > 0 ? String(ov.creditPrice) : '',
      };
    }
    setBranchPriceDrafts(nextDrafts);
    setVariantDrafts(parseProductVariants(base.variantsJson));
    setSerialDrafts(parseAvailableSerials(base.availableSerialsJson));
    setSerialInput('');
    setModalOpen(true);
  };

  const executeSaveProduct = async () => {
    setSaving(true);
    try {
      const priceMap: Record<string, BranchPriceOverride> = {};
      for (const [bId, draft] of Object.entries(branchPriceDrafts)) {
        const sp = Number(draft.salePrice);
        if (draft.salePrice.trim() !== '' && Number.isFinite(sp) && sp > 0) {
          const wp = Number(draft.wholesalePrice);
          const cp = Number(draft.creditPrice);
          priceMap[bId] = {
            salePrice: sp,
            ...(draft.wholesalePrice.trim() !== '' && Number.isFinite(wp) && wp > 0 ? { wholesalePrice: wp } : {}),
            ...(draft.creditPrice.trim() !== '' && Number.isFinite(cp) && cp > 0 ? { creditPrice: cp } : {}),
          };
        }
      }
      const branchPricesJson = serializeBranchPrices(priceMap);
      const variantsJson = serializeProductVariants(variantDrafts);
      const parsedCleanVariants = parseProductVariants(variantsJson);
      const nextVariantSummary =
        parsedCleanVariants.length > 0 ? buildVariantSummary(parsedCleanVariants) : form.variantSummary;
      const availableSerialsJson = serializeAvailableSerials(serialDrafts);
      const nextStock =
        !editingId && parsedCleanVariants.length > 0
          ? parsedCleanVariants.reduce((acc, v) => acc + Math.max(0, Number(v.stock) || 0), 0)
          : form.stock;
      const prevProduct = editingId
        ? rawProducts?.find((p) => p.id === editingId) ?? data.products.find((p) => p.id === editingId)
        : undefined;
      await saveProduct(
        storeId,
        {
          ...form,
          stock: nextStock,
          branchPricesJson,
          variantsJson,
          variantSummary: nextVariantSummary,
          availableSerialsJson,
        },
        editingId ?? undefined,
        prevProduct,
      );
      setModalOpen(false);
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    if (editingId && !isSupervisor) {
      const orig = rawProducts?.find((rp) => rp.id === editingId) ?? data.products.find((p) => p.id === editingId);
      if (orig) {
        const priceChanged =
          Math.abs(Number(form.salePrice) - Number(orig.salePrice)) > 0.009 ||
          Math.abs(Number(form.costPrice) - Number(orig.costPrice)) > 0.009 ||
          Math.abs(Number(form.wholesalePrice ?? 0) - Number(orig.wholesalePrice ?? 0)) > 0.009 ||
          Math.abs(Number(form.creditPrice ?? 0) - Number(orig.creditPrice ?? orig.salePrice)) > 0.009;
        if (priceChanged && onRequestSupervisorAuth) {
          onRequestSupervisorAuth(
            () => {
              void executeSaveProduct();
            },
            `Cambio de precios o costo en "${orig.name}". Autoriza con dueño o administrador para guardar.`,
          );
          return;
        }
      }
    }
    await executeSaveProduct();
  };

  const handleAddSerials = () => {
    const tokens = serialInput
      .split(/[,;\n\r]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    if (tokens.length === 0) return;
    setSerialDrafts((prev) => parseAvailableSerials(serializeAvailableSerials([...prev, ...tokens])));
    setSerialInput('');
  };

  const handleMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveTarget) return;
    const rawQty = Number(moveQty) || 0;
    if (rawQty === 0) return;
    const packFactor = moveInBoxes && (moveTarget.packSize ?? 0) > 1 ? moveTarget.packSize! : 1;
    const qty = Math.round(rawQty * packFactor * 100) / 100;
    const boxNote = packFactor > 1 ? ` [${rawQty} caja(s) × ${packFactor}]` : '';
    setSaving(true);
    try {
      await adjustProductStock(storeId, moveTarget, moveType, qty, `${moveReason || `Ajuste manual (${moveType})`}${boxNote}`);
      setMoveTarget(null);
      setMoveQty('1');
      setMoveInBoxes(false);
      setMoveReason('');
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (p: Product) => {
    await deleteProduct(storeId, p.id);
    await onReload();
  };

  const toggleLabel = (id: string) => {
    setLabelIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      setLabelCopies((c) => ({ ...c, [id]: c[id] || 1 }));
      return [...prev, id];
    });
  };

  const setCopies = (id: string, qty: number) => {
    const safe = Math.max(1, Math.min(60, Math.round(qty) || 1));
    setLabelCopies((prev) => ({ ...prev, [id]: safe }));
  };

  const expandedLabels = useMemo(() => {
    const out: { product: Product; copyKey: string }[] = [];
    for (const p of data.products) {
      if (!labelIds.includes(p.id)) continue;
      const copies = Math.max(1, Math.min(60, labelCopies[p.id] || 1));
      for (let i = 0; i < copies; i += 1) {
        out.push({ product: p, copyKey: `${p.id}_${i}` });
      }
    }
    return out;
  }, [data.products, labelIds, labelCopies]);

  const handlePrintLabels = () => {
    if (expandedLabels.length === 0) return;
    if (labelFormat === 'termica') injectPrintPageStyle('58mm auto', '1mm');
    else injectPrintPageStyle('letter portrait', '8mm');
    window.print();
  };

  const downloadCsvTemplate = () => {
    exportCSV(
      'plantilla_productos_nexo_pos.csv',
      ['nombre', 'sku', 'codigo_barras', 'categoria', 'unidad', 'costo', 'precio_contado', 'precio_credito', 'stock', 'stock_minimo', 'variante', 'caducidad', 'marca', 'subcategoria', 'ubicacion', 'unid_por_caja', 'impuesto', 'ieps_pct', 'modelo'],
      [
        ['Arroz Súper Extra 1kg', 'ARR-001', '7501000000011', 'abarrotes', 'kg', 22, 30, 30, 40, 10, '', '2027-06-30', 'Verde Valle', 'Granos', 'Pasillo 1 · Anaquel A', 10, 'iva_0', 0, ''],
        ['Camisa Polo Algodón', 'ROP-010', '7501000000028', 'ropa', 'pieza', 180, 320, 360, 12, 3, 'Talla M / Azul', '', 'Polo', 'Caballeros', 'Rack 3', 0, 'general', 0, ''],
        ['Refrigerador Duplex 22p', 'LBL-002', '7501000000042', 'linea_blanca', 'pieza', 9800, 13490, 15290, 3, 1, 'Acero Inox', '', 'Mabe', 'Refrigeración', 'Piso Venta 1', 0, 'general', 0, 'RMA2255'],
        ['Microondas 1.1 pies', 'ELE-005', '7501000000035', 'electrodomesticos', 'pieza', 1650, 2490, 2890, 4, 1, 'Acero', '', 'LG', 'Cocina', 'Bodega B2', 0, 'general', 0, 'MH1142'],
      ],
    );
  };

  const parseCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if ((ch === ',' || ch === ';') && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const handleCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setCsvMsg(null);
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '').replace(/^\uFEFF/, '');
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length < 2) {
        setCsvRows([]);
        setCsvMsg('El archivo CSV debe incluir encabezados y al menos una fila de producto.');
        return;
      }
      const validCats: ProductCategory[] = ['abarrotes', 'ropa', 'muebles', 'linea_blanca', 'electrodomesticos', 'otros'];
      const validUnits: ProductUnit[] = ['pieza', 'kg', 'g', 'litro', 'paquete', 'caja'];
      const validTaxes: ProductTaxProfile[] = ['general', 'iva_0', 'exento', 'ieps'];
      const parsed: ProductInput[] = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i]);
        const name = (cols[0] ?? '').trim();
        if (!name) continue;
        const catRaw = (cols[3] ?? 'abarrotes').toLowerCase() as ProductCategory;
        const unitRaw = (cols[4] ?? 'pieza').toLowerCase() as ProductUnit;
        const taxRaw = (cols[16] ?? 'general').toLowerCase() as ProductTaxProfile;
        const salePrice = Number(cols[6]) || 0;
        parsed.push({
          name,
          sku: (cols[1] ?? '').trim() || `IMP-${i}`,
          barcode: (cols[2] ?? '').trim(),
          category: validCats.includes(catRaw) ? catRaw : 'otros',
          subcategory: (cols[13] ?? '').trim(),
          brand: (cols[12] ?? '').trim(),
          model: (cols[18] ?? '').trim(),
          location: (cols[14] ?? '').trim(),
          unit: validUnits.includes(unitRaw) ? unitRaw : 'pieza',
          packSize: Math.max(0, Number(cols[15]) || 0),
          taxProfile: validTaxes.includes(taxRaw) ? taxRaw : 'general',
          iepsRate: taxRaw === 'ieps' ? Math.max(0, Number(cols[17]) || 8) : 0,
          costPrice: Number(cols[5]) || 0,
          salePrice,
          wholesalePrice: 0,
          creditPrice: Number(cols[7]) || salePrice,
          stock: Number(cols[8]) || 0,
          minStock: Number(cols[9]) || 5,
          variantSummary: (cols[10] ?? '').trim(),
          expiryDate: (cols[11] ?? '').trim(),
          warrantyMonths: 0,
          trackSerial: catRaw === 'electrodomesticos' || catRaw === 'linea_blanca',
          active: true,
        });
      }
      setCsvRows(parsed);
      setCsvMsg(parsed.length > 0 ? `Listos ${parsed.length} productos para importar.` : 'No se encontraron filas válidas.');
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleConfirmCsvImport = async () => {
    if (csvRows.length === 0) return;
    setImporting(true);
    try {
      const withStock = csvRows.filter((r) => (Number(r.stock) || 0) > 0).length;
      const count = await batchSaveProducts(storeId, csvRows);
      setCsvOpen(false);
      setCsvRows([]);
      setCsvMsg(null);
      setImportNotice(
        withStock > 0
          ? `Se importaron ${count} productos (${withStock} con entrada inicial registrada en Kardex).`
          : `Se importaron ${count} productos correctamente.`,
      );
      await onReload();
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation tabs */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          {([
            ['productos', `Productos (${data.products.length})`],
            ['kardex', 'Kardex'],
            ['etiquetas', 'Etiquetas'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                tab === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 'productos' && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportInventoryExcel}
              className="min-h-[40px] flex items-center gap-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg px-3.5 cursor-pointer"
            >
              <Download className="w-4 h-4 text-[#0D6E62]" />
              <span>Exportar Excel</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCsvRows([]);
                setCsvMsg(null);
                setCsvOpen(true);
              }}
              className="min-h-[40px] flex items-center gap-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg px-3.5 cursor-pointer"
            >
              <Upload className="w-4 h-4 text-[#0D6E62]" />
              <span>Importar CSV</span>
            </button>
            <button
              type="button"
              onClick={openCreate}
              className="min-h-[40px] flex items-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg px-4 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo producto</span>
            </button>
          </div>
        )}
        {tab === 'etiquetas' && (
          <button
            type="button"
            onClick={handlePrintLabels}
            disabled={expandedLabels.length === 0}
            className="min-h-[40px] flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg px-4 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>Imprimir ({expandedLabels.length})</span>
          </button>
        )}
      </div>

      {/* PRODUCTS TAB */}
      {tab === 'productos' && (
        <div className="space-y-4">
          {/* Live Inventory Summary KPIs */}
          <section className={`grid grid-cols-2 ${canViewCosts ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-3`}>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Productos activos</div>
              <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                {inventoryKpis.activeCount}
              </div>
              <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                {inventoryKpis.totalUnits} unidades en stock
              </div>
            </div>
            {canViewCosts && (
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Valor a costo</div>
                <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {money(inventoryKpis.totalCostValue)}
                </div>
              </div>
            )}
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Valor a venta</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#0D6E62] tabular-nums">
                {money(inventoryKpis.totalSaleValue)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setFilterAlert(filterAlert === 'bajo' ? 'todos' : 'bajo')}
              className={`text-left border rounded-xl p-4 cursor-pointer transition-all ${
                filterAlert === 'bajo'
                  ? 'border-[#B45309] bg-amber-50 ring-2 ring-[#B45309]/30'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div className="text-xs text-slate-500">Stock bajo / agotado</div>
              <div className={`mt-1 font-mono text-xl font-bold tabular-nums ${inventoryKpis.alertCount > 0 ? 'text-[#B45309]' : 'text-[#0D6E62]'}`}>
                {inventoryKpis.alertCount}
              </div>
              <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                {inventoryKpis.outCount} agotado(s) · Toca para filtrar
              </div>
            </button>
          </section>
          {importNotice && (
            <div className="text-xs text-[#0D6E62] bg-[#E6F4F2] border border-[#0D6E62]/20 rounded-xl px-4 py-2.5 flex items-center justify-between gap-2">
              <span>{importNotice}</span>
              <button
                type="button"
                onClick={() => setImportNotice(null)}
                className="text-slate-500 hover:text-slate-900 cursor-pointer"
                aria-label="Cerrar aviso"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <div className="flex flex-col md:flex-row gap-3">
            <div className="relative flex-1 flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Buscar por nombre, SKU, código, marca, modelo, subcategoría o anaquel..."
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setCodeLookupMsg(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && search.trim() && filtered.length === 0) {
                      e.preventDefault();
                      void handleServerCodeLookup(search);
                    }
                  }}
                  className="w-full min-h-[40px] bg-white border border-slate-200 rounded-lg pl-9 pr-3 text-sm focus:outline-none focus:border-[#0D6E62]"
                />
              </div>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="min-h-[40px] px-3 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg text-slate-700 flex items-center gap-1.5 text-xs font-medium cursor-pointer shrink-0"
                title="Escanear código de barras"
              >
                <Camera className="w-4 h-4 text-[#0D6E62]" />
                <span className="hidden sm:inline">Escanear</span>
              </button>
            </div>
            <select
              value={filterCat}
              onChange={(e) => setFilterCat(e.target.value as 'todas' | ProductCategory)}
              className="min-h-[40px] bg-white border border-slate-200 rounded-lg px-3 text-xs font-medium text-slate-700"
            >
              <option value="todas">Todas las categorías</option>
              {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <select
              value={filterAlert}
              onChange={(e) => setFilterAlert(e.target.value as 'todos' | 'bajo')}
              className="min-h-[40px] bg-white border border-slate-200 rounded-lg px-3 text-xs font-medium text-slate-700"
            >
              <option value="todos">Todos los estados</option>
              <option value="bajo">Stock bajo o agotado</option>
            </select>
          </div>

          {codeLookupMsg && (
            <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-2">
              <span>{codeLookupMsg}</span>
              <button
                type="button"
                onClick={() => setCodeLookupMsg(null)}
                className="text-slate-500 hover:text-slate-900 cursor-pointer"
                aria-label="Cerrar aviso"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filtered.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-slate-500 space-y-3">
                <div>No hay productos cargados que coincidan con el filtro.</div>
                {search.trim() && (
                  <button
                    type="button"
                    disabled={searchingCode}
                    onClick={() => void handleServerCodeLookup(search)}
                    className="min-h-[38px] px-4 rounded-lg border border-[#0D6E62] text-[#0D6E62] hover:bg-[#E6F4F2] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {searchingCode ? 'Buscando en la nube...' : `Buscar código o SKU "${search.trim()}" en la nube`}
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500">
                      <th className="text-left font-medium px-5 py-2.5">Producto</th>
                      <th className="text-left font-medium px-3 py-2.5">Categoría</th>
                      {canViewCosts && <th className="text-right font-medium px-3 py-2.5">Costo</th>}
                      <th className="text-right font-medium px-3 py-2.5">Contado</th>
                      <th className="text-right font-medium px-3 py-2.5">Crédito</th>
                      <th className="text-right font-medium px-3 py-2.5">Stock</th>
                      <th className="text-right font-medium px-5 py-2.5">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleProducts.map((p) => {
                      const low = p.stock <= p.minStock;
                      const expSoon = p.expiryDate && daysUntil(p.expiryDate) <= 30;
                      const hasBranchPriceOverride = Boolean(parseBranchPrices(p.branchPricesJson)[activeBranchId]);
                      const rawP = rawProductMap.get(p.id) ?? p;
                      const otherBranchStock =
                        activeBranches.length > 1
                          ? roundMoney(
                              activeBranches.reduce((acc, b) => {
                                if (b.id === activeBranchId) return acc;
                                return acc + getProductStockForBranch(rawP, b.id, defaultBranchId);
                              }, 0),
                            )
                          : 0;
                      return (
                        <tr key={p.id} className="hover:bg-slate-50/70">
                          <td className="px-5 py-3">
                            <div className="font-semibold text-slate-900">{p.name}</div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {p.sku}
                              {p.barcode ? ` · ${p.barcode}` : ''}
                              {p.brand ? ` · ${p.brand}` : ''}
                              {p.model ? ` · Mod. ${p.model}` : ''}
                              {p.location ? ` · Ubic. ${p.location}` : ''}
                              {p.variantSummary ? ` · ${p.variantSummary}` : ''}
                              {(() => {
                                const vCount = parseProductVariants(p.variantsJson).length;
                                const sCount = parseAvailableSerials(p.availableSerialsJson).length;
                                return (
                                  <>
                                    {vCount > 0 ? ` · ${vCount} var.` : ''}
                                    {sCount > 0 ? ` · ${sCount} series disp.` : ''}
                                  </>
                                );
                              })()}
                              {(p.packSize ?? 0) > 1 ? ` · 1 caja = ${p.packSize} ${UNIT_LABELS[p.unit]}` : ''}
                              {p.taxProfile && p.taxProfile !== 'general'
                                ? ` · ${p.taxProfile === 'ieps' ? `IEPS ${p.iepsRate ?? 8}%` : PRODUCT_TAX_LABELS[p.taxProfile]}`
                                : ''}
                              {p.warrantyMonths ? ` · Gar. ${p.warrantyMonths}m` : ''}
                              {expSoon ? (
                                <span className="text-[#B91C1C] font-semibold"> · Cad. {formatDateShort(p.expiryDate)}</span>
                              ) : p.expiryDate ? ` · Cad. ${formatDateShort(p.expiryDate)}` : ''}
                            </div>
                            <div className={`md:hidden mt-1 text-[11px] font-mono font-semibold tabular-nums ${p.stock <= 0 ? 'text-[#B91C1C]' : low ? 'text-[#B45309]' : 'text-[#0D6E62]'}`}>
                              Stock: {p.stock} {UNIT_LABELS[p.unit]}
                              {(p.reservedStock ?? 0) > 0 ? ` (Ap: ${p.reservedStock} · Disp: ${getAvailableStock(p)})` : ''}
                              {(inTransitByProduct.get(p.id) ?? 0) > 0 ? ` · En tránsito: ${inTransitByProduct.get(p.id)}` : ''}
                              {' · '}{money(p.salePrice)}
                              {activeBranches.length > 1 && p.stock <= 0 && otherBranchStock > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setStockModalProduct(rawP)}
                                  className="ml-2 text-[#0D6E62] underline decoration-dotted cursor-pointer font-semibold"
                                >
                                  Otras suc: {otherBranchStock}
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-xs text-slate-600 whitespace-nowrap">
                            <div>{CATEGORY_LABELS[p.category]}</div>
                            {p.subcategory && (
                              <div className="text-[11px] text-slate-400 truncate max-w-[140px]">{p.subcategory}</div>
                            )}
                          </td>
                          {canViewCosts && (
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                              {money(p.costPrice)}
                            </td>
                          )}
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-xs font-semibold text-slate-900 whitespace-nowrap">
                            <div>{money(p.salePrice)}</div>
                            {hasBranchPriceOverride && (
                              <div className="text-[10px] font-sans font-semibold text-[#0D6E62]">
                                Precio sucursal
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                            {p.creditPrice ? money(p.creditPrice) : '—'}
                          </td>
                          <td className={`px-3 py-3 text-right font-mono tabular-nums text-xs font-semibold whitespace-nowrap ${p.stock <= 0 ? 'text-[#B91C1C]' : low ? 'text-[#B45309]' : 'text-slate-900'}`}>
                            <div>{p.stock} {UNIT_LABELS[p.unit]}</div>
                            {(p.reservedStock ?? 0) > 0 && (
                              <div className="text-[10px] font-normal text-[#B45309]">
                                Ap: {p.reservedStock} · Disp: {getAvailableStock(p)}
                              </div>
                            )}
                            {(inTransitByProduct.get(p.id) ?? 0) > 0 && (
                              <div className="text-[10px] font-normal text-amber-700">
                                En tránsito: {inTransitByProduct.get(p.id)}
                              </div>
                            )}
                            {activeBranches.length > 1 && p.stock <= 0 && otherBranchStock > 0 && (
                              <button
                                type="button"
                                onClick={() => setStockModalProduct(rawP)}
                                className="mt-0.5 text-[10px] font-semibold text-[#0D6E62] hover:underline cursor-pointer"
                              >
                                Otras suc.: {otherBranchStock} {UNIT_LABELS[p.unit]}
                              </button>
                            )}
                            {(p.packSize ?? 0) > 1 && p.stock > 0 && (
                              <div className="text-[10px] font-normal text-slate-400">
                                {(p.stock / p.packSize!).toFixed(1)} cajas
                              </div>
                            )}
                          </td>
                          <td className="px-5 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {activeBranches.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => setStockModalProduct(rawP)}
                                  className="p-1.5 rounded-lg text-slate-500 hover:bg-[#E6F4F2] hover:text-[#0D6E62] cursor-pointer"
                                  title="Ver existencia por sucursal (solo lectura)"
                                >
                                  <Building2 className="w-4 h-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setMoveTarget(p);
                                  setMoveInBoxes(false);
                                }}
                                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-[#0D6E62] cursor-pointer"
                                title="Ajustar inventario"
                              >
                                <ArrowLeftRight className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEdit(p)}
                                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                                title="Editar"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDelete(p)}
                                className="p-1.5 rounded-lg text-slate-400 hover:bg-red-50 hover:text-[#B91C1C] cursor-pointer"
                                title="Eliminar"
                              >
                                <Trash2 className="w-4 h-4" />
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
            {(filtered.length > 0 || hasMoreProducts) && (
              <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/60 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
                <span>
                  Mostrando <strong className="text-slate-800">{visibleProducts.length}</strong> de{' '}
                  <strong className="text-slate-800">{filtered.length}</strong> productos cargados
                  {hasMoreProducts ? ' (hay más en la nube)' : ''}
                </span>
                {(filtered.length > visibleLimit || hasMoreProducts) && (
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => void handleLoadMore()}
                    className="min-h-[36px] px-4 rounded-lg bg-white border border-slate-200 hover:border-[#0D6E62] hover:text-[#0D6E62] text-slate-700 font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {loadingMore
                      ? 'Cargando productos...'
                      : filtered.length > visibleLimit
                        ? `Mostrar 25 más (${filtered.length - visibleLimit} restantes)`
                        : 'Cargar más productos (+25)'}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* KARDEX TAB */}
      {tab === 'kardex' && (
        <div className="space-y-4">
          {kardexNotice && (
            <div className="text-xs text-[#0D6E62] bg-[#E6F4F2] border border-[#0D6E62]/20 rounded-xl px-4 py-2.5 flex items-center justify-between gap-2">
              <span>{kardexNotice}</span>
              <button
                type="button"
                onClick={() => setKardexNotice(null)}
                className="text-slate-500 hover:text-slate-900 cursor-pointer"
                aria-label="Cerrar aviso"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Kardex KPIs */}
          <section className={`grid grid-cols-1 ${canViewCosts ? 'sm:grid-cols-3' : 'sm:grid-cols-1'} gap-3`}>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Movimientos (filtrados)</div>
              <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                {kardexKpis.count}
              </div>
              <div className="text-[11px] text-slate-500">Historial inmutable solo lectura</div>
            </div>
            {canViewCosts && (
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Valor de entradas</div>
                <div className="mt-1 font-mono text-xl font-bold text-[#0D6E62] tabular-nums">
                  {money(kardexKpis.inValue)}
                </div>
              </div>
            )}
            {canViewCosts && (
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Valor de salidas / mermas</div>
                <div className="mt-1 font-mono text-xl font-bold text-[#B91C1C] tabular-nums">
                  {money(kardexKpis.outValue)}
                </div>
              </div>
            )}
          </section>

          {/* Kardex Filters */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
              <select
                value={kardexProductId}
                onChange={(e) => setKardexProductId(e.target.value)}
                className="min-h-[38px] bg-white border border-slate-200 rounded-lg px-2.5 text-slate-700"
              >
                <option value="todos">Todos los productos</option>
                {data.products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              <select
                value={kardexType}
                onChange={(e) => setKardexType(e.target.value as 'todos' | MoveType)}
                className="min-h-[38px] bg-white border border-slate-200 rounded-lg px-2.5 text-slate-700"
              >
                <option value="todos">Todos los tipos</option>
                <option value="entrada">Entrada</option>
                <option value="compra">Compra</option>
                <option value="venta">Venta</option>
                <option value="salida">Salida</option>
                <option value="ajuste">Ajuste / Reserva</option>
                <option value="merma">Merma</option>
                <option value="devolucion">Devolución</option>
              </select>
              <input
                type="date"
                value={kardexFrom}
                onChange={(e) => setKardexFrom(e.target.value)}
                aria-label="Desde fecha"
                className="min-h-[38px] bg-white border border-slate-200 rounded-lg px-2.5 text-slate-700"
              />
              <input
                type="date"
                value={kardexTo}
                onChange={(e) => setKardexTo(e.target.value)}
                aria-label="Hasta fecha"
                className="min-h-[38px] bg-white border border-slate-200 rounded-lg px-2.5 text-slate-700"
              />
              <input
                type="text"
                placeholder="Buscar motivo o usuario..."
                value={kardexSearch}
                onChange={(e) => setKardexSearch(e.target.value)}
                className="min-h-[38px] bg-white border border-slate-200 rounded-lg px-2.5 text-slate-700"
              />
              <button
                type="button"
                onClick={exportKardexExcel}
                disabled={filteredKardex.length === 0}
                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 font-semibold rounded-lg px-3 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                <span>Exportar Excel</span>
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredKardex.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-slate-500">
                No hay movimientos de inventario que coincidan con el filtro.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500">
                      <th className="text-left font-medium px-4 py-2.5">Fecha</th>
                      <th className="text-left font-medium px-3 py-2.5">Producto</th>
                      <th className="text-left font-medium px-3 py-2.5">Tipo</th>
                      <th className="text-right font-medium px-3 py-2.5">Cant.</th>
                      <th className="text-right font-medium px-3 py-2.5">Ant. → Nuevo</th>
                      {canViewCosts && <th className="text-right font-medium px-3 py-2.5">Costo unit.</th>}
                      {canViewCosts && <th className="text-right font-medium px-3 py-2.5">Costo total</th>}
                      <th className="text-left font-medium px-3 py-2.5">Motivo / Usuario</th>
                      <th className="text-right font-medium px-4 py-2.5">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredKardex.map((m) => {
                      const isReversed = reversedMoveIds.has(m.id);
                      const canReverse = !m.isReversal && !isReversed && Math.abs(Number(m.qty) || 0) >= 0.0001;
                      const unitCost = m.unitCost ?? productMap.get(m.productId)?.costPrice ?? 0;
                      const totalCost = m.totalCost !== undefined ? m.totalCost : m.qty * unitCost;
                      return (
                        <tr key={m.id} className={isReversed ? 'opacity-65 bg-slate-50/40' : 'hover:bg-slate-50/70'}>
                          <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{formatDateTime(m.createdAt)}</td>
                          <td className="px-3 py-3 font-medium text-slate-900">{m.productName}</td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span className="capitalize text-slate-700">{m.type}</span>
                            {m.isReversal && (
                              <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded bg-amber-100 text-[#B45309] text-[10px] font-semibold">
                                Reverso
                              </span>
                            )}
                            {isReversed && (
                              <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 text-[10px] font-semibold">
                                Revertido
                              </span>
                            )}
                          </td>
                          <td className={`px-3 py-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${m.qty > 0 ? 'text-[#0D6E62]' : m.qty < 0 ? 'text-[#B91C1C]' : 'text-slate-500'}`}>
                            {m.qty > 0 ? `+${m.qty}` : m.qty}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {m.previousStock} → <strong className="text-slate-900">{m.newStock}</strong>
                          </td>
                          {canViewCosts && (
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {money(unitCost)}
                            </td>
                          )}
                          {canViewCosts && (
                            <td className={`px-3 py-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${totalCost > 0 ? 'text-[#0D6E62]' : totalCost < 0 ? 'text-[#B91C1C]' : 'text-slate-500'}`}>
                              {totalCost > 0 ? `+${money(totalCost)}` : money(totalCost)}
                            </td>
                          )}
                          <td className="px-3 py-3 text-slate-600">
                            <div>{m.reason}</div>
                            <div className="text-[10px] text-slate-400">{m.userName}{m.branchName ? ` · ${m.branchName}` : ''}</div>
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            {canReverse ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setReverseTarget(m);
                                  setReverseReason('');
                                  setReverseError(null);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-amber-50 hover:border-amber-200 text-slate-700 hover:text-[#B45309] text-[11px] font-semibold cursor-pointer"
                                title="Generar movimiento inverso (no borra historial)"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Revertir</span>
                              </button>
                            ) : (
                              <span className="text-[10px] text-slate-400">—</span>
                            )}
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

      {/* LABELS TAB */}
      {tab === 'etiquetas' && (
        <div className="space-y-4">
          <div className="no-print bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Etiquetas de precio y código de barras (Code 128)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Selecciona productos y ajusta cuántas copias necesitas imprimir. Los códigos son reales y escaneables.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-h-[32px] px-2.5 flex items-center gap-1.5 bg-slate-100 border border-slate-200 rounded-lg text-[11px] font-medium text-slate-600">
                  <span>Formato:</span>
                  <span className="font-semibold text-slate-900">
                    {labelFormat === 'termica' ? 'Térmica 58 mm' : 'Carta (3 col.)'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const allIds = data.products.filter((p) => p.active).map((p) => p.id);
                    setLabelIds(allIds);
                    setLabelCopies((prev) => {
                      const next = { ...prev };
                      for (const id of allIds) next[id] = next[id] || 1;
                      return next;
                    });
                  }}
                  className="min-h-[32px] px-2.5 border border-slate-200 hover:bg-slate-50 rounded-lg text-[11px] font-medium text-slate-700 cursor-pointer"
                >
                  Seleccionar todos
                </button>
                {labelIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setLabelIds([])}
                    className="min-h-[32px] px-2.5 border border-slate-200 hover:bg-slate-50 rounded-lg text-[11px] font-medium text-slate-500 cursor-pointer"
                  >
                    Limpiar
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 pt-2 border-t border-slate-100">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showStoreOnLabel}
                  onChange={(e) => setShowStoreOnLabel(e.target.checked)}
                  className="accent-[#0D6E62]"
                />
                <span>Mostrar nombre de tienda</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showSkuOnLabel}
                  onChange={(e) => setShowSkuOnLabel(e.target.checked)}
                  className="accent-[#0D6E62]"
                />
                <span>Mostrar SKU</span>
              </label>
            </div>

            <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto pt-1">
              {data.products.map((p) => {
                const selected = labelIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => toggleLabel(p.id)}
                    className={`px-3 py-1.5 text-xs rounded-lg border cursor-pointer ${
                      selected
                        ? 'border-[#0D6E62] bg-[#E6F4F2] text-[#0D6E62] font-semibold'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>

            {labelIds.length > 0 && (
              <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {data.products
                  .filter((p) => labelIds.includes(p.id))
                  .map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs"
                    >
                      <span className="truncate font-medium text-slate-800">{p.name}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[11px] text-slate-500">Copias:</span>
                        <input
                          type="number"
                          min={1}
                          max={60}
                          value={labelCopies[p.id] || 1}
                          onChange={(e) => setCopies(p.id, Number(e.target.value))}
                          className="w-14 min-h-[30px] border border-slate-200 rounded-md px-2 text-center font-mono text-xs bg-white"
                        />
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {expandedLabels.length > 0 && (
            <div
              className={
                labelFormat === 'termica'
                  ? 'labels-sheet-termica max-w-[230px] mx-auto space-y-3'
                  : 'labels-sheet-carta grid grid-cols-2 sm:grid-cols-3 gap-3'
              }
            >
              {expandedLabels.map(({ product: p, copyKey }) => {
                const code = (p.barcode || p.sku || p.id).trim();
                return (
                  <div
                    key={copyKey}
                    className="label-card-print bg-white border border-slate-300 rounded-lg p-3 text-center flex flex-col justify-between gap-1"
                  >
                    {showStoreOnLabel && data.store?.name && (
                      <div className="text-[9px] uppercase tracking-wider text-slate-500 truncate">
                        {data.store.name}
                      </div>
                    )}
                    <div className="text-[11px] font-semibold text-slate-900 leading-tight line-clamp-2">
                      {p.name}
                    </div>
                    <div className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                      {money(p.salePrice)}
                    </div>
                    <div className="mt-0.5 px-1">
                      <Code128Barcode value={code} height={labelFormat === 'termica' ? 34 : 30} />
                    </div>
                    <div className="font-mono text-[9.5px] text-slate-600 tracking-wide truncate">
                      {code}
                      {showSkuOnLabel && p.barcode && p.sku && p.sku !== p.barcode ? ` · ${p.sku}` : ''}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* PRODUCT MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleSave} className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                {editingId ? 'Editar producto' : 'Registrar producto'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">Nombre del producto *</label>
                <input
                  required
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">SKU / Clave interna *</label>
                <input
                  required
                  type="text"
                  value={form.sku}
                  onChange={(e) => setForm({ ...form, sku: e.target.value })}
                  placeholder="EJ. ABA-010"
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Código de barras</label>
                <input
                  type="text"
                  value={form.barcode}
                  onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Giro / Categoría</label>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value as ProductCategory })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white"
                >
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Subcategoría</label>
                <input
                  type="text"
                  value={form.subcategory ?? ''}
                  onChange={(e) => setForm({ ...form, subcategory: e.target.value })}
                  placeholder="Ej. Bebidas, Playeras, Línea blanca"
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Marca</label>
                <input
                  type="text"
                  value={form.brand ?? ''}
                  onChange={(e) => setForm({ ...form, brand: e.target.value })}
                  placeholder="Ej. La Costeña, Samsung, Levi's"
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Modelo (opcional)</label>
                <input
                  type="text"
                  value={form.model ?? ''}
                  onChange={(e) => setForm({ ...form, model: e.target.value })}
                  placeholder="Ej. RMA2255, MH1142"
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Ubicación en anaquel / pasillo</label>
                <input
                  type="text"
                  value={form.location ?? ''}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  placeholder="Ej. Pasillo 2 · Anaquel B"
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Unidad de venta</label>
                <select
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value as ProductUnit })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white"
                >
                  <option value="pieza">Pieza</option>
                  <option value="kg">Kilogramo (granel)</option>
                  <option value="g">Gramo</option>
                  <option value="litro">Litro</option>
                  <option value="paquete">Paquete</option>
                  <option value="caja">Caja</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Piezas por caja (conversión)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  placeholder="Ej. 12 (0 = no aplica)"
                  value={form.packSize ?? 0}
                  onChange={(e) => setForm({ ...form, packSize: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Impuesto del producto</label>
                <select
                  value={form.taxProfile ?? 'general'}
                  onChange={(e) => setForm({ ...form, taxProfile: e.target.value as ProductTaxProfile })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white"
                >
                  <option value="general">IVA general ({data.store?.taxRate ?? 16}%)</option>
                  <option value="iva_0">Tasa 0% (IVA 0%)</option>
                  <option value="exento">Exento de IVA</option>
                  <option value="ieps">IVA + IEPS</option>
                </select>
              </div>
              {form.taxProfile === 'ieps' && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Tasa IEPS (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="200"
                    step="0.5"
                    value={form.iepsRate ?? 8}
                    onChange={(e) => setForm({ ...form, iepsRate: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                  />
                </div>
              )}
              {canViewCosts && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Precio de costo</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.costPrice}
                    onChange={(e) => setForm({ ...form, costPrice: Number(e.target.value) })}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Precio contado *</label>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.salePrice}
                  onChange={(e) => setForm({ ...form, salePrice: Number(e.target.value) })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Precio mayoreo</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.wholesalePrice}
                  onChange={(e) => setForm({ ...form, wholesalePrice: Number(e.target.value) })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Mín. mayoreo (unid.)</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  placeholder="6"
                  value={form.wholesaleMinQty ?? 0}
                  onChange={(e) => setForm({ ...form, wholesaleMinQty: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Precio crédito</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.creditPrice}
                  onChange={(e) => setForm({ ...form, creditPrice: Number(e.target.value) })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
              {data.branches.length > 1 && (
                <div className="sm:col-span-2 bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">
                      Precios diferenciados por sucursal (opcional)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Deja vacío para usar el precio general en esa sucursal.
                    </div>
                  </div>
                  <div className="space-y-2">
                    {data.branches.map((b) => {
                      const draft = branchPriceDrafts[b.id] ?? {
                        salePrice: '',
                        wholesalePrice: '',
                        creditPrice: '',
                      };
                      const updateDraft = (patch: Partial<typeof draft>) =>
                        setBranchPriceDrafts((prev) => ({
                          ...prev,
                          [b.id]: { ...draft, ...patch },
                        }));
                      return (
                        <div
                          key={b.id}
                          className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white border border-slate-200 rounded-lg p-2.5"
                        >
                          <div className="sm:col-span-4 text-xs font-semibold text-slate-800 truncate">
                            {b.name}
                            {!b.active && (
                              <span className="text-[10px] font-normal text-slate-400"> (inactiva)</span>
                            )}
                          </div>
                          <div className="sm:col-span-8 grid grid-cols-3 gap-2">
                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">Contado $</label>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                placeholder="General"
                                value={draft.salePrice}
                                onChange={(e) => updateDraft({ salePrice: e.target.value })}
                                className="w-full min-h-[32px] border border-slate-200 rounded-md px-2 font-mono text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">Mayoreo $</label>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                placeholder="General"
                                value={draft.wholesalePrice}
                                onChange={(e) => updateDraft({ wholesalePrice: e.target.value })}
                                className="w-full min-h-[32px] border border-slate-200 rounded-md px-2 font-mono text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">Crédito $</label>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                placeholder="General"
                                value={draft.creditPrice}
                                onChange={(e) => updateDraft({ creditPrice: e.target.value })}
                                className="w-full min-h-[32px] border border-slate-200 rounded-md px-2 font-mono text-xs"
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {editingId ? 'Existencia actual (solo lectura)' : 'Stock inicial'}
                </label>
                {editingId ? (() => {
                  const activeProd = productMap.get(editingId);
                  const phys = activeProd?.stock ?? form.stock;
                  const res = Number(activeProd?.reservedStock) || 0;
                  const avail = getAvailableStock({ stock: phys, reservedStock: res });
                  return (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          disabled
                          value={phys}
                          className="w-full min-h-[40px] border border-slate-200 bg-slate-100 text-slate-600 rounded-lg px-3 font-mono cursor-not-allowed"
                        />
                        {activeProd && (
                          <button
                            type="button"
                            onClick={() => {
                              setModalOpen(false);
                              setMoveTarget(activeProd);
                              setMoveInBoxes(false);
                            }}
                            className="min-h-[40px] px-3 shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-[#0D6E62]/30 bg-[#E6F4F2] text-[#0D6E62] text-xs font-semibold hover:bg-[#d6ede9] cursor-pointer"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                            <span>Ajustar stock</span>
                          </button>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {res > 0
                          ? `Apartado: ${res} · Disponible: ${avail}. Para cambiar existencias usa "Ajustar stock" (Kardex).`
                          : 'Por auditoría, las existencias solo se modifican mediante movimientos de Kardex.'}
                      </div>
                    </div>
                  );
                })() : (
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.stock}
                    onChange={(e) => setForm({ ...form, stock: Number(e.target.value) })}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                  />
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Stock mínimo (alerta)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.minStock}
                  onChange={(e) => setForm({ ...form, minStock: Number(e.target.value) })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Variantes / Detalles (tallas, colores, medidas)
                </label>
                <input
                  type="text"
                  value={form.variantSummary}
                  onChange={(e) => setForm({ ...form, variantSummary: e.target.value })}
                  placeholder="Ej. Tallas CH/M/G · Azul marino"
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
                />
              </div>
              {(form.category === 'ropa' || variantDrafts.length > 0) && (
                <div className="sm:col-span-2 bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-slate-800">
                        Variantes estructuradas (Ropa: talla, color y stock)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {editingId
                          ? (() => {
                              const sumV = variantDrafts.reduce((acc, v) => acc + Math.max(0, Number(v.stock) || 0), 0);
                              const phys = productMap.get(editingId)?.stock ?? form.stock;
                              return sumV === phys
                                ? `Suma de variantes: ${sumV} (coincide con stock físico ${phys})`
                                : `Suma de variantes: ${sumV} · Stock físico actual: ${phys}`;
                            })()
                          : `El stock inicial se calculará sumando las variantes (${variantDrafts.reduce((acc, v) => acc + Math.max(0, Number(v.stock) || 0), 0)} pzas)`}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setVariantDrafts((prev) => [...prev, { size: '', color: '', stock: 0, sku: '' }])
                      }
                      className="min-h-[32px] px-3 rounded-lg bg-white border border-slate-200 hover:border-[#0D6E62] hover:text-[#0D6E62] text-xs font-semibold cursor-pointer inline-flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Agregar variante
                    </button>
                  </div>
                  {variantDrafts.length === 0 ? (
                    <div className="text-[11px] text-slate-500">
                      Opcional: agrega tallas y colores para descontar inventario exacto por variante en Caja POS.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                      {variantDrafts.map((v, idx) => (
                        <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                          <input
                            type="text"
                            placeholder="Talla"
                            value={v.size}
                            onChange={(e) =>
                              setVariantDrafts((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, size: e.target.value } : row)),
                              )
                            }
                            className="col-span-3 min-h-[34px] bg-white border border-slate-200 rounded-lg px-2 text-xs"
                          />
                          <input
                            type="text"
                            placeholder="Color"
                            value={v.color}
                            onChange={(e) =>
                              setVariantDrafts((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, color: e.target.value } : row)),
                              )
                            }
                            className="col-span-3 min-h-[34px] bg-white border border-slate-200 rounded-lg px-2 text-xs"
                          />
                          <input
                            type="number"
                            min="0"
                            step="1"
                            placeholder="Stock"
                            value={v.stock}
                            onChange={(e) =>
                              setVariantDrafts((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, stock: Math.max(0, Number(e.target.value) || 0) } : row,
                                ),
                              )
                            }
                            className="col-span-2 min-h-[34px] bg-white border border-slate-200 rounded-lg px-2 text-xs font-mono"
                          />
                          <input
                            type="text"
                            placeholder="SKU opc."
                            value={v.sku ?? ''}
                            onChange={(e) =>
                              setVariantDrafts((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, sku: e.target.value } : row)),
                              )
                            }
                            className="col-span-3 min-h-[34px] bg-white border border-slate-200 rounded-lg px-2 text-xs font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => setVariantDrafts((prev) => prev.filter((_, i) => i !== idx))}
                            className="col-span-1 h-8 flex items-center justify-center text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                            aria-label="Eliminar variante"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Caducidad (abarrotes)</label>
                <input
                  type="date"
                  value={form.expiryDate}
                  onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Garantía (meses)</label>
                <input
                  type="number"
                  min="0"
                  value={form.warrantyMonths}
                  onChange={(e) => setForm({ ...form, warrantyMonths: Number(e.target.value) })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
              <div className="sm:col-span-2 space-y-2.5">
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(form.trackSerial)}
                    onChange={(e) => setForm({ ...form, trackSerial: e.target.checked })}
                    className="accent-[#0D6E62]"
                  />
                  <span>Solicitar número de serie al vender (línea blanca / electrodomésticos / muebles)</span>
                </label>
                {(form.trackSerial ||
                  form.category === 'linea_blanca' ||
                  form.category === 'electrodomesticos' ||
                  serialDrafts.length > 0) && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-800">
                          Números de serie disponibles
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Pega una o varias series separadas por coma. Se eliminan automáticamente al venderse en Caja POS.
                        </div>
                      </div>
                      <span className="text-[11px] font-mono font-semibold text-[#0D6E62] whitespace-nowrap">
                        {serialDrafts.length} disp.
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Ej. SN-001, SN-002, SN-003"
                        value={serialInput}
                        onChange={(e) => setSerialInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddSerials();
                          }
                        }}
                        className="flex-1 min-h-[36px] bg-white border border-slate-200 rounded-lg px-2.5 text-xs font-mono"
                      />
                      <button
                        type="button"
                        onClick={handleAddSerials}
                        className="min-h-[36px] px-3 rounded-lg bg-white border border-slate-200 hover:border-[#0D6E62] hover:text-[#0D6E62] text-xs font-semibold cursor-pointer"
                      >
                        Agregar
                      </button>
                    </div>
                    {serialDrafts.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                        {serialDrafts.map((sn) => (
                          <span
                            key={sn}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white border border-slate-200 text-[11px] font-mono text-slate-700"
                          >
                            {sn}
                            <button
                              type="button"
                              onClick={() => setSerialDrafts((prev) => prev.filter((x) => x !== sn))}
                              className="text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                              aria-label={`Quitar serie ${sn}`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex justify-end gap-2.5 bg-slate-50">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg cursor-pointer">
                Cancelar
              </button>
              <button type="submit" disabled={saving} className="px-5 py-2 text-xs font-semibold bg-[#0D6E62] hover:bg-[#0A584E] text-white rounded-lg cursor-pointer disabled:opacity-50">
                {saving ? 'Guardando...' : 'Guardar producto'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ADJUST STOCK MODAL */}
      {moveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleMove} className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-6 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900">Movimiento de inventario</h3>
            <div className="text-xs text-slate-600">
              <strong>{moveTarget.name}</strong> · Stock actual: <span className="font-mono">{moveTarget.stock}</span>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Tipo de movimiento</label>
              <select
                value={moveType}
                onChange={(e) => setMoveType(e.target.value as MoveType)}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm bg-white"
              >
                <option value="entrada">Entrada (+)</option>
                <option value="salida">Salida (-)</option>
                <option value="merma">Merma / Caducado (-)</option>
                <option value="devolucion">Devolución (+)</option>
                <option value="ajuste">Ajuste (+/-)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                {moveInBoxes && (moveTarget.packSize ?? 0) > 1
                  ? `Cantidad en cajas (1 caja = ${moveTarget.packSize} ${UNIT_LABELS[moveTarget.unit]})`
                  : `Cantidad (${UNIT_LABELS[moveTarget.unit]})`}
              </label>
              <input
                required
                type="number"
                step="0.01"
                value={moveQty}
                onChange={(e) => setMoveQty(e.target.value)}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-sm"
              />
              {(moveTarget.packSize ?? 0) > 1 && (
                <label className="mt-2 flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={moveInBoxes}
                    onChange={(e) => setMoveInBoxes(e.target.checked)}
                    className="accent-[#0D6E62]"
                  />
                  <span>
                    Capturar por caja ({moveTarget.packSize} {UNIT_LABELS[moveTarget.unit]} c/u · total{' '}
                    <span className="font-mono font-semibold">
                      {Math.round((Number(moveQty) || 0) * (moveInBoxes ? moveTarget.packSize! : 1) * 100) / 100}
                    </span>{' '}
                    {UNIT_LABELS[moveTarget.unit]})
                  </span>
                </label>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Motivo</label>
              <input
                required
                type="text"
                placeholder="Ej. Conteo físico, daño, surtido..."
                value={moveReason}
                onChange={(e) => setMoveReason(e.target.value)}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setMoveTarget(null)} className="px-4 py-2 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg cursor-pointer">
                Cancelar
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] text-white rounded-lg cursor-pointer disabled:opacity-50">
                Aplicar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* REVERSE KARDEX MOVE MODAL */}
      {reverseTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleConfirmReverse} className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900">
              Revertir movimiento (asiento inverso)
            </h3>
            <div className="text-xs text-slate-600 space-y-1 bg-slate-50 border border-slate-200 rounded-xl p-3">
              <div><strong>{reverseTarget.productName}</strong> · <span className="capitalize">{reverseTarget.type}</span></div>
              <div>
                Cantidad original:{' '}
                <span className="font-mono font-semibold">
                  {reverseTarget.qty > 0 ? `+${reverseTarget.qty}` : reverseTarget.qty}
                </span>{' '}
                → Se registrará un ajuste inverso de{' '}
                <span className="font-mono font-semibold text-[#B45309]">
                  {-reverseTarget.qty > 0 ? `+${-reverseTarget.qty}` : -reverseTarget.qty}
                </span>
              </div>
              <div className="text-slate-500">El registro original no se borra ni se edita para conservar la auditoría del Kardex.</div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Motivo del reverso *</label>
              <input
                required
                type="text"
                placeholder="Ej. Error de captura en cantidad, entrada duplicada..."
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm"
              />
            </div>
            {reverseError && <div className="text-xs text-[#B91C1C] font-medium">{reverseError}</div>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReverseTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold bg-[#B45309] hover:bg-amber-800 text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Revirtiendo...' : 'Confirmar reverso'}
              </button>
            </div>
          </form>
        </div>
      )}

      {scannerOpen && (
        <BarcodeScannerModal
          title="Buscar producto por código"
          onDetected={(code) => {
            setSearch(code);
            setScannerOpen(false);
            const q = code.trim().toLowerCase();
            const localMatch = data.products.some(
              (p) => (p.barcode && p.barcode.toLowerCase() === q) || p.sku.toLowerCase() === q,
            );
            if (!localMatch) {
              void handleServerCodeLookup(code);
            }
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}

      {csvOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">Importar productos por CSV</h3>
                <p className="text-xs text-slate-500">Carga decenas de productos desde Excel o Google Sheets en segundos.</p>
              </div>
              <button
                type="button"
                onClick={() => setCsvOpen(false)}
                className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs">
                <span className="text-slate-600">Descarga la plantilla para respetar el orden de columnas.</span>
                <button
                  type="button"
                  onClick={downloadCsvTemplate}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg font-semibold text-slate-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                  <span>Plantilla CSV</span>
                </button>
              </div>

              <label className="block border-2 border-dashed border-slate-200 rounded-xl p-5 text-center cursor-pointer hover:border-[#0D6E62]/50">
                <Upload className="w-6 h-6 text-[#0D6E62] mx-auto mb-1.5" />
                <div className="text-xs font-semibold text-slate-800">Seleccionar archivo .csv</div>
                <div className="text-[11px] text-slate-500 mt-0.5">Separado por comas (,) o punto y coma (;)</div>
                <input type="file" accept=".csv,text/csv" onChange={handleCsvFile} className="hidden" />
              </label>

              {csvMsg && <div className="text-xs font-medium text-[#0D6E62]">{csvMsg}</div>}

              {csvRows.length > 0 && (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="max-h-56 overflow-y-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="text-left px-3 py-2 font-medium">Producto</th>
                          <th className="text-left px-3 py-2 font-medium">Giro</th>
                          <th className="text-right px-3 py-2 font-medium">Contado</th>
                          <th className="text-right px-3 py-2 font-medium">Stock</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {csvRows.slice(0, 50).map((row, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-1.5 font-medium text-slate-900">{row.name}</td>
                            <td className="px-3 py-1.5 text-slate-500 capitalize">{row.category}</td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">{money(row.salePrice)}</td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">{row.stock}</td>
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
                className="min-h-[38px] px-4 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={csvRows.length === 0 || importing}
                onClick={handleConfirmCsvImport}
                className="min-h-[38px] px-4 text-xs font-semibold bg-[#0D6E62] hover:bg-[#0A584E] text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                {importing ? 'Importando...' : `Importar ${csvRows.length} productos`}
              </button>
            </div>
          </div>
        </div>
      )}
      {stockModalProduct && (
        <BranchStockModal
          product={stockModalProduct}
          branches={data.branches}
          stockTransfers={data.stockTransfers}
          activeBranchId={activeBranchId}
          defaultBranchId={defaultBranchId}
          onClose={() => setStockModalProduct(null)}
        />
      )}
    </div>
  );
}
