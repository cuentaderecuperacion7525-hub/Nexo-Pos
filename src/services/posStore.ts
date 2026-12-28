import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  QueryDocumentSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  AccessCredential,
  APP_VERSION,
  AuditCategory,
  AuditLog,
  BankAccount,
  BankAccountKind,
  BankMovement,
  BankMovementType,
  Branch,
  CartItem,
  CashMovement,
  CashSession,
  Combo,
  ComboItem,
  Customer,
  Delivery,
  DeliveryStatus,
  Expense,
  ExpenseCategory,
  InventoryMove,
  MoveType,
  Payable,
  PayablePayment,
  PayFrequency,
  PaymentMethod,
  Product,
  ProductCategory,
  ProductTaxProfile,
  ProductUnit,
  ProductVariant,
  Promotion,
  PromotionKind,
  PromotionScope,
  Purchase,
  Receivable,
  ReceivableKind,
  ReceivablePayment,
  ReturnRecord,
  ReturnResolution,
  ReturnStatus,
  Sale,
  SaleItem,
  SaleType,
  SimplePaymentMethod,
  StaffMember,
  StaffRole,
  StockTransfer,
  StoreConfig,
  StoreSnapshot,
  Supplier,
  TransferDiscrepancyParty,
  TransferMissingResolution,
  WarrantyStatus,
  WarrantyTicket,
} from '../types';
import { addDaysISO, addFrequencyISO, calculateCartTaxes, formatAttendedByName, makeId, roundMoney, safeStr, todayISO, toTimestampMs } from '../utils/format';
import {
  generateSaltHex,
  hashPasswordPBKDF2,
  normalizeUsername,
  PBKDF2_ITERATIONS,
} from '../utils/pinAuth';

let activeActorLabelOverride: string | null = null;

export function setActiveActorLabel(label: string | null): void {
  activeActorLabelOverride = label && label.trim() ? label.trim().slice(0, 120) : null;
}

export const DEFAULT_BRANCH_ID = 'matriz';
export const DEFAULT_BRANCH_NAME = 'Matriz';

let activeBranchOverride: { id: string; name: string } = {
  id: DEFAULT_BRANCH_ID,
  name: DEFAULT_BRANCH_NAME,
};

export function setActiveBranch(branch: { id: string; name: string } | null): void {
  if (branch && branch.id.trim()) {
    activeBranchOverride = {
      id: safeStr(branch.id.trim(), 128) || DEFAULT_BRANCH_ID,
      name: safeStr(branch.name.trim(), 100) || DEFAULT_BRANCH_NAME,
    };
  } else {
    activeBranchOverride = { id: DEFAULT_BRANCH_ID, name: DEFAULT_BRANCH_NAME };
  }
}

export function getActiveBranchContext(): { id: string; name: string } {
  return activeBranchOverride;
}

function currentBranchFields() {
  return {
    branchId: activeBranchOverride.id,
    branchName: activeBranchOverride.name,
  };
}

export function parseBranchStocks(branchStocksJson?: string): Record<string, number> {
  if (!branchStocksJson) return {};
  try {
    const parsed = JSON.parse(branchStocksJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (k && typeof k === 'string' && Number.isFinite(Number(v))) {
        out[k] = Math.max(0, roundMoney(Number(v)));
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function getProductStockForBranch(
  product: Pick<Product, 'stock' | 'branchStocksJson'>,
  branchId: string,
  defaultBranchId: string = DEFAULT_BRANCH_ID,
): number {
  const map = parseBranchStocks(product.branchStocksJson);
  if (Object.prototype.hasOwnProperty.call(map, branchId)) {
    return Math.max(0, roundMoney(map[branchId]));
  }
  if (Object.keys(map).length === 0) {
    return branchId === defaultBranchId ? Math.max(0, roundMoney(product.stock)) : 0;
  }
  return branchId === defaultBranchId && !Object.prototype.hasOwnProperty.call(map, defaultBranchId)
    ? Math.max(0, roundMoney(product.stock))
    : 0;
}

export function buildBranchStockWrite(
  product: Pick<Product, 'stock' | 'branchStocksJson'>,
  branchId: string,
  nextBranchStock: number,
  defaultBranchId: string = DEFAULT_BRANCH_ID,
): { stock: number; branchStocksJson: string } {
  const map = parseBranchStocks(product.branchStocksJson);
  if (Object.keys(map).length === 0 && branchId !== defaultBranchId && product.stock > 0) {
    map[defaultBranchId] = Math.max(0, roundMoney(product.stock));
  }
  map[branchId] = Math.max(0, roundMoney(nextBranchStock));
  let serialized = JSON.stringify(map);
  if (serialized.length > 2000) {
    const trimmed: Record<string, number> = { [branchId]: map[branchId] };
    for (const [k, v] of Object.entries(map)) {
      if (k !== branchId && v > 0) trimmed[k] = v;
    }
    serialized = JSON.stringify(trimmed).slice(0, 2000);
  }
  const totalStock = roundMoney(Object.values(map).reduce((acc, v) => acc + Math.max(0, v), 0));
  return { stock: totalStock, branchStocksJson: serialized };
}

export interface BranchPriceOverride {
  salePrice: number;
  wholesalePrice?: number;
  creditPrice?: number;
}

export function parseBranchPrices(branchPricesJson?: string): Record<string, BranchPriceOverride> {
  if (!branchPricesJson) return {};
  try {
    const parsed = JSON.parse(branchPricesJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, BranchPriceOverride> = {};
    for (const [branchId, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!branchId || !val || typeof val !== 'object') continue;
      const v = val as Record<string, unknown>;
      const salePrice = Number(v.salePrice);
      if (!Number.isFinite(salePrice) || salePrice < 0) continue;
      out[branchId] = {
        salePrice: roundMoney(salePrice),
        ...(Number.isFinite(Number(v.wholesalePrice)) && Number(v.wholesalePrice) > 0
          ? { wholesalePrice: roundMoney(Number(v.wholesalePrice)) }
          : {}),
        ...(Number.isFinite(Number(v.creditPrice)) && Number(v.creditPrice) > 0
          ? { creditPrice: roundMoney(Number(v.creditPrice)) }
          : {}),
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function serializeBranchPrices(map: Record<string, BranchPriceOverride>): string {
  const clean: Record<string, BranchPriceOverride> = {};
  for (const [k, v] of Object.entries(map)) {
    if (!k || !Number.isFinite(v.salePrice) || v.salePrice < 0) continue;
    clean[k] = {
      salePrice: roundMoney(v.salePrice),
      ...(v.wholesalePrice && v.wholesalePrice > 0 ? { wholesalePrice: roundMoney(v.wholesalePrice) } : {}),
      ...(v.creditPrice && v.creditPrice > 0 ? { creditPrice: roundMoney(v.creditPrice) } : {}),
    };
  }
  const json = Object.keys(clean).length > 0 ? JSON.stringify(clean) : '';
  return json.length <= 2000 ? json : json.slice(0, 2000);
}

export function getProductPricesForBranch(
  product: Pick<Product, 'salePrice' | 'wholesalePrice' | 'creditPrice' | 'branchPricesJson'>,
  branchId: string,
): { salePrice: number; wholesalePrice: number; creditPrice: number; isBranchOverride: boolean } {
  const map = parseBranchPrices(product.branchPricesJson);
  const override = map[branchId];
  if (override && Number.isFinite(override.salePrice) && override.salePrice > 0) {
    return {
      salePrice: override.salePrice,
      wholesalePrice: override.wholesalePrice ?? product.wholesalePrice ?? 0,
      creditPrice: override.creditPrice ?? override.salePrice,
      isBranchOverride: true,
    };
  }
  return {
    salePrice: product.salePrice,
    wholesalePrice: product.wholesalePrice ?? 0,
    creditPrice: product.creditPrice ?? product.salePrice,
    isBranchOverride: false,
  };
}

export function formatVariantLabel(v: Pick<ProductVariant, 'size' | 'color'>): string {
  const s = (v.size ?? '').trim();
  const c = (v.color ?? '').trim();
  if (s && c) return `${s} / ${c}`;
  return s || c;
}

export function parseProductVariants(variantsJson?: string): ProductVariant[] {
  if (!variantsJson) return [];
  try {
    const parsed = JSON.parse(variantsJson);
    if (!Array.isArray(parsed)) return [];
    const out: ProductVariant[] = [];
    for (const raw of parsed) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const size = safeStr(typeof r.size === 'string' ? r.size : '', 32);
      const color = safeStr(typeof r.color === 'string' ? r.color : '', 40);
      if (!size && !color) continue;
      const stockNum = Number(r.stock);
      const stock = Number.isFinite(stockNum) ? Math.max(0, roundMoney(stockNum)) : 0;
      const sku = safeStr(typeof r.sku === 'string' ? r.sku : '', 40);
      out.push({ size, color, stock, ...(sku ? { sku } : {}) });
    }
    return out;
  } catch {
    return [];
  }
}

export function serializeProductVariants(variants: ProductVariant[]): string {
  const clean: ProductVariant[] = [];
  for (const v of variants) {
    const size = safeStr(v.size, 32);
    const color = safeStr(v.color, 40);
    if (!size && !color) continue;
    const stock = Number.isFinite(Number(v.stock)) ? Math.max(0, roundMoney(Number(v.stock))) : 0;
    const sku = safeStr(v.sku, 40);
    clean.push({ size, color, stock, ...(sku ? { sku } : {}) });
  }
  if (clean.length === 0) return '';
  let json = JSON.stringify(clean);
  if (json.length > 4000) {
    const trimmed = [...clean];
    while (trimmed.length > 0 && json.length > 4000) {
      trimmed.pop();
      json = JSON.stringify(trimmed);
    }
  }
  return json.length <= 4000 ? json : '';
}

export function buildVariantSummary(variants: ProductVariant[]): string {
  if (variants.length === 0) return '';
  const sizes = Array.from(new Set(variants.map((v) => v.size.trim()).filter(Boolean)));
  const colors = Array.from(new Set(variants.map((v) => v.color.trim()).filter(Boolean)));
  const parts: string[] = [];
  if (sizes.length > 0) parts.push(`Tallas ${sizes.join(', ')}`);
  if (colors.length > 0) parts.push(colors.join(' / '));
  return safeStr(parts.join(' · '), 120);
}

export function parseAvailableSerials(availableSerialsJson?: string): string[] {
  if (!availableSerialsJson) return [];
  try {
    const parsed = JSON.parse(availableSerialsJson);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of parsed) {
      if (typeof raw !== 'string') continue;
      const clean = safeStr(raw, 80);
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
    return out;
  } catch {
    return [];
  }
}

export function serializeAvailableSerials(serials: string[]): string {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of serials) {
    const s = safeStr(raw, 80);
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(s);
  }
  if (clean.length === 0) return '';
  let json = JSON.stringify(clean);
  if (json.length > 4000) {
    const trimmed = [...clean];
    while (trimmed.length > 0 && json.length > 4000) {
      trimmed.pop();
      json = JSON.stringify(trimmed);
    }
  }
  return json.length <= 4000 ? json : '';
}

function currentActor() {
  const user = auth.currentUser;
  const fallback = user?.displayName || user?.email?.split('@')[0] || 'Usuario';
  return {
    uid: user?.uid ?? '',
    name: safeStr(activeActorLabelOverride || fallback, 120) || 'Usuario',
    email: safeStr(user?.email || '', 160),
  };
}

function storeCol(storeId: string, name: string) {
  return collection(db, 'stores', storeId, name);
}

export async function ensureStore(storeId: string): Promise<StoreConfig> {
  const actor = currentActor();
  const ref = doc(db, 'stores', storeId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return { id: snap.id, ...(snap.data() as Omit<StoreConfig, 'id'>) };
    }
    const payload = {
      ownerId: storeId,
      name: 'Mi Tienda',
      currency: 'MXN',
      taxRate: 16,
      phone: '',
      address: '',
      ticketFooter: '¡Gracias por su compra! Revise su mercancía al salir.',
      nextFolio: 1001,
      appVersion: APP_VERSION,
      seeded: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      id: storeId,
      ownerId: storeId,
      name: payload.name,
      currency: payload.currency,
      taxRate: payload.taxRate,
      phone: payload.phone,
      address: payload.address,
      ticketFooter: payload.ticketFooter,
      nextFolio: payload.nextFolio,
      appVersion: payload.appVersion,
      seeded: false,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}`);
  }
}

async function fetchList<T>(storeId: string, colName: string, maxItems = 150): Promise<T[]> {
  const path = `stores/${storeId}/${colName}`;
  try {
    const q = query(storeCol(storeId, colName), where('ownerId', '==', storeId), limit(maxItems));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<T, 'id'>) }) as T);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

async function fetchRecentList<T>(storeId: string, colName: string, maxItems = 150): Promise<T[]> {
  const path = `stores/${storeId}/${colName}`;
  try {
    const q = query(
      storeCol(storeId, colName),
      where('ownerId', '==', storeId),
      orderBy('createdAt', 'desc'),
      orderBy(documentId(), 'desc'),
      limit(maxItems),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<T, 'id'>) }) as T);
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === 'failed-precondition') {
      return fetchList<T>(storeId, colName, maxItems);
    }
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

const INITIAL_PRODUCTS_LIMIT = 200;
const lastProductDocMap = new Map<string, QueryDocumentSnapshot | null>();
const hasMoreProductsMap = new Map<string, boolean>();

export function hasMoreProducts(storeId: string): boolean {
  return Boolean(hasMoreProductsMap.get(storeId));
}

async function fetchInitialProductsPage(storeId: string, pageSize = INITIAL_PRODUCTS_LIMIT): Promise<Product[]> {
  const path = `stores/${storeId}/products`;
  try {
    const q = query(
      storeCol(storeId, 'products'),
      where('ownerId', '==', storeId),
      orderBy(documentId()),
      limit(pageSize),
    );
    const snap = await getDocs(q);
    lastProductDocMap.set(storeId, snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null);
    hasMoreProductsMap.set(storeId, snap.docs.length >= pageSize);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }) as Product);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchMoreProducts(
  storeId: string,
  pageSize = 25,
): Promise<{ products: Product[]; hasMore: boolean }> {
  const cursor = lastProductDocMap.get(storeId);
  if (!cursor || !hasMoreProductsMap.get(storeId)) {
    return { products: [], hasMore: false };
  }
  const path = `stores/${storeId}/products`;
  try {
    const q = query(
      storeCol(storeId, 'products'),
      where('ownerId', '==', storeId),
      orderBy(documentId()),
      startAfter(cursor),
      limit(pageSize),
    );
    const snap = await getDocs(q);
    if (snap.docs.length > 0) {
      lastProductDocMap.set(storeId, snap.docs[snap.docs.length - 1]);
    }
    const more = snap.docs.length >= pageSize;
    hasMoreProductsMap.set(storeId, more);
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }) as Product);
    return { products: items, hasMore: more };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function findProductByCode(storeId: string, rawCode: string): Promise<Product | null> {
  const trimmed = rawCode.trim();
  if (!trimmed) return null;
  try {
    const byBarcode = query(
      storeCol(storeId, 'products'),
      where('ownerId', '==', storeId),
      where('barcode', '==', trimmed),
      limit(1),
    );
    const barcodeSnap = await getDocs(byBarcode);
    if (!barcodeSnap.empty) {
      const d = barcodeSnap.docs[0];
      return { id: d.id, ...(d.data() as Omit<Product, 'id'>) } as Product;
    }

    const upperSku = trimmed.toUpperCase();
    const bySku = query(
      storeCol(storeId, 'products'),
      where('ownerId', '==', storeId),
      where('sku', '==', upperSku),
      limit(1),
    );
    const skuSnap = await getDocs(bySku);
    if (!skuSnap.empty) {
      const d = skuSnap.docs[0];
      return { id: d.id, ...(d.data() as Omit<Product, 'id'>) } as Product;
    }

    if (upperSku !== trimmed) {
      const byExactSku = query(
        storeCol(storeId, 'products'),
        where('ownerId', '==', storeId),
        where('sku', '==', trimmed),
        limit(1),
      );
      const exactSkuSnap = await getDocs(byExactSku);
      if (!exactSkuSnap.empty) {
        const d = exactSkuSnap.docs[0];
        return { id: d.id, ...(d.data() as Omit<Product, 'id'>) } as Product;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function loadStoreSnapshot(storeId: string): Promise<StoreSnapshot> {
  const store = await ensureStore(storeId);
  const [
    products,
    customers,
    suppliers,
    sales,
    receivables,
    payables,
    purchases,
    cashSessions,
    cashMovements,
    expenses,
    deliveries,
    inventoryMoves,
    staff,
    auditLogs,
    returns,
    warranties,
    promotions,
    combos,
    bankAccounts,
    bankMovements,
    accessCredentials,
    branches,
    stockTransfers,
  ] = await Promise.all([
    fetchInitialProductsPage(storeId, INITIAL_PRODUCTS_LIMIT),
    fetchList<Customer>(storeId, 'customers', 150),
    fetchList<Supplier>(storeId, 'suppliers', 100),
    fetchRecentList<Sale>(storeId, 'sales', 150),
    fetchRecentList<Receivable>(storeId, 'receivables', 150),
    fetchRecentList<Payable>(storeId, 'payables', 150),
    fetchRecentList<Purchase>(storeId, 'purchases', 100),
    fetchRecentList<CashSession>(storeId, 'cashSessions', 50),
    fetchRecentList<CashMovement>(storeId, 'cashMovements', 120),
    fetchRecentList<Expense>(storeId, 'expenses', 120),
    fetchRecentList<Delivery>(storeId, 'deliveries', 100),
    fetchRecentList<InventoryMove>(storeId, 'inventoryMoves', 150),
    fetchList<StaffMember>(storeId, 'staff', 50),
    fetchRecentList<AuditLog>(storeId, 'auditLogs', 100),
    fetchRecentList<ReturnRecord>(storeId, 'returns', 100),
    fetchRecentList<WarrantyTicket>(storeId, 'warranties', 100),
    fetchRecentList<Promotion>(storeId, 'promotions', 100),
    fetchRecentList<Combo>(storeId, 'combos', 100),
    fetchList<BankAccount>(storeId, 'bankAccounts', 50),
    fetchRecentList<BankMovement>(storeId, 'bankMovements', 200),
    fetchList<AccessCredential>(storeId, 'accessCredentials', 50),
    fetchList<Branch>(storeId, 'branches', 50),
    fetchRecentList<StockTransfer>(storeId, 'stockTransfers', 120),
  ]);

  const sortDesc = <T extends { createdAt?: unknown }>(arr: T[]) =>
    [...arr].sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));

  return {
    store,
    products: [...products].sort((a, b) => a.name.localeCompare(b.name, 'es')),
    customers: [...customers].sort((a, b) => a.name.localeCompare(b.name, 'es')),
    suppliers: [...suppliers].sort((a, b) => a.name.localeCompare(b.name, 'es')),
    sales: sortDesc(sales),
    receivables: sortDesc(receivables),
    payables: sortDesc(payables),
    purchases: sortDesc(purchases),
    cashSessions: sortDesc(cashSessions),
    cashMovements: sortDesc(cashMovements),
    expenses: sortDesc(expenses),
    deliveries: sortDesc(deliveries),
    inventoryMoves: sortDesc(inventoryMoves),
    staff,
    auditLogs: sortDesc(auditLogs),
    returns: sortDesc(returns),
    warranties: sortDesc(warranties),
    promotions: sortDesc(promotions),
    combos: sortDesc(combos),
    bankAccounts: [...bankAccounts].sort((a, b) => a.name.localeCompare(b.name, 'es')),
    bankMovements: [...bankMovements].sort((a, b) => {
      const dateCmp = (b.date || '').localeCompare(a.date || '');
      if (dateCmp !== 0) return dateCmp;
      return toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt);
    }),
    accessCredentials: [...accessCredentials].sort((a, b) =>
      a.username.localeCompare(b.username, 'es'),
    ),
    branches: [...branches].sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return a.name.localeCompare(b.name, 'es');
    }),
    stockTransfers: sortDesc(stockTransfers),
  };
}

export function subscribeToOpenCashSessions(
  storeId: string,
  onUpdate: (openSessions: CashSession[]) => void,
): () => void {
  const q = query(
    storeCol(storeId, 'cashSessions'),
    where('ownerId', '==', storeId),
    where('status', '==', 'abierta'),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<CashSession, 'id'>) }) as CashSession)
        .sort((a, b) => toTimestampMs(b.openedAt) - toTimestampMs(a.openedAt));
      onUpdate(list);
    },
    () => {
      // Keep last known snapshot silently if offline or temporarily unavailable
    },
  );
}

export async function fetchSalesHistory(storeId: string, maxItems = 300): Promise<Sale[]> {
  const rows = await fetchRecentList<Sale>(storeId, 'sales', maxItems);
  return [...rows].sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));
}

export function getAvailableStock(product: Pick<Product, 'stock' | 'reservedStock'>): number {
  return Math.max(0, roundMoney((Number(product.stock) || 0) - (Number(product.reservedStock) || 0)));
}

export async function updateStoreSettings(
  storeId: string,
  data: Partial<
    Pick<
      StoreConfig,
      | 'name'
      | 'currency'
      | 'taxRate'
      | 'phone'
      | 'address'
      | 'rfc'
      | 'taxRegime'
      | 'postalCode'
      | 'municipality'
      | 'state'
      | 'ticketFooter'
      | 'ticketWidth'
      | 'posTaxPolicy'
      | 'invoiceSeries'
      | 'invoiceNextFolio'
      | 'quoteValidityDays'
      | 'defaultCreditInterestRate'
      | 'defaultCreditFrequency'
      | 'defaultCreditInstallments'
      | 'lockCreditTermsForStaff'
      | 'defaultLateFeePct'
      | 'defaultSellerCommissionPct'
      | 'inventoryBlindPolicy'
      | 'labelFormat'
      | 'defaultDeliveryFee'
      | 'allowCashierEditDeliveryFee'
      | 'blindCashClose'
      | 'dailySalesGoal'
      | 'loyaltyEnabled'
      | 'loyaltyEarnPerAmount'
      | 'loyaltyPointValue'
      | 'outOfStockPolicy'
      | 'requireSerialOnSale'
      | 'costMethod'
      | 'transferOverdueDays'
      | 'roleMaxDiscounts'
      | 'roleCanViewCosts'
      | 'maxCashWithdrawalNoAuth'
      | 'requireAuthOnReturns'
      | 'requireAuthBelowCost'
      | 'requireAuthWaiveLateFee'
      | 'closedPeriodUntil'
      | 'inventoryFreezeActive'
      | 'inventoryFreezeBranchIds'
      | 'inventoryFreezeReason'
      | 'inventoryFreezeBy'
      | 'inventoryFreezeAt'
      | 'appVersion'
    >
  >,
): Promise<void> {
  const path = `stores/${storeId}`;
  const roles: StaffRole[] = ['owner', 'admin', 'manager', 'cashier', 'seller', 'collector', 'warehouse', 'accountant'];
  const sanitizeDiscounts = (raw?: Partial<Record<StaffRole, number>>) => {
    const out: Record<string, number> = { owner: 100 };
    if (raw && typeof raw === 'object') {
      for (const r of roles) {
        if (r === 'owner') continue;
        const v = Number(raw[r]);
        if (Number.isFinite(v)) {
          out[r] = Math.max(0, Math.min(100, Math.round(v * 100) / 100));
        }
      }
    }
    return out;
  };
  const sanitizeCosts = (raw?: Partial<Record<StaffRole, boolean>>) => {
    const out: Record<string, boolean> = { owner: true };
    if (raw && typeof raw === 'object') {
      for (const r of roles) {
        if (r === 'owner') continue;
        if (typeof raw[r] === 'boolean') {
          out[r] = raw[r] as boolean;
        }
      }
    }
    return out;
  };
  try {
    await updateDoc(doc(db, 'stores', storeId), {
      ...(data.name !== undefined ? { name: safeStr(data.name, 120) || 'Mi Tienda' } : {}),
      ...(data.currency !== undefined ? { currency: safeStr(data.currency, 8) || 'MXN' } : {}),
      ...(data.taxRate !== undefined ? { taxRate: Math.max(0, Math.min(100, Number(data.taxRate) || 0)) } : {}),
      ...(data.phone !== undefined ? { phone: safeStr(data.phone, 40) } : {}),
      ...(data.address !== undefined ? { address: safeStr(data.address, 240) } : {}),
      ...(data.rfc !== undefined ? { rfc: safeStr(data.rfc, 24).toUpperCase() } : {}),
      ...(data.taxRegime !== undefined ? { taxRegime: safeStr(data.taxRegime, 120) } : {}),
      ...(data.postalCode !== undefined ? { postalCode: safeStr(data.postalCode, 16) } : {}),
      ...(data.municipality !== undefined ? { municipality: safeStr(data.municipality, 80) } : {}),
      ...(data.state !== undefined ? { state: safeStr(data.state, 80) } : {}),
      ...(data.ticketFooter !== undefined ? { ticketFooter: safeStr(data.ticketFooter, 240) } : {}),
      ...(data.ticketWidth !== undefined ? { ticketWidth: data.ticketWidth === '58mm' ? '58mm' : '80mm' } : {}),
      ...(data.posTaxPolicy !== undefined
        ? {
            posTaxPolicy:
              data.posTaxPolicy === 'siempre' || data.posTaxPolicy === 'nunca'
                ? data.posTaxPolicy
                : 'opcional',
          }
        : {}),
      ...(data.invoiceSeries !== undefined
        ? { invoiceSeries: safeStr(data.invoiceSeries, 16).toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'FAC' }
        : {}),
      ...(data.invoiceNextFolio !== undefined
        ? { invoiceNextFolio: Math.max(1, Math.round(Number(data.invoiceNextFolio) || 1)) }
        : {}),
      ...(data.quoteValidityDays !== undefined
        ? { quoteValidityDays: Math.max(1, Math.min(365, Math.round(Number(data.quoteValidityDays) || 15))) }
        : {}),
      ...(data.defaultCreditInterestRate !== undefined
        ? { defaultCreditInterestRate: Math.max(0, Math.min(200, roundMoney(Number(data.defaultCreditInterestRate) || 0))) }
        : {}),
      ...(data.defaultCreditFrequency !== undefined
        ? {
            defaultCreditFrequency:
              data.defaultCreditFrequency === 'semanal' || data.defaultCreditFrequency === 'mensual'
                ? data.defaultCreditFrequency
                : 'quincenal',
          }
        : {}),
      ...(data.defaultCreditInstallments !== undefined
        ? { defaultCreditInstallments: Math.max(1, Math.min(60, Math.round(Number(data.defaultCreditInstallments) || 4))) }
        : {}),
      ...(data.lockCreditTermsForStaff !== undefined
        ? { lockCreditTermsForStaff: Boolean(data.lockCreditTermsForStaff) }
        : {}),
      ...(data.defaultLateFeePct !== undefined
        ? { defaultLateFeePct: Math.max(0, Math.min(100, roundMoney(Number(data.defaultLateFeePct) || 0))) }
        : {}),
      ...(data.defaultSellerCommissionPct !== undefined
        ? { defaultSellerCommissionPct: Math.max(0, Math.min(100, roundMoney(Number(data.defaultSellerCommissionPct) || 0))) }
        : {}),
      ...(data.inventoryBlindPolicy !== undefined
        ? {
            inventoryBlindPolicy:
              data.inventoryBlindPolicy === 'siempre' || data.inventoryBlindPolicy === 'nunca'
                ? data.inventoryBlindPolicy
                : 'opcional',
          }
        : {}),
      ...(data.labelFormat !== undefined
        ? { labelFormat: data.labelFormat === 'termica' ? 'termica' : 'carta' }
        : {}),
      ...(data.defaultDeliveryFee !== undefined
        ? { defaultDeliveryFee: Math.max(0, roundMoney(Number(data.defaultDeliveryFee) || 0)) }
        : {}),
      ...(data.allowCashierEditDeliveryFee !== undefined
        ? { allowCashierEditDeliveryFee: Boolean(data.allowCashierEditDeliveryFee) }
        : {}),
      ...(data.blindCashClose !== undefined
        ? { blindCashClose: Boolean(data.blindCashClose) }
        : {}),
      ...(data.dailySalesGoal !== undefined
        ? { dailySalesGoal: Math.max(0, roundMoney(Number(data.dailySalesGoal) || 0)) }
        : {}),
      ...(data.loyaltyEnabled !== undefined
        ? { loyaltyEnabled: Boolean(data.loyaltyEnabled) }
        : {}),
      ...(data.loyaltyEarnPerAmount !== undefined
        ? { loyaltyEarnPerAmount: Math.max(1, Math.min(100000, roundMoney(Number(data.loyaltyEarnPerAmount) || 20))) }
        : {}),
      ...(data.loyaltyPointValue !== undefined
        ? { loyaltyPointValue: Math.max(0.01, Math.min(1000, roundMoney(Number(data.loyaltyPointValue) || 1))) }
        : {}),
      ...(data.outOfStockPolicy !== undefined ? { outOfStockPolicy: data.outOfStockPolicy } : {}),
      ...(data.requireSerialOnSale !== undefined ? { requireSerialOnSale: Boolean(data.requireSerialOnSale) } : {}),
      ...(data.costMethod !== undefined ? { costMethod: data.costMethod } : {}),
      ...(data.transferOverdueDays !== undefined
        ? { transferOverdueDays: Math.max(1, Math.min(365, Math.round(Number(data.transferOverdueDays) || 10))) }
        : {}),
      ...(data.roleMaxDiscounts !== undefined ? { roleMaxDiscounts: sanitizeDiscounts(data.roleMaxDiscounts) } : {}),
      ...(data.roleCanViewCosts !== undefined ? { roleCanViewCosts: sanitizeCosts(data.roleCanViewCosts) } : {}),
      ...(data.maxCashWithdrawalNoAuth !== undefined
        ? { maxCashWithdrawalNoAuth: Math.max(0, roundMoney(Number(data.maxCashWithdrawalNoAuth) || 0)) }
        : {}),
      ...(data.requireAuthOnReturns !== undefined
        ? { requireAuthOnReturns: Boolean(data.requireAuthOnReturns) }
        : {}),
      ...(data.requireAuthBelowCost !== undefined
        ? { requireAuthBelowCost: Boolean(data.requireAuthBelowCost) }
        : {}),
      ...(data.requireAuthWaiveLateFee !== undefined
        ? { requireAuthWaiveLateFee: Boolean(data.requireAuthWaiveLateFee) }
        : {}),
      ...(data.closedPeriodUntil !== undefined
        ? { closedPeriodUntil: /^\d{4}-\d{2}-\d{2}$/.test(data.closedPeriodUntil.trim()) ? data.closedPeriodUntil.trim().slice(0, 10) : '' }
        : {}),
      ...(data.inventoryFreezeActive !== undefined
        ? { inventoryFreezeActive: Boolean(data.inventoryFreezeActive) }
        : {}),
      ...(data.inventoryFreezeBranchIds !== undefined
        ? {
            inventoryFreezeBranchIds: Array.from(
              new Set(
                data.inventoryFreezeBranchIds
                  .map((id) => safeStr(id, 128))
                  .filter(Boolean),
              ),
            ).slice(0, 50),
          }
        : {}),
      ...(data.inventoryFreezeReason !== undefined
        ? { inventoryFreezeReason: safeStr(data.inventoryFreezeReason, 200) }
        : {}),
      ...(data.inventoryFreezeBy !== undefined
        ? { inventoryFreezeBy: safeStr(data.inventoryFreezeBy, 120) }
        : {}),
      ...(data.inventoryFreezeAt !== undefined
        ? { inventoryFreezeAt: safeStr(data.inventoryFreezeAt, 40) }
        : {}),
      ...(data.appVersion !== undefined ? { appVersion: safeStr(data.appVersion, 24) } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export interface AuditExtras {
  category?: AuditCategory;
  beforeValue?: string;
  afterValue?: string;
  authorizedBy?: string;
  branchName?: string;
}

function addAuditToBatch(
  batch: ReturnType<typeof writeBatch>,
  storeId: string,
  action: string,
  entityType: string,
  entityId: string,
  summary: string,
  extras?: AuditExtras,
) {
  const actor = currentActor();
  const id = makeId('log');
  const docData: Record<string, unknown> = {
    ownerId: storeId,
    action: safeStr(action, 80),
    entityType: safeStr(entityType, 60),
    entityId: safeStr(entityId, 128),
    summary: safeStr(summary, 300),
    category: (extras?.category ?? 'operacion') as AuditCategory,
    branchName: safeStr(extras?.branchName ?? activeBranchOverride.name, 100),
    userId: actor.uid,
    userName: actor.name,
    createdAt: serverTimestamp(),
  };
  if (extras?.beforeValue) docData.beforeValue = safeStr(extras.beforeValue, 300);
  if (extras?.afterValue) docData.afterValue = safeStr(extras.afterValue, 300);
  if (extras?.authorizedBy) docData.authorizedBy = safeStr(extras.authorizedBy, 120);
  batch.set(doc(db, 'stores', storeId, 'auditLogs', id), docData);
}

export async function logAuditEvent(
  storeId: string,
  action: string,
  entityType: string,
  entityId: string,
  summary: string,
  extras?: AuditExtras,
): Promise<void> {
  const actor = currentActor();
  const id = makeId('log');
  const path = `stores/${storeId}/auditLogs/${id}`;
  const docData: Record<string, unknown> = {
    ownerId: storeId,
    action: safeStr(action, 80),
    entityType: safeStr(entityType, 60),
    entityId: safeStr(entityId, 128),
    summary: safeStr(summary, 300),
    category: (extras?.category ?? 'operacion') as AuditCategory,
    branchName: safeStr(extras?.branchName ?? activeBranchOverride.name, 100),
    userId: actor.uid,
    userName: actor.name,
    createdAt: serverTimestamp(),
  };
  if (extras?.beforeValue) docData.beforeValue = safeStr(extras.beforeValue, 300);
  if (extras?.afterValue) docData.afterValue = safeStr(extras.afterValue, 300);
  if (extras?.authorizedBy) docData.authorizedBy = safeStr(extras.authorizedBy, 120);
  try {
    await setDoc(doc(db, 'stores', storeId, 'auditLogs', id), docData);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// PRODUCTS
export interface ProductInput {
  name: string;
  sku: string;
  barcode?: string;
  category: ProductCategory;
  subcategory?: string;
  brand?: string;
  model?: string;
  location?: string;
  unit: ProductUnit;
  packSize?: number;
  taxProfile?: ProductTaxProfile;
  iepsRate?: number;
  costPrice: number;
  salePrice: number;
  wholesalePrice?: number;
  wholesaleMinQty?: number;
  creditPrice?: number;
  stock: number;
  branchStocksJson?: string;
  branchPricesJson?: string;
  minStock: number;
  variantSummary?: string;
  variantsJson?: string;
  expiryDate?: string;
  warrantyMonths?: number;
  trackSerial?: boolean;
  availableSerialsJson?: string;
  active?: boolean;
}

export async function saveProduct(
  storeId: string,
  input: ProductInput,
  existingId?: string,
  previousProduct?: Pick<Product, 'name' | 'salePrice' | 'costPrice' | 'wholesalePrice' | 'creditPrice' | 'minStock'>,
): Promise<string> {
  const id = existingId ?? makeId('prod');
  const path = `stores/${storeId}/products/${id}`;
  const cleanVariants = parseProductVariants(input.variantsJson);
  const variantsJson = serializeProductVariants(cleanVariants);
  const variantSummary = cleanVariants.length > 0 ? buildVariantSummary(cleanVariants) : safeStr(input.variantSummary, 120);
  const availableSerialsJson = serializeAvailableSerials(parseAvailableSerials(input.availableSerialsJson));
  const variantStockTotal = cleanVariants.length > 0 ? roundMoney(cleanVariants.reduce((acc, v) => acc + v.stock, 0)) : null;
  const cleanStock = Math.max(0, roundMoney(!existingId && variantStockTotal !== null ? variantStockTotal : input.stock));
  const baseFields = {
    name: safeStr(input.name, 140),
    sku: safeStr(input.sku, 64) || id.toUpperCase().slice(0, 12),
    barcode: safeStr(input.barcode, 64),
    category: input.category,
    subcategory: safeStr(input.subcategory, 80),
    brand: safeStr(input.brand, 80),
    model: safeStr(input.model, 80),
    location: safeStr(input.location, 80),
    unit: input.unit,
    packSize: Math.max(0, roundMoney(input.packSize ?? 0)),
    taxProfile: (input.taxProfile ?? 'general') as ProductTaxProfile,
    iepsRate:
      (input.taxProfile ?? 'general') === 'ieps'
        ? Math.max(0, Math.min(200, roundMoney(input.iepsRate ?? 8)))
        : 0,
    costPrice: Math.max(0, roundMoney(input.costPrice)),
    salePrice: Math.max(0, roundMoney(input.salePrice)),
    wholesalePrice: Math.max(0, roundMoney(input.wholesalePrice ?? 0)),
    wholesaleMinQty: Math.max(0, roundMoney(input.wholesaleMinQty ?? 0)),
    creditPrice: Math.max(0, roundMoney(input.creditPrice ?? input.salePrice)),
    branchPricesJson: safeStr(input.branchPricesJson, 2000),
    minStock: Math.max(0, roundMoney(input.minStock)),
    variantSummary,
    variantsJson,
    expiryDate: safeStr(input.expiryDate, 32),
    warrantyMonths: Math.max(0, Math.round(input.warrantyMonths ?? 0)),
    trackSerial: Boolean(input.trackSerial),
    availableSerialsJson,
    active: input.active ?? true,
  };
  try {
    const batch = writeBatch(db);
    if (existingId) {
      // Locked stock editing: never overwrite stock or branchStocksJson when editing an existing product.
      batch.update(doc(db, 'stores', storeId, 'products', id), {
        ...baseFields,
        updatedAt: serverTimestamp(),
      });
      const beforeParts: string[] = [];
      const afterParts: string[] = [];
      if (previousProduct) {
        if (previousProduct.name !== baseFields.name) {
          beforeParts.push(`Nombre: ${previousProduct.name}`);
          afterParts.push(`Nombre: ${baseFields.name}`);
        }
        if (roundMoney(previousProduct.salePrice) !== baseFields.salePrice) {
          beforeParts.push(`P. Venta: $${roundMoney(previousProduct.salePrice).toFixed(2)}`);
          afterParts.push(`P. Venta: $${baseFields.salePrice.toFixed(2)}`);
        }
        if (roundMoney(previousProduct.costPrice) !== baseFields.costPrice) {
          beforeParts.push(`Costo: $${roundMoney(previousProduct.costPrice).toFixed(2)}`);
          afterParts.push(`Costo: $${baseFields.costPrice.toFixed(2)}`);
        }
        if (roundMoney(previousProduct.wholesalePrice ?? 0) !== baseFields.wholesalePrice) {
          beforeParts.push(`Mayoreo: $${roundMoney(previousProduct.wholesalePrice ?? 0).toFixed(2)}`);
          afterParts.push(`Mayoreo: $${baseFields.wholesalePrice.toFixed(2)}`);
        }
        if (roundMoney(previousProduct.creditPrice ?? previousProduct.salePrice) !== baseFields.creditPrice) {
          beforeParts.push(`Crédito: $${roundMoney(previousProduct.creditPrice ?? previousProduct.salePrice).toFixed(2)}`);
          afterParts.push(`Crédito: $${baseFields.creditPrice.toFixed(2)}`);
        }
        if (roundMoney(previousProduct.minStock) !== baseFields.minStock) {
          beforeParts.push(`Mín: ${roundMoney(previousProduct.minStock)}`);
          afterParts.push(`Mín: ${baseFields.minStock}`);
        }
      }
      addAuditToBatch(
        batch,
        storeId,
        'editar_producto',
        'product',
        id,
        `[${activeBranchOverride.name}] Actualizó producto: ${baseFields.name}`,
        {
          category: 'operacion',
          ...(beforeParts.length > 0 ? { beforeValue: beforeParts.join(' · ') } : {}),
          ...(afterParts.length > 0 ? { afterValue: afterParts.join(' · ') } : {}),
        },
      );
    } else {
      const branchWrite = buildBranchStockWrite(
        { stock: cleanStock, branchStocksJson: input.branchStocksJson },
        activeBranchOverride.id,
        cleanStock,
      );
      batch.set(doc(db, 'stores', storeId, 'products', id), {
        ownerId: storeId,
        ...baseFields,
        stock: branchWrite.stock,
        reservedStock: 0,
        branchStocksJson: branchWrite.branchStocksJson,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (cleanStock > 0) {
        const actor = currentActor();
        const unitCost = baseFields.costPrice;
        batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
          ownerId: storeId,
          productId: id,
          productName: baseFields.name,
          type: 'entrada' as MoveType,
          qty: cleanStock,
          previousStock: 0,
          newStock: cleanStock,
          unitCost,
          totalCost: roundMoney(cleanStock * unitCost),
          reason: 'Inventario inicial al registrar producto',
          ...currentBranchFields(),
          userId: actor.uid,
          userName: actor.name,
          createdAt: serverTimestamp(),
        });
      }
      addAuditToBatch(batch, storeId, 'crear_producto', 'product', id, `[${activeBranchOverride.name}] Registró producto: ${baseFields.name}`);
    }
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function adjustProductStock(
  storeId: string,
  product: Product,
  type: MoveType,
  qty: number,
  reason: string,
): Promise<void> {
  const actor = currentActor();
  const prevBranchStock = getProductStockForBranch(product, activeBranchOverride.id);
  const delta = type === 'entrada' || type === 'devolucion' || type === 'compra' ? Math.abs(qty) : type === 'ajuste' ? qty : -Math.abs(qty);
  const newBranchStock = Math.max(0, roundMoney(prevBranchStock + delta));
  const branchWrite = buildBranchStockWrite(product, activeBranchOverride.id, newBranchStock);
  const unitCost = Math.max(0, roundMoney(product.costPrice));
  const totalCost = roundMoney(delta * unitCost);
  const path = `stores/${storeId}/products/${product.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', storeId, 'products', product.id), {
      stock: branchWrite.stock,
      branchStocksJson: branchWrite.branchStocksJson,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
      ownerId: storeId,
      productId: product.id,
      productName: safeStr(product.name, 140),
      type,
      qty: delta,
      previousStock: prevBranchStock,
      newStock: newBranchStock,
      unitCost,
      totalCost,
      reason: safeStr(reason || `Movimiento de ${type}`, 200),
      ...currentBranchFields(),
      userId: actor.uid,
      userName: actor.name,
      createdAt: serverTimestamp(),
    });
    addAuditToBatch(
      batch,
      storeId,
      `inventario_${type}`,
      'product',
      product.id,
      `[${activeBranchOverride.name}] ${product.name}: ${prevBranchStock} → ${newBranchStock} (${reason})`,
      {
        category: 'operacion',
        beforeValue: `Stock: ${prevBranchStock}`,
        afterValue: `Stock: ${newBranchStock}`,
      },
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function reverseInventoryMove(
  storeId: string,
  move: InventoryMove,
  product: Product,
  reason?: string,
): Promise<void> {
  if (move.isReversal) {
    throw new Error('No se puede revertir un movimiento de reverso.');
  }
  if (Math.abs(Number(move.qty) || 0) < 0.0001) {
    throw new Error('Este movimiento informativo no altera existencias físicas y no requiere reverso.');
  }
  const actor = currentActor();
  const targetBranchId = move.branchId || activeBranchOverride.id;
  const targetBranchName = move.branchName || activeBranchOverride.name;
  const prevBranchStock = getProductStockForBranch(product, targetBranchId);
  const targetDelta = roundMoney(-Number(move.qty));
  const newBranchStock = Math.max(0, roundMoney(prevBranchStock + targetDelta));
  const effectiveDelta = roundMoney(newBranchStock - prevBranchStock);
  const branchWrite = buildBranchStockWrite(product, targetBranchId, newBranchStock);
  const unitCost = Math.max(0, roundMoney(move.unitCost ?? product.costPrice));
  const totalCost = roundMoney(effectiveDelta * unitCost);
  const cleanReason = safeStr(
    reason?.trim()
      ? `Reverso de ${move.type}: ${reason.trim()}`
      : `Reverso de ${move.type} (${move.reason})`,
    200,
  );
  const path = `stores/${storeId}/products/${product.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', storeId, 'products', product.id), {
      stock: branchWrite.stock,
      branchStocksJson: branchWrite.branchStocksJson,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
      ownerId: storeId,
      productId: product.id,
      productName: safeStr(product.name, 140),
      type: 'ajuste' as MoveType,
      qty: effectiveDelta,
      previousStock: prevBranchStock,
      newStock: newBranchStock,
      unitCost,
      totalCost,
      reason: cleanReason,
      referenceId: safeStr(move.referenceId || move.id, 128),
      reversedMoveId: move.id,
      isReversal: true,
      branchId: targetBranchId,
      branchName: targetBranchName,
      userId: actor.uid,
      userName: actor.name,
      createdAt: serverTimestamp(),
    });
    addAuditToBatch(
      batch,
      storeId,
      'reverso_kardex',
      'product',
      product.id,
      `[${targetBranchName}] Reverso ${product.name}: ${prevBranchStock} → ${newBranchStock} (${cleanReason})`,
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteProduct(storeId: string, productId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'products', productId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `stores/${storeId}/products/${productId}`);
  }
}

// CUSTOMERS
export interface CustomerInput {
  name: string;
  phone: string;
  email?: string;
  address?: string;
  rfcOrId?: string;
  taxRegime?: string;
  cfdiUse?: string;
  references?: string;
  guarantorName?: string;
  guarantorPhone?: string;
  creditTermDays?: number;
  blockOnOverdue?: boolean;
  creditLimit: number;
  creditBalance?: number;
  points?: number;
  notes?: string;
}

export async function saveCustomer(storeId: string, input: CustomerInput, existingId?: string): Promise<string> {
  const id = existingId ?? makeId('cust');
  const path = `stores/${storeId}/customers/${id}`;
  const clean = {
    name: safeStr(input.name, 140),
    phone: safeStr(input.phone, 40),
    email: safeStr(input.email, 160),
    address: safeStr(input.address, 240),
    rfcOrId: safeStr(input.rfcOrId, 64).toUpperCase(),
    taxRegime: safeStr(input.taxRegime, 120),
    cfdiUse: safeStr(input.cfdiUse, 120),
    references: safeStr(input.references, 240),
    guarantorName: safeStr(input.guarantorName, 140),
    guarantorPhone: safeStr(input.guarantorPhone, 40),
    creditTermDays: Math.max(0, Math.round(Number(input.creditTermDays) || 0)),
    blockOnOverdue: input.blockOnOverdue !== false,
    creditLimit: Math.max(0, roundMoney(input.creditLimit)),
    notes: safeStr(input.notes, 400),
  };
  try {
    if (existingId) {
      await updateDoc(doc(db, 'stores', storeId, 'customers', id), {
        ...clean,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'stores', storeId, 'customers', id), {
        ownerId: storeId,
        ...clean,
        creditBalance: 0,
        points: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteCustomer(storeId: string, customerId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'customers', customerId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `stores/${storeId}/customers/${customerId}`);
  }
}

// SUPPLIERS
export interface SupplierInput {
  name: string;
  contactName?: string;
  phone: string;
  email?: string;
  address?: string;
  paymentTermsDays: number;
  balanceOwed?: number;
  notes?: string;
}

export async function saveSupplier(storeId: string, input: SupplierInput, existingId?: string): Promise<string> {
  const id = existingId ?? makeId('sup');
  const path = `stores/${storeId}/suppliers/${id}`;
  const clean = {
    name: safeStr(input.name, 140),
    contactName: safeStr(input.contactName, 120),
    phone: safeStr(input.phone, 40),
    email: safeStr(input.email, 160),
    address: safeStr(input.address, 240),
    paymentTermsDays: Math.max(0, Math.round(input.paymentTermsDays)),
    notes: safeStr(input.notes, 400),
  };
  try {
    if (existingId) {
      await updateDoc(doc(db, 'stores', storeId, 'suppliers', id), {
        ...clean,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'stores', storeId, 'suppliers', id), {
        ownerId: storeId,
        ...clean,
        balanceOwed: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteSupplier(storeId: string, supplierId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'suppliers', supplierId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `stores/${storeId}/suppliers/${supplierId}`);
  }
}

// CHECKOUT SALE (atomic writeBatch)
export interface CheckoutInput {
  store: StoreConfig;
  items: CartItem[];
  saleType: SaleType;
  customer: Customer | null;
  discount: number;
  applyTax: boolean;
  paymentMethod: PaymentMethod;
  cashPaid: number;
  cardPaid: number;
  transferPaid: number;
  voucherPaid?: number;
  pointsRedeemed?: number;
  downPayment: number;
  interestRate: number;
  installmentCount: number;
  frequency: PayFrequency;
  firstDueDate: string;
  receivableKind?: ReceivableKind;
  createDelivery: boolean;
  deliveryAddress: string;
  deliveryDate: string;
  deliveryFee: number;
  notes: string;
  activeCashSession: CashSession | null;
  activeBranch?: Branch | null;
}

export interface CheckoutResult {
  sale: Sale;
  saleItems: SaleItem[];
  receivable?: Receivable;
}

export async function processCheckout(storeId: string, input: CheckoutInput): Promise<CheckoutResult> {
  const actor = currentActor();
  const saleId = makeId('sale');
  const persistedBranch =
    input.activeBranch && input.activeBranch.createdAt !== undefined ? input.activeBranch : null;
  const useBranchFolio = Boolean(
    persistedBranch &&
      (persistedBranch.folioPrefix?.trim() ||
        (persistedBranch.nextFolio !== undefined && persistedBranch.nextFolio >= 1)),
  );
  const rawPrefix = useBranchFolio
    ? (persistedBranch!.folioPrefix?.trim() || 'V').replace(/-+$/, '')
    : 'V';
  const folioScopeKey = useBranchFolio && persistedBranch ? persistedBranch.id : '_store';
  const baseFolioSeq = useBranchFolio
    ? Math.max(1, Math.round(persistedBranch!.nextFolio || 1))
    : Math.max(1, Math.round(input.store.nextFolio || 1001));
  const localFolioKey = `nexopos_next_folio_${storeId}_${folioScopeKey}`;
  let localMinFolio = baseFolioSeq;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const savedNext = Number(window.localStorage.getItem(localFolioKey));
      if (Number.isFinite(savedNext) && savedNext > localMinFolio) {
        localMinFolio = Math.round(savedNext);
      }
    }
  } catch {
    // Ignore storage restriction
  }
  const folioSeq = Math.max(baseFolioSeq, localMinFolio);
  const folio = safeStr(`${rawPrefix}-${folioSeq}`, 40) || `V-${folioSeq}`;
  const subtotal = roundMoney(
    input.items.reduce((acc, it) => acc + it.qty * it.unitPrice, 0),
  );
  const itemDiscounts = roundMoney(input.items.reduce((acc, it) => acc + it.discount, 0));
  const baseDiscount = roundMoney(Math.min(subtotal, Math.max(0, input.discount + itemDiscounts)));
  const isFinanced = input.saleType === 'credito' || input.saleType === 'apartado';
  const isQuote = input.saleType === 'cotizacion';

  const loyaltyEnabled = input.store.loyaltyEnabled !== false;
  const loyaltyEarnPerAmount = Math.max(1, Number(input.store.loyaltyEarnPerAmount) || 20);
  const loyaltyPointValue = Math.max(0.01, Number(input.store.loyaltyPointValue) || 1);

  const maxRedeemablePts =
    loyaltyEnabled && input.customer && !isQuote
      ? Math.min(
          Math.max(0, Math.round(input.customer.points)),
          Math.floor(Math.max(0, subtotal - baseDiscount) / loyaltyPointValue),
        )
      : 0;
  const pointsRedeemed = Math.min(
    maxRedeemablePts,
    Math.max(0, Math.round(input.pointsRedeemed ?? 0)),
  );
  const pointsDiscountAmount = roundMoney(pointsRedeemed * loyaltyPointValue);
  const totalDiscount = roundMoney(Math.min(subtotal, baseDiscount + pointsDiscountAmount));
  const taxableBase = Math.max(0, roundMoney(subtotal - totalDiscount));
  const grossAfterLineDisc = Math.max(0, roundMoney(subtotal - itemDiscounts));
  const orderLevelDiscount = Math.max(0, roundMoney(grossAfterLineDisc - taxableBase));
  const taxBreakdown = calculateCartTaxes(
    input.items,
    orderLevelDiscount,
    input.store.taxRate,
    input.applyTax,
  );
  const tax = taxBreakdown.totalTax;
  const deliveryFee = input.createDelivery ? Math.max(0, roundMoney(input.deliveryFee)) : 0;
  const total = roundMoney(taxableBase + tax + deliveryFee);
  const pointsEarned =
    loyaltyEnabled && input.customer && !isQuote ? Math.floor(total / loyaltyEarnPerAmount) : 0;

  const downPayment = isFinanced ? roundMoney(Math.min(total, Math.max(0, input.downPayment))) : 0;
  const financedAmount = isFinanced ? roundMoney(Math.max(0, total - downPayment)) : 0;
  const interestAmount =
    input.saleType === 'credito' ? roundMoney(financedAmount * (Math.max(0, input.interestRate) / 100)) : 0;
  const totalWithInterest = roundMoney(financedAmount + interestAmount);

  let amountPaid = 0;
  let changeGiven = 0;
  let breakdownCash = 0;
  let breakdownCard = 0;
  let breakdownTransfer = 0;
  let breakdownVoucher = 0;

  if (input.saleType === 'contado') {
    if (input.paymentMethod === 'efectivo') {
      const tendered = roundMoney(Math.max(total, input.cashPaid));
      amountPaid = total;
      changeGiven = roundMoney(Math.max(0, tendered - total));
      breakdownCash = total;
    } else if (input.paymentMethod === 'tarjeta') {
      amountPaid = total;
      breakdownCard = total;
    } else if (input.paymentMethod === 'transferencia') {
      amountPaid = total;
      breakdownTransfer = total;
    } else if (input.paymentMethod === 'vales') {
      amountPaid = total;
      breakdownVoucher = total;
    } else if (input.paymentMethod === 'mixto') {
      breakdownCash = roundMoney(Math.max(0, input.cashPaid));
      breakdownCard = roundMoney(Math.max(0, input.cardPaid));
      breakdownTransfer = roundMoney(Math.max(0, input.transferPaid));
      breakdownVoucher = roundMoney(Math.max(0, input.voucherPaid ?? 0));
      const sum = roundMoney(breakdownCash + breakdownCard + breakdownTransfer + breakdownVoucher);
      amountPaid = Math.min(total, sum);
      changeGiven = roundMoney(Math.max(0, sum - total));
      if (changeGiven > 0 && breakdownCash >= changeGiven) {
        breakdownCash = roundMoney(breakdownCash - changeGiven);
      }
    }
  } else if (isFinanced) {
    amountPaid = downPayment;
    if (input.paymentMethod === 'tarjeta') {
      breakdownCard = downPayment;
    } else if (input.paymentMethod === 'transferencia') {
      breakdownTransfer = downPayment;
    } else if (input.paymentMethod === 'vales') {
      breakdownVoucher = downPayment;
    } else {
      breakdownCash = downPayment;
    }
  }

  const balanceDue = isFinanced ? totalWithInterest : isQuote ? 0 : roundMoney(Math.max(0, total - amountPaid));
  const itemsSummary = safeStr(
    input.items.map((it) => `${it.qty}x ${it.product.name}`).join(', '),
    400,
  );
  const itemCount = input.items.reduce((acc, it) => acc + Math.max(0.01, Number(it.qty) || 1), 0);
  const customerName = safeStr(input.customer?.name || 'Público general', 140) || 'Público general';
  const status = isQuote ? 'pendiente' : isFinanced && balanceDue > 0 ? 'pendiente' : 'completada';

  const rawPaymentMethod = isFinanced && downPayment === 0 ? 'credito' : input.paymentMethod;
  const safePaymentMethod: PaymentMethod =
    rawPaymentMethod === 'efectivo' ||
    rawPaymentMethod === 'tarjeta' ||
    rawPaymentMethod === 'transferencia' ||
    rawPaymentMethod === 'vales' ||
    rawPaymentMethod === 'mixto' ||
    rawPaymentMethod === 'credito'
      ? rawPaymentMethod
      : 'efectivo';

  const saleDoc: Omit<Sale, 'id'> = {
    ownerId: storeId,
    folio,
    saleType: input.saleType,
    customerId: safeStr(input.customer?.id, 128),
    customerName,
    subtotal: Math.max(0, roundMoney(subtotal)),
    discount: Math.max(0, roundMoney(totalDiscount)),
    tax: Math.max(0, roundMoney(tax)),
    total: Math.max(0, roundMoney(total)),
    downPayment: Math.max(0, roundMoney(downPayment)),
    amountPaid: Math.max(0, roundMoney(amountPaid)),
    changeGiven: Math.max(0, roundMoney(changeGiven)),
    balanceDue: Math.max(0, roundMoney(balanceDue)),
    paymentMethod: safePaymentMethod,
    paymentBreakdownCash: Math.max(0, roundMoney(breakdownCash)),
    paymentBreakdownCard: Math.max(0, roundMoney(breakdownCard)),
    paymentBreakdownTransfer: Math.max(0, roundMoney(breakdownTransfer)),
    paymentBreakdownVoucher: Math.max(0, roundMoney(breakdownVoucher)),
    pointsRedeemed: Math.max(0, Math.round(pointsRedeemed || 0)),
    pointsEarned: Math.max(0, Math.round(pointsEarned || 0)),
    itemCount: Math.max(1, itemCount),
    itemsSummary: itemsSummary || 'Artículos varios',
    status,
    cashSessionId: safeStr(input.activeCashSession?.id, 128),
    ...currentBranchFields(),
    notes: safeStr(input.notes, 300),
    userId: actor.uid,
    userName: formatAttendedByName(actor.name),
  };

  const saleItems: SaleItem[] = input.items.map((it) => {
    const qty = Math.max(0.01, Number(it.qty) || 1);
    const unitPrice = Math.max(0, roundMoney(it.unitPrice));
    const costPrice = Math.max(0, roundMoney(it.product.costPrice));
    const discount = Math.max(0, roundMoney(it.discount));
    return {
      productId: safeStr(it.product.id, 128),
      productName: safeStr(it.product.name, 140) || 'Producto',
      sku: safeStr(it.product.sku, 64),
      category: safeStr(it.product.category, 40) as Product['category'],
      unit: safeStr(it.product.unit, 24) as Product['unit'],
      qty,
      unitPrice,
      costPrice,
      discount,
      total: Math.max(0, roundMoney(Math.max(0, qty * unitPrice - discount))),
      serialNumber: safeStr(it.serialNumber, 80),
      variant: safeStr(it.variant, 80),
    };
  });

  let createdReceivable: Receivable | undefined;
  const path = `stores/${storeId}/sales/${saleId}`;

  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'stores', storeId, 'sales', saleId), {
      ...saleDoc,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const item of saleItems) {
      batch.set(doc(db, 'stores', storeId, 'sales', saleId, 'items', makeId('item')), {
        ownerId: storeId,
        ...item,
      });
    }

    // Deduct stock (or reserve for layaway/apartado) & Kardex only for non-quotes
    if (!isQuote) {
      const prodState = new Map<string, Product>();
      for (const it of input.items) {
        const curProd = prodState.get(it.product.id) ?? it.product;
        const prevBranchStock = getProductStockForBranch(curProd, activeBranchOverride.id);
        const unitCost = Math.max(0, roundMoney(curProd.costPrice));
        if (input.saleType === 'apartado') {
          const nextReserved = roundMoney((Number(curProd.reservedStock) || 0) + it.qty);
          prodState.set(it.product.id, { ...curProd, reservedStock: nextReserved });
          batch.update(doc(db, 'stores', storeId, 'products', it.product.id), {
            reservedStock: nextReserved,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
            ownerId: storeId,
            productId: it.product.id,
            productName: safeStr(it.product.name, 140),
            type: 'ajuste' as MoveType,
            qty: 0,
            previousStock: prevBranchStock,
            newStock: prevBranchStock,
            unitCost,
            totalCost: 0,
            reason: safeStr(`Apartado reservado ${folio} (${it.qty} u.)`, 200),
            referenceId: saleId,
            ...currentBranchFields(),
            userId: actor.uid,
            userName: actor.name,
            createdAt: serverTimestamp(),
          });
        } else {
          const newBranchStock = Math.max(0, roundMoney(prevBranchStock - it.qty));
          const branchWrite = buildBranchStockWrite(curProd, activeBranchOverride.id, newBranchStock);
          const productUpdate: Record<string, unknown> = {
            stock: branchWrite.stock,
            branchStocksJson: branchWrite.branchStocksJson,
            updatedAt: serverTimestamp(),
          };
          let updatedProd: Product = { ...curProd, ...branchWrite };
          const reasonParts = [`Venta ${folio}`];

          // Structured clothing variant stock deduction
          const trimmedVariant = (it.variant ?? '').trim();
          if (trimmedVariant) {
            const curVariants = parseProductVariants(curProd.variantsJson);
            if (curVariants.length > 0) {
              const vLower = trimmedVariant.toLowerCase();
              const vIdx = curVariants.findIndex(
                (v) => formatVariantLabel(v).toLowerCase() === vLower || (v.sku && v.sku.toLowerCase() === vLower),
              );
              if (vIdx >= 0) {
                curVariants[vIdx] = {
                  ...curVariants[vIdx],
                  stock: Math.max(0, roundMoney(curVariants[vIdx].stock - it.qty)),
                };
                const nextVariantsJson = serializeProductVariants(curVariants);
                const nextSummary = buildVariantSummary(curVariants);
                productUpdate.variantsJson = nextVariantsJson;
                productUpdate.variantSummary = nextSummary;
                updatedProd = { ...updatedProd, variantsJson: nextVariantsJson, variantSummary: nextSummary };
              }
            }
            reasonParts.push(`Var: ${trimmedVariant}`);
          }

          // Remove sold serial number from availableSerialsJson
          const trimmedSerial = (it.serialNumber ?? '').trim();
          if (trimmedSerial) {
            const curSerials = parseAvailableSerials(curProd.availableSerialsJson);
            if (curSerials.length > 0) {
              const sLower = trimmedSerial.toLowerCase();
              const nextSerials = curSerials.filter((s) => s.toLowerCase() !== sLower);
              if (nextSerials.length !== curSerials.length) {
                const nextSerialsJson = serializeAvailableSerials(nextSerials);
                productUpdate.availableSerialsJson = nextSerialsJson;
                updatedProd = { ...updatedProd, availableSerialsJson: nextSerialsJson };
              }
            }
            reasonParts.push(`Serie: ${trimmedSerial}`);
          }

          prodState.set(it.product.id, updatedProd);
          batch.update(doc(db, 'stores', storeId, 'products', it.product.id), productUpdate);
          batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
            ownerId: storeId,
            productId: it.product.id,
            productName: safeStr(it.product.name, 140),
            type: 'venta' as MoveType,
            qty: -it.qty,
            previousStock: prevBranchStock,
            newStock: newBranchStock,
            unitCost,
            totalCost: roundMoney(-it.qty * unitCost),
            reason: safeStr(reasonParts.join(' · '), 200),
            referenceId: saleId,
            ...currentBranchFields(),
            userId: actor.uid,
            userName: actor.name,
            createdAt: serverTimestamp(),
          });
        }
      }
    }

    // Create Receivable (CxC) for credit / apartado
    if (isFinanced && input.customer && totalWithInterest > 0) {
      const recId = makeId('cxc');
      const count = Math.max(1, Math.round(input.installmentCount));
      const nextDue = input.firstDueDate || addFrequencyISO(todayISO(), input.frequency, 1);
      const finalDue = addFrequencyISO(nextDue, input.frequency, Math.max(0, count - 1));
      const kind: ReceivableKind =
        input.receivableKind ?? (input.saleType === 'apartado' ? 'apartado' : 'credito');
      const recData: Omit<Receivable, 'id'> = {
        ownerId: storeId,
        saleId,
        folio,
        customerId: input.customer.id,
        customerName: safeStr(input.customer.name, 140),
        customerPhone: safeStr(input.customer.phone, 40),
        kind,
        originalAmount: total,
        downPayment,
        financedAmount,
        interestRate: input.saleType === 'credito' ? Math.max(0, input.interestRate) : 0,
        totalWithInterest,
        paidAmount: 0,
        balanceDue: totalWithInterest,
        installmentCount: count,
        paidInstallments: 0,
        installmentAmount: roundMoney(totalWithInterest / count),
        frequency: input.frequency,
        nextDueDate: nextDue,
        dueDate: finalDue,
        status: 'corriente',
        lateFeeAmount: 0,
        ...(kind === 'apartado' ? { merchandiseStatus: 'retenida' as const, stockReserved: true } : {}),
        notes: safeStr(input.notes || itemsSummary, 300),
      };
      batch.set(doc(db, 'stores', storeId, 'receivables', recId), {
        ...recData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      createdReceivable = { id: recId, ...recData };

      batch.update(doc(db, 'stores', storeId, 'customers', input.customer.id), {
        creditBalance: roundMoney(input.customer.creditBalance + totalWithInterest),
        points: Math.max(0, Math.round(input.customer.points - pointsRedeemed + pointsEarned)),
        updatedAt: serverTimestamp(),
      });
    } else if (input.customer && !isQuote) {
      batch.update(doc(db, 'stores', storeId, 'customers', input.customer.id), {
        points: Math.max(0, Math.round(input.customer.points - pointsRedeemed + pointsEarned)),
        updatedAt: serverTimestamp(),
      });
    }

    // Delivery record if requested
    if (input.createDelivery && !isQuote) {
      batch.set(doc(db, 'stores', storeId, 'deliveries', makeId('del')), {
        ownerId: storeId,
        saleId,
        folio,
        customerId: input.customer?.id ?? '',
        customerName,
        customerPhone: safeStr(input.customer?.phone, 40),
        address: safeStr(input.deliveryAddress || input.customer?.address || 'Por confirmar', 240),
        itemsSummary: safeStr(itemsSummary, 300),
        scheduledDate: input.deliveryDate || todayISO(),
        driverName: '',
        deliveryFee,
        status: 'pendiente' as DeliveryStatus,
        notes: safeStr(input.notes, 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // Update active cash session
    if (input.activeCashSession && !isQuote) {
      const s = input.activeCashSession;
      const cashSales = roundMoney(s.cashSales + (input.saleType === 'contado' ? breakdownCash : 0));
      const cardSales = roundMoney(s.cardSales + breakdownCard);
      const transferSales = roundMoney(s.transferSales + breakdownTransfer);
      const voucherSales = roundMoney((s.voucherSales ?? 0) + breakdownVoucher);
      const creditDownPayments = roundMoney(s.creditDownPayments + (isFinanced ? breakdownCash : 0));
      const expectedCash = roundMoney(
        s.openingFund +
          cashSales +
          creditDownPayments +
          s.receivableCollectionsCash +
          s.cashIn -
          s.payablePaymentsCash -
          s.cashOut,
      );
      batch.update(doc(db, 'stores', storeId, 'cashSessions', s.id), {
        cashSales,
        cardSales,
        transferSales,
        voucherSales,
        creditDownPayments,
        expectedCash,
        updatedAt: serverTimestamp(),
      });
    }

    addAuditToBatch(
      batch,
      storeId,
      `venta_${input.saleType}`,
      'sale',
      saleId,
      `${folio} · ${customerName} · $${total.toFixed(2)}`,
    );

    await batch.commit();

    try {
      if (useBranchFolio && persistedBranch) {
        await updateDoc(doc(db, 'stores', storeId, 'branches', persistedBranch.id), {
          nextFolio: folioSeq + 1,
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(doc(db, 'stores', storeId), {
          nextFolio: folioSeq + 1,
          ...(actor.uid === storeId && !input.store.name ? { name: 'Mi Tienda' } : {}),
          ...(actor.uid === storeId && !input.store.currency ? { currency: 'MXN' } : {}),
          ...(actor.uid === storeId && typeof input.store.taxRate !== 'number' ? { taxRate: 16 } : {}),
          ...(actor.uid === storeId && !input.store.appVersion ? { appVersion: APP_VERSION } : {}),
          ...(actor.uid === storeId && typeof input.store.seeded !== 'boolean' ? { seeded: false } : {}),
          updatedAt: serverTimestamp(),
        });
      }
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.removeItem(localFolioKey);
        }
      } catch {
        // Ignore storage restriction
      }
    } catch (folioErr) {
      console.warn('No se pudo actualizar el contador de folio en tienda/sucursal:', folioErr);
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(localFolioKey, String(folioSeq + 1));
        }
      } catch {
        // Ignore storage restriction
      }
    }

    return {
      sale: { id: saleId, ...saleDoc, createdAt: new Date().toISOString() },
      saleItems,
      receivable: createdReceivable,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function getSaleItems(storeId: string, saleId: string): Promise<SaleItem[]> {
  try {
    const q = query(
      collection(db, 'stores', storeId, 'sales', saleId, 'items'),
      where('ownerId', '==', storeId),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SaleItem, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `stores/${storeId}/sales/${saleId}/items`);
  }
}

export interface IssueInvoiceInput {
  sale: Sale;
  customer?: Customer;
  invoiceFolio?: string;
  fiscalName: string;
  rfc: string;
  taxRegime: string;
  cfdiUse: string;
  postalCode?: string;
  address?: string;
  notes?: string;
  saveToCustomer?: boolean;
}

export function formatInvoiceFolio(series?: string, nextSeq?: number): string {
  const cleanSeries = (series || 'FAC').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'FAC';
  const seq = Math.max(1, Math.round(Number(nextSeq) || 1));
  return `${cleanSeries}-${String(seq).padStart(4, '0')}`;
}

export async function issueSaleInvoice(storeId: string, input: IssueInvoiceInput): Promise<Sale> {
  const { sale } = input;
  if (sale.saleType === 'cotizacion') {
    throw new Error('Las cotizaciones no se facturan directamente; primero cóbrala en Caja POS.');
  }
  if (sale.status === 'cancelada') {
    throw new Error('No es posible emitir factura de una venta cancelada.');
  }
  const actor = currentActor();
  const cleanName = formatAttendedByName(actor.name);
  const isUpdateExisting = sale.invoiceStatus === 'emitida' && Boolean(sale.invoiceFolio?.trim());
  const invoiceRfc = safeStr(input.rfc.trim().toUpperCase(), 24) || 'XAXX010101000';
  const invoiceFiscalName = safeStr(input.fiscalName.trim(), 160) || sale.customerName;
  const invoiceTaxRegime = safeStr(input.taxRegime.trim(), 120) || '616 - Sin obligaciones fiscales';
  const invoiceCfdiUse = safeStr(input.cfdiUse.trim(), 120) || 'G03 - Gastos en general';
  const invoicePostalCode = safeStr(input.postalCode?.trim() || '', 16);
  const invoiceAddress = safeStr(input.address?.trim() || '', 240);
  const invoiceNotes = safeStr(input.notes?.trim() || '', 300);
  const invoicedAt = sale.invoicedAt || new Date().toISOString();

  try {
    const storeRef = doc(db, 'stores', storeId);
    const saleRef = doc(db, 'stores', storeId, 'sales', sale.id);

    const assignedFolio = await runTransaction(db, async (tx) => {
      let finalFolio = sale.invoiceFolio?.trim() || '';
      if (!isUpdateExisting) {
        const storeSnap = await tx.get(storeRef);
        const storeData = storeSnap.exists() ? (storeSnap.data() as Partial<StoreConfig>) : {};
        const series = storeData.invoiceSeries || 'FAC';
        const seq = Math.max(1, Math.round(Number(storeData.invoiceNextFolio) || 1));
        finalFolio = formatInvoiceFolio(series, seq);
        tx.update(storeRef, {
          invoiceNextFolio: seq + 1,
          updatedAt: serverTimestamp(),
        });
      } else if (!finalFolio) {
        finalFolio = safeStr(input.invoiceFolio?.trim() || `FAC-${sale.folio}`, 40) || `FAC-${sale.folio}`;
      }

      const updateFields = {
        invoiceStatus: 'emitida' as const,
        invoiceFolio: finalFolio,
        invoicedAt,
        invoicedBy: cleanName,
        invoiceRfc,
        invoiceFiscalName,
        invoiceTaxRegime,
        invoiceCfdiUse,
        invoicePostalCode,
        invoiceAddress,
        invoiceNotes,
      };

      tx.update(saleRef, {
        ...updateFields,
        updatedAt: serverTimestamp(),
      });

      if (input.saveToCustomer && input.customer) {
        tx.update(doc(db, 'stores', storeId, 'customers', input.customer.id), {
          rfcOrId: invoiceRfc,
          taxRegime: invoiceTaxRegime,
          cfdiUse: invoiceCfdiUse,
          ...(invoiceAddress ? { address: invoiceAddress } : {}),
          updatedAt: serverTimestamp(),
        });
      }

      const auditRef = doc(db, 'stores', storeId, 'auditLogs', makeId('log'));
      tx.set(auditRef, {
        ownerId: storeId,
        action: isUpdateExisting ? 'actualizar_factura' : 'emitir_factura',
        entityType: 'sale',
        entityId: sale.id,
        summary: safeStr(
          `${isUpdateExisting ? 'Actualización de factura' : 'Factura emitida'} ${finalFolio} para ticket ${sale.folio} · ${invoiceFiscalName} (${invoiceRfc})`,
          300,
        ),
        category: 'operacion' as AuditCategory,
        branchName: safeStr(activeBranchOverride.name, 100),
        beforeValue: isUpdateExisting ? sale.invoiceFolio || 'emitida' : 'sin facturar',
        afterValue: `${finalFolio} · ${invoiceRfc}`,
        userId: actor.uid,
        userName: actor.name,
        createdAt: serverTimestamp(),
      });

      return finalFolio;
    });

    return {
      ...sale,
      invoiceStatus: 'emitida',
      invoiceFolio: assignedFolio,
      invoicedAt,
      invoicedBy: cleanName,
      invoiceRfc,
      invoiceFiscalName,
      invoiceTaxRegime,
      invoiceCfdiUse,
      invoicePostalCode,
      invoiceAddress,
      invoiceNotes,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/sales/${sale.id}`);
  }
}

// RECEIVABLES (CxC)
export async function createManualReceivable(
  storeId: string,
  customer: Customer,
  input: {
    kind: ReceivableKind;
    concept: string;
    originalAmount: number;
    downPayment: number;
    interestRate: number;
    installmentCount: number;
    frequency: PayFrequency;
    firstDueDate: string;
  },
): Promise<string> {
  const id = makeId('cxc');
  const folio = `CXC-${Date.now().toString().slice(-5)}`;
  const financed = roundMoney(Math.max(0, input.originalAmount - input.downPayment));
  const totalWithInterest = roundMoney(financed + financed * (Math.max(0, input.interestRate) / 100));
  const count = Math.max(1, Math.round(input.installmentCount));
  const nextDue = input.firstDueDate || addFrequencyISO(todayISO(), input.frequency, 1);
  const dueDate = addFrequencyISO(nextDue, input.frequency, Math.max(0, count - 1));
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'stores', storeId, 'receivables', id), {
      ownerId: storeId,
      saleId: '',
      folio,
      customerId: customer.id,
      customerName: safeStr(customer.name, 140),
      customerPhone: safeStr(customer.phone, 40),
      kind: input.kind,
      originalAmount: roundMoney(input.originalAmount),
      downPayment: roundMoney(input.downPayment),
      financedAmount: financed,
      interestRate: Math.max(0, input.interestRate),
      totalWithInterest,
      paidAmount: 0,
      balanceDue: totalWithInterest,
      installmentCount: count,
      paidInstallments: 0,
      installmentAmount: roundMoney(totalWithInterest / count),
      frequency: input.frequency,
      nextDueDate: nextDue,
      dueDate,
      status: 'corriente',
      lateFeeAmount: 0,
      ...(input.kind === 'apartado' ? { merchandiseStatus: 'retenida' as const } : {}),
      notes: safeStr(input.concept, 300),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'stores', storeId, 'customers', customer.id), {
      creditBalance: roundMoney(customer.creditBalance + totalWithInterest),
      updatedAt: serverTimestamp(),
    });
    addAuditToBatch(batch, storeId, 'crear_cxc', 'receivable', id, `${folio} · ${customer.name} · $${totalWithInterest.toFixed(2)}`);
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/receivables/${id}`);
  }
}

export async function recordReceivablePayment(
  storeId: string,
  receivable: Receivable,
  customer: Customer | undefined,
  amount: number,
  method: SimplePaymentMethod,
  notes: string,
  activeCashSession: CashSession | null,
  lateFeeAdded = 0,
): Promise<void> {
  const actor = currentActor();
  if (method === 'efectivo' && !activeCashSession) {
    throw new Error('La caja está cerrada. Abre un turno antes de registrar abonos en efectivo.');
  }
  const lateFee = roundMoney(Math.max(0, lateFeeAdded));
  const updatedTotal = roundMoney(receivable.totalWithInterest + lateFee);
  const maxPayable = roundMoney(receivable.balanceDue + lateFee);
  const applied = roundMoney(Math.min(maxPayable, Math.max(0, amount)));
  if (applied <= 0) return;
  const newPaid = roundMoney(receivable.paidAmount + applied);
  const newBalance = roundMoney(Math.max(0, updatedTotal - newPaid));
  const newInstallments = receivable.installmentAmount > 0
    ? Math.min(receivable.installmentCount, Math.floor(newPaid / receivable.installmentAmount + 0.01))
    : receivable.paidInstallments;
  const nextStatus = newBalance <= 0.01 ? 'liquidada' : receivable.status === 'vencida' ? 'corriente' : receivable.status;
  const nextDue = newBalance <= 0.01 ? receivable.nextDueDate : addFrequencyISO(receivable.nextDueDate, receivable.frequency, newInstallments > receivable.paidInstallments ? 1 : 0);
  const newLateFeeAmount = roundMoney((receivable.lateFeeAmount ?? 0) + lateFee);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', storeId, 'receivables', receivable.id), {
      totalWithInterest: updatedTotal,
      paidAmount: newPaid,
      balanceDue: newBalance,
      paidInstallments: newInstallments,
      nextDueDate: nextDue,
      status: nextStatus,
      lateFeeAmount: newLateFeeAmount,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'stores', storeId, 'receivables', receivable.id, 'payments', makeId('abono')), {
      ownerId: storeId,
      receivableId: receivable.id,
      amount: applied,
      lateFeeAdded: lateFee,
      method,
      previousBalance: receivable.balanceDue,
      newBalance,
      cashSessionId: activeCashSession?.id ?? '',
      notes: safeStr(
        lateFee > 0
          ? `${notes ? `${notes} · ` : ''}Incluye mora $${lateFee.toFixed(2)}`
          : notes,
        240,
      ),
      userId: actor.uid,
      userName: actor.name,
      createdAt: serverTimestamp(),
    });
    if (customer) {
      batch.update(doc(db, 'stores', storeId, 'customers', customer.id), {
        creditBalance: roundMoney(Math.max(0, customer.creditBalance + lateFee - applied)),
        updatedAt: serverTimestamp(),
      });
    }
    if (activeCashSession && method === 'efectivo') {
      const receivableCollectionsCash = roundMoney(activeCashSession.receivableCollectionsCash + applied);
      const expectedCash = roundMoney(
        activeCashSession.openingFund +
          activeCashSession.cashSales +
          activeCashSession.creditDownPayments +
          receivableCollectionsCash +
          activeCashSession.cashIn -
          activeCashSession.payablePaymentsCash -
          activeCashSession.cashOut,
      );
      batch.update(doc(db, 'stores', storeId, 'cashSessions', activeCashSession.id), {
        receivableCollectionsCash,
        expectedCash,
        updatedAt: serverTimestamp(),
      });
    }
    addAuditToBatch(
      batch,
      storeId,
      'abono_cxc',
      'receivable',
      receivable.id,
      `Abono $${applied.toFixed(2)} (${method})${lateFee > 0 ? ` + mora $${lateFee.toFixed(2)}` : ''} a ${receivable.folio} - ${receivable.customerName}`,
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/receivables/${receivable.id}`);
  }
}

export interface MultiPaymentAllocationInput {
  receivable: Receivable;
  amount: number;
  lateFeeAdded?: number;
}

export interface MultiPaymentReceiptAllocation {
  receivableId: string;
  folio: string;
  kind: ReceivableKind;
  previousBalance: number;
  lateFeeAdded: number;
  amountApplied: number;
  newBalance: number;
  settled: boolean;
  nextDueDate: string;
}

export interface MultiPaymentReceiptResult {
  receiptFolio: string;
  customerId: string;
  customerName: string;
  customerPhone?: string;
  totalApplied: number;
  totalLateFee: number;
  previousCustomerBalance: number;
  newCustomerBalance: number;
  method: SimplePaymentMethod;
  cashReceived: number;
  changeGiven: number;
  reference: string;
  notes: string;
  cashierName: string;
  createdAtIso: string;
  allocations: MultiPaymentReceiptAllocation[];
}

export async function recordMultiReceivablePayment(
  storeId: string,
  customer: Customer,
  allocationsInput: MultiPaymentAllocationInput[],
  method: SimplePaymentMethod,
  notes: string,
  activeCashSession: CashSession | null,
  options?: {
    cashReceived?: number;
    reference?: string;
  },
): Promise<MultiPaymentReceiptResult> {
  const actor = currentActor();
  if (method === 'efectivo' && !activeCashSession) {
    throw new Error('La caja está cerrada. Abre un turno antes de registrar abonos en efectivo.');
  }

  const receiptCode = `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 4)}`.toUpperCase();
  const receiptFolio = `AB-${receiptCode}`;
  const cleanRef = safeStr(options?.reference, 60);
  const cleanNotes = safeStr(notes, 140);

  const computed: Array<{
    receivable: Receivable;
    updatedTotal: number;
    applied: number;
    lateFee: number;
    newPaid: number;
    newBalance: number;
    newInstallments: number;
    nextStatus: Receivable['status'];
    nextDue: string;
    newLateFeeAmount: number;
  }> = [];

  for (const item of allocationsInput) {
    const r = item.receivable;
    const lateFee = roundMoney(Math.max(0, item.lateFeeAdded ?? 0));
    const updatedTotal = roundMoney(r.totalWithInterest + lateFee);
    const maxPayable = roundMoney(r.balanceDue + lateFee);
    const applied = roundMoney(Math.min(maxPayable, Math.max(0, item.amount)));
    if (applied <= 0) continue;

    const newPaid = roundMoney(r.paidAmount + applied);
    const newBalance = roundMoney(Math.max(0, updatedTotal - newPaid));
    const newInstallments = r.installmentAmount > 0
      ? Math.min(r.installmentCount, Math.floor(newPaid / r.installmentAmount + 0.01))
      : r.paidInstallments;
    const nextStatus: Receivable['status'] =
      newBalance <= 0.01 ? 'liquidada' : r.status === 'vencida' ? 'corriente' : r.status;
    const nextDue =
      newBalance <= 0.01
        ? r.nextDueDate
        : addFrequencyISO(r.nextDueDate, r.frequency, newInstallments > r.paidInstallments ? 1 : 0);
    const newLateFeeAmount = roundMoney((r.lateFeeAmount ?? 0) + lateFee);

    computed.push({
      receivable: r,
      updatedTotal,
      applied,
      lateFee,
      newPaid,
      newBalance,
      newInstallments,
      nextStatus,
      nextDue,
      newLateFeeAmount,
    });
  }

  if (computed.length === 0) {
    throw new Error('Ingresa un monto mayor a $0.00 para registrar el abono.');
  }

  const totalApplied = roundMoney(computed.reduce((acc, c) => acc + c.applied, 0));
  const totalLateFee = roundMoney(computed.reduce((acc, c) => acc + c.lateFee, 0));
  const cashReceived =
    method === 'efectivo'
      ? roundMoney(Math.max(totalApplied, Number(options?.cashReceived) || totalApplied))
      : totalApplied;
  const changeGiven = method === 'efectivo' ? roundMoney(Math.max(0, cashReceived - totalApplied)) : 0;

  const previousCustomerBalance = roundMoney(Math.max(0, customer.creditBalance));
  const newCustomerBalance = roundMoney(Math.max(0, previousCustomerBalance + totalLateFee - totalApplied));

  try {
    const batch = writeBatch(db);

    for (const c of computed) {
      const r = c.receivable;
      const noteParts: string[] = [`Recibo ${receiptFolio}`];
      if (cleanRef) noteParts.push(`Ref: ${cleanRef}`);
      if (cleanNotes) noteParts.push(cleanNotes);
      if (c.lateFee > 0) noteParts.push(`Incluye mora $${c.lateFee.toFixed(2)}`);

      batch.update(doc(db, 'stores', storeId, 'receivables', r.id), {
        totalWithInterest: c.updatedTotal,
        paidAmount: c.newPaid,
        balanceDue: c.newBalance,
        paidInstallments: c.newInstallments,
        nextDueDate: c.nextDue,
        status: c.nextStatus,
        lateFeeAmount: c.newLateFeeAmount,
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'stores', storeId, 'receivables', r.id, 'payments', makeId('abono')), {
        ownerId: storeId,
        receivableId: r.id,
        amount: c.applied,
        lateFeeAdded: c.lateFee,
        method,
        previousBalance: r.balanceDue,
        newBalance: c.newBalance,
        cashSessionId: activeCashSession?.id ?? '',
        notes: safeStr(noteParts.join(' · '), 240),
        userId: actor.uid,
        userName: actor.name,
        createdAt: serverTimestamp(),
      });
    }

    batch.update(doc(db, 'stores', storeId, 'customers', customer.id), {
      creditBalance: newCustomerBalance,
      updatedAt: serverTimestamp(),
    });

    if (activeCashSession && method === 'efectivo') {
      const receivableCollectionsCash = roundMoney(activeCashSession.receivableCollectionsCash + totalApplied);
      const expectedCash = roundMoney(
        activeCashSession.openingFund +
          activeCashSession.cashSales +
          activeCashSession.creditDownPayments +
          receivableCollectionsCash +
          activeCashSession.cashIn -
          activeCashSession.payablePaymentsCash -
          activeCashSession.cashOut,
      );
      batch.update(doc(db, 'stores', storeId, 'cashSessions', activeCashSession.id), {
        receivableCollectionsCash,
        expectedCash,
        updatedAt: serverTimestamp(),
      });
    }

    const foliosLabel = computed.map((c) => c.receivable.folio).join(', ');
    addAuditToBatch(
      batch,
      storeId,
      'abono_cxc',
      'customer',
      customer.id,
      `Abono ${receiptFolio} por $${totalApplied.toFixed(2)} (${method})${totalLateFee > 0 ? ` + mora $${totalLateFee.toFixed(2)}` : ''}${cleanRef ? ` [Ref: ${cleanRef}]` : ''} a [${foliosLabel}] - ${customer.name}`,
    );

    await batch.commit();

    return {
      receiptFolio,
      customerId: customer.id,
      customerName: customer.name,
      customerPhone: customer.phone || undefined,
      totalApplied,
      totalLateFee,
      previousCustomerBalance,
      newCustomerBalance,
      method,
      cashReceived,
      changeGiven,
      reference: cleanRef,
      notes: cleanNotes,
      cashierName: actor.name,
      createdAtIso: new Date().toISOString(),
      allocations: computed.map((c) => ({
        receivableId: c.receivable.id,
        folio: c.receivable.folio,
        kind: c.receivable.kind,
        previousBalance: c.receivable.balanceDue,
        lateFeeAdded: c.lateFee,
        amountApplied: c.applied,
        newBalance: c.newBalance,
        settled: c.newBalance <= 0.01,
        nextDueDate: c.nextDue,
      })),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/customers/${customer.id}/multiAbono`);
    throw err;
  }
}

export async function waiveReceivableLateFee(
  storeId: string,
  receivable: Receivable,
  customer: Customer | undefined,
  reason = '',
): Promise<number> {
  const waived = roundMoney(Math.max(0, receivable.lateFeeAmount ?? 0));
  if (waived <= 0) return 0;
  const newTotal = roundMoney(Math.max(receivable.paidAmount, receivable.totalWithInterest - waived));
  const newBalance = roundMoney(Math.max(0, newTotal - receivable.paidAmount));
  const nextStatus = newBalance <= 0.01 ? 'liquidada' : receivable.status;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', storeId, 'receivables', receivable.id), {
      totalWithInterest: newTotal,
      balanceDue: newBalance,
      lateFeeAmount: 0,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    if (customer) {
      batch.update(doc(db, 'stores', storeId, 'customers', customer.id), {
        creditBalance: roundMoney(Math.max(0, customer.creditBalance - waived)),
        updatedAt: serverTimestamp(),
      });
    }
    addAuditToBatch(
      batch,
      storeId,
      'condonar_mora',
      'receivable',
      receivable.id,
      `Mora condonada en ${receivable.folio} (${receivable.customerName}): -$${waived.toFixed(2)}${reason.trim() ? ` · ${safeStr(reason, 120)}` : ''}`,
      {
        category: 'autorizacion',
        beforeValue: `Saldo $${receivable.balanceDue.toFixed(2)} (Mora $${waived.toFixed(2)})`,
        afterValue: `Saldo $${newBalance.toFixed(2)} (Mora $0.00)`,
      },
    );
    await batch.commit();
    return waived;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/receivables/${receivable.id}`);
    return 0;
  }
}

export async function markApartadoDelivered(
  storeId: string,
  receivable: Receivable,
  products?: Product[],
): Promise<void> {
  if (receivable.merchandiseStatus === 'entregada' || receivable.merchandiseStatus === 'cancelada') {
    return;
  }
  const actor = currentActor();
  try {
    let saleItems: SaleItem[] = [];
    let targetBranchId = activeBranchOverride.id;
    let targetBranchName = activeBranchOverride.name;
    const prodMap = new Map<string, Product>((products ?? []).map((p) => [p.id, p]));

    if (receivable.stockReserved && receivable.saleId) {
      saleItems = await getSaleItems(storeId, receivable.saleId);
      const saleSnap = await getDoc(doc(db, 'stores', storeId, 'sales', receivable.saleId));
      if (saleSnap.exists()) {
        const sData = saleSnap.data() as Sale;
        if (sData.branchId) targetBranchId = sData.branchId;
        if (sData.branchName) targetBranchName = sData.branchName;
      }
      for (const item of saleItems) {
        if (item.productId && !prodMap.has(item.productId)) {
          const pSnap = await getDoc(doc(db, 'stores', storeId, 'products', item.productId));
          if (pSnap.exists()) {
            prodMap.set(item.productId, { id: pSnap.id, ...(pSnap.data() as Omit<Product, 'id'>) });
          }
        }
      }
    }

    const batch = writeBatch(db);
    if (receivable.stockReserved && saleItems.length > 0) {
      for (const item of saleItems) {
        if (!item.productId) continue;
        const prod = prodMap.get(item.productId);
        if (!prod) continue;
        const qty = Math.max(0, Number(item.qty) || 0);
        if (qty <= 0) continue;
        const prevBranchStock = getProductStockForBranch(prod, targetBranchId);
        const newBranchStock = Math.max(0, roundMoney(prevBranchStock - qty));
        const nextReserved = Math.max(0, roundMoney((Number(prod.reservedStock) || 0) - qty));
        const branchWrite = buildBranchStockWrite(prod, targetBranchId, newBranchStock);
        const unitCost = Math.max(0, roundMoney(prod.costPrice));
        batch.update(doc(db, 'stores', storeId, 'products', prod.id), {
          stock: branchWrite.stock,
          reservedStock: nextReserved,
          branchStocksJson: branchWrite.branchStocksJson,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
          ownerId: storeId,
          productId: prod.id,
          productName: safeStr(prod.name, 140),
          type: 'venta' as MoveType,
          qty: -qty,
          previousStock: prevBranchStock,
          newStock: newBranchStock,
          unitCost,
          totalCost: roundMoney(-qty * unitCost),
          reason: safeStr(`Entrega apartado ${receivable.folio}`, 200),
          referenceId: receivable.saleId || receivable.id,
          branchId: targetBranchId,
          branchName: targetBranchName,
          userId: actor.uid,
          userName: actor.name,
          createdAt: serverTimestamp(),
        });
        prodMap.set(prod.id, { ...prod, ...branchWrite, reservedStock: nextReserved });
      }
    }

    batch.update(doc(db, 'stores', storeId, 'receivables', receivable.id), {
      merchandiseStatus: 'entregada',
      updatedAt: serverTimestamp(),
    });
    addAuditToBatch(
      batch,
      storeId,
      'entrega_apartado',
      'receivable',
      receivable.id,
      `Mercancía entregada del apartado ${receivable.folio} · ${receivable.customerName}`,
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/receivables/${receivable.id}`);
  }
}

export async function cancelApartadoWithPolicy(
  storeId: string,
  receivable: Receivable,
  customer: Customer | undefined,
  input: {
    penaltyAmount: number;
    refundMethod: 'nota_credito' | 'efectivo' | 'ninguno';
    reason?: string;
    activeCashSession: CashSession | null;
    products?: Product[];
  },
): Promise<void> {
  if (receivable.merchandiseStatus === 'cancelada' || receivable.merchandiseStatus === 'entregada') {
    throw new Error('Este apartado ya fue entregado o cancelado.');
  }
  const actor = currentActor();
  const totalDeposited = roundMoney(receivable.downPayment + receivable.paidAmount);
  const penalty = roundMoney(Math.min(totalDeposited, Math.max(0, input.penaltyAmount)));
  const refundAmount = roundMoney(Math.max(0, totalDeposited - penalty));

  if (input.refundMethod === 'efectivo' && refundAmount > 0 && !input.activeCashSession) {
    throw new Error('La caja está cerrada. Abre un turno para devolver el saldo del apartado en efectivo.');
  }

  try {
    let saleItems: SaleItem[] = [];
    let targetBranchId = activeBranchOverride.id;
    let targetBranchName = activeBranchOverride.name;
    const prodMap = new Map<string, Product>((input.products ?? []).map((p) => [p.id, p]));

    if (receivable.stockReserved && receivable.saleId) {
      saleItems = await getSaleItems(storeId, receivable.saleId);
      const saleSnap = await getDoc(doc(db, 'stores', storeId, 'sales', receivable.saleId));
      if (saleSnap.exists()) {
        const sData = saleSnap.data() as Sale;
        if (sData.branchId) targetBranchId = sData.branchId;
        if (sData.branchName) targetBranchName = sData.branchName;
      }
      for (const item of saleItems) {
        if (item.productId && !prodMap.has(item.productId)) {
          const pSnap = await getDoc(doc(db, 'stores', storeId, 'products', item.productId));
          if (pSnap.exists()) {
            prodMap.set(item.productId, { id: pSnap.id, ...(pSnap.data() as Omit<Product, 'id'>) });
          }
        }
      }
    }

    const batch = writeBatch(db);
    const reasonText = safeStr(input.reason || 'Cancelación de apartado', 160);
    const policySummary =
      input.refundMethod === 'ninguno' || refundAmount <= 0
        ? `Apartado cancelado (retención $${penalty.toFixed(2)})`
        : input.refundMethod === 'nota_credito'
        ? `Apartado cancelado (retención $${penalty.toFixed(2)} · nota crédito $${refundAmount.toFixed(2)})`
        : `Apartado cancelado (retención $${penalty.toFixed(2)} · reembolso $${refundAmount.toFixed(2)})`;

    if (receivable.stockReserved && saleItems.length > 0) {
      for (const item of saleItems) {
        if (!item.productId) continue;
        const prod = prodMap.get(item.productId);
        if (!prod) continue;
        const qty = Math.max(0, Number(item.qty) || 0);
        if (qty <= 0) continue;
        const prevBranchStock = getProductStockForBranch(prod, targetBranchId);
        const nextReserved = Math.max(0, roundMoney((Number(prod.reservedStock) || 0) - qty));
        const unitCost = Math.max(0, roundMoney(prod.costPrice));
        batch.update(doc(db, 'stores', storeId, 'products', prod.id), {
          reservedStock: nextReserved,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
          ownerId: storeId,
          productId: prod.id,
          productName: safeStr(prod.name, 140),
          type: 'ajuste' as MoveType,
          qty: 0,
          previousStock: prevBranchStock,
          newStock: prevBranchStock,
          unitCost,
          totalCost: 0,
          reason: safeStr(`Liberación apartado ${receivable.folio} (${qty} u.)`, 200),
          referenceId: receivable.saleId || receivable.id,
          branchId: targetBranchId,
          branchName: targetBranchName,
          userId: actor.uid,
          userName: actor.name,
          createdAt: serverTimestamp(),
        });
        prodMap.set(prod.id, { ...prod, reservedStock: nextReserved });
      }
    }

    batch.update(doc(db, 'stores', storeId, 'receivables', receivable.id), {
      balanceDue: 0,
      status: 'liquidada',
      merchandiseStatus: 'cancelada',
      notes: safeStr(`${receivable.notes ? `${receivable.notes} · ` : ''}${policySummary}`, 300),
      updatedAt: serverTimestamp(),
    });

    if (customer && receivable.balanceDue > 0) {
      batch.update(doc(db, 'stores', storeId, 'customers', customer.id), {
        creditBalance: roundMoney(Math.max(0, customer.creditBalance - receivable.balanceDue)),
        updatedAt: serverTimestamp(),
      });
    }

    if (input.refundMethod === 'nota_credito' && refundAmount > 0) {
      const retId = makeId('dev');
      const retFolio = `NC-${Date.now().toString().slice(-5)}`;
      batch.set(doc(db, 'stores', storeId, 'returns', retId), {
        ownerId: storeId,
        folio: retFolio,
        saleFolio: receivable.folio,
        customerId: receivable.customerId,
        customerName: safeStr(receivable.customerName, 140),
        productId: '',
        productName: safeStr(`Apartado ${receivable.folio}`, 140),
        qty: 1,
        amount: refundAmount,
        resolution: 'nota_credito',
        reason: safeStr(`${reasonText} (Retención $${penalty.toFixed(2)})`, 240),
        returnToStock: false,
        status: 'activa',
        cashSessionId: '',
        ...currentBranchFields(),
        userId: actor.uid,
        userName: actor.name,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (input.refundMethod === 'efectivo' && refundAmount > 0 && input.activeCashSession) {
      const session = input.activeCashSession;
      if (refundAmount > session.expectedCash + 0.009) {
        throw new Error(
          `El reembolso ($${refundAmount.toFixed(2)}) supera el efectivo disponible en caja ($${session.expectedCash.toFixed(2)}). Usa Nota de crédito.`,
        );
      }
      const movId = makeId('mov');
      batch.set(doc(db, 'stores', storeId, 'cashMovements', movId), {
        ownerId: storeId,
        cashSessionId: session.id,
        type: 'salida',
        category: 'otro',
        amount: refundAmount,
        description: safeStr(`Devolución por cancelación apartado ${receivable.folio}`, 240),
        branchId: session.branchId || activeBranchOverride.id,
        branchName: session.branchName || activeBranchOverride.name,
        userId: actor.uid,
        userName: actor.name,
        createdAt: serverTimestamp(),
      });
      const cashOut = roundMoney(session.cashOut + refundAmount);
      const expectedCash = roundMoney(
        session.openingFund +
          session.cashSales +
          session.creditDownPayments +
          session.receivableCollectionsCash +
          session.cashIn -
          session.payablePaymentsCash -
          cashOut,
      );
      batch.update(doc(db, 'stores', storeId, 'cashSessions', session.id), {
        cashOut,
        expectedCash,
        updatedAt: serverTimestamp(),
      });
    }

    addAuditToBatch(
      batch,
      storeId,
      'cancelar_apartado',
      'receivable',
      receivable.id,
      `${receivable.folio} · ${receivable.customerName} · ${policySummary}`,
    );
    await batch.commit();
  } catch (err) {
    if (err instanceof Error && (err.message.includes('La caja está cerrada') || err.message.includes('supera el efectivo'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/receivables/${receivable.id}`);
  }
}

export async function getReceivablePayments(storeId: string, receivableId: string): Promise<ReceivablePayment[]> {
  try {
    const q = query(
      collection(db, 'stores', storeId, 'receivables', receivableId, 'payments'),
      where('ownerId', '==', storeId),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ReceivablePayment, 'id'>) }))
      .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `stores/${storeId}/receivables/${receivableId}/payments`);
  }
}

// PAYABLES (CxP)
export async function createPayable(
  storeId: string,
  supplier: Supplier,
  input: {
    invoiceNumber: string;
    concept: string;
    originalAmount: number;
    issueDate: string;
    dueDate: string;
    notes?: string;
  },
): Promise<string> {
  const id = makeId('cxp');
  const amount = roundMoney(Math.max(0, input.originalAmount));
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'stores', storeId, 'payables', id), {
      ownerId: storeId,
      supplierId: supplier.id,
      supplierName: safeStr(supplier.name, 140),
      invoiceNumber: safeStr(input.invoiceNumber || `FAC-${Date.now().toString().slice(-5)}`, 64),
      purchaseId: '',
      concept: safeStr(input.concept, 200),
      originalAmount: amount,
      paidAmount: 0,
      balanceDue: amount,
      issueDate: input.issueDate || todayISO(),
      dueDate: input.dueDate || addDaysISO(todayISO(), supplier.paymentTermsDays || 30),
      status: 'pendiente',
      notes: safeStr(input.notes, 300),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'stores', storeId, 'suppliers', supplier.id), {
      balanceOwed: roundMoney(supplier.balanceOwed + amount),
      updatedAt: serverTimestamp(),
    });
    addAuditToBatch(batch, storeId, 'crear_cxp', 'payable', id, `${supplier.name} · ${input.invoiceNumber} · $${amount.toFixed(2)}`);
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/payables/${id}`);
  }
}

export async function recordPayablePayment(
  storeId: string,
  payable: Payable,
  supplier: Supplier | undefined,
  amount: number,
  method: SimplePaymentMethod,
  source: 'caja' | 'banco',
  notes: string,
  activeCashSession: CashSession | null,
): Promise<void> {
  const actor = currentActor();
  const applied = roundMoney(Math.min(payable.balanceDue, Math.max(0, amount)));
  if (applied <= 0) return;
  const newPaid = roundMoney(payable.paidAmount + applied);
  const newBalance = roundMoney(Math.max(0, payable.originalAmount - newPaid));
  const status = newBalance <= 0.01 ? 'pagada' : 'parcial';

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', storeId, 'payables', payable.id), {
      paidAmount: newPaid,
      balanceDue: newBalance,
      status,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'stores', storeId, 'payables', payable.id, 'payments', makeId('pago')), {
      ownerId: storeId,
      payableId: payable.id,
      amount: applied,
      method,
      source,
      previousBalance: payable.balanceDue,
      newBalance,
      cashSessionId: activeCashSession?.id ?? '',
      notes: safeStr(notes, 240),
      userId: actor.uid,
      userName: actor.name,
      createdAt: serverTimestamp(),
    });
    if (supplier) {
      batch.update(doc(db, 'stores', storeId, 'suppliers', supplier.id), {
        balanceOwed: roundMoney(Math.max(0, supplier.balanceOwed - applied)),
        updatedAt: serverTimestamp(),
      });
    }
    if (activeCashSession && source === 'caja' && method === 'efectivo') {
      const payablePaymentsCash = roundMoney(activeCashSession.payablePaymentsCash + applied);
      const expectedCash = roundMoney(
        activeCashSession.openingFund +
          activeCashSession.cashSales +
          activeCashSession.creditDownPayments +
          activeCashSession.receivableCollectionsCash +
          activeCashSession.cashIn -
          payablePaymentsCash -
          activeCashSession.cashOut,
      );
      batch.update(doc(db, 'stores', storeId, 'cashSessions', activeCashSession.id), {
        payablePaymentsCash,
        expectedCash,
        updatedAt: serverTimestamp(),
      });
    }
    addAuditToBatch(
      batch,
      storeId,
      'pago_cxp',
      'payable',
      payable.id,
      `Pago $${applied.toFixed(2)} (${source}/${method}) a ${payable.supplierName} - ${payable.invoiceNumber}`,
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/payables/${payable.id}`);
  }
}

export async function getPayablePayments(storeId: string, payableId: string): Promise<PayablePayment[]> {
  try {
    const q = query(
      collection(db, 'stores', storeId, 'payables', payableId, 'payments'),
      where('ownerId', '==', storeId),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<PayablePayment, 'id'>) }))
      .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `stores/${storeId}/payables/${payableId}/payments`);
  }
}

// PURCHASES & MERCHANDISE RECEPTION
export interface PurchaseVariantAdd {
  label: string;
  qty: number;
}

export interface PurchaseLineInput {
  product: Product;
  qty: number;
  unitCost: number;
  incomingSerials?: string[];
  variantAdds?: PurchaseVariantAdd[];
}

function buildIncomingVariantSerialUpdates(
  product: Product,
  incomingSerials?: string[],
  variantAdds?: PurchaseVariantAdd[],
): { productPatch: Record<string, unknown>; reasonSuffix: string } {
  const productPatch: Record<string, unknown> = {};
  const parts: string[] = [];

  if (variantAdds && variantAdds.length > 0) {
    const curVariants = parseProductVariants(product.variantsJson);
    let changed = false;
    const addedLabels: string[] = [];
    if (curVariants.length > 0) {
      for (const add of variantAdds) {
        const q = roundMoney(Math.max(0, Number(add.qty) || 0));
        if (q <= 0 || !add.label.trim()) continue;
        const lblLower = add.label.trim().toLowerCase();
        const idx = curVariants.findIndex(
          (v) => formatVariantLabel(v).toLowerCase() === lblLower || (v.sku && v.sku.toLowerCase() === lblLower),
        );
        if (idx >= 0) {
          curVariants[idx] = { ...curVariants[idx], stock: roundMoney(curVariants[idx].stock + q) };
          addedLabels.push(`${add.label.trim()} +${q}`);
          changed = true;
        }
      }
      if (changed) {
        productPatch.variantsJson = serializeProductVariants(curVariants);
        productPatch.variantSummary = buildVariantSummary(curVariants);
        parts.push(`Var: ${addedLabels.join(', ')}`);
      }
    }
  }

  if (incomingSerials && incomingSerials.length > 0) {
    const curSerials = parseAvailableSerials(product.availableSerialsJson);
    const seen = new Set(curSerials.map((s) => s.toLowerCase()));
    const added: string[] = [];
    for (const raw of incomingSerials) {
      const clean = safeStr(raw.trim(), 80);
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        curSerials.push(clean);
        added.push(clean);
      }
    }
    if (added.length > 0) {
      productPatch.availableSerialsJson = serializeAvailableSerials(curSerials);
      parts.push(`Series: +${added.length}`);
    }
  }

  return {
    productPatch,
    reasonSuffix: parts.length > 0 ? ` · ${parts.join(' · ')}` : '',
  };
}

export async function recordPurchase(
  storeId: string,
  supplier: Supplier,
  invoiceNumber: string,
  paymentType: 'contado' | 'credito',
  dueDate: string,
  lines: PurchaseLineInput[],
  notes: string,
  costMethod: 'ultimo_costo' | 'promedio_ponderado' = 'ultimo_costo',
): Promise<string> {
  const actor = currentActor();
  const id = makeId('comp');
  const folio = `C-${Date.now().toString().slice(-5)}`;
  const total = roundMoney(lines.reduce((acc, l) => acc + l.qty * l.unitCost, 0));
  const itemCount = lines.reduce((acc, l) => acc + l.qty, 0);
  const itemsSummary = safeStr(lines.map((l) => `${l.qty}x ${l.product.name}`).join(', '), 400);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'stores', storeId, 'purchases', id), {
      ownerId: storeId,
      folio,
      supplierId: supplier.id,
      supplierName: safeStr(supplier.name, 140),
      paymentType,
      invoiceNumber: safeStr(invoiceNumber || folio, 64),
      total,
      itemCount: Math.max(1, itemCount),
      itemsSummary: itemsSummary || 'Compra de mercancía',
      status: 'recibida',
      ...currentBranchFields(),
      notes: safeStr(notes, 300),
      userId: actor.uid,
      userName: actor.name,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const l of lines) {
      const prevBranchStock = getProductStockForBranch(l.product, activeBranchOverride.id);
      const newBranchStock = roundMoney(prevBranchStock + l.qty);
      const branchWrite = buildBranchStockWrite(l.product, activeBranchOverride.id, newBranchStock);
      const incomingCost = Math.max(0, roundMoney(l.unitCost));
      const prevGlobalStock = Math.max(0, roundMoney(branchWrite.stock - l.qty));
      const prevCost = Math.max(0, Number(l.product.costPrice) || 0);
      const nextCost =
        costMethod === 'promedio_ponderado' && prevGlobalStock + l.qty > 0
          ? roundMoney((prevGlobalStock * prevCost + l.qty * incomingCost) / (prevGlobalStock + l.qty))
          : incomingCost;
      const extra = buildIncomingVariantSerialUpdates(l.product, l.incomingSerials, l.variantAdds);
      batch.update(doc(db, 'stores', storeId, 'products', l.product.id), {
        stock: branchWrite.stock,
        branchStocksJson: branchWrite.branchStocksJson,
        costPrice: nextCost,
        ...extra.productPatch,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
        ownerId: storeId,
        productId: l.product.id,
        productName: safeStr(l.product.name, 140),
        type: 'compra' as MoveType,
        qty: l.qty,
        previousStock: prevBranchStock,
        newStock: newBranchStock,
        unitCost: incomingCost,
        totalCost: roundMoney(l.qty * incomingCost),
        reason:
          costMethod === 'promedio_ponderado' && Math.abs(nextCost - prevCost) >= 0.01
            ? safeStr(`Compra ${folio} - ${supplier.name} (CPP ${prevCost.toFixed(2)}→${nextCost.toFixed(2)})${extra.reasonSuffix}`, 200)
            : safeStr(`Compra ${folio} - ${supplier.name}${extra.reasonSuffix}`, 200),
        referenceId: id,
        ...currentBranchFields(),
        userId: actor.uid,
        userName: actor.name,
        createdAt: serverTimestamp(),
      });
    }

    if (paymentType === 'credito' && total > 0) {
      const payId = makeId('cxp');
      batch.set(doc(db, 'stores', storeId, 'payables', payId), {
        ownerId: storeId,
        supplierId: supplier.id,
        supplierName: safeStr(supplier.name, 140),
        invoiceNumber: safeStr(invoiceNumber || folio, 64),
        purchaseId: id,
        concept: safeStr(`Compra ${folio}: ${itemsSummary}`, 200),
        originalAmount: total,
        paidAmount: 0,
        balanceDue: total,
        issueDate: todayISO(),
        dueDate: dueDate || addDaysISO(todayISO(), supplier.paymentTermsDays || 30),
        status: 'pendiente',
        notes: safeStr(notes, 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'stores', storeId, 'suppliers', supplier.id), {
        balanceOwed: roundMoney(supplier.balanceOwed + total),
        updatedAt: serverTimestamp(),
      });
    }

    addAuditToBatch(batch, storeId, 'compra_mercancia', 'purchase', id, `${folio} · ${supplier.name} · $${total.toFixed(2)}`);
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/purchases/${id}`);
  }
}

export interface SerializedPurchaseLine {
  productId: string;
  productName: string;
  sku?: string;
  qty: number;
  unitCost: number;
  incomingSerials?: string[];
  variantAdds?: PurchaseVariantAdd[];
}

export async function createPurchaseOrder(
  storeId: string,
  supplier: Supplier,
  invoiceNumber: string,
  paymentType: 'contado' | 'credito',
  lines: PurchaseLineInput[],
  notes: string,
): Promise<string> {
  const actor = currentActor();
  const id = makeId('oc');
  const folio = `OC-${Date.now().toString().slice(-5)}`;
  const total = roundMoney(lines.reduce((acc, l) => acc + l.qty * l.unitCost, 0));
  const itemCount = lines.reduce((acc, l) => acc + l.qty, 0);
  const itemsSummary = safeStr(lines.map((l) => `${l.qty}x ${l.product.name}`).join(', '), 400);
  const serialized: SerializedPurchaseLine[] = lines.map((l) => ({
    productId: l.product.id,
    productName: safeStr(l.product.name, 140),
    sku: l.product.sku,
    qty: roundMoney(l.qty),
    unitCost: Math.max(0, roundMoney(l.unitCost)),
    ...(l.incomingSerials && l.incomingSerials.length > 0 ? { incomingSerials: l.incomingSerials } : {}),
    ...(l.variantAdds && l.variantAdds.length > 0 ? { variantAdds: l.variantAdds } : {}),
  }));
  const linesJson = JSON.stringify(serialized).slice(0, 8000);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'stores', storeId, 'purchases', id), {
      ownerId: storeId,
      folio,
      supplierId: supplier.id,
      supplierName: safeStr(supplier.name, 140),
      paymentType,
      invoiceNumber: safeStr(invoiceNumber || folio, 64),
      total,
      itemCount: Math.max(1, itemCount),
      itemsSummary: itemsSummary || 'Orden de compra pendiente',
      linesJson,
      status: 'pendiente',
      ...currentBranchFields(),
      notes: safeStr(notes, 300),
      userId: actor.uid,
      userName: actor.name,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    addAuditToBatch(batch, storeId, 'orden_compra_creada', 'purchase', id, `${folio} · ${supplier.name} · $${total.toFixed(2)} (pendiente)`);
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/purchases/${id}`);
  }
}

export async function receivePurchaseOrder(
  storeId: string,
  purchase: Purchase,
  supplier: Supplier | undefined,
  invoiceNumber: string,
  dueDate: string,
  lines: PurchaseLineInput[],
  notes: string,
  costMethod: 'ultimo_costo' | 'promedio_ponderado' = 'ultimo_costo',
): Promise<void> {
  const actor = currentActor();
  const validLines = lines.filter((l) => l.qty > 0);
  if (validLines.length === 0) {
    throw new Error('Captura al menos una unidad recibida.');
  }
  const total = roundMoney(validLines.reduce((acc, l) => acc + l.qty * l.unitCost, 0));
  const itemCount = validLines.reduce((acc, l) => acc + l.qty, 0);
  const itemsSummary = safeStr(validLines.map((l) => `${l.qty}x ${l.product.name}`).join(', '), 400);
  const serialized: SerializedPurchaseLine[] = validLines.map((l) => ({
    productId: l.product.id,
    productName: safeStr(l.product.name, 140),
    sku: l.product.sku,
    qty: roundMoney(l.qty),
    unitCost: Math.max(0, roundMoney(l.unitCost)),
    ...(l.incomingSerials && l.incomingSerials.length > 0 ? { incomingSerials: l.incomingSerials } : {}),
    ...(l.variantAdds && l.variantAdds.length > 0 ? { variantAdds: l.variantAdds } : {}),
  }));
  const linesJson = JSON.stringify(serialized).slice(0, 8000);
  const targetBranchId = purchase.branchId || activeBranchOverride.id;
  const targetBranchName = purchase.branchName || activeBranchOverride.name;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', storeId, 'purchases', purchase.id), {
      status: 'recibida',
      total,
      itemCount: Math.max(1, itemCount),
      itemsSummary: itemsSummary || purchase.itemsSummary,
      linesJson,
      receivedAt: new Date().toISOString(),
      notes: safeStr(notes || purchase.notes || '', 300),
      updatedAt: serverTimestamp(),
    });

    for (const l of validLines) {
      const prevBranchStock = getProductStockForBranch(l.product, targetBranchId);
      const newBranchStock = roundMoney(prevBranchStock + l.qty);
      const branchWrite = buildBranchStockWrite(l.product, targetBranchId, newBranchStock);
      const incomingCost = Math.max(0, roundMoney(l.unitCost));
      const prevGlobalStock = Math.max(0, roundMoney(branchWrite.stock - l.qty));
      const prevCost = Math.max(0, Number(l.product.costPrice) || 0);
      const nextCost =
        costMethod === 'promedio_ponderado' && prevGlobalStock + l.qty > 0
          ? roundMoney((prevGlobalStock * prevCost + l.qty * incomingCost) / (prevGlobalStock + l.qty))
          : incomingCost;
      const extra = buildIncomingVariantSerialUpdates(l.product, l.incomingSerials, l.variantAdds);
      batch.update(doc(db, 'stores', storeId, 'products', l.product.id), {
        stock: branchWrite.stock,
        branchStocksJson: branchWrite.branchStocksJson,
        costPrice: nextCost,
        ...extra.productPatch,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
        ownerId: storeId,
        productId: l.product.id,
        productName: safeStr(l.product.name, 140),
        type: 'compra' as MoveType,
        qty: l.qty,
        previousStock: prevBranchStock,
        newStock: newBranchStock,
        unitCost: incomingCost,
        totalCost: roundMoney(l.qty * incomingCost),
        reason:
          costMethod === 'promedio_ponderado' && Math.abs(nextCost - prevCost) >= 0.01
            ? safeStr(`Recepción ${purchase.folio} - ${purchase.supplierName} (CPP ${prevCost.toFixed(2)}→${nextCost.toFixed(2)})${extra.reasonSuffix}`, 200)
            : safeStr(`Recepción ${purchase.folio} - ${purchase.supplierName}${extra.reasonSuffix}`, 200),
        referenceId: purchase.id,
        branchId: targetBranchId,
        branchName: targetBranchName,
        userId: actor.uid,
        userName: actor.name,
        createdAt: serverTimestamp(),
      });
    }

    if (purchase.paymentType === 'credito' && total > 0 && supplier) {
      const payId = makeId('cxp');
      batch.set(doc(db, 'stores', storeId, 'payables', payId), {
        ownerId: storeId,
        supplierId: supplier.id,
        supplierName: safeStr(supplier.name, 140),
        invoiceNumber: safeStr(invoiceNumber || purchase.invoiceNumber || purchase.folio, 64),
        purchaseId: purchase.id,
        concept: safeStr(`Recepción ${purchase.folio}: ${itemsSummary}`, 200),
        originalAmount: total,
        paidAmount: 0,
        balanceDue: total,
        issueDate: todayISO(),
        dueDate: dueDate || addDaysISO(todayISO(), supplier.paymentTermsDays || 30),
        status: 'pendiente',
        notes: safeStr(notes || purchase.notes || '', 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'stores', storeId, 'suppliers', supplier.id), {
        balanceOwed: roundMoney(supplier.balanceOwed + total),
        updatedAt: serverTimestamp(),
      });
    }

    addAuditToBatch(batch, storeId, 'recepcion_orden_compra', 'purchase', purchase.id, `${purchase.folio} · ${purchase.supplierName} · $${total.toFixed(2)}`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/purchases/${purchase.id}`);
  }
}

export async function cancelPurchaseOrder(
  storeId: string,
  purchase: Purchase,
  reason = 'Cancelada antes de recepción',
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', storeId, 'purchases', purchase.id), {
      status: 'cancelada',
      notes: safeStr([purchase.notes, reason].filter(Boolean).join(' · '), 300),
      updatedAt: serverTimestamp(),
    });
    addAuditToBatch(batch, storeId, 'cancelar_orden_compra', 'purchase', purchase.id, `${purchase.folio} · ${reason}`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/purchases/${purchase.id}`);
  }
}

// CASH REGISTER SESSIONS
export async function openCashSession(
  storeId: string,
  openingFund: number,
  notes: string,
  actorName?: string,
): Promise<string> {
  const actor = currentActor();
  const displayActor = safeStr(actorName || actor.name, 120) || actor.name;
  const id = makeId('caja');
  const fund = roundMoney(Math.max(0, openingFund));
  const branch = activeBranchOverride;
  try {
    const existingOpenSnap = await getDocs(
      query(
        storeCol(storeId, 'cashSessions'),
        where('ownerId', '==', storeId),
        where('status', '==', 'abierta'),
        limit(20),
      ),
    );
    const openInSameBranch = existingOpenSnap.docs.some((d) => {
      const data = d.data() as Partial<CashSession>;
      return (data.branchId || DEFAULT_BRANCH_ID) === branch.id;
    });
    if (openInSameBranch) {
      throw new Error(
        `Ya hay una caja abierta en ${branch.name}. Debes retirarla a $0.00 y cerrarla antes de abrir otra en esta sucursal.`,
      );
    }

    const batch = writeBatch(db);
    batch.set(doc(db, 'stores', storeId, 'cashSessions', id), {
      ownerId: storeId,
      status: 'abierta',
      openingFund: fund,
      cashSales: 0,
      cardSales: 0,
      transferSales: 0,
      voucherSales: 0,
      creditDownPayments: 0,
      receivableCollectionsCash: 0,
      payablePaymentsCash: 0,
      cashIn: 0,
      cashOut: 0,
      expectedCash: fund,
      openedBy: displayActor,
      branchId: branch.id,
      branchName: branch.name,
      openedAt: new Date().toISOString(),
      notes: safeStr(notes, 300),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    addAuditToBatch(batch, storeId, 'apertura_caja', 'cashSession', id, `[${branch.name}] ${displayActor} abrió caja con fondo inicial $${fund.toFixed(2)}`);
    await batch.commit();
    return id;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Ya hay una caja abierta')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.CREATE, `stores/${storeId}/cashSessions/${id}`);
  }
}

export async function addCashMovement(
  storeId: string,
  session: CashSession,
  type: 'entrada' | 'salida',
  category: CashMovement['category'],
  amount: number,
  description: string,
  actorName?: string,
): Promise<void> {
  const actor = currentActor();
  const displayActor = safeStr(actorName || actor.name, 120) || actor.name;
  const amt = roundMoney(Math.max(0, amount));
  if (amt <= 0) return;

  if (type === 'salida' && amt > roundMoney(Math.max(0, session.expectedCash)) + 0.009) {
    throw new Error(
      `El retiro ($${amt.toFixed(2)}) no puede superar el efectivo disponible en caja ($${Math.max(0, session.expectedCash).toFixed(2)}).`,
    );
  }

  const cashIn = roundMoney(session.cashIn + (type === 'entrada' ? amt : 0));
  const cashOut = roundMoney(session.cashOut + (type === 'salida' ? amt : 0));
  const expectedCash = roundMoney(
    session.openingFund +
      session.cashSales +
      session.creditDownPayments +
      session.receivableCollectionsCash +
      cashIn -
      session.payablePaymentsCash -
      cashOut,
  );
  const branchId = session.branchId || activeBranchOverride.id;
  const branchName = session.branchName || activeBranchOverride.name;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'stores', storeId, 'cashMovements', makeId('cmov')), {
      ownerId: storeId,
      cashSessionId: session.id,
      type,
      category,
      amount: amt,
      description: safeStr(description, 240),
      branchId,
      branchName,
      userId: actor.uid,
      userName: displayActor,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'stores', storeId, 'cashSessions', session.id), {
      cashIn,
      cashOut,
      expectedCash,
      updatedAt: serverTimestamp(),
    });
    addAuditToBatch(batch, storeId, `caja_${type}`, 'cashSession', session.id, `[${branchName}] ${displayActor} · ${type} $${amt.toFixed(2)}: ${description}`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/cashSessions/${session.id}`);
  }
}

export async function closeCashSession(
  storeId: string,
  session: CashSession,
  countedCash: number,
  notes: string,
  actorName?: string,
): Promise<void> {
  const actor = currentActor();
  const displayActor = safeStr(actorName || actor.name, 120) || actor.name;
  const counted = roundMoney(Math.max(0, countedCash));

  const sessionRef = doc(db, 'stores', storeId, 'cashSessions', session.id);
  const liveSnap = await getDoc(sessionRef);
  if (!liveSnap.exists()) {
    throw new Error('No se encontró la sesión de caja.');
  }
  const liveData = liveSnap.data() as Omit<CashSession, 'id'>;
  if (liveData.status !== 'abierta') {
    throw new Error('Esta caja ya fue cerrada anteriormente.');
  }

  const expected = roundMoney(liveData.expectedCash ?? 0);
  if (Math.abs(expected) > 0.009) {
    throw new Error(
      `No se puede cerrar la caja porque todavía hay efectivo pendiente ($${expected.toFixed(2)}). Realiza todos los retiros hasta dejarla en $0.00.`,
    );
  }
  if (counted > 0.009) {
    throw new Error(
      `No se puede cerrar la caja porque registraste $${counted.toFixed(2)} en el cajón. La caja debe quedar en $0.00.`,
    );
  }

  const diff = roundMoney(counted - expected);
  try {
    const batch = writeBatch(db);
    batch.update(sessionRef, {
      status: 'cerrada',
      countedCash: 0,
      difference: diff,
      closedBy: displayActor,
      closedAt: new Date().toISOString(),
      notes: safeStr(notes, 300),
      updatedAt: serverTimestamp(),
    });
    addAuditToBatch(
      batch,
      storeId,
      'corte_z',
      'cashSession',
      session.id,
      `${displayActor} cerró caja en $0.00 · Esperado $${expected.toFixed(2)} · Contado $0.00`,
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/cashSessions/${session.id}`);
  }
}

// EXPENSES
export async function createExpense(
  storeId: string,
  input: {
    category: ExpenseCategory;
    description: string;
    amount: number;
    method: SimplePaymentMethod;
    date: string;
    recurring: boolean;
  },
  activeCashSession: CashSession | null,
): Promise<string> {
  const actor = currentActor();
  const id = makeId('gasto');
  const amt = roundMoney(Math.max(0, input.amount));
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'stores', storeId, 'expenses', id), {
      ownerId: storeId,
      category: input.category,
      description: safeStr(input.description, 240),
      amount: amt,
      method: input.method,
      date: input.date || todayISO(),
      recurring: Boolean(input.recurring),
      cashSessionId: activeCashSession?.id ?? '',
      ...currentBranchFields(),
      userId: actor.uid,
      createdAt: serverTimestamp(),
    });
    if (activeCashSession && input.method === 'efectivo') {
      const cashOut = roundMoney(activeCashSession.cashOut + amt);
      const expectedCash = roundMoney(
        activeCashSession.openingFund +
          activeCashSession.cashSales +
          activeCashSession.creditDownPayments +
          activeCashSession.receivableCollectionsCash +
          activeCashSession.cashIn -
          activeCashSession.payablePaymentsCash -
          cashOut,
      );
      batch.update(doc(db, 'stores', storeId, 'cashSessions', activeCashSession.id), {
        cashOut,
        expectedCash,
        updatedAt: serverTimestamp(),
      });
    }
    addAuditToBatch(
      batch,
      storeId,
      'registrar_gasto',
      'expense',
      id,
      `${input.category}: $${amt.toFixed(2)} - ${input.description}`,
      {
        category: 'operacion',
        beforeValue: '—',
        afterValue: `$${amt.toFixed(2)} (${input.date || todayISO()})`,
      },
    );
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `stores/${storeId}/expenses/${id}`);
  }
}

export async function deleteExpense(storeId: string, expenseId: string, expense?: Expense): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'stores', storeId, 'expenses', expenseId));
    if (expense) {
      addAuditToBatch(
        batch,
        storeId,
        'eliminar_gasto',
        'expense',
        expenseId,
        `Gasto eliminado: ${expense.category} · $${expense.amount.toFixed(2)} - ${expense.description}`,
        {
          category: 'operacion',
          beforeValue: `$${expense.amount.toFixed(2)} (${expense.date})`,
          afterValue: 'Eliminado',
        },
      );
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `stores/${storeId}/expenses/${expenseId}`);
  }
}

// DELIVERIES
export async function updateDeliveryStatus(
  storeId: string,
  deliveryId: string,
  status: DeliveryStatus,
  driverName?: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'stores', storeId, 'deliveries', deliveryId), {
      status,
      ...(driverName !== undefined ? { driverName: safeStr(driverName, 100) } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/deliveries/${deliveryId}`);
  }
}

export async function completeDeliveryWithProof(
  storeId: string,
  delivery: Delivery,
  input: {
    recipientName: string;
    signatureSvgPath?: string;
    driverName?: string;
    installedNotes?: string;
    notes?: string;
  },
): Promise<void> {
  const recipientName = safeStr(input.recipientName, 120) || delivery.customerName;
  const signatureSvgPath = safeStr(input.signatureSvgPath, 6000);
  const deliveredAt = new Date().toISOString();
  const path = `stores/${storeId}/deliveries/${delivery.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', storeId, 'deliveries', delivery.id), {
      status: 'entregada' as DeliveryStatus,
      recipientName,
      signatureSvgPath,
      deliveredAt: safeStr(deliveredAt, 40),
      ...(input.driverName !== undefined ? { driverName: safeStr(input.driverName, 100) } : {}),
      ...(input.installedNotes !== undefined ? { installedNotes: safeStr(input.installedNotes, 240) } : {}),
      ...(input.notes !== undefined ? { notes: safeStr(input.notes, 300) } : {}),
      updatedAt: serverTimestamp(),
    });
    addAuditToBatch(
      batch,
      storeId,
      'entregar_pedido',
      'delivery',
      delivery.id,
      `${delivery.folio} · Recibió: ${recipientName}${signatureSvgPath ? ' (con firma digital)' : ''}`,
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createDelivery(
  storeId: string,
  input: {
    customerName: string;
    customerPhone: string;
    address: string;
    itemsSummary: string;
    scheduledDate: string;
    driverName: string;
    deliveryFee: number;
    installedNotes?: string;
    notes: string;
  },
): Promise<string> {
  const id = makeId('del');
  try {
    await setDoc(doc(db, 'stores', storeId, 'deliveries', id), {
      ownerId: storeId,
      saleId: '',
      folio: `ENT-${Date.now().toString().slice(-5)}`,
      customerId: '',
      customerName: safeStr(input.customerName, 140),
      customerPhone: safeStr(input.customerPhone, 40),
      address: safeStr(input.address, 240),
      itemsSummary: safeStr(input.itemsSummary, 300),
      scheduledDate: input.scheduledDate || todayISO(),
      driverName: safeStr(input.driverName, 100),
      deliveryFee: Math.max(0, roundMoney(input.deliveryFee)),
      status: 'pendiente',
      installedNotes: safeStr(input.installedNotes, 240),
      notes: safeStr(input.notes, 300),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `stores/${storeId}/deliveries/${id}`);
  }
}

// STAFF
export async function saveStaffMember(
  storeId: string,
  input: { name: string; email: string; role: StaffRole; active: boolean; allowedBranchIds?: string[] },
  existingId?: string,
): Promise<string> {
  const id = existingId ?? makeId('staff');
  const cleanBranchIds = Array.isArray(input.allowedBranchIds)
    ? Array.from(
        new Set(
          input.allowedBranchIds
            .map((b) => safeStr(b, 128))
            .filter((b) => b.length >= 1),
        ),
      ).slice(0, 50)
    : [];
  try {
    if (existingId) {
      await updateDoc(doc(db, 'stores', storeId, 'staff', id), {
        name: safeStr(input.name, 100),
        email: safeStr(input.email, 160),
        role: input.role,
        active: input.active,
        ...(input.allowedBranchIds !== undefined ? { allowedBranchIds: cleanBranchIds } : {}),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'stores', storeId, 'staff', id), {
        ownerId: storeId,
        name: safeStr(input.name, 100),
        email: safeStr(input.email, 160),
        role: input.role,
        active: input.active,
        ...(cleanBranchIds.length > 0 ? { allowedBranchIds: cleanBranchIds } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/staff/${id}`);
  }
}

export async function deleteStaffMember(storeId: string, staffId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'staff', staffId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `stores/${storeId}/staff/${staffId}`);
  }
}

// OPTIONAL ONE-CLICK SAMPLE CATALOG (never auto-run on mount per quota rules)
export async function seedSampleCatalog(storeId: string): Promise<void> {
  const actor = currentActor();
  const batch = writeBatch(db);
  const sampleProducts: (ProductInput & { id: string })[] = [
    { id: 'demo_arr', name: 'Arroz Súper Extra 1kg', sku: 'ABA-001', barcode: '750100010001', category: 'abarrotes', unit: 'kg', costPrice: 22, salePrice: 32, wholesalePrice: 29, creditPrice: 32, stock: 45, minStock: 10, expiryDate: addDaysISO(todayISO(), 180) },
    { id: 'demo_ace', name: 'Aceite Vegetal 900ml', sku: 'ABA-002', barcode: '750100010002', category: 'abarrotes', unit: 'pieza', costPrice: 31, salePrice: 44, wholesalePrice: 40, creditPrice: 44, stock: 28, minStock: 8, expiryDate: addDaysISO(todayISO(), 240) },
    { id: 'demo_lec', name: 'Leche Entera 1L', sku: 'ABA-003', barcode: '750100010003', category: 'abarrotes', unit: 'litro', costPrice: 20, salePrice: 28, wholesalePrice: 26, creditPrice: 28, stock: 6, minStock: 12, expiryDate: addDaysISO(todayISO(), 14) },
    { id: 'demo_frij', name: 'Frijol Negro a Granel', sku: 'ABA-004', barcode: '750100010004', category: 'abarrotes', unit: 'kg', costPrice: 28, salePrice: 42, wholesalePrice: 38, creditPrice: 42, stock: 30, minStock: 8 },
    { id: 'demo_cam', name: 'Camisa Casual Algodón', sku: 'ROP-101', barcode: '750200010101', category: 'ropa', unit: 'pieza', costPrice: 185, salePrice: 349, wholesalePrice: 290, creditPrice: 379, stock: 18, minStock: 4, variantSummary: 'Tallas CH, M, G · Azul / Blanco' },
    { id: 'demo_pan', name: 'Pantalón Mezclilla Recto', sku: 'ROP-102', barcode: '750200010102', category: 'ropa', unit: 'pieza', costPrice: 260, salePrice: 499, wholesalePrice: 430, creditPrice: 549, stock: 14, minStock: 4, variantSummary: 'Tallas 28–36 · Indigo' },
    { id: 'demo_com', name: 'Comedor 6 Sillas Madera', sku: 'MUE-201', barcode: '750300020201', category: 'muebles', unit: 'pieza', costPrice: 4200, salePrice: 7490, wholesalePrice: 6900, creditPrice: 8290, stock: 3, minStock: 1, variantSummary: 'Nogal · 150x90 cm', warrantyMonths: 12 },
    { id: 'demo_ref', name: 'Refrigerador Inverter 11 pies', sku: 'ELE-301', barcode: '750400030301', category: 'electrodomesticos', unit: 'pieza', costPrice: 6800, salePrice: 9990, wholesalePrice: 9400, creditPrice: 11200, stock: 4, minStock: 2, variantSummary: 'Acero gris · Bajo consumo', warrantyMonths: 24, trackSerial: true },
    { id: 'demo_lic', name: 'Licuadora 10 Velocidades', sku: 'ELE-302', barcode: '750400030302', category: 'electrodomesticos', unit: 'pieza', costPrice: 490, salePrice: 849, wholesalePrice: 760, creditPrice: 949, stock: 9, minStock: 3, warrantyMonths: 12, trackSerial: true },
  ];

  for (const p of sampleProducts) {
    batch.set(doc(db, 'stores', storeId, 'products', p.id), {
      ownerId: storeId,
      name: p.name,
      sku: p.sku,
      barcode: p.barcode ?? '',
      category: p.category,
      unit: p.unit,
      costPrice: p.costPrice,
      salePrice: p.salePrice,
      wholesalePrice: p.wholesalePrice ?? p.salePrice,
      creditPrice: p.creditPrice ?? p.salePrice,
      stock: p.stock,
      minStock: p.minStock,
      variantSummary: p.variantSummary ?? '',
      expiryDate: p.expiryDate ?? '',
      warrantyMonths: p.warrantyMonths ?? 0,
      trackSerial: Boolean(p.trackSerial),
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'stores', storeId, 'customers', 'demo_c1'), {
    ownerId: storeId,
    name: 'María López Hernández',
    phone: '5512345678',
    email: '',
    address: 'Calle Hidalgo #42, Centro',
    rfcOrId: '',
    creditLimit: 12000,
    creditBalance: 0,
    points: 45,
    notes: 'Cliente frecuente',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'stores', storeId, 'suppliers', 'demo_s1'), {
    ownerId: storeId,
    name: 'Distribuidora del Centro',
    contactName: 'Carlos Méndez',
    phone: '5587654321',
    email: '',
    address: 'Central de Abasto Nave B',
    paymentTermsDays: 15,
    balanceOwed: 0,
    notes: 'Surte abarrotes cada martes',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'stores', storeId), {
    seeded: true,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'stores', storeId, 'auditLogs', makeId('log')), {
    ownerId: storeId,
    action: 'cargar_demo',
    entityType: 'store',
    entityId: storeId,
    summary: 'Cargó catálogo inicial de ejemplo (9 productos, 1 cliente, 1 proveedor)',
    userId: actor.uid,
    userName: actor.name,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}`);
  }
}

// RETURNS & CREDIT NOTES (v1.1.0 + v1.34.0 variants/serials)
export async function createReturnRecord(
  storeId: string,
  input: {
    saleFolio?: string;
    customerId?: string;
    customerName: string;
    product?: Product | null;
    productName: string;
    variant?: string;
    serialNumber?: string;
    qty: number;
    amount: number;
    resolution: ReturnResolution;
    reason: string;
    returnToStock: boolean;
  },
  activeCashSession: CashSession | null,
): Promise<string> {
  const actor = currentActor();
  const id = makeId('dev');
  const folio = `DEV-${Date.now().toString().slice(-5)}`;
  const amt = roundMoney(Math.max(0, input.amount));
  const cleanVariant = safeStr(input.variant, 80);
  const cleanSerial = safeStr(input.serialNumber, 80);
  const status: ReturnStatus =
    input.resolution === 'nota_credito'
      ? 'activa'
      : input.resolution === 'cambio'
      ? 'aplicada'
      : 'reembolsada';

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'stores', storeId, 'returns', id), {
      ownerId: storeId,
      folio,
      saleFolio: safeStr(input.saleFolio, 40),
      customerId: safeStr(input.customerId, 128),
      customerName: safeStr(input.customerName || 'Público general', 140),
      productId: safeStr(input.product?.id, 128),
      productName: safeStr(input.product?.name || input.productName, 140),
      ...(cleanVariant ? { variant: cleanVariant } : {}),
      ...(cleanSerial ? { serialNumber: cleanSerial } : {}),
      qty: Math.max(0.01, roundMoney(input.qty)),
      amount: amt,
      resolution: input.resolution,
      reason: safeStr(input.reason, 240),
      returnToStock: Boolean(input.returnToStock),
      status,
      cashSessionId: activeCashSession?.id ?? '',
      ...currentBranchFields(),
      userId: actor.uid,
      userName: actor.name,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (input.returnToStock && input.product) {
      const prevBranchStock = getProductStockForBranch(input.product, activeBranchOverride.id);
      const nextBranchStock = roundMoney(prevBranchStock + input.qty);
      const branchWrite = buildBranchStockWrite(input.product, activeBranchOverride.id, nextBranchStock);
      const productPatch: Record<string, unknown> = {
        stock: branchWrite.stock,
        branchStocksJson: branchWrite.branchStocksJson,
        updatedAt: serverTimestamp(),
      };
      const reasonParts = [`Devolución ${folio}: ${safeStr(input.reason, 110)}`];

      if (cleanVariant) {
        const curVariants = parseProductVariants(input.product.variantsJson);
        if (curVariants.length > 0) {
          const vLower = cleanVariant.toLowerCase();
          const vIdx = curVariants.findIndex(
            (v) => formatVariantLabel(v).toLowerCase() === vLower || (v.sku && v.sku.toLowerCase() === vLower),
          );
          if (vIdx >= 0) {
            curVariants[vIdx] = {
              ...curVariants[vIdx],
              stock: roundMoney(curVariants[vIdx].stock + input.qty),
            };
            productPatch.variantsJson = serializeProductVariants(curVariants);
            productPatch.variantSummary = buildVariantSummary(curVariants);
          }
        }
        reasonParts.push(`Var: ${cleanVariant}`);
      }

      if (cleanSerial) {
        const curSerials = parseAvailableSerials(input.product.availableSerialsJson);
        const sLower = cleanSerial.toLowerCase();
        if (!curSerials.some((s) => s.toLowerCase() === sLower)) {
          curSerials.push(cleanSerial);
          productPatch.availableSerialsJson = serializeAvailableSerials(curSerials);
        }
        reasonParts.push(`Serie: ${cleanSerial}`);
      }

      batch.update(doc(db, 'stores', storeId, 'products', input.product.id), productPatch);
      batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
        ownerId: storeId,
        productId: input.product.id,
        productName: safeStr(input.product.name, 140),
        type: 'devolucion' as MoveType,
        qty: Math.abs(input.qty),
        previousStock: prevBranchStock,
        newStock: nextBranchStock,
        unitCost: Math.max(0, roundMoney(input.product.costPrice)),
        totalCost: roundMoney(Math.abs(input.qty) * Math.max(0, roundMoney(input.product.costPrice))),
        reason: safeStr(reasonParts.join(' · '), 200),
        referenceId: id,
        ...currentBranchFields(),
        userId: actor.uid,
        userName: actor.name,
        createdAt: serverTimestamp(),
      });
    }

    if (activeCashSession && input.resolution === 'efectivo' && amt > 0) {
      const cashOut = roundMoney(activeCashSession.cashOut + amt);
      const expectedCash = roundMoney(
        activeCashSession.openingFund +
          activeCashSession.cashSales +
          activeCashSession.creditDownPayments +
          activeCashSession.receivableCollectionsCash +
          activeCashSession.cashIn -
          activeCashSession.payablePaymentsCash -
          cashOut,
      );
      batch.update(doc(db, 'stores', storeId, 'cashSessions', activeCashSession.id), {
        cashOut,
        expectedCash,
        updatedAt: serverTimestamp(),
      });
    }

    addAuditToBatch(
      batch,
      storeId,
      'devolucion',
      'return',
      id,
      `${folio} · ${input.productName} · $${amt.toFixed(2)} (${input.resolution})`,
    );
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/returns/${id}`);
  }
}

export async function updateReturnStatus(storeId: string, returnId: string, status: ReturnStatus): Promise<void> {
  try {
    await updateDoc(doc(db, 'stores', storeId, 'returns', returnId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/returns/${returnId}`);
  }
}

// WARRANTIES & SERVICE (v1.1.0)
export async function createWarrantyTicket(
  storeId: string,
  input: {
    saleFolio?: string;
    customerName: string;
    customerPhone?: string;
    productName: string;
    serialNumber?: string;
    purchaseDate: string;
    warrantyEndDate: string;
    issue: string;
    technicianOrProvider?: string;
    repairCost: number;
    notes?: string;
  },
): Promise<string> {
  const id = makeId('gar');
  const folio = `GAR-${Date.now().toString().slice(-5)}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'stores', storeId, 'warranties', id), {
      ownerId: storeId,
      folio,
      saleFolio: safeStr(input.saleFolio, 40),
      customerName: safeStr(input.customerName, 140),
      customerPhone: safeStr(input.customerPhone, 40),
      productName: safeStr(input.productName, 140),
      serialNumber: safeStr(input.serialNumber, 80),
      purchaseDate: input.purchaseDate || todayISO(),
      warrantyEndDate: input.warrantyEndDate || addDaysISO(todayISO(), 365),
      issue: safeStr(input.issue, 300),
      technicianOrProvider: safeStr(input.technicianOrProvider, 120),
      repairCost: Math.max(0, roundMoney(input.repairCost)),
      status: 'recibido' as WarrantyStatus,
      notes: safeStr(input.notes, 300),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    addAuditToBatch(batch, storeId, 'crear_garantia', 'warranty', id, `${folio} · ${input.productName} · ${input.customerName}`);
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `stores/${storeId}/warranties/${id}`);
  }
}

export async function updateWarrantyTicket(
  storeId: string,
  warrantyId: string,
  patch: Partial<Pick<WarrantyTicket, 'status' | 'technicianOrProvider' | 'repairCost' | 'notes'>>,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'stores', storeId, 'warranties', warrantyId), {
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.technicianOrProvider !== undefined ? { technicianOrProvider: safeStr(patch.technicianOrProvider, 120) } : {}),
      ...(patch.repairCost !== undefined ? { repairCost: Math.max(0, roundMoney(patch.repairCost)) } : {}),
      ...(patch.notes !== undefined ? { notes: safeStr(patch.notes, 300) } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/warranties/${warrantyId}`);
  }
}

// PROMOTIONS & DISCOUNTS (v1.1.0)
export interface PromotionInput {
  name: string;
  kind: PromotionKind;
  value: number;
  scope: PromotionScope;
  minAmount: number;
  startDate?: string;
  endDate?: string;
  active: boolean;
  notes?: string;
}

export async function savePromotion(storeId: string, input: PromotionInput, existingId?: string): Promise<string> {
  const id = existingId ?? makeId('promo');
  const clean = {
    name: safeStr(input.name, 120),
    kind: input.kind,
    value: Math.max(0, roundMoney(input.value)),
    scope: input.scope,
    minAmount: Math.max(0, roundMoney(input.minAmount)),
    startDate: safeStr(input.startDate, 32),
    endDate: safeStr(input.endDate, 32),
    active: Boolean(input.active),
    notes: safeStr(input.notes, 240),
  };
  try {
    if (existingId) {
      await updateDoc(doc(db, 'stores', storeId, 'promotions', id), {
        ...clean,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'stores', storeId, 'promotions', id), {
        ownerId: storeId,
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, `stores/${storeId}/promotions/${id}`);
  }
}

export async function deletePromotion(storeId: string, promotionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'promotions', promotionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `stores/${storeId}/promotions/${promotionId}`);
  }
}

// SALES STATUS & BULK PRODUCT IMPORT (v1.2.0)
export async function updateSaleStatus(
  storeId: string,
  saleId: string,
  status: 'completada' | 'pendiente' | 'cancelada',
  reasonNote?: string,
): Promise<void> {
  try {
    const batch = writeBatch(db);
    const ref = doc(db, 'stores', storeId, 'sales', saleId);
    const patch: Record<string, unknown> = {
      status,
      updatedAt: serverTimestamp(),
    };
    if (reasonNote !== undefined) {
      patch.notes = safeStr(reasonNote, 300);
    }
    batch.update(ref, patch);
    addAuditToBatch(
      batch,
      storeId,
      status === 'cancelada' ? 'cancelar_venta' : 'actualizar_venta',
      'sale',
      saleId,
      `Venta ${saleId} → ${status}${reasonNote ? ` · ${reasonNote}` : ''}`,
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/sales/${saleId}`);
  }
}

export async function cancelSaleWithReversal(
  storeId: string,
  input: {
    sale: Sale;
    products: Product[];
    receivable?: Receivable;
    customer?: Customer;
    activeCashSession: CashSession | null;
    reason?: string;
  },
): Promise<{ restockedUnits: number; cashAdjusted: number; creditReversed: number }> {
  const { sale, products, receivable, customer, activeCashSession, reason } = input;
  if (sale.status === 'cancelada') {
    throw new Error('Esta venta ya está cancelada.');
  }
  const actor = currentActor();
  const isQuote = sale.saleType === 'cotizacion';
  const noteText = [
    sale.notes,
    reason?.trim() ? `Cancelada: ${reason.trim()}` : 'Cancelada desde historial',
  ]
    .filter(Boolean)
    .join(' · ');

  const saleItems = isQuote ? [] : await getSaleItems(storeId, sale.id);
  let restockedUnits = 0;
  let cashAdjusted = 0;
  let creditReversed = 0;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', storeId, 'sales', sale.id), {
      status: 'cancelada',
      balanceDue: 0,
      notes: safeStr(noteText, 300),
      updatedAt: serverTimestamp(),
    });

    if (!isQuote) {
      const targetBranchId = sale.branchId || activeBranchOverride.id;
      const targetBranchName = sale.branchName || activeBranchOverride.name;
      const releaseReservationOnly =
        sale.saleType === 'apartado' &&
        Boolean(receivable?.stockReserved) &&
        receivable?.merchandiseStatus !== 'entregada' &&
        receivable?.merchandiseStatus !== 'cancelada';

      // 1. Restore inventory stock (or release reservedStock) & log Kardex entries
      const productMap = new Map(products.map((p) => [p.id, p]));
      for (const item of saleItems) {
        if (!item.productId) continue;
        const prod = productMap.get(item.productId);
        if (!prod) continue;
        const qtyToRestore = Math.max(0, Number(item.qty) || 0);
        if (qtyToRestore <= 0) continue;
        const prevStock = getProductStockForBranch(prod, targetBranchId);
        const unitCost = Math.max(0, roundMoney(prod.costPrice));
        if (releaseReservationOnly) {
          const nextReserved = Math.max(0, roundMoney((Number(prod.reservedStock) || 0) - qtyToRestore));
          batch.update(doc(db, 'stores', storeId, 'products', prod.id), {
            reservedStock: nextReserved,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
            ownerId: storeId,
            productId: prod.id,
            productName: safeStr(prod.name, 140),
            type: 'ajuste' as MoveType,
            qty: 0,
            previousStock: prevStock,
            newStock: prevStock,
            unitCost,
            totalCost: 0,
            reason: safeStr(
              reason?.trim()
                ? `Liberación cancelación apartado ${sale.folio}: ${reason.trim()}`
                : `Liberación cancelación apartado ${sale.folio} (${qtyToRestore} u.)`,
              200,
            ),
            referenceId: sale.id,
            branchId: targetBranchId,
            branchName: targetBranchName,
            userId: actor.uid,
            userName: actor.name,
            createdAt: serverTimestamp(),
          });
          productMap.set(prod.id, { ...prod, reservedStock: nextReserved });
        } else {
          const nextBranchStock = roundMoney(prevStock + qtyToRestore);
          const branchWrite = buildBranchStockWrite(prod, targetBranchId, nextBranchStock);
          const productUpdate: Record<string, unknown> = {
            stock: branchWrite.stock,
            branchStocksJson: branchWrite.branchStocksJson,
            updatedAt: serverTimestamp(),
          };
          let updatedProd: Product = { ...prod, ...branchWrite };

          // Restore variant stock when cancelling a sale
          const trimmedVariant = (item.variant ?? '').trim();
          if (trimmedVariant) {
            const curVariants = parseProductVariants(prod.variantsJson);
            if (curVariants.length > 0) {
              const vLower = trimmedVariant.toLowerCase();
              const vIdx = curVariants.findIndex(
                (v) => formatVariantLabel(v).toLowerCase() === vLower || (v.sku && v.sku.toLowerCase() === vLower),
              );
              if (vIdx >= 0) {
                curVariants[vIdx] = {
                  ...curVariants[vIdx],
                  stock: roundMoney(curVariants[vIdx].stock + qtyToRestore),
                };
                const nextVariantsJson = serializeProductVariants(curVariants);
                const nextSummary = buildVariantSummary(curVariants);
                productUpdate.variantsJson = nextVariantsJson;
                productUpdate.variantSummary = nextSummary;
                updatedProd = { ...updatedProd, variantsJson: nextVariantsJson, variantSummary: nextSummary };
              }
            }
          }

          // Re-add cancelled serial number back into availableSerialsJson
          const trimmedSerial = (item.serialNumber ?? '').trim();
          if (trimmedSerial && (prod.trackSerial || Boolean(prod.availableSerialsJson))) {
            const curSerials = parseAvailableSerials(prod.availableSerialsJson);
            if (!curSerials.some((s) => s.toLowerCase() === trimmedSerial.toLowerCase())) {
              const nextSerialsJson = serializeAvailableSerials([...curSerials, trimmedSerial]);
              productUpdate.availableSerialsJson = nextSerialsJson;
              updatedProd = { ...updatedProd, availableSerialsJson: nextSerialsJson };
            }
          }

          batch.update(doc(db, 'stores', storeId, 'products', prod.id), productUpdate);
          batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
            ownerId: storeId,
            productId: prod.id,
            productName: safeStr(prod.name, 140),
            type: 'devolucion' as MoveType,
            qty: qtyToRestore,
            previousStock: prevStock,
            newStock: nextBranchStock,
            unitCost,
            totalCost: roundMoney(qtyToRestore * unitCost),
            reason: safeStr(
              reason?.trim()
                ? `Cancelación ${sale.folio}: ${reason.trim()}`
                : `Cancelación de venta ${sale.folio}`,
              200,
            ),
            referenceId: sale.id,
            branchId: targetBranchId,
            branchName: targetBranchName,
            userId: actor.uid,
            userName: actor.name,
            createdAt: serverTimestamp(),
          });
          productMap.set(prod.id, updatedProd);
          restockedUnits = roundMoney(restockedUnits + qtyToRestore);
        }
      }

      // 2. Cancel linked receivable and revert customer's pending credit balance / loyalty points
      let customerCreditDelta = 0;
      if (receivable && (receivable.balanceDue > 0.009 || releaseReservationOnly)) {
        creditReversed = roundMoney(receivable.balanceDue);
        const recNotes = [receivable.notes, `Cancelada con venta ${sale.folio}`].filter(Boolean).join(' · ');
        batch.update(doc(db, 'stores', storeId, 'receivables', receivable.id), {
          balanceDue: 0,
          status: 'liquidada',
          ...(receivable.kind === 'apartado' ? { merchandiseStatus: 'cancelada' as const } : {}),
          notes: safeStr(recNotes, 300),
          updatedAt: serverTimestamp(),
        });
        customerCreditDelta = creditReversed;
      }
      if (customer && (customerCreditDelta > 0 || (sale.pointsEarned ?? 0) > 0 || (sale.pointsRedeemed ?? 0) > 0)) {
        batch.update(doc(db, 'stores', storeId, 'customers', customer.id), {
          creditBalance: roundMoney(Math.max(0, customer.creditBalance - customerCreditDelta)),
          points: Math.max(
            0,
            Math.round(customer.points - (sale.pointsEarned ?? 0) + (sale.pointsRedeemed ?? 0)),
          ),
          updatedAt: serverTimestamp(),
        });
      }

      // 3. Adjust open cash register if funds were collected
      if (activeCashSession) {
        const cashCollected = roundMoney(Math.max(0, sale.paymentBreakdownCash || 0));
        const cardCollected = roundMoney(Math.max(0, sale.paymentBreakdownCard || 0));
        const transferCollected = roundMoney(Math.max(0, sale.paymentBreakdownTransfer || 0));
        const voucherCollected = roundMoney(Math.max(0, sale.paymentBreakdownVoucher || 0));

        if (sale.cashSessionId && sale.cashSessionId === activeCashSession.id) {
          const isFinanced = sale.saleType === 'credito' || sale.saleType === 'apartado';
          const cashSales = roundMoney(
            Math.max(0, activeCashSession.cashSales - (sale.saleType === 'contado' ? cashCollected : 0)),
          );
          const creditDownPayments = roundMoney(
            Math.max(0, activeCashSession.creditDownPayments - (isFinanced ? cashCollected : 0)),
          );
          const cardSales = roundMoney(Math.max(0, activeCashSession.cardSales - cardCollected));
          const transferSales = roundMoney(Math.max(0, activeCashSession.transferSales - transferCollected));
          const voucherSales = roundMoney(Math.max(0, (activeCashSession.voucherSales ?? 0) - voucherCollected));
          const expectedCash = roundMoney(
            activeCashSession.openingFund +
              cashSales +
              creditDownPayments +
              activeCashSession.receivableCollectionsCash +
              activeCashSession.cashIn -
              activeCashSession.payablePaymentsCash -
              activeCashSession.cashOut,
          );
          batch.update(doc(db, 'stores', storeId, 'cashSessions', activeCashSession.id), {
            cashSales,
            cardSales,
            transferSales,
            voucherSales,
            creditDownPayments,
            expectedCash,
            updatedAt: serverTimestamp(),
          });
          cashAdjusted = cashCollected;
        } else if (cashCollected > 0.009) {
          const cashOut = roundMoney(activeCashSession.cashOut + cashCollected);
          const expectedCash = roundMoney(
            activeCashSession.openingFund +
              activeCashSession.cashSales +
              activeCashSession.creditDownPayments +
              activeCashSession.receivableCollectionsCash +
              activeCashSession.cashIn -
              activeCashSession.payablePaymentsCash -
              cashOut,
          );
          batch.set(doc(db, 'stores', storeId, 'cashMovements', makeId('cmov')), {
            ownerId: storeId,
            cashSessionId: activeCashSession.id,
            type: 'salida',
            category: 'otro',
            amount: cashCollected,
            description: safeStr(`Reembolso por cancelación ${sale.folio}`, 240),
            branchId: activeCashSession.branchId || activeBranchOverride.id,
            branchName: activeCashSession.branchName || activeBranchOverride.name,
            userId: actor.uid,
            userName: actor.name,
            createdAt: serverTimestamp(),
          });
          batch.update(doc(db, 'stores', storeId, 'cashSessions', activeCashSession.id), {
            cashOut,
            expectedCash,
            updatedAt: serverTimestamp(),
          });
          cashAdjusted = cashCollected;
        }
      }
    }

    addAuditToBatch(
      batch,
      storeId,
      'cancelar_venta',
      'sale',
      sale.id,
      `${sale.folio} cancelada · Stock +${restockedUnits} · Efectivo -$${cashAdjusted.toFixed(2)} · Crédito -$${creditReversed.toFixed(2)}`,
      {
        category: 'operacion',
        beforeValue: `Estado: ${sale.status} · Total $${sale.total.toFixed(2)}`,
        afterValue: `Estado: cancelada · Stock +${restockedUnits}`,
      },
    );

    await batch.commit();
    return { restockedUnits, cashAdjusted, creditReversed };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/sales/${sale.id}`);
  }
}

export async function batchSaveProducts(storeId: string, items: ProductInput[]): Promise<number> {
  const CHUNK_SIZE = 150;
  const actor = currentActor();
  let totalSaved = 0;
  try {
    for (let i = 0; i < items.length; i += CHUNK_SIZE) {
      const slice = items.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      let chunkMovesCount = 0;
      for (const input of slice) {
        const id = makeId('prod');
        const cleanStock = Math.max(0, roundMoney(input.stock));
        const unitCost = Math.max(0, roundMoney(input.costPrice));
        const cleanName = safeStr(input.name, 140);
        const branchWrite = buildBranchStockWrite(
          { stock: cleanStock, branchStocksJson: '' },
          activeBranchOverride.id,
          cleanStock,
        );
        batch.set(doc(db, 'stores', storeId, 'products', id), {
          ownerId: storeId,
          name: cleanName,
          sku: safeStr(input.sku || `SKU-${id.slice(-5)}`, 60),
          barcode: safeStr(input.barcode, 60),
          category: input.category,
          subcategory: safeStr(input.subcategory, 80),
          brand: safeStr(input.brand, 80),
          model: safeStr(input.model, 80),
          location: safeStr(input.location, 80),
          unit: input.unit,
          packSize: Math.max(0, roundMoney(input.packSize ?? 0)),
          taxProfile: (input.taxProfile ?? 'general') as ProductTaxProfile,
          iepsRate:
            (input.taxProfile ?? 'general') === 'ieps'
              ? Math.max(0, Math.min(200, roundMoney(input.iepsRate ?? 8)))
              : 0,
          costPrice: unitCost,
          salePrice: Math.max(0, roundMoney(input.salePrice)),
          wholesalePrice: Math.max(0, roundMoney(input.wholesalePrice ?? 0)),
          wholesaleMinQty: Math.max(0, roundMoney(input.wholesaleMinQty ?? 0)),
          creditPrice: Math.max(0, roundMoney(input.creditPrice ?? input.salePrice)),
          stock: branchWrite.stock,
          branchStocksJson: branchWrite.branchStocksJson,
          branchPricesJson: safeStr(input.branchPricesJson, 2000),
          minStock: Math.max(0, roundMoney(input.minStock)),
          variantSummary: safeStr(input.variantSummary, 120),
          variantsJson: serializeProductVariants(parseProductVariants(input.variantsJson)),
          expiryDate: safeStr(input.expiryDate, 32),
          warrantyMonths: Math.max(0, Math.round(input.warrantyMonths ?? 0)),
          trackSerial: Boolean(input.trackSerial),
          availableSerialsJson: serializeAvailableSerials(parseAvailableSerials(input.availableSerialsJson)),
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (cleanStock > 0) {
          batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
            ownerId: storeId,
            productId: id,
            productName: cleanName,
            type: 'entrada' as MoveType,
            qty: cleanStock,
            previousStock: 0,
            newStock: cleanStock,
            unitCost,
            totalCost: roundMoney(cleanStock * unitCost),
            reason: 'Stock inicial (importación CSV)',
            referenceId: id,
            ...currentBranchFields(),
            userId: actor.uid,
            userName: actor.name,
            createdAt: serverTimestamp(),
          });
          chunkMovesCount += 1;
        }
        totalSaved += 1;
      }
      addAuditToBatch(
        batch,
        storeId,
        'importar_productos',
        'product',
        'csv',
        `[${activeBranchOverride.name}] Importación masiva de ${slice.length} productos (${chunkMovesCount} con entrada inicial en Kardex)`,
      );
      await batch.commit();
    }
    return totalSaved;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/products`);
  }
}

// PHYSICAL INVENTORY COUNT (v1.6.0)
export interface InventoryCountAdjustment {
  product: Product;
  countedStock: number;
  moveType: 'ajuste' | 'merma';
}

export async function batchApplyInventoryCount(
  storeId: string,
  adjustments: InventoryCountAdjustment[],
  reason: string,
): Promise<number> {
  if (adjustments.length === 0) return 0;
  const actor = currentActor();
  const CHUNK_SIZE = 150;
  let applied = 0;
  try {
    for (let i = 0; i < adjustments.length; i += CHUNK_SIZE) {
      const slice = adjustments.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const adj of slice) {
        const prevBranchStock = getProductStockForBranch(adj.product, activeBranchOverride.id);
        const newBranchStock = Math.max(0, roundMoney(adj.countedStock));
        const delta = roundMoney(newBranchStock - prevBranchStock);
        if (Math.abs(delta) < 0.001) continue;
        const branchWrite = buildBranchStockWrite(adj.product, activeBranchOverride.id, newBranchStock);
        batch.update(doc(db, 'stores', storeId, 'products', adj.product.id), {
          stock: branchWrite.stock,
          branchStocksJson: branchWrite.branchStocksJson,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
          ownerId: storeId,
          productId: adj.product.id,
          productName: safeStr(adj.product.name, 140),
          type: delta < 0 ? adj.moveType : 'ajuste',
          qty: delta,
          previousStock: prevBranchStock,
          newStock: newBranchStock,
          unitCost: Math.max(0, roundMoney(adj.product.costPrice)),
          totalCost: roundMoney(delta * Math.max(0, roundMoney(adj.product.costPrice))),
          reason: safeStr(reason || 'Conteo físico de inventario', 200),
          ...currentBranchFields(),
          userId: actor.uid,
          userName: actor.name,
          createdAt: serverTimestamp(),
        });
        applied += 1;
      }
      addAuditToBatch(
        batch,
        storeId,
        'conteo_fisico',
        'product',
        'audit',
        `[${activeBranchOverride.name}] Conteo físico aplicado: ${slice.length} productos ajustados (${safeStr(reason || 'Auditoría', 120)})`,
      );
      await batch.commit();
    }
    return applied;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/products`);
  }
}

// COMBOS, KITS & BUNDLES (v1.8.0)
export interface ComboInput {
  name: string;
  description?: string;
  category: PromotionScope;
  price: number;
  regularPrice: number;
  items: ComboItem[];
  active: boolean;
}

export function parseComboItems(itemsJson: string): ComboItem[] {
  try {
    const parsed = JSON.parse(itemsJson);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((it) => it && typeof it.productId === 'string' && Number(it.qty) > 0)
      .map((it) => ({
        productId: String(it.productId),
        productName: safeStr(String(it.productName ?? ''), 120),
        qty: Math.max(0.05, Number(it.qty) || 1),
        unitPrice: Math.max(0, roundMoney(Number(it.unitPrice) || 0)),
      }));
  } catch {
    return [];
  }
}

export async function saveCombo(storeId: string, input: ComboInput, existingId?: string): Promise<string> {
  const id = existingId ?? makeId('combo');
  const trimmedItems = input.items.slice(0, 20).map((it) => ({
    productId: it.productId,
    productName: safeStr(it.productName, 100),
    qty: Math.max(0.05, Number(it.qty) || 1),
    unitPrice: Math.max(0, roundMoney(it.unitPrice)),
  }));
  const serialized = JSON.stringify(trimmedItems);
  if (serialized.length > 4000) {
    throw new Error('El combo contiene demasiados productos. Reduce la lista.');
  }
  const clean = {
    name: safeStr(input.name, 120),
    description: safeStr(input.description, 240),
    category: input.category,
    price: Math.max(0, roundMoney(input.price)),
    regularPrice: Math.max(0, roundMoney(input.regularPrice)),
    itemsJson: serialized,
    active: Boolean(input.active),
  };
  try {
    if (existingId) {
      await updateDoc(doc(db, 'stores', storeId, 'combos', id), {
        ...clean,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'stores', storeId, 'combos', id), {
        ownerId: storeId,
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, `stores/${storeId}/combos/${id}`);
  }
}

export async function deleteCombo(storeId: string, comboId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'combos', comboId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `stores/${storeId}/combos/${comboId}`);
  }
}

// EXPIRY ALERTS, BATCH ADJUSTMENTS & BARCODE ASSIGNMENT (v1.10.0)
export interface InventoryAdjustmentEntry {
  product: Product;
  mode: 'agregar' | 'quitar' | 'fijar';
  qty: number;
  moveType: 'entrada' | 'salida' | 'merma' | 'ajuste';
  reason: string;
}

export async function batchApplyInventoryAdjustments(
  storeId: string,
  entries: InventoryAdjustmentEntry[],
): Promise<number> {
  if (entries.length === 0) return 0;
  const actor = currentActor();
  const CHUNK_SIZE = 150;
  let applied = 0;
  try {
    for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
      const slice = entries.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      let sliceChanged = 0;
      for (const entry of slice) {
        const cleanQty = Math.max(0, roundMoney(entry.qty));
        const previousStock = getProductStockForBranch(entry.product, activeBranchOverride.id);
        const rawNew =
          entry.mode === 'agregar'
            ? previousStock + cleanQty
            : entry.mode === 'quitar'
            ? Math.max(0, previousStock - cleanQty)
            : cleanQty;
        const newBranchStock = Math.max(0, roundMoney(rawNew));
        const delta = roundMoney(newBranchStock - previousStock);
        if (Math.abs(delta) < 0.001) continue;
        const branchWrite = buildBranchStockWrite(entry.product, activeBranchOverride.id, newBranchStock);

        batch.update(doc(db, 'stores', storeId, 'products', entry.product.id), {
          stock: branchWrite.stock,
          branchStocksJson: branchWrite.branchStocksJson,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
          ownerId: storeId,
          productId: entry.product.id,
          productName: safeStr(entry.product.name, 140),
          type: entry.moveType,
          qty: delta,
          previousStock,
          newStock: newBranchStock,
          unitCost: Math.max(0, roundMoney(entry.product.costPrice)),
          totalCost: roundMoney(delta * Math.max(0, roundMoney(entry.product.costPrice))),
          reason: safeStr(entry.reason || 'Ajuste de inventario', 200),
          ...currentBranchFields(),
          userId: actor.uid,
          userName: actor.name,
          createdAt: serverTimestamp(),
        });
        sliceChanged += 1;
        applied += 1;
      }
      if (sliceChanged > 0) {
        addAuditToBatch(
          batch,
          storeId,
          'ajuste_inventario',
          'product',
          'batch',
          `[${activeBranchOverride.name}] Ajuste de inventario aplicado a ${sliceChanged} producto(s).`,
        );
        await batch.commit();
      }
    }
    return applied;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/products`);
  }
}

export async function updateProductFields(
  storeId: string,
  productId: string,
  patch: Partial<Pick<Product, 'barcode' | 'expiryDate' | 'minStock'>>,
): Promise<void> {
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.barcode !== undefined) clean.barcode = safeStr(patch.barcode, 64);
    if (patch.expiryDate !== undefined) clean.expiryDate = safeStr(patch.expiryDate, 32);
    if (patch.minStock !== undefined) clean.minStock = Math.max(0, roundMoney(patch.minStock));
    await updateDoc(doc(db, 'stores', storeId, 'products', productId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/products/${productId}`);
  }
}

// BANK ACCOUNTS & RECONCILIATION (v1.11.0)
export interface BankAccountInput {
  name: string;
  bankName?: string;
  accountLast4?: string;
  kind: BankAccountKind;
  openingBalance: number;
  currentBalance?: number;
  active: boolean;
}

export async function saveBankAccount(
  storeId: string,
  input: BankAccountInput,
  existing?: BankAccount,
): Promise<string> {
  const id = existing?.id ?? makeId('cta');
  const opening = Math.max(0, roundMoney(Number(input.openingBalance) || 0));
  const cleanName = safeStr(input.name, 100) || 'Cuenta bancaria';
  const cleanBank = safeStr(input.bankName, 80);
  const cleanLast4 = safeStr(input.accountLast4, 16);
  try {
    if (existing) {
      const openingDelta = roundMoney(opening - existing.openingBalance);
      const nextCurrent =
        input.currentBalance !== undefined
          ? roundMoney(input.currentBalance)
          : roundMoney(existing.currentBalance + openingDelta);
      await updateDoc(doc(db, 'stores', storeId, 'bankAccounts', id), {
        name: cleanName,
        bankName: cleanBank,
        accountLast4: cleanLast4,
        kind: input.kind,
        openingBalance: opening,
        currentBalance: nextCurrent,
        active: Boolean(input.active),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'stores', storeId, 'bankAccounts', id), {
        ownerId: storeId,
        name: cleanName,
        bankName: cleanBank,
        accountLast4: cleanLast4,
        kind: input.kind,
        openingBalance: opening,
        currentBalance: opening,
        active: Boolean(input.active),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(
      err,
      existing ? OperationType.UPDATE : OperationType.CREATE,
      `stores/${storeId}/bankAccounts/${id}`,
    );
  }
}

export async function deleteBankAccount(storeId: string, accountId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'bankAccounts', accountId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `stores/${storeId}/bankAccounts/${accountId}`);
  }
}

export function isBankInflow(type: BankMovementType): boolean {
  return type === 'deposito' || type === 'transferencia_in';
}

export async function recordBankMovement(
  storeId: string,
  account: BankAccount,
  input: {
    type: BankMovementType;
    amount: number;
    concept: string;
    date: string;
    reference?: string;
    reconciled?: boolean;
  },
): Promise<string> {
  const actor = currentActor();
  const id = makeId('bmov');
  const amt = roundMoney(Math.max(0, Number(input.amount) || 0));
  if (amt <= 0) {
    throw new Error('El monto del movimiento debe ser mayor a cero.');
  }
  const signedDelta = isBankInflow(input.type) ? amt : -amt;
  const nextBalance = roundMoney(account.currentBalance + signedDelta);
  const concept = safeStr(input.concept, 200) || 'Movimiento bancario';
  const dateStr = safeStr(input.date || todayISO(), 32);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'stores', storeId, 'bankMovements', id), {
      ownerId: storeId,
      accountId: account.id,
      accountName: safeStr(account.name, 100),
      type: input.type,
      amount: amt,
      concept,
      date: dateStr,
      reference: safeStr(input.reference, 80),
      reconciled: Boolean(input.reconciled),
      userId: actor.uid,
      userName: actor.name,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'stores', storeId, 'bankAccounts', account.id), {
      currentBalance: nextBalance,
      updatedAt: serverTimestamp(),
    });
    addAuditToBatch(
      batch,
      storeId,
      `banco_${input.type}`,
      'bankMovement',
      id,
      `${account.name} · ${input.type} $${amt.toFixed(2)} · ${concept}`,
    );
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/bankMovements/${id}`);
  }
}

export async function toggleBankMovementReconciled(
  storeId: string,
  movementId: string,
  reconciled: boolean,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'stores', storeId, 'bankMovements', movementId), {
      reconciled: Boolean(reconciled),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/bankMovements/${movementId}`);
  }
}

export async function deleteBankMovement(
  storeId: string,
  movement: BankMovement,
  account: BankAccount | undefined,
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'stores', storeId, 'bankMovements', movement.id));
    if (account) {
      const revertDelta = isBankInflow(movement.type) ? -movement.amount : movement.amount;
      batch.update(doc(db, 'stores', storeId, 'bankAccounts', account.id), {
        currentBalance: roundMoney(account.currentBalance + revertDelta),
        updatedAt: serverTimestamp(),
      });
    }
    addAuditToBatch(
      batch,
      storeId,
      'eliminar_mov_banco',
      'bankMovement',
      movement.id,
      `Eliminado ${movement.type} $${movement.amount.toFixed(2)} (${movement.accountName})`,
      {
        category: 'operacion',
        beforeValue: `${movement.type} $${movement.amount.toFixed(2)} (${movement.date})`,
        afterValue: 'Eliminado',
      },
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/bankMovements/${movement.id}`);
  }
}

export async function saveAccessCredential(
  storeId: string,
  existingCredentials: AccessCredential[],
  input: {
    operatorId: string;
    username: string;
    displayName: string;
    role: StaffRole;
    password?: string;
    active: boolean;
    allowedBranchIds?: string[];
  },
  existingId?: string,
): Promise<string> {
  const cleanUsername = normalizeUsername(input.username);
  if (!/^[a-z0-9._-]{3,64}$/.test(cleanUsername)) {
    throw new Error('El usuario debe tener entre 3 y 64 caracteres (letras, números, punto, guión o guión bajo).');
  }
  const existing =
    (existingId ? existingCredentials.find((c) => c.id === existingId) : undefined) ??
    existingCredentials.find((c) => c.operatorId === input.operatorId);
  const duplicate = existingCredentials.find(
    (c) => normalizeUsername(c.username) === cleanUsername && c.id !== existing?.id,
  );
  if (duplicate) {
    throw new Error(`El usuario "${cleanUsername}" ya está registrado. Elige otro nombre de usuario.`);
  }
  const rawPassword = input.password ?? '';
  if (!existing && rawPassword.length < 4) {
    throw new Error('La contraseña debe tener al menos 4 caracteres.');
  }
  if (existing && rawPassword.length > 0 && rawPassword.length < 4) {
    throw new Error('La nueva contraseña debe tener al menos 4 caracteres.');
  }

  let salt = existing?.salt ?? '';
  let passwordHash = existing?.passwordHash ?? '';
  let iterations = existing?.iterations ?? PBKDF2_ITERATIONS;
  if (!existing || rawPassword.length >= 4) {
    salt = generateSaltHex(16);
    iterations = PBKDF2_ITERATIONS;
    passwordHash = await hashPasswordPBKDF2(rawPassword, salt, iterations);
  }

  const displayName = safeStr(input.displayName, 100) || 'Usuario';
  const id = existing?.id ?? makeId('cred');
  const path = `stores/${storeId}/accessCredentials/${id}`;
  const cleanBranchIds = Array.isArray(input.allowedBranchIds)
    ? Array.from(
        new Set(
          input.allowedBranchIds
            .map((b) => safeStr(b, 128))
            .filter((b) => b.length >= 1),
        ),
      ).slice(0, 50)
    : undefined;

  try {
    const batch = writeBatch(db);
    const ref = doc(db, 'stores', storeId, 'accessCredentials', id);
    if (existing) {
      batch.update(ref, {
        operatorId: input.operatorId,
        username: cleanUsername,
        displayName,
        role: input.role,
        salt,
        passwordHash,
        iterations,
        active: Boolean(input.active),
        ...(cleanBranchIds !== undefined ? { allowedBranchIds: cleanBranchIds } : {}),
        updatedAt: serverTimestamp(),
      });
      addAuditToBatch(
        batch,
        storeId,
        'actualizar_acceso',
        'accessCredential',
        id,
        `Acceso actualizado para @${cleanUsername} (${displayName})`,
      );
    } else {
      batch.set(ref, {
        ownerId: storeId,
        operatorId: input.operatorId,
        username: cleanUsername,
        displayName,
        role: input.role,
        salt,
        passwordHash,
        iterations,
        active: Boolean(input.active),
        ...(cleanBranchIds && cleanBranchIds.length > 0 ? { allowedBranchIds: cleanBranchIds } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      addAuditToBatch(
        batch,
        storeId,
        'crear_acceso',
        'accessCredential',
        id,
        `Acceso en la nube creado para @${cleanUsername} (${displayName})`,
      );
    }
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, existing ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function toggleAccessCredentialActive(
  storeId: string,
  credId: string,
  active: boolean,
): Promise<void> {
  const path = `stores/${storeId}/accessCredentials/${credId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId, 'accessCredentials', credId), {
      active: Boolean(active),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteAccessCredential(storeId: string, credId: string): Promise<void> {
  const path = `stores/${storeId}/accessCredentials/${credId}`;
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'accessCredentials', credId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function deleteAccessCredentialByOperator(
  storeId: string,
  existingCredentials: AccessCredential[],
  operatorId: string,
): Promise<void> {
  const matches = existingCredentials.filter((c) => c.operatorId === operatorId);
  for (const cred of matches) {
    await deleteAccessCredential(storeId, cred.id);
  }
}

// MULTI-BRANCH MANAGEMENT & STOCK TRANSFERS (v1.18.0)
export interface BranchInput {
  name: string;
  address?: string;
  phone?: string;
  folioPrefix?: string;
  nextFolio?: number;
  active: boolean;
  isDefault?: boolean;
}

export async function saveBranch(
  storeId: string,
  input: BranchInput,
  existingBranch?: Branch,
  forceDocId?: string,
): Promise<string> {
  const cleanName = safeStr(input.name, 100);
  if (!cleanName) {
    throw new Error('Escribe el nombre de la sucursal.');
  }
  const id = existingBranch?.id ?? forceDocId ?? makeId('suc');
  const isDefault = existingBranch ? Boolean(existingBranch.isDefault) : Boolean(input.isDefault);
  const path = `stores/${storeId}/branches/${id}`;
  const cleanPrefix = safeStr(
    (input.folioPrefix ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
    16,
  );
  const cleanNextFolio = Math.max(
    1,
    Math.round(Number(input.nextFolio) || existingBranch?.nextFolio || 1),
  );
  const clean = {
    name: cleanName,
    address: safeStr(input.address, 240),
    phone: safeStr(input.phone, 40),
    folioPrefix: cleanPrefix,
    nextFolio: cleanNextFolio,
    active: Boolean(input.active),
    isDefault,
  };
  try {
    const batch = writeBatch(db);
    if (existingBranch) {
      batch.update(doc(db, 'stores', storeId, 'branches', id), {
        ...clean,
        updatedAt: serverTimestamp(),
      });
      addAuditToBatch(batch, storeId, 'editar_sucursal', 'branch', id, `Sucursal actualizada: ${cleanName}`);
    } else {
      batch.set(doc(db, 'stores', storeId, 'branches', id), {
        ownerId: storeId,
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      addAuditToBatch(batch, storeId, 'crear_sucursal', 'branch', id, `Nueva sucursal creada: ${cleanName}`);
    }
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, existingBranch ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteBranch(storeId: string, branch: Branch): Promise<void> {
  if (branch.isDefault || branch.id === DEFAULT_BRANCH_ID) {
    throw new Error('No puedes eliminar la sucursal principal (Matriz).');
  }
  const path = `stores/${storeId}/branches/${branch.id}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'stores', storeId, 'branches', branch.id));
    addAuditToBatch(batch, storeId, 'eliminar_sucursal', 'branch', branch.id, `Sucursal eliminada: ${branch.name}`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function transferBranchStock(
  storeId: string,
  input: {
    product: Product;
    fromBranch: { id: string; name: string };
    toBranch: { id: string; name: string };
    qty: number;
    notes?: string;
  },
): Promise<void> {
  if (input.fromBranch.id === input.toBranch.id) {
    throw new Error('Elige una sucursal de destino diferente a la de origen.');
  }
  const qty = roundMoney(Math.max(0, Number(input.qty) || 0));
  if (qty <= 0) {
    throw new Error('La cantidad a traspasar debe ser mayor a cero.');
  }
  const fromPrev = getProductStockForBranch(input.product, input.fromBranch.id);
  if (qty > fromPrev + 0.0001) {
    throw new Error(
      `No hay suficiente stock en ${input.fromBranch.name} (${fromPrev} disponibles) para traspasar ${qty}.`,
    );
  }
  const toPrev = getProductStockForBranch(input.product, input.toBranch.id);
  const fromNext = Math.max(0, roundMoney(fromPrev - qty));
  const toNext = roundMoney(toPrev + qty);

  const step1 = buildBranchStockWrite(input.product, input.fromBranch.id, fromNext);
  const step2 = buildBranchStockWrite(step1, input.toBranch.id, toNext);

  const actor = currentActor();
  const transferId = makeId('trasp');
  const noteSuffix = input.notes?.trim() ? ` · ${input.notes.trim()}` : '';
  const path = `stores/${storeId}/products/${input.product.id}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', storeId, 'products', input.product.id), {
      stock: step2.stock,
      branchStocksJson: step2.branchStocksJson,
      updatedAt: serverTimestamp(),
    });
    const transferUnitCost = Math.max(0, roundMoney(input.product.costPrice));
    batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
      ownerId: storeId,
      productId: input.product.id,
      productName: safeStr(input.product.name, 140),
      type: 'salida' as MoveType,
      qty: -qty,
      previousStock: fromPrev,
      newStock: fromNext,
      unitCost: transferUnitCost,
      totalCost: roundMoney(-qty * transferUnitCost),
      reason: safeStr(`Traspaso hacia ${input.toBranch.name}${noteSuffix}`, 200),
      referenceId: transferId,
      branchId: input.fromBranch.id,
      branchName: input.fromBranch.name,
      userId: actor.uid,
      userName: actor.name,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
      ownerId: storeId,
      productId: input.product.id,
      productName: safeStr(input.product.name, 140),
      type: 'entrada' as MoveType,
      qty,
      previousStock: toPrev,
      newStock: toNext,
      unitCost: transferUnitCost,
      totalCost: roundMoney(qty * transferUnitCost),
      reason: safeStr(`Traspaso desde ${input.fromBranch.name}${noteSuffix}`, 200),
      referenceId: transferId,
      branchId: input.toBranch.id,
      branchName: input.toBranch.name,
      userId: actor.uid,
      userName: actor.name,
      createdAt: serverTimestamp(),
    });
    addAuditToBatch(
      batch,
      storeId,
      'traspaso_sucursal',
      'product',
      input.product.id,
      `Traspaso ${qty}x ${input.product.name}: ${input.fromBranch.name} (${fromPrev}→${fromNext}) → ${input.toBranch.name} (${toPrev}→${toNext})`,
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createStockTransferInTransit(
  storeId: string,
  input: {
    product: Product;
    fromBranch: { id: string; name: string };
    toBranch: { id: string; name: string };
    qty: number;
    notes?: string;
  },
): Promise<string> {
  if (input.fromBranch.id === input.toBranch.id) {
    throw new Error('Elige una sucursal de destino diferente a la de origen.');
  }
  const qty = roundMoney(Math.max(0, Number(input.qty) || 0));
  if (qty <= 0) {
    throw new Error('La cantidad a traspasar debe ser mayor a cero.');
  }
  const fromPrev = getProductStockForBranch(input.product, input.fromBranch.id);
  if (qty > fromPrev + 0.0001) {
    throw new Error(
      `No hay suficiente stock en ${input.fromBranch.name} (${fromPrev} disponibles) para enviar ${qty}.`,
    );
  }
  const fromNext = Math.max(0, roundMoney(fromPrev - qty));
  const step1 = buildBranchStockWrite(input.product, input.fromBranch.id, fromNext);
  const actor = currentActor();
  const transferId = makeId('tr');
  const folio = `TR-${Date.now().toString().slice(-5)}`;
  const unitCost = Math.max(0, roundMoney(input.product.costPrice));
  const noteSuffix = input.notes?.trim() ? ` · ${input.notes.trim()}` : '';

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', storeId, 'products', input.product.id), {
      stock: step1.stock,
      branchStocksJson: step1.branchStocksJson,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'stores', storeId, 'stockTransfers', transferId), {
      ownerId: storeId,
      folio,
      productId: input.product.id,
      productName: safeStr(input.product.name, 140),
      sku: safeStr(input.product.sku, 64),
      fromBranchId: input.fromBranch.id,
      fromBranchName: safeStr(input.fromBranch.name, 100),
      toBranchId: input.toBranch.id,
      toBranchName: safeStr(input.toBranch.name, 100),
      qty,
      unitCost,
      status: 'en_transito',
      notes: safeStr(input.notes ?? '', 300),
      sentBy: actor.name,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
      ownerId: storeId,
      productId: input.product.id,
      productName: safeStr(input.product.name, 140),
      type: 'salida' as MoveType,
      qty: -qty,
      previousStock: fromPrev,
      newStock: fromNext,
      unitCost,
      totalCost: roundMoney(-qty * unitCost),
      reason: safeStr(`Traspaso en tránsito ${folio} → ${input.toBranch.name}${noteSuffix}`, 200),
      referenceId: transferId,
      branchId: input.fromBranch.id,
      branchName: input.fromBranch.name,
      userId: actor.uid,
      userName: actor.name,
      createdAt: serverTimestamp(),
    });
    addAuditToBatch(
      batch,
      storeId,
      'traspaso_en_transito',
      'stockTransfer',
      transferId,
      `${folio} · ${qty}x ${input.product.name}: ${input.fromBranch.name} → ${input.toBranch.name}`,
    );
    await batch.commit();
    return transferId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/stockTransfers/${transferId}`);
  }
}

export async function createMultiStockTransferInTransit(
  storeId: string,
  input: {
    fromBranch: { id: string; name: string };
    toBranch: { id: string; name: string };
    lines: { product: Product; qty: number }[];
    notes?: string;
  },
): Promise<{ shipmentFolio: string; transferIds: string[] }> {
  if (input.fromBranch.id === input.toBranch.id) {
    throw new Error('Elige una sucursal de destino diferente a la de origen.');
  }
  const consolidated = new Map<string, { product: Product; qty: number }>();
  for (const line of input.lines) {
    const qty = roundMoney(Math.max(0, Number(line.qty) || 0));
    if (qty <= 0) continue;
    const existing = consolidated.get(line.product.id);
    if (existing) {
      existing.qty = roundMoney(existing.qty + qty);
    } else {
      consolidated.set(line.product.id, { product: line.product, qty });
    }
  }
  const lines = Array.from(consolidated.values());
  if (lines.length === 0) {
    throw new Error('Agrega al menos un artículo con cantidad mayor a cero.');
  }
  for (const l of lines) {
    const fromPrev = getProductStockForBranch(l.product, input.fromBranch.id);
    if (l.qty > fromPrev + 0.0001) {
      throw new Error(
        `No hay suficiente stock de ${l.product.name} en ${input.fromBranch.name} (${fromPrev} disponibles) para enviar ${l.qty}.`,
      );
    }
  }

  const actor = currentActor();
  const shipmentFolio = `TR-${Date.now().toString().slice(-6)}`;
  const noteSuffix = input.notes?.trim() ? ` · ${input.notes.trim()}` : '';
  const transferIds: string[] = [];

  try {
    const batch = writeBatch(db);
    lines.forEach((l, idx) => {
      const fromPrev = getProductStockForBranch(l.product, input.fromBranch.id);
      const fromNext = Math.max(0, roundMoney(fromPrev - l.qty));
      const step1 = buildBranchStockWrite(l.product, input.fromBranch.id, fromNext);
      const transferId = makeId('tr');
      transferIds.push(transferId);
      const lineFolio = lines.length === 1 ? shipmentFolio : safeStr(`${shipmentFolio}-${idx + 1}`, 40);
      const unitCost = Math.max(0, roundMoney(l.product.costPrice));

      batch.update(doc(db, 'stores', storeId, 'products', l.product.id), {
        stock: step1.stock,
        branchStocksJson: step1.branchStocksJson,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'stores', storeId, 'stockTransfers', transferId), {
        ownerId: storeId,
        folio: lineFolio,
        shipmentFolio,
        productId: l.product.id,
        productName: safeStr(l.product.name, 140),
        sku: safeStr(l.product.sku, 64),
        fromBranchId: input.fromBranch.id,
        fromBranchName: safeStr(input.fromBranch.name, 100),
        toBranchId: input.toBranch.id,
        toBranchName: safeStr(input.toBranch.name, 100),
        qty: l.qty,
        unitCost,
        status: 'en_transito',
        notes: safeStr(input.notes ?? '', 300),
        sentBy: actor.name,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
        ownerId: storeId,
        productId: l.product.id,
        productName: safeStr(l.product.name, 140),
        type: 'salida' as MoveType,
        qty: -l.qty,
        previousStock: fromPrev,
        newStock: fromNext,
        unitCost,
        totalCost: roundMoney(-l.qty * unitCost),
        reason: safeStr(`Traspaso en tránsito ${shipmentFolio} → ${input.toBranch.name}${noteSuffix}`, 200),
        referenceId: transferId,
        branchId: input.fromBranch.id,
        branchName: input.fromBranch.name,
        userId: actor.uid,
        userName: actor.name,
        createdAt: serverTimestamp(),
      });
    });

    const totalUnits = roundMoney(lines.reduce((acc, l) => acc + l.qty, 0));
    addAuditToBatch(
      batch,
      storeId,
      'traspaso_en_transito',
      'stockTransfer',
      transferIds[0],
      `${shipmentFolio} · ${lines.length} art. (${totalUnits} pzs): ${input.fromBranch.name} → ${input.toBranch.name}`,
    );
    await batch.commit();
    return { shipmentFolio, transferIds };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/stockTransfers`);
  }
}

export interface ReceiveTransferOptions {
  missingResolution?: TransferMissingResolution;
  discrepancyParty?: TransferDiscrepancyParty;
  discrepancyNotes?: string;
}

export async function receiveStockTransfer(
  storeId: string,
  transfer: StockTransfer,
  product: Product,
  receivedQtyInput: number,
  notes?: string,
  options?: ReceiveTransferOptions,
): Promise<void> {
  if (transfer.status !== 'en_transito') {
    throw new Error('Este traspaso ya fue procesado.');
  }
  const prevReceived = roundMoney(Math.max(0, Number(transfer.receivedQty) || 0));
  const pendingQty = roundMoney(Math.max(0, transfer.qty - prevReceived));
  const receivedNow = roundMoney(Math.max(0, Number(receivedQtyInput) || 0));
  const missingQty = roundMoney(Math.max(0, pendingQty - receivedNow));
  const hasShortage = missingQty > 0.001;
  const resolution: TransferMissingResolution = options?.missingResolution ?? 'regresar_origen';

  if (receivedNow <= 0 && !hasShortage) {
    throw new Error('La cantidad recibida debe ser mayor a cero.');
  }
  if (receivedNow <= 0 && resolution === 'pendiente_transito') {
    throw new Error('Captura al menos 1 unidad recibida o elige cómo cerrar el faltante.');
  }
  if (receivedNow > pendingQty + 0.0001) {
    throw new Error(`No puedes recibir más de lo pendiente (${pendingQty}).`);
  }

  const actor = currentActor();
  const unitCost = Math.max(0, roundMoney(transfer.unitCost || product.costPrice));
  const totalReceived = roundMoney(prevReceived + receivedNow);
  const nowIso = new Date().toISOString();

  // Chain product stock updates cleanly in case origen and destino were read from same snapshot
  let currentProduct = product;
  let productNeedsUpdate = false;
  let latestStockWrite = { stock: product.stock, branchStocksJson: product.branchStocksJson ?? '' };

  try {
    const batch = writeBatch(db);

    if (receivedNow > 0) {
      const toPrev = getProductStockForBranch(currentProduct, transfer.toBranchId);
      const toNext = roundMoney(toPrev + receivedNow);
      latestStockWrite = buildBranchStockWrite(currentProduct, transfer.toBranchId, toNext);
      currentProduct = { ...currentProduct, ...latestStockWrite };
      productNeedsUpdate = true;

      batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
        ownerId: storeId,
        productId: product.id,
        productName: safeStr(product.name, 140),
        type: 'entrada' as MoveType,
        qty: receivedNow,
        previousStock: toPrev,
        newStock: toNext,
        unitCost,
        totalCost: roundMoney(receivedNow * unitCost),
        reason: safeStr(
          `Recepción traspaso ${transfer.folio} desde ${transfer.fromBranchName}${hasShortage ? ` (dif. -${missingQty})` : ''}`,
          200,
        ),
        referenceId: transfer.id,
        branchId: transfer.toBranchId,
        branchName: transfer.toBranchName,
        userId: actor.uid,
        userName: actor.name,
        createdAt: serverTimestamp(),
      });
    }

    let nextStatus: StockTransfer['status'] = 'recibido';
    const transferUpdate: Record<string, unknown> = {
      receivedQty: totalReceived,
      receivedBy: actor.name,
      receivedAt: nowIso,
      updatedAt: serverTimestamp(),
    };
    const extraNotes: string[] = [];
    if (transfer.notes) extraNotes.push(transfer.notes);
    if (notes?.trim()) extraNotes.push(notes.trim());

    if (hasShortage) {
      transferUpdate.missingQty = missingQty;
      transferUpdate.missingResolution = resolution;
      if (resolution === 'regresar_origen') {
        const fromPrev = getProductStockForBranch(currentProduct, transfer.fromBranchId);
        const fromNext = roundMoney(fromPrev + missingQty);
        latestStockWrite = buildBranchStockWrite(currentProduct, transfer.fromBranchId, fromNext);
        currentProduct = { ...currentProduct, ...latestStockWrite };
        productNeedsUpdate = true;

        batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
          ownerId: storeId,
          productId: product.id,
          productName: safeStr(product.name, 140),
          type: 'entrada' as MoveType,
          qty: missingQty,
          previousStock: fromPrev,
          newStock: fromNext,
          unitCost,
          totalCost: roundMoney(missingQty * unitCost),
          reason: safeStr(`Retorno faltante traspaso ${transfer.folio} desde ${transfer.toBranchName}`, 200),
          referenceId: transfer.id,
          branchId: transfer.fromBranchId,
          branchName: transfer.fromBranchName,
          userId: actor.uid,
          userName: actor.name,
          createdAt: serverTimestamp(),
        });
        transferUpdate.discrepancyStatus = 'resuelta';
        extraNotes.push(`Faltante ${missingQty} devuelto a origen`);
      } else if (resolution === 'pendiente_transito') {
        nextStatus = 'en_transito';
        extraNotes.push(`Parcial: ${totalReceived}/${transfer.qty}, restan ${missingQty} en tránsito`);
      } else if (resolution === 'merma') {
        batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
          ownerId: storeId,
          productId: product.id,
          productName: safeStr(product.name, 140),
          type: 'merma' as MoveType,
          qty: -missingQty,
          previousStock: 0,
          newStock: 0,
          unitCost,
          totalCost: roundMoney(-missingQty * unitCost),
          reason: safeStr(`Merma en traslado ${transfer.folio}: ${options?.discrepancyNotes?.trim() || 'faltante confirmado'}`, 200),
          referenceId: transfer.id,
          branchId: transfer.toBranchId,
          branchName: transfer.toBranchName,
          userId: actor.uid,
          userName: actor.name,
          createdAt: serverTimestamp(),
        });
        transferUpdate.discrepancyStatus = 'resuelta';
        if (options?.discrepancyNotes?.trim()) {
          transferUpdate.discrepancyNotes = safeStr(options.discrepancyNotes.trim(), 300);
        }
        extraNotes.push(`Faltante ${missingQty} registrado como merma`);
      } else if (resolution === 'discrepancia') {
        nextStatus = 'con_discrepancia';
        transferUpdate.discrepancyStatus = 'abierta';
        transferUpdate.discrepancyParty = options?.discrepancyParty ?? 'traslado';
        if (options?.discrepancyNotes?.trim()) {
          transferUpdate.discrepancyNotes = safeStr(options.discrepancyNotes.trim(), 300);
        }
        extraNotes.push(`Discrepancia abierta (-${missingQty}, imputable a ${options?.discrepancyParty ?? 'traslado'})`);
      }
    } else {
      transferUpdate.missingQty = 0;
    }

    if (productNeedsUpdate) {
      batch.update(doc(db, 'stores', storeId, 'products', product.id), {
        stock: latestStockWrite.stock,
        branchStocksJson: latestStockWrite.branchStocksJson,
        updatedAt: serverTimestamp(),
      });
    }

    transferUpdate.status = nextStatus;
    transferUpdate.notes = safeStr(extraNotes.join(' · '), 300);
    batch.update(doc(db, 'stores', storeId, 'stockTransfers', transfer.id), transferUpdate);

    addAuditToBatch(
      batch,
      storeId,
      nextStatus === 'con_discrepancia' ? 'traspaso_discrepancia' : 'traspaso_recibido',
      'stockTransfer',
      transfer.id,
      `${transfer.folio} · Recibido ${totalReceived}/${transfer.qty}x ${product.name} (${nextStatus})${hasShortage ? ` · dif. ${missingQty} (${resolution})` : ''}`,
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/stockTransfers/${transfer.id}`);
  }
}

export async function resolveTransferDiscrepancy(
  storeId: string,
  transfer: StockTransfer,
  product: Product,
  action: 'regresar_origen' | 'abonar_destino' | 'merma' | 'cerrar_sin_ajuste',
  notes: string,
): Promise<void> {
  if (transfer.status !== 'con_discrepancia') {
    throw new Error('Este traspaso no tiene una discrepancia abierta.');
  }
  const missingQty = roundMoney(Math.max(0, Number(transfer.missingQty) || (transfer.qty - (transfer.receivedQty ?? 0))));
  const actor = currentActor();
  const unitCost = Math.max(0, roundMoney(transfer.unitCost || product.costPrice));
  const cleanNotes = safeStr(notes.trim(), 300);
  const nowIso = new Date().toISOString();

  try {
    const batch = writeBatch(db);
    let nextReceived = roundMoney(Number(transfer.receivedQty) || 0);
    let actionLabel = 'cerrada sin ajuste';

    if (missingQty > 0.001 && action === 'regresar_origen') {
      const fromPrev = getProductStockForBranch(product, transfer.fromBranchId);
      const fromNext = roundMoney(fromPrev + missingQty);
      const updated = buildBranchStockWrite(product, transfer.fromBranchId, fromNext);
      batch.update(doc(db, 'stores', storeId, 'products', product.id), {
        stock: updated.stock,
        branchStocksJson: updated.branchStocksJson,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
        ownerId: storeId,
        productId: product.id,
        productName: safeStr(product.name, 140),
        type: 'entrada' as MoveType,
        qty: missingQty,
        previousStock: fromPrev,
        newStock: fromNext,
        unitCost,
        totalCost: roundMoney(missingQty * unitCost),
        reason: safeStr(`Resolución discrepancia ${transfer.folio}: devuelto a origen${cleanNotes ? ` · ${cleanNotes}` : ''}`, 200),
        referenceId: transfer.id,
        branchId: transfer.fromBranchId,
        branchName: transfer.fromBranchName,
        userId: actor.uid,
        userName: actor.name,
        createdAt: serverTimestamp(),
      });
      actionLabel = `devuelto ${missingQty} a origen`;
    } else if (missingQty > 0.001 && action === 'abonar_destino') {
      const toPrev = getProductStockForBranch(product, transfer.toBranchId);
      const toNext = roundMoney(toPrev + missingQty);
      const updated = buildBranchStockWrite(product, transfer.toBranchId, toNext);
      batch.update(doc(db, 'stores', storeId, 'products', product.id), {
        stock: updated.stock,
        branchStocksJson: updated.branchStocksJson,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
        ownerId: storeId,
        productId: product.id,
        productName: safeStr(product.name, 140),
        type: 'entrada' as MoveType,
        qty: missingQty,
        previousStock: toPrev,
        newStock: toNext,
        unitCost,
        totalCost: roundMoney(missingQty * unitCost),
        reason: safeStr(`Resolución discrepancia ${transfer.folio}: ingresado a destino${cleanNotes ? ` · ${cleanNotes}` : ''}`, 200),
        referenceId: transfer.id,
        branchId: transfer.toBranchId,
        branchName: transfer.toBranchName,
        userId: actor.uid,
        userName: actor.name,
        createdAt: serverTimestamp(),
      });
      nextReceived = roundMoney(nextReceived + missingQty);
      actionLabel = `ingresado ${missingQty} a destino`;
    } else if (missingQty > 0.001 && action === 'merma') {
      batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
        ownerId: storeId,
        productId: product.id,
        productName: safeStr(product.name, 140),
        type: 'merma' as MoveType,
        qty: -missingQty,
        previousStock: 0,
        newStock: 0,
        unitCost,
        totalCost: roundMoney(-missingQty * unitCost),
        reason: safeStr(`Resolución discrepancia ${transfer.folio}: merma${cleanNotes ? ` · ${cleanNotes}` : ''}`, 200),
        referenceId: transfer.id,
        branchId: transfer.toBranchId,
        branchName: transfer.toBranchName,
        userId: actor.uid,
        userName: actor.name,
        createdAt: serverTimestamp(),
      });
      actionLabel = `registrado ${missingQty} como merma`;
    }

    batch.update(doc(db, 'stores', storeId, 'stockTransfers', transfer.id), {
      status: 'recibido',
      receivedQty: nextReceived,
      missingResolution: action === 'regresar_origen' ? 'regresar_origen' : action === 'merma' ? 'merma' : 'discrepancia',
      discrepancyStatus: 'resuelta',
      discrepancyNotes: safeStr([transfer.discrepancyNotes, cleanNotes || actionLabel].filter(Boolean).join(' · '), 300),
      resolvedBy: actor.name,
      resolvedAt: nowIso,
      notes: safeStr([transfer.notes, `Resuelta: ${actionLabel}`].filter(Boolean).join(' · '), 300),
      updatedAt: serverTimestamp(),
    });

    addAuditToBatch(
      batch,
      storeId,
      'traspaso_discrepancia_resuelta',
      'stockTransfer',
      transfer.id,
      `${transfer.folio} · Discrepancia resuelta: ${actionLabel}`,
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/stockTransfers/${transfer.id}`);
  }
}

export async function cancelStockTransfer(
  storeId: string,
  transfer: StockTransfer,
  product: Product,
  reason = 'Cancelado antes de recepción',
): Promise<void> {
  if (transfer.status !== 'en_transito') {
    throw new Error('Solo se pueden cancelar traspasos en tránsito.');
  }
  const fromPrev = getProductStockForBranch(product, transfer.fromBranchId);
  const fromNext = roundMoney(fromPrev + transfer.qty);
  const updated = buildBranchStockWrite(product, transfer.fromBranchId, fromNext);
  const actor = currentActor();
  const unitCost = Math.max(0, roundMoney(transfer.unitCost || product.costPrice));

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', storeId, 'products', product.id), {
      stock: updated.stock,
      branchStocksJson: updated.branchStocksJson,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'stores', storeId, 'stockTransfers', transfer.id), {
      status: 'cancelado',
      notes: safeStr([transfer.notes, reason].filter(Boolean).join(' · '), 300),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'stores', storeId, 'inventoryMoves', makeId('mov')), {
      ownerId: storeId,
      productId: product.id,
      productName: safeStr(product.name, 140),
      type: 'entrada' as MoveType,
      qty: transfer.qty,
      previousStock: fromPrev,
      newStock: fromNext,
      unitCost,
      totalCost: roundMoney(transfer.qty * unitCost),
      reason: safeStr(`Cancelación traspaso ${transfer.folio}: ${reason}`, 200),
      referenceId: transfer.id,
      branchId: transfer.fromBranchId,
      branchName: transfer.fromBranchName,
      userId: actor.uid,
      userName: actor.name,
      createdAt: serverTimestamp(),
    });
    addAuditToBatch(
      batch,
      storeId,
      'traspaso_cancelado',
      'stockTransfer',
      transfer.id,
      `${transfer.folio} · Devuelto ${transfer.qty}x ${product.name} a ${transfer.fromBranchName}`,
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${storeId}/stockTransfers/${transfer.id}`);
  }
}

// =========================================================================
// v1.31.0: BATCH IMPORT CUSTOMERS / SUPPLIERS & JSON BACKUP RESTORE
// =========================================================================

export async function batchSaveCustomers(storeId: string, items: CustomerInput[]): Promise<number> {
  const validItems = items.filter((it) => safeStr(it.name, 140).length >= 1);
  if (validItems.length === 0) return 0;
  const CHUNK_SIZE = 200;
  let totalSaved = 0;
  try {
    for (let i = 0; i < validItems.length; i += CHUNK_SIZE) {
      const slice = validItems.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const input of slice) {
        const id = makeId('cust');
        batch.set(doc(db, 'stores', storeId, 'customers', id), {
          ownerId: storeId,
          name: safeStr(input.name, 140),
          phone: safeStr(input.phone, 40),
          email: safeStr(input.email, 160),
          address: safeStr(input.address, 240),
          rfcOrId: safeStr(input.rfcOrId, 64),
          references: safeStr(input.references, 240),
          guarantorName: safeStr(input.guarantorName, 140),
          guarantorPhone: safeStr(input.guarantorPhone, 40),
          creditTermDays: Math.max(0, Math.round(Number(input.creditTermDays) || 0)),
          blockOnOverdue: input.blockOnOverdue !== false,
          creditLimit: Math.max(0, roundMoney(input.creditLimit)),
          creditBalance: Math.max(0, roundMoney(input.creditBalance ?? 0)),
          points: Math.max(0, Math.round(Number(input.points) || 0)),
          notes: safeStr(input.notes, 400),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        totalSaved += 1;
      }
      addAuditToBatch(
        batch,
        storeId,
        'importar_clientes',
        'customer',
        'csv',
        `Importación masiva de ${slice.length} clientes desde CSV`,
      );
      await batch.commit();
    }
    return totalSaved;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/customers`);
  }
}

export async function batchSaveSuppliers(storeId: string, items: SupplierInput[]): Promise<number> {
  const validItems = items.filter((it) => safeStr(it.name, 140).length >= 1);
  if (validItems.length === 0) return 0;
  const CHUNK_SIZE = 200;
  let totalSaved = 0;
  try {
    for (let i = 0; i < validItems.length; i += CHUNK_SIZE) {
      const slice = validItems.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const input of slice) {
        const id = makeId('sup');
        batch.set(doc(db, 'stores', storeId, 'suppliers', id), {
          ownerId: storeId,
          name: safeStr(input.name, 140),
          contactName: safeStr(input.contactName, 120),
          phone: safeStr(input.phone, 40),
          email: safeStr(input.email, 160),
          address: safeStr(input.address, 240),
          paymentTermsDays: Math.max(0, Math.round(Number(input.paymentTermsDays) || 0)),
          balanceOwed: Math.max(0, roundMoney(input.balanceOwed ?? 0)),
          notes: safeStr(input.notes, 400),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        totalSaved += 1;
      }
      addAuditToBatch(
        batch,
        storeId,
        'importar_proveedores',
        'supplier',
        'csv',
        `Importación masiva de ${slice.length} proveedores desde CSV`,
      );
      await batch.commit();
    }
    return totalSaved;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}/suppliers`);
  }
}

const VALID_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_USERNAME_RE = /^[a-z0-9._-]{3,64}$/;

const VALID_CATS = ['abarrotes', 'ropa', 'muebles', 'linea_blanca', 'electrodomesticos', 'otros'] as const;
const VALID_PROMO_SCOPES = ['todas', ...VALID_CATS] as const;
const VALID_UNITS = ['pieza', 'kg', 'g', 'litro', 'paquete', 'caja'] as const;
const VALID_TAX_PROFILES = ['general', 'iva_0', 'exento', 'ieps'] as const;
const VALID_STAFF_ROLES = ['owner', 'admin', 'manager', 'cashier', 'seller', 'collector', 'warehouse', 'accountant'] as const;
const VALID_SALE_TYPES = ['contado', 'credito', 'apartado', 'cotizacion'] as const;
const VALID_PAY_METHODS = ['efectivo', 'tarjeta', 'transferencia', 'vales', 'mixto', 'credito'] as const;
const VALID_SIMPLE_METHODS = ['efectivo', 'tarjeta', 'transferencia'] as const;
const VALID_SALE_STATUSES = ['completada', 'pendiente', 'cancelada'] as const;
const VALID_REC_KINDS = ['credito', 'apartado', 'fiado'] as const;
const VALID_REC_FREQ = ['semanal', 'quincenal', 'mensual'] as const;
const VALID_REC_STATUS = ['corriente', 'vencida', 'liquidada'] as const;
const VALID_MERCH_STATUS = ['retenida', 'entregada', 'cancelada'] as const;
const VALID_PAYABLE_STATUS = ['pendiente', 'parcial', 'vencida', 'pagada'] as const;
const VALID_PURCHASE_STATUS = ['recibida', 'pendiente', 'cancelada'] as const;
const VALID_CASH_CATS = ['gasto', 'proveedor', 'retiro', 'fondo', 'cobro', 'otro'] as const;
const VALID_EXPENSE_CATS = ['renta', 'luz', 'agua', 'internet', 'sueldos', 'transporte', 'limpieza', 'papeleria', 'mantenimiento', 'otro'] as const;
const VALID_DELIVERY_STATUS = ['pendiente', 'en_ruta', 'entregada', 'cancelada'] as const;
const VALID_MOVE_TYPES = ['entrada', 'salida', 'venta', 'ajuste', 'merma', 'devolucion', 'compra'] as const;
const VALID_RETURN_RES = ['efectivo', 'transferencia', 'nota_credito', 'cambio'] as const;
const VALID_RETURN_STATUS = ['activa', 'aplicada', 'reembolsada'] as const;
const VALID_WARRANTY_STATUS = ['recibido', 'diagnostico', 'reparacion', 'listo', 'entregado', 'rechazado'] as const;
const VALID_PROMO_KINDS = ['porcentaje', 'monto_fijo', '2x1', 'mayoreo'] as const;
const VALID_BANK_KINDS = ['banco', 'terminal', 'caja_fuerte', 'billetera'] as const;
const VALID_BANK_MOV_TYPES = ['deposito', 'retiro', 'comision', 'transferencia_in', 'transferencia_out'] as const;
const VALID_TRANSFER_STATUS = ['en_transito', 'recibido', 'con_discrepancia', 'cancelado'] as const;
const VALID_MISSING_RES = ['regresar_origen', 'pendiente_transito', 'merma', 'discrepancia'] as const;
const VALID_DISC_PARTY = ['origen', 'destino', 'traslado'] as const;
const VALID_DISC_STATUS = ['abierta', 'resuelta'] as const;

function asRec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function pickEnum<T extends string>(val: unknown, allowed: readonly T[], fallback: T): T {
  return typeof val === 'string' && (allowed as readonly string[]).includes(val) ? (val as T) : fallback;
}

function nonNeg(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? roundMoney(n) : fallback;
}

function anyNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? roundMoney(n) : fallback;
}

function setOptStr(target: Record<string, unknown>, key: string, val: unknown, maxLen: number): void {
  if (typeof val === 'string') {
    const clean = safeStr(val, maxLen);
    if (clean) target[key] = clean;
  }
}

function setOptNum(target: Record<string, unknown>, key: string, val: unknown, minVal = 0): void {
  if (val === undefined || val === null || val === '') return;
  const n = Number(val);
  if (Number.isFinite(n) && n >= minVal) {
    target[key] = roundMoney(n);
  }
}

function setOptBool(target: Record<string, unknown>, key: string, val: unknown): void {
  if (typeof val === 'boolean') target[key] = val;
}

export type BackupCollectionKey =
  | 'branches'
  | 'staff'
  | 'products'
  | 'customers'
  | 'suppliers'
  | 'promotions'
  | 'combos'
  | 'bankAccounts'
  | 'deliveries'
  | 'warranties'
  | 'receivables'
  | 'payables'
  | 'sales'
  | 'purchases'
  | 'cashSessions'
  | 'cashMovements'
  | 'expenses'
  | 'inventoryMoves'
  | 'returns'
  | 'bankMovements'
  | 'stockTransfers'
  | 'auditLogs'
  | 'accessCredentials';

export interface BackupSectionSummary {
  key: BackupCollectionKey;
  label: string;
  count: number;
  updatable: boolean;
}

export interface BackupPreview {
  valid: boolean;
  error?: string;
  storeName?: string;
  hasStoreConfig: boolean;
  totalRecords: number;
  sections: BackupSectionSummary[];
  raw: Record<string, unknown>;
}

const BACKUP_SECTIONS: { key: BackupCollectionKey; label: string; updatable: boolean }[] = [
  { key: 'branches', label: 'Sucursales', updatable: true },
  { key: 'staff', label: 'Personal', updatable: true },
  { key: 'products', label: 'Productos', updatable: true },
  { key: 'customers', label: 'Clientes', updatable: true },
  { key: 'suppliers', label: 'Proveedores', updatable: true },
  { key: 'promotions', label: 'Promociones', updatable: true },
  { key: 'combos', label: 'Combos / Kits', updatable: true },
  { key: 'bankAccounts', label: 'Cuentas bancarias', updatable: true },
  { key: 'deliveries', label: 'Entregas', updatable: true },
  { key: 'warranties', label: 'Garantías', updatable: true },
  { key: 'receivables', label: 'Cuentas por cobrar (CxC)', updatable: true },
  { key: 'payables', label: 'Cuentas por pagar (CxP)', updatable: true },
  { key: 'sales', label: 'Ventas (historial)', updatable: false },
  { key: 'purchases', label: 'Compras y OC', updatable: false },
  { key: 'cashSessions', label: 'Cortes de caja', updatable: false },
  { key: 'cashMovements', label: 'Movimientos de caja', updatable: false },
  { key: 'expenses', label: 'Gastos', updatable: false },
  { key: 'inventoryMoves', label: 'Movimientos Kardex', updatable: false },
  { key: 'returns', label: 'Devoluciones', updatable: false },
  { key: 'bankMovements', label: 'Movimientos bancarios', updatable: false },
  { key: 'stockTransfers', label: 'Traspasos', updatable: false },
  { key: 'auditLogs', label: 'Bitácora de auditoría', updatable: false },
  { key: 'accessCredentials', label: 'Credenciales de acceso', updatable: false },
];

export function inspectBackupPayload(raw: unknown): BackupPreview {
  const obj = asRec(raw);
  if (!obj) {
    return {
      valid: false,
      error: 'El archivo no tiene un formato JSON de respaldo válido de Nexo POS.',
      hasStoreConfig: false,
      totalRecords: 0,
      sections: [],
      raw: {},
    };
  }
  const storeObj = asRec(obj.store);
  const sections: BackupSectionSummary[] = [];
  let totalRecords = 0;
  for (const def of BACKUP_SECTIONS) {
    const arr = Array.isArray(obj[def.key]) ? (obj[def.key] as unknown[]) : [];
    const validCount = arr.filter((item) => {
      const rec = asRec(item);
      return rec && typeof rec.id === 'string' && VALID_DOC_ID_RE.test(rec.id);
    }).length;
    if (validCount > 0) {
      sections.push({ key: def.key, label: def.label, count: validCount, updatable: def.updatable });
      totalRecords += validCount;
    }
  }
  if (!storeObj && totalRecords === 0) {
    return {
      valid: false,
      error: 'El archivo no contiene datos reconocibles de Nexo POS para restaurar.',
      hasStoreConfig: false,
      totalRecords: 0,
      sections: [],
      raw: {},
    };
  }
  return {
    valid: true,
    storeName: storeObj && typeof storeObj.name === 'string' ? storeObj.name : undefined,
    hasStoreConfig: Boolean(storeObj && typeof storeObj.name === 'string' && storeObj.name.trim()),
    totalRecords,
    sections,
    raw: obj,
  };
}

export type BackupRestoreMode = 'only_missing' | 'merge_catalogs';

export interface BackupRestoreResult {
  created: number;
  updated: number;
  skipped: number;
  storeUpdated: boolean;
}

function sanitizeBackupDoc(
  key: BackupCollectionKey,
  rec: Record<string, unknown>,
  storeId: string,
  actor: { uid: string; name: string },
): Record<string, unknown> | null {
  switch (key) {
    case 'branches': {
      const name = safeStr(rec.name as string, 100);
      if (!name) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        name,
        active: rec.active !== false,
        isDefault: Boolean(rec.isDefault),
      };
      setOptStr(docData, 'address', rec.address, 240);
      setOptStr(docData, 'phone', rec.phone, 40);
      setOptStr(docData, 'folioPrefix', rec.folioPrefix, 16);
      setOptNum(docData, 'nextFolio', rec.nextFolio, 1);
      return docData;
    }
    case 'staff': {
      const name = safeStr(rec.name as string, 100);
      const email = safeStr(rec.email as string, 160);
      if (!name || email.length < 3) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        name,
        email,
        role: pickEnum(rec.role, VALID_STAFF_ROLES, 'seller'),
        active: rec.active !== false,
      };
      if (Array.isArray(rec.allowedBranchIds)) {
        const cleaned = Array.from(
          new Set(
            rec.allowedBranchIds
              .filter((x): x is string => typeof x === 'string')
              .map((x) => safeStr(x, 128))
              .filter((x) => x.length >= 1),
          ),
        ).slice(0, 50);
        if (cleaned.length > 0) docData.allowedBranchIds = cleaned;
      }
      return docData;
    }
    case 'products': {
      const name = safeStr(rec.name as string, 140);
      const sku = safeStr(rec.sku as string, 64);
      if (!name || !sku) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        name,
        sku,
        category: pickEnum(rec.category, VALID_CATS, 'otros'),
        unit: pickEnum(rec.unit, VALID_UNITS, 'pieza'),
        costPrice: nonNeg(rec.costPrice, 0),
        salePrice: nonNeg(rec.salePrice, 0),
        stock: nonNeg(rec.stock, 0),
        minStock: nonNeg(rec.minStock, 0),
        active: rec.active !== false,
      };
      setOptStr(docData, 'barcode', rec.barcode, 64);
      setOptStr(docData, 'subcategory', rec.subcategory, 80);
      setOptStr(docData, 'brand', rec.brand, 80);
      setOptStr(docData, 'model', rec.model, 80);
      setOptStr(docData, 'location', rec.location, 80);
      setOptNum(docData, 'packSize', rec.packSize, 0);
      if (typeof rec.taxProfile === 'string' && (VALID_TAX_PROFILES as readonly string[]).includes(rec.taxProfile)) {
        docData.taxProfile = rec.taxProfile;
      }
      setOptNum(docData, 'iepsRate', rec.iepsRate, 0);
      setOptNum(docData, 'wholesalePrice', rec.wholesalePrice, 0);
      setOptNum(docData, 'wholesaleMinQty', rec.wholesaleMinQty, 0);
      setOptNum(docData, 'creditPrice', rec.creditPrice, 0);
      setOptNum(docData, 'reservedStock', rec.reservedStock, 0);
      setOptStr(docData, 'branchStocksJson', rec.branchStocksJson, 2000);
      setOptStr(docData, 'branchPricesJson', rec.branchPricesJson, 2000);
      setOptStr(docData, 'variantSummary', rec.variantSummary, 120);
      setOptStr(docData, 'variantsJson', rec.variantsJson, 4000);
      setOptStr(docData, 'expiryDate', rec.expiryDate, 32);
      setOptNum(docData, 'warrantyMonths', rec.warrantyMonths, 0);
      setOptBool(docData, 'trackSerial', rec.trackSerial);
      setOptStr(docData, 'availableSerialsJson', rec.availableSerialsJson, 4000);
      return docData;
    }
    case 'customers': {
      const name = safeStr(rec.name as string, 140);
      if (!name) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        name,
        phone: safeStr(rec.phone as string, 40),
        creditLimit: nonNeg(rec.creditLimit, 0),
        creditBalance: nonNeg(rec.creditBalance, 0),
        points: Math.max(0, Math.round(Number(rec.points) || 0)),
      };
      setOptStr(docData, 'email', rec.email, 160);
      setOptStr(docData, 'address', rec.address, 240);
      setOptStr(docData, 'rfcOrId', rec.rfcOrId, 64);
      setOptStr(docData, 'references', rec.references, 240);
      setOptStr(docData, 'guarantorName', rec.guarantorName, 140);
      setOptStr(docData, 'guarantorPhone', rec.guarantorPhone, 40);
      setOptNum(docData, 'creditTermDays', rec.creditTermDays, 0);
      setOptBool(docData, 'blockOnOverdue', rec.blockOnOverdue);
      setOptStr(docData, 'notes', rec.notes, 400);
      return docData;
    }
    case 'suppliers': {
      const name = safeStr(rec.name as string, 140);
      if (!name) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        name,
        phone: safeStr(rec.phone as string, 40),
        paymentTermsDays: Math.max(0, Math.round(Number(rec.paymentTermsDays) || 0)),
        balanceOwed: nonNeg(rec.balanceOwed, 0),
      };
      setOptStr(docData, 'contactName', rec.contactName, 120);
      setOptStr(docData, 'email', rec.email, 160);
      setOptStr(docData, 'address', rec.address, 240);
      setOptStr(docData, 'notes', rec.notes, 400);
      return docData;
    }
    case 'promotions': {
      const name = safeStr(rec.name as string, 120);
      if (!name) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        name,
        kind: pickEnum(rec.kind, VALID_PROMO_KINDS, 'porcentaje'),
        value: nonNeg(rec.value, 0),
        scope: pickEnum(rec.scope, VALID_PROMO_SCOPES, 'todas'),
        minAmount: nonNeg(rec.minAmount, 0),
        active: Boolean(rec.active),
      };
      setOptStr(docData, 'startDate', rec.startDate, 32);
      setOptStr(docData, 'endDate', rec.endDate, 32);
      setOptStr(docData, 'notes', rec.notes, 240);
      return docData;
    }
    case 'combos': {
      const name = safeStr(rec.name as string, 120);
      const itemsJson = safeStr(rec.itemsJson as string, 4000);
      if (!name || itemsJson.length < 2) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        name,
        category: pickEnum(rec.category, VALID_PROMO_SCOPES, 'todas'),
        price: nonNeg(rec.price, 0),
        regularPrice: nonNeg(rec.regularPrice, 0),
        itemsJson,
        active: Boolean(rec.active),
      };
      setOptStr(docData, 'description', rec.description, 240);
      return docData;
    }
    case 'bankAccounts': {
      const name = safeStr(rec.name as string, 100);
      if (!name) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        name,
        kind: pickEnum(rec.kind, VALID_BANK_KINDS, 'banco'),
        openingBalance: nonNeg(rec.openingBalance, 0),
        currentBalance: anyNum(rec.currentBalance, 0),
        active: rec.active !== false,
      };
      setOptStr(docData, 'bankName', rec.bankName, 80);
      setOptStr(docData, 'accountLast4', rec.accountLast4, 16);
      return docData;
    }
    case 'deliveries': {
      const folio = safeStr(rec.folio as string, 40);
      const customerName = safeStr(rec.customerName as string, 140);
      const address = safeStr(rec.address as string, 240);
      const itemsSummary = safeStr(rec.itemsSummary as string, 300);
      if (!folio || !customerName || !address || !itemsSummary) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        folio,
        customerName,
        address,
        itemsSummary,
        scheduledDate: safeStr((rec.scheduledDate as string) || todayISO(), 32),
        deliveryFee: nonNeg(rec.deliveryFee, 0),
        status: pickEnum(rec.status, VALID_DELIVERY_STATUS, 'pendiente'),
      };
      setOptStr(docData, 'saleId', rec.saleId, 128);
      setOptStr(docData, 'customerId', rec.customerId, 128);
      setOptStr(docData, 'customerPhone', rec.customerPhone, 40);
      setOptStr(docData, 'driverName', rec.driverName, 100);
      setOptStr(docData, 'recipientName', rec.recipientName, 120);
      setOptStr(docData, 'signatureSvgPath', rec.signatureSvgPath, 6000);
      setOptStr(docData, 'deliveredAt', rec.deliveredAt, 40);
      setOptStr(docData, 'installedNotes', rec.installedNotes, 240);
      setOptStr(docData, 'notes', rec.notes, 300);
      return docData;
    }
    case 'warranties': {
      const folio = safeStr(rec.folio as string, 40);
      const customerName = safeStr(rec.customerName as string, 140);
      const productName = safeStr(rec.productName as string, 140);
      const issue = safeStr(rec.issue as string, 300);
      if (!folio || !customerName || !productName || !issue) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        folio,
        customerName,
        productName,
        purchaseDate: safeStr((rec.purchaseDate as string) || todayISO(), 32),
        warrantyEndDate: safeStr((rec.warrantyEndDate as string) || todayISO(), 32),
        issue,
        repairCost: nonNeg(rec.repairCost, 0),
        status: pickEnum(rec.status, VALID_WARRANTY_STATUS, 'recibido'),
      };
      setOptStr(docData, 'saleFolio', rec.saleFolio, 40);
      setOptStr(docData, 'customerPhone', rec.customerPhone, 40);
      setOptStr(docData, 'serialNumber', rec.serialNumber, 80);
      setOptStr(docData, 'technicianOrProvider', rec.technicianOrProvider, 120);
      setOptStr(docData, 'notes', rec.notes, 300);
      return docData;
    }
    case 'receivables': {
      const folio = safeStr(rec.folio as string, 40);
      const customerId = safeStr(rec.customerId as string, 128);
      const customerName = safeStr(rec.customerName as string, 140);
      if (!folio || !VALID_DOC_ID_RE.test(customerId) || !customerName) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        folio,
        customerId,
        customerName,
        kind: pickEnum(rec.kind, VALID_REC_KINDS, 'credito'),
        originalAmount: nonNeg(rec.originalAmount, 0),
        downPayment: nonNeg(rec.downPayment, 0),
        financedAmount: nonNeg(rec.financedAmount, 0),
        interestRate: Math.min(200, nonNeg(rec.interestRate, 0)),
        totalWithInterest: nonNeg(rec.totalWithInterest, 0),
        paidAmount: nonNeg(rec.paidAmount, 0),
        balanceDue: nonNeg(rec.balanceDue, 0),
        installmentCount: Math.max(1, Math.round(Number(rec.installmentCount) || 1)),
        paidInstallments: Math.max(0, Math.round(Number(rec.paidInstallments) || 0)),
        installmentAmount: nonNeg(rec.installmentAmount, 0),
        frequency: pickEnum(rec.frequency, VALID_REC_FREQ, 'mensual'),
        nextDueDate: safeStr((rec.nextDueDate as string) || todayISO(), 32),
        dueDate: safeStr((rec.dueDate as string) || todayISO(), 32),
        status: pickEnum(rec.status, VALID_REC_STATUS, 'corriente'),
      };
      setOptStr(docData, 'saleId', rec.saleId, 128);
      setOptStr(docData, 'customerPhone', rec.customerPhone, 40);
      setOptNum(docData, 'lateFeeAmount', rec.lateFeeAmount, 0);
      if (typeof rec.merchandiseStatus === 'string' && (VALID_MERCH_STATUS as readonly string[]).includes(rec.merchandiseStatus)) {
        docData.merchandiseStatus = rec.merchandiseStatus;
      }
      setOptBool(docData, 'stockReserved', rec.stockReserved);
      setOptStr(docData, 'notes', rec.notes, 300);
      return docData;
    }
    case 'payables': {
      const supplierId = safeStr(rec.supplierId as string, 128);
      const supplierName = safeStr(rec.supplierName as string, 140);
      const invoiceNumber = safeStr(rec.invoiceNumber as string, 64);
      const concept = safeStr(rec.concept as string, 200);
      if (!VALID_DOC_ID_RE.test(supplierId) || !supplierName || !invoiceNumber || !concept) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        supplierId,
        supplierName,
        invoiceNumber,
        concept,
        originalAmount: nonNeg(rec.originalAmount, 0),
        paidAmount: nonNeg(rec.paidAmount, 0),
        balanceDue: nonNeg(rec.balanceDue, 0),
        issueDate: safeStr((rec.issueDate as string) || todayISO(), 32),
        dueDate: safeStr((rec.dueDate as string) || todayISO(), 32),
        status: pickEnum(rec.status, VALID_PAYABLE_STATUS, 'pendiente'),
      };
      setOptStr(docData, 'purchaseId', rec.purchaseId, 128);
      setOptStr(docData, 'notes', rec.notes, 300);
      return docData;
    }
    case 'sales': {
      const folio = safeStr(rec.folio as string, 40);
      const customerName = safeStr(rec.customerName as string, 140);
      const itemsSummary = safeStr(rec.itemsSummary as string, 400);
      const itemCount = Math.max(1, Math.round(Number(rec.itemCount) || 1));
      if (!folio || !customerName || !itemsSummary) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        folio,
        saleType: pickEnum(rec.saleType, VALID_SALE_TYPES, 'contado'),
        customerName,
        subtotal: nonNeg(rec.subtotal, 0),
        discount: nonNeg(rec.discount, 0),
        tax: nonNeg(rec.tax, 0),
        total: nonNeg(rec.total, 0),
        downPayment: nonNeg(rec.downPayment, 0),
        amountPaid: nonNeg(rec.amountPaid, 0),
        changeGiven: nonNeg(rec.changeGiven, 0),
        balanceDue: nonNeg(rec.balanceDue, 0),
        paymentMethod: pickEnum(rec.paymentMethod, VALID_PAY_METHODS, 'efectivo'),
        itemCount,
        itemsSummary,
        status: pickEnum(rec.status, VALID_SALE_STATUSES, 'completada'),
        userId: actor.uid,
        userName: safeStr((rec.userName as string) || actor.name, 120) || 'Propietario',
      };
      setOptStr(docData, 'customerId', rec.customerId, 128);
      setOptNum(docData, 'paymentBreakdownCash', rec.paymentBreakdownCash, 0);
      setOptNum(docData, 'paymentBreakdownCard', rec.paymentBreakdownCard, 0);
      setOptNum(docData, 'paymentBreakdownTransfer', rec.paymentBreakdownTransfer, 0);
      setOptNum(docData, 'paymentBreakdownVoucher', rec.paymentBreakdownVoucher, 0);
      setOptNum(docData, 'pointsRedeemed', rec.pointsRedeemed, 0);
      setOptNum(docData, 'pointsEarned', rec.pointsEarned, 0);
      setOptStr(docData, 'cashSessionId', rec.cashSessionId, 128);
      setOptStr(docData, 'branchId', rec.branchId, 128);
      setOptStr(docData, 'branchName', rec.branchName, 100);
      setOptStr(docData, 'notes', rec.notes, 300);
      return docData;
    }
    case 'purchases': {
      const folio = safeStr(rec.folio as string, 40);
      const supplierId = safeStr(rec.supplierId as string, 128);
      const supplierName = safeStr(rec.supplierName as string, 140);
      const invoiceNumber = safeStr(rec.invoiceNumber as string, 64);
      const itemsSummary = safeStr(rec.itemsSummary as string, 400);
      if (!folio || !VALID_DOC_ID_RE.test(supplierId) || !supplierName || !invoiceNumber || !itemsSummary) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        folio,
        supplierId,
        supplierName,
        paymentType: rec.paymentType === 'credito' ? 'credito' : 'contado',
        invoiceNumber,
        total: nonNeg(rec.total, 0),
        itemCount: Math.max(1, Math.round(Number(rec.itemCount) || 1)),
        itemsSummary,
        status: pickEnum(rec.status, VALID_PURCHASE_STATUS, 'recibida'),
        userId: actor.uid,
        userName: safeStr((rec.userName as string) || actor.name, 120) || 'Propietario',
      };
      setOptStr(docData, 'linesJson', rec.linesJson, 8000);
      setOptStr(docData, 'branchId', rec.branchId, 128);
      setOptStr(docData, 'branchName', rec.branchName, 100);
      setOptStr(docData, 'notes', rec.notes, 300);
      setOptStr(docData, 'receivedAt', rec.receivedAt, 40);
      return docData;
    }
    case 'cashSessions': {
      const openedBy = safeStr((rec.openedBy as string) || actor.name, 120);
      const openedAt = safeStr((rec.openedAt as string) || new Date().toISOString(), 40);
      if (!openedBy || !openedAt) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        status: rec.status === 'abierta' ? 'abierta' : 'cerrada',
        openingFund: nonNeg(rec.openingFund, 0),
        cashSales: nonNeg(rec.cashSales, 0),
        cardSales: nonNeg(rec.cardSales, 0),
        transferSales: nonNeg(rec.transferSales, 0),
        creditDownPayments: nonNeg(rec.creditDownPayments, 0),
        receivableCollectionsCash: nonNeg(rec.receivableCollectionsCash, 0),
        payablePaymentsCash: nonNeg(rec.payablePaymentsCash, 0),
        cashIn: nonNeg(rec.cashIn, 0),
        cashOut: nonNeg(rec.cashOut, 0),
        expectedCash: anyNum(rec.expectedCash, 0),
        openedBy,
        openedAt,
      };
      setOptNum(docData, 'voucherSales', rec.voucherSales, 0);
      setOptNum(docData, 'countedCash', rec.countedCash, 0);
      if (rec.difference !== undefined && Number.isFinite(Number(rec.difference))) {
        docData.difference = roundMoney(Number(rec.difference));
      }
      setOptStr(docData, 'closedBy', rec.closedBy, 120);
      setOptStr(docData, 'branchId', rec.branchId, 128);
      setOptStr(docData, 'branchName', rec.branchName, 100);
      setOptStr(docData, 'notes', rec.notes, 300);
      setOptStr(docData, 'closedAt', rec.closedAt, 40);
      return docData;
    }
    case 'cashMovements': {
      const cashSessionId = safeStr(rec.cashSessionId as string, 128);
      const description = safeStr(rec.description as string, 240);
      const amount = nonNeg(rec.amount, 0);
      if (!VALID_DOC_ID_RE.test(cashSessionId) || !description || amount <= 0) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        cashSessionId,
        type: rec.type === 'entrada' ? 'entrada' : 'salida',
        category: pickEnum(rec.category, VALID_CASH_CATS, 'otro'),
        amount,
        description,
        userId: actor.uid,
        userName: safeStr((rec.userName as string) || actor.name, 120) || 'Propietario',
      };
      setOptStr(docData, 'branchId', rec.branchId, 128);
      setOptStr(docData, 'branchName', rec.branchName, 100);
      return docData;
    }
    case 'expenses': {
      const description = safeStr(rec.description as string, 240);
      const amount = nonNeg(rec.amount, 0);
      if (!description || amount <= 0) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        category: pickEnum(rec.category, VALID_EXPENSE_CATS, 'otro'),
        description,
        amount,
        method: pickEnum(rec.method, VALID_SIMPLE_METHODS, 'efectivo'),
        date: safeStr((rec.date as string) || todayISO(), 32),
        recurring: Boolean(rec.recurring),
        userId: actor.uid,
      };
      setOptStr(docData, 'cashSessionId', rec.cashSessionId, 128);
      setOptStr(docData, 'branchId', rec.branchId, 128);
      setOptStr(docData, 'branchName', rec.branchName, 100);
      return docData;
    }
    case 'inventoryMoves': {
      const productId = safeStr(rec.productId as string, 128);
      const productName = safeStr(rec.productName as string, 140);
      const reason = safeStr(rec.reason as string, 200);
      if (!VALID_DOC_ID_RE.test(productId) || !productName || !reason) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        productId,
        productName,
        type: pickEnum(rec.type, VALID_MOVE_TYPES, 'ajuste'),
        qty: anyNum(rec.qty, 0),
        previousStock: anyNum(rec.previousStock, 0),
        newStock: anyNum(rec.newStock, 0),
        reason,
        userId: actor.uid,
        userName: safeStr((rec.userName as string) || actor.name, 120) || 'Propietario',
      };
      setOptNum(docData, 'unitCost', rec.unitCost, 0);
      if (rec.totalCost !== undefined && Number.isFinite(Number(rec.totalCost))) {
        docData.totalCost = roundMoney(Number(rec.totalCost));
      }
      setOptStr(docData, 'referenceId', rec.referenceId, 128);
      setOptStr(docData, 'reversedMoveId', rec.reversedMoveId, 128);
      setOptBool(docData, 'isReversal', rec.isReversal);
      setOptStr(docData, 'branchId', rec.branchId, 128);
      setOptStr(docData, 'branchName', rec.branchName, 100);
      return docData;
    }
    case 'returns': {
      const folio = safeStr(rec.folio as string, 40);
      const customerName = safeStr(rec.customerName as string, 140);
      const productName = safeStr(rec.productName as string, 140);
      const reason = safeStr(rec.reason as string, 240);
      const qty = nonNeg(rec.qty, 0);
      if (!folio || !customerName || !productName || !reason || qty <= 0) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        folio,
        customerName,
        productName,
        qty,
        amount: nonNeg(rec.amount, 0),
        resolution: pickEnum(rec.resolution, VALID_RETURN_RES, 'efectivo'),
        reason,
        returnToStock: Boolean(rec.returnToStock),
        status: pickEnum(rec.status, VALID_RETURN_STATUS, 'activa'),
        userId: actor.uid,
        userName: safeStr((rec.userName as string) || actor.name, 120) || 'Propietario',
      };
      setOptStr(docData, 'saleFolio', rec.saleFolio, 40);
      setOptStr(docData, 'customerId', rec.customerId, 128);
      setOptStr(docData, 'productId', rec.productId, 128);
      setOptStr(docData, 'variant', rec.variant, 80);
      setOptStr(docData, 'serialNumber', rec.serialNumber, 80);
      setOptStr(docData, 'cashSessionId', rec.cashSessionId, 128);
      setOptStr(docData, 'branchId', rec.branchId, 128);
      setOptStr(docData, 'branchName', rec.branchName, 100);
      return docData;
    }
    case 'bankMovements': {
      const accountId = safeStr(rec.accountId as string, 128);
      const accountName = safeStr(rec.accountName as string, 100);
      const concept = safeStr(rec.concept as string, 200);
      const amount = nonNeg(rec.amount, 0);
      if (!VALID_DOC_ID_RE.test(accountId) || !accountName || !concept || amount <= 0) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        accountId,
        accountName,
        type: pickEnum(rec.type, VALID_BANK_MOV_TYPES, 'deposito'),
        amount,
        concept,
        date: safeStr((rec.date as string) || todayISO(), 32),
        reconciled: Boolean(rec.reconciled),
        userId: actor.uid,
        userName: safeStr((rec.userName as string) || actor.name, 120) || 'Propietario',
      };
      setOptStr(docData, 'reference', rec.reference, 80);
      return docData;
    }
    case 'stockTransfers': {
      const folio = safeStr(rec.folio as string, 40);
      const productId = safeStr(rec.productId as string, 128);
      const productName = safeStr(rec.productName as string, 140);
      const fromBranchId = safeStr(rec.fromBranchId as string, 128);
      const fromBranchName = safeStr(rec.fromBranchName as string, 100);
      const toBranchId = safeStr(rec.toBranchId as string, 128);
      const toBranchName = safeStr(rec.toBranchName as string, 100);
      const qty = nonNeg(rec.qty, 0);
      if (!folio || !VALID_DOC_ID_RE.test(productId) || !productName || !fromBranchId || !toBranchId || qty <= 0) return null;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        folio,
        productId,
        productName,
        fromBranchId,
        fromBranchName: fromBranchName || 'Origen',
        toBranchId,
        toBranchName: toBranchName || 'Destino',
        qty,
        unitCost: nonNeg(rec.unitCost, 0),
        status: pickEnum(rec.status, VALID_TRANSFER_STATUS, 'recibido'),
        sentBy: safeStr((rec.sentBy as string) || actor.name, 120) || 'Propietario',
      };
      setOptStr(docData, 'sku', rec.sku, 64);
      setOptStr(docData, 'shipmentFolio', rec.shipmentFolio, 40);
      setOptNum(docData, 'receivedQty', rec.receivedQty, 0);
      setOptNum(docData, 'missingQty', rec.missingQty, 0);
      if (typeof rec.missingResolution === 'string' && (VALID_MISSING_RES as readonly string[]).includes(rec.missingResolution)) {
        docData.missingResolution = rec.missingResolution;
      }
      if (typeof rec.discrepancyParty === 'string' && (VALID_DISC_PARTY as readonly string[]).includes(rec.discrepancyParty)) {
        docData.discrepancyParty = rec.discrepancyParty;
      }
      if (typeof rec.discrepancyStatus === 'string' && (VALID_DISC_STATUS as readonly string[]).includes(rec.discrepancyStatus)) {
        docData.discrepancyStatus = rec.discrepancyStatus;
      }
      setOptStr(docData, 'discrepancyNotes', rec.discrepancyNotes, 300);
      setOptStr(docData, 'resolvedBy', rec.resolvedBy, 120);
      setOptStr(docData, 'resolvedAt', rec.resolvedAt, 40);
      setOptStr(docData, 'notes', rec.notes, 300);
      setOptStr(docData, 'receivedBy', rec.receivedBy, 120);
      setOptStr(docData, 'receivedAt', rec.receivedAt, 40);
      return docData;
    }
    case 'auditLogs': {
      const action = safeStr(rec.action as string, 80);
      const entityType = safeStr(rec.entityType as string, 60);
      const entityId = safeStr(rec.entityId as string, 128);
      const summary = safeStr(rec.summary as string, 300);
      if (!action || !entityType || !entityId || !summary) return null;
      const cat = rec.category as string;
      const docData: Record<string, unknown> = {
        ownerId: storeId,
        action,
        entityType,
        entityId,
        summary,
        userId: actor.uid,
        userName: safeStr((rec.userName as string) || actor.name, 120) || 'Propietario',
      };
      if (cat === 'operacion' || cat === 'autorizacion' || cat === 'reimpresion' || cat === 'seguridad') {
        docData.category = cat;
      }
      setOptStr(docData, 'beforeValue', rec.beforeValue, 300);
      setOptStr(docData, 'afterValue', rec.afterValue, 300);
      setOptStr(docData, 'authorizedBy', rec.authorizedBy, 120);
      setOptStr(docData, 'branchName', rec.branchName, 100);
      return docData;
    }
    case 'accessCredentials': {
      const operatorId = safeStr(rec.operatorId as string, 128);
      const username = safeStr(rec.username as string, 64).toLowerCase();
      const displayName = safeStr(rec.displayName as string, 100);
      const salt = safeStr(rec.salt as string, 64);
      const passwordHash = safeStr(rec.passwordHash as string, 128);
      const iterations = Math.round(Number(rec.iterations) || 0);
      if (
        !VALID_DOC_ID_RE.test(operatorId) ||
        !VALID_USERNAME_RE.test(username) ||
        !displayName ||
        salt.length < 16 ||
        passwordHash.length < 32 ||
        iterations < 50000 ||
        iterations > 500000
      ) {
        return null;
      }
      const credDoc: Record<string, unknown> = {
        ownerId: storeId,
        operatorId,
        username,
        displayName,
        role: pickEnum(rec.role, VALID_STAFF_ROLES, 'cashier'),
        salt,
        passwordHash,
        iterations,
        active: rec.active !== false,
      };
      if (Array.isArray(rec.allowedBranchIds)) {
        const cleaned = Array.from(
          new Set(
            rec.allowedBranchIds
              .filter((x): x is string => typeof x === 'string')
              .map((x) => safeStr(x, 128))
              .filter((x) => x.length >= 1),
          ),
        ).slice(0, 50);
        if (cleaned.length > 0) credDoc.allowedBranchIds = cleaned;
      }
      return credDoc;
    }
    default:
      return null;
  }
}

const CREATE_ONLY_NO_UPDATED_AT = new Set<BackupCollectionKey>([
  'inventoryMoves',
  'cashMovements',
  'expenses',
  'bankMovements',
  'auditLogs',
]);

const UPDATE_ALLOWED_KEYS: Partial<Record<BackupCollectionKey, string[]>> = {
  branches: ['name', 'address', 'phone', 'folioPrefix', 'nextFolio', 'active', 'isDefault'],
  staff: ['name', 'email', 'role', 'active', 'allowedBranchIds'],
  products: [
    'name', 'sku', 'barcode', 'category', 'subcategory', 'brand', 'model', 'location', 'unit',
    'packSize', 'taxProfile', 'iepsRate', 'costPrice', 'salePrice', 'wholesalePrice', 'wholesaleMinQty',
    'creditPrice', 'stock', 'reservedStock', 'branchStocksJson', 'branchPricesJson', 'minStock',
    'variantSummary', 'variantsJson', 'expiryDate', 'warrantyMonths', 'trackSerial',
    'availableSerialsJson', 'active',
  ],
  customers: [
    'name', 'phone', 'email', 'address', 'rfcOrId', 'references', 'guarantorName', 'guarantorPhone',
    'creditTermDays', 'blockOnOverdue', 'creditLimit', 'creditBalance', 'points', 'notes',
  ],
  suppliers: ['name', 'contactName', 'phone', 'email', 'address', 'paymentTermsDays', 'balanceOwed', 'notes'],
  promotions: ['name', 'kind', 'value', 'scope', 'minAmount', 'startDate', 'endDate', 'active', 'notes'],
  combos: ['name', 'description', 'category', 'price', 'regularPrice', 'itemsJson', 'active'],
  bankAccounts: ['name', 'bankName', 'accountLast4', 'kind', 'openingBalance', 'currentBalance', 'active'],
  deliveries: ['scheduledDate', 'driverName', 'deliveryFee', 'status', 'recipientName', 'signatureSvgPath', 'deliveredAt', 'installedNotes', 'notes', 'address'],
  warranties: ['status', 'technicianOrProvider', 'repairCost', 'notes'],
  receivables: ['totalWithInterest', 'paidAmount', 'balanceDue', 'paidInstallments', 'nextDueDate', 'status', 'lateFeeAmount', 'merchandiseStatus', 'notes'],
  payables: ['paidAmount', 'balanceDue', 'dueDate', 'status', 'notes'],
};

export async function restoreStoreBackup(
  storeId: string,
  preview: BackupPreview,
  mode: BackupRestoreMode,
  onProgress?: (label: string, pct: number) => void,
): Promise<BackupRestoreResult> {
  if (!preview.valid) {
    throw new Error(preview.error || 'Respaldo no válido.');
  }
  const actor = currentActor();
  const result: BackupRestoreResult = { created: 0, updated: 0, skipped: 0, storeUpdated: false };
  const CHUNK_SIZE = 150;
  const totalSteps = preview.sections.length + (preview.hasStoreConfig && mode === 'merge_catalogs' ? 1 : 0);
  let stepIdx = 0;

  try {
    // 1. Optional store config update (owner only, preserving ownerId/createdAt/appVersion)
    if (preview.hasStoreConfig && mode === 'merge_catalogs') {
      const storeRec = asRec(preview.raw.store);
      if (storeRec) {
        onProgress?.('Actualizando configuración de tienda...', 5);
        const storeRef = doc(db, 'stores', storeId);
        const snap = await getDoc(storeRef);
        if (snap.exists()) {
          const existingData = snap.data() as Record<string, unknown>;
          const updatePayload: Record<string, unknown> = {
            name: safeStr(storeRec.name as string, 120) || String(existingData.name || 'Mi Tienda'),
            currency: safeStr(storeRec.currency as string, 8) || String(existingData.currency || 'MXN'),
            taxRate: Math.min(100, nonNeg(storeRec.taxRate, Number(existingData.taxRate) || 0)),
            nextFolio: Math.max(1, Number(existingData.nextFolio) || 1, Math.round(Number(storeRec.nextFolio) || 1)),
            appVersion: APP_VERSION,
            seeded: typeof storeRec.seeded === 'boolean' ? storeRec.seeded : Boolean(existingData.seeded),
            updatedAt: serverTimestamp(),
          };
          setOptStr(updatePayload, 'phone', storeRec.phone, 40);
          setOptStr(updatePayload, 'address', storeRec.address, 240);
          setOptStr(updatePayload, 'rfc', storeRec.rfc, 24);
          setOptStr(updatePayload, 'taxRegime', storeRec.taxRegime, 120);
          setOptStr(updatePayload, 'postalCode', storeRec.postalCode, 16);
          setOptStr(updatePayload, 'municipality', storeRec.municipality, 80);
          setOptStr(updatePayload, 'state', storeRec.state, 80);
          setOptStr(updatePayload, 'ticketFooter', storeRec.ticketFooter, 240);
          if (storeRec.ticketWidth === '80mm' || storeRec.ticketWidth === '58mm') {
            updatePayload.ticketWidth = storeRec.ticketWidth;
          }
          if (storeRec.posTaxPolicy === 'siempre' || storeRec.posTaxPolicy === 'nunca' || storeRec.posTaxPolicy === 'opcional') {
            updatePayload.posTaxPolicy = storeRec.posTaxPolicy;
          }
          setOptStr(updatePayload, 'invoiceSeries', storeRec.invoiceSeries, 16);
          if (storeRec.invoiceNextFolio !== undefined && Number.isFinite(Number(storeRec.invoiceNextFolio)) && Number(storeRec.invoiceNextFolio) >= 1) {
            updatePayload.invoiceNextFolio = Math.round(Number(storeRec.invoiceNextFolio));
          }
          if (storeRec.quoteValidityDays !== undefined && Number.isFinite(Number(storeRec.quoteValidityDays)) && Number(storeRec.quoteValidityDays) >= 1) {
            updatePayload.quoteValidityDays = Math.min(365, Math.round(Number(storeRec.quoteValidityDays)));
          }
          if (storeRec.defaultCreditInterestRate !== undefined && Number.isFinite(Number(storeRec.defaultCreditInterestRate)) && Number(storeRec.defaultCreditInterestRate) >= 0) {
            updatePayload.defaultCreditInterestRate = Math.min(200, roundMoney(Number(storeRec.defaultCreditInterestRate)));
          }
          if (storeRec.defaultCreditFrequency === 'semanal' || storeRec.defaultCreditFrequency === 'quincenal' || storeRec.defaultCreditFrequency === 'mensual') {
            updatePayload.defaultCreditFrequency = storeRec.defaultCreditFrequency;
          }
          if (storeRec.defaultCreditInstallments !== undefined && Number.isFinite(Number(storeRec.defaultCreditInstallments)) && Number(storeRec.defaultCreditInstallments) >= 1) {
            updatePayload.defaultCreditInstallments = Math.min(60, Math.round(Number(storeRec.defaultCreditInstallments)));
          }
          setOptBool(updatePayload, 'lockCreditTermsForStaff', storeRec.lockCreditTermsForStaff);
          if (storeRec.defaultLateFeePct !== undefined && Number.isFinite(Number(storeRec.defaultLateFeePct)) && Number(storeRec.defaultLateFeePct) >= 0) {
            updatePayload.defaultLateFeePct = Math.min(100, roundMoney(Number(storeRec.defaultLateFeePct)));
          }
          if (storeRec.defaultSellerCommissionPct !== undefined && Number.isFinite(Number(storeRec.defaultSellerCommissionPct)) && Number(storeRec.defaultSellerCommissionPct) >= 0) {
            updatePayload.defaultSellerCommissionPct = Math.min(100, roundMoney(Number(storeRec.defaultSellerCommissionPct)));
          }
          if (storeRec.inventoryBlindPolicy === 'siempre' || storeRec.inventoryBlindPolicy === 'nunca' || storeRec.inventoryBlindPolicy === 'opcional') {
            updatePayload.inventoryBlindPolicy = storeRec.inventoryBlindPolicy;
          }
          if (storeRec.labelFormat === 'carta' || storeRec.labelFormat === 'termica') {
            updatePayload.labelFormat = storeRec.labelFormat;
          }
          setOptNum(updatePayload, 'defaultDeliveryFee', storeRec.defaultDeliveryFee, 0);
          setOptBool(updatePayload, 'allowCashierEditDeliveryFee', storeRec.allowCashierEditDeliveryFee);
          setOptBool(updatePayload, 'blindCashClose', storeRec.blindCashClose);
          setOptNum(updatePayload, 'dailySalesGoal', storeRec.dailySalesGoal, 0);
          setOptBool(updatePayload, 'loyaltyEnabled', storeRec.loyaltyEnabled);
          if (storeRec.loyaltyEarnPerAmount !== undefined && Number.isFinite(Number(storeRec.loyaltyEarnPerAmount)) && Number(storeRec.loyaltyEarnPerAmount) >= 1) {
            updatePayload.loyaltyEarnPerAmount = Math.min(100000, roundMoney(Number(storeRec.loyaltyEarnPerAmount)));
          }
          if (storeRec.loyaltyPointValue !== undefined && Number.isFinite(Number(storeRec.loyaltyPointValue)) && Number(storeRec.loyaltyPointValue) > 0) {
            updatePayload.loyaltyPointValue = Math.min(1000, roundMoney(Number(storeRec.loyaltyPointValue)));
          }
          if (storeRec.outOfStockPolicy === 'permitir' || storeRec.outOfStockPolicy === 'supervisor' || storeRec.outOfStockPolicy === 'bloquear') {
            updatePayload.outOfStockPolicy = storeRec.outOfStockPolicy;
          }
          setOptBool(updatePayload, 'requireSerialOnSale', storeRec.requireSerialOnSale);
          if (storeRec.costMethod === 'ultimo_costo' || storeRec.costMethod === 'promedio_ponderado') {
            updatePayload.costMethod = storeRec.costMethod;
          }
          if (storeRec.transferOverdueDays !== undefined && Number.isFinite(Number(storeRec.transferOverdueDays)) && Number(storeRec.transferOverdueDays) >= 1) {
            updatePayload.transferOverdueDays = Math.min(365, Math.round(Number(storeRec.transferOverdueDays)));
          }
          if (storeRec.roleMaxDiscounts && typeof storeRec.roleMaxDiscounts === 'object') {
            const cleaned: Record<string, number> = { owner: 100 };
            for (const r of ['admin', 'manager', 'cashier', 'seller', 'collector', 'warehouse', 'accountant']) {
              const v = Number((storeRec.roleMaxDiscounts as Record<string, unknown>)[r]);
              if (Number.isFinite(v)) cleaned[r] = Math.max(0, Math.min(100, Math.round(v * 100) / 100));
            }
            updatePayload.roleMaxDiscounts = cleaned;
          }
          if (storeRec.roleCanViewCosts && typeof storeRec.roleCanViewCosts === 'object') {
            const cleaned: Record<string, boolean> = { owner: true };
            for (const r of ['admin', 'manager', 'cashier', 'seller', 'collector', 'warehouse', 'accountant']) {
              const v = (storeRec.roleCanViewCosts as Record<string, unknown>)[r];
              if (typeof v === 'boolean') cleaned[r] = v;
            }
            updatePayload.roleCanViewCosts = cleaned;
          }
          setOptNum(updatePayload, 'maxCashWithdrawalNoAuth', storeRec.maxCashWithdrawalNoAuth, 0);
          setOptBool(updatePayload, 'requireAuthOnReturns', storeRec.requireAuthOnReturns);
          setOptBool(updatePayload, 'requireAuthBelowCost', storeRec.requireAuthBelowCost);
          setOptBool(updatePayload, 'requireAuthWaiveLateFee', storeRec.requireAuthWaiveLateFee);
          await updateDoc(storeRef, updatePayload);
          result.storeUpdated = true;
        }
      }
      stepIdx += 1;
    }

    // 2. Restore each collection present in the backup
    for (const section of preview.sections) {
      const pct = Math.min(95, Math.round(((stepIdx + 0.2) / Math.max(1, totalSteps)) * 100));
      onProgress?.(`Restaurando ${section.label}...`, pct);
      const rawArr = Array.isArray(preview.raw[section.key]) ? (preview.raw[section.key] as unknown[]) : [];
      if (rawArr.length === 0) {
        stepIdx += 1;
        continue;
      }

      // Fetch existing doc IDs so we never violate create vs update rules
      const existingSnap = await getDocs(
        query(collection(db, 'stores', storeId, section.key), where('ownerId', '==', storeId)),
      );
      const existingIds = new Set<string>();
      existingSnap.forEach((d) => existingIds.add(d.id));

      const ops: { kind: 'set' | 'update'; id: string; data: Record<string, unknown> }[] = [];
      const seenInFile = new Set<string>();

      for (const item of rawArr) {
        const rec = asRec(item);
        if (!rec || typeof rec.id !== 'string' || !VALID_DOC_ID_RE.test(rec.id)) {
          result.skipped += 1;
          continue;
        }
        const docId = rec.id;
        if (seenInFile.has(docId)) {
          result.skipped += 1;
          continue;
        }
        seenInFile.add(docId);

        const exists = existingIds.has(docId);
        if (exists) {
          if (mode !== 'merge_catalogs' || !section.updatable) {
            result.skipped += 1;
            continue;
          }
          const sanitized = sanitizeBackupDoc(section.key, rec, storeId, actor);
          const allowed = UPDATE_ALLOWED_KEYS[section.key];
          if (!sanitized || !allowed) {
            result.skipped += 1;
            continue;
          }
          const updateData: Record<string, unknown> = { updatedAt: serverTimestamp() };
          for (const field of allowed) {
            if (field in sanitized) updateData[field] = sanitized[field];
          }
          ops.push({ kind: 'update', id: docId, data: updateData });
        } else {
          const sanitized = sanitizeBackupDoc(section.key, rec, storeId, actor);
          if (!sanitized) {
            result.skipped += 1;
            continue;
          }
          const createData: Record<string, unknown> = {
            ...sanitized,
            createdAt: serverTimestamp(),
          };
          if (!CREATE_ONLY_NO_UPDATED_AT.has(section.key)) {
            createData.updatedAt = serverTimestamp();
          }
          ops.push({ kind: 'set', id: docId, data: createData });
        }
      }

      for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
        const slice = ops.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const op of slice) {
          const ref = doc(db, 'stores', storeId, section.key, op.id);
          if (op.kind === 'update') {
            batch.update(ref, op.data);
            result.updated += 1;
          } else {
            batch.set(ref, op.data);
            result.created += 1;
          }
        }
        await batch.commit();
      }
      stepIdx += 1;
    }

    // 3. Log restore action in audit log
    const auditBatch = writeBatch(db);
    addAuditToBatch(
      auditBatch,
      storeId,
      'restaurar_respaldo',
      'store',
      storeId,
      `Restauración JSON (${mode === 'merge_catalogs' ? 'combinar catálogos' : 'solo faltantes'}): ${result.created} nuevos, ${result.updated} actualizados, ${result.skipped} omitidos`,
    );
    await auditBatch.commit();
    onProgress?.('Restauración completada.', 100);
    return result;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${storeId}`);
  }
}

export const SAMPLE_PRODUCT_IDS = [
  'demo_arr',
  'demo_ace',
  'demo_lec',
  'demo_frij',
  'demo_cam',
  'demo_pan',
  'demo_com',
  'demo_ref',
  'demo_lic',
] as const;
export const SAMPLE_CUSTOMER_ID = 'demo_c1';
export const SAMPLE_SUPPLIER_ID = 'demo_s1';

export async function clearSampleCatalog(storeId: string): Promise<{ deletedCount: number }> {
  if (!auth.currentUser || auth.currentUser.uid !== storeId) {
    throw new Error('Solo el dueño autenticado con la cuenta principal puede eliminar el catálogo de ejemplo.');
  }
  const refs = [
    ...SAMPLE_PRODUCT_IDS.map((id) => doc(db, 'stores', storeId, 'products', id)),
    doc(db, 'stores', storeId, 'customers', SAMPLE_CUSTOMER_ID),
    doc(db, 'stores', storeId, 'suppliers', SAMPLE_SUPPLIER_ID),
  ];

  try {
    const snaps = await Promise.all(refs.map((r) => getDoc(r)));
    const batch = writeBatch(db);
    let deletedCount = 0;
    for (const snap of snaps) {
      if (snap.exists()) {
        batch.delete(snap.ref);
        deletedCount += 1;
      }
    }
    batch.update(doc(db, 'stores', storeId), {
      seeded: false,
      updatedAt: serverTimestamp(),
    });
    addAuditToBatch(
      batch,
      storeId,
      'eliminar_demo',
      'store',
      storeId,
      `Eliminó catálogo inicial de ejemplo (${deletedCount} registro(s) de muestra)`,
    );
    await batch.commit();
    return { deletedCount };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `stores/${storeId}`);
  }
}

export async function resetStoreOperationalData(
  storeId: string,
  onProgress?: (label: string, pct: number) => void,
): Promise<{ deletedDocs: number }> {
  if (!auth.currentUser || auth.currentUser.uid !== storeId) {
    throw new Error('Solo el dueño autenticado con la cuenta principal puede reiniciar los datos de la tienda.');
  }

  try {
    const refsToDelete: ReturnType<typeof doc>[] = [];

    // 1. Nested subcollections + parent docs (sales/items, receivables/payments, payables/payments)
    onProgress?.('Analizando ventas, abonos e historial...', 10);
    const [salesSnap, recSnap, paySnap] = await Promise.all([
      getDocs(query(storeCol(storeId, 'sales'), where('ownerId', '==', storeId))),
      getDocs(query(storeCol(storeId, 'receivables'), where('ownerId', '==', storeId))),
      getDocs(query(storeCol(storeId, 'payables'), where('ownerId', '==', storeId))),
    ]);

    for (const sDoc of salesSnap.docs) {
      const itemsSnap = await getDocs(
        query(collection(db, 'stores', storeId, 'sales', sDoc.id, 'items'), where('ownerId', '==', storeId)),
      );
      itemsSnap.forEach((it) => refsToDelete.push(it.ref));
      refsToDelete.push(sDoc.ref);
    }

    for (const rDoc of recSnap.docs) {
      const paymentsSnap = await getDocs(
        query(collection(db, 'stores', storeId, 'receivables', rDoc.id, 'payments'), where('ownerId', '==', storeId)),
      );
      paymentsSnap.forEach((p) => refsToDelete.push(p.ref));
      refsToDelete.push(rDoc.ref);
    }

    for (const pDoc of paySnap.docs) {
      const paymentsSnap = await getDocs(
        query(collection(db, 'stores', storeId, 'payables', pDoc.id, 'payments'), where('ownerId', '==', storeId)),
      );
      paymentsSnap.forEach((pm) => refsToDelete.push(pm.ref));
      refsToDelete.push(pDoc.ref);
    }

    // 2. Remaining operational collections (keeping store config, branches, bankAccounts, staff, accessCredentials)
    const collectionsToWipe = [
      'products',
      'inventoryMoves',
      'customers',
      'suppliers',
      'purchases',
      'cashSessions',
      'cashMovements',
      'expenses',
      'deliveries',
      'returns',
      'warranties',
      'promotions',
      'combos',
      'bankMovements',
      'stockTransfers',
      'auditLogs',
    ] as const;

    onProgress?.('Recopilando catálogos y movimientos de prueba...', 28);
    const colSnaps = await Promise.all(
      collectionsToWipe.map((colName) =>
        getDocs(query(storeCol(storeId, colName), where('ownerId', '==', storeId))),
      ),
    );
    for (const snap of colSnaps) {
      snap.forEach((d) => refsToDelete.push(d.ref));
    }

    // 3. Delete in batches safely below Firestore 500-write limit
    const CHUNK = 350;
    const totalToDelete = refsToDelete.length;
    for (let i = 0; i < totalToDelete; i += CHUNK) {
      const slice = refsToDelete.slice(i, i + CHUNK);
      const pct = Math.min(85, 35 + Math.round(((i + slice.length) / Math.max(1, totalToDelete)) * 50));
      onProgress?.(`Eliminando registros (${Math.min(totalToDelete, i + slice.length)}/${totalToDelete})...`, pct);
      const batch = writeBatch(db);
      for (const ref of slice) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    // 4. Reset folios, bank balances to openingBalance, and store seeded flag
    onProgress?.('Restableciendo folios y saldos iniciales...', 92);
    const [bankSnap, branchSnap] = await Promise.all([
      getDocs(query(storeCol(storeId, 'bankAccounts'), where('ownerId', '==', storeId))),
      getDocs(query(storeCol(storeId, 'branches'), where('ownerId', '==', storeId))),
    ]);

    const resetBatch = writeBatch(db);
    bankSnap.forEach((bDoc) => {
      const opening = roundMoney(Number(bDoc.data().openingBalance) || 0);
      resetBatch.update(bDoc.ref, {
        currentBalance: opening,
        updatedAt: serverTimestamp(),
      });
    });
    branchSnap.forEach((brDoc) => {
      resetBatch.update(brDoc.ref, {
        nextFolio: 1,
        updatedAt: serverTimestamp(),
      });
    });
    resetBatch.update(doc(db, 'stores', storeId), {
      nextFolio: 1,
      seeded: false,
      updatedAt: serverTimestamp(),
    });
    addAuditToBatch(
      resetBatch,
      storeId,
      'reiniciar_tienda',
      'store',
      storeId,
      `Reinicio operativo en cero (${totalToDelete} registros de prueba eliminados; tienda lista para operar)`,
    );
    await resetBatch.commit();

    // 5. Clear local device draft caches (held POS carts & inventory count drafts)
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(`cajaclara_held_carts_${storeId}`);
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (
          k &&
          (k.startsWith(`cajaclara_inv_count_${storeId}`) ||
            k.startsWith(`cajaclara_inv_count_blind_${storeId}`))
        ) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        window.localStorage.removeItem(k);
      }
    }

    onProgress?.('Tienda lista para operar.', 100);
    return { deletedDocs: totalToDelete };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `stores/${storeId}`);
  }
}
