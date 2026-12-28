import { useState } from 'react';
import { Download, Edit2, Plus, Trash2, X } from 'lucide-react';
import {
  CATEGORY_LABELS,
  Promotion,
  PromotionKind,
  PromotionScope,
  StoreSnapshot,
} from '../../types';
import { exportExcel, formatDateShort, formatMoney, todayISO } from '../../utils/format';
import { deletePromotion, PromotionInput, savePromotion } from '../../services/posStore';

interface PromotionsViewProps {
  storeId: string;
  data: StoreSnapshot;
  onReload: () => Promise<void>;
}

const KIND_LABELS: Record<PromotionKind, string> = {
  porcentaje: '% Descuento',
  monto_fijo: 'Monto fijo ($)',
  '2x1': '2×1',
  mayoreo: 'Mayoreo',
};

const EMPTY_FORM: PromotionInput = {
  name: '',
  kind: 'porcentaje',
  value: 10,
  scope: 'todas',
  minAmount: 0,
  startDate: '',
  endDate: '',
  active: true,
  notes: '',
};

export function PromotionsView({ storeId, data, onReload }: PromotionsViewProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<PromotionInput>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);

  const exportPromotionsExcel = () => {
    exportExcel(
      `nexo_pos_promociones_${todayISO()}.xlsx`,
      ['Promocion', 'Tipo', 'Valor', 'AplicaA', 'CompraMinima', 'Inicio', 'Fin', 'Estado', 'Notas'],
      data.promotions.map((p) => [
        p.name,
        KIND_LABELS[p.kind],
        p.value,
        p.scope === 'todas' ? 'Toda la tienda' : CATEGORY_LABELS[p.scope],
        p.minAmount,
        p.startDate ?? '',
        p.endDate ?? '',
        p.active ? 'Activa' : 'Pausada',
        p.notes ?? '',
      ]),
      'Promociones',
    );
  };

  const openEdit = (p: Promotion) => {
    setEditingId(p.id);
    setForm({
      name: p.name,
      kind: p.kind,
      value: p.value,
      scope: p.scope,
      minAmount: p.minAmount,
      startDate: p.startDate ?? '',
      endDate: p.endDate ?? '',
      active: p.active,
      notes: p.notes ?? '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      await savePromotion(storeId, form, editingId ?? undefined);
      setModalOpen(false);
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (p: Promotion) => {
    await savePromotion(
      storeId,
      {
        name: p.name,
        kind: p.kind,
        value: p.value,
        scope: p.scope,
        minAmount: p.minAmount,
        startDate: p.startDate,
        endDate: p.endDate,
        active: !p.active,
        notes: p.notes,
      },
      p.id,
    );
    await onReload();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-slate-600">
            Las promociones activas aparecen disponibles para aplicarse en un clic desde la Caja POS.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={data.promotions.length === 0}
            onClick={exportPromotionsExcel}
            className="min-h-[40px] flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold rounded-lg px-3.5 cursor-pointer"
          >
            <Download className="w-4 h-4 text-[#0D6E62]" />
            <span>Exportar Excel</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingId(null);
              setForm(EMPTY_FORM);
              setModalOpen(true);
            }}
            className="min-h-[40px] flex items-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg px-4 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Nueva promoción</span>
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {data.promotions.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            No has creado promociones todavía. Crea descuentos por temporada, liquidación de ropa o compras mínimas.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <th className="text-left font-medium px-5 py-2.5">Promoción</th>
                  <th className="text-left font-medium px-3 py-2.5">Tipo / Beneficio</th>
                  <th className="text-left font-medium px-3 py-2.5">Aplica a</th>
                  <th className="text-right font-medium px-3 py-2.5">Compra mín.</th>
                  <th className="text-left font-medium px-3 py-2.5">Vigencia</th>
                  <th className="text-left font-medium px-3 py-2.5">Estado</th>
                  <th className="text-right font-medium px-5 py-2.5">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.promotions.map((p) => (
                  <tr key={p.id}>
                    <td className="px-5 py-3">
                      <div className="font-semibold text-slate-900">{p.name}</div>
                      {p.notes && <div className="text-[11px] text-slate-500">{p.notes}</div>}
                    </td>
                    <td className="px-3 py-3 font-mono font-semibold text-[#0D6E62]">
                      {p.kind === 'porcentaje'
                        ? `${p.value}% desc.`
                        : p.kind === 'monto_fijo'
                        ? `-${money(p.value)}`
                        : KIND_LABELS[p.kind]}
                    </td>
                    <td className="px-3 py-3 text-slate-700">
                      {p.scope === 'todas' ? 'Toda la tienda' : CATEGORY_LABELS[p.scope]}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                      {p.minAmount > 0 ? money(p.minAmount) : 'Sin mínimo'}
                    </td>
                    <td className="px-3 py-3 text-slate-500 whitespace-nowrap">
                      {p.endDate ? `Hasta ${formatDateShort(p.endDate)}` : 'Permanente'}
                    </td>
                    <td className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => toggleActive(p)}
                        className={`text-xs font-semibold cursor-pointer ${
                          p.active ? 'text-[#0D6E62]' : 'text-slate-400'
                        }`}
                      >
                        {p.active ? 'Activa' : 'Pausada'}
                      </button>
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <button type="button" onClick={() => openEdit(p)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer">
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await deletePromotion(storeId, p.id);
                          await onReload();
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:bg-red-50 hover:text-[#B91C1C] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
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
          <form onSubmit={handleSave} className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-3.5 text-sm">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                {editingId ? 'Editar promoción' : 'Nueva promoción'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              required
              type="text"
              placeholder="Nombre (ej. Liquidación ropa 20%) *"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
            />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Tipo</label>
                <select
                  value={form.kind}
                  onChange={(e) => setForm({ ...form, kind: e.target.value as PromotionKind })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs bg-white"
                >
                  {Object.entries(KIND_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Valor (% o $)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.value}
                  onChange={(e) => setForm({ ...form, value: Number(e.target.value) })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Categoría</label>
                <select
                  value={form.scope}
                  onChange={(e) => setForm({ ...form, scope: e.target.value as PromotionScope })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs bg-white"
                >
                  <option value="todas">Toda la tienda</option>
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Compra mínima ($)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={form.minAmount}
                  onChange={(e) => setForm({ ...form, minAmount: Number(e.target.value) })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Inicio</label>
                <input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Fin</label>
                <input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs" />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} className="accent-[#0D6E62]" />
              <span>Promoción activa</span>
            </label>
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
