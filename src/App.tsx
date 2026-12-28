import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, sendEmailVerification, signOut, User } from 'firebase/auth';
import { Building2, Eye, Lock, MailCheck, RefreshCw } from 'lucide-react';
import { auth } from './firebase';
import { Branch, NavModule, Product, Sale, SaleItem, SaleType, StaffRole, StoreSnapshot } from './types';
import {
  DEFAULT_BRANCH_ID,
  DEFAULT_BRANCH_NAME,
  fetchMoreProducts,
  getProductPricesForBranch,
  getProductStockForBranch,
  hasMoreProducts,
  loadStoreSnapshot,
  logAuditEvent,
  seedSampleCatalog,
  setActiveActorLabel,
  setActiveBranch,
  subscribeToOpenCashSessions,
} from './services/posStore';
import { formatAttendedByName, formatDateTime, formatMoney, isBranchFrozenForInventory, isOverdue, roundMoney, toTimestampMs } from './utils/format';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { Layout } from './components/Layout';
import { PinLockModal } from './components/PinLockModal';
import { OperatorLoginScreen } from './components/OperatorLoginScreen';
import { useTheme } from './hooks/useTheme';
import { useAutoLockSetting, useInactivityLock } from './hooks/useAutoLock';
import {
  dispatchBackRequest,
  getCurrentBackDepth,
  initBackHistoryGuard,
  observeOverlayHistory,
  pushBackHistoryStep,
  pushExitGuard,
  rearmBackGuardIfNeeded,
  tryCloseTopmostOverlay,
} from './hooks/useBackStack';
import {
  ActiveOperator,
  canRoleAccessModule,
  canRoleViewCosts,
  getAllowedBranchesForOperator,
  getDefaultModuleForRole,
  getRoleMaxDiscountPct,
  hasAllBranchAccess,
  hasAnyPinConfigured,
  hasPinSet,
  isOperatorSessionUnlocked,
  loadActiveOperator,
  ROLE_CAN_CANCEL_SALES,
  ROLE_CAN_ISSUE_INVOICES,
  saveActiveOperator,
  setOperatorSessionUnlocked,
} from './utils/pinAuth';
import { DashboardView } from './components/views/DashboardView';
import { PosView } from './components/views/PosView';
import { SalesHistoryView } from './components/views/SalesHistoryView';
import { InvoicingView } from './components/views/InvoicingView';
import { CatalogView } from './components/views/CatalogView';
import { CombosView } from './components/views/CombosView';
import { InventoryCountView } from './components/views/InventoryCountView';
import { ExpiryAdjustmentsView } from './components/views/ExpiryAdjustmentsView';
import { TransfersView } from './components/views/TransfersView';
import { ReceivablesView } from './components/views/ReceivablesView';
import { PayablesView } from './components/views/PayablesView';
import { BankingView } from './components/views/BankingView';
import { CustomersView } from './components/views/CustomersView';
import { SuppliersPurchasesView } from './components/views/SuppliersPurchasesView';
import { CashControlView } from './components/views/CashControlView';
import { ExpensesView } from './components/views/ExpensesView';
import { DeliveriesView } from './components/views/DeliveriesView';
import { ReturnsView } from './components/views/ReturnsView';
import { WarrantiesView } from './components/views/WarrantiesView';
import { PromotionsView } from './components/views/PromotionsView';
import { ReportsView } from './components/views/ReportsView';
import { UpdatesSettingsView } from './components/views/UpdatesSettingsView';

const EMPTY_SNAPSHOT: StoreSnapshot = {
  store: null,
  products: [],
  customers: [],
  suppliers: [],
  sales: [],
  receivables: [],
  payables: [],
  purchases: [],
  cashSessions: [],
  cashMovements: [],
  expenses: [],
  deliveries: [],
  inventoryMoves: [],
  staff: [],
  auditLogs: [],
  returns: [],
  warranties: [],
  promotions: [],
  combos: [],
  bankAccounts: [],
  bankMovements: [],
  accessCredentials: [],
  branches: [],
  stockTransfers: [],
};

function loadSavedBranchId(storeId: string): string {
  try {
    return localStorage.getItem(`cajaclara_branch_${storeId}`) || DEFAULT_BRANCH_ID;
  } catch {
    return DEFAULT_BRANCH_ID;
  }
}

function saveBranchId(storeId: string, branchId: string): void {
  try {
    localStorage.setItem(`cajaclara_branch_${storeId}`, branchId);
  } catch {
    // Ignore storage restriction
  }
}

function AppShell() {
  const { theme, setTheme, toggleTheme } = useTheme();
  const { autoLockMinutes, setAutoLockMinutes } = useAutoLockSetting();
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);
  const [, setVerifyTick] = useState(0);
  const [active, setActive] = useState<NavModule>('dashboard');
  const [snapshot, setSnapshot] = useState<StoreSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingQuote, setPendingQuote] = useState<{ sale: Sale; items: SaleItem[] } | null>(null);
  const [pendingPosSaleType, setPendingPosSaleType] = useState<SaleType | null>(null);
  const [operatorState, setOperatorState] = useState<ActiveOperator | null>(null);
  const [sessionUnlockedState, setSessionUnlockedState] = useState<boolean | null>(null);
  const [pinsVersion, setPinsVersion] = useState(0);
  const [pinModal, setPinModal] = useState<{
    mode: 'switch' | 'supervisor';
    title?: string;
    subtitle?: string;
    onAuthorized?: (op: ActiveOperator) => void;
  } | null>(null);
  const [shiftBlockOpen, setShiftBlockOpen] = useState(false);
  const [branchIdState, setBranchIdState] = useState<string | null>(null);
  const [overviewScope, setOverviewScope] = useState<'branch' | 'all'>('branch');
  const [productsHasMore, setProductsHasMore] = useState(false);
  const [exitToast, setExitToast] = useState(false);

  const navStackRef = useRef<NavModule[]>(['dashboard']);
  const lastBackAttemptRef = useRef(0);
  const isExitingRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);
  const pinModalRef = useRef(pinModal);
  const shiftBlockOpenRef = useRef(shiftBlockOpen);
  const backGuardContextRef = useRef<{ authEnabled: boolean; role: StaffRole | null }>({
    authEnabled: false,
    role: null,
  });

  pinModalRef.current = pinModal;
  shiftBlockOpenRef.current = shiftBlockOpen;

  const navigateTo = useCallback((mod: NavModule) => {
    setActive(mod);
    const stack = navStackRef.current;
    if (stack[stack.length - 1] !== mod) {
      stack.push(mod);
      if (stack.length > 25) stack.splice(0, stack.length - 25);
      pushBackHistoryStep(`mod:${mod}`);
    }
    lastBackAttemptRef.current = 0;
    setExitToast(false);
  }, []);

  const resetNavStack = useCallback((mod: NavModule) => {
    setActive(mod);
    navStackRef.current = [mod];
    lastBackAttemptRef.current = 0;
    setExitToast(false);
  }, []);

  // Push a real history entry when global modals open via user tap
  useEffect(() => {
    if (pinModal) pushBackHistoryStep('modal:pin');
  }, [pinModal]);

  useEffect(() => {
    if (shiftBlockOpen) pushBackHistoryStep('modal:shift-block');
  }, [shiftBlockOpen]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    initBackHistoryGuard();
    const stopOverlayObserver = observeOverlayHistory();

    const handleUserGesture = () => {
      rearmBackGuardIfNeeded();
    };

    const handlePopState = () => {
      if (isExitingRef.current) return;

      // 1. Mobile drawer / install guide (priority 40) and TicketModal print preview (priority 30)
      // Do NOT call pushState here: each action already pushed a real user-activated entry.
      if (dispatchBackRequest(30)) {
        lastBackAttemptRef.current = 0;
        setExitToast(false);
        return;
      }

      // 2. Active global modals in App.tsx before any inner overlay/tab
      if (shiftBlockOpenRef.current) {
        setShiftBlockOpen(false);
        lastBackAttemptRef.current = 0;
        setExitToast(false);
        return;
      }
      if (pinModalRef.current) {
        setPinModal(null);
        lastBackAttemptRef.current = 0;
        setExitToast(false);
        return;
      }

      // 3. Fallback: close topmost visible modal/overlay dialog across any view
      if (tryCloseTopmostOverlay()) {
        lastBackAttemptRef.current = 0;
        setExitToast(false);
        return;
      }

      // 4. Step back within active module's internal sub-menus/tabs (priority 1–29)
      if (dispatchBackRequest(1, 29)) {
        lastBackAttemptRef.current = 0;
        setExitToast(false);
        return;
      }

      // 5. Navigate back through visited modules in the app
      const stack = navStackRef.current;
      const ctx = backGuardContextRef.current;
      while (stack.length > 1) {
        stack.pop();
        const prev = stack[stack.length - 1];
        if (!ctx.authEnabled || !ctx.role || canRoleAccessModule(ctx.role, prev)) {
          setActive(prev);
          lastBackAttemptRef.current = 0;
          setExitToast(false);
          return;
        }
      }

      // 6. At root/home screen (no modals, sub-tabs, or prior modules left):
      // Require double Back within 2.5s to exit.
      const now = Date.now();
      if (now - lastBackAttemptRef.current <= 2500) {
        isExitingRef.current = true;
        if (exitTimerRef.current !== null) {
          window.clearTimeout(exitTimerRef.current);
          exitTimerRef.current = null;
        }
        setExitToast(false);
        const depth = getCurrentBackDepth();
        window.history.go(-(depth + 1));
        return;
      }

      lastBackAttemptRef.current = now;
      setExitToast(true);
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = window.setTimeout(() => {
        setExitToast(false);
        lastBackAttemptRef.current = 0;
        exitTimerRef.current = null;
      }, 2500);
      pushExitGuard();
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('pointerdown', handleUserGesture, { passive: true });
    return () => {
      stopOverlayObserver();
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('pointerdown', handleUserGesture);
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setVerifyNotice(null);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const reload = useCallback(async (uid: string, initial = false) => {
    if (initial) setLoading(true);
    else setRefreshing(true);
    setErrorMsg(null);
    try {
      const data = await loadStoreSnapshot(uid);
      setSnapshot(data);
      setProductsHasMore(hasMoreProducts(uid));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudieron cargar los datos de tu tienda.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const handleLoadMoreProducts = useCallback(async (uid: string): Promise<number> => {
    const res = await fetchMoreProducts(uid, 25);
    setProductsHasMore(res.hasMore);
    if (res.products.length === 0) return 0;
    setSnapshot((prev) => {
      const map = new Map(prev.products.map((p) => [p.id, p]));
      for (const p of res.products) map.set(p.id, p);
      return {
        ...prev,
        products: Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'es')),
      };
    });
    return res.products.length;
  }, []);

  const handleProductFound = useCallback((product: Product) => {
    setSnapshot((prev) => {
      if (prev.products.some((p) => p.id === product.id)) return prev;
      return {
        ...prev,
        products: [...prev.products, product].sort((a, b) => a.name.localeCompare(b.name, 'es')),
      };
    });
  }, []);

  const userVerified = Boolean(user?.emailVerified);

  useEffect(() => {
    if (authReady && user && userVerified) {
      reload(user.uid, true);
    }
  }, [authReady, user, userVerified, reload]);

  useEffect(() => {
    if (!user) {
      setActiveActorLabel(null);
      return;
    }
    const ownerCredName = snapshot.accessCredentials.find((c) => c.operatorId === 'owner')?.displayName;
    const rawFallback = user.displayName
      ? formatAttendedByName(user.displayName)
      : user.email?.split('@')[0] || 'Dueño';
    const fallbackOwner = ownerCredName && ownerCredName !== 'Dueño' ? ownerCredName : rawFallback;
    const rawOp = operatorState ?? loadActiveOperator(user.uid, fallbackOwner);
    const op =
      rawOp.id === 'owner' && rawOp.name === 'Dueño' && fallbackOwner !== 'Dueño'
        ? { ...rawOp, name: fallbackOwner }
        : rawOp;
    const label = op.username ? `${op.name} (@${op.username})` : op.name;
    setActiveActorLabel(label);
  }, [user, operatorState, pinsVersion, snapshot.accessCredentials]);

  useEffect(() => {
    if (!authReady || !user || !userVerified) return;
    const unsub = subscribeToOpenCashSessions(user.uid, (liveOpen) => {
      setSnapshot((prev) => {
        const liveIds = new Set(liveOpen.map((s) => s.id));
        const previousOpenIds = prev.cashSessions.filter((s) => s.status === 'abierta').map((s) => s.id);
        const closedRemotely = previousOpenIds.some((id) => !liveIds.has(id));
        const closedList = prev.cashSessions
          .filter((s) => s.status !== 'abierta' && !liveIds.has(s.id))
          .concat(
            prev.cashSessions
              .filter((s) => s.status === 'abierta' && !liveIds.has(s.id))
              .map((s) => ({ ...s, status: 'cerrada' as const })),
          );
        const merged = [...liveOpen, ...closedList].sort(
          (a, b) => toTimestampMs(b.createdAt ?? b.openedAt) - toTimestampMs(a.createdAt ?? a.openedAt),
        );
        if (closedRemotely) {
          void reload(user.uid, false);
        }
        return { ...prev, cashSessions: merged };
      });
    });
    return unsub;
  }, [authReady, user, userVerified, reload]);

  const storeUidForBranches = user?.uid ?? '';
  const normalizedBranches: Branch[] = useMemo(() => {
    const raw = snapshot.branches;
    const hasDefault = raw.some((b) => b.isDefault || b.id === DEFAULT_BRANCH_ID);
    if (hasDefault) return raw;
    const virtualDefault: Branch = {
      id: DEFAULT_BRANCH_ID,
      ownerId: storeUidForBranches,
      name: DEFAULT_BRANCH_NAME,
      address: snapshot.store?.address ?? '',
      phone: snapshot.store?.phone ?? '',
      active: true,
      isDefault: true,
    };
    return [virtualDefault, ...raw];
  }, [snapshot.branches, snapshot.store?.address, snapshot.store?.phone, storeUidForBranches]);

  const defaultBranchId = useMemo(
    () => normalizedBranches.find((b) => b.isDefault)?.id ?? DEFAULT_BRANCH_ID,
    [normalizedBranches],
  );

  const ownerNameForScope = user?.displayName || user?.email?.split('@')[0] || 'Dueño';
  const authEnabledForScope =
    Boolean(user) &&
    userVerified &&
    (snapshot.accessCredentials.length > 0 || (storeUidForBranches ? hasAnyPinConfigured(storeUidForBranches) : false));
  const currentOpForScope = storeUidForBranches
    ? (operatorState ?? loadActiveOperator(storeUidForBranches, ownerNameForScope))
    : null;
  const accessibleBranches = useMemo(
    () =>
      !authEnabledForScope || !currentOpForScope
        ? normalizedBranches
        : getAllowedBranchesForOperator(normalizedBranches, currentOpForScope),
    [authEnabledForScope, currentOpForScope, normalizedBranches],
  );

  const resolvedBranchId = branchIdState ?? (storeUidForBranches ? loadSavedBranchId(storeUidForBranches) : DEFAULT_BRANCH_ID);
  const activeBranch = useMemo(
    () =>
      accessibleBranches.find((b) => b.id === resolvedBranchId && b.active) ??
      accessibleBranches.find((b) => b.id === defaultBranchId) ??
      accessibleBranches.find((b) => b.active) ??
      accessibleBranches[0] ??
      normalizedBranches[0],
    [accessibleBranches, resolvedBranchId, defaultBranchId, normalizedBranches],
  );

  useEffect(() => {
    if (activeBranch) {
      setActiveBranch({ id: activeBranch.id, name: activeBranch.name });
    }
  }, [activeBranch]);

  const branchScopedSnapshot: StoreSnapshot = useMemo(() => {
    const targetBranchId = activeBranch?.id ?? defaultBranchId;
    const inBranch = (branchId?: string) => (branchId || defaultBranchId) === targetBranchId;
    return {
      ...snapshot,
      branches: normalizedBranches,
      products: snapshot.products.map((p) => {
        const bp = getProductPricesForBranch(p, targetBranchId);
        return {
          ...p,
          stock: getProductStockForBranch(p, targetBranchId, defaultBranchId),
          salePrice: bp.salePrice,
          wholesalePrice: bp.wholesalePrice,
          creditPrice: bp.creditPrice,
        };
      }),
      sales: snapshot.sales.filter((s) => inBranch(s.branchId)),
      cashSessions: snapshot.cashSessions.filter((c) => inBranch(c.branchId)),
      cashMovements: snapshot.cashMovements.filter((m) => inBranch(m.branchId)),
      inventoryMoves: snapshot.inventoryMoves.filter((m) => inBranch(m.branchId)),
      expenses: snapshot.expenses.filter((e) => inBranch(e.branchId)),
      purchases: snapshot.purchases.filter((p) => inBranch(p.branchId)),
      returns: snapshot.returns.filter((r) => inBranch(r.branchId)),
    };
  }, [snapshot, normalizedBranches, activeBranch?.id, defaultBranchId]);

  const currentStoreIdForLock = user?.uid ?? '';
  const hasOpenCashInBranchForLock = branchScopedSnapshot.cashSessions.some((s) => s.status === 'abierta');
  const authEnabledForLock =
    Boolean(user) &&
    userVerified &&
    (snapshot.accessCredentials.length > 0 || (currentStoreIdForLock ? hasAnyPinConfigured(currentStoreIdForLock) : false));
  const sessionUnlockedForLock =
    sessionUnlockedState ?? (currentStoreIdForLock ? isOperatorSessionUnlocked(currentStoreIdForLock) : false);

  useInactivityLock(
    authEnabledForLock && sessionUnlockedForLock && !hasOpenCashInBranchForLock,
    autoLockMinutes,
    () => {
      if (!currentStoreIdForLock) return;
      setOperatorSessionUnlocked(currentStoreIdForLock, false);
      setSessionUnlockedState(false);
    },
  );

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F6F7F9] flex items-center justify-center">
        <div className="text-sm text-slate-500">Iniciando Nexo POS...</div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  if (!user.emailVerified) {
    const handleCheckVerified = async () => {
      setVerifyBusy(true);
      setVerifyNotice(null);
      try {
        await user.reload();
        setVerifyTick((t) => t + 1);
        if (!auth.currentUser?.emailVerified) {
          setVerifyNotice('Tu correo todavía aparece como pendiente de verificar. Revisa tu bandeja o spam.');
        }
      } catch {
        setVerifyNotice('No se pudo comprobar la verificación. Intenta de nuevo.');
      } finally {
        setVerifyBusy(false);
      }
    };

    const handleResendVerification = async () => {
      setVerifyBusy(true);
      setVerifyNotice(null);
      try {
        await sendEmailVerification(user);
        setVerifyNotice(`Reenviamos el enlace de verificación a ${user.email}.`);
      } catch {
        setVerifyNotice('Espera unos segundos antes de solicitar otro correo de verificación.');
      } finally {
        setVerifyBusy(false);
      }
    };

    return (
      <div className="min-h-screen bg-[#F6F7F9] flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-7 space-y-4 shadow-sm">
          <div className="w-11 h-11 rounded-xl bg-[#E6F4F2] text-[#0D6E62] flex items-center justify-center">
            <MailCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">Verifica tu correo electrónico</h2>
            <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
              Enviamos un enlace de confirmación a <strong>{user.email}</strong>. Por seguridad, tus datos en Firebase solo se habilitan cuando confirmas tu correo.
            </p>
          </div>
          {verifyNotice && (
            <div className="text-xs text-[#0D6E62] bg-[#E6F4F2] border border-[#0D6E62]/30 rounded-lg px-3.5 py-2.5">
              {verifyNotice}
            </div>
          )}
          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={verifyBusy}
              onClick={handleCheckVerified}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-50 text-white text-xs font-semibold rounded-xl cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${verifyBusy ? 'animate-spin' : ''}`} />
              <span>Ya verifiqué mi correo</span>
            </button>
            <button
              type="button"
              disabled={verifyBusy}
              onClick={handleResendVerification}
              className="w-full min-h-[40px] border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer"
            >
              Reenviar correo de verificación
            </button>
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="w-full min-h-[38px] text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              Volver y usar Google u otro correo
            </button>
          </div>
        </div>
      </div>
    );
  }

  const storeId = user.uid;
  const rawOwnerDisplayName = user.displayName || user.email?.split('@')[0] || 'Dueño';
  const ownerCredName = snapshot.accessCredentials.find((c) => c.operatorId === 'owner')?.displayName;
  const ownerDisplayName =
    ownerCredName && ownerCredName !== 'Dueño' ? ownerCredName : rawOwnerDisplayName;
  const rawActiveOperator = operatorState ?? loadActiveOperator(storeId, ownerDisplayName);
  const activeOperator =
    rawActiveOperator.id === 'owner' && rawActiveOperator.name === 'Dueño' && ownerDisplayName !== 'Dueño'
      ? { ...rawActiveOperator, name: ownerDisplayName }
      : rawActiveOperator;
  void pinsVersion;
  const cloudAuthEnabled = snapshot.accessCredentials.length > 0;
  const authEnabled = cloudAuthEnabled || hasAnyPinConfigured(storeId);
  const sessionUnlocked = sessionUnlockedState ?? isOperatorSessionUnlocked(storeId);
  const showOperatorControl = authEnabled || snapshot.staff.length > 0;
  const canCancelSales = !authEnabled || ROLE_CAN_CANCEL_SALES[activeOperator.role];
  const canIssueInvoices = !authEnabled || ROLE_CAN_ISSUE_INVOICES[activeOperator.role];
  const isSupervisorRole =
    !authEnabled ||
    activeOperator.isOwner ||
    activeOperator.role === 'owner' ||
    activeOperator.role === 'admin' ||
    activeOperator.role === 'manager';
  const isOwnerOperator =
    !authEnabled || (activeOperator.isOwner && activeOperator.role === 'owner');
  const isAccountant = authEnabled && activeOperator.role === 'accountant';
  const isBranchFrozen = isBranchFrozenForInventory(snapshot.store, activeBranch?.id ?? defaultBranchId);
  const effectiveReadOnly = isAccountant || isBranchFrozen;
  const operatorHasAllBranches = !authEnabled || hasAllBranchAccess(activeOperator);
  const canViewCosts = !authEnabled || canRoleViewCosts(snapshot.store, activeOperator.role);
  const maxDiscountPct = authEnabled ? getRoleMaxDiscountPct(snapshot.store, activeOperator.role) : 100;
  const maxCashWithdrawalNoAuth = Number(snapshot.store?.maxCashWithdrawalNoAuth) || 0;
  const canProcessReturnsWithoutAuth =
    isSupervisorRole || snapshot.store?.requireAuthOnReturns === false;
  const canWaiveLateFee =
    isSupervisorRole || snapshot.store?.requireAuthWaiveLateFee === false;
  const canOverrideCreditTerms =
    isSupervisorRole || snapshot.store?.lockCreditTermsForStaff === false;
  const canEditDeliveryFee =
    isSupervisorRole || snapshot.store?.allowCashierEditDeliveryFee === true;

  const openCashSession = branchScopedSnapshot.cashSessions.find((s) => s.status === 'abierta') ?? null;
  const openCashBalance = openCashSession ? roundMoney(openCashSession.expectedCash ?? 0) : 0;
  const storeCurrency = snapshot.store?.currency ?? 'MXN';
  const activeBranchName = activeBranch?.name ?? DEFAULT_BRANCH_NAME;

  const handleSelectBranch = (nextId: string) => {
    setBranchIdState(nextId);
    saveBranchId(storeId, nextId);
    const chosen = normalizedBranches.find((b) => b.id === nextId);
    if (chosen) {
      setActiveBranch({ id: chosen.id, name: chosen.name });
    }
  };

  const handleLockShift = () => {
    if (openCashSession) {
      setShiftBlockOpen(true);
      return;
    }
    setOperatorSessionUnlocked(storeId, false);
    setSessionUnlockedState(false);
  };

  const operatorLabel = activeOperator.username
    ? `${activeOperator.name} (@${activeOperator.username})`
    : activeOperator.name;
  const hasOpenCashNow = Boolean(openCashSession);

  const handleOperatorLogin = (op: ActiveOperator) => {
    saveActiveOperator(storeId, op);
    setActiveActorLabel(op.username ? `${op.name} (@${op.username})` : op.name);
    setOperatorState(op);
    setOperatorSessionUnlocked(storeId, true);
    setSessionUnlockedState(true);
    const opBranches = getAllowedBranchesForOperator(normalizedBranches, op);
    if (opBranches.length > 0 && !opBranches.some((b) => b.id === resolvedBranchId)) {
      handleSelectBranch(opBranches[0].id);
    }
    if (!hasAllBranchAccess(op)) {
      setOverviewScope('branch');
    }
    if (op.role === 'cashier' && !hasOpenCashNow && canRoleAccessModule(op.role, 'cash')) {
      resetNavStack('cash');
      return;
    }
    if (!canRoleAccessModule(op.role, active)) {
      resetNavStack(getDefaultModuleForRole(op.role));
    }
  };

  const handleSafeSignOut = () => {
    if (openCashSession) {
      setShiftBlockOpen(true);
      return;
    }
    if (cloudAuthEnabled || hasPinSet(storeId, 'owner')) {
      setPinModal({
        mode: 'supervisor',
        title: 'Desvincular cuenta principal',
        subtitle: cloudAuthEnabled
          ? 'Ingresa usuario y contraseña de dueño o administrador para desvincular este equipo'
          : 'Ingresa el PIN de dueño o administrador para salir de la cuenta principal',
        onAuthorized: (op) => {
          if (op.role !== 'owner' && op.role !== 'admin') {
            setErrorMsg('Solo Dueño o Administrador pueden desvincular la cuenta principal.');
            return;
          }
          setOperatorSessionUnlocked(storeId, false);
          void signOut(auth);
        },
      });
      return;
    }
    setOperatorSessionUnlocked(storeId, false);
    void signOut(auth);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F6F7F9] flex items-center justify-center">
        <div className="text-sm text-slate-500">Sincronizando tu tienda...</div>
      </div>
    );
  }

  if (authEnabled && !sessionUnlocked) {
    return (
      <>
      <OperatorLoginScreen
        storeId={storeId}
        storeName={snapshot.store?.name ?? 'Mi Tienda'}
        ownerName={ownerDisplayName}
        staff={snapshot.staff}
        accessCredentials={snapshot.accessCredentials}
        initialOperatorId={activeOperator.id}
        onUnlocked={handleOperatorLogin}
        onUnlinkGoogle={() => {
          setOperatorSessionUnlocked(storeId, false);
          void signOut(auth);
        }}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
      {exitToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[100] pointer-events-none px-4 py-2.5 rounded-xl bg-slate-900/95 text-white text-xs font-semibold shadow-lg border border-white/10 whitespace-nowrap"
        >
          Vuelve a deslizar o presionar Atrás para salir
        </div>
      )}
    </>
    );
  }

  const effectiveActive =
    authEnabled && !canRoleAccessModule(activeOperator.role, active)
      ? getDefaultModuleForRole(activeOperator.role)
      : active;

  backGuardContextRef.current = {
    authEnabled,
    role: activeOperator.role,
  };

  const hasOpenCash = Boolean(openCashSession);
  const openCashOpenedMs = openCashSession ? toTimestampMs(openCashSession.openedAt) : 0;
  const openCashHours = openCashOpenedMs > 0 ? Math.max(0, (Date.now() - openCashOpenedMs) / 3600000) : 0;
  const overdueCxC = branchScopedSnapshot.receivables.filter((r) => isOverdue(r.nextDueDate, r.balanceDue)).length;
  const overdueCxP = branchScopedSnapshot.payables.filter((p) => isOverdue(p.dueDate, p.balanceDue)).length;

  const overviewSnapshot =
    overviewScope === 'all' && operatorHasAllBranches && accessibleBranches.length > 1
      ? { ...snapshot, branches: normalizedBranches }
      : branchScopedSnapshot;

  const handleSeed = async () => {
    await seedSampleCatalog(storeId);
    await reload(storeId, false);
  };

  return (
    <Layout
      active={effectiveActive}
      onNavigate={navigateTo}
      storeName={snapshot.store?.name ?? 'Mi Tienda'}
      userEmail={user.email ?? ''}
      hasOpenCash={hasOpenCash}
      openCashHours={openCashHours}
      overdueCxC={overdueCxC}
      overdueCxP={overdueCxP}
      onRefresh={() => reload(storeId, false)}
      refreshing={refreshing}
      onSignOut={handleSafeSignOut}
      activeOperator={activeOperator}
      pinsEnabled={authEnabled}
      showOperatorControl={showOperatorControl}
      onLockShift={handleLockShift}
      theme={theme}
      onToggleTheme={toggleTheme}
      branches={accessibleBranches}
      activeBranchId={activeBranch?.id ?? defaultBranchId}
      onChangeBranch={handleSelectBranch}
      canSwitchBranch={accessibleBranches.length > 1 && (isSupervisorRole || !hasOpenCash)}
      onOpenOperatorSwitch={() =>
        setPinModal({
          mode: 'switch',
          onAuthorized: (op) => {
            handleOperatorLogin(op);
          },
        })
      }
      onLockedNavAttempt={(mod) => {
        const requiresAdminOrOwner = mod === 'staff' || mod === 'updates' || mod === 'banking';
        setPinModal({
          mode: 'supervisor',
          title: 'Acceso restringido',
          subtitle: cloudAuthEnabled
            ? requiresAdminOrOwner
              ? 'Ingresa usuario y contraseña de dueño o admin para abrir este módulo'
              : 'Ingresa usuario y contraseña de superior para abrir este módulo'
            : requiresAdminOrOwner
              ? 'Ingresa PIN de dueño o admin para abrir este módulo'
              : 'Ingresa PIN de superior para abrir este módulo',
          onAuthorized: (op) => {
            if (requiresAdminOrOwner && op.role !== 'owner' && op.role !== 'admin') {
              setErrorMsg('Solo Dueño o Administrador pueden abrir este módulo.');
              return;
            }
            if (!canRoleAccessModule(op.role, mod)) {
              setErrorMsg('El rol autorizado no tiene permiso para abrir este módulo.');
              return;
            }
            handleOperatorLogin(op);
            navigateTo(mod);
          },
        });
      }}
    >
      {errorMsg && (
        <div className="mb-4 text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-xl px-4 py-3 break-words [overflow-wrap:anywhere]">
          {errorMsg}
        </div>
      )}

      {!loading && !cloudAuthEnabled && effectiveActive !== 'staff' && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 bg-[#E6F4F2] border border-[#0D6E62]/25 rounded-xl px-4 py-3 text-xs text-slate-800">
          <span>
            Configura tu <strong>usuario y contraseña</strong> para activar el login sincronizado en todas tus sucursales y proteger los datos de tu cuenta.
          </span>
          <button
            type="button"
            onClick={() => navigateTo('staff')}
            className="min-h-[34px] px-3.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer"
          >
            Ir a Personal y Accesos
          </button>
        </div>
      )}

      {isAccountant && (
        <div className="mb-4 flex items-center gap-2.5 bg-slate-100 border border-slate-300 rounded-xl px-4 py-2.5 text-xs text-slate-700">
          <Eye className="w-4 h-4 text-[#0D6E62] shrink-0" />
          <span>
            <strong>Modo solo lectura (Contador):</strong> puedes consultar información y exportar a Excel, sin modificar registros.
          </span>
        </div>
      )}

      {isBranchFrozen && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 bg-amber-50 border border-[#B45309]/40 rounded-xl px-4 py-3 text-xs text-slate-800">
          <div className="flex items-start gap-2.5 min-w-0">
            <Lock className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-semibold text-[#B45309]">
                Sistema cerrado por inventario anual · {activeBranchName}
              </div>
              <div className="text-[11px] text-slate-700 mt-0.5">
                {snapshot.store?.inventoryFreezeReason || 'Inventario anual en curso'}
                {snapshot.store?.inventoryFreezeBy ? ` · Cerrado por ${snapshot.store.inventoryFreezeBy}` : ''}
                {snapshot.store?.inventoryFreezeAt ? ` · ${formatDateTime(snapshot.store.inventoryFreezeAt)}` : ''}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canRoleAccessModule(activeOperator.role, 'inventory_count') && effectiveActive !== 'inventory_count' && (
              <button
                type="button"
                onClick={() => navigateTo('inventory_count')}
                className="min-h-[32px] px-3 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-[11px] font-semibold rounded-lg cursor-pointer whitespace-nowrap"
              >
                Ir a Conteo físico
              </button>
            )}
            {canRoleAccessModule(activeOperator.role, 'staff') && effectiveActive !== 'staff' && (
              <button
                type="button"
                onClick={() => navigateTo('staff')}
                className="min-h-[32px] px-3 border border-[#B45309]/40 bg-white hover:bg-amber-100/60 text-[#B45309] text-[11px] font-semibold rounded-lg cursor-pointer whitespace-nowrap"
              >
                Administrar cierre
              </button>
            )}
          </div>
        </div>
      )}

      {loading ? (
        <div className="py-20 text-center text-sm text-slate-500">Sincronizando tu tienda...</div>
      ) : isBranchFrozen &&
        (effectiveActive === 'pos' ||
          effectiveActive === 'combos' ||
          effectiveActive === 'expiries' ||
          effectiveActive === 'expiry_adjustments' ||
          effectiveActive === 'transfers' ||
          effectiveActive === 'cash' ||
          effectiveActive === 'deliveries' ||
          effectiveActive === 'returns' ||
          effectiveActive === 'promotions') ? (
        <div className="bg-white border border-slate-200 rounded-2xl max-w-lg mx-auto my-10 p-7 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-amber-50 text-[#B45309] flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Módulo bloqueado por inventario anual
            </h2>
            <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
              Para evitar movimientos que alteren el conteo en <strong>{activeBranchName}</strong>, este módulo está congelado temporalmente. Solo <strong>Sistemas (Administrador)</strong> puede reabrir la operación cuando termine el inventario.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {canRoleAccessModule(activeOperator.role, 'inventory_count') && (
              <button
                type="button"
                onClick={() => navigateTo('inventory_count')}
                className="min-h-[38px] px-4 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Ir a Conteo físico
              </button>
            )}
            <button
              type="button"
              onClick={() => navigateTo('dashboard')}
              className="min-h-[38px] px-4 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
            >
              Volver a Inicio
            </button>
          </div>
        </div>
      ) : (
        <>
          {(effectiveActive === 'dashboard' || effectiveActive === 'reports' || effectiveActive === 'invoicing') &&
            operatorHasAllBranches &&
            accessibleBranches.length > 1 && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs">
                <span className="flex items-center gap-2 text-slate-600">
                  <Building2 className="w-4 h-4 text-[#0D6E62]" />
                  <span>
                    Vista actual:{' '}
                    <strong className="text-slate-900">
                      {overviewScope === 'all'
                        ? `Consolidado (${normalizedBranches.filter((b) => b.active).length} sucursales)`
                        : activeBranchName}
                    </strong>
                  </span>
                </span>
                <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setOverviewScope('branch')}
                    className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                      overviewScope === 'branch'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Solo {activeBranchName}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOverviewScope('all')}
                    className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                      overviewScope === 'all'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Todas las sucursales
                  </button>
                </div>
              </div>
            )}

          {effectiveActive === 'dashboard' && (
            <DashboardView
              data={overviewSnapshot}
              onNavigate={navigateTo}
              onSeedSample={handleSeed}
              canViewCosts={canViewCosts}
            />
          )}
          {effectiveActive === 'pos' && (
            <PosView
              storeId={storeId}
              data={branchScopedSnapshot}
              allProducts={snapshot.products}
              activeBranch={activeBranch}
              onReload={() => reload(storeId, false)}
              onProductFound={handleProductFound}
              onGoToCash={() => navigateTo('cash')}
              pendingQuote={pendingQuote}
              onQuoteConsumed={() => setPendingQuote(null)}
              initialSaleType={pendingPosSaleType}
              onInitialSaleTypeConsumed={() => setPendingPosSaleType(null)}
              maxDiscountPct={maxDiscountPct}
              canOverrideCreditTerms={canOverrideCreditTerms}
              canEditDeliveryFee={canEditDeliveryFee}
              onRequestSupervisorAuth={(proceed, reason) =>
                setPinModal({
                  mode: 'supervisor',
                  title: 'Autorizar operación',
                  subtitle:
                    reason ||
                    (cloudAuthEnabled
                      ? 'Se requiere usuario y contraseña de dueño o administrador para autorizar esta operación'
                      : 'Se requiere PIN de dueño o administrador para autorizar esta operación'),
                  onAuthorized: () => proceed(),
                })
              }
            />
          )}
          {effectiveActive === 'sales' && (
            <SalesHistoryView
              storeId={storeId}
              data={branchScopedSnapshot}
              onReload={() => reload(storeId, false)}
              canCancelSales={canCancelSales}
              readOnly={effectiveReadOnly}
              onRequestSupervisorCancel={(proceed) =>
                setPinModal({
                  mode: 'supervisor',
                  title: 'Autorizar cancelación',
                  subtitle: cloudAuthEnabled
                    ? 'Se requiere usuario y contraseña de dueño o administrador para cancelar una venta'
                    : 'Se requiere PIN de dueño o administrador para cancelar una venta',
                  onAuthorized: () => proceed(),
                })
              }
              onLoadQuoteToPos={(sale, items) => {
                setPendingQuote({ sale, items });
                navigateTo('pos');
              }}
              onCreateQuote={() => {
                setPendingPosSaleType('cotizacion');
                navigateTo('pos');
              }}
            />
          )}
          {effectiveActive === 'invoicing' && (
            <InvoicingView
              storeId={storeId}
              data={overviewSnapshot}
              onReload={() => reload(storeId, false)}
              canIssueInvoices={canIssueInvoices}
              readOnly={effectiveReadOnly}
            />
          )}
          {effectiveActive === 'catalog' && (
            <CatalogView
              storeId={storeId}
              data={branchScopedSnapshot}
              rawProducts={snapshot.products}
              activeBranchId={activeBranch?.id ?? defaultBranchId}
              hasMoreProducts={productsHasMore}
              onLoadMoreProducts={() => handleLoadMoreProducts(storeId)}
              onProductFound={handleProductFound}
              onReload={() => reload(storeId, false)}
              canViewCosts={canViewCosts}
              isSupervisor={isSupervisorRole}
              onRequestSupervisorAuth={(proceed, reason) =>
                setPinModal({
                  mode: 'supervisor',
                  title: 'Autorizar cambio de precio',
                  subtitle:
                    reason ||
                    (cloudAuthEnabled
                      ? 'Se requiere usuario y contraseña de dueño o administrador para cambiar precios o costos'
                      : 'Se requiere PIN de dueño o administrador para cambiar precios o costos'),
                  onAuthorized: () => proceed(),
                })
              }
            />
          )}
          {effectiveActive === 'combos' && (
            <CombosView storeId={storeId} data={branchScopedSnapshot} onReload={() => reload(storeId, false)} />
          )}
          {effectiveActive === 'inventory_count' && (
            <InventoryCountView
              storeId={storeId}
              data={branchScopedSnapshot}
              onReload={() => reload(storeId, false)}
              canViewCosts={canViewCosts}
              isSupervisor={isSupervisorRole}
              onRequestSupervisorAuth={(proceed, reason) =>
                setPinModal({
                  mode: 'supervisor',
                  title: 'Autorizar revisión de inventario',
                  subtitle:
                    reason ||
                    (cloudAuthEnabled
                      ? 'Se requiere usuario y contraseña de supervisor para revelar las diferencias del conteo a ciegas'
                      : 'Se requiere PIN de supervisor para revelar las diferencias del conteo a ciegas'),
                  onAuthorized: () => proceed(),
                })
              }
            />
          )}
          {effectiveActive === 'expiries' && (
            <ExpiryAdjustmentsView
              key="expiries"
              mode="caducidad"
              storeId={storeId}
              data={branchScopedSnapshot}
              onReload={() => reload(storeId, false)}
              canViewCosts={canViewCosts}
              canAdjustInventory={canCancelSales || activeOperator.role === 'warehouse'}
              onRequestSupervisorAuth={(proceed) =>
                setPinModal({
                  mode: 'supervisor',
                  title: 'Autorizar baja por caducidad',
                  subtitle: cloudAuthEnabled
                    ? 'Se requiere usuario y contraseña de dueño o administrador para descontar mermas'
                    : 'Se requiere PIN de dueño o administrador para descontar mermas',
                  onAuthorized: () => proceed(),
                })
              }
            />
          )}
          {effectiveActive === 'expiry_adjustments' && (
            <ExpiryAdjustmentsView
              key="expiry_adjustments"
              mode="ajustes"
              storeId={storeId}
              data={branchScopedSnapshot}
              onReload={() => reload(storeId, false)}
              canViewCosts={canViewCosts}
              canAdjustInventory={canCancelSales || activeOperator.role === 'warehouse'}
              onRequestSupervisorAuth={(proceed) =>
                setPinModal({
                  mode: 'supervisor',
                  title: 'Autorizar ajuste',
                  subtitle: cloudAuthEnabled
                    ? 'Se requiere usuario y contraseña de dueño o administrador para aplicar ajustes o mermas'
                    : 'Se requiere PIN de dueño o administrador para aplicar ajustes o mermas',
                  onAuthorized: () => proceed(),
                })
              }
            />
          )}
          {effectiveActive === 'transfers' && (
            <TransfersView
              storeId={storeId}
              data={branchScopedSnapshot}
              allProducts={snapshot.products}
              branches={normalizedBranches}
              activeBranchId={activeBranch?.id ?? defaultBranchId}
              isSupervisor={isSupervisorRole}
              canViewCosts={canViewCosts}
              onReload={() => reload(storeId, false)}
            />
          )}
          {effectiveActive === 'receivables' && (
            <ReceivablesView
              storeId={storeId}
              data={branchScopedSnapshot}
              onReload={() => reload(storeId, false)}
              onGoToCash={() => navigateTo('cash')}
              canWaiveLateFee={canWaiveLateFee}
              canOverrideCreditTerms={canOverrideCreditTerms}
              readOnly={effectiveReadOnly}
              onRequestSupervisorAuth={(proceed, reason) =>
                setPinModal({
                  mode: 'supervisor',
                  title: 'Autorizar condonación',
                  subtitle:
                    reason ||
                    (cloudAuthEnabled
                      ? 'Se requiere usuario y contraseña de dueño o administrador para condonar mora'
                      : 'Se requiere PIN de dueño o administrador para condonar mora'),
                  onAuthorized: () => proceed(),
                })
              }
            />
          )}
          {effectiveActive === 'payables' && (
            <PayablesView
              storeId={storeId}
              data={branchScopedSnapshot}
              onReload={() => reload(storeId, false)}
              readOnly={effectiveReadOnly}
            />
          )}
          {effectiveActive === 'banking' && (
            <BankingView
              storeId={storeId}
              data={branchScopedSnapshot}
              onReload={() => reload(storeId, false)}
              readOnly={effectiveReadOnly}
            />
          )}
          {effectiveActive === 'customers' && (
            <CustomersView storeId={storeId} data={branchScopedSnapshot} onReload={() => reload(storeId, false)} />
          )}
          {effectiveActive === 'purchases' && (
            <SuppliersPurchasesView
              storeId={storeId}
              data={branchScopedSnapshot}
              onReload={() => reload(storeId, false)}
              canViewCosts={canViewCosts}
              readOnly={effectiveReadOnly}
            />
          )}
          {effectiveActive === 'cash' && (
            <CashControlView
              storeId={storeId}
              data={branchScopedSnapshot}
              onReload={() => reload(storeId, false)}
              operatorLabel={operatorLabel}
              branchName={activeBranchName}
              isSupervisor={isSupervisorRole}
              maxCashWithdrawalNoAuth={maxCashWithdrawalNoAuth}
              onRequestSupervisorAuth={(proceed, reason) =>
                setPinModal({
                  mode: 'supervisor',
                  title: 'Autorizar retiro de caja',
                  subtitle:
                    reason ||
                    (cloudAuthEnabled
                      ? 'Se requiere usuario y contraseña de dueño o administrador para retiros mayores al límite'
                      : 'Se requiere PIN de dueño o administrador para retiros mayores al límite'),
                  onAuthorized: () => proceed(),
                })
              }
              onCashOpened={activeOperator.role === 'cashier' ? () => navigateTo('pos') : undefined}
            />
          )}
          {effectiveActive === 'expenses' && (
            <ExpensesView
              storeId={storeId}
              data={branchScopedSnapshot}
              onReload={() => reload(storeId, false)}
              readOnly={effectiveReadOnly}
            />
          )}
          {effectiveActive === 'deliveries' && (
            <DeliveriesView storeId={storeId} data={branchScopedSnapshot} onReload={() => reload(storeId, false)} />
          )}
          {effectiveActive === 'returns' && (
            <ReturnsView
              storeId={storeId}
              data={branchScopedSnapshot}
              onReload={() => reload(storeId, false)}
              canProcessReturnsWithoutAuth={canProcessReturnsWithoutAuth}
              onRequestSupervisorAuth={(proceed, reason) =>
                setPinModal({
                  mode: 'supervisor',
                  title: 'Autorizar devolución',
                  subtitle:
                    reason ||
                    (cloudAuthEnabled
                      ? 'Se requiere usuario y contraseña de dueño o administrador para procesar devoluciones'
                      : 'Se requiere PIN de dueño o administrador para procesar devoluciones'),
                  onAuthorized: () => proceed(),
                })
              }
            />
          )}
          {effectiveActive === 'warranties' && (
            <WarrantiesView storeId={storeId} data={branchScopedSnapshot} onReload={() => reload(storeId, false)} />
          )}
          {effectiveActive === 'promotions' && (
            <PromotionsView storeId={storeId} data={branchScopedSnapshot} onReload={() => reload(storeId, false)} />
          )}
          {effectiveActive === 'reports' && (
            <ReportsView
              storeId={storeId}
              data={overviewSnapshot}
              allData={operatorHasAllBranches ? { ...snapshot, branches: normalizedBranches } : branchScopedSnapshot}
              canViewCosts={canViewCosts}
            />
          )}
          {(effectiveActive === 'updates' || effectiveActive === 'staff') && (
            <UpdatesSettingsView
              key={effectiveActive}
              storeId={storeId}
              data={branchScopedSnapshot}
              allProducts={snapshot.products}
              allCashSessions={snapshot.cashSessions}
              branches={normalizedBranches}
              activeBranchId={activeBranch?.id ?? defaultBranchId}
              onSelectBranch={handleSelectBranch}
              onReload={() => reload(storeId, false)}
              onSeedSample={handleSeed}
              onPinsChanged={() => {
                setOperatorSessionUnlocked(storeId, true);
                setSessionUnlockedState(true);
                setPinsVersion((n) => n + 1);
              }}
              onUnlinkGoogle={handleSafeSignOut}
              theme={theme}
              onSetTheme={setTheme}
              autoLockMinutes={autoLockMinutes}
              onSetAutoLockMinutes={setAutoLockMinutes}
              isOwnerOperator={isOwnerOperator}
              activeOperatorRole={activeOperator.role}
              activeOperatorName={operatorLabel}
              ownerDisplayName={ownerDisplayName}
              onOwnerNameUpdated={(nextName) => {
                if (activeOperator.id === 'owner' || activeOperator.role === 'owner') {
                  const updatedOp: ActiveOperator = {
                    ...activeOperator,
                    name: nextName,
                  };
                  saveActiveOperator(storeId, updatedOp);
                  setOperatorState(updatedOp);
                  setActiveActorLabel(
                    updatedOp.username ? `${updatedOp.name} (@${updatedOp.username})` : updatedOp.name,
                  );
                }
              }}
              initialTab={effectiveActive === 'staff' ? 'personal' : 'actualizaciones'}
            />
          )}
        </>
      )}

      {pinModal && (
        <PinLockModal
          storeId={storeId}
          mode={pinModal.mode}
          title={pinModal.title}
          subtitle={pinModal.subtitle}
          ownerName={ownerDisplayName}
          staff={snapshot.staff}
          accessCredentials={snapshot.accessCredentials}
          currentOperator={activeOperator}
          onSuccess={(op) => {
            const cb = pinModal.onAuthorized;
            const wasSupervisor = pinModal.mode === 'supervisor';
            const authTitle = pinModal.title || 'Autorización de supervisor';
            const authSub = pinModal.subtitle || '';
            setPinModal(null);
            if (wasSupervisor) {
              const authLabel = op.username ? `${op.name} (@${op.username})` : op.name;
              void logAuditEvent(
                storeId,
                'autorizacion_supervisor',
                'authorization',
                op.id,
                `${authTitle}${authSub ? ` · ${authSub}` : ''}`,
                {
                  category: 'autorizacion',
                  authorizedBy: authLabel,
                  afterValue: `Autorizado por ${authLabel}`,
                },
              );
            }
            cb?.(op);
          }}
          onClose={() => setPinModal(null)}
        />
      )}

      {shiftBlockOpen && openCashSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-bold text-slate-900">
              No puedes cerrar sesión todavía
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {Math.abs(openCashBalance) > 0.009 ? (
                <>
                  Hay una caja abierta en <strong>{activeBranchName}</strong> con{' '}
                  <strong className="font-mono text-[#B91C1C]">
                    {formatMoney(openCashBalance, storeCurrency)}
                  </strong>{' '}
                  en efectivo. Realiza el retiro total hasta dejarla en{' '}
                  <strong className="font-mono">$0.00</strong> y ciérrala (Corte Z) antes de salir.
                </>
              ) : (
                <>
                  La caja en <strong>{activeBranchName}</strong> está en{' '}
                  <strong className="font-mono">$0.00</strong>, pero sigue abierta.
                  Confirma el cierre (Corte Z) en <strong>Cortes de Caja</strong> antes de cerrar sesión.
                </>
              )}
            </p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShiftBlockOpen(false)}
                className="flex-1 min-h-[40px] border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
              >
                Entendido
              </button>
              {canRoleAccessModule(activeOperator.role, 'cash') && (
                <button
                  type="button"
                  onClick={() => {
                    setShiftBlockOpen(false);
                    navigateTo('cash');
                  }}
                  className="flex-1 min-h-[40px] bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Ir a Cortes de Caja
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {exitToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[100] pointer-events-none px-4 py-2.5 rounded-xl bg-slate-900/95 text-white text-xs font-semibold shadow-lg border border-white/10 whitespace-nowrap"
        >
          Vuelve a deslizar o presionar Atrás para salir
        </div>
      )}
    </Layout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
