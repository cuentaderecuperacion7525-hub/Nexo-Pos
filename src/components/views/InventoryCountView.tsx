import { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Printer,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  ProductCategory,
  StoreSnapshot,
  UNIT_LABELS,
} from '../../types';
import { exportExcel, formatMoney, roundMoney, todayISO } from '../../utils/format';
import { batchApplyInventoryCount, InventoryCountAdjustment } from '../../services/posStore';
import { BarcodeScannerModal } from '../BarcodeScannerModal';

interface InventoryCountViewProps {
  storeId: string;
  data: StoreSnapshot;
  canViewCosts?: boolean;
  isSupervisor?: boolean;
  onRequestSupervisorAuth?: (proceed: () => void, reason?: string) => void;
  onReload: () => Promise<void>;
}

export function InventoryCountView({
  storeId,
  data,
  canViewCosts = true,
  isSupervisor = true,
  onRequestSupervisorAuth,
  onReload,
}: InventoryCountViewProps) {
  const storageKey = `cajaclara_inv_count_${storeId}`;
  const blindStorageKey = `cajaclara_inv_blind_${storeId}`;
  const inventoryBlindPolicy = data.store?.inventoryBlindPolicy ?? 'opcional';
  const [counts, setCounts] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const [blindMode, setBlindMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(blindStorageKey) === '1';
    } catch {
      return false;
    }
  });
  const [blindRevealed, setBlindRevealed] = useState(false);
  const effectiveBlindMode =
    inventoryBlindPolicy === 'siempre' ? true : inventoryBlindPolicy === 'nunca' ? false : blindMode;
  const showSystem = !effectiveBlindMode || blindRevealed;

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<'todas' | ProductCategory>('todas');
  const [statusFilter, setStatusFilter] = useState<'todos' | 'pendientes' | 'diferencias' | 'ok'>('todos');
  const [scannerOpen, setScannerOpen] = useState(false);

  const [applyOpen, setApplyOpen] = useState(false);
  const [moveType, setMoveType] = useState<'ajuste' | 'merma'>('ajuste');
  const [reason, setReason] = useState(`Conteo físico ${todayISO()}`);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(counts));
    } catch {
      // ignore storage errors
    }
  }, [counts, storageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(blindStorageKey, blindMode ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [blindMode, blindStorageKey]);

  const activeProducts = useMemo(
    () => data.products.filter((p) => p.active),
    [data.products],
  );

  const rows = useMemo(() => {
    return activeProducts.map((p) => {
      const raw = counts[p.id];
      const hasCount = raw !== undefined && raw !== '';
      const counted = hasCount ? Math.max(0, Number(raw) || 0) : null;
      const diff = counted !== null ? roundMoney(counted - p.stock) : null;
      const diffValue = diff !== null ? roundMoney(diff * p.costPrice) : 0;
      return { product: p, hasCount, counted, diff, diffValue };
    });
  }, [activeProducts, counts]);

  const summary = useMemo(() => {
    let countedCount = 0;
    let exactCount = 0;
    let surplusCount = 0;
    let surplusVal = 0;
    let shortageCount = 0;
    let shortageVal = 0;
    for (const r of rows) {
      if (!r.hasCount || r.diff === null) continue;
      countedCount += 1;
      if (Math.abs(r.diff) < 0.001) exactCount += 1;
      else if (r.diff > 0) {
        surplusCount += 1;
        surplusVal += r.diffValue;
      } else {
        shortageCount += 1;
        shortageVal += Math.abs(r.diffValue);
      }
    }
    return { countedCount, exactCount, surplusCount, surplusVal, shortageCount, shortageVal };
  }, [rows]);

  const diffAdjustments: InventoryCountAdjustment[] = useMemo(() => {
    return rows
      .filter((r) => r.hasCount && r.counted !== null && r.diff !== null && Math.abs(r.diff) >= 0.001)
      .map((r) => ({
        product: r.product,
        countedStock: r.counted as number,
        moveType,
      }));
  }, [rows, moveType]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (catFilter !== 'todas' && r.product.category !== catFilter) return false;
      if (statusFilter === 'pendientes' && r.hasCount) return false;
      if (showSystem && statusFilter === 'diferencias' && (!r.hasCount || r.diff === null || Math.abs(r.diff) < 0.001)) return false;
      if (showSystem && statusFilter === 'ok' && (!r.hasCount || r.diff === null || Math.abs(r.diff) >= 0.001)) return false;
      if (!q) return true;
      return (
        r.product.name.toLowerCase().includes(q) ||
        r.product.sku.toLowerCase().includes(q) ||
        (r.product.barcode ?? '').toLowerCase().includes(q) ||
        (r.product.brand ?? '').toLowerCase().includes(q) ||
        (r.product.subcategory ?? '').toLowerCase().includes(q) ||
        (r.product.location ?? '').toLowerCase().includes(q)
      );
    });
  }, [rows, search, catFilter, statusFilter, showSystem]);

  const handleSetCount = (productId: string, val: string) => {
    setCounts((prev) => ({ ...prev, [productId]: val }));
  };

  const handleScanDetected = (code: string) => {
    const q = code.trim().toLowerCase();
    const match = activeProducts.find(
      (p) => (p.barcode && p.barcode.toLowerCase() === q) || p.sku.toLowerCase() === q,
    );
    if (match) {
      setCounts((prev) => {
        const cur = prev[match.id];
        const nextVal = cur !== undefined && cur !== '' ? roundMoney((Number(cur) || 0) + 1) : 1;
        return { ...prev, [match.id]: String(nextVal) };
      });
      setFeedback(`+1 contado para "${match.name}".`);
      setSearch(match.sku);
    } else {
      setSearch(code);
      setFeedback(`No se encontró un producto exacto para el código "${code}".`);
    }
    setScannerOpen(false);
  };

  const handleFillSystem = () => {
    const next: Record<string, string> = {};
    for (const p of activeProducts) {
      next[p.id] = counts[p.id] !== undefined && counts[p.id] !== '' ? counts[p.id] : String(p.stock);
    }
    setCounts(next);
    setFeedback('Se llenaron los pendientes con la existencia del sistema. Edita solo los que tengan diferencia.');
  };

  const handleClear = () => {
    setCounts({});
    setBlindRevealed(false);
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
    setFeedback('Conteo reiniciado.');
  };

  const handleApplyBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (diffAdjustments.length === 0) return;
    setBusy(true);
    setFeedback(null);
    try {
      const applied = await batchApplyInventoryCount(storeId, diffAdjustments, reason);
      setApplyOpen(false);
      setCounts({});
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // ignore
      }
      await onReload();
      setFeedback(`Se aplicaron ${applied} ajustes de inventario y se registraron en el Kardex.`);
    } finally {
      setBusy(false);
    }
  };

  const exportAuditExcel = () => {
    if (!showSystem) {
      exportExcel(
        `nexo_pos_hoja_ciega_${todayISO()}.xlsx`,
        ['SKU', 'Barcode', 'Producto', 'Marca', 'Subcategoria', 'Ubicacion', 'Categoria', 'Unidad', 'Contado'],
        rows.map((r) => [
          r.product.sku,
          r.product.barcode ?? '',
          r.product.name,
          r.product.brand ?? '',
          r.product.subcategory ?? '',
          r.product.location ?? '',
          r.product.category,
          UNIT_LABELS[r.product.unit],
          r.counted ?? '',
        ]),
        'Hoja ciega',
      );
      return;
    }
    exportExcel(
      `nexo_pos_conteo_fisico_${todayISO()}.xlsx`,
      canViewCosts
        ? ['SKU', 'Barcode', 'Producto', 'Marca', 'Subcategoria', 'Ubicacion', 'Categoria', 'Sistema', 'Contado', 'Diferencia', 'CostoUnitario', 'ImpactoCosto']
        : ['SKU', 'Barcode', 'Producto', 'Marca', 'Subcategoria', 'Ubicacion', 'Categoria', 'Sistema', 'Contado', 'Diferencia'],
      rows.map((r) => [
        r.product.sku,
        r.product.barcode ?? '',
        r.product.name,
        r.product.brand ?? '',
        r.product.subcategory ?? '',
        r.product.location ?? '',
        r.product.category,
        r.product.stock,
        r.counted ?? '',
        r.diff ?? '',
        ...(canViewCosts ? [r.product.costPrice, r.diff !== null ? r.diffValue : ''] : []),
      ]),
      'Conteo fisico',
    );
  };

  return (
    <div className="space-y-5">
      {/* KPI Summary */}
      {showSystem ? (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Progreso del conteo</div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {summary.countedCount} / {activeProducts.length}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Exactos (sin dif.)</div>
            <div className="mt-1 font-mono text-2xl font-bold text-[#0D6E62] tabular-nums">
              {summary.exactCount}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Sobrantes</div>
            <div className="mt-1 font-mono text-xl font-bold text-[#0D6E62] tabular-nums">
              {canViewCosts ? `+${money(summary.surplusVal)}` : `${summary.surplusCount} prod.`}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Faltantes / Merma</div>
            <div className="mt-1 font-mono text-xl font-bold text-[#B91C1C] tabular-nums">
              {canViewCosts ? `-${money(summary.shortageVal)}` : `${summary.shortageCount} prod.`}
            </div>
          </div>
        </section>
      ) : (
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Contados</div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {summary.countedCount} / {activeProducts.length}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Pendientes por contar</div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-700 tabular-nums">
              {Math.max(0, activeProducts.length - summary.countedCount)}
            </div>
          </div>
          <div className="bg-white border border-[#0D6E62]/30 rounded-xl p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-[#0D6E62] flex items-center gap-1.5">
                <EyeOff className="w-3.5 h-3.5" />
                Modo ciego activo
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">Existencias ocultas para conteo honesto.</div>
            </div>
            <button
              type="button"
              onClick={() => setBlindRevealed(true)}
              className="no-print min-h-[36px] px-3 bg-[#0D6E62] hover:bg-[#0A584E] text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Revelar</span>
            </button>
          </div>
        </section>
      )}

      {feedback && (
        <div className="no-print text-xs text-[#0D6E62] bg-[#E6F4F2] border border-[#0D6E62]/20 rounded-xl px-4 py-2.5 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {feedback}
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

      {/* Actions Toolbar */}
      <div className="no-print bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row gap-2.5">
          <div className="relative flex-1 flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nombre, SKU, código, marca o ubicación..."
                className="w-full min-h-[40px] pl-9 pr-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0D6E62]"
              />
            </div>
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="min-h-[40px] px-3.5 border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Camera className="w-4 h-4 text-[#0D6E62]" />
              <span>Escanear (+1)</span>
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value as 'todas' | ProductCategory)}
              className="min-h-[40px] text-xs border border-slate-200 rounded-lg px-3 bg-white text-slate-700"
            >
              <option value="todas">Todas las categorías</option>
              {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'todos' | 'pendientes' | 'diferencias' | 'ok')}
              className="min-h-[40px] text-xs border border-slate-200 rounded-lg px-3 bg-white text-slate-700"
            >
              <option value="todos">Todos</option>
              <option value="pendientes">Sin contar</option>
              {showSystem && <option value="diferencias">Con diferencia</option>}
              {showSystem && <option value="ok">Exactos</option>}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            {inventoryBlindPolicy === 'opcional' ? (
              <label className="min-h-[36px] px-3 border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-medium text-slate-700 inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={blindMode}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setBlindMode(next);
                    setBlindRevealed(false);
                    if (next && (statusFilter === 'diferencias' || statusFilter === 'ok')) {
                      setStatusFilter('todos');
                    }
                  }}
                  className="accent-[#0D6E62]"
                />
                <span>Modo conteo a ciegas</span>
              </label>
            ) : (
              <span className="min-h-[36px] px-3 border border-slate-200 bg-slate-50 rounded-lg text-xs font-medium text-slate-600 inline-flex items-center gap-1.5">
                {effectiveBlindMode ? (
                  <>
                    <EyeOff className="w-3.5 h-3.5 text-[#0D6E62]" />
                    <span>Conteo a ciegas obligatorio</span>
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5 text-slate-500" />
                    <span>Conteo directo (sistema visible)</span>
                  </>
                )}
              </span>
            )}
            {effectiveBlindMode && blindRevealed && (
              <button
                type="button"
                onClick={() => setBlindRevealed(false)}
                className="min-h-[36px] px-3 border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span>Ocultar sistema</span>
              </button>
            )}
            {showSystem && (
              <button
                type="button"
                onClick={handleFillSystem}
                className="min-h-[36px] px-3 border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-medium text-slate-700 cursor-pointer"
              >
                Llenar pendientes = sistema
              </button>
            )}
            <button
              type="button"
              onClick={handleClear}
              className="min-h-[36px] px-3 border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-medium text-slate-600 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reiniciar</span>
            </button>
            <button
              type="button"
              onClick={exportAuditExcel}
              className="min-h-[36px] px-3 border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
              <span>Exportar Excel</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[36px] px-3 border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-[#0D6E62]" />
              <span>{showSystem ? 'Imprimir hoja' : 'Imprimir hoja ciega'}</span>
            </button>
          </div>
          {showSystem ? (
            <button
              type="button"
              disabled={diffAdjustments.length === 0}
              onClick={() => setApplyOpen(true)}
              className="min-h-[38px] px-4 bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-50 text-white rounded-lg text-xs font-semibold cursor-pointer"
            >
              Aplicar {diffAdjustments.length} ajustes al inventario
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (inventoryBlindPolicy === 'siempre' && !isSupervisor && onRequestSupervisorAuth) {
                  onRequestSupervisorAuth(
                    () => setBlindRevealed(true),
                    'Autorizar revelar existencias del sistema y diferencias del conteo a ciegas.',
                  );
                  return;
                }
                setBlindRevealed(true);
              }}
              className="min-h-[38px] px-4 bg-[#0D6E62] hover:bg-[#0A584E] text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Revelar diferencias</span>
            </button>
          )}
        </div>
      </div>

      {/* Count Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            No hay productos que coincidan con el filtro.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <th className="text-left font-medium px-5 py-2.5">Producto</th>
                  {showSystem && <th className="text-right font-medium px-3 py-2.5">Sistema</th>}
                  <th className="text-right font-medium px-3 py-2.5">Conteo físico</th>
                  {showSystem && <th className="text-right font-medium px-3 py-2.5">Diferencia</th>}
                  {showSystem && canViewCosts && <th className="text-right font-medium px-3 py-2.5">Impacto costo</th>}
                  {showSystem && <th className="no-print text-right font-medium px-5 py-2.5">Acción</th>}
                  {!showSystem && <th className="text-right font-medium px-5 py-2.5">Unidad</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((r) => {
                  const p = r.product;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-2.5">
                        <div className="font-semibold text-slate-900">{p.name}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {p.sku}
                          {p.barcode ? ` · ${p.barcode}` : ''}
                          {p.brand ? ` · ${p.brand}` : ''}
                          {p.subcategory ? ` · ${p.subcategory}` : ''}
                          {p.location ? ` · Ubic. ${p.location}` : ''}
                          {(p.packSize ?? 0) > 1 ? ` · 1 caja=${p.packSize}` : ''}
                        </div>
                      </td>
                      {showSystem && (
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {p.stock} {UNIT_LABELS[p.unit]}
                        </td>
                      )}
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <input
                          type="number"
                          min="0"
                          step="0.05"
                          placeholder="—"
                          value={counts[p.id] ?? ''}
                          onChange={(e) => handleSetCount(p.id, e.target.value)}
                          className="w-24 text-right font-mono tabular-nums border border-slate-200 rounded-md px-2 py-1.5 text-xs focus:outline-none focus:border-[#0D6E62]"
                        />
                      </td>
                      {showSystem && (
                        <td className={`px-3 py-2.5 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                          r.diff === null
                            ? 'text-slate-300'
                            : Math.abs(r.diff) < 0.001
                            ? 'text-[#0D6E62]'
                            : r.diff > 0
                            ? 'text-[#0D6E62]'
                            : 'text-[#B91C1C]'
                        }`}>
                          {r.diff === null ? '—' : r.diff > 0 ? `+${r.diff}` : r.diff}
                        </td>
                      )}
                      {showSystem && canViewCosts && (
                        <td className={`px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${
                          r.diff === null || Math.abs(r.diff) < 0.001
                            ? 'text-slate-400'
                            : r.diff > 0
                            ? 'text-[#0D6E62]'
                            : 'text-[#B91C1C]'
                        }`}>
                          {r.diff === null || Math.abs(r.diff) < 0.001 ? '—' : `${r.diff > 0 ? '+' : ''}${money(r.diffValue)}`}
                        </td>
                      )}
                      {showSystem ? (
                        <td className="no-print px-5 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleSetCount(p.id, String(p.stock))}
                            className="text-[11px] font-medium text-slate-600 hover:text-[#0D6E62] cursor-pointer"
                          >
                            Igualar
                          </button>
                        </td>
                      ) : (
                        <td className="px-5 py-2.5 text-right font-mono text-slate-500 whitespace-nowrap">
                          {UNIT_LABELS[p.unit]}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {scannerOpen && (
        <BarcodeScannerModal
          title="Escanear anaquel (+1 unidad)"
          onDetected={handleScanDetected}
          onClose={() => setScannerOpen(false)}
        />
      )}

      {applyOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleApplyBatch} className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">Confirmar ajustes de inventario</h3>
              <button
                type="button"
                onClick={() => setApplyOpen(false)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Se actualizará el stock real de <strong>{diffAdjustments.length} productos</strong> y se registrará cada movimiento en el Kardex.
              {canViewCosts && (
                <>
                  {' '}Sobrantes: <span className="font-mono text-[#0D6E62]">+{money(summary.surplusVal)}</span> · Faltantes: <span className="font-mono text-[#B91C1C]">-{money(summary.shortageVal)}</span>.
                </>
              )}
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Clasificar faltantes como</label>
              <select
                value={moveType}
                onChange={(e) => setMoveType(e.target.value as 'ajuste' | 'merma')}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm bg-white"
              >
                <option value="ajuste">Ajuste de conteo físico</option>
                <option value="merma">Merma / pérdida / daño</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Motivo / referencia</label>
              <input
                required
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setApplyOpen(false)}
                className="min-h-[38px] px-4 border border-slate-200 rounded-lg text-xs font-medium cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[38px] px-4 bg-[#0D6E62] hover:bg-[#0A584E] text-white rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Aplicando...' : 'Confirmar y ajustar'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
