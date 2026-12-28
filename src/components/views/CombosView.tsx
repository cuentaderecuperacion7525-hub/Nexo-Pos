import { useMemo, useState } from 'react';
import { Boxes, Download, Edit2, Plus, Search, Trash2, X } from 'lucide-react';
import {
  CATEGORY_LABELS,
  Combo,
  ComboItem,
  PromotionScope,
  StoreSnapshot,
} from '../../types';
import { exportExcel, formatMoney, roundMoney, todayISO } from '../../utils/format';
import {
  ComboInput,
  deleteCombo,
  parseComboItems,
  saveCombo,
} from '../../services/posStore';

interface CombosViewProps {
  storeId: string;
  data: StoreSnapshot;
  onReload: () => Promise<void>;
}

const EMPTY_FORM: ComboInput = {
  name: '',
  description: '',
  category: 'todas',
  price: 0,
  regularPrice: 0,
  items: [],
  active: true,
};

export function CombosView({ storeId, data, onReload }: CombosViewProps) {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ComboInput>(EMPTY_FORM);
  const [pickerProductId, setPickerProductId] = useState('');
  const [pickerQty, setPickerQty] = useState('1');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);

  const activeProducts = useMemo(
    () => data.products.filter((p) => p.active),
    [data.products],
  );

  const productMap = useMemo(() => {
    const m = new Map<string, (typeof data.products)[number]>();
    for (const p of data.products) m.set(p.id, p);
    return m;
  }, [data.products]);

  const computeBuildableSets = (items: ComboItem[]) => {
    if (items.length === 0) return 0;
    let minSets = Infinity;
    for (const it of items) {
      const prod = productMap.get(it.productId);
      if (!prod || it.qty <= 0) return 0;
      const sets = Math.floor(prod.stock / it.qty);
      if (sets < minSets) minSets = sets;
    }
    return minSets === Infinity ? 0 : Math.max(0, minSets);
  };

  const comboRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.combos
      .map((combo) => {
        const items = parseComboItems(combo.itemsJson);
        const regularSum =
          items.length > 0
            ? roundMoney(
                items.reduce((acc, it) => {
                  const prod = productMap.get(it.productId);
                  return acc + (prod ? prod.salePrice : it.unitPrice) * it.qty;
                }, 0),
              )
            : combo.regularPrice;
        const savings = roundMoney(Math.max(0, regularSum - combo.price));
        const savingsPct = regularSum > 0 ? Math.round((savings / regularSum) * 100) : 0;
        const availableSets = computeBuildableSets(items);
        return { combo, items, regularSum, savings, savingsPct, availableSets };
      })
      .filter((row) => {
        if (!q) return true;
        return (
          row.combo.name.toLowerCase().includes(q) ||
          (row.combo.description ?? '').toLowerCase().includes(q) ||
          row.items.some((it) => it.productName.toLowerCase().includes(q))
        );
      });
  }, [data.combos, search, productMap]);

  const kpis = useMemo(() => {
    const total = data.combos.length;
    const active = data.combos.filter((c) => c.active).length;
    const avgSavingsPct =
      comboRows.length > 0
        ? Math.round(comboRows.reduce((acc, r) => acc + r.savingsPct, 0) / comboRows.length)
        : 0;
    return { total, active, avgSavingsPct };
  }, [data.combos, comboRows]);

  const exportCombosExcel = () => {
    exportExcel(
      `nexo_pos_combos_${todayISO()}.xlsx`,
      ['Combo', 'Descripcion', 'Categoria', 'ProductosIncluidos', 'PrecioRegular', 'PrecioCombo', 'Ahorro', 'AhorroPct', 'DisponiblesArmar', 'Estado'],
      comboRows.map(({ combo, items, regularSum, savings, savingsPct, availableSets }) => [
        combo.name,
        combo.description ?? '',
        combo.category === 'todas' ? 'Toda la tienda' : CATEGORY_LABELS[combo.category],
        items.map((it) => `${it.qty}x ${it.productName}`).join(', '),
        regularSum,
        combo.price,
        savings,
        savingsPct,
        availableSets,
        combo.active ? 'Activo' : 'Pausado',
      ]),
      'Combos',
    );
  };

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setPickerProductId('');
    setPickerQty('1');
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (combo: Combo) => {
    const items = parseComboItems(combo.itemsJson);
    setEditingId(combo.id);
    setForm({
      name: combo.name,
      description: combo.description ?? '',
      category: combo.category,
      price: combo.price,
      regularPrice: combo.regularPrice,
      items,
      active: combo.active,
    });
    setPickerProductId('');
    setPickerQty('1');
    setError(null);
    setModalOpen(true);
  };

  const recalcRegular = (items: ComboItem[]) =>
    roundMoney(items.reduce((acc, it) => acc + it.qty * it.unitPrice, 0));

  const addComponent = () => {
    const prod = productMap.get(pickerProductId);
    const qty = Math.max(0.05, Number(pickerQty) || 1);
    if (!prod) return;
    setError(null);
    const existingIdx = form.items.findIndex((it) => it.productId === prod.id);
    let nextItems: ComboItem[];
    if (existingIdx >= 0) {
      nextItems = form.items.map((it, idx) =>
        idx === existingIdx ? { ...it, qty: roundMoney(it.qty + qty), unitPrice: prod.salePrice } : it,
      );
    } else {
      nextItems = [
        ...form.items,
        { productId: prod.id, productName: prod.name, qty, unitPrice: prod.salePrice },
      ];
    }
    const regularPrice = recalcRegular(nextItems);
    setForm((prev) => ({
      ...prev,
      items: nextItems,
      regularPrice,
      price: prev.price === 0 ? regularPrice : prev.price,
    }));
    setPickerProductId('');
    setPickerQty('1');
  };

  const updateComponentQty = (productId: string, qty: number) => {
    const cleanQty = Math.max(0.05, Number(qty) || 0.05);
    const nextItems = form.items.map((it) =>
      it.productId === productId ? { ...it, qty: cleanQty } : it,
    );
    setForm((prev) => ({
      ...prev,
      items: nextItems,
      regularPrice: recalcRegular(nextItems),
    }));
  };

  const removeComponent = (productId: string) => {
    const nextItems = form.items.filter((it) => it.productId !== productId);
    setForm((prev) => ({
      ...prev,
      items: nextItems,
      regularPrice: recalcRegular(nextItems),
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!form.name.trim()) {
      setError('Escribe un nombre para el combo.');
      return;
    }
    if (form.items.length < 1) {
      setError('Agrega al menos un producto al combo.');
      return;
    }
    setSaving(true);
    try {
      const regularPrice = recalcRegular(form.items);
      await saveCombo(
        storeId,
        { ...form, regularPrice },
        editingId ?? undefined,
      );
      setModalOpen(false);
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el combo.');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (combo: Combo) => {
    const items = parseComboItems(combo.itemsJson);
    await saveCombo(
      storeId,
      {
        name: combo.name,
        description: combo.description,
        category: combo.category,
        price: combo.price,
        regularPrice: combo.regularPrice,
        items,
        active: !combo.active,
      },
      combo.id,
    );
    await onReload();
  };

  const modalRegular = recalcRegular(form.items);
  const modalSavings = roundMoney(Math.max(0, modalRegular - (Number(form.price) || 0)));
  const modalSavingsPct = modalRegular > 0 ? Math.round((modalSavings / modalRegular) * 100) : 0;

  return (
    <div className="space-y-5">
      {/* KPIs */}
      <section className="grid grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Combos activos</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#0D6E62] tabular-nums">{kpis.active}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total registrados</div>
          <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">{kpis.total}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Ahorro promedio</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#B45309] tabular-nums">{kpis.avgSavingsPct}%</div>
        </div>
      </section>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Buscar combo o producto incluido..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full min-h-[40px] bg-white border border-slate-200 rounded-lg pl-9 pr-3 text-xs focus:outline-none focus:border-[#0D6E62]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={comboRows.length === 0}
            onClick={exportCombosExcel}
            className="min-h-[40px] flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold rounded-lg px-3.5 cursor-pointer"
          >
            <Download className="w-4 h-4 text-[#0D6E62]" />
            <span>Exportar Excel</span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="min-h-[40px] flex items-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg px-4 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Nuevo combo / kit</span>
          </button>
        </div>
      </div>

      {/* List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {comboRows.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            No hay combos todavía. Crea paquetes de despensa, conjuntos de ropa o juegos de electrodomésticos para venderlos en un clic desde Caja POS.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <th className="text-left font-medium px-5 py-2.5">Combo / Contenido</th>
                  <th className="text-left font-medium px-3 py-2.5">Categoría</th>
                  <th className="text-right font-medium px-3 py-2.5">Precio regular</th>
                  <th className="text-right font-medium px-3 py-2.5">Precio combo</th>
                  <th className="text-right font-medium px-3 py-2.5">Ahorro</th>
                  <th className="text-center font-medium px-3 py-2.5">Disponibles</th>
                  <th className="text-left font-medium px-3 py-2.5">Estado</th>
                  <th className="text-right font-medium px-5 py-2.5">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {comboRows.map(({ combo, items, regularSum, savings, savingsPct, availableSets }) => (
                  <tr key={combo.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2 font-semibold text-slate-900">
                        <Boxes className="w-4 h-4 text-[#0D6E62] shrink-0" />
                        <span>{combo.name}</span>
                      </div>
                      {combo.description && (
                        <div className="text-[11px] text-slate-500 mt-0.5">{combo.description}</div>
                      )}
                      <div className="text-[11px] text-slate-600 mt-1">
                        {items.map((it) => `${it.qty}× ${it.productName}`).join(' · ')}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-slate-700 whitespace-nowrap">
                      {combo.category === 'todas' ? 'General' : CATEGORY_LABELS[combo.category]}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-400 line-through whitespace-nowrap">
                      {money(regularSum)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                      {money(combo.price)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[#0D6E62] font-semibold whitespace-nowrap">
                      {savings > 0 ? `-${money(savings)} (${savingsPct}%)` : '—'}
                    </td>
                    <td className={`px-3 py-3 text-center font-mono font-bold tabular-nums whitespace-nowrap ${availableSets <= 0 ? 'text-[#B91C1C]' : availableSets <= 3 ? 'text-[#B45309]' : 'text-slate-800'}`}>
                      {availableSets}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleActive(combo)}
                        className={`text-xs font-semibold cursor-pointer ${
                          combo.active ? 'text-[#0D6E62]' : 'text-slate-400'
                        }`}
                      >
                        {combo.active ? 'Activo' : 'Pausado'}
                      </button>
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEdit(combo)}
                        className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                        title="Editar combo"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(combo.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:bg-red-50 hover:text-[#B91C1C] cursor-pointer"
                        title="Eliminar combo"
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

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden text-sm"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                {editingId ? 'Editar combo / paquete' : 'Nuevo combo / paquete'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3.5">
              {error && (
                <div className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Nombre del combo o kit *
                </label>
                <input
                  required
                  type="text"
                  placeholder="Ej. Despensa Familiar, Kit Cocina Básica..."
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Categoría</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value as PromotionScope })}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs bg-white"
                  >
                    <option value="todas">General / Varias</option>
                    {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Descripción breve</label>
                  <input
                    type="text"
                    placeholder="Opcional"
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                  />
                </div>
              </div>

              {/* Add component picker */}
              <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-700">Productos incluidos en el paquete</div>
                <div className="flex gap-2">
                  <select
                    value={pickerProductId}
                    onChange={(e) => setPickerProductId(e.target.value)}
                    className="flex-1 min-h-[38px] bg-white border border-slate-200 rounded-lg px-2.5 text-xs"
                  >
                    <option value="">Selecciona un producto...</option>
                    {activeProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {money(p.salePrice)} (Stock: {p.stock})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0.05"
                    step="0.05"
                    value={pickerQty}
                    onChange={(e) => setPickerQty(e.target.value)}
                    className="w-16 min-h-[38px] bg-white border border-slate-200 rounded-lg px-2 text-center font-mono text-xs"
                    title="Cantidad"
                  />
                  <button
                    type="button"
                    onClick={addComponent}
                    disabled={!pickerProductId}
                    className="min-h-[38px] px-3 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Agregar
                  </button>
                </div>

                {form.items.length === 0 ? (
                  <div className="text-[11px] text-slate-400 text-center py-2">
                    Aún no hay productos en este combo.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-lg">
                    {form.items.map((it) => (
                      <div key={it.productId} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-slate-900 truncate">{it.productName}</div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            {money(it.unitPrice)} c/u
                          </div>
                        </div>
                        <input
                          type="number"
                          min="0.05"
                          step="0.05"
                          value={it.qty}
                          onChange={(e) => updateComponentQty(it.productId, Number(e.target.value))}
                          className="w-14 border border-slate-200 rounded px-1.5 py-1 text-center font-mono text-xs"
                        />
                        <div className="w-16 text-right font-mono font-semibold text-slate-800 tabular-nums">
                          {money(it.qty * it.unitPrice)}
                        </div>
                        <button
                          type="button"
                          onClick={() => removeComponent(it.productId)}
                          className="p-1 text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Pricing summary */}
              <div className="grid grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Precio del combo ($) *
                  </label>
                  <input
                    required
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.price}
                    onChange={(e) => setForm({ ...form, price: Number(e.target.value) })}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-sm font-bold text-slate-900"
                  />
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono tabular-nums space-y-0.5">
                  <div className="flex justify-between text-slate-500">
                    <span>Regular:</span>
                    <span>{money(modalRegular)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-[#0D6E62]">
                    <span>Ahorro:</span>
                    <span>{modalSavings > 0 ? `-${money(modalSavings)} (${modalSavingsPct}%)` : '—'}</span>
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm({ ...form, active: e.target.checked })}
                  className="accent-[#0D6E62]"
                />
                <span>Combo activo en Caja POS</span>
              </label>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 min-h-[40px] text-xs font-medium border border-slate-200 bg-white rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 min-h-[40px] text-xs font-semibold bg-[#0D6E62] hover:bg-[#0A584E] text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Guardando...' : 'Guardar combo'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Inline Delete Confirmation Modal */}
      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-6 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900">Eliminar combo</h3>
            <p className="text-xs text-slate-600">
              Esta acción eliminará el paquete del catálogo. Los productos individuales no se modificarán.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = confirmDeleteId;
                  setConfirmDeleteId(null);
                  await deleteCombo(storeId, id);
                  await onReload();
                }}
                className="px-4 py-2 text-xs font-semibold bg-[#B91C1C] hover:bg-red-800 text-white rounded-lg cursor-pointer"
              >
                Eliminar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
