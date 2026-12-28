import { useState } from 'react';
import { AlertCircle, Calculator, CheckCircle2, Download, Printer, X } from 'lucide-react';
import { CashMovement, CashSession, StoreSnapshot } from '../../types';
import { exportExcel, formatDateTime, formatMoney, roundMoney, todayISO, toTimestampMs } from '../../utils/format';
import { addCashMovement, closeCashSession, openCashSession } from '../../services/posStore';

const DENOMINATIONS = [1000, 500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5];

interface CashControlViewProps {
  storeId: string;
  data: StoreSnapshot;
  onReload: () => Promise<void>;
  operatorLabel?: string;
  branchName?: string;
  isSupervisor?: boolean;
  maxCashWithdrawalNoAuth?: number;
  onRequestSupervisorAuth?: (proceed: () => void, reason?: string) => void;
  onCashOpened?: () => void;
}

export function CashControlView({
  storeId,
  data,
  onReload,
  operatorLabel,
  branchName = 'Matriz',
  isSupervisor = true,
  maxCashWithdrawalNoAuth = 0,
  onRequestSupervisorAuth,
  onCashOpened,
}: CashControlViewProps) {
  const openSessions = data.cashSessions.filter((s) => s.status === 'abierta');
  const activeSession = openSessions[0] ?? null;
  const closedSessions = data.cashSessions.filter((s) => s.status === 'cerrada');

  const [openingFund, setOpeningFund] = useState('500');
  const [openNotes, setOpenNotes] = useState('');

  const [movType, setMovType] = useState<'entrada' | 'salida'>('salida');
  const [movCat, setMovCat] = useState<CashMovement['category']>('retiro');
  const [movAmount, setMovAmount] = useState('');
  const [movDesc, setMovDesc] = useState('');

  const [countedCash, setCountedCash] = useState('');
  const [closeNotes, setCloseNotes] = useState('');
  const [counterOpen, setCounterOpen] = useState(false);
  const [denomCounts, setDenomCounts] = useState<Record<string, string>>({});
  const [reportSession, setReportSession] = useState<CashSession | null>(null);
  const [notice, setNotice] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const counterTotal = roundMoney(
    DENOMINATIONS.reduce((acc, d) => acc + d * Math.max(0, Number(denomCounts[String(d)]) || 0), 0),
  );

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);

  const expectedCashRounded = activeSession ? roundMoney(activeSession.expectedCash) : 0;
  const hasRemainingCash = activeSession !== null && Math.abs(expectedCashRounded) > 0.009;
  const countedNum = countedCash === '' ? 0 : roundMoney(Number(countedCash) || 0);
  const hasCountedCash = countedCash !== '' && Math.abs(countedNum) > 0.009;
  const canCloseCash = Boolean(activeSession) && !hasRemainingCash && !hasCountedCash;
  const activeOpenedMs = activeSession ? toTimestampMs(activeSession.openedAt) : 0;
  const activeOpenHours = activeOpenedMs > 0 ? Math.max(0, (Date.now() - activeOpenedMs) / 3600000) : 0;

  const sessionMovements = activeSession
    ? data.cashMovements.filter((m) => m.cashSessionId === activeSession.id)
    : [];

  const exportCashSessionsExcel = (sessionsToExport: CashSession[], label: string) => {
    exportExcel(
      `nexo_pos_cortes_caja_${label}_${todayISO()}.xlsx`,
      [
        'Estado',
        'Sucursal',
        'Apertura',
        'Cierre',
        'Abrio',
        'Cerro',
        'FondoInicial',
        'VentasEfectivo',
        'EnganchesEfectivo',
        'AbonosCxCEfectivo',
        'EntradasManuales',
        'SalidasYPagosCxP',
        'EfectivoEsperado',
        'EfectivoContado',
        'Diferencia',
        'Tarjeta',
        'Transferencia',
        'Vales',
        'Notas',
      ],
      sessionsToExport.map((c) => [
        c.status,
        c.branchName ?? branchName,
        formatDateTime(c.openedAt),
        c.closedAt ? formatDateTime(c.closedAt) : '',
        c.openedBy,
        c.closedBy ?? '',
        c.openingFund,
        c.cashSales,
        c.creditDownPayments,
        c.receivableCollectionsCash,
        c.cashIn,
        roundMoney(c.cashOut + c.payablePaymentsCash),
        c.expectedCash,
        c.countedCash ?? '',
        c.difference ?? '',
        c.cardSales,
        c.transferSales,
        c.voucherSales ?? 0,
        c.notes ?? '',
      ]),
      'Cortes de caja',
    );
  };

  const handleOpen = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (openSessions.length > 0) {
      setNotice({
        kind: 'error',
        text: 'Ya hay una caja abierta. Retira todo su efectivo y ciérrala antes de abrir otra.',
      });
      return;
    }
    setBusy(true);
    try {
      await openCashSession(storeId, Number(openingFund) || 0, openNotes, operatorLabel);
      setOpenNotes('');
      setNotice({ kind: 'ok', text: 'Caja abierta correctamente.' });
      await onReload();
      onCashOpened?.();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo abrir la caja.',
      });
    } finally {
      setBusy(false);
    }
  };

  const executeMovement = async (amt: number) => {
    if (!activeSession) return;
    setBusy(true);
    try {
      await addCashMovement(storeId, activeSession, movType, movCat, amt, movDesc || `${movType} manual`, operatorLabel);
      setMovAmount('');
      setMovDesc('');
      setNotice({
        kind: 'ok',
        text: movType === 'salida' ? `Salida de ${money(amt)} registrada.` : `Entrada de ${money(amt)} registrada.`,
      });
      await onReload();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo registrar el movimiento.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    setNotice(null);
    const amt = roundMoney(Number(movAmount) || 0);
    if (amt <= 0) return;
    if (
      movType === 'salida' &&
      !isSupervisor &&
      maxCashWithdrawalNoAuth > 0 &&
      amt > maxCashWithdrawalNoAuth + 0.009
    ) {
      const reason = `El retiro de ${money(amt)} supera tu límite sin autorización (${money(maxCashWithdrawalNoAuth)}). Autoriza con dueño o administrador.`;
      if (onRequestSupervisorAuth) {
        onRequestSupervisorAuth(() => {
          void executeMovement(amt);
        }, reason);
        return;
      }
      setNotice({ kind: 'error', text: reason });
      return;
    }
    await executeMovement(amt);
  };

  const handleWithdrawAll = () => {
    if (!activeSession || expectedCashRounded <= 0) return;
    setNotice(null);
    setMovType('salida');
    setMovCat('retiro');
    setMovAmount(expectedCashRounded.toFixed(2));
    setMovDesc('Retiro total para cierre de caja');
  };

  const handleClose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    setNotice(null);
    if (hasRemainingCash) {
      setNotice({
        kind: 'error',
        text: `No se puede cerrar la caja porque todavía hay ${money(expectedCashRounded)} en ella. Realiza el retiro total para dejarla en $0.00.`,
      });
      return;
    }
    if (countedCash === '' || hasCountedCash) {
      setNotice({
        kind: 'error',
        text: 'Confirma que el efectivo contado en el cajón es $0.00 antes de cerrar la caja.',
      });
      return;
    }
    setBusy(true);
    try {
      await closeCashSession(storeId, activeSession, 0, closeNotes, operatorLabel);
      setCountedCash('');
      setCloseNotes('');
      setNotice({ kind: 'ok', text: 'Caja cerrada correctamente en $0.00 (Corte Z).' });
      await onReload();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo cerrar la caja.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div
          className={`flex items-start gap-2.5 text-xs rounded-xl px-4 py-3 border ${
            notice.kind === 'error'
              ? 'bg-red-50 border-red-200 text-[#B91C1C]'
              : 'bg-[#E6F4F2] border-[#0D6E62]/30 text-[#0D6E62]'
          }`}
        >
          {notice.kind === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {openSessions.length > 1 && (
        <div className="flex items-start gap-2.5 text-xs rounded-xl px-4 py-3 border bg-amber-50 border-amber-200 text-[#B45309]">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Hay {openSessions.length} cajas abiertas detectadas. Cierra cada una en $0.00 antes de abrir una nueva.
          </span>
        </div>
      )}
      {!activeSession ? (
        <form onSubmit={handleOpen} className="bg-white border border-slate-200 rounded-xl p-6 max-w-md space-y-4">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Abrir turno de caja — {branchName}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Ingresa el fondo inicial de efectivo en el cajón para comenzar a registrar ventas, enganches y abonos en esta sucursal.
            </p>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Fondo inicial ({currency})</label>
            <input
              required
              type="number"
              min="0"
              step="0.01"
              value={openingFund}
              onChange={(e) => setOpeningFund(e.target.value)}
              className="w-full min-h-[44px] border border-slate-200 rounded-lg px-3 font-mono text-base"
            />
          </div>
          <input
            type="text"
            placeholder="Nota de apertura (opcional)"
            value={openNotes}
            onChange={(e) => setOpenNotes(e.target.value)}
            className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] bg-[#0D6E62] hover:bg-[#0A584E] text-white text-sm font-semibold rounded-lg cursor-pointer disabled:opacity-50"
          >
            Abrir caja ahora
          </button>
        </form>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Live Corte X */}
          <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            {!isSupervisor && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-[#B45309]">
                Ya hay una caja abierta en curso. No puedes abrir otra hasta retirar todo su efectivo y cerrarla en <strong>$0.00</strong>.
              </div>
            )}
            {activeOpenHours >= 24 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" />
                <span>
                  Este turno lleva <strong className="font-mono">{Math.floor(activeOpenHours)} h</strong> ({Math.floor(activeOpenHours / 24)} {Math.floor(activeOpenHours / 24) === 1 ? 'día' : 'días'}) abierto. Se recomienda retirar todo el efectivo y registrar el Corte Z para evitar mezclar ventas de distintos días.
                </span>
              </div>
            )}
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Corte X — Turno activo ({activeSession.branchName || branchName})
                </h2>
                <p className="text-xs text-slate-500">
                  {isSupervisor
                    ? `Abierta por ${activeSession.openedBy} · ${formatDateTime(activeSession.openedAt)}`
                    : `Turno iniciado · ${formatDateTime(activeSession.openedAt)}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => exportCashSessionsExcel([activeSession], 'corte_x')}
                  className="inline-flex items-center gap-1.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg px-2.5 py-1.5 cursor-pointer"
                  title="Exportar Corte X a Excel"
                >
                  <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                  <span>Exportar Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => setReportSession(activeSession)}
                  className="inline-flex items-center gap-1.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg px-2.5 py-1.5 cursor-pointer"
                  title="Imprimir Corte X"
                >
                  <Printer className="w-3.5 h-3.5 text-[#0D6E62]" />
                  <span>Corte X</span>
                </button>
                <span className="text-xs font-semibold text-[#0D6E62]">Abierta</span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 border-y border-slate-100 py-4 text-xs tabular-nums">
              <div>
                <div className="text-slate-500">Fondo inicial</div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-900">{money(activeSession.openingFund)}</div>
              </div>
              <div>
                <div className="text-slate-500">Ventas efectivo</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#0D6E62]">{money(activeSession.cashSales)}</div>
              </div>
              <div>
                <div className="text-slate-500">Enganches efectivo</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#0D6E62]">{money(activeSession.creditDownPayments)}</div>
              </div>
              <div>
                <div className="text-slate-500">Abonos CxC efectivo</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#0D6E62]">{money(activeSession.receivableCollectionsCash)}</div>
              </div>
              <div>
                <div className="text-slate-500">Entradas manuales</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#0D6E62]">{money(activeSession.cashIn)}</div>
              </div>
              <div>
                <div className="text-slate-500">Salidas y pagos CxP</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#B91C1C]">
                  -{money(activeSession.cashOut + activeSession.payablePaymentsCash)}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-xs text-slate-500">Efectivo esperado en cajón</div>
                <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  {money(activeSession.expectedCash)}
                </div>
              </div>
              <div className="text-right text-xs text-slate-500 font-mono tabular-nums space-y-0.5">
                <div>Tarjeta: {money(activeSession.cardSales)}</div>
                <div>Transferencia: {money(activeSession.transferSales)}</div>
                {(activeSession.voucherSales ?? 0) > 0 && (
                  <div>Vales: {money(activeSession.voucherSales ?? 0)}</div>
                )}
              </div>
            </div>

            {/* Movements list */}
            {sessionMovements.length > 0 && (
              <div className="pt-3 border-t border-slate-100">
                <div className="text-xs font-semibold text-slate-700 mb-2">Movimientos del turno</div>
                <div className="divide-y divide-slate-100 text-xs">
                  {sessionMovements.map((m) => (
                    <div key={m.id} className="py-2 flex justify-between gap-2">
                      <div>
                        <span className="font-medium text-slate-900">{m.description}</span>
                        <span className="text-slate-400"> · {m.category}</span>
                      </div>
                      <span className={`font-mono font-semibold tabular-nums ${m.type === 'entrada' ? 'text-[#0D6E62]' : 'text-[#B91C1C]'}`}>
                        {m.type === 'entrada' ? '+' : '-'}{money(m.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right column: Movement + Corte Z */}
          <div className="xl:col-span-5 space-y-5">
            <form onSubmit={handleMovement} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">Entrada / salida de efectivo</h3>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={movType}
                  onChange={(e) => setMovType(e.target.value as 'entrada' | 'salida')}
                  className="min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs bg-white"
                >
                  <option value="salida">Salida (-)</option>
                  <option value="entrada">Entrada (+)</option>
                </select>
                <select
                  value={movCat}
                  onChange={(e) => setMovCat(e.target.value as CashMovement['category'])}
                  className="min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs bg-white"
                >
                  <option value="retiro">Retiro</option>
                  <option value="gasto">Gasto menor</option>
                  <option value="proveedor">Pago proveedor</option>
                  <option value="fondo">Refuerzo fondo</option>
                  <option value="otro">Otro</option>
                </select>
              </div>
              <input
                required
                type="number"
                step="0.01"
                min="0.01"
                placeholder="Monto $"
                value={movAmount}
                onChange={(e) => setMovAmount(e.target.value)}
                className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 font-mono text-sm"
              />
              <input
                required
                type="text"
                placeholder="Concepto"
                value={movDesc}
                onChange={(e) => setMovDesc(e.target.value)}
                className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[40px] bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50"
              >
                Registrar movimiento
              </button>
            </form>

            <form onSubmit={handleClose} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-slate-900">Corte Z — Cierre definitivo</h3>
                <span
                  className={`text-[11px] font-semibold ${
                    hasRemainingCash ? 'text-[#B45309]' : 'text-[#0D6E62]'
                  }`}
                >
                  {hasRemainingCash ? 'Pendiente de retiro' : 'Lista en $0.00'}
                </span>
              </div>

              {hasRemainingCash ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2 text-xs text-[#B45309]">
                  <p>
                    {data.store?.blindCashClose ? (
                      <>
                        <strong>Modo Corte Ciego activo:</strong> El efectivo esperado en cajón está oculto. Realiza tu conteo físico e ingresa abajo el total para verificar el cierre.
                      </>
                    ) : (
                      <>
                        Para cerrar la caja debe quedar en <strong>$0.00</strong>. Aún hay{' '}
                        <strong className="font-mono">{money(expectedCashRounded)}</strong> en cajón.
                      </>
                    )}
                  </p>
                  {expectedCashRounded > 0 && (
                    <button
                      type="button"
                      onClick={handleWithdrawAll}
                      className="min-h-[34px] px-3 rounded-lg border border-amber-300 bg-white text-[#B45309] hover:bg-amber-50 text-[11px] font-semibold cursor-pointer"
                    >
                      {data.store?.blindCashClose ? 'Registrar retiro total' : `Preparar retiro total (${money(expectedCashRounded)})`}
                    </button>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-[#0D6E62]/30 bg-[#E6F4F2] p-3 text-xs text-[#0D6E62] flex items-center justify-between gap-2">
                  <span>La caja está en <strong>$0.00</strong>. Confirma el conteo en cero para cerrar.</span>
                  <button
                    type="button"
                    onClick={() => setCountedCash('0.00')}
                    className="min-h-[30px] px-2.5 rounded-lg bg-[#0D6E62] text-white text-[11px] font-semibold cursor-pointer shrink-0"
                  >
                    Fijar $0.00
                  </button>
                </div>
              )}

              <p className="text-xs text-slate-500">
                Cuenta el efectivo físico en cajón. El cierre solo se habilita cuando el esperado y el contado son $0.00.
              </p>
              <div className="flex gap-2">
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Efectivo contado ($0.00)"
                  value={countedCash}
                  onChange={(e) => setCountedCash(e.target.value)}
                  className="flex-1 min-h-[42px] border border-slate-200 rounded-lg px-3 font-mono text-sm"
                />
                <button
                  type="button"
                  onClick={() => setCounterOpen(true)}
                  className="min-h-[42px] px-3 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer shrink-0"
                  title="Contar billetes y monedas"
                >
                  <Calculator className="w-4 h-4 text-[#0D6E62]" />
                  <span>Contar</span>
                </button>
              </div>
              {countedCash !== '' && (
                <div
                  className={`text-xs font-mono font-semibold ${
                    hasCountedCash || hasRemainingCash ? 'text-[#B91C1C]' : 'text-[#0D6E62]'
                  }`}
                >
                  {hasCountedCash
                    ? `Quedan ${money(countedNum)} contados — retíralos antes de cerrar`
                    : `Diferencia: ${money(countedNum - expectedCashRounded)}`}
                </div>
              )}
              <input
                type="text"
                placeholder="Observaciones de cierre (opcional)"
                value={closeNotes}
                onChange={(e) => setCloseNotes(e.target.value)}
                className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 text-xs"
              />
              <button
                type="submit"
                disabled={busy || !canCloseCash || countedCash === ''}
                className="w-full min-h-[42px] bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {hasRemainingCash
                  ? `Retira ${money(expectedCashRounded)} para cerrar`
                  : hasCountedCash
                  ? 'El efectivo contado debe ser $0.00'
                  : 'Cerrar caja (Corte Z)'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Closed shifts history (Owner & Admin only) */}
      {isSupervisor && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-slate-900">Historial de cortes Z</h3>
            <button
              type="button"
              disabled={closedSessions.length === 0}
              onClick={() => exportCashSessionsExcel(closedSessions, 'cortes_z')}
              className="min-h-[34px] inline-flex items-center gap-1.5 border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold rounded-lg px-3 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
              <span>Exportar Excel</span>
            </button>
          </div>
          {closedSessions.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-slate-500">Sin cortes cerrados todavía.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                    <th className="text-left font-medium px-5 py-2.5">Cierre</th>
                    <th className="text-left font-medium px-3 py-2.5">Abrió / Cerró</th>
                    <th className="text-right font-medium px-3 py-2.5">Esperado</th>
                    <th className="text-right font-medium px-3 py-2.5">Contado</th>
                    <th className="text-right font-medium px-3 py-2.5">Diferencia</th>
                    <th className="text-right font-medium px-5 py-2.5"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {closedSessions.map((c) => (
                    <tr key={c.id}>
                      <td className="px-5 py-3 font-sans text-slate-600">{formatDateTime(c.closedAt)}</td>
                      <td className="px-3 py-3 font-sans text-slate-900">
                        <div>{c.closedBy || c.openedBy}</div>
                        {c.closedBy && c.closedBy !== c.openedBy && (
                          <div className="text-[11px] text-slate-500">Abrió: {c.openedBy}</div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right text-slate-700">{money(c.expectedCash)}</td>
                      <td className="px-3 py-3 text-right text-slate-900 font-semibold">{money(c.countedCash ?? 0)}</td>
                      <td className={`px-3 py-3 text-right font-semibold ${(c.difference ?? 0) < 0 ? 'text-[#B91C1C]' : 'text-[#0D6E62]'}`}>
                        {money(c.difference ?? 0)}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setReportSession(c)}
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                          title="Imprimir Corte Z"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* BILL & COIN COUNTER MODAL */}
      {counterOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">Arqueo por billetes y monedas</h3>
                <p className="text-xs text-slate-500">Ingresa la cantidad de piezas de cada denominación.</p>
              </div>
              <button
                type="button"
                onClick={() => setCounterOpen(false)}
                className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto grid grid-cols-2 gap-2.5 text-xs">
              {DENOMINATIONS.map((d) => {
                const qty = Math.max(0, Number(denomCounts[String(d)]) || 0);
                return (
                  <label key={d} className="flex items-center justify-between gap-2 border border-slate-200 rounded-lg px-2.5 py-2">
                    <span className="font-mono font-semibold text-slate-800">{money(d)}</span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      placeholder="0"
                      value={denomCounts[String(d)] ?? ''}
                      onChange={(e) => setDenomCounts({ ...denomCounts, [String(d)]: e.target.value })}
                      className="w-16 text-right font-mono border border-slate-200 rounded px-2 py-1 focus:outline-none focus:border-[#0D6E62]"
                    />
                    <span className="sr-only">{qty * d}</span>
                  </label>
                );
              })}
            </div>
            <div className="px-5 py-4 border-t border-slate-200 bg-slate-50 space-y-3">
              <div className="flex items-baseline justify-between">
                <span className="text-xs text-slate-600">Total contado</span>
                <span className="font-mono text-xl font-bold text-slate-900 tabular-nums">{money(counterTotal)}</span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDenomCounts({})}
                  className="min-h-[40px] px-4 border border-slate-200 bg-white rounded-lg text-xs font-medium text-slate-600 cursor-pointer"
                >
                  Limpiar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCountedCash(counterTotal.toFixed(2));
                    setCounterOpen(false);
                  }}
                  className="flex-1 min-h-[40px] bg-[#0D6E62] hover:bg-[#0A584E] text-white rounded-lg text-xs font-semibold cursor-pointer"
                >
                  Usar {money(counterTotal)} en Corte Z
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PRINTABLE CORTE X / Z MODAL */}
      {reportSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full overflow-hidden">
            <div className="no-print px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                {reportSession.status === 'abierta' ? 'Comprobante Corte X' : 'Comprobante Corte Z'}
              </h3>
              <button
                type="button"
                onClick={() => setReportSession(null)}
                className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 font-mono text-xs text-slate-800 space-y-2.5">
              <div className="text-center border-b border-dashed border-slate-300 pb-3">
                <div className="font-sans text-base font-bold text-slate-900">{data.store?.name ?? 'Nexo POS'}</div>
                <div className="text-[11px] font-semibold text-slate-600">
                  Sucursal: {reportSession.branchName || branchName}
                </div>
                <div className="font-semibold mt-1">
                  {reportSession.status === 'abierta' ? 'CORTE X (PARCIAL)' : 'CORTE Z (CIERRE)'}
                </div>
                <div className="text-[11px] text-slate-500">Apertura: {formatDateTime(reportSession.openedAt)}</div>
                {reportSession.closedAt && (
                  <div className="text-[11px] text-slate-500">Cierre: {formatDateTime(reportSession.closedAt)}</div>
                )}
                <div className="text-[11px] text-slate-500">Responsable: {reportSession.closedBy || reportSession.openedBy}</div>
              </div>
              <div className="space-y-1 tabular-nums border-b border-dashed border-slate-300 pb-3">
                <div className="flex justify-between"><span>Fondo inicial</span><span>{money(reportSession.openingFund)}</span></div>
                <div className="flex justify-between"><span>Ventas efectivo</span><span>{money(reportSession.cashSales)}</span></div>
                <div className="flex justify-between"><span>Enganches efectivo</span><span>{money(reportSession.creditDownPayments)}</span></div>
                <div className="flex justify-between"><span>Abonos CxC efectivo</span><span>{money(reportSession.receivableCollectionsCash)}</span></div>
                <div className="flex justify-between"><span>Entradas manuales</span><span>{money(reportSession.cashIn)}</span></div>
                <div className="flex justify-between"><span>Salidas / CxP efectivo</span><span>-{money(reportSession.cashOut + reportSession.payablePaymentsCash)}</span></div>
              </div>
              <div className="space-y-1 tabular-nums">
                <div className="flex justify-between font-bold text-slate-900 text-sm">
                  <span>Esperado cajón</span>
                  <span>{money(reportSession.expectedCash)}</span>
                </div>
                {reportSession.status === 'cerrada' && (
                  <>
                    <div className="flex justify-between"><span>Efectivo contado</span><span>{money(reportSession.countedCash ?? 0)}</span></div>
                    <div className={`flex justify-between font-bold ${(reportSession.difference ?? 0) < 0 ? 'text-[#B91C1C]' : 'text-[#0D6E62]'}`}>
                      <span>Diferencia</span>
                      <span>{money(reportSession.difference ?? 0)}</span>
                    </div>
                  </>
                )}
                <div className="pt-2 border-t border-dashed border-slate-300 text-[11px] text-slate-600 space-y-0.5">
                  <div className="flex justify-between"><span>Tarjeta</span><span>{money(reportSession.cardSales)}</span></div>
                  <div className="flex justify-between"><span>Transferencia</span><span>{money(reportSession.transferSales)}</span></div>
                  {(reportSession.voucherSales ?? 0) > 0 && (
                    <div className="flex justify-between"><span>Vales</span><span>{money(reportSession.voucherSales ?? 0)}</span></div>
                  )}
                </div>
              </div>
              {reportSession.notes && (
                <div className="text-[11px] text-slate-500 pt-2 border-t border-dashed border-slate-300">
                  Notas: {reportSession.notes}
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
              <button
                type="button"
                onClick={() => setReportSession(null)}
                className="min-h-[40px] px-4 border border-slate-200 bg-white text-xs font-medium rounded-lg cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
