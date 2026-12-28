import { useEffect, useRef, useState } from 'react';
import { useBackTabState } from '../../hooks/useBackStack';
import {
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  Download,
  Eye,
  EyeOff,
  Headphones,
  KeyRound,
  Lock,
  LogOut,
  MapPin,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  UserCheck,
  UserX,
  Wand2,
  X,
} from 'lucide-react';
import {
  APP_RELEASES,
  APP_VERSION,
  AuditCategory,
  Branch,
  CashSession,
  PayFrequency,
  Product,
  ROLE_LABELS,
  StaffRole,
  StockTransfer,
  StoreSnapshot,
} from '../../types';
import { exportExcel, formatDateTime, todayISO } from '../../utils/format';
import { lookupMexicoPostalCode, PostalCodeColony } from '../../utils/mexicoPostalCode';
import { useAppUpdates, usePWAInstall } from '../../hooks/usePWAInstall';
import { AppTheme } from '../../hooks/useTheme';
import { AUTO_LOCK_OPTIONS, AutoLockMinutes } from '../../hooks/useAutoLock';
import {
  ALL_STAFF_ROLES,
  clearOperatorPin,
  getEffectiveRoleCanViewCosts,
  getEffectiveRoleMaxDiscounts,
  normalizeUsername,
  ROLE_ALLOWED_MODULES,
  ROLE_CAN_CANCEL_SALES,
} from '../../utils/pinAuth';
import { auth } from '../../firebase';
import {
  BackupPreview,
  BackupRestoreMode,
  BackupRestoreResult,
  cancelStockTransfer,
  clearSampleCatalog,
  createStockTransferInTransit,
  DEFAULT_BRANCH_ID,
  DEFAULT_BRANCH_NAME,
  deleteAccessCredentialByOperator,
  deleteBranch,
  deleteStaffMember,
  getProductStockForBranch,
  inspectBackupPayload,
  logAuditEvent,
  receiveStockTransfer,
  resetStoreOperationalData,
  restoreStoreBackup,
  SAMPLE_CUSTOMER_ID,
  SAMPLE_PRODUCT_IDS,
  SAMPLE_SUPPLIER_ID,
  saveAccessCredential,
  saveBranch,
  saveStaffMember,
  toggleAccessCredentialActive,
  transferBranchStock,
  updateStoreSettings,
} from '../../services/posStore';

interface UpdatesSettingsViewProps {
  storeId: string;
  data: StoreSnapshot;
  allProducts?: Product[];
  allCashSessions?: CashSession[];
  branches?: Branch[];
  activeBranchId?: string;
  onSelectBranch?: (branchId: string) => void;
  onReload: () => Promise<void>;
  onSeedSample: () => Promise<void>;
  onPinsChanged?: () => void;
  onUnlinkGoogle?: () => void;
  theme?: AppTheme;
  onSetTheme?: (next: AppTheme) => void;
  autoLockMinutes?: AutoLockMinutes;
  onSetAutoLockMinutes?: (next: AutoLockMinutes) => void;
  isOwnerOperator?: boolean;
  activeOperatorRole?: StaffRole;
  activeOperatorName?: string;
  ownerDisplayName?: string;
  onOwnerNameUpdated?: (name: string) => void;
  initialTab?: 'actualizaciones' | 'tienda' | 'sucursales' | 'personal' | 'auditoria';
}

export function UpdatesSettingsView({
  storeId,
  data,
  allProducts,
  allCashSessions,
  branches = [],
  activeBranchId = DEFAULT_BRANCH_ID,
  onSelectBranch,
  onReload,
  onSeedSample,
  onPinsChanged,
  onUnlinkGoogle,
  theme = 'light',
  onSetTheme,
  autoLockMinutes = 15,
  onSetAutoLockMinutes,
  isOwnerOperator = false,
  activeOperatorRole = 'owner',
  activeOperatorName = 'Sistemas',
  ownerDisplayName = '',
  onOwnerNameUpdated,
  initialTab = 'actualizaciones',
}: UpdatesSettingsViewProps) {
  const [tab, setTab] = useBackTabState<'actualizaciones' | 'tienda' | 'sucursales' | 'personal' | 'auditoria'>(initialTab, 10);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const {
    needRefresh,
    checking,
    updating,
    updateProgress,
    updateStage,
    lastChecked,
    checkForUpdates,
    applyUpdate,
  } = useAppUpdates();

  const [storeName, setStoreName] = useState(data.store?.name ?? 'Mi Tienda');
  const [currency, setCurrency] = useState(data.store?.currency ?? 'MXN');
  const [taxRate, setTaxRate] = useState(String(data.store?.taxRate ?? 16));
  const [phone, setPhone] = useState(data.store?.phone ?? '');
  const [address, setAddress] = useState(data.store?.address ?? '');
  const [storeRfc, setStoreRfc] = useState(data.store?.rfc ?? '');
  const [storeTaxRegime, setStoreTaxRegime] = useState(
    data.store?.taxRegime ?? '601 - General de Ley Personas Morales',
  );
  const [storePostalCode, setStorePostalCode] = useState(data.store?.postalCode ?? '');
  const [storeMunicipality, setStoreMunicipality] = useState(data.store?.municipality ?? '');
  const [storeState, setStoreState] = useState(data.store?.state ?? '');
  const [cpColonies, setCpColonies] = useState<PostalCodeColony[]>([]);
  const [selectedColony, setSelectedColony] = useState('');
  const [cpLookingUp, setCpLookingUp] = useState(false);
  const [cpStatusMsg, setCpStatusMsg] = useState('');
  const cpLookupSeqRef = useRef(0);
  const initialCpLoadedRef = useRef(false);
  const [ticketFooter, setTicketFooter] = useState(data.store?.ticketFooter ?? '');
  const [ticketWidth, setTicketWidth] = useState<'80mm' | '58mm'>(
    data.store?.ticketWidth === '58mm' ? '58mm' : '80mm',
  );
  const [posTaxPolicy, setPosTaxPolicy] = useState<'siempre' | 'nunca' | 'opcional'>(
    data.store?.posTaxPolicy === 'siempre' || data.store?.posTaxPolicy === 'nunca'
      ? data.store.posTaxPolicy
      : 'opcional',
  );
  const [invoiceSeries, setInvoiceSeries] = useState(data.store?.invoiceSeries ?? 'FAC');
  const [invoiceNextFolio, setInvoiceNextFolio] = useState(
    String(Math.max(1, Math.round(Number(data.store?.invoiceNextFolio) || 1))),
  );
  const [quoteValidityDays, setQuoteValidityDays] = useState(
    String(Math.max(1, Math.min(365, Math.round(Number(data.store?.quoteValidityDays) || 15)))),
  );
  const [defaultCreditInterestRate, setDefaultCreditInterestRate] = useState(
    String(Math.max(0, Math.min(200, Number(data.store?.defaultCreditInterestRate) || 0))),
  );
  const [defaultCreditFrequency, setDefaultCreditFrequency] = useState<PayFrequency>(
    data.store?.defaultCreditFrequency === 'semanal' || data.store?.defaultCreditFrequency === 'mensual'
      ? data.store.defaultCreditFrequency
      : 'quincenal',
  );
  const [defaultCreditInstallments, setDefaultCreditInstallments] = useState(
    String(Math.max(1, Math.min(60, Math.round(Number(data.store?.defaultCreditInstallments) || 4)))),
  );
  const [lockCreditTermsForStaff, setLockCreditTermsForStaff] = useState<boolean>(
    data.store?.lockCreditTermsForStaff !== false,
  );
  const [defaultLateFeePct, setDefaultLateFeePct] = useState(
    String(Math.max(0, Math.min(100, Number(data.store?.defaultLateFeePct) || 0))),
  );
  const [defaultSellerCommissionPct, setDefaultSellerCommissionPct] = useState(
    String(Math.max(0, Math.min(100, Number(data.store?.defaultSellerCommissionPct ?? 5)))),
  );
  const [inventoryBlindPolicy, setInventoryBlindPolicy] = useState<'siempre' | 'nunca' | 'opcional'>(
    data.store?.inventoryBlindPolicy === 'siempre' || data.store?.inventoryBlindPolicy === 'nunca'
      ? data.store.inventoryBlindPolicy
      : 'opcional',
  );
  const [labelFormat, setLabelFormat] = useState<'carta' | 'termica'>(
    data.store?.labelFormat === 'termica' ? 'termica' : 'carta',
  );
  const [defaultDeliveryFee, setDefaultDeliveryFee] = useState(
    String(Math.max(0, Number(data.store?.defaultDeliveryFee) || 0)),
  );
  const [allowCashierEditDeliveryFee, setAllowCashierEditDeliveryFee] = useState<boolean>(
    data.store?.allowCashierEditDeliveryFee === true,
  );
  const [blindCashClose, setBlindCashClose] = useState<boolean>(
    data.store?.blindCashClose === true,
  );
  const [dailySalesGoal, setDailySalesGoal] = useState(
    String(Math.max(0, Number(data.store?.dailySalesGoal ?? 5000))),
  );
  const [loyaltyEnabled, setLoyaltyEnabled] = useState<boolean>(
    data.store?.loyaltyEnabled !== false,
  );
  const [loyaltyEarnPerAmount, setLoyaltyEarnPerAmount] = useState(
    String(Math.max(1, Number(data.store?.loyaltyEarnPerAmount) || 20)),
  );
  const [loyaltyPointValue, setLoyaltyPointValue] = useState(
    String(Math.max(0.01, Number(data.store?.loyaltyPointValue) || 1)),
  );
  const [outOfStockPolicy, setOutOfStockPolicy] = useState<'permitir' | 'supervisor' | 'bloquear'>(
    data.store?.outOfStockPolicy ?? 'permitir',
  );
  const [requireSerialOnSale, setRequireSerialOnSale] = useState<boolean>(
    data.store?.requireSerialOnSale !== false,
  );
  const [costMethod, setCostMethod] = useState<'ultimo_costo' | 'promedio_ponderado'>(
    data.store?.costMethod ?? 'ultimo_costo',
  );
  const [transferOverdueDays, setTransferOverdueDays] = useState(
    String(data.store?.transferOverdueDays ?? 10),
  );
  const [savedMsg, setSavedMsg] = useState('');
  const [storeSaveError, setStoreSaveError] = useState('');
  const [showUnlinkConfirm, setShowUnlinkConfirm] = useState(false);
  const [storeSection, setStoreSection] = useBackTabState<
    'todas' | 'identidad' | 'documentos' | 'caja' | 'credito' | 'inventario' | 'equipo'
  >('todas', 15);

  const applyColonyToAddress = (currentAddress: string, nextColony: string, prevColony: string): string => {
    const cleanNext = nextColony.trim();
    if (!cleanNext) return currentAddress;
    const tag = `Col. ${cleanNext}`;
    let base = currentAddress.trim();
    if (prevColony.trim()) {
      const escapedPrev = prevColony.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      base = base
        .replace(new RegExp(`(?:,\\s*|\\s+)?Col\\.?\\s*${escapedPrev}\\s*$`, 'i'), '')
        .trim();
    }
    if (!base) return tag;
    const lowBase = base.toLowerCase();
    if (lowBase.includes(cleanNext.toLowerCase())) return base;
    return `${base.replace(/,+$/, '').trim()}, ${tag}`;
  };

  const runPostalCodeLookup = async (rawCp: string, autoFillFields: boolean) => {
    const cp = rawCp.replace(/\D/g, '').slice(0, 5);
    if (cp.length !== 5) {
      setCpColonies([]);
      setSelectedColony('');
      setCpStatusMsg('');
      setCpLookingUp(false);
      return;
    }
    const seq = ++cpLookupSeqRef.current;
    setCpLookingUp(true);
    setCpStatusMsg('Buscando colonias del código postal...');
    const res = await lookupMexicoPostalCode(cp);
    if (seq !== cpLookupSeqRef.current) return;
    setCpLookingUp(false);
    if (!res) {
      setCpColonies([]);
      setCpStatusMsg('No se encontraron colonias automáticas para este C.P.; puedes capturar los datos manualmente.');
      return;
    }
    setCpColonies(res.colonies);
    if (autoFillFields) {
      if (res.municipality) setStoreMunicipality(res.municipality);
      if (res.state) setStoreState(res.state);
    } else {
      if (res.municipality) setStoreMunicipality((prev) => (prev.trim() ? prev : res.municipality));
      if (res.state) setStoreState((prev) => (prev.trim() ? prev : res.state));
    }

    if (res.colonies.length === 1) {
      const onlyCol = res.colonies[0].name;
      setSelectedColony(onlyCol);
      if (autoFillFields) {
        setAddress((prev) => applyColonyToAddress(prev, onlyCol, selectedColony));
      }
      setCpStatusMsg(`1 colonia encontrada: ${onlyCol}`);
    } else if (res.colonies.length > 1) {
      const matched = res.colonies.find((c) => address.toLowerCase().includes(c.name.toLowerCase()));
      setSelectedColony(matched ? matched.name : '');
      setCpStatusMsg(`${res.colonies.length} colonias disponibles. Elige tu colonia para completar la dirección.`);
    } else {
      setSelectedColony('');
      setCpStatusMsg('Municipio y estado completados.');
    }
  };

  useEffect(() => {
    if (initialCpLoadedRef.current) return;
    initialCpLoadedRef.current = true;
    const digits = (data.store?.postalCode ?? '').replace(/\D/g, '').slice(0, 5);
    if (digits.length === 5) {
      void runPostalCodeLookup(digits, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [roleDiscountsDraft, setRoleDiscountsDraft] = useState<Record<StaffRole, number>>(() =>
    getEffectiveRoleMaxDiscounts(data.store),
  );
  const [roleCostsDraft, setRoleCostsDraft] = useState<Record<StaffRole, boolean>>(() =>
    getEffectiveRoleCanViewCosts(data.store),
  );
  const [maxCashWithdrawalNoAuth, setMaxCashWithdrawalNoAuth] = useState(
    String(data.store?.maxCashWithdrawalNoAuth ?? 0),
  );
  const [requireAuthOnReturns, setRequireAuthOnReturns] = useState<boolean>(
    data.store?.requireAuthOnReturns !== false,
  );
  const [requireAuthBelowCost, setRequireAuthBelowCost] = useState<boolean>(
    data.store?.requireAuthBelowCost !== false,
  );
  const [requireAuthWaiveLateFee, setRequireAuthWaiveLateFee] = useState<boolean>(
    data.store?.requireAuthWaiveLateFee !== false,
  );
  const [closedPeriodUntil, setClosedPeriodUntil] = useState<string>(
    data.store?.closedPeriodUntil ?? '',
  );
  const [auditFilter, setAuditFilter] = useState<'todos' | AuditCategory>('todos');
  const [freezeScope, setFreezeScope] = useState<'all' | 'selected'>(
    data.store?.inventoryFreezeActive
      ? 'all'
      : (data.store?.inventoryFreezeBranchIds?.length ?? 0) > 0
        ? 'selected'
        : 'all',
  );
  const [freezeSelectedBranches, setFreezeSelectedBranches] = useState<string[]>(
    data.store?.inventoryFreezeBranchIds ?? [],
  );
  const [freezeReason, setFreezeReason] = useState(
    data.store?.inventoryFreezeReason || 'Inventario anual',
  );
  const [freezeBusy, setFreezeBusy] = useState(false);
  const [freezeNotice, setFreezeNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [securitySaving, setSecuritySaving] = useState(false);
  const [securityNotice, setSecurityNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const ownerCred = data.accessCredentials.find((c) => c.operatorId === 'owner');
  const [ownerFullName, setOwnerFullName] = useState(
    ownerCred?.displayName && ownerCred.displayName !== 'Dueño'
      ? ownerCred.displayName
      : ownerDisplayName && ownerDisplayName !== 'Dueño'
        ? ownerDisplayName
        : '',
  );
  const [ownerUsername, setOwnerUsername] = useState(ownerCred?.username ?? 'admin');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [showOwnerPassword, setShowOwnerPassword] = useState(false);

  const [staffName, setStaffName] = useState('');
  const [staffUsername, setStaffUsername] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRole, setStaffRole] = useState<StaffRole>('cashier');
  const [staffPassword, setStaffPassword] = useState('');
  const [showStaffPassword, setShowStaffPassword] = useState(false);
  const [staffBranchIds, setStaffBranchIds] = useState<string[]>([]);

  const [staffUserDrafts, setStaffUserDrafts] = useState<Record<string, string>>({});
  const [staffPassDrafts, setStaffPassDrafts] = useState<Record<string, string>>({});
  const [staffShowPass, setStaffShowPass] = useState<Record<string, boolean>>({});
  const [staffBranchDrafts, setStaffBranchDrafts] = useState<Record<string, string[]>>({});
  const [lastTempCredential, setLastTempCredential] = useState<{
    name: string;
    username: string;
    password: string;
  } | null>(null);
  const [copiedTempPass, setCopiedTempPass] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreFileName, setRestoreFileName] = useState('');
  const [restorePreview, setRestorePreview] = useState<BackupPreview | null>(null);
  const [restoreMode, setRestoreMode] = useState<BackupRestoreMode>('only_missing');
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState<{ label: string; pct: number } | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreResult, setRestoreResult] = useState<BackupRestoreResult | null>(null);
  const [demoConfirmOpen, setDemoConfirmOpen] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetProgress, setResetProgress] = useState<{ label: string; pct: number } | null>(null);
  const [cleanupNotice, setCleanupNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [showPreviousReleases, setShowPreviousReleases] = useState(false);

  const normalizedBranches: Branch[] = branches.length > 0
    ? branches
    : [
        {
          id: DEFAULT_BRANCH_ID,
          ownerId: storeId,
          name: DEFAULT_BRANCH_NAME,
          address: data.store?.address ?? '',
          phone: data.store?.phone ?? '',
          active: true,
          isDefault: true,
        },
      ];
  const defaultBranchId =
    normalizedBranches.find((b) => b.isDefault)?.id ?? DEFAULT_BRANCH_ID;
  const productsSource = allProducts ?? data.products;
  const sessionsSource = allCashSessions ?? data.cashSessions;

  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [branchName, setBranchName] = useState('');
  const [branchPhone, setBranchPhone] = useState('');
  const [branchAddress, setBranchAddress] = useState('');
  const [branchFolioPrefix, setBranchFolioPrefix] = useState('');
  const [branchNextFolio, setBranchNextFolio] = useState('1');
  const [branchNotice, setBranchNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [pendingDeleteBranchId, setPendingDeleteBranchId] = useState<string | null>(null);

  const [transferProductId, setTransferProductId] = useState('');
  const [transferFromId, setTransferFromId] = useState(activeBranchId || defaultBranchId);
  const [transferToId, setTransferToId] = useState('');
  const [transferQty, setTransferQty] = useState('1');
  const [transferNotes, setTransferNotes] = useState('');
  const [transferInTransit, setTransferInTransit] = useState(true);
  const [receiveModal, setReceiveModal] = useState<{ transfer: StockTransfer; qty: string; notes: string } | null>(null);
  const [branchStockQuery, setBranchStockQuery] = useState('');

  const handleSaveStore = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setSavedMsg('');
    setStoreSaveError('');
    try {
      await updateStoreSettings(storeId, {
        name: storeName,
        currency,
        taxRate: Number(taxRate) || 0,
        phone,
        address,
        rfc: storeRfc,
        taxRegime: storeTaxRegime,
        postalCode: storePostalCode,
        municipality: storeMunicipality,
        state: storeState,
        ticketFooter,
        ticketWidth,
        posTaxPolicy,
        invoiceSeries: invoiceSeries.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'FAC',
        invoiceNextFolio: Math.max(1, Math.round(Number(invoiceNextFolio) || 1)),
        quoteValidityDays: Math.max(1, Math.min(365, Math.round(Number(quoteValidityDays) || 15))),
        defaultCreditInterestRate: Math.max(0, Math.min(200, Number(defaultCreditInterestRate) || 0)),
        defaultCreditFrequency,
        defaultCreditInstallments: Math.max(1, Math.min(60, Math.round(Number(defaultCreditInstallments) || 4))),
        lockCreditTermsForStaff,
        defaultLateFeePct: Math.max(0, Math.min(100, Number(defaultLateFeePct) || 0)),
        defaultSellerCommissionPct: Math.max(0, Math.min(100, Number(defaultSellerCommissionPct) || 0)),
        inventoryBlindPolicy,
        labelFormat,
        defaultDeliveryFee: Math.max(0, Number(defaultDeliveryFee) || 0),
        allowCashierEditDeliveryFee,
        blindCashClose,
        dailySalesGoal: Math.max(0, Number(dailySalesGoal) || 0),
        loyaltyEnabled,
        loyaltyEarnPerAmount: Math.max(1, Number(loyaltyEarnPerAmount) || 20),
        loyaltyPointValue: Math.max(0.01, Number(loyaltyPointValue) || 1),
        outOfStockPolicy,
        requireSerialOnSale,
        costMethod,
        transferOverdueDays: Math.max(1, Math.min(365, Math.round(Number(transferOverdueDays) || 10))),
        appVersion: APP_VERSION,
      });
      setSavedMsg('Configuración guardada correctamente.');
      await onReload();
    } catch (err) {
      setStoreSaveError(err instanceof Error ? err.message : 'No se pudo guardar la configuración.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSecurityPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageOwnerData) {
      setSecurityNotice({
        kind: 'error',
        text: 'Solo el Dueño de la tienda puede modificar los límites y permisos de seguridad.',
      });
      return;
    }
    setSecuritySaving(true);
    setSecurityNotice(null);
    try {
      const sanitizedDiscounts: Partial<Record<StaffRole, number>> = { owner: 100 };
      const sanitizedCosts: Partial<Record<StaffRole, boolean>> = { owner: true };
      for (const role of ALL_STAFF_ROLES) {
        if (role === 'owner') continue;
        const raw = Number(roleDiscountsDraft[role]);
        sanitizedDiscounts[role] = Number.isFinite(raw)
          ? Math.max(0, Math.min(100, Math.round(raw * 100) / 100))
          : 0;
        sanitizedCosts[role] = Boolean(roleCostsDraft[role]);
      }
      const withdrawalNum = Number(maxCashWithdrawalNoAuth);
      const sanitizedWithdrawal = Number.isFinite(withdrawalNum)
        ? Math.max(0, Math.round(withdrawalNum * 100) / 100)
        : 0;

      const prevCutoff = data.store?.closedPeriodUntil ?? '';
      const nextCutoff = /^\d{4}-\d{2}-\d{2}$/.test(closedPeriodUntil.trim())
        ? closedPeriodUntil.trim().slice(0, 10)
        : '';

      await updateStoreSettings(storeId, {
        roleMaxDiscounts: sanitizedDiscounts,
        roleCanViewCosts: sanitizedCosts,
        maxCashWithdrawalNoAuth: sanitizedWithdrawal,
        requireAuthOnReturns,
        requireAuthBelowCost,
        requireAuthWaiveLateFee,
        closedPeriodUntil: nextCutoff,
      });
      await logAuditEvent(
        storeId,
        prevCutoff !== nextCutoff ? 'cierre_periodo' : 'actualizar_reglas_seguridad',
        'store',
        storeId,
        prevCutoff !== nextCutoff
          ? nextCutoff
            ? `Periodo cerrado hasta ${nextCutoff}`
            : 'Se quitó el bloqueo de periodo cerrado'
          : 'Actualizó límites de descuento, visibilidad de costos y autorizaciones por rol',
        {
          category: 'seguridad',
          beforeValue: prevCutoff !== nextCutoff ? (prevCutoff || 'Sin bloqueo') : undefined,
          afterValue: prevCutoff !== nextCutoff ? (nextCutoff || 'Sin bloqueo') : `Retiro sin aut.: $${sanitizedWithdrawal.toFixed(2)}`,
        },
      );
      setSecurityNotice({
        kind: 'ok',
        text: 'Reglas y límites de seguridad actualizados correctamente.',
      });
      await onReload();
    } catch (err) {
      setSecurityNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudieron guardar los límites de seguridad.',
      });
    } finally {
      setSecuritySaving(false);
    }
  };

  const generateTempPassword = (length = 8): string => {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    const bytes = new Uint32Array(length);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < length; i += 1) {
        bytes[i] = (Date.now() + i * 7919) >>> 0;
      }
    }
    let out = '';
    for (let i = 0; i < length; i += 1) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  };

  const handleCopyTempPassword = async (text: string) => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedTempPass(true);
        setTimeout(() => setCopiedTempPass(false), 2000);
      }
    } catch {
      // Clipboard unavailable in restricted context; password remains visible on screen
    }
  };

  const handleSaveOwnerAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!canManageOwnerData) {
      setNotice({
        kind: 'error',
        text: 'Solo el Dueño puede modificar su usuario y contraseña.',
      });
      return;
    }
    const cleanUser = normalizeUsername(ownerUsername);
    if (!/^[a-z0-9._-]{3,64}$/.test(cleanUser)) {
      setNotice({
        kind: 'error',
        text: 'El usuario del dueño debe tener al menos 3 caracteres (letras, números, punto o guión).',
      });
      return;
    }
    if (!ownerCred && ownerPassword.length < 4) {
      setNotice({
        kind: 'error',
        text: 'La contraseña del dueño debe tener al menos 4 caracteres.',
      });
      return;
    }
    if (ownerCred && ownerPassword.length > 0 && ownerPassword.length < 4) {
      setNotice({
        kind: 'error',
        text: 'La nueva contraseña debe tener al menos 4 caracteres.',
      });
      return;
    }

    const cleanDisplayName =
      ownerFullName.trim().slice(0, 100) ||
      (ownerDisplayName && ownerDisplayName !== 'Dueño' ? ownerDisplayName.trim().slice(0, 100) : '') ||
      'Dueño';
    setBusy(true);
    try {
      await saveAccessCredential(
        storeId,
        data.accessCredentials,
        {
          operatorId: 'owner',
          username: cleanUser,
          displayName: cleanDisplayName,
          role: 'owner',
          password: ownerPassword || undefined,
          active: true,
        },
        ownerCred?.id,
      );
      setOwnerFullName(cleanDisplayName === 'Dueño' ? '' : cleanDisplayName);
      setOwnerUsername(cleanUser);
      setOwnerPassword('');
      setShowOwnerPassword(false);
      onOwnerNameUpdated?.(cleanDisplayName);
      onPinsChanged?.();
      setNotice({
        kind: 'ok',
        text: ownerCred
          ? `Acceso del dueño actualizado (${cleanDisplayName} · @${cleanUser}) y sincronizado en Firebase.`
          : `Acceso del dueño creado (${cleanDisplayName} · @${cleanUser}). A partir de ahora el login se mostrará en todos tus equipos vinculados.`,
      });
      await onReload();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo guardar el acceso del dueño.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!canManageOwnerData && staffRole === 'owner') {
      setNotice({
        kind: 'error',
        text: 'Solo el Dueño puede crear usuarios con rol de Dueño.',
      });
      return;
    }
    const cleanName = staffName.trim();
    const cleanUser = normalizeUsername(staffUsername);
    if (!cleanName) {
      setNotice({ kind: 'error', text: 'Escribe el nombre completo del colaborador.' });
      return;
    }
    if (!/^[a-z0-9._-]{3,64}$/.test(cleanUser)) {
      setNotice({
        kind: 'error',
        text: 'El usuario debe tener entre 3 y 64 caracteres (solo letras minúsculas, números, punto o guión).',
      });
      return;
    }
    if (staffPassword.length < 4) {
      setNotice({ kind: 'error', text: 'La contraseña debe tener al menos 4 caracteres.' });
      return;
    }

    const emailToSave = staffEmail.trim() || `${cleanUser}@tienda.local`;
    const assignedPassword = staffPassword;
    setBusy(true);
    try {
      const existingUser = data.accessCredentials.find(
        (c) => normalizeUsername(c.username) === cleanUser,
      );
      if (existingUser) {
        setNotice({
          kind: 'error',
          text: `El usuario "@${cleanUser}" ya está en uso. Elige otro nombre de usuario.`,
        });
        return;
      }

      const chosenBranches = staffRole === 'owner' ? [] : staffBranchIds;
      const newId = await saveStaffMember(storeId, {
        name: cleanName,
        email: emailToSave,
        role: staffRole,
        active: true,
        allowedBranchIds: chosenBranches.length > 0 ? chosenBranches : undefined,
      });

      try {
        await saveAccessCredential(storeId, data.accessCredentials, {
          operatorId: newId,
          username: cleanUser,
          displayName: cleanName,
          role: staffRole,
          password: assignedPassword,
          active: true,
          allowedBranchIds: chosenBranches.length > 0 ? chosenBranches : undefined,
        });
      } catch (credErr) {
        await deleteStaffMember(storeId, newId).catch(() => {});
        throw credErr;
      }

      setStaffName('');
      setStaffUsername('');
      setStaffEmail('');
      setStaffPassword('');
      setShowStaffPassword(false);
      setStaffBranchIds([]);
      setLastTempCredential({ name: cleanName, username: cleanUser, password: assignedPassword });
      setCopiedTempPass(false);
      onPinsChanged?.();
      setNotice({
        kind: 'ok',
        text: `Colaborador "${cleanName}" creado con usuario @${cleanUser}. Ya puede iniciar sesión en cualquier sucursal.`,
      });
      await onReload();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo agregar el colaborador.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveStaffAccess = async (memberId: string, name: string, role: StaffRole) => {
    setNotice(null);
    if (role === 'owner' && !canManageOwnerData) {
      setNotice({
        kind: 'error',
        text: 'Solo el Dueño puede modificar cuentas con rol de Dueño.',
      });
      return;
    }
    const existingCred = data.accessCredentials.find((c) => c.operatorId === memberId);
    const rawUser = staffUserDrafts[memberId] ?? existingCred?.username ?? '';
    const cleanUser = normalizeUsername(rawUser);
    const rawPass = staffPassDrafts[memberId] ?? '';

    if (!/^[a-z0-9._-]{3,64}$/.test(cleanUser)) {
      setNotice({
        kind: 'error',
        text: `El usuario de ${name} debe tener al menos 3 caracteres válidos.`,
      });
      return;
    }
    if (!existingCred && rawPass.length < 4) {
      setNotice({
        kind: 'error',
        text: `Ingresa una contraseña de al menos 4 caracteres para ${name}.`,
      });
      return;
    }
    if (existingCred && rawPass.length > 0 && rawPass.length < 4) {
      setNotice({
        kind: 'error',
        text: 'La nueva contraseña debe tener al menos 4 caracteres.',
      });
      return;
    }

    const existingMember = data.staff.find((s) => s.id === memberId);
    const nextBranchIds =
      role === 'owner'
        ? []
        : (staffBranchDrafts[memberId] ?? existingMember?.allowedBranchIds ?? existingCred?.allowedBranchIds ?? []);

    setBusy(true);
    try {
      await saveAccessCredential(
        storeId,
        data.accessCredentials,
        {
          operatorId: memberId,
          username: cleanUser,
          displayName: name,
          role,
          password: rawPass || undefined,
          active: existingCred ? existingCred.active : true,
          allowedBranchIds: nextBranchIds,
        },
        existingCred?.id,
      );
      if (existingMember && canManageOwnerData) {
        await saveStaffMember(
          storeId,
          {
            name: existingMember.name,
            email: existingMember.email,
            role: existingMember.role,
            active: existingMember.active,
            allowedBranchIds: nextBranchIds,
          },
          existingMember.id,
        );
      }
      setStaffPassDrafts((prev) => ({ ...prev, [memberId]: '' }));
      setStaffShowPass((prev) => ({ ...prev, [memberId]: false }));
      setStaffUserDrafts((prev) => ({ ...prev, [memberId]: cleanUser }));
      if (rawPass.length >= 4) {
        setLastTempCredential({ name, username: cleanUser, password: rawPass });
        setCopiedTempPass(false);
      }
      onPinsChanged?.();
      setNotice({
        kind: 'ok',
        text:
          rawPass.length >= 4
            ? `Nueva contraseña guardada en Firebase para ${name} (@${cleanUser}).`
            : `Usuario actualizado en Firebase para ${name} (@${cleanUser}).`,
      });
      await onReload();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo actualizar el acceso.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleStaffActive = async (credId: string, nextActive: boolean, label: string, role?: StaffRole) => {
    if (role === 'owner' && !canManageOwnerData) {
      setNotice({
        kind: 'error',
        text: 'Solo el Dueño puede pausar o reactivar una cuenta de Dueño.',
      });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await toggleAccessCredentialActive(storeId, credId, nextActive);
      setNotice({
        kind: 'ok',
        text: nextActive
          ? `Acceso reactivado para ${label}.`
          : `Acceso pausado para ${label}. Ya no podrá iniciar sesión en ninguna sucursal.`,
      });
      await onReload();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo cambiar el estado del acceso.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteStaff = async (memberId: string, name: string, role?: StaffRole) => {
    if (role === 'owner' && !canManageOwnerData) {
      setNotice({
        kind: 'error',
        text: 'Solo el Dueño puede eliminar una cuenta de Dueño.',
      });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await deleteAccessCredentialByOperator(storeId, data.accessCredentials, memberId);
      clearOperatorPin(storeId, memberId);
      await deleteStaffMember(storeId, memberId);
      setPendingDeleteId(null);
      onPinsChanged?.();
      setNotice({
        kind: 'ok',
        text: `Se eliminó a "${name}" y se revocó su acceso en todas las sucursales.`,
      });
      await onReload();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo eliminar el colaborador.',
      });
    } finally {
      setBusy(false);
    }
  };

  const downloadBackupJSON = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexo_pos_respaldo_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRestoreFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setRestoreError(null);
    setRestoreResult(null);
    setRestorePreview(null);
    setRestoreFileName(file?.name ?? '');
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result ?? ''));
        const preview = inspectBackupPayload(parsed);
        if (!preview.valid) {
          setRestoreError(preview.error ?? 'Archivo de respaldo inválido.');
          return;
        }
        setRestorePreview(preview);
      } catch {
        setRestoreError('No se pudo leer el archivo JSON. Verifica que sea un respaldo válido descargado desde Nexo POS.');
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleConfirmRestore = async () => {
    if (!canManageOwnerData) return;
    if (!restorePreview || !restorePreview.valid) return;
    setRestoreBusy(true);
    setRestoreError(null);
    setRestoreResult(null);
    setRestoreProgress({ label: 'Preparando restauración...', pct: 2 });
    try {
      const res = await restoreStoreBackup(storeId, restorePreview, restoreMode, (label, pct) => {
        setRestoreProgress({ label, pct });
      });
      setRestoreResult(res);
      await onReload();
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : 'No se pudo completar la restauración del respaldo.');
    } finally {
      setRestoreBusy(false);
    }
  };

  const demoProductIds = new Set<string>(SAMPLE_PRODUCT_IDS);
  const demoCatalogCount =
    productsSource.filter((p) => demoProductIds.has(p.id)).length +
    (data.customers.some((c) => c.id === SAMPLE_CUSTOMER_ID) ? 1 : 0) +
    (data.suppliers.some((s) => s.id === SAMPLE_SUPPLIER_ID) ? 1 : 0);
  const hasSampleCatalog = Boolean(data.store?.seeded) || demoCatalogCount > 0;
  const isOwnerSignedIn = auth.currentUser?.uid === storeId;
  const canManageOwnerData = isOwnerSignedIn && isOwnerOperator;

  const handleConfirmClearDemo = async () => {
    if (!canManageOwnerData) {
      setCleanupNotice({
        kind: 'error',
        text: 'Esta acción solo está disponible para el Dueño de la tienda.',
      });
      return;
    }
    setDemoBusy(true);
    setCleanupNotice(null);
    try {
      const { deletedCount } = await clearSampleCatalog(storeId);
      setDemoConfirmOpen(false);
      await onReload();
      setCleanupNotice({
        kind: 'ok',
        text:
          deletedCount > 0
            ? `Se eliminaron ${deletedCount} registro(s) del catálogo de ejemplo. Tu historial y productos propios siguen intactos.`
            : 'El catálogo de ejemplo ya estaba limpio.',
      });
    } catch (err) {
      setCleanupNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo eliminar el catálogo de ejemplo.',
      });
    } finally {
      setDemoBusy(false);
    }
  };

  const handleConfirmResetStore = async () => {
    if (!canManageOwnerData) {
      setCleanupNotice({
        kind: 'error',
        text: 'Esta acción solo está disponible para el Dueño de la tienda.',
      });
      return;
    }
    if (resetConfirmText.trim().toUpperCase() !== 'REINICIAR') return;
    setResetBusy(true);
    setCleanupNotice(null);
    setResetProgress({ label: 'Preparando limpieza general...', pct: 5 });
    try {
      const { deletedDocs } = await resetStoreOperationalData(storeId, (label, pct) => {
        setResetProgress({ label, pct });
      });
      setResetOpen(false);
      setResetConfirmText('');
      await onReload();
      setCleanupNotice({
        kind: 'ok',
        text: `Tienda reiniciada en cero (${deletedDocs} registros de prueba eliminados). Folios en #1 y lista para iniciar operaciones reales.`,
      });
    } catch (err) {
      setCleanupNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo reiniciar la tienda.',
      });
    } finally {
      setResetBusy(false);
      setResetProgress(null);
    }
  };

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBranchNotice(null);
    if (!branchName.trim()) {
      setBranchNotice({ kind: 'error', text: 'Escribe el nombre de la sucursal.' });
      return;
    }
    setBusy(true);
    try {
      const persistedExisting = editingBranch
        ? data.branches.find((b) => b.id === editingBranch.id)
        : undefined;
      await saveBranch(
        storeId,
        {
          name: branchName.trim(),
          phone: branchPhone.trim(),
          address: branchAddress.trim(),
          folioPrefix: branchFolioPrefix.trim(),
          nextFolio: Math.max(1, Math.round(Number(branchNextFolio) || 1)),
          active: editingBranch ? editingBranch.active : true,
          isDefault: editingBranch ? Boolean(editingBranch.isDefault) : false,
        },
        persistedExisting,
        editingBranch && !persistedExisting ? editingBranch.id : undefined,
      );
      setBranchNotice({
        kind: 'ok',
        text: editingBranch
          ? `Sucursal "${branchName.trim()}" actualizada.`
          : `Sucursal "${branchName.trim()}" creada. Ya puedes seleccionarla en la barra superior o traspasar inventario.`,
      });
      setEditingBranch(null);
      setBranchName('');
      setBranchPhone('');
      setBranchAddress('');
      setBranchFolioPrefix('');
      setBranchNextFolio('1');
      await onReload();
    } catch (err) {
      setBranchNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo guardar la sucursal.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleBranchActive = async (b: Branch) => {
    if (b.isDefault || b.id === DEFAULT_BRANCH_ID) return;
    setBusy(true);
    setBranchNotice(null);
    try {
      await saveBranch(
        storeId,
        {
          name: b.name,
          phone: b.phone ?? '',
          address: b.address ?? '',
          folioPrefix: b.folioPrefix ?? '',
          nextFolio: b.nextFolio ?? 1,
          active: !b.active,
          isDefault: Boolean(b.isDefault),
        },
        b,
      );
      if (b.active && activeBranchId === b.id) {
        onSelectBranch?.(defaultBranchId);
      }
      setBranchNotice({
        kind: 'ok',
        text: !b.active ? `Sucursal "${b.name}" activada.` : `Sucursal "${b.name}" desactivada.`,
      });
      await onReload();
    } catch (err) {
      setBranchNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo actualizar la sucursal.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteBranch = async (b: Branch) => {
    setBusy(true);
    setBranchNotice(null);
    try {
      await deleteBranch(storeId, b);
      setPendingDeleteBranchId(null);
      if (activeBranchId === b.id) {
        onSelectBranch?.(defaultBranchId);
      }
      setBranchNotice({ kind: 'ok', text: `Sucursal "${b.name}" eliminada.` });
      await onReload();
    } catch (err) {
      setBranchNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo eliminar la sucursal.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTransferStock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBranchNotice(null);
    const activeBranchList = normalizedBranches.filter((b) => b.active);
    const fromB = activeBranchList.find((b) => b.id === transferFromId) ?? activeBranchList[0];
    const toB =
      activeBranchList.find((b) => b.id === transferToId) ??
      activeBranchList.find((b) => b.id !== fromB?.id);
    const product = productsSource.find((p) => p.id === transferProductId) ?? productsSource[0];
    if (!product || !fromB || !toB) {
      setBranchNotice({
        kind: 'error',
        text: 'Selecciona el producto, la sucursal de origen y la sucursal de destino.',
      });
      return;
    }
    setBusy(true);
    try {
      const qtyNum = Number(transferQty) || 0;
      if (transferInTransit) {
        await createStockTransferInTransit(storeId, {
          product,
          fromBranch: { id: fromB.id, name: fromB.name },
          toBranch: { id: toB.id, name: toB.name },
          qty: qtyNum,
          notes: transferNotes,
        });
        setBranchNotice({
          kind: 'ok',
          text: `Traspaso enviado en tránsito: ${qtyNum}x ${product.name} de ${fromB.name} → ${toB.name}. Confirma la recepción al llegar.`,
        });
      } else {
        await transferBranchStock(storeId, {
          product,
          fromBranch: { id: fromB.id, name: fromB.name },
          toBranch: { id: toB.id, name: toB.name },
          qty: qtyNum,
          notes: transferNotes,
        });
        setBranchNotice({
          kind: 'ok',
          text: `Traspaso realizado: ${qtyNum}x ${product.name} de ${fromB.name} → ${toB.name}.`,
        });
      }
      setTransferQty('1');
      setTransferNotes('');
      await onReload();
    } catch (err) {
      setBranchNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo realizar el traspaso.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReceiveTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiveModal) return;
    const prod = productsSource.find((p) => p.id === receiveModal.transfer.productId);
    if (!prod) {
      setBranchNotice({ kind: 'error', text: 'Producto no encontrado en el catálogo.' });
      setReceiveModal(null);
      return;
    }
    setBusy(true);
    setBranchNotice(null);
    try {
      await receiveStockTransfer(
        storeId,
        receiveModal.transfer,
        prod,
        Number(receiveModal.qty) || 0,
        receiveModal.notes,
      );
      setBranchNotice({
        kind: 'ok',
        text: `Traspaso ${receiveModal.transfer.folio} recibido (${receiveModal.qty}/${receiveModal.transfer.qty}x ${receiveModal.transfer.productName}).`,
      });
      setReceiveModal(null);
      await onReload();
    } catch (err) {
      setBranchNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo confirmar la recepción.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelInTransit = async (tr: StockTransfer) => {
    const prod = productsSource.find((p) => p.id === tr.productId);
    if (!prod) {
      setBranchNotice({ kind: 'error', text: 'Producto no encontrado en el catálogo.' });
      return;
    }
    setBusy(true);
    setBranchNotice(null);
    try {
      await cancelStockTransfer(storeId, tr, prod, 'Cancelado desde Sucursales');
      setBranchNotice({
        kind: 'ok',
        text: `Traspaso ${tr.folio} cancelado. Se devolvieron ${tr.qty}x ${tr.productName} a ${tr.fromBranchName}.`,
      });
      await onReload();
    } catch (err) {
      setBranchNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo cancelar el traspaso.',
      });
    } finally {
      setBusy(false);
    }
  };

  const cloudAuthEnabled = data.accessCredentials.length > 0;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 sm:inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-full sm:w-fit">
        {([
          ['actualizaciones', 'Actualizaciones'],
          ['tienda', 'Tienda'],
          ['sucursales', 'Sucursales'],
          ['personal', 'Personal y Accesos'],
          ['auditoria', 'Auditoría'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3.5 py-2 sm:py-1.5 text-xs font-semibold rounded-md cursor-pointer text-center whitespace-nowrap ${
              tab === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* UPDATES & PWA */}
      {tab === 'actualizaciones' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs text-slate-500">Soporte y versión instalada</div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0D6E62]">
                    <Headphones className="w-3.5 h-3.5" />
                    <span>Sistema</span>
                  </span>
                </div>
                <div className="mt-1 font-mono text-2xl font-bold text-slate-900">v{APP_VERSION}</div>
                <div className="mt-1 text-[11px] font-mono text-slate-500">
                  {data.store?.name ?? 'Mi Tienda'} · {sessionsSource.some((s) => s.status === 'abierta') ? 'Caja abierta' : 'Caja cerrada'} · {normalizedBranches.filter((b) => b.active).length} sucursal(es)
                </div>
                <p className="text-xs text-slate-600 mt-2">
                  Cada nueva mejora se publica como una actualización independiente que puedes instalar aquí mismo sin perder tus datos. Para soporte preventivo, descarga un respaldo JSON periódico.
                </p>
              </div>

              {updating ? (
                <div className="rounded-xl border border-[#0D6E62]/30 bg-[#E6F4F2]/60 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-800">
                      {updateStage || 'Instalando actualización...'}
                    </span>
                    <span className="font-mono font-bold text-[#0D6E62] tabular-nums">
                      {updateProgress}%
                    </span>
                  </div>
                  <div
                    className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden"
                    role="progressbar"
                    aria-valuenow={updateProgress}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className={`h-full bg-[#0D6E62] rounded-full transition-[width] duration-200 ease-out ${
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
              ) : needRefresh ? (
                <button
                  type="button"
                  onClick={applyUpdate}
                  className="w-full min-h-[44px] bg-[#0D6E62] hover:bg-[#0A584E] text-white text-sm font-semibold rounded-xl cursor-pointer"
                >
                  Instalar nueva actualización ahora
                </button>
              ) : (
                <button
                  type="button"
                  onClick={checkForUpdates}
                  disabled={checking}
                  className="w-full min-h-[42px] flex items-center justify-center gap-2 border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
                  <span>{checking ? 'Buscando...' : 'Comprobar actualizaciones'}</span>
                </button>
              )}
              {lastChecked && (
                <div className="text-[11px] text-slate-500">
                  Última revisión: {lastChecked} · {needRefresh ? 'Actualización disponible' : 'Todo está al día'}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">Instalar como aplicación</h3>
              <p className="text-xs text-slate-600">
                {isInstalled
                  ? 'Nexo POS ya está instalada en este dispositivo y lista para usarse a pantalla completa.'
                  : 'Instala Nexo POS en tu celular, tableta o computadora para abrirla directamente desde la pantalla de inicio.'}
              </p>
              {!isInstalled && isInstallable && (
                <button
                  type="button"
                  onClick={install}
                  className="w-full min-h-[42px] flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Instalar Nexo POS</span>
                </button>
              )}
              {!isInstalled && isIOS && (
                <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  En iPhone o iPad abre el menú <strong>Compartir</strong> de Safari y toca <strong>Agregar a inicio</strong>.
                </div>
              )}
            </div>

            {canManageOwnerData ? (
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-slate-900">Respaldo y datos de prueba</h3>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0D6E62]">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Solo Dueño</span>
                  </span>
                </div>
                {cleanupNotice && (
                  <div
                    className={`text-xs rounded-lg px-3 py-2 border font-medium ${
                      cleanupNotice.kind === 'ok'
                        ? 'bg-[#E6F4F2] border-[#0D6E62]/30 text-[#0A584E]'
                        : 'bg-red-50 border-red-200 text-[#B91C1C]'
                    }`}
                  >
                    {cleanupNotice.text}
                  </div>
                )}
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={downloadBackupJSON}
                    className="w-full min-h-[40px] flex items-center justify-center gap-2 border border-slate-200 hover:bg-slate-50 text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                    <span>Descargar respaldo completo (JSON)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRestoreFileName('');
                      setRestorePreview(null);
                      setRestoreError(null);
                      setRestoreResult(null);
                      setRestoreProgress(null);
                      setRestoreMode('only_missing');
                      setRestoreOpen(true);
                    }}
                    className="w-full min-h-[40px] flex items-center justify-center gap-2 border border-slate-200 hover:bg-slate-50 text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#0D6E62]" />
                    <span>Restaurar respaldo (JSON)</span>
                  </button>
                  {!hasSampleCatalog && (
                    <button
                      type="button"
                      onClick={onSeedSample}
                      className="w-full min-h-[40px] border border-[#0D6E62]/30 text-[#0D6E62] hover:bg-[#E6F4F2] text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      Cargar catálogo de ejemplo
                    </button>
                  )}
                  {hasSampleCatalog && (
                    <button
                      type="button"
                      onClick={() => {
                        setCleanupNotice(null);
                        setDemoConfirmOpen(true);
                      }}
                      className="w-full min-h-[40px] flex items-center justify-center gap-2 border border-amber-300 bg-amber-50/60 hover:bg-amber-100/70 text-amber-900 text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        Eliminar solo datos de ejemplo
                        {demoCatalogCount > 0 ? ` (${demoCatalogCount})` : ''}
                      </span>
                    </button>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <div className="text-[11px] text-slate-500">
                    ¿Hiciste pruebas de ventas, compras o cortes y quieres arrancar limpio el lunes?
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCleanupNotice(null);
                      setResetConfirmText('');
                      setResetProgress(null);
                      setResetOpen(true);
                    }}
                    className="w-full min-h-[40px] flex items-center justify-center gap-2 border border-red-200 bg-red-50/60 hover:bg-red-100/80 text-[#B91C1C] text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reiniciar tienda en cero para operar</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start gap-2.5 text-xs text-slate-500">
                <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div>
                  Las opciones de respaldo, limpieza de datos de ejemplo y reinicio general de tienda están restringidas únicamente al <strong>Dueño</strong>.
                </div>
              </div>
            )}
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-slate-900">Última actualización</h3>
              <span className="text-[11px] font-mono text-slate-400">v{APP_VERSION}</span>
            </div>

            {APP_RELEASES.slice(0, 1).map((rel) => (
              <div key={rel.version} className="pb-1">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="font-display text-sm font-bold text-slate-900">
                    v{rel.version} — {rel.title}
                  </div>
                  <span className="font-mono text-xs text-slate-400">{rel.date}</span>
                </div>
                <ul className="mt-2 space-y-1.5 text-xs text-slate-600 list-disc list-inside">
                  {rel.changes.map((c, idx) => (
                    <li key={idx}>{c}</li>
                  ))}
                </ul>
              </div>
            ))}

            {APP_RELEASES.length > 1 && (
              <div className="pt-3 border-t border-slate-100 space-y-4">
                <button
                  type="button"
                  onClick={() => setShowPreviousReleases((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0D6E62] hover:text-[#0A584E] cursor-pointer"
                >
                  {showPreviousReleases ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                  <span>
                    {showPreviousReleases
                      ? 'Ocultar versiones anteriores'
                      : `Ver versiones anteriores (últimas ${Math.min(5, APP_RELEASES.length - 1)})`}
                  </span>
                </button>

                {showPreviousReleases && (
                  <div className="space-y-4 pt-1">
                    {APP_RELEASES.slice(1, 6).map((rel) => (
                      <div key={rel.version} className="border-b border-slate-100 last:border-0 pb-4 last:pb-0">
                        <div className="flex items-baseline justify-between gap-2">
                          <div className="font-display text-sm font-bold text-slate-900">
                            v{rel.version} — {rel.title}
                          </div>
                          <span className="font-mono text-xs text-slate-400">{rel.date}</span>
                        </div>
                        <ul className="mt-2 space-y-1.5 text-xs text-slate-600 list-disc list-inside">
                          {rel.changes.map((c, idx) => (
                            <li key={idx}>{c}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* STORE SETTINGS */}
      {tab === 'tienda' && (() => {
        const showIdentidad = storeSection === 'todas' || storeSection === 'identidad';
        const showDocumentos = storeSection === 'todas' || storeSection === 'documentos';
        const showCaja = storeSection === 'todas' || storeSection === 'caja';
        const showCredito = storeSection === 'todas' || storeSection === 'credito';
        const showInventario = storeSection === 'todas' || storeSection === 'inventario';
        const showEquipo = storeSection === 'todas' || storeSection === 'equipo';
        const showStoreForm = showIdentidad || showDocumentos || showCaja || showCredito || showInventario;
        const previewInvoiceSeries =
          invoiceSeries.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'FAC';
        const previewInvoiceFolio = `${previewInvoiceSeries}-${String(
          Math.max(1, Math.round(Number(invoiceNextFolio) || 1)),
        ).padStart(4, '0')}`;

        return (
          <div className="space-y-5 max-w-5xl">
            {/* Section Header & Quick Filter */}
            <div className="flex flex-col gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Configuración de tu tienda
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Administra reglas globales de operación, documentos, crédito, inventario y preferencias de este equipo.
                </p>
              </div>
              <div
                className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-full sm:w-fit"
                role="tablist"
                aria-label="Secciones de configuración de tienda"
              >
                {([
                  ['todas', 'Todas'],
                  ['identidad', 'Identidad y fiscal'],
                  ['documentos', 'Tickets y facturas'],
                  ['caja', 'Caja y flete'],
                  ['credito', 'Crédito y puntos'],
                  ['inventario', 'Inventario'],
                  ['equipo', 'Equipo'],
                ] as const).map(([secKey, secLabel]) => (
                  <button
                    key={secKey}
                    type="button"
                    role="tab"
                    aria-selected={storeSection === secKey}
                    onClick={() => setStoreSection(secKey)}
                    className={`min-h-[34px] px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      storeSection === secKey
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {secLabel}
                  </button>
                ))}
              </div>
            </div>

            {showStoreForm && (
              <form onSubmit={handleSaveStore} className="space-y-5 text-sm">
                {/* 1. Identidad y datos fiscales */}
                {showIdentidad && (
                  <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                    <div className="pb-3 border-b border-slate-100">
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        Identidad y datos fiscales
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Información comercial y fiscal utilizada en tickets, cotizaciones y facturas.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-600 mb-1">Nombre comercial</label>
                        <input
                          required
                          type="text"
                          value={storeName}
                          onChange={(e) => setStoreName(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Moneda</label>
                        <select
                          value={currency}
                          onChange={(e) => setCurrency(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white"
                        >
                          <option value="MXN">MXN — Peso mexicano</option>
                          <option value="USD">USD — Dólar</option>
                          <option value="COP">COP — Peso colombiano</option>
                          <option value="GTQ">GTQ — Quetzal</option>
                          <option value="PEN">PEN — Sol</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Impuesto / IVA (%)</label>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.5"
                          value={taxRate}
                          onChange={(e) => setTaxRate(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Teléfono en ticket</label>
                        <input
                          type="text"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono tabular-nums text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">RFC del emisor</label>
                        <input
                          type="text"
                          maxLength={24}
                          placeholder="Ej. XAXX010101000"
                          value={storeRfc}
                          onChange={(e) => setStoreRfc(e.target.value.toUpperCase())}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs uppercase"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-600 mb-1">Régimen fiscal</label>
                        <input
                          type="text"
                          maxLength={120}
                          placeholder="Ej. 601 - General de Ley Personas Morales"
                          value={storeTaxRegime}
                          onChange={(e) => setStoreTaxRegime(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Código postal</label>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={16}
                            placeholder="Ej. 52764"
                            value={storePostalCode}
                            onChange={(e) => {
                              const next = e.target.value;
                              setStorePostalCode(next);
                              const digits = next.replace(/\D/g, '');
                              if (digits.length === 5) {
                                void runPostalCodeLookup(digits, true);
                              } else if (digits.length < 5) {
                                setCpColonies([]);
                                setSelectedColony('');
                                setCpStatusMsg('');
                              }
                            }}
                            className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono tabular-nums text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => void runPostalCodeLookup(storePostalCode, true)}
                            disabled={cpLookingUp || storePostalCode.replace(/\D/g, '').length !== 5}
                            className="px-2.5 min-h-[40px] border border-slate-200 rounded-lg text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer shrink-0"
                            title="Buscar colonias de este código postal"
                            aria-label="Buscar código postal"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${cpLookingUp ? 'animate-spin' : ''}`} />
                          </button>
                        </div>
                        {cpStatusMsg && (
                          <p className="mt-1 text-[11px] text-[#0D6E62] flex items-center gap-1">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span>{cpStatusMsg}</span>
                          </p>
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Colonia / Asentamiento</label>
                        {cpColonies.length > 0 ? (
                          <select
                            value={selectedColony}
                            onChange={(e) => {
                              const nextCol = e.target.value;
                              const prevCol = selectedColony;
                              setSelectedColony(nextCol);
                              if (nextCol) {
                                setAddress((prev) => applyColonyToAddress(prev, nextCol, prevCol));
                              }
                            }}
                            className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white text-xs"
                          >
                            <option value="">Selecciona una colonia ({cpColonies.length})...</option>
                            {cpColonies.map((col) => (
                              <option key={col.name} value={col.name}>
                                {col.name} ({col.settlementType})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            placeholder="Escribe un C.P. de 5 dígitos"
                            value={selectedColony}
                            onChange={(e) => {
                              const nextCol = e.target.value;
                              const prevCol = selectedColony;
                              setSelectedColony(nextCol);
                              if (nextCol.trim()) {
                                setAddress((prev) => applyColonyToAddress(prev, nextCol, prevCol));
                              }
                            }}
                            className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                          />
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Municipio / Alcaldía</label>
                        <input
                          type="text"
                          maxLength={80}
                          placeholder="Ej. Huixquilucan"
                          value={storeMunicipality}
                          onChange={(e) => setStoreMunicipality(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Estado</label>
                        <input
                          type="text"
                          maxLength={80}
                          placeholder="Ej. Estado de México"
                          value={storeState}
                          onChange={(e) => setStoreState(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-2 lg:col-span-4">
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Dirección completa (calle, número y colonia)
                        </label>
                        <input
                          type="text"
                          maxLength={240}
                          placeholder="Ej. Av. Principal #12, Col. Jesús del Monte"
                          value={address}
                          onChange={(e) => setAddress(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                        />
                      </div>
                    </div>
                  </section>
                )}

                {/* 2. Tickets, etiquetas y facturación */}
                {showDocumentos && (
                  <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                    <div className="pb-3 border-b border-slate-100">
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        Tickets, etiquetas y facturación
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Formatos de impresión bloqueados para el personal y folios automáticos de documentos.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Tamaño del ticket térmico</label>
                        <select
                          value={ticketWidth}
                          onChange={(e) => setTicketWidth(e.target.value === '58mm' ? '58mm' : '80mm')}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white text-xs"
                        >
                          <option value="80mm">80 mm (impresora térmica estándar)</option>
                          <option value="58mm">58 mm (mini impresora portátil)</option>
                        </select>
                        <p className="mt-1 text-[11px] text-slate-500">
                          Aplica automáticamente en Caja POS para todos los cajeros.
                        </p>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Formato de etiquetas de precio</label>
                        <select
                          value={labelFormat}
                          onChange={(e) => setLabelFormat(e.target.value === 'termica' ? 'termica' : 'carta')}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white text-xs"
                        >
                          <option value="carta">Carta (3 columnas)</option>
                          <option value="termica">Térmica 58 mm</option>
                        </select>
                        <p className="mt-1 text-[11px] text-slate-500">
                          Aplica en Catálogo → Etiquetas para toda la tienda.
                        </p>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Vigencia de cotizaciones (días)</label>
                        <input
                          type="number"
                          min="1"
                          max="365"
                          step="1"
                          value={quoteValidityDays}
                          onChange={(e) => setQuoteValidityDays(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono tabular-nums text-xs"
                        />
                      </div>
                      <div className="sm:col-span-2 lg:col-span-3">
                        <label className="block text-xs font-medium text-slate-600 mb-1">Mensaje al pie del ticket</label>
                        <input
                          type="text"
                          value={ticketFooter}
                          onChange={(e) => setTicketFooter(e.target.value)}
                          placeholder="Ej. ¡Gracias por su compra! Cambios dentro de 7 días con ticket."
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Serie de facturas</label>
                        <input
                          type="text"
                          maxLength={16}
                          placeholder="FAC"
                          value={invoiceSeries}
                          onChange={(e) => setInvoiceSeries(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs uppercase"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Siguiente folio de factura</label>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={invoiceNextFolio}
                          onChange={(e) => setInvoiceNextFolio(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono tabular-nums text-xs"
                        />
                      </div>
                      <div className="flex flex-col justify-center pt-1 sm:pt-4">
                        <span className="text-[11px] text-slate-500">Próximo folio automático</span>
                        <span className="font-mono tabular-nums text-sm font-semibold text-slate-900">
                          {previewInvoiceFolio}
                        </span>
                      </div>
                    </div>
                  </section>
                )}

                {/* 3. Caja POS, ventas y flete */}
                {showCaja && (
                  <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                    <div className="pb-3 border-b border-slate-100">
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        Caja POS, ventas y flete
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Reglas operativas de cobro, entregas a domicilio y meta diaria del panel ejecutivo.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Política de IVA en Caja POS</label>
                        <select
                          value={posTaxPolicy}
                          onChange={(e) => setPosTaxPolicy(e.target.value as 'siempre' | 'nunca' | 'opcional')}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white text-xs"
                        >
                          <option value="opcional">Permitir elegir en caja</option>
                          <option value="siempre">Siempre cobrar impuestos (bloqueado)</option>
                          <option value="nunca">Nunca cobrar impuestos (oculto en caja)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Venta sin existencia en Caja POS</label>
                        <select
                          value={outOfStockPolicy}
                          onChange={(e) => setOutOfStockPolicy(e.target.value as 'permitir' | 'supervisor' | 'bloquear')}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white text-xs"
                        >
                          <option value="permitir">Permitir venta sin stock</option>
                          <option value="supervisor">Pedir clave de supervisor</option>
                          <option value="bloquear">Bloquear venta</option>
                        </select>
                      </div>
                      <div className="flex items-center sm:pt-5">
                        <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={requireSerialOnSale}
                            onChange={(e) => setRequireSerialOnSale(e.target.checked)}
                            className="mt-0.5 accent-[#0D6E62]"
                          />
                          <span>Exigir número de serie al vender (productos marcados)</span>
                        </label>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Flete base domicilio ($)</label>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={defaultDeliveryFee}
                          onChange={(e) => setDefaultDeliveryFee(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono tabular-nums text-xs"
                        />
                      </div>
                      <div className="flex items-center sm:pt-5">
                        <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={allowCashierEditDeliveryFee}
                            onChange={(e) => setAllowCashierEditDeliveryFee(e.target.checked)}
                            className="mt-0.5 accent-[#0D6E62]"
                          />
                          <span>Permitir al cajero editar el flete en caja</span>
                        </label>
                      </div>
                      <div className="flex items-center sm:pt-5">
                        <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={blindCashClose}
                            onChange={(e) => setBlindCashClose(e.target.checked)}
                            className="mt-0.5 accent-[#0D6E62]"
                          />
                          <span>Corte de caja ciego (oculta efectivo esperado al cajero hasta contar)</span>
                        </label>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Meta diaria de ventas ($)</label>
                        <input
                          type="number"
                          min="0"
                          step="100"
                          value={dailySalesGoal}
                          onChange={(e) => setDailySalesGoal(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono tabular-nums text-xs"
                        />
                        <p className="mt-1 text-[11px] text-slate-500">
                          Sincronizada en la nube (solo lectura en Dashboard).
                        </p>
                      </div>
                    </div>
                  </section>
                )}

                {/* 4. Crédito, cobranza y monedero de puntos */}
                {showCredito && (
                  <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                    <div className="pb-3 border-b border-slate-100">
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        Crédito, cobranza y monedero de puntos
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Condiciones predeterminadas para Caja POS, Cuentas por Cobrar, Reportes y programa de lealtad.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Interés de crédito (%)</label>
                        <input
                          type="number"
                          min="0"
                          max="200"
                          step="0.5"
                          value={defaultCreditInterestRate}
                          onChange={(e) => setDefaultCreditInterestRate(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono tabular-nums text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Frecuencia predeterminada</label>
                        <select
                          value={defaultCreditFrequency}
                          onChange={(e) => setDefaultCreditFrequency(e.target.value as PayFrequency)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white text-xs"
                        >
                          <option value="semanal">Semanal</option>
                          <option value="quincenal">Quincenal</option>
                          <option value="mensual">Mensual</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Número de pagos</label>
                        <input
                          type="number"
                          min="1"
                          max="60"
                          step="1"
                          value={defaultCreditInstallments}
                          onChange={(e) => setDefaultCreditInstallments(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono tabular-nums text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Recargo moratorio (%)</label>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.5"
                          value={defaultLateFeePct}
                          onChange={(e) => setDefaultLateFeePct(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono tabular-nums text-xs"
                        />
                        <p className="mt-1 text-[11px] text-slate-500">Se precarga en abonos con atraso.</p>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Comisión vendedor (%)</label>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.5"
                          value={defaultSellerCommissionPct}
                          onChange={(e) => setDefaultSellerCommissionPct(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono tabular-nums text-xs"
                        />
                        <p className="mt-1 text-[11px] text-slate-500">Bloqueada en Reportes de comisiones.</p>
                      </div>
                      <div className="flex items-center sm:pt-4">
                        <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={lockCreditTermsForStaff}
                            onChange={(e) => setLockCreditTermsForStaff(e.target.checked)}
                            className="mt-0.5 accent-[#0D6E62]"
                          />
                          <span>Bloquear edición de crédito y mora al personal (solo supervisores editan)</span>
                        </label>
                      </div>
                    </div>

                    <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      <div className="flex items-center sm:pt-4">
                        <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={loyaltyEnabled}
                            onChange={(e) => setLoyaltyEnabled(e.target.checked)}
                            className="mt-0.5 accent-[#0D6E62]"
                          />
                          <span>Activar monedero de puntos</span>
                        </label>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Pesos por 1 punto ganado ($)</label>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          disabled={!loyaltyEnabled}
                          value={loyaltyEarnPerAmount}
                          onChange={(e) => setLoyaltyEarnPerAmount(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono tabular-nums text-xs disabled:bg-slate-100 disabled:text-slate-400"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Valor por punto al canjear ($)</label>
                        <input
                          type="number"
                          min="0.01"
                          step="0.25"
                          disabled={!loyaltyEnabled}
                          value={loyaltyPointValue}
                          onChange={(e) => setLoyaltyPointValue(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono tabular-nums text-xs disabled:bg-slate-100 disabled:text-slate-400"
                        />
                      </div>
                    </div>
                  </section>
                )}

                {/* 5. Inventario y costos */}
                {showInventario && (
                  <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                    <div className="pb-3 border-b border-slate-100">
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        Inventario y costos
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Controles de conteo físico, valuación de compras y seguimiento de traspasos.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Política de conteo a ciegas</label>
                        <select
                          value={inventoryBlindPolicy}
                          onChange={(e) => setInventoryBlindPolicy(e.target.value as 'siempre' | 'nunca' | 'opcional')}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white text-xs"
                        >
                          <option value="opcional">Permitir activar / desactivar en conteo</option>
                          <option value="siempre">Siempre a ciegas (revelar exige supervisor)</option>
                          <option value="nunca">Nunca a ciegas (sistema siempre visible)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Método de costeo al recibir compras</label>
                        <select
                          value={costMethod}
                          onChange={(e) => setCostMethod(e.target.value as 'ultimo_costo' | 'promedio_ponderado')}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 bg-white text-xs"
                        >
                          <option value="ultimo_costo">Último costo de compra</option>
                          <option value="promedio_ponderado">Costo promedio ponderado</option>
                        </select>
                        <p className="mt-1 text-[11px] text-slate-500">
                          Define cómo se actualiza el costo al ingresar mercancía.
                        </p>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Alerta de traspasos vencidos (días)</label>
                        <input
                          type="number"
                          min="1"
                          max="365"
                          step="1"
                          value={transferOverdueDays}
                          onChange={(e) => setTransferOverdueDays(e.target.value)}
                          className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono tabular-nums text-xs"
                        />
                        <p className="mt-1 text-[11px] text-slate-500">
                          Solo muestra alerta visual; no regresa stock automático.
                        </p>
                      </div>
                    </div>
                  </section>
                )}

                {/* Primary Save Action Bar */}
                <div className="bg-white border border-slate-200 rounded-xl px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="min-h-[20px]">
                    {storeSaveError ? (
                      <p className="text-xs text-[#B91C1C] break-words [overflow-wrap:anywhere]">
                        {storeSaveError}
                      </p>
                    ) : savedMsg ? (
                      <p className="text-xs text-[#0D6E62] font-medium">{savedMsg}</p>
                    ) : (
                      <p className="text-xs text-slate-500">
                        Los cambios se aplican en la nube para todas las cajas y usuarios.
                      </p>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[42px] px-5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    Guardar configuración
                  </button>
                </div>
              </form>
            )}

            {/* 6. Equipo y apariencia (preferencias locales y vinculación) */}
            {showEquipo && (
              <div className="space-y-5">
                {(onSetTheme || onSetAutoLockMinutes) && (
                  <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                    <div className="pb-3 border-b border-slate-100">
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        Apariencia y sesión de este equipo
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Preferencias locales de esta pantalla. El tema ahora se controla únicamente aquí para evitar cambios accidentales desde la barra superior.
                      </p>
                    </div>

                    {onSetTheme && (
                      <div className="space-y-2.5">
                        <div>
                          <h4 className="text-xs font-semibold text-slate-800">Apariencia de la aplicación</h4>
                          <p className="mt-0.5 text-xs text-slate-500">
                            Las impresiones de tickets, cotizaciones y facturas siempre saldrán en fondo blanco.
                          </p>
                        </div>
                        <div className="grid grid-cols-2 gap-3 max-w-sm">
                          <button
                            type="button"
                            onClick={() => onSetTheme('light')}
                            className={`min-h-[44px] flex items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                              theme === 'light'
                                ? 'border-[#0D6E62] bg-[#E6F4F2] text-[#0D6E62]'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Sun className="w-4 h-4" />
                            <span>Tema claro</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onSetTheme('dark')}
                            className={`min-h-[44px] flex items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                              theme === 'dark'
                                ? 'border-[#0D6E62] bg-[#E6F4F2] text-[#0D6E62]'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Moon className="w-4 h-4" />
                            <span>Tema oscuro</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {onSetAutoLockMinutes && (
                      <div className={`${onSetTheme ? 'pt-4 border-t border-slate-100' : ''} space-y-2.5`}>
                        <div>
                          <h4 className="text-xs font-semibold text-slate-800">Bloqueo automático por inactividad</h4>
                          <p className="mt-0.5 text-xs text-slate-500">
                            Vuelve a la pantalla de inicio de sesión tras un tiempo sin uso. Solo se activa cuando la caja está cerrada.
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {AUTO_LOCK_OPTIONS.map((mins) => {
                            const active = autoLockMinutes === mins;
                            return (
                              <button
                                key={mins}
                                type="button"
                                onClick={() => onSetAutoLockMinutes(mins)}
                                className={`min-h-[38px] px-4 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                                  active
                                    ? 'border-[#0D6E62] bg-[#E6F4F2] text-[#0D6E62]'
                                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                {mins === 0 ? 'Desactivado' : `${mins} min`}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </section>
                )}

                {onUnlinkGoogle && (
                  <section className="bg-white border border-red-200 rounded-xl p-6 space-y-3">
                    <div>
                      <h3 className="font-display text-sm font-bold text-slate-900">Equipo vinculado (Google)</h3>
                      <p className="mt-1 text-xs text-slate-600">
                        Este equipo está enlazado con tu cuenta de Google para sincronizar datos y usuarios. Esta opción solo está disponible aquí para el dueño o administrador.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowUnlinkConfirm(true)}
                      className="min-h-[40px] inline-flex items-center gap-2 border border-red-200 hover:bg-red-50 text-[#B91C1C] text-xs font-semibold rounded-lg px-4 cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Desvincular cuenta de Google de este equipo</span>
                    </button>
                  </section>
                )}
              </div>
            )}

            {showUnlinkConfirm && onUnlinkGoogle && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
                <div className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-6 space-y-4 shadow-xl">
                  <h3 className="font-display text-base font-bold text-slate-900">
                    ¿Desvincular este equipo?
                  </h3>
                  <p className="text-xs text-slate-600">
                    Si desvinculas tu cuenta de Google, este equipo volverá a pedir la vinculación inicial. Tus datos y usuarios permanecerán seguros en Firebase.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowUnlinkConfirm(false)}
                      className="flex-1 min-h-[40px] border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowUnlinkConfirm(false);
                        onUnlinkGoogle();
                      }}
                      className="flex-1 min-h-[40px] bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      Desvincular
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* BRANCHES & INTER-BRANCH TRANSFERS */}
      {tab === 'sucursales' && (() => {
        const activeBranchesList = normalizedBranches.filter((b) => b.active);
        const effFromId = activeBranchesList.some((b) => b.id === transferFromId)
          ? transferFromId
          : (activeBranchesList[0]?.id ?? defaultBranchId);
        const effToId =
          activeBranchesList.some((b) => b.id === transferToId && b.id !== effFromId)
            ? transferToId
            : (activeBranchesList.find((b) => b.id !== effFromId)?.id ?? '');
        const selectedProd =
          productsSource.find((p) => p.id === transferProductId) ?? productsSource[0];
        const filteredStockProducts = productsSource
          .filter((p) => {
            const q = branchStockQuery.trim().toLowerCase();
            if (!q) return true;
            return (
              p.name.toLowerCase().includes(q) ||
              p.sku.toLowerCase().includes(q) ||
              (p.barcode ?? '').toLowerCase().includes(q)
            );
          })
          .slice(0, 40);

        return (
          <div className="space-y-5">
            {branchNotice && (
              <div
                className={`text-xs rounded-xl px-4 py-2.5 border ${
                  branchNotice.kind === 'ok'
                    ? 'text-[#0D6E62] bg-[#E6F4F2] border-[#0D6E62]/30'
                    : 'text-[#B91C1C] bg-red-50 border-red-200'
                }`}
              >
                {branchNotice.text}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Branch Form */}
              <div className="lg:col-span-4 space-y-4">
                <form
                  onSubmit={handleSaveBranch}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-[#0D6E62]" />
                      <span>{editingBranch ? `Editar ${editingBranch.name}` : 'Nueva sucursal'}</span>
                    </h3>
                    {editingBranch && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingBranch(null);
                          setBranchName('');
                          setBranchPhone('');
                          setBranchAddress('');
                          setBranchFolioPrefix('');
                          setBranchNextFolio('1');
                        }}
                        className="text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        Cancelar
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Cada sucursal tiene su propia caja abierta, cortes X/Z, serie de folios, ventas e inventario, compartiendo catálogo, clientes y equipo.
                  </p>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Nombre de sucursal
                    </label>
                    <input
                      required
                      type="text"
                      placeholder="Ej. Sucursal Centro"
                      value={branchName}
                      onChange={(e) => setBranchName(e.target.value)}
                      className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Prefijo de folio
                      </label>
                      <input
                        type="text"
                        maxLength={12}
                        placeholder="Ej. MAT, CEN"
                        value={branchFolioPrefix}
                        onChange={(e) =>
                          setBranchFolioPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))
                        }
                        className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 font-mono text-xs uppercase"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Siguiente folio
                      </label>
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={branchNextFolio}
                        onChange={(e) => setBranchNextFolio(e.target.value)}
                        className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Teléfono (opcional)
                    </label>
                    <input
                      type="text"
                      placeholder="Ej. 55 1234 5678"
                      value={branchPhone}
                      onChange={(e) => setBranchPhone(e.target.value)}
                      className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Dirección (opcional)
                    </label>
                    <input
                      type="text"
                      placeholder="Calle, número y colonia"
                      value={branchAddress}
                      onChange={(e) => setBranchAddress(e.target.value)}
                      className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[40px] bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-50 text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    {busy ? 'Guardando...' : editingBranch ? 'Guardar cambios' : 'Crear sucursal'}
                  </button>
                </form>

                {/* Inter-branch transfer form */}
                <form
                  onSubmit={handleTransferStock}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                >
                  <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
                    <ArrowLeftRight className="w-4 h-4 text-[#0D6E62]" />
                    <span>Traspasar mercancía</span>
                  </h3>
                  {activeBranchesList.length < 2 ? (
                    <p className="text-xs text-slate-500">
                      Crea al menos una segunda sucursal activa para enviar existencias de una tienda a otra.
                    </p>
                  ) : productsSource.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Agrega productos en tu catálogo para poder realizar traspasos entre sucursales.
                    </p>
                  ) : (
                    <>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Producto
                        </label>
                        <select
                          value={selectedProd?.id ?? ''}
                          onChange={(e) => setTransferProductId(e.target.value)}
                          className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs bg-white"
                        >
                          {productsSource.map((p) => {
                            const st = getProductStockForBranch(p, effFromId, defaultBranchId);
                            return (
                              <option key={p.id} value={p.id}>
                                {p.name} ({st} disp.)
                              </option>
                            );
                          })}
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Origen
                          </label>
                          <select
                            value={effFromId}
                            onChange={(e) => setTransferFromId(e.target.value)}
                            className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2 text-xs bg-white"
                          >
                            {activeBranchesList.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Destino
                          </label>
                          <select
                            value={effToId}
                            onChange={(e) => setTransferToId(e.target.value)}
                            className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2 text-xs bg-white"
                          >
                            {activeBranchesList
                              .filter((b) => b.id !== effFromId)
                              .map((b) => (
                                <option key={b.id} value={b.id}>
                                  {b.name}
                                </option>
                              ))}
                          </select>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Cantidad
                          </label>
                          <input
                            required
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={transferQty}
                            onChange={(e) => setTransferQty(e.target.value)}
                            className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div className="col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Nota (opcional)
                          </label>
                          <input
                            type="text"
                            placeholder="Ej. Reposición fin de semana"
                            value={transferNotes}
                            onChange={(e) => setTransferNotes(e.target.value)}
                            className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs"
                          />
                        </div>
                      </div>
                      {selectedProd && (
                        <div className="text-[11px] text-slate-500 font-mono">
                          Disponible en origen: {getProductStockForBranch(selectedProd, effFromId, defaultBranchId)} · Destino:{' '}
                          {effToId ? getProductStockForBranch(selectedProd, effToId, defaultBranchId) : 0}
                        </div>
                      )}
                      <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={transferInTransit}
                          onChange={(e) => setTransferInTransit(e.target.checked)}
                          className="accent-[#0D6E62]"
                        />
                        <span>Enviar en tránsito (requiere recepción en destino)</span>
                      </label>
                      <button
                        type="submit"
                        disabled={busy || !effToId}
                        className="w-full min-h-[40px] bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg cursor-pointer"
                      >
                        {transferInTransit ? 'Enviar traspaso en tránsito' : 'Realizar traspaso inmediato'}
                      </button>
                    </>
                  )}
                </form>
              </div>

              {/* Branch List + Stock Matrix */}
              <div className="lg:col-span-8 space-y-4">
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      Sucursales configuradas
                    </h3>
                    <span className="text-[11px] text-slate-500">
                      {activeBranchesList.length} activa(s)
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 text-xs">
                    {normalizedBranches.map((b) => {
                      const isCurrent = b.id === activeBranchId;
                      const isPersisted = data.branches.some((db) => db.id === b.id);
                      const hasOpenCash = sessionsSource.some(
                        (s) => s.status === 'abierta' && (s.branchId || defaultBranchId) === b.id,
                      );
                      const isConfirmDel = pendingDeleteBranchId === b.id;
                      return (
                        <div key={b.id} className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                              <span>{b.name}</span>
                              {b.isDefault && (
                                <span className="text-[10px] font-semibold text-[#0D6E62]">
                                  · Principal
                                </span>
                              )}
                              {!b.active && (
                                <span className="text-[10px] font-semibold text-slate-400">
                                  · Inactiva
                                </span>
                              )}
                              {hasOpenCash && (
                                <span className="text-[10px] font-semibold text-[#0D6E62]">
                                  · Caja abierta
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {[
                                `Serie: ${b.folioPrefix || 'V'}-${b.nextFolio ?? 1}`,
                                b.address,
                                b.phone,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {b.active && onSelectBranch && (
                              <button
                                type="button"
                                onClick={() => onSelectBranch(b.id)}
                                disabled={isCurrent}
                                className={`min-h-[32px] px-3 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                                  isCurrent
                                    ? 'border-[#0D6E62]/30 bg-[#E6F4F2] text-[#0D6E62] cursor-default'
                                    : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                {isCurrent ? 'Sucursal actual' : 'Usar aquí'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingBranch(b);
                                setBranchName(b.name);
                                setBranchPhone(b.phone ?? '');
                                setBranchAddress(b.address ?? '');
                                setBranchFolioPrefix(b.folioPrefix ?? '');
                                setBranchNextFolio(String(b.nextFolio ?? 1));
                              }}
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                              title="Editar sucursal"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            {!b.isDefault && b.id !== DEFAULT_BRANCH_ID && isPersisted && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleToggleBranchActive(b)}
                                  className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 text-[11px] font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                                >
                                  {b.active ? 'Pausar' : 'Activar'}
                                </button>
                                {isConfirmDel ? (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleDeleteBranch(b)}
                                      className="min-h-[32px] px-2.5 bg-[#B91C1C] text-white text-[11px] font-semibold rounded-lg cursor-pointer"
                                    >
                                      Confirmar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPendingDeleteBranchId(null)}
                                      className="min-h-[32px] px-2 text-slate-500 text-[11px] cursor-pointer"
                                    >
                                      No
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setPendingDeleteBranchId(b.id)}
                                    className="p-1.5 text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                                    title="Eliminar sucursal"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Stock by branch matrix */}
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      Existencias por sucursal
                    </h3>
                    <input
                      type="text"
                      placeholder="Buscar producto o SKU..."
                      value={branchStockQuery}
                      onChange={(e) => setBranchStockQuery(e.target.value)}
                      className="min-h-[34px] w-full sm:w-56 border border-slate-200 rounded-lg px-3 text-xs"
                    />
                  </div>
                  {filteredStockProducts.length === 0 ? (
                    <div className="px-5 py-8 text-center text-xs text-slate-500">
                      Sin productos para mostrar.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                            <th className="text-left font-medium px-5 py-2">Producto</th>
                            {activeBranchesList.map((b) => (
                              <th key={b.id} className="text-right font-medium px-3 py-2 whitespace-nowrap">
                                {b.name}
                              </th>
                            ))}
                            <th className="text-right font-medium px-5 py-2">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                          {filteredStockProducts.map((p) => {
                            const rowTotal = activeBranchesList.reduce(
                              (acc, b) => acc + getProductStockForBranch(p, b.id, defaultBranchId),
                              0,
                            );
                            return (
                              <tr key={p.id}>
                                <td className="px-5 py-2.5 font-sans font-medium text-slate-900">
                                  <div>{p.name}</div>
                                  <div className="text-[11px] font-mono text-slate-400">{p.sku}</div>
                                </td>
                                {activeBranchesList.map((b) => {
                                  const qty = getProductStockForBranch(p, b.id, defaultBranchId);
                                  return (
                                    <td
                                      key={b.id}
                                      className={`px-3 py-2.5 text-right ${
                                        qty === 0 ? 'text-slate-400' : 'text-slate-800 font-semibold'
                                      }`}
                                    >
                                      {qty}
                                    </td>
                                  );
                                })}
                                <td className="px-5 py-2.5 text-right font-bold text-[#0D6E62]">
                                  {rowTotal}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Stock Transfers (In Transit & History) */}
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      Traspasos en tránsito y recientes
                    </h3>
                    <span className="text-[11px] text-slate-500 font-mono">
                      {data.stockTransfers.filter((t) => t.status === 'en_transito').length} en tránsito
                    </span>
                  </div>
                  {data.stockTransfers.length === 0 ? (
                    <div className="px-5 py-8 text-center text-xs text-slate-500">
                      Aún no hay traspasos en tránsito registrados.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                            <th className="text-left font-medium px-4 py-2">Folio / Producto</th>
                            <th className="text-left font-medium px-3 py-2">Ruta</th>
                            <th className="text-right font-medium px-3 py-2">Cant.</th>
                            <th className="text-left font-medium px-3 py-2">Estado</th>
                            <th className="text-right font-medium px-4 py-2">Acciones</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {data.stockTransfers.slice(0, 20).map((tr) => (
                            <tr key={tr.id}>
                              <td className="px-4 py-2.5">
                                <div className="font-semibold text-slate-900">{tr.productName}</div>
                                <div className="font-mono text-[10px] text-slate-500">
                                  {tr.folio} · {formatDateTime(tr.createdAt)}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                                {tr.fromBranchName} → {tr.toBranchName}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">
                                {tr.status === 'recibido' && tr.receivedQty !== undefined && tr.receivedQty !== tr.qty
                                  ? `${tr.receivedQty}/${tr.qty}`
                                  : tr.qty}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                {tr.status === 'en_transito' && (
                                  <span className="font-semibold text-[#B45309]">En tránsito</span>
                                )}
                                {tr.status === 'recibido' && (
                                  <span className="font-semibold text-[#0D6E62]">Recibido</span>
                                )}
                                {tr.status === 'cancelado' && (
                                  <span className="font-semibold text-slate-400">Cancelado</span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 text-right whitespace-nowrap">
                                {tr.status === 'en_transito' ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => setReceiveModal({ transfer: tr, qty: String(tr.qty), notes: '' })}
                                      className="min-h-[30px] px-2.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-[11px] font-semibold rounded-md cursor-pointer disabled:opacity-50"
                                    >
                                      Recibir
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleCancelInTransit(tr)}
                                      className="min-h-[30px] px-2.5 border border-slate-200 hover:bg-slate-50 text-slate-600 text-[11px] font-medium rounded-md cursor-pointer disabled:opacity-50"
                                    >
                                      Cancelar
                                    </button>
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-slate-400">
                                    {tr.receivedBy || tr.sentBy}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {receiveModal && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
                <form
                  onSubmit={handleConfirmReceiveTransfer}
                  className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-4"
                >
                  <div>
                    <h3 className="font-display text-base font-bold text-slate-900">
                      Confirmar recepción · {receiveModal.transfer.folio}
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      {receiveModal.transfer.productName} ({receiveModal.transfer.fromBranchName} → {receiveModal.transfer.toBranchName}).
                      Cantidad enviada: <strong className="font-mono">{receiveModal.transfer.qty}</strong>.
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Cantidad realmente recibida
                    </label>
                    <input
                      required
                      type="number"
                      min="0.01"
                      max={receiveModal.transfer.qty}
                      step="0.01"
                      value={receiveModal.qty}
                      onChange={(e) => setReceiveModal({ ...receiveModal, qty: e.target.value })}
                      className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Notas de recepción (opcional)
                    </label>
                    <input
                      type="text"
                      placeholder="Ej. Caja completa o detalle de faltante"
                      value={receiveModal.notes}
                      onChange={(e) => setReceiveModal({ ...receiveModal, notes: e.target.value })}
                      className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-xs"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setReceiveModal(null)}
                      className="min-h-[38px] px-4 border border-slate-200 rounded-lg text-xs font-medium cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[38px] px-4 bg-[#0D6E62] hover:bg-[#0A584E] text-white rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {busy ? 'Guardando...' : 'Confirmar entrada'}
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        );
      })()}

      {/* STAFF & CLOUD LOGIN CREDENTIALS */}
      {tab === 'personal' && (
        <div className="space-y-5">
          {notice && (
            <div
              className={`text-xs rounded-xl px-4 py-2.5 border ${
                notice.kind === 'ok'
                  ? 'text-[#0D6E62] bg-[#E6F4F2] border-[#0D6E62]/30'
                  : 'text-[#B91C1C] bg-red-50 border-red-200'
              }`}
            >
              {notice.text}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-4 space-y-4">
              {/* Owner Cloud Access (Owner-only) */}
              {canManageOwnerData ? (
                <form
                  onSubmit={handleSaveOwnerAccess}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                  autoComplete="off"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
                      <KeyRound className="w-4 h-4 text-[#0D6E62]" />
                      <span>Acceso del Dueño</span>
                    </h3>
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-semibold ${
                        ownerCred ? 'text-[#0D6E62]' : 'text-[#B45309]'
                      }`}
                    >
                      <Cloud className="w-3 h-3" />
                      <span>{ownerCred ? 'Sincronizado' : 'Pendiente'}</span>
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Crea tu usuario y contraseña para entrar en cualquier equipo o sucursal sin mostrar tu correo ni datos personales en el login.
                  </p>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Nombre visible
                    </label>
                    <input
                      type="text"
                      maxLength={100}
                      placeholder={ownerDisplayName && ownerDisplayName !== 'Dueño' ? ownerDisplayName : 'Ej. José Manuel'}
                      value={ownerFullName}
                      onChange={(e) => setOwnerFullName(e.target.value)}
                      className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Usuario
                    </label>
                    <input
                      required
                      type="text"
                      autoCapitalize="none"
                      autoCorrect="off"
                      placeholder="Ej. admin"
                      value={ownerUsername}
                      onChange={(e) => setOwnerUsername(normalizeUsername(e.target.value))}
                      className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {ownerCred ? 'Nueva contraseña (opcional si no cambia)' : 'Contraseña (mín. 4 caracteres)'}
                    </label>
                    <div className="relative">
                      <input
                        type={showOwnerPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        placeholder={ownerCred ? 'Dejar vacío para conservar' : 'Crea tu contraseña'}
                        value={ownerPassword}
                        onChange={(e) => setOwnerPassword(e.target.value)}
                        className="w-full min-h-[38px] border border-slate-200 rounded-lg pl-3 pr-10 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setShowOwnerPassword((v) => !v)}
                        className="absolute inset-y-0 right-0 px-2.5 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                        aria-label={showOwnerPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                      >
                        {showOwnerPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[38px] bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-40 text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    {ownerCred ? 'Actualizar acceso del dueño' : 'Activar login con contraseña'}
                  </button>
                </form>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Lock className="w-4 h-4 text-slate-400" />
                      <span>Acceso del Dueño</span>
                    </h3>
                    <span className="text-[10px] font-semibold text-slate-500">Protegido</span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Por seguridad, solo el <strong>Dueño</strong> puede ver o cambiar su propio usuario y contraseña. Como Administrador puedes gestionar y restablecer claves de tus colaboradores.
                  </p>
                </div>
              )}

              {/* Add Staff Form */}
              <form
                onSubmit={handleAddStaff}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                autoComplete="off"
              >
                <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Plus className="w-4 h-4 text-[#0D6E62]" />
                  <span>Agregar colaborador</span>
                </h3>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Nombre completo
                  </label>
                  <input
                    required
                    type="text"
                    placeholder="Ej. María López"
                    value={staffName}
                    onChange={(e) => setStaffName(e.target.value)}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Usuario para iniciar sesión
                  </label>
                  <input
                    required
                    type="text"
                    autoCapitalize="none"
                    autoCorrect="off"
                    placeholder="Ej. cajero1"
                    value={staffUsername}
                    onChange={(e) => setStaffUsername(normalizeUsername(e.target.value))}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Rol / Permisos
                  </label>
                  <select
                    value={staffRole}
                    onChange={(e) => setStaffRole(e.target.value as StaffRole)}
                    className="w-full min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm bg-white"
                  >
                    {Object.entries(ROLE_LABELS)
                      .filter(([k]) => canManageOwnerData || k !== 'owner')
                      .map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-[11px] font-medium text-slate-600">
                      Contraseña (mín. 4 caracteres)
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setStaffPassword(generateTempPassword(8));
                        setShowStaffPassword(true);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0D6E62] hover:text-[#0A584E] cursor-pointer"
                    >
                      <Wand2 className="w-3 h-3" />
                      <span>Generar clave</span>
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      required
                      type={showStaffPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="Contraseña del colaborador"
                      value={staffPassword}
                      onChange={(e) => setStaffPassword(e.target.value)}
                      className="w-full min-h-[40px] border border-slate-200 rounded-lg pl-3 pr-10 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowStaffPassword((v) => !v)}
                      className="absolute inset-y-0 right-0 px-2.5 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                      aria-label={showStaffPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                    >
                      {showStaffPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Correo (opcional)
                  </label>
                  <input
                    type="email"
                    placeholder="Opcional (ej. maria@mitienda.com)"
                    value={staffEmail}
                    onChange={(e) => setStaffEmail(e.target.value)}
                    className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 text-xs"
                  />
                </div>
                {normalizedBranches.length > 1 && staffRole !== 'owner' && (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] font-medium text-slate-600">
                      Sucursales asignadas (opcional)
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {normalizedBranches.map((b) => {
                        const checked = staffBranchIds.includes(b.id);
                        return (
                          <label
                            key={b.id}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] cursor-pointer ${
                              checked
                                ? 'border-[#0D6E62] bg-[#E6F4F2] text-[#0D6E62] font-semibold'
                                : 'border-slate-200 bg-white text-slate-600'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setStaffBranchIds((prev) =>
                                  e.target.checked ? [...prev, b.id] : prev.filter((id) => id !== b.id),
                                )
                              }
                              className="w-3.5 h-3.5 accent-[#0D6E62]"
                            />
                            <span>{b.name}</span>
                          </label>
                        );
                      })}
                    </div>
                    <p className="text-[10px] text-slate-400">
                      Si no seleccionas ninguna, tendrá acceso a todas las sucursales.
                    </p>
                  </div>
                )}
                <p className="text-[10px] text-slate-500">
                  Las credenciales se guardan protegidas en la nube y funcionan de inmediato en tus sucursales.
                </p>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full min-h-[40px] bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-50 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {busy ? 'Guardando...' : 'Guardar colaborador y acceso'}
                </button>
              </form>
            </div>

            <div className="lg:col-span-8 space-y-4">
              {lastTempCredential && (
                <div className="bg-[#E6F4F2] border border-[#0D6E62]/30 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#0A584E]">
                  <div className="space-y-0.5">
                    <div className="font-bold">
                      Nueva contraseña lista para {lastTempCredential.name} (@{lastTempCredential.username})
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span>Compártela ahora con tu colaborador:</span>
                      <code className="px-2 py-0.5 bg-white border border-[#0D6E62]/30 rounded font-mono font-bold text-slate-900 select-all">
                        {lastTempCredential.password}
                      </code>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopyTempPassword(lastTempCredential.password)}
                      className="min-h-[32px] px-3 inline-flex items-center gap-1.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-[11px] font-semibold rounded-lg cursor-pointer"
                    >
                      {copiedTempPass ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedTempPass ? 'Copiada' : 'Copiar clave'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLastTempCredential(null)}
                      className="min-h-[32px] px-2.5 border border-[#0D6E62]/30 bg-white hover:bg-slate-50 text-[#0A584E] text-[11px] font-medium rounded-lg cursor-pointer"
                    >
                      Ocultar
                    </button>
                  </div>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      Equipo registrado y accesos en la nube
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Si un colaborador olvida su clave, genera o escribe una nueva contraseña y pulsa Guardar cambios.
                    </p>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    {data.accessCredentials.filter((c) => c.active).length} activo(s) en Firebase
                  </span>
                </div>
                {data.staff.length === 0 ? (
                  <div className="px-5 py-10 text-center text-xs text-slate-500">
                    Aún no has agregado colaboradores. Crea tu usuario de dueño y luego registra cajeros, vendedores o cobradores.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {data.staff.map((m) => {
                      const cred = data.accessCredentials.find((c) => c.operatorId === m.id);
                      const draftUser = staffUserDrafts[m.id] ?? cred?.username ?? '';
                      const draftPass = staffPassDrafts[m.id] ?? '';
                      const isPassVisible = Boolean(staffShowPass[m.id]);
                      const isConfirmingDelete = pendingDeleteId === m.id;
                      const isLockedForAdmin = m.role === 'owner' && !canManageOwnerData;
                      return (
                        <div key={m.id} className="px-5 py-4 space-y-3">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="font-semibold text-slate-900 flex items-center gap-2">
                                <span>{m.name}</span>
                                {cred ? (
                                  <span
                                    className={`text-[10px] font-semibold inline-flex items-center gap-1 ${
                                      cred.active ? 'text-[#0D6E62]' : 'text-[#B45309]'
                                    }`}
                                  >
                                    <Cloud className="w-3 h-3" />
                                    {cred.active ? `@${cred.username}` : `@${cred.username} (Pausado)`}
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-medium text-slate-400">
                                    Sin credenciales en la nube
                                  </span>
                                )}
                              </div>
                              <div className="text-slate-500 mt-0.5">
                                {ROLE_LABELS[m.role]} · {m.email}
                                {normalizedBranches.length > 1 && m.role !== 'owner' && (() => {
                                  const assigned = m.allowedBranchIds ?? cred?.allowedBranchIds ?? [];
                                  if (assigned.length === 0) return <span> · Todas las sucursales</span>;
                                  const names = normalizedBranches
                                    .filter((b) => assigned.includes(b.id))
                                    .map((b) => b.name);
                                  return <span> · Sucursales: {names.length > 0 ? names.join(', ') : 'Asignada'}</span>;
                                })()}
                              </div>
                            </div>

                            {isLockedForAdmin ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
                                <Lock className="w-3.5 h-3.5" />
                                <span>Solo Dueño</span>
                              </span>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                {cred && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      handleToggleStaffActive(cred.id, !cred.active, m.name, m.role)
                                    }
                                    className={`min-h-[32px] px-2.5 inline-flex items-center gap-1 border rounded-lg text-[11px] font-medium cursor-pointer ${
                                      cred.active
                                        ? 'border-slate-200 text-slate-600 hover:bg-slate-50'
                                        : 'border-[#0D6E62]/30 text-[#0D6E62] bg-[#E6F4F2]'
                                    }`}
                                    title={cred.active ? 'Pausar acceso' : 'Reactivar acceso'}
                                  >
                                    {cred.active ? (
                                      <>
                                        <UserX className="w-3.5 h-3.5" />
                                        <span>Pausar</span>
                                      </>
                                    ) : (
                                      <>
                                        <UserCheck className="w-3.5 h-3.5" />
                                        <span>Activar</span>
                                      </>
                                    )}
                                  </button>
                                )}

                                {isConfirmingDelete ? (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleDeleteStaff(m.id, m.name, m.role)}
                                      className="min-h-[32px] px-2.5 bg-[#B91C1C] text-white text-[11px] font-semibold rounded-lg cursor-pointer"
                                    >
                                      Confirmar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPendingDeleteId(null)}
                                      className="min-h-[32px] px-2 text-slate-500 text-[11px] cursor-pointer"
                                    >
                                      No
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setPendingDeleteId(m.id)}
                                    className="p-1.5 text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                                    title="Eliminar colaborador y revocar acceso"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>

                          {!isLockedForAdmin && (
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                autoCapitalize="none"
                                autoCorrect="off"
                                placeholder="usuario"
                                value={draftUser}
                                onChange={(e) =>
                                  setStaffUserDrafts((prev) => ({
                                    ...prev,
                                    [m.id]: normalizeUsername(e.target.value),
                                  }))
                                }
                                className="w-32 sm:w-36 min-h-[36px] border border-slate-200 rounded-lg px-2.5 font-mono text-xs"
                              />
                              <div className="relative flex-1 min-w-[155px]">
                                <input
                                  type={isPassVisible ? 'text' : 'password'}
                                  autoComplete="new-password"
                                  placeholder={cred ? 'Nueva contraseña' : 'Contraseña (mín. 4)'}
                                  value={draftPass}
                                  onChange={(e) =>
                                    setStaffPassDrafts((prev) => ({
                                      ...prev,
                                      [m.id]: e.target.value,
                                    }))
                                  }
                                  className="w-full min-h-[36px] border border-slate-200 rounded-lg pl-2.5 pr-9 font-mono text-xs"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setStaffShowPass((prev) => ({
                                      ...prev,
                                      [m.id]: !prev[m.id],
                                    }))
                                  }
                                  className="absolute inset-y-0 right-0 px-2 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                                  aria-label={isPassVisible ? 'Ocultar contraseña' : 'Ver contraseña'}
                                  title={isPassVisible ? 'Ocultar contraseña' : 'Ver contraseña'}
                                >
                                  {isPassVisible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                </button>
                              </div>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  const nextPass = generateTempPassword(8);
                                  setStaffPassDrafts((prev) => ({ ...prev, [m.id]: nextPass }));
                                  setStaffShowPass((prev) => ({ ...prev, [m.id]: true }));
                                }}
                                className="min-h-[36px] px-2.5 inline-flex items-center gap-1 border border-[#0D6E62]/30 text-[#0D6E62] hover:bg-[#E6F4F2] text-[11px] font-semibold rounded-lg cursor-pointer disabled:opacity-40"
                                title="Generar una contraseña temporal visible"
                              >
                                <Wand2 className="w-3.5 h-3.5" />
                                <span>Generar</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleSaveStaffAccess(m.id, m.name, m.role)}
                                className="min-h-[36px] px-3 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-[11px] font-semibold rounded-lg cursor-pointer"
                              >
                                {cred ? 'Guardar cambios' : 'Crear acceso'}
                              </button>
                            </div>
                          )}
                          {!isLockedForAdmin && normalizedBranches.length > 1 && m.role !== 'owner' && (() => {
                            const draftBranches =
                              staffBranchDrafts[m.id] ?? m.allowedBranchIds ?? cred?.allowedBranchIds ?? [];
                            return (
                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                <span className="text-[10px] font-medium text-slate-500 mr-1">
                                  Sucursales:
                                </span>
                                {normalizedBranches.map((b) => {
                                  const checked = draftBranches.includes(b.id);
                                  return (
                                    <label
                                      key={b.id}
                                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10px] cursor-pointer ${
                                        checked
                                          ? 'border-[#0D6E62] bg-[#E6F4F2] text-[#0D6E62] font-semibold'
                                          : 'border-slate-200 bg-white text-slate-500'
                                      }`}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={(e) => {
                                          const next = e.target.checked
                                            ? [...draftBranches, b.id]
                                            : draftBranches.filter((id) => id !== b.id);
                                          setStaffBranchDrafts((prev) => ({ ...prev, [m.id]: next }));
                                        }}
                                        className="w-3 h-3 accent-[#0D6E62]"
                                      />
                                      <span>{b.name}</span>
                                    </label>
                                  );
                                })}
                                {draftBranches.length === 0 && (
                                  <span className="text-[10px] text-slate-400">(Todas)</span>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Owner-only Security Limits & Cost Visibility Card */}
              {canManageOwnerData && (
                <form
                  onSubmit={handleSaveSecurityPolicy}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                >
                  <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Lock className="w-4 h-4 text-[#0D6E62]" />
                      <div>
                        <h3 className="font-display text-sm font-bold text-slate-900">
                          Reglas y límites de seguridad por rol
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          Exclusivo del Dueño. Controla quién ve costos/utilidades, topes de descuento y autorizaciones.
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="p-5 space-y-4">
                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                            <th className="text-left font-medium px-3 py-2">Rol</th>
                            <th className="text-right font-medium px-3 py-2">% desc. máx.</th>
                            <th className="text-center font-medium px-3 py-2">Ver costos y utilidades</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {ALL_STAFF_ROLES.map((role) => {
                            const isOwnerRow = role === 'owner';
                            return (
                              <tr key={role}>
                                <td className="px-3 py-2 font-semibold text-slate-900">
                                  {ROLE_LABELS[role]}
                                </td>
                                <td className="px-3 py-2 text-right">
                                  {isOwnerRow ? (
                                    <span className="font-mono text-slate-500">100%</span>
                                  ) : (
                                    <div className="inline-flex items-center justify-end gap-1">
                                      <input
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="1"
                                        value={roleDiscountsDraft[role]}
                                        onChange={(e) => {
                                          const val = e.target.value === '' ? 0 : Math.max(0, Math.min(100, Number(e.target.value) || 0));
                                          setRoleDiscountsDraft((prev) => ({ ...prev, [role]: val }));
                                        }}
                                        className="w-16 min-h-[32px] text-right font-mono tabular-nums border border-slate-200 rounded-lg px-2 text-xs focus:outline-none focus:border-[#0D6E62]"
                                      />
                                      <span className="text-slate-400">%</span>
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-center">
                                  {isOwnerRow ? (
                                    <span className="text-[11px] font-medium text-[#0D6E62]">Siempre</span>
                                  ) : (
                                    <input
                                      type="checkbox"
                                      checked={Boolean(roleCostsDraft[role])}
                                      onChange={(e) =>
                                        setRoleCostsDraft((prev) => ({ ...prev, [role]: e.target.checked }))
                                      }
                                      className="w-4 h-4 accent-[#0D6E62] cursor-pointer"
                                      aria-label={`Permitir ver costos a ${ROLE_LABELS[role]}`}
                                    />
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                      <label className="block text-xs">
                        <span className="font-medium text-slate-700">
                          Retiro máx. de caja sin autorización ({data.store?.currency ?? 'MXN'})
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={maxCashWithdrawalNoAuth}
                          onChange={(e) => setMaxCashWithdrawalNoAuth(e.target.value)}
                          className="mt-1 w-full min-h-[38px] font-mono tabular-nums border border-slate-200 rounded-lg px-3 text-xs focus:outline-none focus:border-[#0D6E62]"
                        />
                        <span className="mt-1 block text-[11px] text-slate-400">
                          Escribe 0 para no exigir autorización por monto.
                        </span>
                      </label>
                      <div className="block text-xs">
                        <span className="font-medium text-slate-700">
                          Cierre de periodo (bloquear registros hasta)
                        </span>
                        <div className="mt-1 flex items-center gap-2">
                          <input
                            type="date"
                            value={closedPeriodUntil}
                            onChange={(e) => setClosedPeriodUntil(e.target.value)}
                            className="flex-1 min-h-[38px] font-mono border border-slate-200 rounded-lg px-3 text-xs focus:outline-none focus:border-[#0D6E62]"
                          />
                          {closedPeriodUntil && (
                            <button
                              type="button"
                              onClick={() => setClosedPeriodUntil('')}
                              className="min-h-[38px] px-2.5 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-lg text-[11px] font-medium cursor-pointer whitespace-nowrap"
                            >
                              Quitar
                            </button>
                          )}
                        </div>
                        <span className="mt-1 block text-[11px] text-slate-400">
                          Impide cancelaciones, gastos, devoluciones y movimientos en fechas cerradas.
                        </span>
                      </div>
                    </div>

                    <div className="space-y-2 pt-1">
                      <div className="text-xs font-medium text-slate-700">
                        Exigir autorización de supervisor en acciones sensibles:
                      </div>
                      <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={requireAuthOnReturns}
                          onChange={(e) => setRequireAuthOnReturns(e.target.checked)}
                          className="w-4 h-4 accent-[#0D6E62]"
                        />
                        <span>Devoluciones, cambios y estado de notas de crédito</span>
                      </label>
                      <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={requireAuthBelowCost}
                          onChange={(e) => setRequireAuthBelowCost(e.target.checked)}
                          className="w-4 h-4 accent-[#0D6E62]"
                        />
                        <span>Venta por debajo del costo en Punto de Venta</span>
                      </label>
                      <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={requireAuthWaiveLateFee}
                          onChange={(e) => setRequireAuthWaiveLateFee(e.target.checked)}
                          className="w-4 h-4 accent-[#0D6E62]"
                        />
                        <span>Condonación de mora en Cuentas por Cobrar</span>
                      </label>
                    </div>

                    {securityNotice && (
                      <div
                        className={`text-xs rounded-lg px-3 py-2 border ${
                          securityNotice.kind === 'ok'
                            ? 'bg-[#E6F4F2] border-[#0D6E62]/30 text-[#0D6E62]'
                            : 'bg-red-50 border-red-200 text-[#B91C1C]'
                        }`}
                      >
                        {securityNotice.text}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={securitySaving}
                      className="min-h-[38px] px-4 bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-50 text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      {securitySaving ? 'Guardando...' : 'Guardar límites y permisos'}
                    </button>
                  </div>
                </form>
              )}

              {/* Annual Inventory Freeze (Sistemas / Admin exclusive when configured) */}
              {(() => {
                const hasActiveAdmin =
                  data.accessCredentials.some((c) => c.active && c.role === 'admin') ||
                  data.staff.some((m) => m.active && m.role === 'admin');
                const isAdminOperator = activeOperatorRole === 'admin';
                const canControlFreeze = isAdminOperator || (!hasActiveAdmin && isOwnerOperator);
                const currentlyGlobal = Boolean(data.store?.inventoryFreezeActive);
                const currentlyBranchIds = data.store?.inventoryFreezeBranchIds ?? [];
                const isAnyFrozen = currentlyGlobal || currentlyBranchIds.length > 0;
                const branchList = branches.length > 0
                  ? branches
                  : [{ id: DEFAULT_BRANCH_ID, name: DEFAULT_BRANCH_NAME, active: true, isDefault: true, ownerId: storeId }];
                const branchLabelForIds = (ids: string[]) =>
                  ids
                    .map((id) => branchList.find((b) => b.id === id)?.name ?? id)
                    .join(', ');
                const cashSessionsPool = allCashSessions ?? data.cashSessions;

                const handleActivateFreeze = async () => {
                  setFreezeNotice(null);
                  const targetAll = freezeScope === 'all' || branchList.length <= 1;
                  const targetIds = targetAll ? branchList.map((b) => b.id) : freezeSelectedBranches;
                  if (!targetAll && targetIds.length === 0) {
                    setFreezeNotice({ kind: 'error', text: 'Selecciona al menos una sucursal para cerrar por inventario.' });
                    return;
                  }
                  const openMatches = cashSessionsPool.filter((cs) => {
                    if (cs.status !== 'abierta') return false;
                    const csBranch = cs.branchId || DEFAULT_BRANCH_ID;
                    return targetAll || targetIds.includes(csBranch);
                  });
                  if (openMatches.length > 0) {
                    const openNames = Array.from(
                      new Set(openMatches.map((cs) => cs.branchName || branchLabelForIds([cs.branchId || DEFAULT_BRANCH_ID]))),
                    ).join(', ');
                    setFreezeNotice({
                      kind: 'error',
                      text: `Primero cierra la caja (Corte Z) en: ${openNames}.`,
                    });
                    return;
                  }
                  const cleanReason = freezeReason.trim() || 'Inventario anual';
                  const nowIso = new Date().toISOString();
                  setFreezeBusy(true);
                  try {
                    await updateStoreSettings(storeId, {
                      inventoryFreezeActive: targetAll,
                      inventoryFreezeBranchIds: targetAll ? [] : targetIds,
                      inventoryFreezeReason: cleanReason,
                      inventoryFreezeBy: activeOperatorName,
                      inventoryFreezeAt: nowIso,
                    });
                    const scopeDesc = targetAll
                      ? 'Todas las sucursales'
                      : branchLabelForIds(targetIds);
                    await logAuditEvent(
                      storeId,
                      'cierre_inventario_activar',
                      'store',
                      storeId,
                      `Sistema cerrado por inventario (${scopeDesc}) · ${cleanReason}`,
                      {
                        category: 'seguridad',
                        beforeValue: isAnyFrozen
                          ? (currentlyGlobal ? 'Cerrado (todas)' : `Cerrado (${branchLabelForIds(currentlyBranchIds)})`)
                          : 'Operación normal',
                        afterValue: `Cerrado (${scopeDesc})`,
                        authorizedBy: activeOperatorName,
                      },
                    );
                    setFreezeNotice({
                      kind: 'ok',
                      text: `Cierre por inventario activado (${scopeDesc}). Solo Conteo físico y consultas quedan disponibles.`,
                    });
                    await onReload();
                  } catch (err) {
                    setFreezeNotice({
                      kind: 'error',
                      text: err instanceof Error ? err.message : 'No se pudo activar el cierre por inventario.',
                    });
                  } finally {
                    setFreezeBusy(false);
                  }
                };

                const handleReopenStore = async () => {
                  setFreezeNotice(null);
                  setFreezeBusy(true);
                  try {
                    const prevDesc = currentlyGlobal
                      ? 'Todas las sucursales'
                      : branchLabelForIds(currentlyBranchIds);
                    await updateStoreSettings(storeId, {
                      inventoryFreezeActive: false,
                      inventoryFreezeBranchIds: [],
                      inventoryFreezeReason: '',
                      inventoryFreezeBy: '',
                      inventoryFreezeAt: '',
                    });
                    await logAuditEvent(
                      storeId,
                      'cierre_inventario_reabrir',
                      'store',
                      storeId,
                      `Sistema reabierto tras inventario por ${activeOperatorName}`,
                      {
                        category: 'seguridad',
                        beforeValue: `Cerrado (${prevDesc || 'Global'})`,
                        afterValue: 'Operación normal',
                        authorizedBy: activeOperatorName,
                      },
                    );
                    setFreezeNotice({
                      kind: 'ok',
                      text: 'Sistema reabierto. La operación diaria volvió a la normalidad.',
                    });
                    await onReload();
                  } catch (err) {
                    setFreezeNotice({
                      kind: 'error',
                      text: err instanceof Error ? err.message : 'No se pudo reabrir el sistema.',
                    });
                  } finally {
                    setFreezeBusy(false);
                  }
                };

                return (
                  <div className={`bg-white border rounded-xl overflow-hidden ${isAnyFrozen ? 'border-[#B45309]/50' : 'border-slate-200'}`}>
                    <div className={`px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-2 ${isAnyFrozen ? 'bg-amber-50/70 border-[#B45309]/25' : 'border-slate-200'}`}>
                      <div className="flex items-center gap-2">
                        <Lock className={`w-4 h-4 ${isAnyFrozen ? 'text-[#B45309]' : 'text-[#0D6E62]'}`} />
                        <div>
                          <h3 className="font-display text-sm font-bold text-slate-900">
                            Cierre por inventario anual (Sistemas)
                          </h3>
                          <p className="text-[11px] text-slate-500">
                            Congela ventas, caja, devoluciones, compras, traspasos y ajustes para contar existencias sin alterar datos.
                          </p>
                        </div>
                      </div>
                      <span className={`text-[11px] font-semibold ${isAnyFrozen ? 'text-[#B45309]' : 'text-[#0D6E62]'}`}>
                        {isAnyFrozen ? 'Cerrado por inventario' : 'Operación normal'}
                      </span>
                    </div>

                    <div className="p-5 space-y-4 text-xs">
                      {isAnyFrozen && (
                        <div className="bg-amber-50 border border-[#B45309]/30 rounded-lg px-3.5 py-2.5 text-slate-800 space-y-0.5">
                          <div className="font-semibold text-[#B45309]">
                            Alcance bloqueado: {currentlyGlobal ? 'Todas las sucursales' : branchLabelForIds(currentlyBranchIds)}
                          </div>
                          {data.store?.inventoryFreezeReason && (
                            <div>Motivo: <strong>{data.store.inventoryFreezeReason}</strong></div>
                          )}
                          {(data.store?.inventoryFreezeBy || data.store?.inventoryFreezeAt) && (
                            <div className="text-[11px] text-slate-600">
                              Cerrado por {data.store?.inventoryFreezeBy || 'Sistemas'}
                              {data.store?.inventoryFreezeAt ? ` · ${formatDateTime(data.store.inventoryFreezeAt)}` : ''}
                            </div>
                          )}
                        </div>
                      )}

                      {!canControlFreeze ? (
                        <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-slate-600">
                          Solo el rol <strong>Administrador (Sistemas)</strong> puede abrir o cerrar el sistema por inventario anual.
                        </div>
                      ) : (
                        <>
                          {!hasActiveAdmin && (
                            <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-slate-600">
                              Aún no existe un colaborador con rol <strong>Administrador (Sistemas)</strong>. Cuando lo crees, solo Sistemas podrá abrir o cerrar el inventario anual.
                            </div>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <label className="block">
                              <span className="font-medium text-slate-700">Motivo del cierre</span>
                              <input
                                type="text"
                                maxLength={200}
                                value={freezeReason}
                                onChange={(e) => setFreezeReason(e.target.value)}
                                placeholder="Ej. Inventario anual 2026"
                                className="mt-1 w-full min-h-[38px] border border-slate-200 rounded-lg px-3 text-xs focus:outline-none focus:border-[#0D6E62]"
                              />
                            </label>
                            {branchList.length > 1 && (
                              <div className="block">
                                <span className="font-medium text-slate-700">Alcance</span>
                                <div className="mt-1 inline-flex w-full gap-1 p-0.5 bg-slate-100 rounded-lg">
                                  <button
                                    type="button"
                                    onClick={() => setFreezeScope('all')}
                                    className={`flex-1 min-h-[34px] px-2 rounded-md text-[11px] font-semibold cursor-pointer ${
                                      freezeScope === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                                    }`}
                                  >
                                    Todas las sucursales
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setFreezeScope('selected')}
                                    className={`flex-1 min-h-[34px] px-2 rounded-md text-[11px] font-semibold cursor-pointer ${
                                      freezeScope === 'selected' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                                    }`}
                                  >
                                    Elegir sucursales
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>

                          {branchList.length > 1 && freezeScope === 'selected' && (
                            <div className="flex flex-wrap gap-3 pt-0.5">
                              {branchList.map((b) => {
                                const checked = freezeSelectedBranches.includes(b.id);
                                return (
                                  <label key={b.id} className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) => {
                                        setFreezeSelectedBranches((prev) =>
                                          e.target.checked
                                            ? [...prev, b.id]
                                            : prev.filter((id) => id !== b.id),
                                        );
                                      }}
                                      className="w-4 h-4 accent-[#B45309]"
                                    />
                                    <span>{b.name}</span>
                                  </label>
                                );
                              })}
                            </div>
                          )}

                          {freezeNotice && (
                            <div
                              className={`rounded-lg px-3 py-2 border ${
                                freezeNotice.kind === 'ok'
                                  ? 'bg-[#E6F4F2] border-[#0D6E62]/30 text-[#0D6E62]'
                                  : 'bg-red-50 border-red-200 text-[#B91C1C]'
                              }`}
                            >
                              {freezeNotice.text}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={freezeBusy}
                              onClick={handleActivateFreeze}
                              className="min-h-[38px] px-4 bg-[#B45309] hover:bg-amber-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg cursor-pointer inline-flex items-center gap-2"
                            >
                              <Lock className="w-3.5 h-3.5" />
                              <span>{isAnyFrozen ? 'Actualizar cierre por inventario' : 'Cerrar sistema por inventario'}</span>
                            </button>
                            {isAnyFrozen && (
                              <button
                                type="button"
                                disabled={freezeBusy}
                                onClick={handleReopenStore}
                                className="min-h-[38px] px-4 bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-50 text-white text-xs font-semibold rounded-lg cursor-pointer"
                              >
                                Reabrir sistema
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Role Permissions Matrix */}
              {(() => {
                const liveDiscounts = getEffectiveRoleMaxDiscounts(data.store);
                const liveCosts = getEffectiveRoleCanViewCosts(data.store);
                return (
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#0D6E62]" />
                      <h3 className="font-display text-sm font-bold text-slate-900">Permisos por rol en caja</h3>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                            <th className="text-left font-medium px-5 py-2">Rol</th>
                            <th className="text-center font-medium px-3 py-2">Módulos</th>
                            <th className="text-center font-medium px-3 py-2">Ver costos</th>
                            <th className="text-center font-medium px-3 py-2">Cancelar ventas</th>
                            <th className="text-right font-medium px-5 py-2">Desc. máx.</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {ALL_STAFF_ROLES.map((role) => (
                            <tr key={role}>
                              <td className="px-5 py-2.5 font-semibold text-slate-900">{ROLE_LABELS[role]}</td>
                              <td className="px-3 py-2.5 text-center font-mono text-slate-600">
                                {ROLE_ALLOWED_MODULES[role].length}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-center font-medium ${
                                  liveCosts[role] ? 'text-[#0D6E62]' : 'text-slate-400'
                                }`}
                              >
                                {liveCosts[role] ? 'Sí' : 'No'}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-center font-medium ${
                                  ROLE_CAN_CANCEL_SALES[role] ? 'text-[#0D6E62]' : 'text-[#B45309]'
                                }`}
                              >
                                {ROLE_CAN_CANCEL_SALES[role]
                                  ? 'Sí'
                                  : cloudAuthEnabled
                                  ? 'Con clave'
                                  : 'Con PIN'}
                              </td>
                              <td className="px-5 py-2.5 text-right font-mono text-slate-700">
                                {liveDiscounts[role]}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* AUDIT LOG */}
      {tab === 'auditoria' && (() => {
        const CATEGORY_LABELS: Record<AuditCategory, string> = {
          operacion: 'Operación',
          autorizacion: 'Autorización',
          reimpresion: 'Reimpresión',
          seguridad: 'Seguridad',
        };
        const inferCategory = (l: typeof data.auditLogs[number]): AuditCategory => {
          if (l.category) return l.category;
          if (l.action === 'autorizacion_supervisor' || l.action === 'condonar_mora') return 'autorizacion';
          if (l.action === 'reimprimir_ticket') return 'reimpresion';
          if (
            l.action === 'cierre_periodo' ||
            l.action === 'actualizar_reglas_seguridad' ||
            l.action === 'cierre_inventario_activar' ||
            l.action === 'cierre_inventario_reabrir'
          ) {
            return 'seguridad';
          }
          return 'operacion';
        };
        const filteredLogs = data.auditLogs.filter((l) =>
          auditFilter === 'todos' ? true : inferCategory(l) === auditFilter,
        );
        return (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">Bitácora de auditoría</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Historial inmutable de operaciones, valores antes/después, autorizaciones y reimpresiones.
                </p>
              </div>
              <button
                type="button"
                disabled={filteredLogs.length === 0}
                onClick={() =>
                  exportExcel(
                    `nexo_pos_auditoria_${auditFilter}_${todayISO()}.xlsx`,
                    ['Fecha', 'Categoria', 'Usuario', 'Autorizo', 'Sucursal', 'Accion', 'Modulo', 'Antes', 'Despues', 'Detalle'],
                    filteredLogs.map((l) => [
                      formatDateTime(l.createdAt),
                      CATEGORY_LABELS[inferCategory(l)],
                      l.userName,
                      l.authorizedBy ?? '',
                      l.branchName ?? '',
                      l.action,
                      l.entityType,
                      l.beforeValue ?? '',
                      l.afterValue ?? '',
                      l.summary,
                    ]),
                    'Auditoria',
                  )
                }
                className="min-h-[34px] inline-flex items-center gap-1.5 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold rounded-lg px-3 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
                <span>Exportar Excel</span>
              </button>
            </div>
            <div className="px-5 py-2.5 border-b border-slate-100 bg-slate-50/60 flex flex-wrap items-center gap-1.5">
              {([
                ['todos', 'Todos'],
                ['operacion', 'Operaciones'],
                ['autorizacion', 'Autorizaciones'],
                ['reimpresion', 'Reimpresiones'],
                ['seguridad', 'Seguridad'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setAuditFilter(key)}
                  className={`min-h-[30px] px-3 text-[11px] font-semibold rounded-lg cursor-pointer ${
                    auditFilter === key
                      ? 'bg-[#0D6E62] text-white'
                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
              <span className="ml-auto text-[11px] text-slate-400 font-mono tabular-nums">
                {filteredLogs.length} evento{filteredLogs.length === 1 ? '' : 's'}
              </span>
            </div>
            {filteredLogs.length === 0 ? (
              <div className="px-5 py-10 text-center text-xs text-slate-500">Sin eventos registrados en esta categoría.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                      <th className="text-left font-medium px-4 py-2.5">Fecha</th>
                      <th className="text-left font-medium px-3 py-2.5">Categoría</th>
                      <th className="text-left font-medium px-3 py-2.5">Usuario / Autorizó</th>
                      <th className="text-left font-medium px-3 py-2.5">Acción</th>
                      <th className="text-left font-medium px-3 py-2.5">Antes → Después</th>
                      <th className="text-left font-medium px-4 py-2.5">Detalle</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredLogs.map((l) => {
                      const cat = inferCategory(l);
                      return (
                        <tr key={l.id} className="align-top">
                          <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                            <div>{formatDateTime(l.createdAt)}</div>
                            {l.branchName && (
                              <div className="text-[10.5px] text-slate-400">{l.branchName}</div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span className={`font-semibold ${
                              cat === 'autorizacion'
                                ? 'text-[#B45309]'
                                : cat === 'reimpresion'
                                  ? 'text-indigo-700'
                                  : cat === 'seguridad'
                                    ? 'text-[#B91C1C]'
                                    : 'text-[#0D6E62]'
                            }`}>
                              {CATEGORY_LABELS[cat]}
                            </span>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-medium text-slate-900">{l.userName}</div>
                            {l.authorizedBy && (
                              <div className="text-[10.5px] text-[#B45309] mt-0.5">
                                Aut.: {l.authorizedBy}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                            {l.action}
                          </td>
                          <td className="px-3 py-2.5 text-[11px] text-slate-600 max-w-[220px]">
                            {(l.beforeValue || l.afterValue) ? (
                              <div className="space-y-0.5">
                                {l.beforeValue && (
                                  <div className="text-slate-400 line-through truncate" title={l.beforeValue}>
                                    {l.beforeValue}
                                  </div>
                                )}
                                {l.afterValue && (
                                  <div className="text-slate-900 font-medium truncate" title={l.afterValue}>
                                    {l.afterValue}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-slate-700">{l.summary}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })()}

      {/* RESTORE JSON BACKUP MODAL */}
      {restoreOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden text-sm">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">Restaurar respaldo (JSON)</h3>
                <p className="text-xs text-slate-500">
                  Revisa el contenido del archivo antes de guardar en la nube. Solo el propietario debe ejecutar esta acción.
                </p>
              </div>
              <button
                type="button"
                disabled={restoreBusy}
                onClick={() => setRestoreOpen(false)}
                className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1.5">Archivo de respaldo (.json)</label>
                <input
                  type="file"
                  accept=".json,application/json"
                  disabled={restoreBusy}
                  onChange={handleRestoreFileChange}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-[#E6F4F2] file:text-[#0D6E62] hover:file:bg-[#d5ece8] cursor-pointer disabled:opacity-50"
                />
                {restoreFileName && (
                  <div className="mt-1 text-[11px] text-slate-500 font-mono truncate">{restoreFileName}</div>
                )}
              </div>

              {restoreError && (
                <div className="bg-red-50 border border-red-200 text-[#B91C1C] rounded-lg px-3 py-2 font-medium">
                  {restoreError}
                </div>
              )}

              {restoreResult && (
                <div className="bg-[#E6F4F2] border border-[#0D6E62]/30 text-[#0A584E] rounded-xl p-3.5 space-y-1">
                  <div className="font-bold">Restauración completada</div>
                  <div>
                    Nuevos agregados: <strong>{restoreResult.created}</strong> · Actualizados:{' '}
                    <strong>{restoreResult.updated}</strong> · Omitidos (ya existentes o inválidos):{' '}
                    <strong>{restoreResult.skipped}</strong>
                    {restoreResult.storeUpdated ? ' · Configuración de tienda actualizada.' : ''}
                  </div>
                </div>
              )}

              {restorePreview && restorePreview.valid && !restoreResult && (
                <>
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-slate-900">
                        Vista previa del respaldo
                        {restorePreview.storeName ? ` · ${restorePreview.storeName}` : ''}
                      </div>
                      <span className="font-mono font-bold text-[#0D6E62]">
                        {restorePreview.totalRecords} registros detectados
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                      {restorePreview.sections.map((sec) => (
                        <div
                          key={sec.key}
                          className="bg-white border border-slate-200 rounded-lg px-2.5 py-2 flex items-center justify-between gap-2"
                        >
                          <span className="text-[11px] text-slate-700 truncate">{sec.label}</span>
                          <span className="font-mono text-[11px] font-bold text-slate-900 tabular-nums">
                            {sec.count}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="font-semibold text-slate-800">Modo de restauración</div>
                    <label className="flex items-start gap-2.5 border border-slate-200 rounded-xl p-3 cursor-pointer hover:bg-slate-50">
                      <input
                        type="radio"
                        name="restoreMode"
                        checked={restoreMode === 'only_missing'}
                        disabled={restoreBusy}
                        onChange={() => setRestoreMode('only_missing')}
                        className="mt-0.5 accent-[#0D6E62]"
                      />
                      <div>
                        <div className="font-semibold text-slate-900">Solo agregar faltantes (Recomendado)</div>
                        <div className="text-[11px] text-slate-500">
                          No sobrescribe nada que ya exista en tu tienda. Ideal para recuperar registros eliminados o completar una cuenta nueva.
                        </div>
                      </div>
                    </label>
                    <label className="flex items-start gap-2.5 border border-slate-200 rounded-xl p-3 cursor-pointer hover:bg-slate-50">
                      <input
                        type="radio"
                        name="restoreMode"
                        checked={restoreMode === 'merge_catalogs'}
                        disabled={restoreBusy}
                        onChange={() => setRestoreMode('merge_catalogs')}
                        className="mt-0.5 accent-[#0D6E62]"
                      />
                      <div>
                        <div className="font-semibold text-slate-900">Agregar faltantes y actualizar catálogos existentes</div>
                        <div className="text-[11px] text-slate-500">
                          Actualiza tienda, productos, clientes, proveedores, sucursales, personal, promociones, combos, cuentas bancarias, entregas, garantías, CxC y CxP con los datos del respaldo. El historial (ventas, compras, Kardex, cortes, auditoría) y las credenciales existentes no se sobrescriben.
                        </div>
                      </div>
                    </label>
                  </div>

                  <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2 text-[11px]">
                    <strong>Nota importante:</strong> Los respaldos JSON incluyen los resúmenes de ventas, CxC y CxP, pero no las subpartidas individuales de cada ticket ni los recibos históricos de abono. Los registros restaurados reciben fecha de guardado actual en la nube.
                  </div>
                </>
              )}

              {restoreProgress && restoreBusy && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] font-medium text-slate-700">
                    <span>{restoreProgress.label}</span>
                    <span className="font-mono">{restoreProgress.pct}%</span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#0D6E62] transition-all duration-300"
                      style={{ width: `${restoreProgress.pct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                disabled={restoreBusy}
                onClick={() => setRestoreOpen(false)}
                className="px-4 py-2 text-xs font-medium border border-slate-200 bg-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                {restoreResult ? 'Cerrar' : 'Cancelar'}
              </button>
              {!restoreResult && (
                <button
                  type="button"
                  disabled={!restorePreview?.valid || restoreBusy}
                  onClick={handleConfirmRestore}
                  className="px-4 py-2 text-xs font-semibold bg-[#0D6E62] hover:bg-[#0A584E] text-white rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {restoreBusy ? 'Restaurando...' : 'Confirmar y restaurar'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM DELETE SAMPLE CATALOG MODAL */}
      {demoConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full overflow-hidden text-sm">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-amber-600" />
                <h3 className="font-display text-base font-bold text-slate-900">Eliminar catálogo de ejemplo</h3>
              </div>
              <button
                type="button"
                disabled={demoBusy}
                onClick={() => setDemoConfirmOpen(false)}
                className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs text-slate-600">
              <p>
                Esta acción eliminará únicamente los artículos, el cliente (María López Hernández) y el proveedor (Distribuidora del Centro) que se crearon con el catálogo de ejemplo.
              </p>
              <div className="bg-[#E6F4F2] border border-[#0D6E62]/20 text-[#0A584E] rounded-lg px-3 py-2">
                Tus propios productos, clientes, ventas, configuraciones y usuarios no se verán afectados.
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                disabled={demoBusy}
                onClick={() => setDemoConfirmOpen(false)}
                className="px-4 py-2 text-xs font-medium border border-slate-200 bg-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={demoBusy}
                onClick={handleConfirmClearDemo}
                className="px-4 py-2 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                {demoBusy ? 'Eliminando...' : 'Sí, eliminar datos de ejemplo'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM FULL STORE RESET MODAL */}
      {resetOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden text-sm">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-[#B91C1C]" />
                <h3 className="font-display text-base font-bold text-slate-900">Reiniciar tienda en cero</h3>
              </div>
              <button
                type="button"
                disabled={resetBusy}
                onClick={() => setResetOpen(false)}
                className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <p className="text-slate-700">
                Úsalo cuando termines tus pruebas y quieras dejar tu negocio completamente limpio para empezar a operar en vivo.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-red-50 border border-red-200 rounded-xl p-3 space-y-1 text-red-900">
                  <div className="font-bold">Se eliminará todo lo operativo:</div>
                  <ul className="list-disc list-inside space-y-0.5 text-[11px]">
                    <li>Productos, combos y promociones</li>
                    <li>Ventas, tickets, devoluciones y entregas</li>
                    <li>Cortes de caja, movimientos y gastos</li>
                    <li>Clientes, proveedores, CxC y CxP</li>
                    <li>Compras, Kardex, traspasos y garantías</li>
                    <li>Folios regresan al #1</li>
                  </ul>
                </div>

                <div className="bg-[#E6F4F2] border border-[#0D6E62]/30 rounded-xl p-3 space-y-1 text-[#0A584E]">
                  <div className="font-bold">Se conservará intacto:</div>
                  <ul className="list-disc list-inside space-y-0.5 text-[11px]">
                    <li>Datos y configuración de tu tienda</li>
                    <li>Sucursales creadas</li>
                    <li>Personal, roles y contraseñas</li>
                    <li>Cuentas bancarias (vuelven a saldo inicial)</li>
                  </ul>
                </div>
              </div>

              <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2 text-[11px]">
                <strong>Recomendación:</strong> Si ya cargaste productos reales que quieres conservar, descarga primero un <strong>respaldo JSON</strong> o usa mejor el botón <strong>&ldquo;Eliminar solo datos de ejemplo&rdquo;</strong>.
              </div>

              {resetProgress && resetBusy && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] font-medium text-slate-700">
                    <span>{resetProgress.label}</span>
                    <span className="font-mono">{resetProgress.pct}%</span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#B91C1C] transition-all duration-300"
                      style={{ width: `${resetProgress.pct}%` }}
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Para confirmar, escribe exactamente <span className="font-mono font-bold text-[#B91C1C]">REINICIAR</span>:
                </label>
                <input
                  type="text"
                  value={resetConfirmText}
                  disabled={resetBusy}
                  onChange={(e) => setResetConfirmText(e.target.value)}
                  placeholder="REINICIAR"
                  className="w-full min-h-[40px] border border-slate-300 rounded-lg px-3 font-mono text-xs uppercase"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                disabled={resetBusy}
                onClick={() => setResetOpen(false)}
                className="px-4 py-2 text-xs font-medium border border-slate-200 bg-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={resetBusy || resetConfirmText.trim().toUpperCase() !== 'REINICIAR'}
                onClick={handleConfirmResetStore}
                className="px-4 py-2 text-xs font-semibold bg-[#B91C1C] hover:bg-red-800 text-white rounded-lg cursor-pointer disabled:opacity-40"
              >
                {resetBusy ? 'Reiniciando...' : 'Confirmar reinicio total'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
