import { useMemo, useState } from 'react';
import { Download, Edit2, FileText, MessageCircle, Plus, Printer, Search, Trash2, Upload, X } from 'lucide-react';
import { Customer, StoreSnapshot } from '../../types';
import {
  exportCSV,
  exportExcel,
  formatDateShort,
  formatMoney,
  isOverdue,
  parseCsvLine,
  parseFlexibleNumber,
  todayISO,
  whatsappUrl,
} from '../../utils/format';
import { batchSaveCustomers, CustomerInput, deleteCustomer, saveCustomer } from '../../services/posStore';

interface CustomersViewProps {
  storeId: string;
  data: StoreSnapshot;
  onReload: () => Promise<void>;
}

const EMPTY: CustomerInput = {
  name: '',
  phone: '',
  email: '',
  address: '',
  rfcOrId: '',
  taxRegime: '',
  cfdiUse: '',
  creditLimit: 0,
  references: '',
  guarantorName: '',
  guarantorPhone: '',
  creditTermDays: 15,
  blockOnOverdue: true,
  notes: '',
};

export function CustomersView({ storeId, data, onReload }: CustomersViewProps) {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<CustomerInput>(EMPTY);
  const [statementTarget, setStatementTarget] = useState<Customer | null>(null);
  const [saving, setSaving] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvRows, setCsvRows] = useState<CustomerInput[]>([]);
  const [csvMsg, setCsvMsg] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data.customers;
    return data.customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.address ?? '').toLowerCase().includes(q),
    );
  }, [data.customers, search]);

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY);
    setModalOpen(true);
  };

  const openEdit = (c: Customer) => {
    setEditingId(c.id);
    setForm({
      name: c.name,
      phone: c.phone,
      email: c.email ?? '',
      address: c.address ?? '',
      rfcOrId: c.rfcOrId ?? '',
      taxRegime: c.taxRegime ?? '',
      cfdiUse: c.cfdiUse ?? '',
      creditLimit: c.creditLimit,
      references: c.references ?? '',
      guarantorName: c.guarantorName ?? '',
      guarantorPhone: c.guarantorPhone ?? '',
      creditTermDays: c.creditTermDays ?? 15,
      blockOnOverdue: c.blockOnOverdue ?? true,
      notes: c.notes ?? '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      await saveCustomer(storeId, form, editingId ?? undefined);
      setModalOpen(false);
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (c: Customer) => {
    await deleteCustomer(storeId, c.id);
    await onReload();
  };

  const exportCustomersExcel = () => {
    exportExcel(
      `nexo_pos_clientes_${todayISO()}.xlsx`,
      ['Nombre', 'Telefono', 'Correo', 'Direccion', 'RFC', 'LimiteCredito', 'SaldoActual', 'Disponible', 'PlazoDias', 'Puntos', 'Aval', 'Notas'],
      filtered.map((c) => [
        c.name,
        c.phone,
        c.email ?? '',
        c.address ?? '',
        c.rfcOrId ?? '',
        c.creditLimit,
        c.creditBalance,
        Math.max(0, c.creditLimit - c.creditBalance),
        c.creditTermDays ?? 15,
        c.points,
        c.guarantorName ?? '',
        c.notes ?? '',
      ]),
      'Clientes',
    );
  };

  const downloadCsvTemplate = () => {
    exportCSV(
      'plantilla_clientes_nexo_pos.csv',
      [
        'nombre',
        'telefono',
        'correo',
        'direccion',
        'rfc_o_id',
        'limite_credito',
        'saldo_inicial',
        'plazo_dias',
        'bloquear_vencido',
        'puntos',
        'aval_nombre',
        'aval_telefono',
        'referencias',
        'notas',
      ],
      [
        [
          'María López Hernández',
          '5512345678',
          'maria@ejemplo.com',
          'Av. Hidalgo 123, Centro',
          'LOHM850101XXX',
          5000,
          0,
          15,
          'si',
          0,
          'Juan López',
          '5587654321',
          'Vecina de local 4',
          'Cliente frecuente',
        ],
        [
          'Carlos Ramírez Torres',
          '5598765432',
          '',
          'Calle Reforma 45',
          '',
          3000,
          450,
          30,
          'si',
          20,
          '',
          '',
          'Trabajo: Taller Norte',
          'Saldo migrado de libreta',
        ],
      ],
    );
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
        setCsvMsg('El archivo CSV debe incluir encabezados y al menos una fila de cliente.');
        return;
      }
      const parsed: CustomerInput[] = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i]);
        const name = (cols[0] ?? '').trim();
        if (!name) continue;
        const blockRaw = (cols[8] ?? 'si').trim().toLowerCase();
        const blockOnOverdue = !['no', 'false', '0'].includes(blockRaw);
        parsed.push({
          name,
          phone: (cols[1] ?? '').trim(),
          email: (cols[2] ?? '').trim(),
          address: (cols[3] ?? '').trim(),
          rfcOrId: (cols[4] ?? '').trim(),
          creditLimit: Math.max(0, parseFlexibleNumber(cols[5], 0)),
          creditBalance: Math.max(0, parseFlexibleNumber(cols[6], 0)),
          creditTermDays: Math.max(0, Math.round(parseFlexibleNumber(cols[7], 15))),
          blockOnOverdue,
          points: Math.max(0, Math.round(parseFlexibleNumber(cols[9], 0))),
          guarantorName: (cols[10] ?? '').trim(),
          guarantorPhone: (cols[11] ?? '').trim(),
          references: (cols[12] ?? '').trim(),
          notes: (cols[13] ?? '').trim(),
        });
      }
      setCsvRows(parsed);
      setCsvMsg(
        parsed.length > 0
          ? `Listos ${parsed.length} clientes para importar.`
          : 'No se encontraron filas válidas con nombre.',
      );
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleConfirmCsvImport = async () => {
    if (csvRows.length === 0) return;
    setImporting(true);
    try {
      const count = await batchSaveCustomers(storeId, csvRows);
      setCsvOpen(false);
      setCsvRows([]);
      setCsvMsg(null);
      setImportNotice(`Se importaron ${count} clientes correctamente.`);
      await onReload();
    } catch (err) {
      setCsvMsg(err instanceof Error ? err.message : 'No se pudieron importar los clientes.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-4">
      {importNotice && (
        <div className="flex items-center justify-between gap-3 bg-[#E6F4F2] border border-[#0D6E62]/30 text-[#0A584E] text-xs font-medium px-4 py-2.5 rounded-lg">
          <span>{importNotice}</span>
          <button type="button" onClick={() => setImportNotice(null)} className="text-[#0A584E] cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <div className="flex flex-col sm:flex-row gap-3 justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Buscar cliente por nombre o teléfono..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full min-h-[40px] bg-white border border-slate-200 rounded-lg pl-9 pr-3 text-sm focus:outline-none focus:border-[#0D6E62]"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={exportCustomersExcel}
            disabled={filtered.length === 0}
            className="min-h-[40px] flex items-center justify-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold rounded-lg px-3.5 cursor-pointer"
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
            className="min-h-[40px] flex items-center justify-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg px-3.5 cursor-pointer"
          >
            <Upload className="w-4 h-4 text-[#0D6E62]" />
            <span>Importar CSV</span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="min-h-[40px] flex items-center justify-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg px-4 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Nuevo cliente</span>
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            Aún no hay clientes registrados.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500">
                  <th className="text-left font-medium px-5 py-2.5">Cliente</th>
                  <th className="text-left font-medium px-3 py-2.5">Contacto</th>
                  <th className="text-right font-medium px-3 py-2.5">Límite</th>
                  <th className="text-right font-medium px-3 py-2.5">Saldo actual</th>
                  <th className="text-right font-medium px-3 py-2.5">Disponible</th>
                  <th className="text-right font-medium px-3 py-2.5">Puntos</th>
                  <th className="text-right font-medium px-5 py-2.5">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((c) => {
                  const available = Math.max(0, c.creditLimit - c.creditBalance);
                  const hasOverdue = data.receivables.some(
                    (r) => r.customerId === c.id && isOverdue(r.nextDueDate, r.balanceDue),
                  );
                  return (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{c.name}</span>
                          {hasOverdue && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-red-50 text-[#B91C1C] border border-red-200 text-[10px] font-semibold">
                              Con adeudo vencido
                            </span>
                          )}
                        </div>
                        {c.address && <div className="text-[11px] text-slate-500 truncate max-w-[240px]">{c.address}</div>}
                        {(c.guarantorName || c.creditTermDays) && (
                          <div className="text-[10px] text-slate-400">
                            {c.creditTermDays ? `Plazo: ${c.creditTermDays}d` : ''}
                            {c.creditTermDays && c.guarantorName ? ' · ' : ''}
                            {c.guarantorName ? `Aval: ${c.guarantorName}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-600 font-mono whitespace-nowrap">
                        {c.phone || '—'}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-xs text-slate-600">
                        {money(c.creditLimit)}
                      </td>
                      <td className={`px-3 py-3 text-right font-mono tabular-nums text-xs font-semibold ${c.creditBalance > 0 ? 'text-[#B45309]' : 'text-slate-500'}`}>
                        {money(c.creditBalance)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-xs text-[#0D6E62]">
                        {money(available)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-xs text-slate-600">
                        {c.points}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {c.phone && (
                            <a
                              href={whatsappUrl(c.phone, `Hola ${c.name}, te escribimos de ${data.store?.name ?? 'nuestra tienda'}.`)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 rounded-lg text-[#0D6E62] hover:bg-[#E6F4F2]"
                              title="WhatsApp"
                            >
                              <MessageCircle className="w-4 h-4" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => setStatementTarget(c)}
                            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                            title="Estado de cuenta"
                          >
                            <FileText className="w-4 h-4" />
                          </button>
                          <button type="button" onClick={() => openEdit(c)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer" title="Editar">
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button type="button" onClick={() => handleDelete(c)} className="p-1.5 rounded-lg text-slate-400 hover:bg-red-50 hover:text-[#B91C1C] cursor-pointer">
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
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleSave} className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 space-y-3.5 text-sm">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                {editingId ? 'Editar cliente' : 'Registrar cliente'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Nombre completo *</label>
              <input
                required
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Teléfono / WhatsApp</label>
                <input
                  type="text"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Límite de crédito ($)</label>
                <input
                  type="number"
                  min="0"
                  step="50"
                  value={form.creditLimit}
                  onChange={(e) => setForm({ ...form, creditLimit: Number(e.target.value) })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Plazo crédito (días)</label>
                <input
                  type="number"
                  min="0"
                  max="365"
                  step="1"
                  value={form.creditTermDays ?? 15}
                  onChange={(e) => setForm({ ...form, creditTermDays: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Dirección (entregas / cobranza)</label>
              <input
                type="text"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Correo electrónico</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Identificación / RFC</label>
                <input
                  type="text"
                  value={form.rfcOrId}
                  onChange={(e) => setForm({ ...form, rfcOrId: e.target.value.toUpperCase() })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs uppercase"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Régimen fiscal</label>
                <input
                  type="text"
                  maxLength={120}
                  placeholder="Ej. 616 - Sin obligaciones"
                  value={form.taxRegime ?? ''}
                  onChange={(e) => setForm({ ...form, taxRegime: e.target.value })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Uso de CFDI</label>
                <input
                  type="text"
                  maxLength={120}
                  placeholder="Ej. G03 / S01"
                  value={form.cfdiUse ?? ''}
                  onChange={(e) => setForm({ ...form, cfdiUse: e.target.value })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Aval / testigo</label>
                <input
                  type="text"
                  placeholder="Nombre del aval"
                  value={form.guarantorName ?? ''}
                  onChange={(e) => setForm({ ...form, guarantorName: e.target.value })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Teléfono del aval</label>
                <input
                  type="text"
                  placeholder="Teléfono"
                  value={form.guarantorPhone ?? ''}
                  onChange={(e) => setForm({ ...form, guarantorPhone: e.target.value })}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Referencias personales</label>
              <input
                type="text"
                placeholder="Ej. Familiar, vecino o trabajo con teléfono"
                value={form.references ?? ''}
                onChange={(e) => setForm({ ...form, references: e.target.value })}
                className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.blockOnOverdue ?? true}
                onChange={(e) => setForm({ ...form, blockOnOverdue: e.target.checked })}
                className="accent-[#0D6E62]"
              />
              <span>Bloquear nuevas ventas a crédito si tiene adeudo vencido</span>
            </label>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Notas adicionales</label>
              <textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg cursor-pointer">
                Cancelar
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] text-white rounded-lg cursor-pointer disabled:opacity-50">
                Guardar cliente
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CUSTOMER ACCOUNT STATEMENT MODAL */}
      {statementTarget && (() => {
        const custSales = data.sales.filter(
          (s) => s.status !== 'cancelada' && s.saleType !== 'cotizacion' && s.customerId === statementTarget.id,
        );
        const custCxC = data.receivables.filter((r) => r.customerId === statementTarget.id);
        const custReturns = data.returns.filter((r) => r.customerId === statementTarget.id);
        const totalPurchased = custSales.reduce((acc, s) => acc + s.total, 0);
        const totalPaidCxC = custCxC.reduce((acc, r) => acc + r.paidAmount, 0);
        const totalReturns = custReturns.reduce((acc, r) => acc + r.amount, 0);
        const available = Math.max(0, statementTarget.creditLimit - statementTarget.creditBalance);
        const activeCxC = custCxC.filter((r) => r.balanceDue > 0.01);

        const waMsg = [
          `*${data.store?.name ?? 'Nexo POS'}* — Estado de cuenta`,
          `Cliente: ${statementTarget.name}`,
          `Saldo actual: ${money(statementTarget.creditBalance)}`,
          `Crédito disponible: ${money(available)}`,
          `Total histórico comprado: ${money(totalPurchased)}`,
          activeCxC.length > 0 ? '' : '¡Tu cuenta está al corriente!',
          ...activeCxC.map(
            (r) => `• ${r.folio}: Resta ${money(r.balanceDue)} (Próx. venc. ${formatDateShort(r.nextDueDate)})`,
          ),
        ]
          .filter((l) => l !== undefined)
          .join('\n');

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
              <div className="no-print px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h3 className="font-display text-base font-bold text-slate-900">
                    Estado de cuenta · {statementTarget.name}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {statementTarget.phone || 'Sin teléfono'}
                    {statementTarget.address ? ` · ${statementTarget.address}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStatementTarget(null)}
                  className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-5 text-xs">
                {(statementTarget.guarantorName || statementTarget.references || statementTarget.rfcOrId) && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1 text-[11px] text-slate-600">
                    {statementTarget.rfcOrId && (
                      <div><span className="font-semibold text-slate-800">ID / RFC:</span> <span className="font-mono">{statementTarget.rfcOrId}</span></div>
                    )}
                    {statementTarget.guarantorName && (
                      <div>
                        <span className="font-semibold text-slate-800">Aval / Testigo:</span> {statementTarget.guarantorName}
                        {statementTarget.guarantorPhone ? ` (${statementTarget.guarantorPhone})` : ''}
                      </div>
                    )}
                    {statementTarget.references && (
                      <div><span className="font-semibold text-slate-800">Referencias:</span> {statementTarget.references}</div>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="border border-slate-200 rounded-xl p-3">
                    <div className="text-[11px] text-slate-500">Total comprado</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                      {money(totalPurchased)}
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-xl p-3">
                    <div className="text-[11px] text-slate-500">Abonado en CxC</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-[#0D6E62] tabular-nums">
                      {money(totalPaidCxC)}
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-xl p-3">
                    <div className="text-[11px] text-slate-500">Saldo actual</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-[#B45309] tabular-nums">
                      {money(statementTarget.creditBalance)}
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-xl p-3">
                    <div className="text-[11px] text-slate-500">Disponible</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-[#0D6E62] tabular-nums">
                      {money(available)}
                    </div>
                  </div>
                </div>

                <div>
                  <h4 className="font-display text-sm font-bold text-slate-900 mb-2">
                    Cuentas por cobrar ({custCxC.length})
                  </h4>
                  {custCxC.length === 0 ? (
                    <div className="text-slate-400 py-2">Sin cuentas de crédito o apartado.</div>
                  ) : (
                    <table className="w-full text-xs border border-slate-200 rounded-lg overflow-hidden">
                      <thead className="bg-slate-50 text-slate-500">
                        <tr>
                          <th className="text-left px-3 py-2 font-medium">Folio</th>
                          <th className="text-left px-3 py-2 font-medium">Vence</th>
                          <th className="text-right px-3 py-2 font-medium">Abonado</th>
                          <th className="text-right px-3 py-2 font-medium">Saldo</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {custCxC.map((r) => (
                          <tr key={r.id}>
                            <td className="px-3 py-2 font-mono font-semibold text-slate-900">{r.folio}</td>
                            <td className="px-3 py-2 text-slate-600">
                              {r.balanceDue <= 0.01 ? 'Liquidada' : formatDateShort(r.nextDueDate)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-[#0D6E62]">
                              {money(r.paidAmount)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-slate-900">
                              {money(r.balanceDue)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div>
                  <h4 className="font-display text-sm font-bold text-slate-900 mb-2">
                    Historial de compras ({custSales.length})
                  </h4>
                  {custSales.length === 0 ? (
                    <div className="text-slate-400 py-2">Sin compras vinculadas a este cliente.</div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                      {custSales.slice(0, 15).map((s) => (
                        <div key={s.id} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-mono font-semibold text-slate-900">
                              {s.folio} · <span className="font-sans font-normal capitalize text-slate-600">{s.saleType}</span>
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">{s.itemsSummary}</div>
                          </div>
                          <div className="text-right shrink-0 font-mono tabular-nums">
                            <div className="font-bold text-slate-900">{money(s.total)}</div>
                            <div className="text-[10px] text-slate-400">{formatDateShort(s.createdAt)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {custReturns.length > 0 && (
                  <div>
                    <h4 className="font-display text-sm font-bold text-slate-900 mb-1">
                      Devoluciones / Notas de crédito ({custReturns.length} · {money(totalReturns)})
                    </h4>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                      {custReturns.map((ret) => (
                        <div key={ret.id} className="px-3 py-2 flex justify-between gap-2">
                          <span className="text-slate-700">{ret.folio} · {ret.productName}</span>
                          <span className="font-mono font-semibold text-[#B45309] tabular-nums">{money(ret.amount)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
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
                  href={whatsappUrl(statementTarget.phone, waMsg)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 min-h-[40px] flex items-center justify-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Enviar por WhatsApp</span>
                </a>
              </div>
            </div>
          </div>
        );
      })()}

      {/* CSV IMPORT MODAL */}
      {csvOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden text-sm">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">Importar clientes desde CSV</h3>
                <p className="text-xs text-slate-500">Carga tu cartera desde Excel o libreta digital en segundos.</p>
              </div>
              <button type="button" onClick={() => setCsvOpen(false)} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                <div className="text-slate-600 max-w-sm">
                  Descarga la plantilla con columnas listas (nombre, teléfono, límite, saldo inicial, plazo, aval y notas).
                </div>
                <button
                  type="button"
                  onClick={downloadCsvTemplate}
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
                  onChange={handleCsvFile}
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
                          <th className="text-left px-3 py-1.5 font-medium">Nombre</th>
                          <th className="text-left px-2 py-1.5 font-medium">Teléfono</th>
                          <th className="text-right px-2 py-1.5 font-medium">Límite</th>
                          <th className="text-right px-2 py-1.5 font-medium">Saldo ini.</th>
                          <th className="text-right px-3 py-1.5 font-medium">Plazo</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {csvRows.slice(0, 10).map((row, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-1.5 font-semibold text-slate-800">{row.name}</td>
                            <td className="px-2 py-1.5 font-mono text-slate-600">{row.phone || '—'}</td>
                            <td className="px-2 py-1.5 text-right font-mono tabular-nums">{money(row.creditLimit)}</td>
                            <td className="px-2 py-1.5 text-right font-mono tabular-nums">{money(row.creditBalance ?? 0)}</td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">{row.creditTermDays ?? 0}d</td>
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
                onClick={handleConfirmCsvImport}
                className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] hover:bg-[#0A584E] text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                {importing ? 'Importando...' : `Importar ${csvRows.length} clientes`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
