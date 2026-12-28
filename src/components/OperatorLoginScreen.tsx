import { useEffect, useState } from 'react';
import { Delete, Eye, EyeOff, KeyRound, Lock, LogOut, Moon, ShieldCheck, Sun, UserCircle2 } from 'lucide-react';
import { AccessCredential, APP_VERSION, ROLE_LABELS, StaffMember } from '../types';
import { AppTheme } from '../hooks/useTheme';
import {
  ActiveOperator,
  hasPinSet,
  verifyCloudCredential,
  verifyOperatorPin,
  verifySupervisorPin,
} from '../utils/pinAuth';

interface OperatorLoginScreenProps {
  storeId: string;
  storeName: string;
  ownerName: string;
  staff: StaffMember[];
  accessCredentials?: AccessCredential[];
  initialOperatorId?: string;
  onUnlocked: (op: ActiveOperator) => void;
  onUnlinkGoogle: () => void;
  theme?: AppTheme;
  onToggleTheme?: () => void;
}

export function OperatorLoginScreen({
  storeId,
  storeName,
  ownerName,
  staff,
  accessCredentials = [],
  initialOperatorId,
  onUnlocked,
  onUnlinkGoogle,
  theme = 'light',
  onToggleTheme,
}: OperatorLoginScreenProps) {
  const cloudMode = accessCredentials.length > 0;

  if (cloudMode) {
    return (
      <CloudLoginScreen
        accessCredentials={accessCredentials}
        onUnlocked={onUnlocked}
        theme={theme}
        onToggleTheme={onToggleTheme}
      />
    );
  }

  return (
    <LocalPinLoginScreen
      storeId={storeId}
      storeName={storeName}
      ownerName={ownerName}
      staff={staff}
      initialOperatorId={initialOperatorId}
      onUnlocked={onUnlocked}
      onUnlinkGoogle={onUnlinkGoogle}
    />
  );
}

function CloudLoginScreen({
  accessCredentials,
  onUnlocked,
  theme = 'light',
  onToggleTheme,
}: {
  accessCredentials: AccessCredential[];
  onUnlocked: (op: ActiveOperator) => void;
  theme?: AppTheme;
  onToggleTheme?: () => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [lockUntil, setLockUntil] = useState<number>(0);
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (lockUntil <= Date.now()) {
      setSecondsLeft(0);
      return;
    }
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((lockUntil - Date.now()) / 1000));
      setSecondsLeft(remaining);
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [lockUntil]);

  const isLockedOut = secondsLeft > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (checking || isLockedOut) return;

    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      setError('Ingresa tu usuario y contraseña.');
      return;
    }

    setError(null);
    setChecking(true);
    try {
      const op = await verifyCloudCredential(accessCredentials, cleanUser, password);
      if (!op) {
        const nextAttempts = attempts + 1;
        setAttempts(nextAttempts);
        setPassword('');
        if (nextAttempts >= 5) {
          setLockUntil(Date.now() + 10_000);
          setAttempts(0);
          setError('Demasiados intentos fallidos. Espera 10 segundos antes de volver a intentar.');
        } else {
          setError('Usuario o contraseña incorrectos.');
        }
        return;
      }
      setAttempts(0);
      setLockUntil(0);
      setPassword('');
      onUnlocked(op);
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#F6F7F9] flex flex-col justify-center items-center px-4 py-8">
      {onToggleTheme && (
        <button
          type="button"
          onClick={onToggleTheme}
          className="absolute top-4 right-4 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 cursor-pointer"
          title={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
          aria-label={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
        >
          {theme === 'dark' ? <Sun className="w-4 h-4 text-[#FCD34D]" /> : <Moon className="w-4 h-4" />}
        </button>
      )}
      <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl p-7 sm:p-8 shadow-xs">
        <div className="flex flex-col items-center text-center mb-7">
          <img src="/icon.svg" alt="Nexo POS" className="w-12 h-12 rounded-xl mb-3" />
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Iniciar sesión
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Nexo POS
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" autoComplete="off">
          <div>
            <label
              htmlFor="cc-login-user"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Usuario
            </label>
            <input
              id="cc-login-user"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              required
              disabled={checking || isLockedOut}
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Tu nombre de usuario"
              className="w-full min-h-[44px] border border-slate-200 focus:border-[#0D6E62] focus:outline-none focus:ring-2 focus:ring-[#0D6E62]/15 rounded-xl px-3.5 text-sm text-slate-900 bg-white disabled:bg-slate-50 disabled:text-slate-400"
            />
          </div>

          <div>
            <label
              htmlFor="cc-login-pass"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Contraseña
            </label>
            <div className="relative">
              <input
                id="cc-login-pass"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                disabled={checking || isLockedOut}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Tu contraseña"
                className="w-full min-h-[44px] border border-slate-200 focus:border-[#0D6E62] focus:outline-none focus:ring-2 focus:ring-[#0D6E62]/15 rounded-xl pl-3.5 pr-11 text-sm text-slate-900 bg-white disabled:bg-slate-50 disabled:text-slate-400"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute inset-y-0 right-0 px-3 flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer"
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
              className="text-xs text-center text-[#B91C1C] bg-red-50 border border-red-200 rounded-xl px-3 py-2.5"
            >
              {error}
              {isLockedOut && (
                <div className="mt-0.5 font-mono font-semibold">{secondsLeft}s</div>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={checking || isLockedOut || !username.trim() || !password}
            className="w-full min-h-[46px] bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
          >
            {checking
              ? 'Verificando...'
              : isLockedOut
              ? `Espera ${secondsLeft}s`
              : 'Iniciar sesión'}
          </button>
        </form>
      </div>

      <div className="mt-6 text-[11px] font-mono text-slate-400">
        v{APP_VERSION}
      </div>
    </div>
  );
}

function LocalPinLoginScreen({
  storeId,
  storeName,
  ownerName,
  staff,
  initialOperatorId,
  onUnlocked,
  onUnlinkGoogle,
}: Omit<OperatorLoginScreenProps, 'accessCredentials'>) {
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

  const [selectedId, setSelectedId] = useState<string>(
    initialOperatorId && operators.some((o) => o.id === initialOperatorId)
      ? initialOperatorId
      : operators[0].id,
  );
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [unlinkMode, setUnlinkMode] = useState(false);

  const selectedOp = operators.find((o) => o.id === selectedId) ?? operators[0];
  const selectedHasPin = hasPinSet(storeId, selectedOp.id);
  const ownerHasPin = hasPinSet(storeId, 'owner');

  const submitPin = async (value: string) => {
    setError(null);
    setChecking(true);
    try {
      if (unlinkMode) {
        const sup = await verifySupervisorPin(storeId, staff, value);
        if (!sup) {
          setError('PIN de dueño o administrador inválido.');
          setPin('');
          return;
        }
        onUnlinkGoogle();
        return;
      }

      if (!selectedHasPin) {
        onUnlocked(selectedOp);
        return;
      }

      const ok = await verifyOperatorPin(storeId, selectedOp.id, value);
      if (!ok) {
        setError('PIN incorrecto. Intenta nuevamente.');
        setPin('');
        return;
      }
      onUnlocked(selectedOp);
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

  const handleRequestUnlink = () => {
    setError(null);
    setPin('');
    if (!ownerHasPin) {
      onUnlinkGoogle();
      return;
    }
    setUnlinkMode(true);
  };

  return (
    <div className="min-h-screen bg-[#F6F7F9] flex flex-col justify-between px-4 sm:px-6 py-6 sm:py-8">
      <header className="max-w-4xl w-full mx-auto flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <img src="/icon.svg" alt="Nexo POS" className="w-8 h-8 rounded-lg shrink-0" />
          <div className="min-w-0">
            <div className="font-display text-base font-bold tracking-tight text-slate-900 truncate">
              {storeName}
            </div>
            <div className="text-[11px] text-slate-500 truncate">Nexo POS · Equipo vinculado</div>
          </div>
        </div>
        <span className="text-xs font-mono text-slate-500 shrink-0">v{APP_VERSION}</span>
      </header>

      <main className="max-w-4xl w-full mx-auto my-8">
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12 shadow-xs">
          <div className="md:col-span-5 border-b md:border-b-0 md:border-r border-slate-200 p-5 sm:p-6 flex flex-col justify-between bg-slate-50/60">
            <div>
              <h1 className="font-display text-lg font-bold text-slate-900">Iniciar turno</h1>
              <p className="mt-1 text-xs text-slate-500">
                Selecciona tu usuario para entrar con los permisos de tu rol.
              </p>

              <div className="mt-4 space-y-2 max-h-[300px] overflow-y-auto pr-1">
                {operators.map((op) => {
                  const active = !unlinkMode && op.id === selectedOp.id;
                  const locked = hasPinSet(storeId, op.id);
                  return (
                    <button
                      key={op.id}
                      type="button"
                      onClick={() => {
                        setUnlinkMode(false);
                        setSelectedId(op.id);
                        setPin('');
                        setError(null);
                      }}
                      className={`w-full px-3.5 py-3 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        active
                          ? 'border-[#0D6E62] bg-[#E6F4F2] text-slate-900'
                          : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <UserCircle2
                          className={`w-5 h-5 shrink-0 ${active ? 'text-[#0D6E62]' : 'text-slate-400'}`}
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-semibold truncate">{op.name}</div>
                          <div className="text-[11px] text-slate-500">{ROLE_LABELS[op.role]}</div>
                        </div>
                      </div>
                      {locked ? (
                        <Lock className="w-3.5 h-3.5 text-[#0D6E62] shrink-0" />
                      ) : (
                        <span className="text-[10px] text-slate-400 shrink-0">Sin PIN</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={handleRequestUnlink}
                className="w-full min-h-[36px] inline-flex items-center justify-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#B91C1C] cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Desvincular cuenta de Google</span>
              </button>
            </div>
          </div>

          <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-center">
            <div className="max-w-xs w-full mx-auto space-y-5">
              <div className="text-center">
                <div className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-[#E6F4F2] text-[#0D6E62] mb-2">
                  {unlinkMode ? (
                    <ShieldCheck className="w-5 h-5 text-[#B45309]" />
                  ) : (
                    <KeyRound className="w-5 h-5" />
                  )}
                </div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  {unlinkMode ? 'Autorizar desvinculación' : selectedOp.name}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {unlinkMode
                    ? 'Ingresa el PIN de dueño o administrador para desvincular este equipo.'
                    : selectedHasPin
                    ? `${ROLE_LABELS[selectedOp.role]} · Ingresa tu PIN de 4 dígitos`
                    : `${ROLE_LABELS[selectedOp.role]} · Aún no tiene PIN asignado`}
                </p>
              </div>

              {!unlinkMode && !selectedHasPin ? (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => onUnlocked(selectedOp)}
                    className="w-full min-h-[48px] bg-[#0D6E62] hover:bg-[#0A584E] text-white text-sm font-semibold rounded-xl cursor-pointer"
                  >
                    Entrar como {selectedOp.name}
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-center gap-3.5 py-1">
                    {[0, 1, 2, 3].map((idx) => (
                      <div
                        key={idx}
                        className={`w-4 h-4 rounded-full border-2 transition-colors ${
                          idx < pin.length
                            ? unlinkMode
                              ? 'bg-[#B45309] border-[#B45309]'
                              : 'bg-[#0D6E62] border-[#0D6E62]'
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

                  <div className="grid grid-cols-3 gap-2.5">
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => pushDigit(d)}
                        disabled={checking}
                        className="min-h-[52px] bg-slate-50 hover:bg-slate-100 active:bg-slate-200 border border-slate-200 rounded-xl font-mono text-xl font-bold text-slate-900 cursor-pointer disabled:opacity-50"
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
                      className="min-h-[52px] text-xs font-semibold text-slate-500 hover:bg-slate-100 rounded-xl cursor-pointer"
                    >
                      Limpiar
                    </button>
                    <button
                      type="button"
                      onClick={() => pushDigit('0')}
                      disabled={checking}
                      className="min-h-[52px] bg-slate-50 hover:bg-slate-100 active:bg-slate-200 border border-slate-200 rounded-xl font-mono text-xl font-bold text-slate-900 cursor-pointer disabled:opacity-50"
                    >
                      0
                    </button>
                    <button
                      type="button"
                      onClick={popDigit}
                      className="min-h-[52px] flex items-center justify-center text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                      aria-label="Borrar dígito"
                    >
                      <Delete className="w-5 h-5" />
                    </button>
                  </div>

                  {unlinkMode && (
                    <button
                      type="button"
                      onClick={() => {
                        setUnlinkMode(false);
                        setPin('');
                        setError(null);
                      }}
                      className="w-full min-h-[38px] text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Cancelar y volver
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </main>

      <footer className="max-w-4xl w-full mx-auto text-[11px] text-slate-400 text-center">
        Configura tu usuario y contraseña en Personal y Accesos para activar el login sincronizado en todas tus sucursales.
      </footer>
    </div>
  );
}
