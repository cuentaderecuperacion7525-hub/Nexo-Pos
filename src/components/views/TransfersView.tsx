import { useMemo, useState } from 'react';
import { useBackTabState } from '../../hooks/useBackStack';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  Branch,
  Product,
  StockTransfer,
  StoreSnapshot,
  TransferDiscrepancyParty,
  TransferMissingResolution,
} from '../../types';
import {
  cancelStockTransfer,
  createMultiStockTransferInTransit,
  getProductStockForBranch,
  receiveStockTransfer,
  resolveTransferDiscrepancy,
  updateStoreSettings,
} from '../../services/posStore';
import { exportExcel, formatDateShort, formatMoney, roundMoney, todayISO, toTimestampMs } from '../../utils/format';

interface TransfersViewProps {
  storeId: string;
  data: StoreSnapshot;
  allProducts: Product[];
  branches: Branch[];
  activeBranchId: string;
  isSupervisor: boolean;
  canViewCosts?: boolean;
  onReload: () => Promise<void>;
}

interface TransferGroup {
  key: string;
  shipmentFolio: string;
  fromBranchId: string;
  fromBranchName: string;
  toBranchId: string;
  toBranchName: string;
  sentBy: string;
  createdAtMs: number;
  notes: string;
  items: StockTransfer[];
  totalSent: number;
  totalReceived: number;
  totalPending: number;
  totalCostValue: number;
  daysInTransit: number;
  isOverdue: boolean;
}

interface ReceiveDraftLine {
  transfer: StockTransfer;
  pendingQty: number;
  receivedInput: string;
  resolution: TransferMissingResolution;
  party: TransferDiscrepancyParty;
  notes: string;
}

const MISSING_RES_LABELS: Record<TransferMissingResolution, string> = {
  regresar_origen: 'Regresar a origen',
  pendiente_transito: 'Dejar en tránsito',
  merma: 'Registrar como merma',
  discrepancia: 'Abrir discrepancia',
};

const PARTY_LABELS: Record<TransferDiscrepancyParty, string> = {
  origen: 'Tienda origen',
  destino: 'Tienda destino',
  traslado: 'En traslado',
};

const STATUS_META: Record<StockTransfer['status'], { label: string; cls: string }> = {
  en_transito: { label: 'En tránsito', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  recibido: { label: 'Recibido', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  con_discrepancia: { label: 'Con discrepancia', cls: 'bg-red-50 text-red-700 border-red-200' },
  cancelado: { label: 'Cancelado', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

function groupTransfers(transfers: StockTransfer[], overdueDays: number): TransferGroup[] {
  const map = new Map<string, StockTransfer[]>();
  for (const t of transfers) {
    const key = t.shipmentFolio || t.folio;
    const arr = map.get(key) ?? [];
    arr.push(t);
    map.set(key, arr);
  }
  const now = Date.now();
  const out: TransferGroup[] = [];
  for (const [key, items] of map.entries()) {
    const first = items[0];
    const createdAtMs = Math.min(...items.map((x) => toTimestampMs(x.createdAt) || now));
    const daysInTransit = Math.max(0, Math.floor((now - createdAtMs) / 86400000));
    const totalSent = roundMoney(items.reduce((acc, x) => acc + x.qty, 0));
    const totalReceived = roundMoney(items.reduce((acc, x) => acc + (Number(x.receivedQty) || 0), 0));
    const totalPending = roundMoney(
      items.reduce(
        (acc, x) =>
          acc + (x.status === 'en_transito' ? Math.max(0, x.qty - (Number(x.receivedQty) || 0)) : 0),
        0,
      ),
    );
    const totalCostValue = roundMoney(
      items.reduce(
        (acc, x) =>
          acc +
          (x.status === 'en_transito' ? Math.max(0, x.qty - (Number(x.receivedQty) || 0)) : x.qty) *
            (Number(x.unitCost) || 0),
        0,
      ),
    );
    out.push({
      key,
      shipmentFolio: key,
      fromBranchId: first.fromBranchId,
      fromBranchName: first.fromBranchName,
      toBranchId: first.toBranchId,
      toBranchName: first.toBranchName,
      sentBy: first.sentBy,
      createdAtMs,
      notes: first.notes ?? '',
      items,
      totalSent,
      totalReceived,
      totalPending,
      totalCostValue,
      daysInTransit,
      isOverdue: items.some((x) => x.status === 'en_transito') && daysInTransit >= overdueDays,
    });
  }
  return out.sort((a, b) => b.createdAtMs - a.createdAtMs);
}

export function TransfersView({
  storeId,
  data,
  allProducts,
  branches,
  activeBranchId,
  isSupervisor,
  canViewCosts = true,
  onReload,
}: TransfersViewProps) {
  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);
  const overdueDays = Math.max(1, Number(data.store?.transferOverdueDays) || 10);

  const [tab, setTab] = useBackTabState<'transito' | 'discrepancias' | 'nuevo' | 'historial'>('transito', 10);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Overdue threshold quick edit
  const [overdueDraft, setOverdueDraft] = useState(String(overdueDays));
  const [editingOverdue, setEditingOverdue] = useState(false);

  // Receive folio modal
  const [receiveGroup, setReceiveGroup] = useState<TransferGroup | null>(null);
  const [receiveDrafts, setReceiveDrafts] = useState<Record<string, ReceiveDraftLine>>({});
  const [receiveGeneralNotes, setReceiveGeneralNotes] = useState('');

  // Inline cancel confirmation
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);

  // Discrepancy resolution modal
  const [resolveTarget, setResolveTarget] = useState<StockTransfer | null>(null);
  const [resolveAction, setResolveAction] = useState<'regresar_origen' | 'abonar_destino' | 'merma' | 'cerrar_sin_ajuste'>('regresar_origen');
  const [resolveNotes, setResolveNotes] = useState('');

  // Printable sheet modal
  const [sheetGroup, setSheetGroup] = useState<TransferGroup | null>(null);

  // New multi-article transfer builder
  const activeBranches = useMemo(() => branches.filter((b) => b.active), [branches]);
  const [fromBranchId, setFromBranchId] = useState(activeBranchId || activeBranches[0]?.id || '');
  const [toBranchId, setToBranchId] = useState(
    () => activeBranches.find((b) => b.id !== (activeBranchId || activeBranches[0]?.id))?.id || '',
  );
  const [prodSearch, setProdSearch] = useState('');
  const [draftLines, setDraftLines] = useState<{ productId: string; qty: string }[]>([]);
  const [newNotes, setNewNotes] = useState('');

  // History filters
  const [histSearch, setHistSearch] = useState('');
  const [histBranch, setHistBranch] = useState('todas');
  const [histStatus, setHistStatus] = useState<'todos' | StockTransfer['status']>('todos');

  const productById = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of allProducts) m.set(p.id, p);
    return m;
  }, [allProducts]);

  const inTransitGroups = useMemo(
    () => groupTransfers(data.stockTransfers.filter((t) => t.status === 'en_transito'), overdueDays),
    [data.stockTransfers, overdueDays],
  );

  const openDiscrepancies = useMemo(
    () =>
      data.stockTransfers
        .filter((t) => t.status === 'con_discrepancia')
        .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt)),
    [data.stockTransfers],
  );

  const resolvedDiscrepancies = useMemo(
    () =>
      data.stockTransfers
        .filter((t) => t.status !== 'con_discrepancia' && t.missingResolution && (t.missingQty ?? 0) > 0)
        .sort((a, b) => toTimestampMs(b.updatedAt || b.createdAt) - toTimestampMs(a.updatedAt || a.createdAt)),
    [data.stockTransfers],
  );

  const summary = useMemo(() => {
    const transitItems = data.stockTransfers.filter((t) => t.status === 'en_transito');
    const units = roundMoney(transitItems.reduce((acc, t) => acc + Math.max(0, t.qty - (Number(t.receivedQty) || 0)), 0));
    const value = roundMoney(
      transitItems.reduce(
        (acc, t) => acc + Math.max(0, t.qty - (Number(t.receivedQty) || 0)) * (Number(t.unitCost) || 0),
        0,
      ),
    );
    const overdueCount = inTransitGroups.filter((g) => g.isOverdue).length;
    return {
      folios: inTransitGroups.length,
      units,
      value,
      overdueCount,
      discrepancies: openDiscrepancies.length,
    };
  }, [data.stockTransfers, inTransitGroups, openDiscrepancies]);

  const filteredHistory = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return data.stockTransfers
      .filter((t) => {
        if (histStatus !== 'todos' && t.status !== histStatus) return false;
        if (histBranch !== 'todas' && t.fromBranchId !== histBranch && t.toBranchId !== histBranch) return false;
        if (q) {
          const hay = `${t.shipmentFolio || ''} ${t.folio} ${t.productName} ${t.sku || ''} ${t.fromBranchName} ${t.toBranchName}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));
  }, [data.stockTransfers, histSearch, histBranch, histStatus]);

  const exportTransfersExcel = () => {
    const list =
      tab === 'transito'
        ? data.stockTransfers.filter((t) => t.status === 'en_transito')
        : tab === 'discrepancias'
        ? openDiscrepancies
        : tab === 'historial'
        ? filteredHistory
        : data.stockTransfers;
    exportExcel(
      `nexo_pos_traspasos_${tab}_${todayISO()}.xlsx`,
      canViewCosts
        ? ['FolioEnvio', 'FolioItem', 'SKU', 'Producto', 'Origen', 'Destino', 'Enviado', 'Recibido', 'Faltante', 'CostoUnitario', 'Estado', 'Envia', 'Recibe', 'Fecha', 'Notas']
        : ['FolioEnvio', 'FolioItem', 'SKU', 'Producto', 'Origen', 'Destino', 'Enviado', 'Recibido', 'Faltante', 'Estado', 'Envia', 'Recibe', 'Fecha', 'Notas'],
      list.map((t) => [
        t.shipmentFolio || t.folio,
        t.folio,
        t.sku ?? '',
        t.productName,
        t.fromBranchName,
        t.toBranchName,
        t.qty,
        t.receivedQty ?? 0,
        t.missingQty ?? 0,
        ...(canViewCosts ? [t.unitCost] : []),
        STATUS_META[t.status]?.label ?? t.status,
        t.sentBy,
        t.receivedBy ?? '',
        formatDateShort(t.createdAt),
        t.notes ?? '',
      ]),
      'Traspasos',
    );
  };

  const pickerProducts = useMemo(() => {
    const q = prodSearch.trim().toLowerCase();
    const list = allProducts.filter((p) => p.active);
    const filtered = q
      ? list.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.sku.toLowerCase().includes(q) ||
            (p.barcode && p.barcode.toLowerCase().includes(q)),
        )
      : list;
    return filtered.slice(0, 18);
  }, [allProducts, prodSearch]);

  const openReceiveModal = (group: TransferGroup) => {
    const drafts: Record<string, ReceiveDraftLine> = {};
    for (const item of group.items) {
      if (item.status !== 'en_transito') continue;
      const pendingQty = roundMoney(Math.max(0, item.qty - (Number(item.receivedQty) || 0)));
      drafts[item.id] = {
        transfer: item,
        pendingQty,
        receivedInput: String(pendingQty),
        resolution: 'regresar_origen',
        party: 'traslado',
        notes: '',
      };
    }
    setReceiveDrafts(drafts);
    setReceiveGeneralNotes('');
    setReceiveGroup(group);
    setNotice(null);
  };

  const handleConfirmReceive = async () => {
    if (!receiveGroup) return;
    setBusy(true);
    setNotice(null);
    try {
      const entries = Object.values(receiveDrafts);
      for (const entry of entries) {
        const prod = productById.get(entry.transfer.productId);
        if (!prod) {
          throw new Error(`No se encontró el producto ${entry.transfer.productName} en el catálogo.`);
        }
        const recQty = Math.max(0, Number(entry.receivedInput) || 0);
        if (recQty > entry.pendingQty + 0.0001) {
          throw new Error(`${entry.transfer.productName}: no puedes recibir más de ${entry.pendingQty}.`);
        }
        const noteParts = [receiveGeneralNotes.trim(), entry.notes.trim()].filter(Boolean).join(' · ');
        await receiveStockTransfer(storeId, entry.transfer, prod, recQty, noteParts, {
          missingResolution: entry.resolution,
          discrepancyParty: entry.party,
          discrepancyNotes: entry.notes.trim(),
        });
      }
      setReceiveGroup(null);
      setNotice({
        kind: 'ok',
        text: `Recepción del folio ${receiveGroup.shipmentFolio} registrada correctamente.`,
      });
      await onReload();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'No se pudo registrar la recepción.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelLine = async (transfer: StockTransfer) => {
    const prod = productById.get(transfer.productId);
    if (!prod) {
      setNotice({ kind: 'error', text: 'No se encontró el producto en el catálogo.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await cancelStockTransfer(storeId, transfer, prod, 'Cancelado desde Recepción de Traspasos');
      setConfirmCancelId(null);
      setNotice({ kind: 'ok', text: `Traspaso ${transfer.folio} cancelado y devuelto a ${transfer.fromBranchName}.` });
      await onReload();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'No se pudo cancelar el traspaso.' });
    } finally {
      setBusy(false);
    }
  };

  const handleResolveDiscrepancy = async () => {
    if (!resolveTarget) return;
    const prod = productById.get(resolveTarget.productId);
    if (!prod) {
      setNotice({ kind: 'error', text: 'No se encontró el producto en el catálogo.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await resolveTransferDiscrepancy(storeId, resolveTarget, prod, resolveAction, resolveNotes);
      setResolveTarget(null);
      setResolveNotes('');
      setNotice({ kind: 'ok', text: `Discrepancia ${resolveTarget.folio} resuelta.` });
      await onReload();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'No se pudo resolver la discrepancia.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveOverdueDays = async () => {
    const val = Math.max(1, Math.min(365, Math.round(Number(overdueDraft) || 10)));
    setBusy(true);
    try {
      await updateStoreSettings(storeId, { transferOverdueDays: val });
      setOverdueDraft(String(val));
      setEditingOverdue(false);
      setNotice({ kind: 'ok', text: `Alerta de traspasos vencidos actualizada a ${val} días.` });
      await onReload();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'No se pudo guardar.' });
    } finally {
      setBusy(false);
    }
  };

  const addDraftLine = (product: Product) => {
    const existing = draftLines.find((l) => l.productId === product.id);
    if (existing) {
      const nextQty = (Number(existing.qty) || 0) + 1;
      setDraftLines(draftLines.map((l) => (l.productId === product.id ? { ...l, qty: String(nextQty) } : l)));
      return;
    }
    setDraftLines([...draftLines, { productId: product.id, qty: '1' }]);
  };

  const handleSendMultiTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const fromB = activeBranches.find((b) => b.id === fromBranchId);
    const toB = activeBranches.find((b) => b.id === toBranchId);
    if (!fromB || !toB) {
      setNotice({ kind: 'error', text: 'Selecciona la sucursal de origen y destino.' });
      return;
    }
    if (fromB.id === toB.id) {
      setNotice({ kind: 'error', text: 'Origen y destino deben ser sucursales distintas.' });
      return;
    }
    const lines = draftLines
      .map((l) => {
        const product = productById.get(l.productId);
        return product ? { product, qty: Number(l.qty) || 0 } : null;
      })
      .filter((x): x is { product: Product; qty: number } => Boolean(x && x.qty > 0));
    if (lines.length === 0) {
      setNotice({ kind: 'error', text: 'Agrega al menos un artículo con cantidad mayor a cero.' });
      return;
    }
    setBusy(true);
    try {
      const res = await createMultiStockTransferInTransit(storeId, {
        fromBranch: { id: fromB.id, name: fromB.name },
        toBranch: { id: toB.id, name: toB.name },
        lines,
        notes: newNotes,
      });
      setDraftLines([]);
      setNewNotes('');
      setProdSearch('');
      setNotice({
        kind: 'ok',
        text: `Traspaso ${res.shipmentFolio} enviado (${lines.length} artículos) en tránsito hacia ${toB.name}.`,
      });
      setTab('transito');
      await onReload();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'No se pudo enviar el traspaso.' });
    } finally {
      setBusy(false);
    }
  };

  const openSheetForTransfer = (t: StockTransfer) => {
    const key = t.shipmentFolio || t.folio;
    const items = data.stockTransfers.filter((x) => (x.shipmentFolio || x.folio) === key);
    const grouped = groupTransfers(items, overdueDays);
    if (grouped[0]) setSheetGroup(grouped[0]);
  };

  return (
    <div className="space-y-5">
      {/* KPI summary */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Folios en tránsito</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">{summary.folios}</div>
          <div className="mt-1 text-[11px] text-slate-500">
            {summary.units} pzs pendientes de recibir
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Valor en tránsito</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {canViewCosts ? money(summary.value) : `${summary.units} pzs`}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {canViewCosts ? 'Valuado al costo' : 'Pendientes de recepción'}
          </div>
        </div>
        <div className={`bg-white border rounded-xl p-4 ${summary.overdueCount > 0 ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200'}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">Traspasos vencidos</span>
            {isSupervisor && (
              <button
                type="button"
                onClick={() => {
                  setOverdueDraft(String(overdueDays));
                  setEditingOverdue((v) => !v);
                }}
                className="text-[10px] font-semibold text-[#0D6E62] hover:underline cursor-pointer"
              >
                {overdueDays}d
              </button>
            )}
          </div>
          <div className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${summary.overdueCount > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
            {summary.overdueCount}
          </div>
          {editingOverdue ? (
            <div className="mt-1.5 flex items-center gap-1">
              <input
                type="number"
                min={1}
                max={365}
                value={overdueDraft}
                onChange={(e) => setOverdueDraft(e.target.value)}
                className="w-16 text-[11px] font-mono border border-slate-300 rounded px-1.5 py-0.5 bg-white"
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveOverdueDays}
                className="text-[10px] font-semibold px-2 py-0.5 bg-[#0D6E62] text-white rounded cursor-pointer"
              >
                Guardar
              </button>
            </div>
          ) : (
            <div className="mt-1 text-[11px] text-slate-500">Alerta después de {overdueDays} días (sin auto-regreso)</div>
          )}
        </div>
        <div className={`bg-white border rounded-xl p-4 ${summary.discrepancies > 0 ? 'border-red-300 bg-red-50/40' : 'border-slate-200'}`}>
          <div className="text-xs font-medium text-slate-500">Discrepancias abiertas</div>
          <div className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${summary.discrepancies > 0 ? 'text-[#B91C1C]' : 'text-slate-900'}`}>
            {summary.discrepancies}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Por revisar por el dueño</div>
        </div>
      </section>

      {notice && (
        <div
          className={`text-xs rounded-xl px-4 py-3 border ${
            notice.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-[#B91C1C]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-2">
        {[
          { id: 'transito', label: `En tránsito (${summary.folios})`, icon: Clock },
          { id: 'discrepancias', label: `Discrepancias (${summary.discrepancies})`, icon: AlertTriangle },
          { id: 'nuevo', label: 'Nuevo traspaso', icon: Plus },
          { id: 'historial', label: 'Historial', icon: ClipboardCheck },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id as typeof tab);
                setNotice(null);
              }}
              className={`min-h-[38px] px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                active ? 'bg-[#0D6E62] text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          disabled={data.stockTransfers.length === 0}
          onClick={exportTransfersExcel}
          className="ml-auto min-h-[38px] px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
          <span>Exportar Excel</span>
        </button>
      </div>

      {/* TAB: EN TRANSITO */}
      {tab === 'transito' && (
        <div className="space-y-4">
          {inTransitGroups.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
              <ArrowLeftRight className="w-7 h-7 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-800">No hay mercancía en tránsito</div>
              <p className="text-xs text-slate-500">
                Cuando otra sucursal envíe un traspaso, aparecerá aquí para verificar y dar entrada por folio.
              </p>
              {activeBranches.length > 1 && (
                <button
                  type="button"
                  onClick={() => setTab('nuevo')}
                  className="mt-2 min-h-[38px] px-4 bg-[#0D6E62] text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Crear nuevo traspaso
                </button>
              )}
            </div>
          ) : (
            inTransitGroups.map((g) => (
              <div
                key={g.key}
                className={`bg-white border rounded-xl overflow-hidden ${g.isOverdue ? 'border-amber-300' : 'border-slate-200'}`}
              >
                <div className="px-4 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-slate-900">{g.shipmentFolio}</span>
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-700">
                        {g.fromBranchName} <ArrowRight className="w-3 h-3 text-slate-400" /> {g.toBranchName}
                      </span>
                      {g.isOverdue && (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 border border-amber-200">
                          Vencido · {g.daysInTransit} días
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      Enviado {formatDateShort(g.createdAtMs)} por {g.sentBy} · {g.items.length} artículo{g.items.length === 1 ? '' : 's'} · {g.totalPending} pzs por recibir
                      {canViewCosts ? ` · ${money(g.totalCostValue)}` : ''}
                    </div>
                    {g.notes && <div className="mt-0.5 text-[11px] text-slate-600 italic">{g.notes}</div>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSheetGroup(g)}
                      className="min-h-[36px] px-3 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Imprimir hoja</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openReceiveModal(g)}
                      className="min-h-[36px] px-3.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      <span>Recibir folio</span>
                    </button>
                  </div>
                </div>

                <div className="divide-y divide-slate-100">
                  {g.items.map((item) => {
                    const prevRec = Number(item.receivedQty) || 0;
                    const pending = roundMoney(Math.max(0, item.qty - prevRec));
                    return (
                      <div key={item.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">{item.productName}</div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {item.folio}
                            {item.sku ? ` · SKU ${item.sku}` : ''}
                            {prevRec > 0 ? ` · Ya recibidas: ${prevRec}/${item.qty}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right font-mono tabular-nums">
                            <div className="font-bold text-slate-900">{pending} pzs pendientes</div>
                            {canViewCosts && (
                              <div className="text-[11px] text-slate-500">{money(pending * (item.unitCost || 0))}</div>
                            )}
                          </div>
                          {isSupervisor &&
                            (confirmCancelId === item.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleCancelLine(item)}
                                  className="px-2 py-1 bg-[#B91C1C] text-white text-[11px] font-semibold rounded cursor-pointer"
                                >
                                  Confirmar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmCancelId(null)}
                                  className="px-2 py-1 border border-slate-200 text-slate-600 text-[11px] rounded cursor-pointer"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmCancelId(item.id)}
                                className="p-1.5 text-slate-400 hover:text-[#B91C1C] rounded-lg hover:bg-red-50 cursor-pointer"
                                title="Cancelar y devolver a origen"
                              >
                                <XCircle className="w-4 h-4" />
                              </button>
                            ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB: DISCREPANCIAS */}
      {tab === 'discrepancias' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/60">
              <h3 className="font-display text-sm font-bold text-slate-900">Discrepancias abiertas ({openDiscrepancies.length})</h3>
              <p className="text-[11px] text-slate-500">
                Faltantes reportados al recibir un traspaso que requieren resolución administrativa.
              </p>
            </div>
            {openDiscrepancies.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No hay discrepancias abiertas pendientes de resolver.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {openDiscrepancies.map((t) => {
                  const missing = roundMoney(Number(t.missingQty) || Math.max(0, t.qty - (t.receivedQty ?? 0)));
                  return (
                    <div key={t.id} className="px-5 py-4 flex flex-wrap items-start justify-between gap-4 text-xs">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-slate-900">{t.folio}</span>
                          <span className="font-semibold text-slate-900">{t.productName}</span>
                          <span className="px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 font-semibold text-[11px]">
                            Faltan {missing} pzs{canViewCosts ? ` (${money(missing * (t.unitCost || 0))})` : ''}
                          </span>
                          {t.discrepancyParty && (
                            <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[11px]">
                              Imputable a: {PARTY_LABELS[t.discrepancyParty]}
                            </span>
                          )}
                        </div>
                        <div className="text-slate-600">
                          {t.fromBranchName} → {t.toBranchName} · Enviado {t.qty} / Recibido {t.receivedQty ?? 0}
                        </div>
                        {t.discrepancyNotes && <div className="text-slate-700 italic">“{t.discrepancyNotes}”</div>}
                      </div>
                      {isSupervisor ? (
                        <button
                          type="button"
                          onClick={() => {
                            setResolveTarget(t);
                            setResolveAction(t.discrepancyParty === 'destino' ? 'abonar_destino' : 'regresar_origen');
                            setResolveNotes('');
                          }}
                          className="min-h-[36px] px-3.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg cursor-pointer shrink-0"
                        >
                          Resolver
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">Solo dueño/admin</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {resolvedDiscrepancies.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/60">
                <h3 className="font-display text-sm font-bold text-slate-900">Faltantes y discrepancias resueltas</h3>
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {resolvedDiscrepancies.slice(0, 30).map((t) => (
                  <div key={t.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold text-slate-900 mr-2">{t.folio}</span>
                      <span className="text-slate-800">{t.productName}</span>
                      <div className="text-[11px] text-slate-500">
                        {t.fromBranchName} → {t.toBranchName} · Dif. {t.missingQty} ·{' '}
                        {t.missingResolution ? MISSING_RES_LABELS[t.missingResolution] : 'Resuelta'}
                        {t.resolvedBy ? ` · por ${t.resolvedBy}` : ''}
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Resuelta
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: NUEVO TRASPASO MULTI-ARTÍCULO */}
      {tab === 'nuevo' && (
        <form onSubmit={handleSendMultiTransfer} className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900">Nuevo traspaso multi-artículo por folio</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Agrupa varios productos bajo un solo folio para enviarlos juntos en tránsito hacia otra sucursal.
            </p>
          </div>

          {activeBranches.length < 2 ? (
            <div className="text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded-lg p-4">
              Necesitas al menos 2 sucursales activas para enviar traspasos. Crea una en Configuración → Sucursales.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Sucursal origen (sale stock)</label>
                  <select
                    value={fromBranchId}
                    onChange={(e) => {
                      const next = e.target.value;
                      setFromBranchId(next);
                      if (next === toBranchId) {
                        const alt = activeBranches.find((b) => b.id !== next);
                        if (alt) setToBranchId(alt.id);
                      }
                    }}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white"
                  >
                    {activeBranches.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Sucursal destino (recibe)</label>
                  <select
                    value={toBranchId}
                    onChange={(e) => setToBranchId(e.target.value)}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white"
                  >
                    {activeBranches
                      .filter((b) => b.id !== fromBranchId)
                      .map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                  </select>
                </div>
              </div>

              {/* Product picker */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-600">Buscar y agregar artículos</label>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={prodSearch}
                    onChange={(e) => setProdSearch(e.target.value)}
                    placeholder="Buscar por nombre, SKU o código de barras..."
                    className="w-full min-h-[40px] pl-9 pr-3 border border-slate-200 rounded-lg text-xs"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
                  {pickerProducts.map((p) => {
                    const avail = getProductStockForBranch(p, fromBranchId);
                    const inList = draftLines.some((l) => l.productId === p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={avail <= 0}
                        onClick={() => addDraftLine(p)}
                        className={`text-left border rounded-lg px-3 py-2 text-xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          inList ? 'border-[#0D6E62] bg-[#E6F4F2]/60' : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="font-semibold text-slate-900 truncate">{p.name}</div>
                        <div className="mt-0.5 flex items-center justify-between font-mono text-[11px] text-slate-500">
                          <span className="truncate">{p.sku}</span>
                          <span className={avail > 0 ? 'text-emerald-700 font-semibold' : 'text-red-600'}>
                            Disp: {avail}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Selected lines */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                  Artículos en este folio ({draftLines.length})
                </div>
                {draftLines.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Toca uno o más productos arriba para agregarlos al traspaso.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {draftLines.map((l) => {
                      const p = productById.get(l.productId);
                      if (!p) return null;
                      const avail = getProductStockForBranch(p, fromBranchId);
                      const qtyNum = Number(l.qty) || 0;
                      const over = qtyNum > avail;
                      return (
                        <div key={l.productId} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900">{p.name}</div>
                            <div className="font-mono text-[11px] text-slate-500">
                              {p.sku} · Disponible en origen: {avail}
                              {canViewCosts ? ` · Costo ${money(p.costPrice)}` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              value={l.qty}
                              onChange={(e) =>
                                setDraftLines(draftLines.map((x) => (x.productId === l.productId ? { ...x, qty: e.target.value } : x)))
                              }
                              className={`w-20 min-h-[34px] text-center font-mono border rounded-lg px-2 ${
                                over ? 'border-red-400 bg-red-50 text-red-700' : 'border-slate-200'
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => setDraftLines(draftLines.filter((x) => x.productId !== l.productId))}
                              className="p-1.5 text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Notas del envío (opcional)</label>
                <input
                  type="text"
                  maxLength={300}
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Chofer, número de caja, instrucciones..."
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <div className="text-xs text-slate-600 font-mono tabular-nums">
                  Total:{' '}
                  <strong>
                    {roundMoney(draftLines.reduce((acc, l) => acc + (Number(l.qty) || 0), 0))} pzs
                  </strong>
                  {canViewCosts && (
                    <>
                      {' '}·{' '}
                      <strong>
                        {money(
                          draftLines.reduce((acc, l) => {
                            const p = productById.get(l.productId);
                            return acc + (Number(l.qty) || 0) * (p?.costPrice ?? 0);
                          }, 0),
                        )}
                      </strong>
                    </>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={busy || draftLines.length === 0}
                  className="min-h-[42px] px-5 bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-50 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {busy ? 'Enviando...' : 'Enviar folio en tránsito'}
                </button>
              </div>
            </>
          )}
        </form>
      )}

      {/* TAB: HISTORIAL */}
      {tab === 'historial' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={histSearch}
                onChange={(e) => setHistSearch(e.target.value)}
                placeholder="Buscar folio, producto o SKU..."
                className="w-full min-h-[38px] pl-8 pr-3 border border-slate-200 rounded-lg"
              />
            </div>
            <select
              value={histBranch}
              onChange={(e) => setHistBranch(e.target.value)}
              className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 bg-white"
            >
              <option value="todas">Todas las sucursales</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
            <select
              value={histStatus}
              onChange={(e) => setHistStatus(e.target.value as typeof histStatus)}
              className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 bg-white"
            >
              <option value="todos">Todos los estados</option>
              <option value="en_transito">En tránsito</option>
              <option value="recibido">Recibido</option>
              <option value="con_discrepancia">Con discrepancia</option>
              <option value="cancelado">Cancelado</option>
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredHistory.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">Sin movimientos con estos filtros.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                      <th className="text-left font-medium px-4 py-2.5">Folio</th>
                      <th className="text-left font-medium px-3 py-2.5">Artículo</th>
                      <th className="text-left font-medium px-3 py-2.5">Ruta</th>
                      <th className="text-right font-medium px-3 py-2.5">Env. / Rec.</th>
                      <th className="text-left font-medium px-3 py-2.5">Estado</th>
                      <th className="text-left font-medium px-3 py-2.5">Fecha</th>
                      <th className="text-right font-medium px-4 py-2.5">Hoja</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredHistory.slice(0, 150).map((t) => {
                      const st = STATUS_META[t.status] ?? STATUS_META.recibido;
                      return (
                        <tr key={t.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                            {t.shipmentFolio || t.folio}
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-slate-900">{t.productName}</div>
                            {t.notes && <div className="text-[11px] text-slate-500 truncate max-w-[260px]">{t.notes}</div>}
                          </td>
                          <td className="px-3 py-3 text-slate-600 whitespace-nowrap">
                            {t.fromBranchName} → {t.toBranchName}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {t.qty} / {t.receivedQty ?? 0}
                            {(t.missingQty ?? 0) > 0 && (
                              <span className="ml-1 text-red-600">(-{t.missingQty})</span>
                            )}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${st.cls}`}>
                              {st.label}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-slate-500 whitespace-nowrap">{formatDateShort(t.createdAt)}</td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => openSheetForTransfer(t)}
                              className="p-1.5 text-slate-500 hover:text-[#0D6E62] cursor-pointer"
                              title="Ver / imprimir hoja"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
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

      {/* MODAL: RECIBIR FOLIO (solo los artículos del folio) */}
      {receiveGroup && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  Recepción del folio {receiveGroup.shipmentFolio}
                </h3>
                <p className="text-xs text-slate-500">
                  {receiveGroup.fromBranchName} → {receiveGroup.toBranchName} · Verifica únicamente los artículos de este envío
                </p>
              </div>
              <button type="button" onClick={() => setReceiveGroup(null)} className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              {Object.values(receiveDrafts).map((line) => {
                const recQty = Math.max(0, Number(line.receivedInput) || 0);
                const missing = roundMoney(Math.max(0, line.pendingQty - recQty));
                const hasShortage = missing > 0.001;
                return (
                  <div key={line.transfer.id} className="border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900">{line.transfer.productName}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {line.transfer.folio} · Pendiente: {line.pendingQty} pzs
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <label className="text-xs text-slate-600">Recibido:</label>
                        <input
                          type="number"
                          min="0"
                          max={line.pendingQty}
                          step="any"
                          value={line.receivedInput}
                          onChange={(e) =>
                            setReceiveDrafts((prev) => ({
                              ...prev,
                              [line.transfer.id]: { ...line, receivedInput: e.target.value },
                            }))
                          }
                          className="w-24 min-h-[38px] text-center font-mono font-bold border border-slate-300 rounded-lg px-2"
                        />
                      </div>
                    </div>

                    {hasShortage && (
                      <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2.5 text-xs">
                        <div className="font-semibold text-amber-900">
                          Faltante detectado: {missing} pzs — ¿Cómo deseas resolverlo?
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {(['regresar_origen', 'pendiente_transito', 'merma', 'discrepancia'] as TransferMissingResolution[]).map((opt) => {
                            const disabled = opt === 'pendiente_transito' && recQty <= 0;
                            return (
                              <label
                                key={opt}
                                className={`flex items-center gap-2 border rounded-lg px-2.5 py-2 cursor-pointer ${
                                  disabled ? 'opacity-45 cursor-not-allowed' : ''
                                } ${
                                  line.resolution === opt
                                    ? 'bg-white border-[#0D6E62] text-slate-900 font-semibold'
                                    : 'bg-white/60 border-amber-200 text-slate-700'
                                }`}
                              >
                                <input
                                  type="radio"
                                  disabled={disabled}
                                  name={`res-${line.transfer.id}`}
                                  checked={line.resolution === opt}
                                  onChange={() =>
                                    setReceiveDrafts((prev) => ({
                                      ...prev,
                                      [line.transfer.id]: { ...line, resolution: opt },
                                    }))
                                  }
                                  className="accent-[#0D6E62]"
                                />
                                <span>{MISSING_RES_LABELS[opt]}</span>
                              </label>
                            );
                          })}
                        </div>

                        {line.resolution === 'discrepancia' && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                            <select
                              value={line.party}
                              onChange={(e) =>
                                setReceiveDrafts((prev) => ({
                                  ...prev,
                                  [line.transfer.id]: { ...line, party: e.target.value as TransferDiscrepancyParty },
                                }))
                              }
                              className="min-h-[34px] border border-amber-300 rounded-lg px-2.5 bg-white"
                            >
                              <option value="origen">Imputable a: Tienda origen</option>
                              <option value="destino">Imputable a: Tienda destino</option>
                              <option value="traslado">Imputable a: En traslado</option>
                            </select>
                            <input
                              type="text"
                              value={line.notes}
                              onChange={(e) =>
                                setReceiveDrafts((prev) => ({
                                  ...prev,
                                  [line.transfer.id]: { ...line, notes: e.target.value },
                                }))
                              }
                              placeholder="Motivo o evidencia del faltante..."
                              className="min-h-[34px] border border-amber-300 rounded-lg px-2.5 bg-white"
                            />
                          </div>
                        )}

                        {line.resolution === 'merma' && (
                          <input
                            type="text"
                            value={line.notes}
                            onChange={(e) =>
                              setReceiveDrafts((prev) => ({
                                ...prev,
                                [line.transfer.id]: { ...line, notes: e.target.value },
                              }))
                            }
                            placeholder="Motivo de merma (ej. caja dañada en traslado)..."
                            className="w-full min-h-[34px] border border-amber-300 rounded-lg px-2.5 bg-white"
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Observaciones generales de recepción (opcional)</label>
                <input
                  type="text"
                  maxLength={240}
                  value={receiveGeneralNotes}
                  onChange={(e) => setReceiveGeneralNotes(e.target.value)}
                  placeholder="Ej. Recibido conforme, caja sellada..."
                  className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 text-xs"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setReceiveGroup(null)}
                className="min-h-[40px] px-4 border border-slate-200 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmReceive}
                className="min-h-[40px] px-5 bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-50 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                {busy ? 'Guardando...' : 'Confirmar recepción'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: RESOLVER DISCREPANCIA (Dueño/Admin) */}
      {resolveTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-5 space-y-4 shadow-xl text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">Resolver discrepancia</h3>
                <p className="text-slate-500 mt-0.5">
                  {resolveTarget.folio} · {resolveTarget.productName} · Faltante:{' '}
                  <strong>{resolveTarget.missingQty ?? 0} pzs</strong>
                </p>
              </div>
              <button type="button" onClick={() => setResolveTarget(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              {[
                { id: 'regresar_origen', label: 'Devolver faltante al stock de origen' },
                { id: 'abonar_destino', label: 'Ingresar faltante al stock de destino' },
                { id: 'merma', label: 'Registrar faltante como merma definitiva' },
                { id: 'cerrar_sin_ajuste', label: 'Cerrar sin ajuste de inventario' },
              ].map((opt) => (
                <label key={opt.id} className="flex items-center gap-2 border border-slate-200 rounded-lg px-3 py-2 cursor-pointer hover:bg-slate-50">
                  <input
                    type="radio"
                    name="resolve-action"
                    checked={resolveAction === opt.id}
                    onChange={() => setResolveAction(opt.id as typeof resolveAction)}
                    className="accent-[#0D6E62]"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>

            <div>
              <label className="block font-medium text-slate-600 mb-1">Notas de resolución</label>
              <input
                type="text"
                maxLength={240}
                value={resolveNotes}
                onChange={(e) => setResolveNotes(e.target.value)}
                placeholder="Motivo del dictamen..."
                className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setResolveTarget(null)} className="min-h-[38px] px-4 border border-slate-200 rounded-lg font-semibold cursor-pointer">
                Cancelar
              </button>
              <button type="button" disabled={busy} onClick={handleResolveDiscrepancy} className="min-h-[38px] px-4 bg-[#0D6E62] text-white rounded-lg font-semibold cursor-pointer disabled:opacity-50">
                {busy ? 'Aplicando...' : 'Aplicar resolución'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: HOJA DE TRASPASO IMPRIMIBLE */}
      {sheetGroup && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-xl w-full max-h-[90vh] flex flex-col shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between print:hidden">
              <span className="font-display text-sm font-bold text-slate-900">Hoja de traspaso</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[34px] px-3 bg-[#0D6E62] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" /> Imprimir
                </button>
                <button type="button" onClick={() => setSheetGroup(null)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="p-6 space-y-4 overflow-y-auto text-xs">
              <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-3">
                <div>
                  <div className="font-display text-base font-bold text-slate-900">{data.store?.name ?? 'Nexo POS'}</div>
                  <div className="text-slate-500">Hoja de Traspaso entre Sucursales</div>
                </div>
                <div className="text-right font-mono">
                  <div className="font-bold text-slate-900">{sheetGroup.shipmentFolio}</div>
                  <div className="text-slate-500">{formatDateShort(sheetGroup.createdAtMs)}</div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 text-slate-700">
                <div><strong>Origen:</strong> {sheetGroup.fromBranchName}</div>
                <div><strong>Destino:</strong> {sheetGroup.toBranchName}</div>
                <div><strong>Enviado por:</strong> {sheetGroup.sentBy}</div>
                {canViewCosts && <div><strong>Valor costo:</strong> {money(sheetGroup.totalCostValue)}</div>}
              </div>
              <table className="w-full border border-slate-200 text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200">
                    <th className="text-left px-3 py-2">Artículo</th>
                    <th className="text-right px-2 py-2">Env.</th>
                    <th className="text-right px-2 py-2">Rec.</th>
                    <th className="text-right px-3 py-2">Dif.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sheetGroup.items.map((it) => (
                    <tr key={it.id}>
                      <td className="px-3 py-2">{it.productName}</td>
                      <td className="px-2 py-2 text-right font-mono">{it.qty}</td>
                      <td className="px-2 py-2 text-right font-mono">{it.receivedQty ?? 0}</td>
                      <td className="px-3 py-2 text-right font-mono">{it.missingQty ?? 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {sheetGroup.notes && <div className="text-slate-600"><strong>Notas:</strong> {sheetGroup.notes}</div>}
              <div className="grid grid-cols-2 gap-8 pt-8 text-center text-[11px] text-slate-500">
                <div className="border-t border-slate-300 pt-1">Firma de entrega (origen)</div>
                <div className="border-t border-slate-300 pt-1">Firma de recepción (destino)</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
