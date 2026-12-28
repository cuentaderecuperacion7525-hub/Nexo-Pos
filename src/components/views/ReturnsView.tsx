import { useState } from 'react';
import { Download, Plus, X } from 'lucide-react';
import { ReturnResolution, ReturnStatus, StoreSnapshot } from '../../types';
import { exportExcel, formatDateShort, formatMoney, isDateInClosedPeriod, todayISO } from '../../utils/format';
import { createReturnRecord, formatVariantLabel, parseProductVariants, updateReturnStatus } from '../../services/posStore';

interface ReturnsViewProps {
  storeId: string;
  data: StoreSnapshot;
  canProcessReturnsWithoutAuth?: boolean;
  onRequestSupervisorAuth?: (proceed: () => void, reason?: string) => void;
  onReload: () => Promise<void>;
}

const RES_LABELS: Record<ReturnResolution, string> = {
  efectivo: 'Reembolso en efectivo',
  transferencia: 'Reembolso transferencia',
  nota_credito: 'Nota de crédito',
  cambio: 'Cambio de producto / talla',
};

const STATUS_LABELS: Record<ReturnStatus, string> = {
  activa: 'Saldo activo',
  aplicada: 'Aplicada',
  reembolsada: 'Reembolsada',
};

export function ReturnsView({
  storeId,
  data,
  canProcessReturnsWithoutAuth = true,
  onRequestSupervisorAuth,
  onReload,
}: ReturnsViewProps) {
  const [filter, setFilter] = useState<'todas' | ReturnStatus>('todas');
  const [modalOpen, setModalOpen] = useState(false);

  const [saleFolio, setSaleFolio] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [productId, setProductId] = useState('');
  const [productName, setProductName] = useState('');
  const [variant, setVariant] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [qty, setQty] = useState('1');
  const [amount, setAmount] = useState('');
  const [resolution, setResolution] = useState<ReturnResolution>('nota_credito');
  const [reason, setReason] = useState('');
  const [returnToStock, setReturnToStock] = useState(true);
  const [saving, setSaving] = useState(false);
  const [periodError, setPeriodError] = useState<string | null>(null);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);
  const activeCashSession = data.cashSessions.find((s) => s.status === 'abierta') ?? null;

  const filtered = data.returns.filter((r) => (filter === 'todas' ? true : r.status === filter));
  const activeCreditNotes = data.returns
    .filter((r) => r.resolution === 'nota_credito' && r.status === 'activa')
    .reduce((acc, r) => acc + r.amount, 0);
  const totalRefunded = data.returns
    .filter((r) => r.status === 'reembolsada')
    .reduce((acc, r) => acc + r.amount, 0);

  const exportReturnsExcel = () => {
    exportExcel(
      `nexo_pos_devoluciones_${filter}_${todayISO()}.xlsx`,
      ['Folio', 'Fecha', 'TicketOrigen', 'Cliente', 'Producto', 'Variante', 'Serie', 'Cantidad', 'Resolucion', 'Monto', 'Estado', 'Motivo', 'RegresoAStock', 'Usuario'],
      filtered.map((r) => [
        r.folio,
        formatDateShort(r.createdAt),
        r.saleFolio ?? '',
        r.customerName,
        r.productName,
        r.variant ?? '',
        r.serialNumber ?? '',
        r.qty,
        RES_LABELS[r.resolution],
        r.amount,
        STATUS_LABELS[r.status],
        r.reason,
        r.returnToStock,
        r.userName,
      ]),
      'Devoluciones',
    );
  };

  const executeSubmit = async () => {
    const prod = data.products.find((p) => p.id === productId) ?? null;
    const cust = data.customers.find((c) => c.id === customerId) ?? null;
    setSaving(true);
    try {
      await createReturnRecord(
        storeId,
        {
          saleFolio,
          customerId: cust?.id ?? '',
          customerName: cust?.name || customerName || 'Público general',
          product: prod,
          productName: prod?.name || productName,
          variant: variant.trim(),
          serialNumber: serialNumber.trim(),
          qty: Number(qty) || 1,
          amount: Number(amount) || 0,
          resolution,
          reason,
          returnToStock,
        },
        activeCashSession,
      );
      setModalOpen(false);
      setSaleFolio('');
      setCustomerId('');
      setCustomerName('');
      setProductId('');
      setProductName('');
      setVariant('');
      setSerialNumber('');
      setQty('1');
      setAmount('');
      setReason('');
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cutoff = data.store?.closedPeriodUntil;
    if (cutoff) {
      const matchedSale = saleFolio.trim()
        ? data.sales.find((s) => s.folio.toLowerCase() === saleFolio.trim().toLowerCase())
        : undefined;
      if (isDateInClosedPeriod(todayISO(), cutoff)) {
        setPeriodError(`Periodo cerrado hasta ${cutoff}: no puedes registrar devoluciones con fecha cerrada.`);
        return;
      }
      if (matchedSale && isDateInClosedPeriod(matchedSale.createdAt, cutoff)) {
        setPeriodError(`La venta ${matchedSale.folio} pertenece a un periodo cerrado (hasta ${cutoff}).`);
        return;
      }
    }
    setPeriodError(null);
    if (!canProcessReturnsWithoutAuth && onRequestSupervisorAuth) {
      onRequestSupervisorAuth(
        () => {
          void executeSubmit();
        },
        `Autorizar devolución / cambio por ${money(Number(amount) || 0)} (${RES_LABELS[resolution]}).`,
      );
      return;
    }
    await executeSubmit();
  };

  return (
    <div className="space-y-5">
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Devoluciones y cambios</div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">{data.returns.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Notas de crédito activas</div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#B45309] tabular-nums">{money(activeCreditNotes)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Total reembolsado</div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">{money(totalRefunded)}</div>
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
          {([
            ['todas', 'Todas'],
            ['activa', 'Notas activas'],
            ['aplicada', 'Aplicadas'],
            ['reembolsada', 'Reembolsadas'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
                filter === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={exportReturnsExcel}
            className="min-h-[40px] flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold rounded-lg px-3.5 cursor-pointer"
          >
            <Download className="w-4 h-4 text-[#0D6E62]" />
            <span>Exportar Excel</span>
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="min-h-[40px] flex items-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg px-4 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Registrar devolución</span>
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            No hay devoluciones ni notas de crédito registradas en esta vista.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <th className="text-left font-medium px-5 py-2.5">Folio / Fecha</th>
                  <th className="text-left font-medium px-3 py-2.5">Cliente</th>
                  <th className="text-left font-medium px-3 py-2.5">Producto</th>
                  <th className="text-left font-medium px-3 py-2.5">Resolución</th>
                  <th className="text-right font-medium px-3 py-2.5">Monto</th>
                  <th className="text-left font-medium px-5 py-2.5">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-3">
                      <div className="font-mono font-semibold text-slate-900">{r.folio}</div>
                      <div className="text-[11px] text-slate-500">
                        {formatDateShort(r.createdAt)}{r.saleFolio ? ` · Ticket ${r.saleFolio}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-slate-800">{r.customerName}</td>
                    <td className="px-3 py-3">
                      <div className="text-slate-900 font-medium">{r.qty}× {r.productName}</div>
                      {(r.variant || r.serialNumber) && (
                        <div className="text-[11px] font-mono text-[#0D6E62]">
                          {[r.variant ? `Var: ${r.variant}` : '', r.serialNumber ? `Serie: ${r.serialNumber}` : ''].filter(Boolean).join(' · ')}
                        </div>
                      )}
                      <div className="text-[11px] text-slate-500">{r.reason}</div>
                    </td>
                    <td className="px-3 py-3 text-slate-600">{RES_LABELS[r.resolution]}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-slate-900">
                      {money(r.amount)}
                    </td>
                    <td className="px-5 py-3">
                      {r.resolution === 'nota_credito' ? (
                        <select
                          value={r.status}
                          onChange={async (e) => {
                            const nextStatus = e.target.value as ReturnStatus;
                            const run = async () => {
                              await updateReturnStatus(storeId, r.id, nextStatus);
                              await onReload();
                            };
                            if (!canProcessReturnsWithoutAuth && onRequestSupervisorAuth) {
                              onRequestSupervisorAuth(
                                () => {
                                  void run();
                                },
                                `Autorizar cambio de estado de nota de crédito ${r.folio} a "${STATUS_LABELS[nextStatus]}".`,
                              );
                              return;
                            }
                            await run();
                          }}
                          className="border border-slate-200 rounded-md px-2 py-1 text-xs bg-white"
                        >
                          <option value="activa">Saldo activo</option>
                          <option value="aplicada">Aplicada</option>
                          <option value="reembolsada">Reembolsada</option>
                        </select>
                      ) : (
                        <span className="text-slate-600">{STATUS_LABELS[r.status]}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleSubmit} className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-3.5 text-sm">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">Nueva devolución / nota de crédito</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {periodError && (
              <div className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {periodError}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                placeholder="Folio venta (ej. V-1001)"
                value={saleFolio}
                onChange={(e) => setSaleFolio(e.target.value)}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
              />
              <select
                value={customerId}
                onChange={(e) => {
                  setCustomerId(e.target.value);
                  const c = data.customers.find((x) => x.id === e.target.value);
                  if (c) setCustomerName(c.name);
                }}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-2.5 text-xs bg-white"
              >
                <option value="">Público general</option>
                {data.customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <select
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                setVariant('');
                setSerialNumber('');
                const p = data.products.find((x) => x.id === e.target.value);
                if (p) {
                  setProductName(p.name);
                  setAmount(String(p.salePrice * (Number(qty) || 1)));
                }
              }}
              className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs bg-white"
            >
              <option value="">Selecciona producto del catálogo...</option>
              {data.products.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({money(p.salePrice)})</option>
              ))}
            </select>
            {(() => {
              const selectedProd = data.products.find((x) => x.id === productId);
              if (!selectedProd) return null;
              const variants = parseProductVariants(selectedProd.variantsJson);
              const showSerial = Boolean(selectedProd.trackSerial || selectedProd.availableSerialsJson);
              if (variants.length === 0 && !showSerial) return null;
              return (
                <div className="grid grid-cols-1 gap-2">
                  {variants.length > 0 && (
                    <select
                      value={variant}
                      onChange={(e) => setVariant(e.target.value)}
                      className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 text-xs bg-white"
                    >
                      <option value="">Variante / talla que regresa (opcional)</option>
                      {variants.map((v, idx) => {
                        const lbl = formatVariantLabel(v);
                        return (
                          <option key={`${lbl}-${idx}`} value={lbl}>
                            {lbl} ({v.stock} en stock)
                          </option>
                        );
                      })}
                    </select>
                  )}
                  {showSerial && (
                    <input
                      type="text"
                      maxLength={80}
                      placeholder="Núm. de serie devuelto (se reincorpora al stock)"
                      value={serialNumber}
                      onChange={(e) => setSerialNumber(e.target.value)}
                      className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
                    />
                  )}
                </div>
              );
            })()}
            {!productId && (
              <input
                required
                type="text"
                placeholder="Nombre del producto *"
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
              />
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Cantidad</label>
                <input required type="number" min="0.01" step="0.01" value={qty} onChange={(e) => setQty(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Monto *</label>
                <input required type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs" />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Tipo de resolución</label>
              <select
                value={resolution}
                onChange={(e) => setResolution(e.target.value as ReturnResolution)}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs bg-white"
              >
                {Object.entries(RES_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <input
              required
              type="text"
              placeholder="Motivo (ej. cambio de talla, defecto de fábrica) *"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
            />
            {productId && (
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={returnToStock}
                  onChange={(e) => setReturnToStock(e.target.checked)}
                  className="accent-[#0D6E62]"
                />
                <span>Regresar mercancía al inventario (registra entrada Kardex)</span>
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs border border-slate-200 rounded-lg cursor-pointer">
                Cancelar
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] text-white rounded-lg cursor-pointer disabled:opacity-50">
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
