import writeXlsxFile, { type CellObject, type Row } from 'write-excel-file/browser';
import { PayFrequency, ProductTaxProfile } from '../types';

export function formatMoney(amount: number, currency = 'MXN'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat('es-MX', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safe);
  } catch {
    return `$${safe.toFixed(2)}`;
  }
}

export function roundMoney(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export function safeStr(value: string | undefined | null, maxLen: number): string {
  return (value ?? '').trim().slice(0, maxLen);
}

export function formatAttendedByName(value: string | undefined | null): string {
  const withoutHandle = (value ?? '')
    .trim()
    .replace(/\s*\(@[^)]*\)\s*$/g, '')
    .trim();
  if (!withoutHandle) return 'Usuario';

  const normalizeWord = (w: string) =>
    w
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  const quotePattern = /"([^"]+)"|“([^”]+)”|'([^']+)'/g;
  const unquotedText = withoutHandle.replace(quotePattern, ' ');
  const unquotedWords = new Set(
    unquotedText
      .split(/\s+/)
      .map(normalizeWord)
      .filter(Boolean),
  );

  const withoutDupQuotes = withoutHandle.replace(
    quotePattern,
    (_full, g1: string | undefined, g2: string | undefined, g3: string | undefined) => {
      const inner = (g1 ?? g2 ?? g3 ?? '').trim();
      if (!inner) return ' ';
      const innerWords = inner.split(/\s+/).map(normalizeWord).filter(Boolean);
      const allRepeated = innerWords.length > 0 && innerWords.every((w) => unquotedWords.has(w));
      return allRepeated ? ' ' : inner;
    },
  );

  const dedupedWords: string[] = [];
  for (const word of withoutDupQuotes.split(/\s+/).filter(Boolean)) {
    const prev = dedupedWords[dedupedWords.length - 1];
    if (prev && normalizeWord(prev) === normalizeWord(word)) continue;
    dedupedWords.push(word);
  }

  return dedupedWords.join(' ').slice(0, 120) || 'Usuario';
}

export function makeId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDaysISO(dateISO: string, days: number): string {
  const base = dateISO ? new Date(`${dateISO}T12:00:00`) : new Date();
  base.setDate(base.getDate() + days);
  const y = base.getFullYear();
  const m = String(base.getMonth() + 1).padStart(2, '0');
  const day = String(base.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addFrequencyISO(dateISO: string, frequency: PayFrequency, periods = 1): string {
  const days = frequency === 'semanal' ? 7 : frequency === 'quincenal' ? 15 : 30;
  return addDaysISO(dateISO, days * periods);
}

export function daysUntil(dateISO: string): number {
  if (!dateISO) return 999;
  const target = new Date(`${dateISO.slice(0, 10)}T12:00:00`).getTime();
  const now = new Date(`${todayISO()}T12:00:00`).getTime();
  return Math.round((target - now) / (1000 * 60 * 60 * 24));
}

export function formatDateShort(dateVal: unknown): string {
  if (!dateVal) return '—';
  let d: Date;
  if (typeof dateVal === 'string') {
    d = dateVal.length === 10 ? new Date(`${dateVal}T12:00:00`) : new Date(dateVal);
  } else if (typeof dateVal === 'object' && dateVal !== null && 'toDate' in dateVal) {
    d = (dateVal as { toDate: () => Date }).toDate();
  } else if (dateVal instanceof Date) {
    d = dateVal;
  } else {
    return '—';
  }
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(dateVal: unknown): string {
  if (!dateVal) return '—';
  let d: Date;
  if (typeof dateVal === 'string') {
    d = new Date(dateVal);
  } else if (typeof dateVal === 'object' && dateVal !== null && 'toDate' in dateVal) {
    d = (dateVal as { toDate: () => Date }).toDate();
  } else if (dateVal instanceof Date) {
    d = dateVal;
  } else {
    return '—';
  }
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-MX', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateTimeISO(dateVal: unknown): string {
  if (!dateVal) return '—';
  let d: Date;
  if (typeof dateVal === 'string') {
    d = new Date(dateVal);
  } else if (typeof dateVal === 'object' && dateVal !== null && 'toDate' in dateVal) {
    d = (dateVal as { toDate: () => Date }).toDate();
  } else if (dateVal instanceof Date) {
    d = dateVal;
  } else {
    return '—';
  }
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function toTimestampMs(dateVal: unknown): number {
  if (!dateVal) return 0;
  if (typeof dateVal === 'string') {
    const t = new Date(dateVal).getTime();
    return Number.isNaN(t) ? 0 : t;
  }
  if (typeof dateVal === 'object' && dateVal !== null && 'toMillis' in dateVal) {
    return (dateVal as { toMillis: () => number }).toMillis();
  }
  if (typeof dateVal === 'object' && dateVal !== null && 'seconds' in dateVal) {
    return (dateVal as { seconds: number }).seconds * 1000;
  }
  return 0;
}

export function toISODateOnly(dateVal: unknown): string {
  if (!dateVal) return '';
  if (typeof dateVal === 'string') {
    if (/^\d{4}-\d{2}-\d{2}/.test(dateVal)) return dateVal.slice(0, 10);
    const parsed = new Date(dateVal);
    if (Number.isNaN(parsed.getTime())) return '';
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
  }
  let d: Date | null = null;
  if (dateVal instanceof Date) {
    d = dateVal;
  } else if (typeof dateVal === 'object' && dateVal !== null && 'toDate' in dateVal) {
    d = (dateVal as { toDate: () => Date }).toDate();
  } else if (typeof dateVal === 'object' && dateVal !== null && 'seconds' in dateVal) {
    d = new Date((dateVal as { seconds: number }).seconds * 1000);
  }
  if (!d || Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function isDateInClosedPeriod(dateVal: unknown, closedPeriodUntil?: string): boolean {
  const cutoff = (closedPeriodUntil ?? '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoff)) return false;
  const iso = toISODateOnly(dateVal);
  if (!iso) return false;
  return iso <= cutoff;
}

export function isBranchFrozenForInventory(
  store: { inventoryFreezeActive?: boolean; inventoryFreezeBranchIds?: string[] } | null | undefined,
  branchId?: string,
): boolean {
  if (!store) return false;
  if (store.inventoryFreezeActive) return true;
  if (branchId && Array.isArray(store.inventoryFreezeBranchIds)) {
    return store.inventoryFreezeBranchIds.includes(branchId);
  }
  return false;
}

export function isOverdue(dueDate: string, balanceDue: number): boolean {
  if (balanceDue <= 0.009) return false;
  return daysUntil(dueDate) < 0;
}

export function agingBucket(dueDate: string, balanceDue: number): 'pagada' | 'corriente' | '1-30' | '31-60' | '+60' {
  if (balanceDue <= 0.009) return 'pagada';
  const overdueDays = -daysUntil(dueDate);
  if (overdueDays <= 0) return 'corriente';
  if (overdueDays <= 30) return '1-30';
  if (overdueDays <= 60) return '31-60';
  return '+60';
}

export function whatsappUrl(phone: string | undefined, message: string): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  const encoded = encodeURIComponent(message);
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function exportCSV(filename: string, headers: string[], rows: (string | number | boolean | undefined)[][]): void {
  const escapeCell = (cell: string | number | boolean | undefined) => {
    const s = String(cell ?? '');
    if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export type ExcelCellInput = string | number | boolean | undefined | null;

export function exportExcel(
  filename: string,
  headers: string[],
  rows: ExcelCellInput[][],
  sheetName = 'Datos',
): void {
  const xlsxName = `${filename.replace(/\.csv$/i, '').replace(/\.xlsx$/i, '')}.xlsx`;
  const cleanSheetName = sheetName.replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || 'Datos';

  const sanitizeFormula = (val: string): string => {
    if (/^[=+\-@\t\r]/.test(val)) return `'${val}`;
    return val;
  };

  const headerRow: Row = headers.map((h) => ({
    value: String(h),
    type: String,
    fontWeight: 'bold',
    backgroundColor: '#0D6E62',
    textColor: '#FFFFFF',
    alignVertical: 'center',
  }));

  const colWidths = headers.map((h) => Math.max(12, String(h).length + 3));

  const dataRows: Row[] = rows.map((row) =>
    headers.map((_, colIdx): CellObject => {
      const cell = row[colIdx];
      if (cell === undefined || cell === null || cell === '') {
        return { value: '', type: String };
      }
      if (typeof cell === 'number') {
        if (!Number.isFinite(cell)) return { value: '', type: String };
        const formattedLen = cell.toLocaleString('en-US', { maximumFractionDigits: 2 }).length + 2;
        if (formattedLen > colWidths[colIdx]) colWidths[colIdx] = Math.min(48, formattedLen);
        return {
          value: cell,
          type: Number,
          format: Number.isInteger(cell) ? '#,##0' : '#,##0.00',
        };
      }
      if (typeof cell === 'boolean') {
        return { value: cell ? 'Sí' : 'No', type: String };
      }
      const str = sanitizeFormula(String(cell));
      if (str.length + 2 > colWidths[colIdx]) colWidths[colIdx] = Math.min(48, str.length + 2);
      return { value: str, type: String };
    }),
  );

  const columns = colWidths.map((w) => ({ width: Math.min(48, Math.max(12, w)) }));

  void writeXlsxFile([headerRow, ...dataRows], {
    sheet: cleanSheetName,
    columns,
  })
    .toFile(xlsxName)
    .catch((err) => {
      console.error('Error al generar Excel:', err);
    });
}

export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if ((ch === ',' || ch === ';') && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseFlexibleNumber(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback;
  const cleaned = raw.trim().replace(/[$\s]/g, '');
  if (!cleaned) return fallback;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

export interface TaxBreakdown {
  totalTax: number;
  ivaTax: number;
  iepsTax: number;
  hasMixedRates: boolean;
}

export function calculateCartTaxes(
  items: {
    product: { taxProfile?: ProductTaxProfile; iepsRate?: number };
    qty: number;
    unitPrice: number;
    discount: number;
  }[],
  orderLevelDiscount: number,
  storeTaxRate: number,
  applyTax: boolean,
): TaxBreakdown {
  if (!applyTax || items.length === 0) {
    return { totalTax: 0, ivaTax: 0, iepsTax: 0, hasMixedRates: false };
  }
  const lineGrosses = items.map((it) => Math.max(0, roundMoney(it.qty * it.unitPrice - it.discount)));
  const grossSum = roundMoney(lineGrosses.reduce((a, b) => a + b, 0));
  if (grossSum <= 0) {
    return { totalTax: 0, ivaTax: 0, iepsTax: 0, hasMixedRates: false };
  }
  const extraDiscount = Math.min(grossSum, Math.max(0, orderLevelDiscount));
  const netRatio = Math.max(0, (grossSum - extraDiscount) / grossSum);
  const safeStoreRate = Math.max(0, Number(storeTaxRate) || 0);

  let ivaSum = 0;
  let iepsSum = 0;
  let hasMixedRates = false;

  for (let i = 0; i < items.length; i += 1) {
    const netBase = lineGrosses[i] * netRatio;
    const profile = items[i].product.taxProfile ?? 'general';
    if (profile !== 'general') hasMixedRates = true;
    if (profile === 'iva_0' || profile === 'exento') {
      continue;
    }
    if (profile === 'ieps') {
      const iepsPct = Math.max(0, Number(items[i].product.iepsRate ?? 8) || 0);
      iepsSum += netBase * (iepsPct / 100);
      ivaSum += netBase * (safeStoreRate / 100);
    } else {
      ivaSum += netBase * (safeStoreRate / 100);
    }
  }

  const ivaTax = roundMoney(ivaSum);
  const iepsTax = roundMoney(iepsSum);
  return {
    totalTax: roundMoney(ivaTax + iepsTax),
    ivaTax,
    iepsTax,
    hasMixedRates,
  };
}

function spanishGroupToWords(n: number): string {
  const units = ['', 'UN', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE'];
  const teens = [
    'DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE',
    'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE',
  ];
  const twenties = [
    'VEINTE', 'VEINTIÚN', 'VEINTIDÓS', 'VEINTITRÉS', 'VEINTICUATRO',
    'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE',
  ];
  const tens = ['', '', 'VEINTE', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
  const hundreds = [
    '', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS',
    'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS',
  ];

  if (n === 0) return '';
  if (n === 100) return 'CIEN';

  const parts: string[] = [];
  const c = Math.floor(n / 100);
  const rem = n % 100;
  if (c > 0) parts.push(hundreds[c]);
  if (rem >= 10 && rem <= 19) {
    parts.push(teens[rem - 10]);
  } else if (rem >= 20 && rem <= 29) {
    parts.push(twenties[rem - 20]);
  } else {
    const t = Math.floor(rem / 10);
    const u = rem % 10;
    if (t > 0 && u > 0) parts.push(`${tens[t]} Y ${units[u]}`);
    else if (t > 0) parts.push(tens[t]);
    else if (u > 0) parts.push(units[u]);
  }
  return parts.join(' ');
}

export function numberToSpanishWords(amount: number, currency = 'MXN'): string {
  const safe = Math.max(0, Number.isFinite(amount) ? amount : 0);
  const totalCents = Math.round(safe * 100);
  const integer = Math.floor(totalCents / 100);
  const cents = String(totalCents % 100).padStart(2, '0');

  const cur = (currency || 'MXN').toUpperCase();
  const [sing, plur] =
    cur === 'USD'
      ? ['DÓLAR', 'DÓLARES']
      : cur === 'GTQ'
        ? ['QUETZAL', 'QUETZALES']
        : cur === 'PEN'
          ? ['SOL', 'SOLES']
          : ['PESO', 'PESOS'];

  let words = '';
  if (integer === 0) {
    words = 'CERO';
  } else {
    const millions = Math.floor(integer / 1_000_000);
    const thousands = Math.floor((integer % 1_000_000) / 1000);
    const rest = integer % 1000;
    const chunks: string[] = [];

    if (millions > 0) {
      chunks.push(millions === 1 ? 'UN MILLÓN' : `${spanishGroupToWords(millions)} MILLONES`);
      if (thousands === 0 && rest === 0) chunks.push('DE');
    }
    if (thousands > 0) {
      chunks.push(thousands === 1 ? 'MIL' : `${spanishGroupToWords(thousands)} MIL`);
    }
    if (rest > 0) {
      chunks.push(spanishGroupToWords(rest));
    }
    words = chunks.join(' ');
  }

  const unitLabel = integer === 1 ? sing : plur;
  return `${words} ${unitLabel} ${cents}/100 ${cur}`;
}
