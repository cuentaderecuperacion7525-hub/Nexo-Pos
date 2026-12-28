import { useState } from 'react';
import { Delete, Eye, EyeOff, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import { AccessCredential, ROLE_LABELS, StaffMember } from '../types';
import {
  ActiveOperator,
  hasPinSet,
  verifyCloudCredential,
  verifyCloudSupervisorCredential,
  verifyOperatorPin,
  verifySupervisorPin,
} from '../utils/pinAuth';

interface PinLockModalProps {
  storeId: string;
  mode: 'switch' | 'supervisor';
  title?: string;
  subtitle?: string;
  ownerName: string;
  staff: StaffMember[];
  accessCredentials?: AccessCredential[];
  currentOperator: ActiveOperator;
  onSuccess: (op: ActiveOperator) => void;
  onClose: () => void;
}

export function PinLockModal({
  storeId,
  mode,
  title,
  subtitle,
  ownerName,
  staff,
  accessCredentials = [],
  currentOperator,
  onSuccess,
  onClose,
}: PinLockModalProps) {
  const cloudMode = accessCredentials.length > 0;

  if (cloudMode) {
    return (
      <CloudAuthModal
        mode={mode}
        title={title}
        subtitle={subtitle}
        accessCredentials={accessCredentials}
        onSuccess={onSuccess}
        onClose={onClose}
      />
    );
  }

  return (
    <LocalPinModal
      storeId={storeId}
      mode={mode}
      title={title}
      subtitle={subtitle}
      ownerName={ownerName}
      staff={staff}
      currentOperator={currentOperator}
      onSuccess={onSuccess}
      onClose={onClose}
    />
  );
}

function CloudAuthModal({
  mode,
  title,
  subtitle,
  accessCredentials,
  onSuccess,
  onClose,
}: {
  mode: 'switch' | 'supervisor';
  title?: string;
  subtitle?: string;
  accessCredentials: AccessCredential[];
  onSuccess: (op: ActiveOperator) => void;
  onClose: () => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (checking) return;
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      setError('Ingresa usuario y contraseña.');
      return;
    }
    setError(null);
    setChecking(true);
    try {
      const op =
        mode === 'supervisor'
          ? await verifyCloudSupervisorCredential(accessCredentials, cleanUser, password)
          : await verifyCloudCredential(accessCredentials, cleanUser, password);
      if (!op) {
        setError(
          mode === 'supervisor'
            ? 'Credenciales de dueño o administrador inválidas.'
            : 'Usuario o contraseña incorrectos.',
        );
        setPassword('');
        return;
      }
      onSuccess(op);
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full overflow-hidden shadow-xl">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {mode === 'supervisor' ? (
              <ShieldCheck className="w-5 h-5 text-[#B45309] shrink-0" />
            ) : (
              <KeyRound className="w-5 h-5 text-[#0D6E62] shrink-0" />
            )}
            <div className="min-w-0">
              <h3 className="font-display text-base font-bold text-slate-900 truncate">
                {title ?? (mode === 'supervisor' ? 'Autorización de supervisor' : 'Cambiar usuario')}
              </h3>
              <p className="text-[11px] text-slate-500">
                {subtitle ??
                  (mode === 'supervisor'
                    ? 'Ingresa usuario y contraseña de dueño o administrador'
                    : 'Ingresa tu usuario y contraseña para continuar')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer shrink-0"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4" autoComplete="off">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Usuario</label>
            <input
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              required
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Ej. admin o cajero1"
              className="w-full min-h-[42px] border border-slate-200 focus:border-[#0D6E62] focus:outline-none rounded-xl px-3.5 text-sm text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Contraseña</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Tu contraseña"
                className="w-full min-h-[42px] border border-slate-200 focus:border-[#0D6E62] focus:outline-none rounded-xl pl-3.5 pr-11 text-sm text-slate-900"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                tabIndex={-1}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="text-xs text-center text-[#B91C1C] bg-red-50 border border-red-200 rounded-xl px-3 py-2"
            >
              {error}
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[42px] border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={checking || !username.trim() || !password}
              className="flex-1 min-h-[42px] bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-50 text-white text-xs font-semibold rounded-xl cursor-pointer"
            >
              {checking ? 'Verificando...' : mode === 'supervisor' ? 'Autorizar' : 'Entrar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function LocalPinModal({
  storeId,
  mode,
  title,
  subtitle,
  ownerName,
  staff,
  currentOperator,
  onSuccess,
  onClose,
}: Omit<PinLockModalProps, 'accessCredentials'>) {
  const operators: ActiveOperator[] = [
    { id: 'owner', name: ownerName || 'Dueño', role: 'owner', isOwner: true },
    ...staff
      .filter((m) => m.active)
      .map((m) => ({
        id: m.id,
        name: m.name,
        role: m.role,
        isOwner: m.role === 'owner',
        allowedBranchIds: m.allowedBranchIds,
      })),
  ];

  const [selectedId, setSelectedId] = useState<string>(currentOperator.id || 'owner');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const selectedOp = operators.find((o) => o.id === selectedId) ?? operators[0];
  const selectedHasPin = hasPinSet(storeId, selectedOp.id);

  const submitPin = async (value: string) => {
    setError(null);
    setChecking(true);
    try {
      if (mode === 'supervisor') {
        const sup = await verifySupervisorPin(storeId, staff, value);
        if (!sup) {
          setError('PIN de supervisor inválido. Intenta nuevamente.');
          setPin('');
          return;
        }
        onSuccess(sup);
        return;
      }

      if (!selectedHasPin) {
        onSuccess(selectedOp);
        return;
      }
      const ok = await verifyOperatorPin(storeId, selectedOp.id, value);
      if (!ok) {
        setError('PIN incorrecto para este operador.');
        setPin('');
        return;
      }
      onSuccess(selectedOp);
    } finally {
      setChecking(false);
    }
  };

  const pushDigit = (digit: string) => {
    if (checking || pin.length >= 4) return;
    const next = `${pin}${digit}`;
    setPin(next);
    setError(null);
    if (next.length === 4) {
      void submitPin(next);
    }
  };

  const popDigit = () => {
    if (checking) return;
    setPin((prev) => prev.slice(0, -1));
    setError(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full overflow-hidden shadow-xl">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {mode === 'supervisor' ? (
              <ShieldCheck className="w-5 h-5 text-[#B45309]" />
            ) : (
              <KeyRound className="w-5 h-5 text-[#0D6E62]" />
            )}
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">
                {title ?? (mode === 'supervisor' ? 'Autorización de supervisor' : 'Cambiar turno / PIN')}
              </h3>
              <p className="text-[11px] text-slate-500">
                {subtitle ??
                  (mode === 'supervisor'
                    ? 'Ingresa el PIN de dueño o administrador'
                    : 'Elige quién atiende la caja')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {mode === 'switch' && (
            <div className="space-y-1.5 max-h-36 overflow-y-auto">
              {operators.map((op) => {
                const active = op.id === selectedOp.id;
                const locked = hasPinSet(storeId, op.id);
                return (
                  <button
                    key={op.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(op.id);
                      setPin('');
                      setError(null);
                    }}
                    className={`w-full px-3 py-2 rounded-lg border text-left flex items-center justify-between text-xs transition-colors cursor-pointer ${
                      active
                        ? 'border-[#0D6E62] bg-[#E6F4F2] text-slate-900'
                        : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div>
                      <div className="font-semibold">{op.name}</div>
                      <div className="text-[10px] text-slate-500">{ROLE_LABELS[op.role]}</div>
                    </div>
                    {locked ? (
                      <Lock className="w-3.5 h-3.5 text-[#0D6E62]" />
                    ) : (
                      <span className="text-[10px] text-slate-400">Sin PIN</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {mode === 'switch' && !selectedHasPin ? (
            <button
              type="button"
              onClick={() => onSuccess(selectedOp)}
              className="w-full min-h-[44px] bg-[#0D6E62] hover:bg-[#0A584E] text-white text-sm font-semibold rounded-xl cursor-pointer"
            >
              Entrar como {selectedOp.name}
            </button>
          ) : (
            <>
              <div className="flex items-center justify-center gap-3 py-2">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className={`w-4 h-4 rounded-full border-2 transition-colors ${
                      idx < pin.length
                        ? 'bg-[#0D6E62] border-[#0D6E62]'
                        : 'bg-white border-slate-300'
                    }`}
                  />
                ))}
              </div>

              {error && (
                <div className="text-xs text-center text-[#B91C1C] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-3 gap-2">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => pushDigit(d)}
                    disabled={checking}
                    className="min-h-[48px] bg-slate-50 hover:bg-slate-100 active:bg-slate-200 border border-slate-200 rounded-xl font-mono text-lg font-bold text-slate-900 cursor-pointer disabled:opacity-50"
                  >
                    {d}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setPin('');
                    setError(null);
                  }}
                  className="min-h-[48px] text-xs font-semibold text-slate-500 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  Limpiar
                </button>
                <button
                  type="button"
                  onClick={() => pushDigit('0')}
                  disabled={checking}
                  className="min-h-[48px] bg-slate-50 hover:bg-slate-100 active:bg-slate-200 border border-slate-200 rounded-xl font-mono text-lg font-bold text-slate-900 cursor-pointer disabled:opacity-50"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={popDigit}
                  className="min-h-[48px] flex items-center justify-center text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                  aria-label="Borrar dígito"
                >
                  <Delete className="w-5 h-5" />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
