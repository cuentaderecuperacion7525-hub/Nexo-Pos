import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  Building2,
  Calculator,
  CalendarClock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Download,
  FileCheck2,
  FileText,
  KeyRound,
  Landmark,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Package,
  Receipt,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Tag,
  Truck,
  UserCircle2,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { Branch, NavModule, ROLE_LABELS } from '../types';
import { useAppUpdates, useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { useBackHandler } from '../hooks/useBackStack';
import { AppTheme } from '../hooks/useTheme';
import { ActiveOperator, canRoleAccessModule } from '../utils/pinAuth';

interface LayoutProps {
  active: NavModule;
  onNavigate: (mod: NavModule) => void;
  storeName: string;
  userEmail: string;
  hasOpenCash: boolean;
  openCashHours?: number;
  overdueCxC: number;
  overdueCxP: number;
  onRefresh: () => void;
  refreshing: boolean;
  onSignOut: () => void;
  activeOperator?: ActiveOperator;
  pinsEnabled?: boolean;
  showOperatorControl?: boolean;
  onOpenOperatorSwitch?: () => void;
  onLockShift?: () => void;
  onLockedNavAttempt?: (mod: NavModule) => void;
  theme?: AppTheme;
  onToggleTheme?: () => void;
  branches?: Branch[];
  activeBranchId?: string;
  onChangeBranch?: (branchId: string) => void;
  canSwitchBranch?: boolean;
  children: React.ReactNode;
}

type IconComponent = React.ComponentType<{ className?: string; strokeWidth?: number }>;

interface NavChildItem {
  id: NavModule;
  label: string;
  icon: IconComponent;
}

interface NavGroupNode {
  key: string;
  label: string;
  icon: IconComponent;
  directModule?: NavModule;
  children?: NavChildItem[];
}

const NAV_TREE: NavGroupNode[] = [
  {
    key: 'panel',
    label: 'Panel',
    icon: LayoutDashboard,
    directModule: 'dashboard',
  },
  {
    key: 'ventas',
    label: 'Ventas y Caja',
    icon: ShoppingCart,
    children: [
      { id: 'pos', label: 'Caja POS', icon: ShoppingCart },
      { id: 'sales', label: 'Ventas y Cotizaciones', icon: FileText },
      { id: 'invoicing', label: 'Facturación', icon: FileCheck2 },
      { id: 'promotions', label: 'Promociones', icon: Tag },
      { id: 'combos', label: 'Combos y Paquetes', icon: Boxes },
      { id: 'cash', label: 'Cortes de Caja', icon: Calculator },
      { id: 'receivables', label: 'Cuentas por Cobrar', icon: ArrowDownLeft },
    ],
  },
  {
    key: 'clientes',
    label: 'Clientes y Postventa',
    icon: Users,
    children: [
      { id: 'customers', label: 'Clientes', icon: Users },
      { id: 'deliveries', label: 'Entregas', icon: Truck },
      { id: 'returns', label: 'Devoluciones', icon: RotateCcw },
      { id: 'warranties', label: 'Garantías', icon: ShieldCheck },
    ],
  },
  {
    key: 'inventario',
    label: 'Inventario',
    icon: Package,
    children: [
      { id: 'catalog', label: 'Inventario Actual', icon: Package },
      { id: 'expiries', label: 'Caducidades', icon: CalendarClock },
      { id: 'expiry_adjustments', label: 'Ajustes y Códigos', icon: SlidersHorizontal },
      { id: 'inventory_count', label: 'Conteo Físico', icon: ClipboardCheck },
      { id: 'transfers', label: 'Recepción de Traspasos', icon: ArrowLeftRight },
    ],
  },
  {
    key: 'finanzas',
    label: 'Compras y Finanzas',
    icon: Landmark,
    children: [
      { id: 'purchases', label: 'Compras y Proveedores', icon: ShoppingBag },
      { id: 'payables', label: 'Cuentas por Pagar', icon: ArrowUpRight },
      { id: 'banking', label: 'Bancos y Conciliación', icon: Landmark },
      { id: 'expenses', label: 'Gastos y Utilidad', icon: Receipt },
      { id: 'reports', label: 'Reportes', icon: BarChart3 },
    ],
  },
  {
    key: 'sistema',
    label: 'Sistema',
    icon: Settings,
    children: [
      { id: 'staff', label: 'Personal y Accesos', icon: KeyRound },
      { id: 'updates', label: 'Configuración y Actualizaciones', icon: Settings },
    ],
  },
];

const MODULE_TITLES: Record<NavModule, string> = {
  dashboard: 'Panel ejecutivo',
  pos: 'Caja POS',
  sales: 'Ventas y cotizaciones',
  invoicing: 'Facturación',
  receivables: 'Cuentas por cobrar',
  payables: 'Cuentas por pagar',
  banking: 'Cuentas bancarias y conciliación',
  catalog: 'Inventario actual y catálogo',
  expiries: 'Control de caducidades',
  combos: 'Combos, kits y paquetes',
  inventory_count: 'Conteo físico y auditoría',
  transfers: 'Recepción de traspasos',
  expiry_adjustments: 'Ajustes de stock y códigos',
  customers: 'Clientes y crédito',
  purchases: 'Compras y proveedores',
  cash: 'Cortes de caja',
  expenses: 'Gastos y utilidad',
  deliveries: 'Entregas a domicilio',
  returns: 'Devoluciones y notas de crédito',
  warranties: 'Garantías y servicio técnico',
  promotions: 'Promociones y descuentos',
  reports: 'Reportes y exportación',
  staff: 'Personal, roles y accesos',
  updates: 'Configuración y actualizaciones',
};

function findParentKeyForModule(mod: NavModule): string | null {
  for (const node of NAV_TREE) {
    if (node.children?.some((c) => c.id === mod)) {
      return node.key;
    }
  }
  return null;
}

export function Layout({
  active,
  onNavigate,
  storeName,
  userEmail,
  hasOpenCash,
  openCashHours = 0,
  overdueCxC,
  overdueCxP,
  onRefresh,
  refreshing,
  onSignOut,
  activeOperator,
  pinsEnabled = false,
  showOperatorControl = false,
  onOpenOperatorSwitch,
  onLockShift,
  onLockedNavAttempt,
  branches = [],
  activeBranchId = 'matriz',
  onChangeBranch,
  canSwitchBranch = true,
  children,
}: LayoutProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    const activeParent = findParentKeyForModule(active);
    if (activeParent) initial[activeParent] = true;
    return initial;
  });
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [reconnectedNotice, setReconnectedNotice] = useState(false);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();
  const wasOfflineRef = useRef(false);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const {
    needRefresh,
    updating,
    updateProgress,
    updateStage,
    applyUpdate,
    dismissUpdate,
  } = useAppUpdates();

  // Exclusive accordion: keep only the active module's parent group expanded (or collapse all for Panel)
  useEffect(() => {
    const parentKey = findParentKeyForModule(active);
    setExpandedGroups(parentKey ? { [parentKey]: true } : {});
  }, [active]);

  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true;
      setReconnectedNotice(false);
      return;
    }
    if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      setReconnectedNotice(true);
      onRefreshRef.current();
    }
  }, [isOnline]);

  useEffect(() => {
    if (!reconnectedNotice) return;
    const timer = window.setTimeout(() => setReconnectedNotice(false), 4500);
    return () => window.clearTimeout(timer);
  }, [reconnectedNotice]);

  useBackHandler(
    () => {
      if (showIOSGuide) {
        setShowIOSGuide(false);
        return true;
      }
      if (drawerOpen) {
        setDrawerOpen(false);
        return true;
      }
      return false;
    },
    40,
    showIOSGuide || drawerOpen,
    'drawer',
  );

  const activeBranches = branches.filter((b) => b.active);
  const currentBranch =
    branches.find((b) => b.id === activeBranchId) ??
    branches.find((b) => b.isDefault) ??
    branches[0];
  const operatorInitial = (activeOperator?.name?.trim()?.charAt(0) || 'U').toUpperCase();
  const operatorSubline = activeOperator
    ? activeOperator.username
      ? `@${activeOperator.username} · ${ROLE_LABELS[activeOperator.role]}`
      : ROLE_LABELS[activeOperator.role]
    : userEmail;

  const activeParentKey = useMemo(() => findParentKeyForModule(active), [active]);

  const handleNav = (id: NavModule) => {
    if (pinsEnabled && activeOperator && !canRoleAccessModule(activeOperator.role, id)) {
      setDrawerOpen(false);
      onLockedNavAttempt?.(id);
      return;
    }
    onNavigate(id);
    setDrawerOpen(false);
  };

  const toggleGroup = (key: string, fromCollapsedRail = false) => {
    if (fromCollapsedRail && sidebarCollapsed) {
      setSidebarCollapsed(false);
      setExpandedGroups({ [key]: true });
      return;
    }
    setExpandedGroups((prev) => (prev[key] ? {} : { [key]: true }));
  };

  const parentKeys = useMemo(
    () => NAV_TREE.filter((n) => Boolean(n.children?.length)).map((n) => n.key),
    [],
  );
  const allExpanded = useMemo(
    () => parentKeys.length > 0 && parentKeys.every((k) => Boolean(expandedGroups[k])),
    [parentKeys, expandedGroups],
  );
  const toggleAllGroups = () => {
    const nextState = !allExpanded;
    const next: Record<string, boolean> = {};
    for (const k of parentKeys) {
      next[k] = nextState;
    }
    setExpandedGroups(next);
  };

  const getModuleAlert = (id: NavModule) =>
    id === 'receivables' ? overdueCxC : id === 'payables' ? overdueCxP : 0;

  const getGroupAlert = (node: NavGroupNode) => {
    if (!node.children) return 0;
    return node.children.reduce((acc, ch) => acc + getModuleAlert(ch.id), 0);
  };

  const renderTealSidebarContent = (isDrawer: boolean) => {
    const compact = !isDrawer && sidebarCollapsed;
    return (
      <div className="flex flex-col h-full min-h-0 bg-gradient-to-b from-[#0E7468] to-[#0A5A51] dark:from-[#0B3B36] dark:to-[#072824] text-white select-none">
        {/* Brand Header */}
        <div
          className={`h-16 px-4 flex items-center border-b border-white/15 shrink-0 ${
            compact ? 'justify-center' : 'justify-between gap-2'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/95 p-1 flex items-center justify-center shrink-0">
              <img src="/icon.svg" alt="Nexo POS" className="w-full h-full rounded-md" />
            </div>
            {!compact && (
              <div className="min-w-0">
                <div className="font-display text-base font-bold tracking-tight text-white truncate">
                  Nexo POS
                </div>
                <div className="text-[11px] text-white/75 truncate">{storeName}</div>
              </div>
            )}
          </div>

          {isDrawer ? (
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-white/85 hover:bg-white/15 cursor-pointer shrink-0"
              aria-label="Cerrar menú"
            >
              <X className="w-5 h-5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              className="min-h-[32px] min-w-[32px] hidden lg:flex items-center justify-center rounded-lg text-white/80 hover:bg-white/15 hover:text-white cursor-pointer shrink-0"
              title={compact ? 'Expandir menú' : 'Contraer menú'}
              aria-label={compact ? 'Expandir menú' : 'Contraer menú'}
            >
              {compact ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
          )}
        </div>

        {/* Branch switcher inside drawer on smaller screens */}
        {isDrawer && currentBranch && (
          <div className="px-4 pt-3 pb-1 shrink-0">
            <div className="flex items-center justify-between gap-2 bg-white/10 border border-white/15 rounded-xl px-3 py-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-white/85">
                <Building2 className="w-3.5 h-3.5 shrink-0" />
                <span>Sucursal</span>
              </span>
              {canSwitchBranch && onChangeBranch && activeBranches.length > 1 ? (
                <select
                  value={currentBranch.id}
                  onChange={(e) => {
                    onChangeBranch(e.target.value);
                    setDrawerOpen(false);
                  }}
                  aria-label="Cambiar sucursal"
                  className="bg-white/95 text-[#0A5A51] rounded-lg px-2.5 py-1 text-xs font-semibold focus:outline-none cursor-pointer"
                >
                  {activeBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-xs font-semibold text-white truncate">{currentBranch.name}</span>
              )}
            </div>
          </div>
        )}

        {/* Hierarchical Parent + Child Accordion Menu */}
        <nav className={`flex-1 min-h-0 overflow-y-auto overscroll-contain py-3 space-y-1.5 ${compact ? 'px-2.5' : 'px-3.5'}`}>
          {!compact && (
            <div className="px-2 pb-1 flex items-center justify-between text-[11px] text-white/70">
              <span>Módulos (24)</span>
              <button
                type="button"
                onClick={toggleAllGroups}
                className="font-semibold text-white/90 hover:text-white underline-offset-2 hover:underline cursor-pointer"
              >
                {allExpanded ? 'Contraer todo' : 'Expandir todo'}
              </button>
            </div>
          )}
          {NAV_TREE.map((node) => {
            const ParentIcon = node.icon;

            // Direct item (e.g., Panel)
            if (node.directModule) {
              const target = node.directModule;
              const isActive = active === target;
              const isLocked = Boolean(
                pinsEnabled && activeOperator && !canRoleAccessModule(activeOperator.role, target),
              );
              return (
                <button
                  key={node.key}
                  type="button"
                  onClick={() => handleNav(target)}
                  title={compact ? node.label : undefined}
                  className={`w-full min-h-[44px] flex items-center ${
                    compact ? 'justify-center px-2' : 'justify-between px-3.5'
                  } gap-2.5 rounded-xl text-[13px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-white text-[#0D6E62] font-semibold shadow-xs'
                      : isLocked
                        ? 'text-white/45 hover:bg-white/10'
                        : 'text-white/90 hover:bg-white/12 hover:text-white font-medium'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <ParentIcon className="w-[18px] h-[18px] shrink-0" strokeWidth={isActive ? 2.2 : 1.85} />
                    {!compact && <span className="truncate">{node.label}</span>}
                  </span>
                  {!compact && isLocked && <Lock className="w-3.5 h-3.5 opacity-75 shrink-0" />}
                </button>
              );
            }

            // Parent menu with children
            const isExpanded = Boolean(expandedGroups[node.key]);
            const hasActiveChild = activeParentKey === node.key;
            const groupAlert = getGroupAlert(node);

            return (
              <div key={node.key}>
                <button
                  type="button"
                  onClick={() => toggleGroup(node.key, true)}
                  title={compact ? node.label : undefined}
                  aria-expanded={!compact && isExpanded}
                  className={`w-full min-h-[44px] flex items-center ${
                    compact ? 'justify-center px-2' : 'justify-between px-3.5'
                  } gap-2 rounded-xl text-[13px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    hasActiveChild
                      ? 'bg-white/18 text-white font-semibold'
                      : 'text-white/90 hover:bg-white/12 hover:text-white font-medium'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <ParentIcon className="w-[18px] h-[18px] shrink-0" strokeWidth={hasActiveChild ? 2.2 : 1.85} />
                    {!compact && <span className="truncate">{node.label}</span>}
                  </span>
                  {!compact && (
                    <span className="flex items-center gap-1.5 shrink-0">
                      {!isExpanded && groupAlert > 0 && (
                        <span className="px-1.5 py-0.5 rounded-md bg-amber-300 text-slate-900 font-mono text-[10px] font-bold tabular-nums leading-none">
                          {groupAlert}
                        </span>
                      )}
                      <ChevronDown
                        className={`w-4 h-4 text-white/75 transition-transform duration-150 ${
                          isExpanded ? 'rotate-180' : ''
                        }`}
                      />
                    </span>
                  )}
                </button>

                {!compact && isExpanded && node.children && (
                  <div className="mt-1 ml-5 pl-3 border-l border-white/20 space-y-1">
                    {node.children.map((child) => {
                      const ChildIcon = child.icon;
                      const isChildActive = active === child.id;
                      const alertCount = getModuleAlert(child.id);
                      const isLocked = Boolean(
                        pinsEnabled && activeOperator && !canRoleAccessModule(activeOperator.role, child.id),
                      );
                      return (
                        <button
                          key={child.id}
                          type="button"
                          onClick={() => handleNav(child.id)}
                          className={`w-full min-h-[40px] flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-[12.5px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            isChildActive
                              ? 'bg-white text-[#0D6E62] font-semibold shadow-xs'
                              : isLocked
                                ? 'text-white/45 hover:bg-white/10'
                                : 'text-white/85 hover:bg-white/12 hover:text-white font-medium'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <ChildIcon className="w-4 h-4 shrink-0" strokeWidth={isChildActive ? 2.2 : 1.75} />
                            <span className="truncate">{child.label}</span>
                          </span>
                          {isLocked ? (
                            <Lock className="w-3.5 h-3.5 opacity-75 shrink-0" />
                          ) : alertCount > 0 ? (
                            <span
                              className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] font-bold tabular-nums leading-none shrink-0 ${
                                isChildActive
                                  ? 'bg-red-100 text-[#B91C1C]'
                                  : 'bg-amber-300 text-slate-900'
                              }`}
                            >
                              {alertCount}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Bottom Action & User Cards (matching reference bottom section) */}
        <div className={`border-t border-white/15 space-y-2.5 shrink-0 ${compact ? 'p-2.5' : 'p-3.5'}`}>
          {!isInstalled && (isInstallable || isIOS) && (
            <button
              type="button"
              onClick={() => (isInstallable ? install() : setShowIOSGuide(true))}
              title={compact ? 'Instalar app' : undefined}
              className="w-full min-h-[40px] flex items-center justify-center gap-2 bg-white text-[#0D6E62] hover:bg-white/95 text-xs font-semibold rounded-xl px-3 py-2 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              {!compact && <span>{isInstallable ? 'Instalar aplicación' : 'Instalar en iPhone'}</span>}
            </button>
          )}

          {/* Drawer quick actions (Logout label) for mobile/tablets */}
          {isDrawer && (
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  if (pinsEnabled && onLockShift) onLockShift();
                  else onSignOut();
                }}
                className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 bg-white/10 hover:bg-white/15 border border-white/15 rounded-xl px-3 text-xs font-semibold text-white cursor-pointer"
              >
                {pinsEnabled && onLockShift ? (
                  <>
                    <Lock className="w-3.5 h-3.5" />
                    <span>Cerrar turno</span>
                  </>
                ) : (
                  <>
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Salir</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Active Operator / Profile Card */}
          <div
            className={`bg-white/12 border border-white/20 rounded-xl flex items-center ${
              compact ? 'justify-center p-2' : 'justify-between gap-2 p-2.5'
            }`}
          >
            {!compact && (
              <button
                type="button"
                onClick={() => {
                  if (showOperatorControl && onOpenOperatorSwitch) {
                    setDrawerOpen(false);
                    onOpenOperatorSwitch();
                  }
                }}
                disabled={!(showOperatorControl && onOpenOperatorSwitch)}
                className={`flex items-center gap-2.5 min-w-0 flex-1 text-left ${
                  showOperatorControl && onOpenOperatorSwitch ? 'cursor-pointer' : 'cursor-default'
                }`}
              >
                <div className="w-9 h-9 rounded-lg bg-white text-[#0D6E62] flex items-center justify-center font-display text-xs font-bold shrink-0">
                  {operatorInitial}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-white truncate">
                    {activeOperator?.name ?? storeName}
                  </div>
                  <div className="text-[11px] text-white/75 truncate">
                    {pinsEnabled || activeOperator?.username ? operatorSubline : `${storeName} · ${operatorSubline}`}
                  </div>
                </div>
                {showOperatorControl && onOpenOperatorSwitch && (
                  <ChevronDown className="w-3.5 h-3.5 text-white/75 shrink-0" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                if (pinsEnabled && onLockShift) onLockShift();
                else onSignOut();
              }}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-white/90 hover:bg-white/15 cursor-pointer shrink-0"
              title={pinsEnabled && onLockShift ? 'Cerrar turno' : 'Cerrar sesión'}
              aria-label={pinsEnabled && onLockShift ? 'Cerrar turno' : 'Cerrar sesión'}
            >
              {pinsEnabled && onLockShift ? <Lock className="w-4 h-4" /> : <LogOut className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#F6F7F9] flex">
      {/* Desktop Fixed Teal Sidebar (lg and up) */}
      <aside
        className={`no-print hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 z-30 transition-all duration-200 ${
          sidebarCollapsed ? 'lg:w-[76px]' : 'lg:w-64'
        }`}
      >
        {renderTealSidebarContent(false)}
      </aside>

      {/* Responsive Slide-Over Drawer for Phones & Tablets (< lg) */}
      {drawerOpen && (
        <div className="no-print lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-slate-900/55 backdrop-blur-[1px]"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[292px] max-w-[85vw] h-dvh max-h-dvh shadow-2xl">
            {renderTealSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Main area */}
      <div
        className={`flex-1 flex flex-col min-w-0 min-h-screen transition-all duration-200 print:pl-0 ${
          sidebarCollapsed ? 'lg:pl-[76px]' : 'lg:pl-64'
        }`}
      >
        {/* Compact Top Bar */}
        <header className="no-print sticky top-0 z-20 h-14 bg-white/95 backdrop-blur-sm border-b border-slate-200 px-3 sm:px-5 lg:px-7 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-[#0D6E62] text-white hover:bg-[#0A584E] transition-colors shrink-0 cursor-pointer"
              aria-label="Abrir menú de navegación"
              title="Abrir menú"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="font-display text-sm sm:text-base lg:text-lg font-bold text-slate-900 truncate whitespace-nowrap">
              {MODULE_TITLES[active]}
            </h1>
            {currentBranch && (
              canSwitchBranch && onChangeBranch && activeBranches.length > 1 ? (
                <div className="hidden sm:flex items-center gap-1.5 border border-slate-200 bg-slate-50 rounded-lg px-2 min-h-[32px] shrink-0">
                  <Building2 className="w-3.5 h-3.5 text-[#0D6E62] shrink-0" />
                  <select
                    value={currentBranch.id}
                    onChange={(e) => onChangeBranch(e.target.value)}
                    aria-label="Sucursal activa"
                    className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer pr-1"
                  >
                    {activeBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <span className="hidden sm:inline-flex items-center gap-1 border border-slate-200 bg-slate-50 text-slate-700 text-[11px] font-medium rounded-lg px-2.5 py-1 whitespace-nowrap shrink-0">
                  <Building2 className="w-3 h-3 text-[#0D6E62]" />
                  <span>{currentBranch.name}</span>
                </span>
              )
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={install}
                className="lg:hidden min-h-[36px] flex items-center gap-1.5 bg-[#0D6E62] text-white text-xs font-semibold rounded-lg px-2.5 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Instalar</span>
              </button>
            )}
            {activeOperator && (
              showOperatorControl && onOpenOperatorSwitch ? (
                <button
                  type="button"
                  onClick={onOpenOperatorSwitch}
                  className="hidden sm:flex min-h-[36px] items-center gap-2 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg px-2.5 sm:px-3 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  title={`Sesión iniciada: ${activeOperator.name} (${ROLE_LABELS[activeOperator.role]}) — Clic para cambiar`}
                >
                  <UserCircle2 className="w-4 h-4 text-[#0D6E62] shrink-0" />
                  <span className="max-w-[96px] sm:max-w-[140px] truncate font-semibold text-slate-900">
                    {activeOperator.name}
                  </span>
                  <span className="hidden md:inline text-[11px] text-slate-500">
                    · {ROLE_LABELS[activeOperator.role]}
                  </span>
                </button>
              ) : (
                <div
                  className="hidden sm:flex min-h-[36px] items-center gap-2 border border-slate-200 bg-slate-50 text-slate-700 text-xs rounded-lg px-2.5 sm:px-3 whitespace-nowrap shrink-0"
                  title={`Sesión iniciada: ${activeOperator.name} (${ROLE_LABELS[activeOperator.role]})`}
                >
                  <UserCircle2 className="w-4 h-4 text-[#0D6E62] shrink-0" />
                  <span className="max-w-[96px] sm:max-w-[140px] truncate font-semibold text-slate-900">
                    {activeOperator.name}
                  </span>
                  <span className="hidden md:inline text-[11px] text-slate-500">
                    · {ROLE_LABELS[activeOperator.role]}
                  </span>
                </div>
              )
            )}
            {pinsEnabled && onLockShift && (
              <button
                type="button"
                onClick={onLockShift}
                className="min-h-[36px] flex items-center gap-1.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg px-2.5 sm:px-3 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Cerrar turno y volver al login de usuarios"
              >
                <Lock className="w-3.5 h-3.5 text-[#B45309]" />
                <span className="hidden sm:inline">Cerrar turno</span>
              </button>
            )}
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="min-h-[36px] flex items-center gap-1.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg px-2.5 sm:px-3 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              title="Sincronizar con la nube"
              aria-label="Sincronizar con la nube"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Sincronizar</span>
            </button>
            <button
              type="button"
              onClick={() => handleNav('cash')}
              className={`hidden md:flex min-h-[36px] items-center gap-1.5 text-xs font-medium rounded-lg px-3 border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                hasOpenCash
                  ? 'border-[#0D6E62]/30 bg-[#E6F4F2] text-[#0D6E62]'
                  : 'border-amber-300 bg-amber-50 text-[#B45309]'
              }`}
            >
              <span>{hasOpenCash ? 'Caja abierta' : 'Abrir caja'}</span>
            </button>
          </div>
        </header>

        {/* Update available banner */}
        {(needRefresh || updating) && (
          <div className="no-print bg-slate-900 text-white px-4 lg:px-7 py-2.5 text-xs">
            {updating ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-100">
                    {updateStage || 'Instalando actualización...'}
                  </span>
                  <span className="font-mono font-semibold text-[#5EEAD4] tabular-nums">
                    {updateProgress}%
                  </span>
                </div>
                <div
                  className="w-full h-2 bg-slate-700/80 rounded-full overflow-hidden"
                  role="progressbar"
                  aria-valuenow={updateProgress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className={`h-full bg-[#14B8A6] rounded-full transition-[width] duration-200 ease-out ${
                      updateProgress >= 100
                        ? 'w-full'
                        : updateProgress >= 90
                        ? 'w-[90%]'
                        : updateProgress >= 82
                        ? 'w-[82%]'
                        : updateProgress >= 72
                        ? 'w-[72%]'
                        : updateProgress >= 62
                        ? 'w-[62%]'
                        : updateProgress >= 45
                        ? 'w-[45%]'
                        : 'w-[20%]'
                    }`}
                  />
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Hay una nueva actualización lista para instalar en este dispositivo.</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={applyUpdate}
                    className="px-3 py-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white font-semibold rounded-md cursor-pointer"
                  >
                    Instalar actualización
                  </button>
                  <button
                    type="button"
                    onClick={dismissUpdate}
                    className="px-2 py-1.5 text-slate-300 hover:text-white cursor-pointer"
                  >
                    Después
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Offline indicator */}
        {!isOnline && (
          <div className="no-print bg-amber-50 border-b border-amber-200 px-4 lg:px-7 py-2 flex items-center gap-2 text-xs text-[#B45309]">
            <WifiOff className="w-3.5 h-3.5 shrink-0" />
            <span>Sin conexión a internet. Estás operando con el respaldo local en este dispositivo.</span>
          </div>
        )}

        {/* Reconnected notice */}
        {isOnline && reconnectedNotice && (
          <div className="no-print bg-[#E6F4F2] border-b border-[#0D6E62]/30 px-4 lg:px-7 py-2 flex items-center gap-2 text-xs text-[#0D6E62] font-medium">
            <RefreshCw className="w-3.5 h-3.5 shrink-0" />
            <span>Conexión restablecida. Sincronizando datos con la nube...</span>
          </div>
        )}

        {/* Open cash register > 24h warning */}
        {hasOpenCash && openCashHours >= 24 && (
          <div className="no-print bg-amber-50 border-b border-amber-200 px-4 lg:px-7 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
            <span className="flex items-center gap-2">
              <Clock className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
              <span>
                La caja lleva <strong className="font-mono">{Math.floor(openCashHours)} h</strong> abierta. Realiza el retiro total y cierre (Corte Z) al terminar tu jornada.
              </span>
            </span>
            {active !== 'cash' && (!pinsEnabled || !activeOperator || canRoleAccessModule(activeOperator.role, 'cash')) && (
              <button
                type="button"
                onClick={() => handleNav('cash')}
                className="min-h-[30px] px-3 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer"
              >
                Ir a Cortes de Caja
              </button>
            )}
          </div>
        )}

        {/* Main Workspace Content */}
        <main className="flex-1 px-4 sm:px-5 lg:px-7 py-5 lg:py-6 pb-6 lg:pb-8 max-w-[1440px] w-full mx-auto print:p-0 print:max-w-none">
          {children}
        </main>
      </div>

      {/* iOS Install Guide */}
      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-6">
            <h3 className="font-display text-lg font-bold text-slate-900">Instalar en iPhone o iPad</h3>
            <ol className="mt-3 space-y-2 text-sm text-slate-600 list-decimal list-inside">
              <li>Toca el botón <strong>Compartir</strong> en la barra de Safari.</li>
              <li>Desliza hacia abajo y selecciona <strong>Agregar a inicio</strong>.</li>
              <li>Confirma tocando <strong>Agregar</strong> para abrir Nexo POS como aplicación.</li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-5 w-full min-h-[44px] bg-slate-900 text-white text-sm font-semibold rounded-xl cursor-pointer"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
