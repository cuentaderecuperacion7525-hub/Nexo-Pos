import { Branch, NavModule, StaffMember, StaffRole } from '../types';

export interface ActiveOperator {
  id: string;
  name: string;
  username?: string;
  role: StaffRole;
  isOwner: boolean;
  allowedBranchIds?: string[];
}

interface StoredPinEntry {
  hash: string;
  updatedAt: string;
}

type StoredPinMap = Record<string, StoredPinEntry>;

const PINS_PREFIX = 'cajaclara_pins_';
const OPERATOR_PREFIX = 'cajaclara_operator_';

const ALL_MODULES: NavModule[] = [
  'dashboard',
  'pos',
  'sales',
  'invoicing',
  'receivables',
  'payables',
  'banking',
  'catalog',
  'expiries',
  'inventory_count',
  'transfers',
  'expiry_adjustments',
  'combos',
  'customers',
  'purchases',
  'cash',
  'expenses',
  'deliveries',
  'returns',
  'warranties',
  'promotions',
  'reports',
  'staff',
  'updates',
];

export const ROLE_ALLOWED_MODULES: Record<StaffRole, NavModule[]> = {
  owner: ALL_MODULES,
  admin: ALL_MODULES,
  manager: [
    'dashboard',
    'pos',
    'sales',
    'invoicing',
    'receivables',
    'payables',
    'catalog',
    'expiries',
    'inventory_count',
    'transfers',
    'expiry_adjustments',
    'combos',
    'customers',
    'purchases',
    'cash',
    'expenses',
    'deliveries',
    'returns',
    'warranties',
    'promotions',
    'reports',
  ],
  cashier: [
    'pos',
    'sales',
    'cash',
    'returns',
    'warranties',
    'receivables',
    'customers',
    'deliveries',
    'combos',
    'promotions',
    'transfers',
  ],
  seller: [
    'pos',
    'sales',
    'customers',
    'deliveries',
    'warranties',
    'combos',
    'promotions',
  ],
  collector: [
    'receivables',
    'customers',
    'deliveries',
  ],
  warehouse: [
    'catalog',
    'expiries',
    'expiry_adjustments',
    'inventory_count',
    'transfers',
    'combos',
    'purchases',
    'deliveries',
  ],
  accountant: [
    'dashboard',
    'sales',
    'invoicing',
    'receivables',
    'payables',
    'banking',
    'expenses',
    'purchases',
    'reports',
  ],
};

export const ROLE_CAN_CANCEL_SALES: Record<StaffRole, boolean> = {
  owner: true,
  admin: true,
  manager: true,
  cashier: false,
  seller: false,
  collector: false,
  warehouse: false,
  accountant: false,
};

export const ROLE_CAN_ISSUE_INVOICES: Record<StaffRole, boolean> = {
  owner: true,
  admin: true,
  manager: true,
  cashier: false,
  seller: false,
  collector: false,
  warehouse: false,
  accountant: false,
};

export const ROLE_MAX_DISCOUNT_PCT: Record<StaffRole, number> = {
  owner: 100,
  admin: 100,
  manager: 25,
  cashier: 15,
  seller: 10,
  collector: 0,
  warehouse: 0,
  accountant: 0,
};

export const DEFAULT_ROLE_CAN_VIEW_COSTS: Record<StaffRole, boolean> = {
  owner: true,
  admin: true,
  manager: true,
  cashier: false,
  seller: false,
  collector: false,
  warehouse: false,
  accountant: true,
};

export const ALL_STAFF_ROLES: StaffRole[] = [
  'owner',
  'admin',
  'manager',
  'cashier',
  'seller',
  'collector',
  'warehouse',
  'accountant',
];

export function hasAllBranchAccess(op?: ActiveOperator | null): boolean {
  if (!op || op.isOwner || op.role === 'owner') return true;
  return !op.allowedBranchIds || op.allowedBranchIds.length === 0;
}

export function getAllowedBranchesForOperator(
  branches: Branch[],
  op?: ActiveOperator | null,
): Branch[] {
  const active = branches.filter((b) => b.active);
  if (hasAllBranchAccess(op)) return branches;
  const set = new Set(op?.allowedBranchIds ?? []);
  const matched = branches.filter((b) => set.has(b.id));
  return matched.length > 0 ? matched : (active.length > 0 ? active.slice(0, 1) : branches);
}

export function getEffectiveRoleMaxDiscounts(
  store?: { roleMaxDiscounts?: Partial<Record<StaffRole, number>> } | null,
): Record<StaffRole, number> {
  const src = store?.roleMaxDiscounts;
  const out: Record<StaffRole, number> = { ...ROLE_MAX_DISCOUNT_PCT };
  if (src && typeof src === 'object') {
    for (const r of ALL_STAFF_ROLES) {
      if (r === 'owner') {
        out.owner = 100;
        continue;
      }
      const val = src[r];
      if (typeof val === 'number' && Number.isFinite(val)) {
        out[r] = Math.max(0, Math.min(100, Math.round(val * 100) / 100));
      }
    }
  }
  return out;
}

export function getRoleMaxDiscountPct(
  store: { roleMaxDiscounts?: Partial<Record<StaffRole, number>> } | null | undefined,
  role: StaffRole,
): number {
  return getEffectiveRoleMaxDiscounts(store)[role];
}

export function getEffectiveRoleCanViewCosts(
  store?: { roleCanViewCosts?: Partial<Record<StaffRole, boolean>> } | null,
): Record<StaffRole, boolean> {
  const src = store?.roleCanViewCosts;
  const out: Record<StaffRole, boolean> = { ...DEFAULT_ROLE_CAN_VIEW_COSTS };
  if (src && typeof src === 'object') {
    for (const r of ALL_STAFF_ROLES) {
      if (r === 'owner') {
        out.owner = true;
        continue;
      }
      const val = src[r];
      if (typeof val === 'boolean') {
        out[r] = val;
      }
    }
  }
  return out;
}

export function canRoleViewCosts(
  store: { roleCanViewCosts?: Partial<Record<StaffRole, boolean>> } | null | undefined,
  role: StaffRole,
): boolean {
  return getEffectiveRoleCanViewCosts(store)[role];
}

export async function hashPin(storeId: string, pin: string): Promise<string> {
  const input = `${storeId}:${pin.trim()}:cajaclara-v1`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv_${(h >>> 0).toString(16)}`;
}

export function loadPinMap(storeId: string): StoredPinMap {
  try {
    const raw = localStorage.getItem(`${PINS_PREFIX}${storeId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as StoredPinMap) : {};
  } catch {
    return {};
  }
}

export function savePinMap(storeId: string, map: StoredPinMap): void {
  try {
    localStorage.setItem(`${PINS_PREFIX}${storeId}`, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

export async function setOperatorPin(storeId: string, operatorId: string, pin: string): Promise<void> {
  const clean = pin.replace(/\D/g, '').slice(0, 4);
  if (clean.length !== 4) {
    throw new Error('El PIN debe tener exactamente 4 dígitos numéricos.');
  }
  const map = loadPinMap(storeId);
  map[operatorId] = {
    hash: await hashPin(storeId, clean),
    updatedAt: new Date().toISOString(),
  };
  savePinMap(storeId, map);
}

export function clearOperatorPin(storeId: string, operatorId: string): void {
  const map = loadPinMap(storeId);
  delete map[operatorId];
  savePinMap(storeId, map);
}

export function hasPinSet(storeId: string, operatorId: string): boolean {
  const map = loadPinMap(storeId);
  return Boolean(map[operatorId]?.hash);
}

export function hasAnyPinConfigured(storeId: string): boolean {
  return Object.keys(loadPinMap(storeId)).length > 0;
}

export async function verifyOperatorPin(storeId: string, operatorId: string, pin: string): Promise<boolean> {
  const map = loadPinMap(storeId);
  const entry = map[operatorId];
  if (!entry?.hash) return false;
  const candidate = await hashPin(storeId, pin.replace(/\D/g, '').slice(0, 4));
  return candidate === entry.hash;
}

export async function verifySupervisorPin(
  storeId: string,
  staff: StaffMember[],
  pin: string,
): Promise<ActiveOperator | null> {
  const ownerId = 'owner';
  if (await verifyOperatorPin(storeId, ownerId, pin)) {
    return { id: ownerId, name: 'Dueño / Principal', role: 'owner', isOwner: true };
  }
  for (const m of staff) {
    if (!m.active || (m.role !== 'owner' && m.role !== 'admin' && m.role !== 'manager')) continue;
    if (await verifyOperatorPin(storeId, m.id, pin)) {
      return {
        id: m.id,
        name: m.name,
        role: m.role,
        isOwner: m.role === 'owner',
        allowedBranchIds: m.allowedBranchIds,
      };
    }
  }
  return null;
}

export function loadActiveOperator(storeId: string, fallbackName: string): ActiveOperator {
  try {
    const raw = localStorage.getItem(`${OPERATOR_PREFIX}${storeId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as ActiveOperator;
      if (parsed?.id && parsed?.role && parsed?.name) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return { id: 'owner', name: fallbackName || 'Dueño', role: 'owner', isOwner: true };
}

export function saveActiveOperator(storeId: string, op: ActiveOperator): void {
  try {
    localStorage.setItem(`${OPERATOR_PREFIX}${storeId}`, JSON.stringify(op));
  } catch {
    // ignore
  }
}

export function canRoleAccessModule(role: StaffRole, mod: NavModule): boolean {
  return ROLE_ALLOWED_MODULES[role].includes(mod);
}

const SESSION_UNLOCK_PREFIX = 'cajaclara_shift_unlocked_';

export function isOperatorSessionUnlocked(storeId: string): boolean {
  try {
    return sessionStorage.getItem(`${SESSION_UNLOCK_PREFIX}${storeId}`) === '1';
  } catch {
    return false;
  }
}

export function setOperatorSessionUnlocked(storeId: string, unlocked: boolean): void {
  try {
    if (unlocked) {
      sessionStorage.setItem(`${SESSION_UNLOCK_PREFIX}${storeId}`, '1');
    } else {
      sessionStorage.removeItem(`${SESSION_UNLOCK_PREFIX}${storeId}`);
    }
  } catch {
    // ignore storage errors
  }
}

export function getDefaultModuleForRole(role: StaffRole): NavModule {
  if (role === 'cashier' || role === 'seller') return 'pos';
  if (role === 'collector') return 'receivables';
  if (role === 'warehouse') return 'catalog';
  if (role === 'accountant') return 'reports';
  return 'dashboard';
}

export const PBKDF2_ITERATIONS = 100000;

export function normalizeUsername(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
}

export function generateSaltHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
  const buffer = new ArrayBuffer(clean.length / 2);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function hashPasswordPBKDF2(
  password: string,
  saltHex: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(password),
      'PBKDF2',
      false,
      ['deriveBits'],
    );
    const derived = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: hexToBytes(saltHex),
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      256,
    );
    return Array.from(new Uint8Array(derived))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  throw new Error('Tu navegador no soporta cifrado seguro (Web Crypto).');
}

export async function verifyCloudCredential(
  credentials: import('../types').AccessCredential[],
  rawUsername: string,
  password: string,
): Promise<ActiveOperator | null> {
  const username = normalizeUsername(rawUsername);
  if (!username || !password) return null;
  const cred = credentials.find((c) => c.active && normalizeUsername(c.username) === username);
  if (!cred) return null;
  const candidate = await hashPasswordPBKDF2(password, cred.salt, cred.iterations || PBKDF2_ITERATIONS);
  if (!constantTimeEquals(candidate, cred.passwordHash)) return null;
  return {
    id: cred.operatorId,
    name: cred.displayName,
    username: cred.username,
    role: cred.role,
    isOwner: cred.role === 'owner' || cred.operatorId === 'owner',
    allowedBranchIds: cred.allowedBranchIds,
  };
}

export async function verifyCloudSupervisorCredential(
  credentials: import('../types').AccessCredential[],
  rawUsername: string,
  password: string,
): Promise<ActiveOperator | null> {
  const op = await verifyCloudCredential(credentials, rawUsername, password);
  if (!op) return null;
  if (op.role !== 'owner' && op.role !== 'admin' && op.role !== 'manager') return null;
  return op;
}


