import { useEffect, useRef, useState } from 'react';
import {
  Download,
  FileCheck2,
  MessageCircle,
  PenTool,
  Plus,
  Printer,
  RotateCcw,
  Wrench,
  X,
} from 'lucide-react';
import { Delivery, DeliveryStatus, StoreSnapshot } from '../../types';
import { exportExcel, formatDateShort, formatDateTime, formatMoney, todayISO, whatsappUrl } from '../../utils/format';
import { completeDeliveryWithProof, createDelivery, updateDeliveryStatus } from '../../services/posStore';

interface DeliveriesViewProps {
  storeId: string;
  data: StoreSnapshot;
  onReload: () => Promise<void>;
}

const STATUS_LABELS: Record<DeliveryStatus, string> = {
  pendiente: 'Pendiente',
  en_ruta: 'En ruta',
  entregada: 'Entregada',
  cancelada: 'Cancelada',
};

const SIG_WIDTH = 320;
const SIG_HEIGHT = 120;

function serializeStrokesToSvgPath(strokes: { x: number; y: number }[][]): string {
  const build = (step: number) =>
    strokes
      .map((pts) => {
        if (pts.length === 0) return '';
        const sampled: { x: number; y: number }[] = [];
        for (let i = 0; i < pts.length; i += step) {
          sampled.push(pts[i]);
        }
        const last = pts[pts.length - 1];
        if (sampled[sampled.length - 1] !== last) sampled.push(last);
        if (sampled.length === 1) {
          const p = sampled[0];
          const x = Math.round(p.x);
          const y = Math.round(p.y);
          return `M${x} ${y} L${x + 1} ${y}`;
        }
        return sampled
          .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${Math.round(p.x)} ${Math.round(p.y)}`)
          .join(' ');
      })
      .filter(Boolean)
      .join(' ');

  for (const step of [1, 2, 4, 8]) {
    const path = build(step);
    if (path.length <= 5500) return path;
  }
  return build(12).slice(0, 5500);
}

export function DeliveriesView({ storeId, data, onReload }: DeliveriesViewProps) {
  const [filter, setFilter] = useState<'activas' | 'entregada' | 'todas'>('activas');
  const [modalOpen, setModalOpen] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [address, setAddress] = useState('');
  const [itemsSummary, setItemsSummary] = useState('');
  const [scheduledDate, setScheduledDate] = useState(todayISO());
  const [driverName, setDriverName] = useState('');
  const [deliveryFee, setDeliveryFee] = useState('0');
  const [installedNotes, setInstalledNotes] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Digital signature & completion proof state
  const [signTarget, setSignTarget] = useState<Delivery | null>(null);
  const [recipientName, setRecipientName] = useState('');
  const [signDriver, setSignDriver] = useState('');
  const [signInstalledNotes, setSignInstalledNotes] = useState('');
  const [signNotes, setSignNotes] = useState('');
  const [hasSignature, setHasSignature] = useState(false);

  // Printable proof receipt modal
  const [proofTarget, setProofTarget] = useState<Delivery | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<{ x: number; y: number }[][]>([]);
  const drawingRef = useRef(false);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);

  const filtered = data.deliveries.filter((d) => {
    if (filter === 'activas') return d.status === 'pendiente' || d.status === 'en_ruta';
    if (filter === 'entregada') return d.status === 'entregada';
    return true;
  });

  const exportDeliveriesExcel = () => {
    exportExcel(
      `nexo_pos_entregas_${filter}_${todayISO()}.xlsx`,
      ['Folio', 'Cliente', 'Telefono', 'Direccion', 'Articulos', 'FechaProgramada', 'Repartidor', 'Flete', 'Estado', 'Recibio', 'FechaEntrega', 'Instalacion', 'Notas'],
      filtered.map((d) => [
        d.folio,
        d.customerName,
        d.customerPhone ?? '',
        d.address,
        d.itemsSummary,
        d.scheduledDate,
        d.driverName ?? '',
        d.deliveryFee,
        STATUS_LABELS[d.status],
        d.recipientName ?? '',
        d.deliveredAt ? formatDateTime(d.deliveredAt) : '',
        d.installedNotes ?? '',
        d.notes ?? '',
      ]),
      'Entregas',
    );
  };

  useEffect(() => {
    if (!signTarget) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, SIG_WIDTH, SIG_HEIGHT);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2.4;
  }, [signTarget]);

  const openSignModal = (d: Delivery) => {
    strokesRef.current = [];
    drawingRef.current = false;
    setHasSignature(false);
    setRecipientName(d.recipientName || d.customerName);
    setSignDriver(d.driverName || '');
    setSignInstalledNotes(d.installedNotes || '');
    setSignNotes(d.notes || '');
    setSignTarget(d);
  };

  const clearSignature = () => {
    strokesRef.current = [];
    drawingRef.current = false;
    setHasSignature(false);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, SIG_WIDTH, SIG_HEIGHT);
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = SIG_WIDTH / Math.max(1, rect.width);
    const scaleY = SIG_HEIGHT / Math.max(1, rect.height);
    return {
      x: Math.max(0, Math.min(SIG_WIDTH, (e.clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(SIG_HEIGHT, (e.clientY - rect.top) * scaleY)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);
    drawingRef.current = true;
    strokesRef.current.push([pt]);
    setHasSignature(true);
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) {
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      ctx.lineTo(pt.x + 0.1, pt.y);
      ctx.stroke();
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const pt = getCanvasPoint(e);
    const currentStroke = strokesRef.current[strokesRef.current.length - 1];
    if (!currentStroke) return;
    const prev = currentStroke[currentStroke.length - 1];
    currentStroke.push(pt);
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx && prev) {
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    }
  };

  const handlePointerEnd = () => {
    drawingRef.current = false;
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await createDelivery(storeId, {
        customerName,
        customerPhone,
        address,
        itemsSummary,
        scheduledDate,
        driverName,
        deliveryFee: Number(deliveryFee) || 0,
        installedNotes,
        notes,
      });
      setModalOpen(false);
      setCustomerName('');
      setCustomerPhone('');
      setAddress('');
      setItemsSummary('');
      setDriverName('');
      setDeliveryFee('0');
      setInstalledNotes('');
      setNotes('');
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const handleStatus = async (d: Delivery, status: DeliveryStatus) => {
    if (status === 'entregada') {
      openSignModal(d);
      return;
    }
    await updateDeliveryStatus(storeId, d.id, status);
    await onReload();
  };

  const handleConfirmProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signTarget) return;
    setSaving(true);
    try {
      const signatureSvgPath = serializeStrokesToSvgPath(strokesRef.current);
      await completeDeliveryWithProof(storeId, signTarget, {
        recipientName: recipientName.trim() || signTarget.customerName,
        signatureSvgPath,
        driverName: signDriver,
        installedNotes: signInstalledNotes,
        notes: signNotes,
      });
      setSignTarget(null);
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const pendingCount = data.deliveries.filter((d) => d.status === 'pendiente').length;
  const routeCount = data.deliveries.filter((d) => d.status === 'en_ruta').length;
  const deliveredCount = data.deliveries.filter((d) => d.status === 'entregada').length;
  const totalFees = data.deliveries
    .filter((d) => d.status !== 'cancelada')
    .reduce((acc, d) => acc + d.deliveryFee, 0);

  return (
    <div className="space-y-5">
      <section className="no-print grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Pendientes</div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#B45309] tabular-nums">{pendingCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">En ruta</div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">{routeCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Entregadas</div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#0D6E62] tabular-nums">{deliveredCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total fletes</div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">{money(totalFees)}</div>
        </div>
      </section>

      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          {([
            ['activas', 'Pendientes y en ruta'],
            ['entregada', 'Entregadas'],
            ['todas', 'Todas'],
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
            onClick={exportDeliveriesExcel}
            className="min-h-[40px] flex items-center gap-1.5 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold rounded-lg px-3.5 cursor-pointer"
          >
            <Download className="w-4 h-4 text-[#0D6E62]" />
            <span>Exportar Excel</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[40px] flex items-center gap-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg px-3.5 cursor-pointer"
          >
            <Printer className="w-4 h-4 text-[#0D6E62]" />
            <span>Imprimir hoja de ruta</span>
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="min-h-[40px] flex items-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg px-4 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Programar entrega</span>
          </button>
        </div>
      </div>

      <div className={`${proofTarget ? 'no-print ' : ''}bg-white border border-slate-200 rounded-xl overflow-hidden`}>
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            No hay entregas registradas en esta vista.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <th className="text-left font-medium px-5 py-2.5">Folio / Cliente</th>
                  <th className="text-left font-medium px-3 py-2.5">Dirección</th>
                  <th className="text-left font-medium px-3 py-2.5">Artículos y armado</th>
                  <th className="text-left font-medium px-3 py-2.5">Fecha</th>
                  <th className="text-right font-medium px-3 py-2.5">Flete</th>
                  <th className="text-left font-medium px-3 py-2.5">Estado</th>
                  <th className="text-right font-medium px-5 py-2.5 no-print">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((d) => (
                  <tr key={d.id}>
                    <td className="px-5 py-3">
                      <div className="font-semibold text-slate-900">{d.customerName}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {d.folio}
                        {d.driverName ? ` · Rep: ${d.driverName}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-slate-600 max-w-[210px] truncate">{d.address}</td>
                    <td className="px-3 py-3 text-slate-600 max-w-[240px]">
                      <div className="truncate">{d.itemsSummary}</div>
                      {d.installedNotes && (
                        <div className="mt-0.5 text-[11px] text-[#0D6E62] flex items-center gap-1 truncate">
                          <Wrench className="w-3 h-3 shrink-0" />
                          <span className="truncate">{d.installedNotes}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 font-mono text-slate-600 whitespace-nowrap">{formatDateShort(d.scheduledDate)}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">{money(d.deliveryFee)}</td>
                    <td className="px-3 py-3">
                      <select
                        value={d.status}
                        onChange={(e) => handleStatus(d, e.target.value as DeliveryStatus)}
                        className="border border-slate-200 rounded-md px-2 py-1 text-xs bg-white"
                      >
                        {Object.entries(STATUS_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>{v}</option>
                        ))}
                      </select>
                      {d.status === 'entregada' && d.recipientName && (
                        <div className="mt-0.5 text-[10px] text-[#0D6E62] font-medium">
                          {d.signatureSvgPath ? 'Firmado · ' : ''}Recibió: {d.recipientName}
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right no-print whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {(d.status === 'pendiente' || d.status === 'en_ruta') && (
                          <button
                            type="button"
                            onClick={() => openSignModal(d)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#E6F4F2] text-[#0D6E62] hover:bg-[#d4ece8] text-[11px] font-semibold cursor-pointer"
                            title="Capturar firma y entregar"
                          >
                            <PenTool className="w-3.5 h-3.5" />
                            <span>Firmar</span>
                          </button>
                        )}
                        {d.status === 'entregada' && (
                          <button
                            type="button"
                            onClick={() => setProofTarget(d)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 text-[11px] font-semibold cursor-pointer"
                            title="Ver comprobante firmado"
                          >
                            <FileCheck2 className="w-3.5 h-3.5 text-[#0D6E62]" />
                            <span>Comprobante</span>
                          </button>
                        )}
                        <a
                          href={whatsappUrl(
                            d.customerPhone,
                            `Hola ${d.customerName}, tu entrega ${d.folio} (${d.itemsSummary}) está programada para el ${formatDateShort(d.scheduledDate)}.`,
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex p-1.5 rounded-lg text-[#0D6E62] hover:bg-[#E6F4F2]"
                          title="Avisar por WhatsApp"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* CREATE DELIVERY MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 no-print">
          <form onSubmit={handleCreate} className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-3.5 text-sm">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">Programar entrega a domicilio</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input required type="text" placeholder="Nombre del cliente *" value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3" />
            <input type="text" placeholder="Teléfono / WhatsApp" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs" />
            <input required type="text" placeholder="Dirección completa *" value={address} onChange={(e) => setAddress(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3" />
            <input required type="text" placeholder="Artículos a entregar *" value={itemsSummary} onChange={(e) => setItemsSummary(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3" />
            <div className="grid grid-cols-2 gap-3">
              <input type="date" value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs" />
              <input type="number" min="0" placeholder="Costo flete $" value={deliveryFee} onChange={(e) => setDeliveryFee(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs" />
            </div>
            <input type="text" placeholder="Repartidor (opcional)" value={driverName} onChange={(e) => setDriverName(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs" />
            <input
              type="text"
              placeholder="Armado / instalación requerida (opcional)"
              value={installedNotes}
              onChange={(e) => setInstalledNotes(e.target.value)}
              className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
            />
            <input
              type="text"
              placeholder="Observaciones adicionales (opcional)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg cursor-pointer">
                Cancelar
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] text-white rounded-lg cursor-pointer disabled:opacity-50">
                Guardar entrega
              </button>
            </div>
          </form>
        </div>
      )}

      {/* DIGITAL SIGNATURE & DELIVERY COMPLETION MODAL */}
      {signTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 no-print">
          <form onSubmit={handleConfirmProof} className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-3.5 text-sm">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">Confirmar entrega firmada</h3>
                <div className="text-[11px] font-mono text-slate-500">
                  {signTarget.folio} · {signTarget.customerName}
                </div>
              </div>
              <button type="button" onClick={() => setSignTarget(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-600 space-y-0.5">
              <div className="font-semibold text-slate-800">{signTarget.itemsSummary}</div>
              <div>{signTarget.address}</div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Nombre de quien recibe *</label>
              <input
                required
                type="text"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder="Nombre completo"
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Repartidor</label>
                <input
                  type="text"
                  value={signDriver}
                  onChange={(e) => setSignDriver(e.target.value)}
                  placeholder="Nombre del repartidor"
                  className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Armado / instalación</label>
                <input
                  type="text"
                  value={signInstalledNotes}
                  onChange={(e) => setSignInstalledNotes(e.target.value)}
                  placeholder="Ej. Instalado y probado"
                  className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 text-xs"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-600">
                  Firma digital de conformidad
                </label>
                <button
                  type="button"
                  onClick={clearSignature}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Limpiar firma</span>
                </button>
              </div>
              <div className="border border-dashed border-slate-300 rounded-xl bg-white overflow-hidden">
                <canvas
                  ref={canvasRef}
                  width={SIG_WIDTH}
                  height={SIG_HEIGHT}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerEnd}
                  onPointerCancel={handlePointerEnd}
                  onPointerLeave={handlePointerEnd}
                  className="w-full h-[120px] touch-none cursor-crosshair block bg-white"
                />
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                {hasSignature ? 'Firma capturada correctamente.' : 'Dibuja la firma con el dedo o ratón sobre el recuadro.'}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Observaciones (opcional)</label>
              <input
                type="text"
                value={signNotes}
                onChange={(e) => setSignNotes(e.target.value)}
                placeholder="Notas finales de entrega"
                className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setSignTarget(null)} className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg cursor-pointer">
                Cancelar
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] hover:bg-[#0A584E] text-white rounded-lg cursor-pointer disabled:opacity-50">
                {saving ? 'Guardando...' : 'Confirmar entrega'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PRINTABLE PROOF RECEIPT MODAL */}
      {proofTarget && (
        <div className="print-surface-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="print-surface-card bg-white rounded-2xl border border-slate-200 max-w-md w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="no-print px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-slate-900">Comprobante de entrega</h3>
              <button type="button" onClick={() => setProofTarget(null)} className="p-1 text-slate-400 hover:text-slate-800 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="print-surface-scroll p-6 overflow-y-auto space-y-4 text-xs text-slate-800 bg-white">
              <div className="text-center border-b border-dashed border-slate-300 pb-3">
                <div className="font-display text-base font-bold text-slate-900">
                  {data.store?.name ?? 'Nexo POS'}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">COMPROBANTE DE ENTREGA A DOMICILIO</div>
                <div className="font-mono text-xs font-bold text-slate-900 mt-1">{proofTarget.folio}</div>
              </div>

              <div className="space-y-1.5">
                <div><span className="text-slate-500">Cliente:</span> <strong>{proofTarget.customerName}</strong></div>
                {proofTarget.customerPhone && (
                  <div><span className="text-slate-500">Teléfono:</span> <span className="font-mono">{proofTarget.customerPhone}</span></div>
                )}
                <div><span className="text-slate-500">Dirección:</span> {proofTarget.address}</div>
                <div><span className="text-slate-500">Artículos:</span> {proofTarget.itemsSummary}</div>
                {proofTarget.driverName && (
                  <div><span className="text-slate-500">Repartidor:</span> {proofTarget.driverName}</div>
                )}
                {proofTarget.installedNotes && (
                  <div><span className="text-slate-500">Armado / instalación:</span> {proofTarget.installedNotes}</div>
                )}
                {proofTarget.notes && (
                  <div><span className="text-slate-500">Observaciones:</span> {proofTarget.notes}</div>
                )}
                <div><span className="text-slate-500">Flete:</span> <span className="font-mono">{money(proofTarget.deliveryFee)}</span></div>
              </div>

              <div className="border-t border-dashed border-slate-300 pt-3 space-y-2">
                <div>
                  <span className="text-slate-500">Recibió de conformidad:</span>{' '}
                  <strong>{proofTarget.recipientName || proofTarget.customerName}</strong>
                </div>
                {proofTarget.deliveredAt && (
                  <div className="font-mono text-[11px] text-slate-500">
                    Fecha de entrega: {formatDateTime(proofTarget.deliveredAt)}
                  </div>
                )}
                <div className="border border-slate-200 rounded-xl p-2 bg-white">
                  {proofTarget.signatureSvgPath ? (
                    <svg viewBox={`0 0 ${SIG_WIDTH} ${SIG_HEIGHT}`} className="w-full h-[100px] block">
                      <path
                        d={proofTarget.signatureSvgPath}
                        fill="none"
                        stroke="#0F172A"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  ) : (
                    <div className="h-[72px] flex items-center justify-center text-[11px] text-slate-400">
                      Entrega confirmada sin trazo digital
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="no-print px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setProofTarget(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 cursor-pointer"
              >
                Cerrar
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir comprobante</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
