import { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Mail,
  ShieldCheck,
  Smartphone,
  Wallet,
} from 'lucide-react';
import { APP_VERSION } from '../types';

export function AuthGate() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [showSetupGuide, setShowSetupGuide] = useState(false);

  const [emailOpen, setEmailOpen] = useState(false);
  const [emailMode, setEmailMode] = useState<'login' | 'register'>('login');
  const [ownerName, setOwnerName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError(null);
    setInfoMsg(null);
    setShowSetupGuide(false);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user') {
        setError('Inicio de sesión con Google cancelado.');
      } else {
        setError('No se pudo iniciar sesión con Google. Intenta nuevamente.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setError('Ingresa tu correo electrónico y contraseña.');
      return;
    }
    if (emailMode === 'register' && password.length < 6) {
      setError('La contraseña debe tener al menos 6 caracteres.');
      return;
    }

    setLoading(true);
    setError(null);
    setInfoMsg(null);
    setShowSetupGuide(false);

    try {
      if (emailMode === 'login') {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
      } else {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        if (ownerName.trim()) {
          await updateProfile(cred.user, { displayName: ownerName.trim() }).catch(() => {});
        }
        await sendEmailVerification(cred.user).catch(() => {});
      }
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/operation-not-allowed') {
        setError(
          'El inicio de sesión con Correo y Contraseña aún no está habilitado en tu proyecto de Firebase.',
        );
        setShowSetupGuide(true);
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        setError('Correo o contraseña incorrectos. Verifica tus datos.');
      } else if (code === 'auth/email-already-in-use') {
        setError('Este correo ya está registrado. Cambia a "Entrar con correo".');
      } else if (code === 'auth/invalid-email') {
        setError('Escribe un correo electrónico válido.');
      } else if (code === 'auth/weak-password') {
        setError('La contraseña es muy débil. Usa al menos 6 caracteres.');
      } else if (code === 'auth/too-many-requests') {
        setError('Demasiados intentos seguidos. Espera un momento antes de volver a intentar.');
      } else {
        setError('No se pudo conectar con correo y contraseña. Intenta de nuevo.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async () => {
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Escribe primero tu correo electrónico para enviarte el enlace de recuperación.');
      return;
    }
    setLoading(true);
    setError(null);
    setInfoMsg(null);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setInfoMsg(`Enviamos un enlace para restablecer tu contraseña a ${cleanEmail}.`);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/operation-not-allowed') {
        setError('Habilita primero el método Correo/Contraseña en Firebase Console.');
        setShowSetupGuide(true);
      } else if (code === 'auth/user-not-found' || code === 'auth/invalid-email') {
        setError('No encontramos una cuenta con ese correo electrónico.');
      } else {
        setError('No se pudo enviar el correo de recuperación.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F7F9] flex flex-col justify-between px-6 py-8">
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <img src="/icon.svg" alt="Nexo POS" className="w-8 h-8 rounded-lg" />
          <span className="font-display text-lg font-bold tracking-tight text-slate-900">
            Nexo POS
          </span>
        </div>
        <span className="text-xs font-mono text-slate-500">v{APP_VERSION}</span>
      </header>

      <main className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-12 items-center my-10">
        <div className="lg:col-span-7">
          <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.1] [text-wrap:balance]">
            Tu punto de venta completo para abarrotes, ropa y hogar.
          </h1>
          <p className="mt-5 text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl">
            Cobra de contado o a crédito con enganche, lleva el control de cuentas por cobrar,
            cuentas por pagar, inventario por sucursal, compras y cortes de caja desde tu celular, tableta o computadora.
          </p>

          <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-6 border-t border-slate-200 pt-6">
            <div>
              <Wallet className="w-5 h-5 text-[#0D6E62] mb-2" strokeWidth={1.75} />
              <div className="text-sm font-semibold text-slate-900">Multi-sucursal y CxC</div>
              <p className="text-xs text-slate-500 mt-1">
                Cajas, inventario y cortes separados por sucursal con clientes y catálogo compartidos.
              </p>
            </div>
            <div>
              <Smartphone className="w-5 h-5 text-[#0D6E62] mb-2" strokeWidth={1.75} />
              <div className="text-sm font-semibold text-slate-900">Instalable en tus equipos</div>
              <p className="text-xs text-slate-500 mt-1">
                Funciona en móvil, tableta y PC con actualizaciones dentro de la app.
              </p>
            </div>
            <div>
              <ShieldCheck className="w-5 h-5 text-[#0D6E62] mb-2" strokeWidth={1.75} />
              <div className="text-sm font-semibold text-slate-900">Datos en tu propia nube</div>
              <p className="text-xs text-slate-500 mt-1">
                Respaldo automático, bitácora de auditoría y acceso privado por cuenta.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-7 sm:p-8 space-y-4">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">Vincular este equipo</h2>
              <p className="mt-1.5 text-sm text-slate-600">
                Conecta la cuenta del dueño una sola vez en este equipo. Después, tu personal entra desde la pantalla de usuarios con su usuario y contraseña.
              </p>
            </div>

            {error && (
              <div className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                {error}
              </div>
            )}

            {infoMsg && (
              <div className="text-xs text-[#0D6E62] bg-[#E6F4F2] border border-[#0D6E62]/30 rounded-lg px-3.5 py-2.5">
                {infoMsg}
              </div>
            )}

            {showSetupGuide && (
              <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3.5 space-y-1.5">
                <div className="font-semibold">Cómo activar Correo y Contraseña en Firebase:</div>
                <ol className="list-decimal list-inside space-y-1 text-[11px] leading-relaxed">
                  <li>Abre <strong>Firebase Console</strong> y selecciona tu proyecto.</li>
                  <li>Entra a <strong>Authentication → Sign-in method</strong>.</li>
                  <li>Haz clic en <strong>Agregar nuevo proveedor → Correo electrónico/contraseña</strong>.</li>
                  <li>Activa el interruptor principal y presiona <strong>Guardar</strong>.</li>
                </ol>
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="w-full min-h-[48px] flex items-center justify-center gap-2.5 bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-60 text-white font-semibold text-sm rounded-xl px-5 py-3 transition-colors cursor-pointer"
            >
              {loading && !emailOpen ? (
                <span>Conectando...</span>
              ) : (
                <>
                  <span>Vincular con Google</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            <div className="pt-1 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setEmailOpen((v) => !v);
                  setError(null);
                  setInfoMsg(null);
                }}
                className="w-full min-h-[40px] flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 hover:text-slate-900 px-2 py-1.5 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-[#0D6E62]" />
                  <span>O vincular con correo y contraseña</span>
                </span>
                {emailOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>

              {emailOpen && (
                <form onSubmit={handleEmailSubmit} className="mt-3 space-y-3 pt-2 border-t border-slate-100">
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setEmailMode('login');
                        setError(null);
                      }}
                      className={`py-1.5 rounded-md font-semibold cursor-pointer ${
                        emailMode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Entrar con correo
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEmailMode('register');
                        setError(null);
                      }}
                      className={`py-1.5 rounded-md font-semibold cursor-pointer ${
                        emailMode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Crear cuenta
                    </button>
                  </div>

                  {emailMode === 'register' && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Nombre del dueño
                      </label>
                      <input
                        type="text"
                        placeholder="Ej. José Manuel"
                        value={ownerName}
                        onChange={(e) => setOwnerName(e.target.value)}
                        className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Correo electrónico
                    </label>
                    <input
                      required
                      type="email"
                      autoComplete="email"
                      placeholder="correo@minegocio.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Contraseña {emailMode === 'register' && '(mín. 6 caracteres)'}
                    </label>
                    <div className="relative">
                      <input
                        required
                        type={showPass ? 'text' : 'password'}
                        autoComplete={emailMode === 'login' ? 'current-password' : 'new-password'}
                        placeholder="••••••••"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full min-h-[40px] border border-slate-200 rounded-lg pl-3 pr-10 text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        className="absolute inset-y-0 right-0 px-2.5 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                        aria-label={showPass ? 'Ocultar contraseña' : 'Ver contraseña'}
                      >
                        {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[42px] bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold rounded-xl cursor-pointer"
                  >
                    {loading
                      ? 'Procesando...'
                      : emailMode === 'login'
                      ? 'Entrar con correo'
                      : 'Crear cuenta y enviar verificación'}
                  </button>

                  {emailMode === 'login' && (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleResetPassword}
                      className="w-full text-[11px] font-medium text-[#0D6E62] hover:underline cursor-pointer"
                    >
                      ¿Olvidaste tu contraseña? Enviar enlace por correo
                    </button>
                  )}

                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Al crear una cuenta con correo, te enviaremos un enlace de verificación antes de abrir tu tienda por seguridad.
                  </p>
                </form>
              )}
            </div>

            <p className="text-xs text-slate-500 text-center">
              Sin rentas ni licencias. Tus empleados nunca necesitan la contraseña de tu cuenta principal.
            </p>
          </div>
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto text-xs text-slate-500 border-t border-slate-200 pt-5 flex flex-wrap items-center justify-between gap-2">
        <span>Nexo POS · Administración Comercial</span>
        <span>Multiplataforma · Celular, Tableta y Computadora</span>
      </footer>
    </div>
  );
}
