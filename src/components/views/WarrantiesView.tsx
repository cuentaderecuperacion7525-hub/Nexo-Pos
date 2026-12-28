import { useState } from 'react';
import { Download, MessageCircle, Plus, X } from 'lucide-react';
import { StoreSnapshot, WarrantyStatus } from '../../types';
import { addDaysISO, exportExcel, formatDateShort, formatMoney, todayISO, whatsappUrl } from '../../utils/format';
import { createWarrantyTicket, updateWarrantyTicket } from '../../services/posStore';

interface WarrantiesViewProps {
  storeId: string;
  data: StoreSnapshot;
  onReload: () => Promise<void>;
}

const STATUS_LABELS: Record<WarrantyStatus, string> = {
  recibido: 'Recibido',
  diagnostico: 'En diagnóstico',
  reparacion: 'En reparación',
  listo: 'Listo para entregar',
  entregado: 'Entregado',
  rechazado: 'Rechazado',
};

export function WarrantiesView({ storeId, data, onReload }: WarrantiesViewProps) {
  const [filter, setFilter] = useState<'abiertas' | 'entregado' | 'todas'>('abiertas');
  const [modalOpen, setModalOpen] = useState(false);

  const [saleFolio, setSaleFolio] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [productName, setProductName] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayISO());
  const [warrantyEndDate, setWarrantyEndDate] = useState(addDaysISO(todayISO(), 365));
  const [issue, setIssue] = useState('');
  const [technicianOrProvider, setTechnicianOrProvider] = useState('');
  const [repairCost, setRepairCost] = useState('0');
  const [saving, setSaving] = useState(false);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);

  const filtered = data.warranties.filter((w) => {
    if (filter === 'abiertas') return w.status !== 'entregado' && w.status !== 'rechazado';
    if (filter === 'entregado') return w.status === 'entregado';
    return true;
  });

  const exportWarrantiesExcel = () => {
    exportExcel(
      `nexo_pos_garantias_${filter}_${todayISO()}.xlsx`,
      ['Folio', 'TicketVenta', 'Cliente', 'Telefono', 'Producto', 'Serie', 'FechaCompra', 'VenceGarantia', 'Falla', 'TallerProveedor', 'CostoReparacion', 'Estado', 'Notas'],
      filtered.map((w) => [
        w.folio,
        w.saleFolio ?? '',
        w.customerName,
        w.customerPhone ?? '',
        w.productName,
        w.serialNumber ?? '',
        w.purchaseDate,
        w.warrantyEndDate,
        w.issue,
        w.technicianOrProvider ?? '',
        w.repairCost,
        STATUS_LABELS[w.status],
        w.notes ?? '',
      ]),
      'Garantias',
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await createWarrantyTicket(storeId, {
        saleFolio,
        customerName,
        customerPhone,
        productName,
        serialNumber,
        purchaseDate,
        warrantyEndDate,
        issue,
        technicianOrProvider,
        repairCost: Number(repairCost) || 0,
      });
      setModalOpen(false);
      setSaleFolio('');
      setCustomerName('');
      setCustomerPhone('');
      setProductName('');
      setSerialNumber('');
      setIssue('');
      setTechnicianOrProvider('');
      setRepairCost('0');
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          {([
            ['abiertas', 'En proceso'],
            ['entregado', 'Entregadas'],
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
            onClick={exportWarrantiesExcel}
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
            <span>Nuevo ticket de garantía</span>
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            No hay garantías ni órdenes de servicio técnico en esta vista.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <th className="text-left font-medium px-5 py-2.5">Folio / Cliente</th>
                  <th className="text-left font-medium px-3 py-2.5">Equipo / Serie</th>
                  <th className="text-left font-medium px-3 py-2.5">Falla reportada</th>
                  <th className="text-left font-medium px-3 py-2.5">Garantía hasta</th>
                  <th className="text-right font-medium px-3 py-2.5">Costo rep.</th>
                  <th className="text-left font-medium px-3 py-2.5">Estado</th>
                  <th className="text-right font-medium px-5 py-2.5">Aviso</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((w) => (
                  <tr key={w.id}>
                    <td className="px-5 py-3">
                      <div className="font-semibold text-slate-900">{w.customerName}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {w.folio}{w.saleFolio ? ` · ${w.saleFolio}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium text-slate-900">{w.productName}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {w.serialNumber ? `S/N: ${w.serialNumber}` : 'Sin serie'}
                        {w.technicianOrProvider ? ` · ${w.technicianOrProvider}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-slate-600 max-w-[220px]">{w.issue}</td>
                    <td className="px-3 py-3 font-mono text-slate-600 whitespace-nowrap">
                      {formatDateShort(w.warrantyEndDate)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-900">
                      {money(w.repairCost)}
                    </td>
                    <td className="px-3 py-3">
                      <select
                        value={w.status}
                        onChange={async (e) => {
                          await updateWarrantyTicket(storeId, w.id, { status: e.target.value as WarrantyStatus });
                          await onReload();
                        }}
                        className="border border-slate-200 rounded-md px-2 py-1 text-xs bg-white"
                      >
                        {Object.entries(STATUS_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>{v}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <a
                        href={whatsappUrl(
                          w.customerPhone,
                          `Hola ${w.customerName}, tu garantía ${w.folio} (${w.productName}) se encuentra en estado: ${STATUS_LABELS[w.status]}.`,
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex p-1.5 rounded-lg text-[#0D6E62] hover:bg-[#E6F4F2]"
                        title="Notificar por WhatsApp"
                      >
                        <MessageCircle className="w-4 h-4" />
                      </a>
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
              <h3 className="font-display text-base font-bold text-slate-900">Registrar garantía / servicio</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input required type="text" placeholder="Cliente *" value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs" />
              <input type="text" placeholder="WhatsApp / teléfono" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input required type="text" placeholder="Producto / equipo *" value={productName} onChange={(e) => setProductName(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs" />
              <input type="text" placeholder="Núm. de serie" value={serialNumber} onChange={(e) => setSerialNumber(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Fecha compra</label>
                <input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Vence garantía</label>
                <input type="date" value={warrantyEndDate} onChange={(e) => setWarrantyEndDate(e.target.value)} className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs" />
              </div>
            </div>
            <textarea required rows={2} placeholder="Describe la falla reportada *" value={issue} onChange={(e) => setIssue(e.target.value)} className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs" />
            <div className="grid grid-cols-2 gap-3">
              <input type="text" placeholder="Taller / proveedor" value={technicianOrProvider} onChange={(e) => setTechnicianOrProvider(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs" />
              <input type="number" min="0" step="0.01" placeholder="Costo rep. $" value={repairCost} onChange={(e) => setRepairCost(e.target.value)} className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs" />
            </div>
            <input type="text" placeholder="Folio de venta (opcional)" value={saleFolio} onChange={(e) => setSaleFolio(e.target.value)} className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 font-mono text-xs" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs border border-slate-200 rounded-lg cursor-pointer">
                Cancelar
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] text-white rounded-lg cursor-pointer disabled:opacity-50">
                Guardar ticket
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
