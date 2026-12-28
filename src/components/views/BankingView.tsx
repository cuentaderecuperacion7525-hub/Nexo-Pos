import { useMemo, useState } from 'react';
import { useBackTabState } from '../../hooks/useBackStack';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  Download,
  Landmark,
  Pencil,
  Plus,
  Printer,
  Trash2,
  X,
} from 'lucide-react';
import {
  BankAccount,
  BankAccountKind,
  BankMovement,
  BankMovementType,
  StoreSnapshot,
} from '../../types';
import {
  deleteBankAccount,
  deleteBankMovement,
  isBankInflow,
  recordBankMovement,
  saveBankAccount,
  toggleBankMovementReconciled,
} from '../../services/posStore';
import { exportExcel, formatMoney, isDateInClosedPeriod, roundMoney, todayISO, toTimestampMs } from '../../utils/format';

interface BankingViewProps {
  storeId: string;
  data: StoreSnapshot;
  readOnly?: boolean;
  onReload: () => Promise<void>;
}

type BankTab = 'cuentas' | 'movimientos' | 'conciliacion';

const ACCOUNT_KIND_LABELS: Record<BankAccountKind, string> = {
  banco: 'Cuenta bancaria',
  terminal: 'Terminal tarjeta',
  caja_fuerte: 'Caja fuerte / bóveda',
  billetera: 'Billetera digital',
};

const MOVEMENT_TYPE_LABELS: Record<BankMovementType, string> = {
  deposito: 'Depósito',
  retiro: 'Retiro',
  comision: 'Comisión bancaria',
  transferencia_in: 'Transferencia recibida',
  transferencia_out: 'Transferencia enviada',
};

function currentMonthISO(): string {
  return todayISO().slice(0, 7);
}

export function BankingView({ storeId, data, readOnly = false, onReload }: BankingViewProps) {
  const [tab, setTab] = useBackTabState<BankTab>('cuentas', 10);
  const [monthFilter, setMonthFilter] = useState(currentMonthISO());
  const [accountFilter, setAccountFilter] = useState('todas');
  const [reconciledFilter, setReconciledFilter] = useState<'todos' | 'pendientes' | 'conciliados'>('todos');

  const [accountModal, setAccountModal] = useState<{ open: boolean; editing?: BankAccount }>({ open: false });
  const [acctName, setAcctName] = useState('');
  const [acctBank, setAcctBank] = useState('');
  const [acctLast4, setAcctLast4] = useState('');
  const [acctKind, setAcctKind] = useState<BankAccountKind>('banco');
  const [acctOpening, setAcctOpening] = useState('0');
  const [acctActive, setAcctActive] = useState(true);

  const [moveModal, setMoveModal] = useState(false);
  const [moveAccountId, setMoveAccountId] = useState('');
  const [moveType, setMoveType] = useState<BankMovementType>('deposito');
  const [moveAmount, setMoveAmount] = useState('');
  const [moveConcept, setMoveConcept] = useState('');
  const [moveDate, setMoveDate] = useState(todayISO());
  const [moveRef, setMoveRef] = useState('');
  const [moveReconciled, setMoveReconciled] = useState(false);

  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState<BankAccount | null>(null);
  const [confirmDeleteMove, setConfirmDeleteMove] = useState<BankMovement | null>(null);

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);

  const totalBalance = useMemo(
    () => roundMoney(data.bankAccounts.filter((a) => a.active).reduce((acc, a) => acc + a.currentBalance, 0)),
    [data.bankAccounts],
  );

  const activeCashSession = useMemo(
    () => data.cashSessions.find((s) => s.status === 'abierta') ?? null,
    [data.cashSessions],
  );
  const latestCashExpected = activeCashSession
    ? activeCashSession.expectedCash
    : data.cashSessions[0]?.countedCash ?? data.cashSessions[0]?.expectedCash ?? 0;

  const pendingReconcileCount = useMemo(
    () => data.bankMovements.filter((m) => !m.reconciled).length,
    [data.bankMovements],
  );

  const monthSalesBreakdown = useMemo(() => {
    let cash = 0;
    let card = 0;
    let transfer = 0;
    for (const s of data.sales) {
      if (s.status !== 'completada' || s.saleType === 'cotizacion') continue;
      const ms = toTimestampMs(s.createdAt);
      const iso = ms > 0 ? new Date(ms).toISOString().slice(0, 7) : '';
      if (monthFilter && iso !== monthFilter) continue;
      if (s.paymentMethod === 'efectivo') {
        cash += s.amountPaid > 0 ? Math.min(s.amountPaid, s.total) : 0;
      } else if (s.paymentMethod === 'tarjeta') {
        card += s.amountPaid > 0 ? Math.min(s.amountPaid, s.total) : 0;
      } else if (s.paymentMethod === 'transferencia') {
        transfer += s.amountPaid > 0 ? Math.min(s.amountPaid, s.total) : 0;
      } else if (s.paymentMethod === 'mixto') {
        cash += s.paymentBreakdownCash ?? 0;
        card += s.paymentBreakdownCard ?? 0;
        transfer += s.paymentBreakdownTransfer ?? 0;
      }
      // Vales (paymentBreakdownVoucher) are non-bank vouchers and intentionally excluded from bank deposits.
    }
    return {
      cash: roundMoney(cash),
      card: roundMoney(card),
      transfer: roundMoney(transfer),
      nonCash: roundMoney(card + transfer),
      total: roundMoney(cash + card + transfer),
    };
  }, [data.sales, monthFilter]);

  const monthBankSummary = useMemo(() => {
    let deposits = 0;
    let transfersIn = 0;
    let withdrawals = 0;
    let commissions = 0;
    let transfersOut = 0;
    let reconciledIn = 0;
    let pendingCount = 0;

    for (const m of data.bankMovements) {
      if (monthFilter && !m.date.startsWith(monthFilter)) continue;
      if (m.type === 'deposito') deposits += m.amount;
      else if (m.type === 'transferencia_in') transfersIn += m.amount;
      else if (m.type === 'retiro') withdrawals += m.amount;
      else if (m.type === 'comision') commissions += m.amount;
      else if (m.type === 'transferencia_out') transfersOut += m.amount;

      if (m.reconciled && isBankInflow(m.type)) reconciledIn += m.amount;
      if (!m.reconciled) pendingCount += 1;
    }
    const totalIn = roundMoney(deposits + transfersIn);
    const totalOut = roundMoney(withdrawals + commissions + transfersOut);
    return {
      deposits: roundMoney(deposits),
      transfersIn: roundMoney(transfersIn),
      withdrawals: roundMoney(withdrawals),
      commissions: roundMoney(commissions),
      transfersOut: roundMoney(transfersOut),
      totalIn,
      totalOut,
      net: roundMoney(totalIn - totalOut),
      reconciledIn: roundMoney(reconciledIn),
      pendingCount,
    };
  }, [data.bankMovements, monthFilter]);

  const filteredMovements = useMemo(() => {
    return data.bankMovements.filter((m) => {
      if (monthFilter && !m.date.startsWith(monthFilter)) return false;
      if (accountFilter !== 'todas' && m.accountId !== accountFilter) return false;
      if (reconciledFilter === 'pendientes' && m.reconciled) return false;
      if (reconciledFilter === 'conciliados' && !m.reconciled) return false;
      return true;
    });
  }, [data.bankMovements, monthFilter, accountFilter, reconciledFilter]);

  const openNewAccount = () => {
    setAcctName('');
    setAcctBank('');
    setAcctLast4('');
    setAcctKind('banco');
    setAcctOpening('0');
    setAcctActive(true);
    setAccountModal({ open: true });
    setNotice(null);
  };

  const openEditAccount = (acct: BankAccount) => {
    setAcctName(acct.name);
    setAcctBank(acct.bankName ?? '');
    setAcctLast4(acct.accountLast4 ?? '');
    setAcctKind(acct.kind);
    setAcctOpening(String(acct.openingBalance));
    setAcctActive(acct.active);
    setAccountModal({ open: true, editing: acct });
    setNotice(null);
  };

  const openNewMovement = (presetAccountId?: string) => {
    const firstId = presetAccountId || data.bankAccounts[0]?.id || '';
    setMoveAccountId(firstId);
    setMoveType('deposito');
    setMoveAmount('');
    setMoveConcept('');
    setMoveDate(todayISO());
    setMoveRef('');
    setMoveReconciled(false);
    setMoveModal(true);
    setNotice(null);
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acctName.trim()) {
      setNotice({ kind: 'err', text: 'Escribe un nombre para la cuenta.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      await saveBankAccount(
        storeId,
        {
          name: acctName.trim(),
          bankName: acctBank.trim(),
          accountLast4: acctLast4.trim().slice(0, 16),
          kind: acctKind,
          openingBalance: Math.max(0, Number(acctOpening) || 0),
          active: acctActive,
        },
        accountModal.editing,
      );
      setAccountModal({ open: false });
      setNotice({
        kind: 'ok',
        text: accountModal.editing ? 'Cuenta actualizada correctamente.' : 'Cuenta registrada correctamente.',
      });
      await onReload();
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo guardar la cuenta.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!confirmDeleteAccount) return;
    setSaving(true);
    setNotice(null);
    try {
      await deleteBankAccount(storeId, confirmDeleteAccount.id);
      setConfirmDeleteAccount(null);
      setNotice({ kind: 'ok', text: 'Cuenta eliminada.' });
      await onReload();
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo eliminar la cuenta.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRecordMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    const account = data.bankAccounts.find((a) => a.id === moveAccountId);
    if (!account) {
      setNotice({ kind: 'err', text: 'Selecciona una cuenta válida.' });
      return;
    }
    const amt = Number(moveAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setNotice({ kind: 'err', text: 'Ingresa un monto mayor a cero.' });
      return;
    }
    if (!moveConcept.trim()) {
      setNotice({ kind: 'err', text: 'Describe el concepto del movimiento.' });
      return;
    }
    if (isDateInClosedPeriod(moveDate || todayISO(), data.store?.closedPeriodUntil)) {
      setNotice({
        kind: 'err',
        text: `Periodo cerrado hasta ${data.store?.closedPeriodUntil}: no se pueden registrar movimientos en fechas cerradas.`,
      });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      await recordBankMovement(storeId, account, {
        type: moveType,
        amount: amt,
        concept: moveConcept.trim(),
        date: moveDate || todayISO(),
        reference: moveRef.trim(),
        reconciled: moveReconciled,
      });
      setMoveModal(false);
      setNotice({ kind: 'ok', text: 'Movimiento registrado y saldo actualizado.' });
      await onReload();
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo registrar el movimiento.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleReconciled = async (m: BankMovement) => {
    try {
      await toggleBankMovementReconciled(storeId, m.id, !m.reconciled);
      await onReload();
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo actualizar la conciliación.',
      });
    }
  };

  const handleDeleteMovement = async () => {
    if (!confirmDeleteMove) return;
    if (isDateInClosedPeriod(confirmDeleteMove.date, data.store?.closedPeriodUntil)) {
      setConfirmDeleteMove(null);
      setNotice({
        kind: 'err',
        text: `Periodo cerrado hasta ${data.store?.closedPeriodUntil}: no se pueden eliminar movimientos de fechas cerradas.`,
      });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const account = data.bankAccounts.find((a) => a.id === confirmDeleteMove.accountId);
      await deleteBankMovement(storeId, confirmDeleteMove, account);
      setConfirmDeleteMove(null);
      setNotice({ kind: 'ok', text: 'Movimiento eliminado y saldo revertido.' });
      await onReload();
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo eliminar el movimiento.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExportExcel = () => {
    const rows = filteredMovements.map((m) => [
      m.date,
      m.accountName,
      MOVEMENT_TYPE_LABELS[m.type],
      roundMoney(isBankInflow(m.type) ? m.amount : -m.amount),
      m.concept,
      m.reference ?? '',
      m.reconciled ? 'Conciliado' : 'Pendiente',
      m.userName,
    ]);
    exportExcel(
      `movimientos_bancarios_${monthFilter || 'todos'}.xlsx`,
      ['Fecha', 'Cuenta', 'Tipo', 'Monto', 'Concepto', 'Referencia', 'Estado', 'Usuario'],
      rows,
      'Movimientos bancarios',
    );
  };

  const diffNonCash = roundMoney(monthSalesBreakdown.nonCash - monthBankSummary.transfersIn);
  const diffCashDeposit = roundMoney(monthSalesBreakdown.cash - monthBankSummary.deposits);

  return (
    <div className="space-y-5">
      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-medium text-slate-500">Total en cuentas activas</div>
          <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {money(totalBalance)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {data.bankAccounts.filter((a) => a.active).length} cuenta(s) activa(s)
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-medium text-slate-500">
            {activeCashSession ? 'Efectivo en caja (turno)' : 'Último corte de caja'}
          </div>
          <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {money(latestCashExpected)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {activeCashSession ? 'Turno abierto' : 'Caja cerrada'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-medium text-slate-500">Tarjeta + Transf. (mes)</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#0D6E62] tabular-nums">
            {money(monthSalesBreakdown.nonCash)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400 font-mono tabular-nums">
            T: {money(monthSalesBreakdown.card)} · Tr: {money(monthSalesBreakdown.transfer)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-medium text-slate-500">Movimientos por conciliar</div>
          <div
            className={`mt-1 font-mono text-xl font-bold tabular-nums ${
              pendingReconcileCount > 0 ? 'text-[#B45309]' : 'text-[#0D6E62]'
            }`}
          >
            {pendingReconcileCount}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {pendingReconcileCount === 0 ? 'Todo al día' : 'Pendientes de verificar'}
          </div>
        </div>
      </div>

      {notice && (
        <div
          className={`text-xs rounded-xl px-4 py-3 border flex items-center justify-between gap-2 ${
            notice.kind === 'ok'
              ? 'bg-[#E6F4F2] border-[#0D6E62]/30 text-[#0D6E62]'
              : 'bg-red-50 border-red-200 text-[#B91C1C]'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer" aria-label="Cerrar">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Tabs + Primary actions */}
      <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="grid grid-cols-3 sm:inline-flex p-1 bg-slate-100 rounded-xl gap-1">
          {[
            { id: 'cuentas' as BankTab, label: 'Cuentas' },
            { id: 'movimientos' as BankTab, label: 'Movimientos' },
            { id: 'conciliacion' as BankTab, label: 'Caja vs. Banco' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[38px] px-3 sm:px-4 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                tab === item.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {!readOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openNewAccount}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
            >
              <Landmark className="w-4 h-4 text-[#0D6E62]" />
              <span>Nueva cuenta</span>
            </button>
            <button
              type="button"
              onClick={() => openNewMovement()}
              disabled={data.bankAccounts.length === 0}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Registrar movimiento</span>
            </button>
          </div>
        )}
      </div>

      {/* Tab 1: Cuentas */}
      {tab === 'cuentas' && (
        <>
          {data.bankAccounts.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl px-6 py-12 text-center space-y-3">
              <Landmark className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-900">Aún no tienes cuentas registradas</div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Agrega tus cuentas bancarias, terminales de tarjeta, caja fuerte o billeteras digitales para controlar saldos y conciliar tus depósitos contra las ventas del POS.
              </p>
              <button
                type="button"
                onClick={openNewAccount}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Agregar primera cuenta</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {data.bankAccounts.map((acct) => {
                const pendingForAcct = data.bankMovements.filter(
                  (m) => m.accountId === acct.id && !m.reconciled,
                ).length;
                return (
                  <div
                    key={acct.id}
                    className={`bg-white border rounded-xl p-4 flex flex-col justify-between gap-4 ${
                      acct.active ? 'border-slate-200' : 'border-slate-200 opacity-65'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-slate-500">
                          {ACCOUNT_KIND_LABELS[acct.kind]}
                          {!acct.active ? ' · Inactiva' : ''}
                        </div>
                        <div className="mt-0.5 text-sm font-bold text-slate-900 truncate">{acct.name}</div>
                        <div className="text-xs text-slate-500 truncate">
                          {acct.bankName || 'Sin banco'}
                          {acct.accountLast4 ? ` · •••• ${acct.accountLast4}` : ''}
                        </div>
                      </div>
                      {!readOnly && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditAccount(acct)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                            title="Editar cuenta"
                            aria-label="Editar cuenta"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteAccount(acct)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-[#B91C1C] hover:bg-red-50 cursor-pointer"
                            title="Eliminar cuenta"
                            aria-label="Eliminar cuenta"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="text-[11px] text-slate-500">Saldo actual</div>
                      <div
                        className={`font-mono text-2xl font-bold tabular-nums ${
                          acct.currentBalance < 0 ? 'text-[#B91C1C]' : 'text-slate-900'
                        }`}
                      >
                        {money(acct.currentBalance)}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400 font-mono tabular-nums">
                        Saldo inicial: {money(acct.openingBalance)}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                      <span
                        className={`text-[11px] font-medium ${
                          pendingForAcct > 0 ? 'text-[#B45309]' : 'text-slate-500'
                        }`}
                      >
                        {pendingForAcct > 0
                          ? `${pendingForAcct} mov. por conciliar`
                          : 'Conciliada al día'}
                      </span>
                      <button
                        type="button"
                        onClick={() => openNewMovement(acct.id)}
                        className="min-h-[34px] inline-flex items-center gap-1 px-3 rounded-lg bg-[#E6F4F2] text-[#0D6E62] hover:bg-[#d4ebe8] text-xs font-semibold cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Movimiento</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Tab 2: Movimientos y conciliación */}
      {tab === 'movimientos' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="no-print p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="month"
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                className="min-h-[36px] text-xs border border-slate-200 rounded-lg px-2.5 bg-white text-slate-900"
              />
              <select
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                className="min-h-[36px] text-xs border border-slate-200 rounded-lg px-2.5 bg-white text-slate-900"
              >
                <option value="todas">Todas las cuentas</option>
                {data.bankAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <select
                value={reconciledFilter}
                onChange={(e) => setReconciledFilter(e.target.value as 'todos' | 'pendientes' | 'conciliados')}
                className="min-h-[36px] text-xs border border-slate-200 rounded-lg px-2.5 bg-white text-slate-900"
              >
                <option value="todos">Todos los estados</option>
                <option value="pendientes">Por conciliar</option>
                <option value="conciliados">Conciliados</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={filteredMovements.length === 0}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                <span>Exportar Excel</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir</span>
              </button>
            </div>
          </div>

          {filteredMovements.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-500">
              No hay movimientos registrados con los filtros seleccionados.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Fecha</th>
                    <th className="py-2.5 px-4 font-semibold">Cuenta y concepto</th>
                    <th className="py-2.5 px-4 font-semibold">Tipo</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Monto</th>
                    <th className="py-2.5 px-4 font-semibold text-center">Conciliación</th>
                    <th className="no-print py-2.5 px-4 font-semibold text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredMovements.map((m) => {
                    const inflow = isBankInflow(m.type);
                    return (
                      <tr key={m.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {m.date}
                        </td>
                        <td className="py-3 px-4 min-w-[200px]">
                          <div className="font-semibold text-slate-900">{m.concept}</div>
                          <div className="text-[11px] text-slate-500">
                            {m.accountName}
                            {m.reference ? ` · Ref: ${m.reference}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              inflow ? 'text-[#0D6E62]' : 'text-[#B91C1C]'
                            }`}
                          >
                            {inflow ? (
                              <ArrowDownLeft className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            )}
                            <span>{MOVEMENT_TYPE_LABELS[m.type]}</span>
                          </span>
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                            inflow ? 'text-[#0D6E62]' : 'text-slate-900'
                          }`}
                        >
                          {inflow ? '+' : '-'}
                          {money(m.amount)}
                        </td>
                        <td className="py-3 px-4 text-center whitespace-nowrap">
                          {readOnly ? (
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                                m.reconciled
                                  ? 'border-[#0D6E62]/30 bg-[#E6F4F2] text-[#0D6E62]'
                                  : 'border-amber-200 bg-amber-50 text-[#B45309]'
                              }`}
                            >
                              {m.reconciled ? 'Conciliado' : 'Pendiente'}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleToggleReconciled(m)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                                m.reconciled
                                  ? 'border-[#0D6E62]/30 bg-[#E6F4F2] text-[#0D6E62]'
                                  : 'border-amber-200 bg-amber-50 text-[#B45309]'
                              }`}
                            >
                              {m.reconciled ? (
                                <>
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Conciliado</span>
                                </>
                              ) : (
                                <>
                                  <Circle className="w-3.5 h-3.5" />
                                  <span>Conciliar</span>
                                </>
                              )}
                            </button>
                          )}
                        </td>
                        <td className="no-print py-3 px-4 text-right whitespace-nowrap">
                          {!readOnly && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteMove(m)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-[#B91C1C] hover:bg-red-50 cursor-pointer"
                              aria-label="Eliminar movimiento"
                              title="Eliminar y revertir saldo"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Comparativo Caja vs Banco */}
      {tab === 'conciliacion' && (
        <div className="space-y-4">
          <div className="no-print flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3">
            <div className="text-xs font-semibold text-slate-700">Mes a conciliar</div>
            <input
              type="month"
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              className="min-h-[36px] text-xs border border-slate-200 rounded-lg px-2.5 bg-white text-slate-900"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">Ventas POS cobradas ({monthFilter})</h3>
              <div className="space-y-2 text-xs font-mono tabular-nums">
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="font-sans text-slate-600">Efectivo cobrado</span>
                  <span className="font-semibold text-slate-900">{money(monthSalesBreakdown.cash)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="font-sans text-slate-600">Tarjeta</span>
                  <span className="font-semibold text-slate-900">{money(monthSalesBreakdown.card)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="font-sans text-slate-600">Transferencias</span>
                  <span className="font-semibold text-slate-900">{money(monthSalesBreakdown.transfer)}</span>
                </div>
                <div className="flex justify-between pt-2 text-sm font-bold">
                  <span className="font-sans text-slate-900">Total cobrado en POS</span>
                  <span className="text-[#0D6E62]">{money(monthSalesBreakdown.total)}</span>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">Movimientos bancarios ({monthFilter})</h3>
              <div className="space-y-2 text-xs font-mono tabular-nums">
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="font-sans text-slate-600">Depósitos en cuenta</span>
                  <span className="font-semibold text-[#0D6E62]">+{money(monthBankSummary.deposits)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="font-sans text-slate-600">Transferencias recibidas</span>
                  <span className="font-semibold text-[#0D6E62]">+{money(monthBankSummary.transfersIn)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="font-sans text-slate-600">Retiros y transferencias enviadas</span>
                  <span className="font-semibold text-[#B91C1C]">
                    -{money(roundMoney(monthBankSummary.withdrawals + monthBankSummary.transfersOut))}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="font-sans text-slate-600">Comisiones bancarias</span>
                  <span className="font-semibold text-[#B91C1C]">-{money(monthBankSummary.commissions)}</span>
                </div>
                <div className="flex justify-between pt-2 text-sm font-bold">
                  <span className="font-sans text-slate-900">Flujo bancario neto</span>
                  <span className={monthBankSummary.net < 0 ? 'text-[#B91C1C]' : 'text-slate-900'}>
                    {money(monthBankSummary.net)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-slate-900">Diferencias por depositar / conciliar</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="border border-slate-200 rounded-lg p-3.5">
                <div className="text-slate-500">Efectivo POS vs. Depósitos bancarios</div>
                <div
                  className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                    diffCashDeposit > 0.01 ? 'text-[#B45309]' : 'text-[#0D6E62]'
                  }`}
                >
                  {money(diffCashDeposit)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {diffCashDeposit > 0.01
                    ? 'Efectivo cobrado en caja aún sin registrar como depósito bancario.'
                    : 'Depósitos cubren el efectivo cobrado en el periodo.'}
                </div>
              </div>
              <div className="border border-slate-200 rounded-lg p-3.5">
                <div className="text-slate-500">Tarjeta/Transf. POS vs. Transf. recibidas</div>
                <div
                  className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                    diffNonCash > 0.01 ? 'text-[#B45309]' : 'text-[#0D6E62]'
                  }`}
                >
                  {money(diffNonCash)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {diffNonCash > 0.01
                    ? 'Pagos electrónicos pendientes de conciliar o en tránsito de terminal.'
                    : 'Los abonos bancarios coinciden o superan los cobros electrónicos.'}
                </div>
              </div>
            </div>
            <div className="text-[11px] text-slate-500 pt-1">
              Ingresos conciliados en el mes: <span className="font-mono font-semibold text-slate-800">{money(monthBankSummary.reconciledIn)}</span> · Movimientos pendientes en el mes: <span className="font-mono font-semibold text-slate-800">{monthBankSummary.pendingCount}</span>.
            </div>
          </div>
        </div>
      )}

      {/* Account modal */}
      {accountModal.open && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveAccount}
            className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                {accountModal.editing ? 'Editar cuenta' : 'Nueva cuenta bancaria o fondo'}
              </h3>
              <button
                type="button"
                onClick={() => setAccountModal({ open: false })}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-600 font-medium mb-1">Nombre de la cuenta *</label>
                <input
                  type="text"
                  required
                  placeholder="Ej. BBVA Principal o Terminal Clip"
                  value={acctName}
                  onChange={(e) => setAcctName(e.target.value)}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 focus:outline-none focus:border-[#0D6E62]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Tipo</label>
                  <select
                    value={acctKind}
                    onChange={(e) => setAcctKind(e.target.value as BankAccountKind)}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-2.5 bg-white"
                  >
                    <option value="banco">Cuenta bancaria</option>
                    <option value="terminal">Terminal tarjeta</option>
                    <option value="caja_fuerte">Caja fuerte</option>
                    <option value="billetera">Billetera digital</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Saldo inicial</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={acctOpening}
                    onChange={(e) => setAcctOpening(e.target.value)}
                    className="w-full min-h-[40px] font-mono border border-slate-200 rounded-lg px-3"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Banco / proveedor</label>
                  <input
                    type="text"
                    placeholder="Ej. BBVA, Santander"
                    value={acctBank}
                    onChange={(e) => setAcctBank(e.target.value)}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Últimos 4 dígitos</label>
                  <input
                    type="text"
                    maxLength={16}
                    placeholder="1234"
                    value={acctLast4}
                    onChange={(e) => setAcctLast4(e.target.value)}
                    className="w-full min-h-[40px] font-mono border border-slate-200 rounded-lg px-3"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={acctActive}
                  onChange={(e) => setAcctActive(e.target.checked)}
                  className="accent-[#0D6E62]"
                />
                <span>Cuenta activa</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setAccountModal({ open: false })}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-4 rounded-xl bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {saving ? 'Guardando...' : 'Guardar cuenta'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Movement modal */}
      {moveModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleRecordMovement}
            className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">Registrar movimiento bancario</h3>
              <button
                type="button"
                onClick={() => setMoveModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-600 font-medium mb-1">Cuenta *</label>
                <select
                  value={moveAccountId}
                  onChange={(e) => setMoveAccountId(e.target.value)}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-2.5 bg-white"
                >
                  {data.bankAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({money(a.currentBalance)})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Tipo</label>
                  <select
                    value={moveType}
                    onChange={(e) => setMoveType(e.target.value as BankMovementType)}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-2.5 bg-white"
                  >
                    <option value="deposito">Depósito (+)</option>
                    <option value="transferencia_in">Transferencia recibida (+)</option>
                    <option value="retiro">Retiro (-)</option>
                    <option value="transferencia_out">Transferencia enviada (-)</option>
                    <option value="comision">Comisión bancaria (-)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Monto *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={moveAmount}
                    onChange={(e) => setMoveAmount(e.target.value)}
                    className="w-full min-h-[40px] font-mono border border-slate-200 rounded-lg px-3"
                  />
                </div>
              </div>
              <div>
                <label className="block text-slate-600 font-medium mb-1">Concepto *</label>
                <input
                  type="text"
                  required
                  placeholder="Ej. Depósito corte de caja del día"
                  value={moveConcept}
                  onChange={(e) => setMoveConcept(e.target.value)}
                  className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Fecha</label>
                  <input
                    type="date"
                    value={moveDate}
                    onChange={(e) => setMoveDate(e.target.value)}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Referencia / folio</label>
                  <input
                    type="text"
                    maxLength={80}
                    placeholder="Opcional"
                    value={moveRef}
                    onChange={(e) => setMoveRef(e.target.value)}
                    className="w-full min-h-[40px] font-mono border border-slate-200 rounded-lg px-3"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={moveReconciled}
                  onChange={(e) => setMoveReconciled(e.target.checked)}
                  className="accent-[#0D6E62]"
                />
                <span>Marcar como conciliado con estado de cuenta</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setMoveModal(false)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-4 rounded-xl bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {saving ? 'Registrando...' : 'Guardar movimiento'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm delete account */}
      {confirmDeleteAccount && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-5 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900">Eliminar cuenta</h3>
            <p className="text-xs text-slate-600">
              ¿Eliminar la cuenta <strong>{confirmDeleteAccount.name}</strong>? Su saldo actual no se sumará al total de cuentas activas.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteAccount(null)}
                className="min-h-[38px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleDeleteAccount}
                className="min-h-[38px] px-4 rounded-xl bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Eliminar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm delete movement */}
      {confirmDeleteMove && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-5 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900">Eliminar movimiento</h3>
            <p className="text-xs text-slate-600">
              ¿Eliminar <strong>{confirmDeleteMove.concept}</strong> ({money(confirmDeleteMove.amount)})? El saldo de la cuenta se revertirá automáticamente.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteMove(null)}
                className="min-h-[38px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleDeleteMovement}
                className="min-h-[38px] px-4 rounded-xl bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Eliminar y revertir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
