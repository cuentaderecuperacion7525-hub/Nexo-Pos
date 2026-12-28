import { Building2, Lock, Package, Truck, X } from 'lucide-react';
import { Branch, Product, StockTransfer, UNIT_LABELS } from '../types';
import { DEFAULT_BRANCH_ID, getProductStockForBranch } from '../services/posStore';
import { roundMoney } from '../utils/format';

interface BranchStockModalProps {
  product: Product;
  branches: Branch[];
  stockTransfers: StockTransfer[];
  activeBranchId: string;
  defaultBranchId?: string;
  onClose: () => void;
}

export function BranchStockModal({
  product,
  branches,
  stockTransfers,
  activeBranchId,
  defaultBranchId = DEFAULT_BRANCH_ID,
  onClose,
}: BranchStockModalProps) {
  const activeBranches = branches.filter((b) => b.active);
  const unit = UNIT_LABELS[product.unit] ?? product.unit;
  const minStock = Number(product.minStock) || 0;

  const rows = activeBranches.map((branch) => {
    const qty = getProductStockForBranch(product, branch.id, defaultBranchId);
    const incoming = roundMoney(
      stockTransfers.reduce((acc, t) => {
        if (t.status !== 'en_transito') return acc;
        if (t.productId !== product.id || t.toBranchId !== branch.id) return acc;
        const pending = Math.max(0, t.qty - (Number(t.receivedQty) || 0));
        return acc + pending;
      }, 0),
    );
    const isCurrent = branch.id === activeBranchId;
    return {
      branch,
      qty,
      incoming,
      isCurrent,
    };
  });

  const orderedRows = [...rows].sort((a, b) => {
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
    if (b.qty !== a.qty) return b.qty - a.qty;
    return a.branch.name.localeCompare(b.branch.name);
  });

  const totalStock = roundMoney(rows.reduce((acc, r) => acc + r.qty, 0));
  const totalIncoming = roundMoney(rows.reduce((acc, r) => acc + r.incoming, 0));
  const branchesWithStock = rows.filter((r) => r.qty > 0).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 max-w-md w-full overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0D6E62]">
              <Building2 className="w-4 h-4 shrink-0" />
              <span>Existencia por sucursal</span>
            </div>
            <h3 className="mt-1 font-display text-base font-bold text-slate-900 leading-snug truncate">
              {product.name}
            </h3>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-slate-500">
              <span>SKU: {product.sku}</span>
              {product.barcode && <span>· Cód: {product.barcode}</span>}
              <span>· {unit}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer shrink-0"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3 max-h-[60vh] overflow-y-auto">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <Package className="w-3.5 h-3.5 text-[#0D6E62]" />
                <span>Total en red</span>
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold text-slate-900 tabular-nums">
                {totalStock} <span className="text-xs font-medium text-slate-500">{unit}</span>
              </div>
              <div className="text-[10px] text-slate-500">
                En {branchesWithStock} de {activeBranches.length}{' '}
                {activeBranches.length === 1 ? 'sucursal' : 'sucursales'}
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <Truck className="w-3.5 h-3.5 text-amber-600" />
                <span>En tránsito</span>
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold text-slate-900 tabular-nums">
                {totalIncoming} <span className="text-xs font-medium text-slate-500">{unit}</span>
              </div>
              <div className="text-[10px] text-slate-500">
                {totalIncoming > 0 ? 'Traspasos pendientes' : 'Sin envíos activos'}
              </div>
            </div>
          </div>

          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
            {orderedRows.map(({ branch, qty, incoming, isCurrent }) => {
              const statusLabel = qty <= 0 ? 'Sin stock' : qty <= minStock ? 'Bajo' : 'Disponible';
              const statusColor =
                qty <= 0
                  ? 'text-[#B91C1C] bg-red-50 border-red-200'
                  : qty <= minStock
                    ? 'text-[#B45309] bg-amber-50 border-amber-200'
                    : 'text-[#0D6E62] bg-[#E6F4F2] border-[#0D6E62]/20';
              return (
                <div
                  key={branch.id}
                  className={`px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                    isCurrent ? 'bg-[#E6F4F2]/40' : 'bg-white'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-semibold text-slate-900 truncate">
                        {branch.name}
                      </span>
                      {isCurrent && (
                        <span className="text-[10px] font-semibold text-[#0D6E62] bg-white border border-[#0D6E62]/30 rounded px-1.5 py-0.5">
                          Esta tienda
                        </span>
                      )}
                    </div>
                    {incoming > 0 && (
                      <div className="mt-0.5 text-[11px] font-mono text-amber-700 tabular-nums">
                        +{incoming} {unit} en tránsito hacia aquí
                      </div>
                    )}
                  </div>

                  <div className="text-right shrink-0">
                    <div
                      className={`font-mono text-sm font-bold tabular-nums ${
                        qty <= 0 ? 'text-[#B91C1C]' : qty <= minStock ? 'text-[#B45309]' : 'text-slate-900'
                      }`}
                    >
                      {qty} <span className="text-[11px] font-medium text-slate-500">{unit}</span>
                    </div>
                    <span
                      className={`inline-block mt-0.5 text-[10px] font-semibold px-1.5 py-0.2 rounded border ${statusColor}`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <Lock className="w-3.5 h-3.5 shrink-0 text-slate-400" />
            <span>
              Consulta de solo lectura: solo muestra existencias por sucursal (sin costos, precios, caja ni ventas de otras tiendas).
            </span>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-4 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
