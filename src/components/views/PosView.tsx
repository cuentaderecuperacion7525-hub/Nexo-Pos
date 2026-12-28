import { useEffect, useMemo, useRef, useState } from 'react';
import { Award, Boxes, Building2, Camera, FileText, Minus, Pause, Play, Plus, RotateCcw, Search, ShoppingCart, Tag, Trash2, X } from 'lucide-react';
import {
  Branch,
  CartItem,
  CATEGORY_LABELS,
  Combo,
  Customer,
  PayFrequency,
  PaymentMethod,
  PRODUCT_TAX_LABELS,
  Product,
  ProductCategory,
  Promotion,
  Receivable,
  ReturnRecord,
  Sale,
  SaleItem,
  SaleType,
  StoreSnapshot,
  UNIT_LABELS,
} from '../../types';
import { addDaysISO, addFrequencyISO, calculateCartTaxes, formatMoney, isOverdue, makeId, roundMoney, todayISO } from '../../utils/format';
import {
  DEFAULT_BRANCH_ID,
  findProductByCode,
  formatVariantLabel,
  getAvailableStock,
  getProductPricesForBranch,
  getProductStockForBranch,
  parseAvailableSerials,
  parseComboItems,
  parseProductVariants,
  processCheckout,
  updateReturnStatus,
} from '../../services/posStore';
import { TicketModal } from '../TicketModal';
import { BarcodeScannerModal } from '../BarcodeScannerModal';
import { BranchStockModal } from '../BranchStockModal';

interface PosViewProps {
  storeId: string;
  data: StoreSnapshot;
  allProducts?: Product[];
  activeBranch?: Branch | null;
  onReload: () => Promise<void>;
  onProductFound?: (product: Product) => void;
  onGoToCash: () => void;
  pendingQuote?: { sale: Sale; items: SaleItem[] } | null;
  onQuoteConsumed?: () => void;
  initialSaleType?: SaleType | null;
  onInitialSaleTypeConsumed?: () => void;
  maxDiscountPct?: number;
  canOverrideCreditTerms?: boolean;
  canEditDeliveryFee?: boolean;
  onRequestSupervisorAuth?: (onAuthorized: () => void, reason?: string) => void;
}

const CATEGORIES: ('todas' | ProductCategory)[] = [
  'todas',
  'abarrotes',
  'ropa',
  'muebles',
  'linea_blanca',
  'electrodomesticos',
  'otros',
];

interface HeldCartItem {
  productId: string;
  qty: number;
  unitPrice: number;
  discount: number;
  serialNumber: string;
  variant: string;
}

interface HeldCart {
  id: string;
  label: string;
  savedAt: string;
  saleType: SaleType;
  customerId: string;
  globalDiscount: string;
  applyTax: boolean;
  notes: string;
  appliedPromoId: string | null;
  appliedCreditNoteId: string | null;
  items: HeldCartItem[];
  totalPreview: number;
}

function loadHeldCarts(storeId: string): HeldCart[] {
  try {
    const raw = localStorage.getItem(`cajaclara_held_carts_${storeId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HeldCart[]) : [];
  } catch {
    return [];
  }
}

function saveHeldCarts(storeId: string, list: HeldCart[]): void {
  try {
    localStorage.setItem(`cajaclara_held_carts_${storeId}`, JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
}

export function PosView({
  storeId,
  data,
  allProducts,
  activeBranch,
  onReload,
  onProductFound,
  onGoToCash,
  pendingQuote,
  onQuoteConsumed,
  initialSaleType,
  onInitialSaleTypeConsumed,
  maxDiscountPct = 100,
  canOverrideCreditTerms = true,
  canEditDeliveryFee = true,
  onRequestSupervisorAuth,
}: PosViewProps) {
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<'todas' | ProductCategory>('todas');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartOpenMobile, setCartOpenMobile] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [stockModalProduct, setStockModalProduct] = useState<Product | null>(null);
  const activeBranches = useMemo(
    () => data.branches.filter((b) => b.active),
    [data.branches],
  );
  const defaultBranchId = useMemo(
    () => data.branches.find((b) => b.isDefault)?.id ?? DEFAULT_BRANCH_ID,
    [data.branches],
  );
  const currentBranchId = activeBranch?.id ?? defaultBranchId;
  const rawProductMap = useMemo(
    () => new Map((allProducts ?? data.products).map((rp) => [rp.id, rp])),
    [allProducts, data.products],
  );
  const [searchingCode, setSearchingCode] = useState(false);
  const [manualSerialIds, setManualSerialIds] = useState<Record<string, boolean>>({});
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Checkout state
  const [saleType, setSaleType] = useState<SaleType>('contado');
  const [customerId, setCustomerId] = useState('');
  const [globalDiscount, setGlobalDiscount] = useState('0');
  const [applyTax, setApplyTax] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('efectivo');
  const [cashPaid, setCashPaid] = useState('');
  const [cardPaid, setCardPaid] = useState('');
  const [transferPaid, setTransferPaid] = useState('');
  const [voucherPaid, setVoucherPaid] = useState('');
  const [pointsToRedeem, setPointsToRedeem] = useState('0');

  // Credit / Layaway options
  const defaultCreditInterestRate = Math.max(0, Math.min(200, Number(data.store?.defaultCreditInterestRate) || 0));
  const defaultCreditInstallments = Math.max(1, Math.min(60, Math.round(Number(data.store?.defaultCreditInstallments) || 4)));
  const defaultCreditFrequency: PayFrequency =
    data.store?.defaultCreditFrequency === 'semanal' || data.store?.defaultCreditFrequency === 'mensual'
      ? data.store.defaultCreditFrequency
      : 'quincenal';

  const [downPayment, setDownPayment] = useState('');
  const [interestRate, setInterestRate] = useState(() => String(defaultCreditInterestRate));
  const [installmentCount, setInstallmentCount] = useState(() => String(defaultCreditInstallments));
  const [frequency, setFrequency] = useState<PayFrequency>(defaultCreditFrequency);
  const [firstDueDate, setFirstDueDate] = useState(() => addFrequencyISO(todayISO(), defaultCreditFrequency, 1));

  // Delivery option
  const defaultDeliveryFee = Math.max(0, Number(data.store?.defaultDeliveryFee) || 0);
  const loyaltyEnabled = data.store?.loyaltyEnabled !== false;
  const loyaltyEarnPerAmount = Math.max(1, Number(data.store?.loyaltyEarnPerAmount) || 20);
  const loyaltyPointValue = Math.max(0.01, Number(data.store?.loyaltyPointValue) || 1);

  const [createDelivery, setCreateDelivery] = useState(false);
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryDate, setDeliveryDate] = useState(todayISO());
  const [deliveryFee, setDeliveryFee] = useState(() => String(defaultDeliveryFee));
  const effectiveDeliveryFee = canEditDeliveryFee
    ? Math.max(0, Number(deliveryFee) || 0)
    : defaultDeliveryFee;
  const [notes, setNotes] = useState('');
  const [appliedPromoId, setAppliedPromoId] = useState<string | null>(null);
  const [promoFeedback, setPromoFeedback] = useState<string | null>(null);
  const [appliedCreditNote, setAppliedCreditNote] = useState<ReturnRecord | null>(null);
  const [creditNoteFeedback, setCreditNoteFeedback] = useState<string | null>(null);
  const [heldCarts, setHeldCarts] = useState<HeldCart[]>(() => loadHeldCarts(storeId));
  const [heldNotice, setHeldNotice] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<{
    sale: Sale;
    items: SaleItem[];
    receivable?: Receivable;
    customerPhone?: string;
  } | null>(null);

  const currency = data.store?.currency ?? 'MXN';
  const taxRate = data.store?.taxRate ?? 16;
  const posTaxPolicy = data.store?.posTaxPolicy ?? 'opcional';
  const effectiveApplyTax =
    posTaxPolicy === 'siempre' ? true : posTaxPolicy === 'nunca' ? false : applyTax;
  const effectiveInterestRate = canOverrideCreditTerms
    ? Math.max(0, Number(interestRate) || 0)
    : defaultCreditInterestRate;
  const effectiveInstallmentCount = canOverrideCreditTerms
    ? Math.max(1, Math.min(60, Math.round(Number(installmentCount) || 1)))
    : defaultCreditInstallments;
  const effectiveFrequency: PayFrequency = canOverrideCreditTerms ? frequency : defaultCreditFrequency;
  const money = (v: number) => formatMoney(v, currency);
  const activeCashSession = data.cashSessions.find((s) => s.status === 'abierta') ?? null;
  const selectedCustomer: Customer | null = data.customers.find((c) => c.id === customerId) ?? null;

  const customerOverdueStats = useMemo(() => {
    if (!selectedCustomer) return { overdueCount: 0, overdueAmount: 0 };
    const overdueRows = data.receivables.filter(
      (r) => r.customerId === selectedCustomer.id && isOverdue(r.nextDueDate, r.balanceDue),
    );
    return {
      overdueCount: overdueRows.length,
      overdueAmount: roundMoney(overdueRows.reduce((acc, r) => acc + r.balanceDue, 0)),
    };
  }, [data.receivables, selectedCustomer]);

  useEffect(() => {
    setHeldCarts(loadHeldCarts(storeId));
  }, [storeId]);

  useEffect(() => {
    if (!heldNotice) return;
    const t = window.setTimeout(() => setHeldNotice(null), 3500);
    return () => window.clearTimeout(t);
  }, [heldNotice]);

  useEffect(() => {
    if (!pendingQuote) return;
    const loadedItems: CartItem[] = [];
    for (const si of pendingQuote.items) {
      const prod = data.products.find((p) => p.id === si.productId);
      if (prod) {
        loadedItems.push({
          lineId: makeId('cl'),
          product: prod,
          qty: si.qty,
          unitPrice: si.unitPrice,
          discount: si.discount ?? 0,
          serialNumber: si.serialNumber ?? '',
          variant: si.variant ?? '',
        });
      }
    }
    if (loadedItems.length > 0) {
      setCart(loadedItems);
      setSaleType('contado');
      setCustomerId(pendingQuote.sale.customerId ?? '');
      setGlobalDiscount(String(pendingQuote.sale.discount ?? 0));
      setNotes(`Desde cotización ${pendingQuote.sale.folio}`);
      setCartOpenMobile(true);
    }
    onQuoteConsumed?.();
  }, [pendingQuote, data.products, onQuoteConsumed]);

  useEffect(() => {
    if (!initialSaleType) return;
    setSaleType(initialSaleType);
    if (initialSaleType !== 'contado' && paymentMethod === 'mixto') {
      setPaymentMethod('efectivo');
    }
    setCart((prev) =>
      prev.map((it) => ({
        ...it,
        unitPrice: resolvePosUnitPrice(it.product, it.qty, initialSaleType).price,
      })),
    );
    onInitialSaleTypeConsumed?.();
  }, [initialSaleType, onInitialSaleTypeConsumed, paymentMethod]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.products.filter((p) => {
      if (!p.active) return false;
      if (catFilter !== 'todas' && p.category !== catFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode ?? '').toLowerCase().includes(q) ||
        (p.variantSummary ?? '').toLowerCase().includes(q) ||
        (p.brand ?? '').toLowerCase().includes(q) ||
        (p.model ?? '').toLowerCase().includes(q) ||
        (p.subcategory ?? '').toLowerCase().includes(q) ||
        (p.location ?? '').toLowerCase().includes(q) ||
        (p.variantsJson ?? '').toLowerCase().includes(q) ||
        (p.availableSerialsJson ?? '').toLowerCase().includes(q)
      );
    });
  }, [data.products, search, catFilter]);

  const resolvePosUnitPrice = (
    product: Product,
    qty: number,
    targetSaleType: SaleType,
  ): { price: number; isWholesale: boolean; wholesaleMinQty: number } => {
    if (targetSaleType === 'credito' && product.creditPrice && product.creditPrice > 0) {
      return { price: product.creditPrice, isWholesale: false, wholesaleMinQty: 0 };
    }
    if (
      product.wholesalePrice &&
      product.wholesalePrice > 0 &&
      product.wholesalePrice < product.salePrice
    ) {
      const minQty =
        product.wholesaleMinQty && product.wholesaleMinQty >= 1 ? product.wholesaleMinQty : 6;
      if (qty >= minQty) {
        return { price: product.wholesalePrice, isWholesale: true, wholesaleMinQty: minQty };
      }
      return { price: product.salePrice, isWholesale: false, wholesaleMinQty: minQty };
    }
    return { price: product.salePrice, isWholesale: false, wholesaleMinQty: 0 };
  };

  const getLineId = (it: CartItem) => it.lineId || it.product.id;

  const addToCart = (product: Product) => {
    setError(null);
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.product.id === product.id);
      if (idx >= 0) {
        const nextQty = roundMoney(prev[idx].qty + 1);
        const { price } = resolvePosUnitPrice(product, nextQty, saleType);
        const next = [...prev];
        next[idx] = { ...next[idx], qty: nextQty, unitPrice: price };
        return next;
      }
      const { price } = resolvePosUnitPrice(product, 1, saleType);
      return [
        ...prev,
        {
          lineId: makeId('cl'),
          product,
          qty: 1,
          unitPrice: price,
          discount: 0,
          serialNumber: '',
          variant: '',
        },
      ];
    });
  };

  const duplicateCartLine = (sourceLineId: string) => {
    setCart((prev) => {
      const idx = prev.findIndex((c) => getLineId(c) === sourceLineId);
      if (idx < 0) return prev;
      const src = prev[idx];
      const { price } = resolvePosUnitPrice(src.product, 1, saleType);
      const copy: CartItem = {
        lineId: makeId('cl'),
        product: src.product,
        qty: 1,
        unitPrice: price,
        discount: 0,
        serialNumber: '',
        variant: '',
      };
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  };

  const activeCombos = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.combos
      .filter((c) => {
        if (!c.active) return false;
        if (catFilter !== 'todas' && c.category !== 'todas' && c.category !== catFilter) return false;
        if (q && !c.name.toLowerCase().includes(q) && !(c.description ?? '').toLowerCase().includes(q)) return false;
        return true;
      })
      .map((combo) => {
        const items = parseComboItems(combo.itemsJson);
        const resolved = items
          .map((it) => ({ item: it, product: data.products.find((p) => p.id === it.productId) }))
          .filter((r): r is { item: typeof items[number]; product: Product } => Boolean(r.product));
        const regularSum = roundMoney(
          resolved.reduce((acc, r) => acc + r.product.salePrice * r.item.qty, 0),
        );
        const savings = roundMoney(Math.max(0, regularSum - combo.price));
        const buildable =
          items.length > 0 && resolved.length === items.length
            ? Math.max(0, Math.min(...resolved.map((r) => Math.floor(r.product.stock / r.item.qty))))
            : 0;
        return { combo, resolved, regularSum, savings, buildable };
      });
  }, [data.combos, data.products, catFilter, search]);

  const addComboToCart = (combo: Combo) => {
    setError(null);
    const items = parseComboItems(combo.itemsJson);
    const resolved = items
      .map((it) => ({ item: it, product: data.products.find((p) => p.id === it.productId) }))
      .filter((r): r is { item: typeof items[number]; product: Product } => Boolean(r.product));
    if (resolved.length === 0) {
      setError(`El combo "${combo.name}" no tiene productos válidos en catálogo.`);
      return;
    }

    const regularSum = roundMoney(
      resolved.reduce((acc, r) => acc + r.product.salePrice * r.item.qty, 0),
    );
    const totalComboDiscount = roundMoney(Math.max(0, regularSum - combo.price));
    let remainingDisc = totalComboDiscount;

    setCart((prev) => {
      const next = [...prev];
      resolved.forEach((r, idx) => {
        const lineSubtotal = roundMoney(r.product.salePrice * r.item.qty);
        const isLast = idx === resolved.length - 1;
        const lineDisc =
          totalComboDiscount <= 0 || regularSum <= 0
            ? 0
            : isLast
            ? roundMoney(Math.max(0, remainingDisc))
            : roundMoney((lineSubtotal / regularSum) * totalComboDiscount);
        remainingDisc = roundMoney(remainingDisc - lineDisc);

        const existingIdx = next.findIndex((c) => c.product.id === r.product.id);
        if (existingIdx >= 0) {
          next[existingIdx] = {
            ...next[existingIdx],
            qty: roundMoney(next[existingIdx].qty + r.item.qty),
            discount: roundMoney(next[existingIdx].discount + lineDisc),
          };
        } else {
          next.push({
            lineId: makeId('cl'),
            product: r.product,
            qty: r.item.qty,
            unitPrice: r.product.salePrice,
            discount: lineDisc,
            serialNumber: '',
            variant: '',
          });
        }
      });
      return next;
    });

    if (!notes.includes(combo.name)) {
      setNotes((prev) =>
        prev.trim() ? `${prev.trim()} · Combo: ${combo.name}` : `Combo: ${combo.name}`,
      );
    }
  };

  const lookupAndAddByCode = async (rawCode: string, clearSearchOnFound = true) => {
    const code = rawCode.trim();
    if (!code) return;
    const q = code.toLowerCase();
    const localExact = data.products.find(
      (p) => p.active && ((p.barcode && p.barcode.toLowerCase() === q) || p.sku.toLowerCase() === q),
    );
    if (localExact) {
      addToCart(localExact);
      if (clearSearchOnFound) setSearch('');
      setError(null);
      return;
    }
    setSearchingCode(true);
    try {
      const remote = await findProductByCode(storeId, code);
      if (remote && remote.active) {
        onProductFound?.(remote);
        const branchId = activeBranch?.id ?? DEFAULT_BRANCH_ID;
        const bp = getProductPricesForBranch(remote, branchId);
        const scoped: Product = {
          ...remote,
          stock: getProductStockForBranch(remote, branchId, DEFAULT_BRANCH_ID),
          salePrice: bp.salePrice,
          wholesalePrice: bp.wholesalePrice,
          creditPrice: bp.creditPrice,
        };
        addToCart(scoped);
        if (clearSearchOnFound) setSearch('');
        setError(null);
      } else {
        setSearch(code);
        setError(`No se encontró un producto exacto para "${code}".`);
      }
    } finally {
      setSearchingCode(false);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && search.trim()) {
      e.preventDefault();
      void lookupAndAddByCode(search, true);
    }
  };

  const updateCartItem = (lineId: string, patch: Partial<CartItem>) => {
    setCart((prev) =>
      prev.map((it) => {
        if (getLineId(it) !== lineId) return it;
        const nextQty = patch.qty !== undefined ? patch.qty : it.qty;
        const nextUnitPrice =
          patch.qty !== undefined && patch.unitPrice === undefined
            ? resolvePosUnitPrice(it.product, nextQty, saleType).price
            : patch.unitPrice ?? it.unitPrice;
        return { ...it, ...patch, unitPrice: nextUnitPrice };
      }),
    );
  };

  const removeCartItem = (lineId: string) => {
    setCart((prev) => prev.filter((it) => getLineId(it) !== lineId));
  };

  const resetCartFields = () => {
    setCart([]);
    setSaleType('contado');
    setCustomerId('');
    setGlobalDiscount('0');
    setPointsToRedeem('0');
    setApplyTax(false);
    setCashPaid('');
    setCardPaid('');
    setTransferPaid('');
    setVoucherPaid('');
    setDownPayment('');
    setCreateDelivery(false);
    setDeliveryAddress('');
    setDeliveryFee('0');
    setNotes('');
    setAppliedPromoId(null);
    setPromoFeedback(null);
    setAppliedCreditNote(null);
    setCreditNoteFeedback(null);
    setError(null);
  };

  const buildHeldEntry = (): HeldCart => {
    const timeStr = new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
    const label = selectedCustomer ? selectedCustomer.name : `Espera ${timeStr}`;
    return {
      id: `hold_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label,
      savedAt: new Date().toISOString(),
      saleType,
      customerId,
      globalDiscount,
      applyTax: effectiveApplyTax,
      notes,
      appliedPromoId,
      appliedCreditNoteId: appliedCreditNote?.id ?? null,
      items: cart.map((it) => ({
        productId: it.product.id,
        qty: it.qty,
        unitPrice: it.unitPrice,
        discount: it.discount,
        serialNumber: it.serialNumber,
        variant: it.variant,
      })),
      totalPreview: totals.total,
    };
  };

  const pauseCurrentCart = () => {
    if (cart.length === 0) return;
    const entry = buildHeldEntry();
    const next = [entry, ...heldCarts];
    setHeldCarts(next);
    saveHeldCarts(storeId, next);
    resetCartFields();
    setCartOpenMobile(false);
    setHeldNotice(`Ticket "${entry.label}" guardado en espera.`);
  };

  const resumeHeldCart = (heldId: string) => {
    const target = heldCarts.find((h) => h.id === heldId);
    if (!target) return;
    let baseList = heldCarts.filter((h) => h.id !== heldId);
    if (cart.length > 0) {
      baseList = [buildHeldEntry(), ...baseList];
    }
    const restoredItems: CartItem[] = [];
    for (const hi of target.items) {
      const prod = data.products.find((p) => p.id === hi.productId);
      if (prod) {
        restoredItems.push({
          lineId: makeId('cl'),
          product: prod,
          qty: hi.qty,
          unitPrice: hi.unitPrice,
          discount: hi.discount,
          serialNumber: hi.serialNumber ?? '',
          variant: hi.variant ?? '',
        });
      }
    }
    setHeldCarts(baseList);
    saveHeldCarts(storeId, baseList);
    setCart(restoredItems);
    setSaleType(target.saleType);
    setCustomerId(target.customerId);
    setGlobalDiscount(target.globalDiscount);
    if (posTaxPolicy === 'opcional') {
      setApplyTax(target.applyTax);
    }
    setNotes(target.notes);
    setAppliedPromoId(target.appliedPromoId);
    const matchingNote = target.appliedCreditNoteId
      ? data.returns.find((r) => r.id === target.appliedCreditNoteId && r.status === 'activa') ?? null
      : null;
    setAppliedCreditNote(matchingNote);
    setPromoFeedback(null);
    setCreditNoteFeedback(matchingNote ? `Nota ${matchingNote.folio} aplicada: -${money(matchingNote.amount)}` : null);
    setError(
      restoredItems.length < target.items.length
        ? 'Algunos productos ya no existen en el catálogo y se omitieron.'
        : null,
    );
    setHeldNotice(`Retomaste el ticket "${target.label}".`);
    setCartOpenMobile(true);
  };

  const deleteHeldCart = (heldId: string) => {
    const next = heldCarts.filter((h) => h.id !== heldId);
    setHeldCarts(next);
    saveHeldCarts(storeId, next);
  };

  const totals = useMemo(() => {
    const subtotal = roundMoney(cart.reduce((acc, it) => acc + it.qty * it.unitPrice, 0));
    const itemDisc = roundMoney(cart.reduce((acc, it) => acc + it.discount, 0));
    const gDisc = Math.max(0, Number(globalDiscount) || 0);
    const creditNoteDisc = appliedCreditNote ? Math.max(0, appliedCreditNote.amount) : 0;
    const baseDisc = Math.min(subtotal, itemDisc + gDisc + creditNoteDisc);
    const maxRedeemablePoints =
      loyaltyEnabled && selectedCustomer && saleType !== 'cotizacion'
        ? Math.min(
            Math.max(0, Math.round(selectedCustomer.points)),
            Math.floor(Math.max(0, subtotal - baseDisc) / loyaltyPointValue),
          )
        : 0;
    const redeemedPoints = Math.min(
      maxRedeemablePoints,
      Math.max(0, Math.round(Number(pointsToRedeem) || 0)),
    );
    const pointsDisc = roundMoney(redeemedPoints * loyaltyPointValue);
    const discount = roundMoney(Math.min(subtotal, baseDisc + pointsDisc));
    const base = Math.max(0, roundMoney(subtotal - discount));
    const grossAfterLineDisc = Math.max(0, roundMoney(subtotal - itemDisc));
    const orderLevelDiscount = Math.max(0, roundMoney(grossAfterLineDisc - base));
    const taxBreakdown = calculateCartTaxes(cart, orderLevelDiscount, taxRate, effectiveApplyTax);
    const tax = taxBreakdown.totalTax;
    const fee = createDelivery ? effectiveDeliveryFee : 0;
    const total = roundMoney(base + tax + fee);
    const estimatedPointsEarned =
      loyaltyEnabled && selectedCustomer && saleType !== 'cotizacion'
        ? Math.floor(total / loyaltyEarnPerAmount)
        : 0;

    const dp = Math.max(0, Number(downPayment) || 0);
    const financed = roundMoney(Math.max(0, total - Math.min(total, dp)));
    const rate = saleType === 'credito' ? effectiveInterestRate : 0;
    const totalWithInterest = roundMoney(financed + financed * (rate / 100));
    const count = effectiveInstallmentCount;
    const installmentAmt = roundMoney(totalWithInterest / count);

    const cPaid = Number(cashPaid) || 0;
    const kPaid = Number(cardPaid) || 0;
    const tPaid = Number(transferPaid) || 0;
    const vPaid = Number(voucherPaid) || 0;
    const mixTotal = roundMoney(cPaid + kPaid + tPaid + vPaid);
    const change =
      saleType === 'contado' && paymentMethod === 'efectivo'
        ? roundMoney(Math.max(0, cPaid - total))
        : saleType === 'contado' && paymentMethod === 'mixto'
        ? roundMoney(Math.max(0, mixTotal - total))
        : 0;

    return {
      subtotal,
      discount,
      creditNoteDisc,
      maxRedeemablePoints,
      redeemedPoints,
      pointsDisc,
      estimatedPointsEarned,
      tax,
      ivaTax: taxBreakdown.ivaTax,
      iepsTax: taxBreakdown.iepsTax,
      hasMixedTaxRates: taxBreakdown.hasMixedRates,
      fee,
      total,
      dp,
      financed,
      totalWithInterest,
      count,
      installmentAmt,
      mixTotal,
      change,
    };
  }, [cart, globalDiscount, appliedCreditNote, selectedCustomer, pointsToRedeem, loyaltyEnabled, loyaltyEarnPerAmount, loyaltyPointValue, effectiveApplyTax, taxRate, createDelivery, effectiveDeliveryFee, downPayment, effectiveInterestRate, effectiveInstallmentCount, saleType, paymentMethod, cashPaid, cardPaid, transferPaid, voucherPaid]);

  const totalItems = cart.reduce((acc, it) => acc + it.qty, 0);
  const manualDiscountAmount = Math.max(0, Number(globalDiscount) || 0);
  const manualDiscountPct =
    totals.subtotal > 0 ? roundMoney((manualDiscountAmount / totals.subtotal) * 100) : 0;
  const exceedsDiscountLimit =
    maxDiscountPct < 100 && manualDiscountAmount > 0 && manualDiscountPct > maxDiscountPct + 0.01;

  const activePromotions = useMemo(() => {
    const today = todayISO();
    return data.promotions.filter((p) => {
      if (!p.active) return false;
      if (p.startDate && p.startDate > today) return false;
      if (p.endDate && p.endDate < today) return false;
      return true;
    });
  }, [data.promotions]);

  const availableCreditNotes = useMemo(() => {
    return data.returns
      .filter((r) => {
        if (r.resolution !== 'nota_credito' || r.status !== 'activa') return false;
        if (customerId && r.customerId && r.customerId !== customerId) return false;
        return true;
      })
      .sort((a, b) => {
        const aMatch = customerId && a.customerId === customerId ? 1 : 0;
        const bMatch = customerId && b.customerId === customerId ? 1 : 0;
        return bMatch - aMatch;
      });
  }, [data.returns, customerId]);

  const applyCreditNote = (ret: ReturnRecord) => {
    if (appliedCreditNote?.id === ret.id) {
      setAppliedCreditNote(null);
      setCreditNoteFeedback(null);
      return;
    }
    setAppliedCreditNote(ret);
    if (!customerId && ret.customerId) {
      setCustomerId(ret.customerId);
    }
    if (!notes.includes(ret.folio)) {
      setNotes((prev) =>
        prev.trim() ? `${prev.trim()} · Nota crédito ${ret.folio}` : `Nota crédito ${ret.folio}`,
      );
    }
    const exceeds = ret.amount > totals.subtotal;
    setCreditNoteFeedback(
      exceeds
        ? `Nota ${ret.folio} (${money(ret.amount)}) aplicada. Se descuenta hasta el subtotal actual.`
        : `Nota ${ret.folio} aplicada: -${money(ret.amount)}`,
    );
  };

  const applyPromotion = (promo: Promotion) => {
    setPromoFeedback(null);
    const eligibleItems =
      promo.scope === 'todas'
        ? cart
        : cart.filter((it) => it.product.category === promo.scope);
    const eligibleSubtotal = roundMoney(
      eligibleItems.reduce((acc, it) => acc + it.qty * it.unitPrice, 0),
    );

    if (eligibleItems.length === 0) {
      setPromoFeedback(`Agrega productos de ${CATEGORY_LABELS[promo.scope as ProductCategory] ?? promo.scope} para aplicar.`);
      return;
    }
    if (promo.minAmount > 0 && eligibleSubtotal < promo.minAmount) {
      setPromoFeedback(`Monto mínimo requerido: ${money(promo.minAmount)}.`);
      return;
    }

    let discountVal = 0;
    if (promo.kind === 'porcentaje') {
      discountVal = roundMoney(eligibleSubtotal * (Math.max(0, promo.value) / 100));
    } else if (promo.kind === 'monto_fijo') {
      discountVal = roundMoney(Math.min(eligibleSubtotal, Math.max(0, promo.value)));
    } else if (promo.kind === '2x1') {
      const freeUnitsDiscount = eligibleItems.reduce((acc, it) => {
        const freeQty = Math.floor(it.qty / 2);
        return acc + freeQty * it.unitPrice;
      }, 0);
      discountVal =
        freeUnitsDiscount > 0
          ? roundMoney(freeUnitsDiscount)
          : promo.value > 0
          ? roundMoney(eligibleSubtotal * (promo.value / 100))
          : 0;
    } else if (promo.kind === 'mayoreo') {
      discountVal = roundMoney(eligibleSubtotal * (Math.max(0, promo.value) / 100));
    }

    setGlobalDiscount(discountVal.toFixed(2));
    setAppliedPromoId(promo.id);
    if (!notes.includes(promo.name)) {
      setNotes((prev) => (prev.trim() ? `${prev.trim()} · Promo: ${promo.name}` : `Promo: ${promo.name}`));
    }
    setPromoFeedback(
      discountVal > 0
        ? `Aplicada "${promo.name}": -${money(discountVal)}`
        : `"${promo.name}" requiere al menos 2 unidades iguales para 2x1.`,
    );
  };

  const handleCheckout = async () => {
    if (!data.store || cart.length === 0) return;
    setError(null);

    if (!activeCashSession && saleType !== 'cotizacion') {
      setError('La caja está cerrada. Abre un turno con tu fondo inicial antes de cobrar.');
      return;
    }

    if ((saleType === 'credito' || saleType === 'apartado') && !selectedCustomer) {
      setError('Selecciona un cliente para registrar una venta a crédito o apartado.');
      return;
    }

    if (saleType === 'contado' && paymentMethod === 'mixto' && totals.mixTotal + 0.01 < totals.total) {
      setError('La suma de los pagos mixtos es menor al total a cobrar.');
      return;
    }

    if (saleType === 'credito' && selectedCustomer && selectedCustomer.creditLimit > 0) {
      const projected = selectedCustomer.creditBalance + totals.totalWithInterest;
      if (projected > selectedCustomer.creditLimit) {
        setError(
          `El saldo proyectado (${money(projected)}) supera el límite de crédito del cliente (${money(selectedCustomer.creditLimit)}).`,
        );
        return;
      }
    }

    const requireSerial = data.store?.requireSerialOnSale !== false;
    if (saleType !== 'cotizacion' && requireSerial) {
      const missingSerial = cart.find(
        (it) => it.product.trackSerial && !it.serialNumber.trim(),
      );
      if (missingSerial) {
        setError(
          `Captura el número de serie obligatorio para "${missingSerial.product.name}" antes de cobrar.`,
        );
        return;
      }
    }

    const outOfStockPolicy = data.store?.outOfStockPolicy ?? 'permitir';
    const insufficientItems =
      saleType !== 'cotizacion'
        ? cart.filter((it) => it.qty > getAvailableStock(it.product) + 0.0001)
        : [];
    if (insufficientItems.length > 0 && outOfStockPolicy === 'bloquear') {
      const details = insufficientItems
        .map((it) => `${it.product.name} (disp: ${getAvailableStock(it.product)})`)
        .join(', ');
      setError(`Venta bloqueada por falta de existencia disponible: ${details}.`);
      return;
    }

    const isOverdueBlocked =
      saleType === 'credito' &&
      Boolean(selectedCustomer) &&
      selectedCustomer?.blockOnOverdue !== false &&
      customerOverdueStats.overdueCount > 0;

    const authReasons: string[] = [];
    if (isOverdueBlocked) {
      authReasons.push(
        `${selectedCustomer!.name} tiene ${customerOverdueStats.overdueCount} cuenta(s) vencida(s) por ${money(customerOverdueStats.overdueAmount)}.`,
      );
    }
    if (exceedsDiscountLimit && saleType !== 'cotizacion') {
      authReasons.push(
        `El descuento de ${manualDiscountPct.toFixed(1)}% supera tu límite permitido (${maxDiscountPct}%).`,
      );
    }
    if (insufficientItems.length > 0 && outOfStockPolicy === 'supervisor') {
      const details = insufficientItems
        .map((it) => `${it.product.name} (disp: ${getAvailableStock(it.product)}, venta: ${it.qty})`)
        .join(', ');
      authReasons.push(`Venta sin existencia suficiente: ${details}.`);
    }

    const requireAuthBelowCost = data.store?.requireAuthBelowCost !== false;
    const subtotalBeforeManual = cart.reduce(
      (acc, it) => acc + Math.max(0, it.qty * it.unitPrice - it.discount),
      0,
    );
    const belowCostItems =
      requireAuthBelowCost && saleType !== 'cotizacion'
        ? cart.filter((it) => {
            const cost = Number(it.product.costPrice) || 0;
            if (cost <= 0 || it.qty <= 0) return false;
            const lineNet = Math.max(0, it.qty * it.unitPrice - it.discount);
            const share = subtotalBeforeManual > 0 ? lineNet / subtotalBeforeManual : 0;
            const effectiveLineNet = Math.max(0, lineNet - manualDiscountAmount * share);
            const effectiveUnitNet = effectiveLineNet / it.qty;
            return effectiveUnitNet < cost - 0.009;
          })
        : [];
    if (belowCostItems.length > 0) {
      const names = belowCostItems.map((it) => it.product.name).join(', ');
      authReasons.push(`Venta por debajo del costo en: ${names}.`);
    }

    if (authReasons.length > 0) {
      const combinedReason = `${authReasons.join(' ')} Autoriza con dueño o administrador para continuar.`;
      if (
        (isOverdueBlocked ||
          (insufficientItems.length > 0 && outOfStockPolicy === 'supervisor') ||
          belowCostItems.length > 0) &&
        !onRequestSupervisorAuth
      ) {
        setError(combinedReason);
        return;
      }
      if (onRequestSupervisorAuth) {
        onRequestSupervisorAuth(() => {
          void executeCheckout();
        }, combinedReason);
        return;
      }
    }

    await executeCheckout();
  };

  const shortcutHandlersRef = useRef({
    checkout: handleCheckout,
    pause: pauseCurrentCart,
    canCheckout: Boolean(cart.length > 0 && !submitting && !ticket && !scannerOpen && (activeCashSession || saleType === 'cotizacion')),
    canPause: Boolean(cart.length > 0 && !ticket && !scannerOpen),
    modalOpen: Boolean(ticket || scannerOpen),
  });
  shortcutHandlersRef.current = {
    checkout: handleCheckout,
    pause: pauseCurrentCart,
    canCheckout: Boolean(cart.length > 0 && !submitting && !ticket && !scannerOpen && (activeCashSession || saleType === 'cotizacion')),
    canPause: Boolean(cart.length > 0 && !ticket && !scannerOpen),
    modalOpen: Boolean(ticket || scannerOpen),
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === 'F4') {
        if (shortcutHandlersRef.current.canPause) {
          e.preventDefault();
          shortcutHandlersRef.current.pause();
        }
      } else if (e.key === 'F8') {
        if (!shortcutHandlersRef.current.modalOpen) {
          e.preventDefault();
          setScannerOpen(true);
        }
      } else if (e.key === 'F9') {
        if (shortcutHandlersRef.current.canCheckout) {
          e.preventDefault();
          void shortcutHandlersRef.current.checkout();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const executeCheckout = async () => {
    if (!data.store || cart.length === 0) return;
    setSubmitting(true);
    try {
      const creditNoteNote = appliedCreditNote ? `Nota crédito ${appliedCreditNote.folio}` : '';
      const mergedNotes =
        creditNoteNote && !notes.includes(appliedCreditNote!.folio)
          ? notes.trim()
            ? `${notes.trim()} · ${creditNoteNote}`
            : creditNoteNote
          : notes;

      const res = await processCheckout(storeId, {
        store: data.store,
        items: cart,
        saleType,
        customer: selectedCustomer,
        discount: roundMoney(
          Math.max(0, Number(globalDiscount) || 0) + (appliedCreditNote ? Math.max(0, appliedCreditNote.amount) : 0),
        ),
        applyTax: effectiveApplyTax,
        paymentMethod,
        cashPaid: Number(cashPaid) || totals.total,
        cardPaid: Number(cardPaid) || 0,
        transferPaid: Number(transferPaid) || 0,
        voucherPaid: Number(voucherPaid) || 0,
        pointsRedeemed: totals.redeemedPoints,
        downPayment: Number(downPayment) || 0,
        interestRate: effectiveInterestRate,
        installmentCount: effectiveInstallmentCount,
        frequency: effectiveFrequency,
        firstDueDate,
        createDelivery,
        deliveryAddress: deliveryAddress || selectedCustomer?.address || '',
        deliveryDate,
        deliveryFee: effectiveDeliveryFee,
        notes: mergedNotes,
        activeCashSession,
        activeBranch,
      });

      if (appliedCreditNote && saleType !== 'cotizacion') {
        await updateReturnStatus(storeId, appliedCreditNote.id, 'aplicada');
      }

      setTicket({
        sale: res.sale,
        items: res.saleItems,
        receivable: res.receivable,
        customerPhone: selectedCustomer?.phone,
      });
      setCart([]);
      setGlobalDiscount('0');
      setPointsToRedeem('0');
      setCashPaid('');
      setCardPaid('');
      setTransferPaid('');
      setVoucherPaid('');
      setDownPayment('');
      setInterestRate(String(defaultCreditInterestRate));
      setInstallmentCount(String(defaultCreditInstallments));
      setFrequency(defaultCreditFrequency);
      setFirstDueDate(addFrequencyISO(todayISO(), defaultCreditFrequency, 1));
      setCreateDelivery(false);
      setDeliveryAddress('');
      setDeliveryFee(String(defaultDeliveryFee));
      setNotes('');
      setAppliedPromoId(null);
      setPromoFeedback(null);
      setAppliedCreditNote(null);
      setCreditNoteFeedback(null);
      setCartOpenMobile(false);
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo procesar la venta.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderCartPanel = () => (
    <div className="bg-white border border-slate-200 rounded-xl flex flex-col h-full overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ShoppingCart className="w-4 h-4 text-[#0D6E62]" />
          <h2 className="font-display text-sm font-bold text-slate-900">
            Ticket actual ({totalItems})
          </h2>
        </div>
        <div className="flex items-center gap-2">
          {cart.length > 0 && (
            <>
              <button
                type="button"
                onClick={pauseCurrentCart}
                className="min-h-[30px] inline-flex items-center gap-1 px-2 rounded-md border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                title="Pausar venta y atender a otro cliente"
              >
                <Pause className="w-3 h-3 text-[#B45309]" />
                <span>Pausar</span>
              </button>
              <button
                type="button"
                onClick={resetCartFields}
                className="text-xs text-slate-500 hover:text-[#B91C1C] cursor-pointer"
              >
                Vaciar
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setCartOpenMobile(false)}
            className="lg:hidden min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500"
            aria-label="Cerrar ticket"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Sale type selector */}
      <div className="px-4 pt-3 pb-2 border-b border-slate-100">
        <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg">
          {(['contado', 'credito', 'apartado', 'cotizacion'] as SaleType[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setSaleType(t);
                if (t !== 'contado' && paymentMethod === 'mixto') {
                  setPaymentMethod('efectivo');
                }
                setCart((prev) =>
                  prev.map((it) => ({
                    ...it,
                    unitPrice: resolvePosUnitPrice(it.product, it.qty, t).price,
                  })),
                );
              }}
              className={`py-1.5 text-[11px] font-semibold rounded-md capitalize transition-colors cursor-pointer whitespace-nowrap ${
                saleType === t ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t === 'cotizacion' ? 'Cotizar' : t}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {saleType === 'cotizacion' && (
          <div className="text-xs text-[#0D6E62] bg-[#E6F4F2] border border-[#0D6E62]/25 rounded-lg px-3 py-2">
            <strong>Modo cotización:</strong> agrega productos y guarda el presupuesto sin descontar inventario ni requerir caja abierta.
          </div>
        )}

        {!activeCashSession && saleType !== 'cotizacion' && (
          <div className="text-xs text-[#B45309] bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span>Caja cerrada. Abre el turno para cobrar o cambia a cotización.</span>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSaleType('cotizacion');
                  if (paymentMethod === 'mixto') setPaymentMethod('efectivo');
                }}
                className="font-semibold text-[#0D6E62] underline whitespace-nowrap cursor-pointer"
              >
                Cotizar
              </button>
              <button
                type="button"
                onClick={onGoToCash}
                className="font-semibold underline whitespace-nowrap cursor-pointer"
              >
                Abrir caja
              </button>
            </div>
          </div>
        )}

        {/* Customer picker */}
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">
            Cliente {saleType === 'credito' || saleType === 'apartado' ? '(obligatorio)' : '(opcional)'}
          </label>
          <select
            value={customerId}
            onChange={(e) => {
              const nextId = e.target.value;
              setCustomerId(nextId);
              setPointsToRedeem('0');
              const nextCust = data.customers.find((c) => c.id === nextId);
              if (nextCust?.creditTermDays && nextCust.creditTermDays > 0) {
                setFirstDueDate(addDaysISO(todayISO(), nextCust.creditTermDays));
              }
            }}
            className="w-full min-h-[38px] text-xs border border-slate-200 rounded-lg px-2.5 bg-white text-slate-900 focus:outline-none focus:border-[#0D6E62]"
          >
            <option value="">Público general</option>
            {data.customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} {c.creditLimit > 0 ? `(Disp: ${money(Math.max(0, c.creditLimit - c.creditBalance))})` : ''}
              </option>
            ))}
          </select>
          {selectedCustomer && customerOverdueStats.overdueCount > 0 && (
            <div
              className={`mt-1.5 text-[11px] rounded-lg border px-2.5 py-1.5 ${
                selectedCustomer.blockOnOverdue !== false
                  ? 'bg-red-50 border-red-200 text-[#B91C1C]'
                  : 'bg-amber-50 border-amber-200 text-[#B45309]'
              }`}
            >
              Cliente con {customerOverdueStats.overdueCount} cuenta(s) vencida(s) por{' '}
              <span className="font-mono font-semibold">{money(customerOverdueStats.overdueAmount)}</span>.
              {selectedCustomer.blockOnOverdue !== false && saleType === 'credito'
                ? ' Al cobrar a crédito se pedirá autorización de supervisor.'
                : ''}
            </div>
          )}
        </div>

        {/* Cart items */}
        {cart.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            Toca un producto para agregarlo al ticket.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {cart.map((it) => {
              const lineId = getLineId(it);
              const tierInfo = resolvePosUnitPrice(it.product, it.qty, saleType);
              return (
              <div key={lineId} className="py-2.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-slate-900 truncate">{it.product.name}</span>
                      {tierInfo.isWholesale && (
                        <span className="px-1.5 py-0.5 rounded bg-[#E6F4F2] text-[#0D6E62] text-[9px] font-semibold">
                          Mayoreo
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                      {money(it.unitPrice)} / {UNIT_LABELS[it.product.unit]} · Disp: {getAvailableStock(it.product)}
                      {(Number(it.product.reservedStock) || 0) > 0 ? ` (Ap: ${it.product.reservedStock})` : ''}
                      {it.product.taxProfile && it.product.taxProfile !== 'general'
                        ? ` · ${it.product.taxProfile === 'ieps' ? `IEPS ${it.product.iepsRate ?? 8}%` : PRODUCT_TAX_LABELS[it.product.taxProfile]}`
                        : ''}
                    </div>
                    {!tierInfo.isWholesale &&
                      tierInfo.wholesaleMinQty > 0 &&
                      saleType !== 'credito' &&
                      it.product.wholesalePrice &&
                      it.product.wholesalePrice > 0 && (
                        <div className="text-[10px] text-[#0D6E62]">
                          Mayoreo {money(it.product.wholesalePrice)} desde {tierInfo.wholesaleMinQty}{' '}
                          {UNIT_LABELS[it.product.unit]}
                        </div>
                      )}
                  </div>
                  <button
                    type="button"
                    onClick={() => removeCartItem(lineId)}
                    className="p-1 text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                    aria-label="Quitar"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <div className="flex items-center border border-slate-200 rounded-lg overflow-hidden">
                      <button
                        type="button"
                        onClick={() =>
                          it.qty > 1
                            ? updateCartItem(lineId, { qty: roundMoney(it.qty - 1) })
                            : removeCartItem(lineId)
                        }
                        className="w-8 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        step="0.05"
                        min="0.05"
                        value={it.qty}
                        onChange={(e) =>
                          updateCartItem(lineId, { qty: Math.max(0.05, Number(e.target.value) || 0.05) })
                        }
                        className="w-12 text-center text-xs font-mono tabular-nums focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => updateCartItem(lineId, { qty: roundMoney(it.qty + 1) })}
                        className="w-8 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {(it.product.packSize ?? 0) > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          updateCartItem(lineId, {
                            qty: roundMoney(it.qty + it.product.packSize!),
                          })
                        }
                        className="min-h-[32px] px-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-[10px] font-mono font-semibold text-[#0D6E62] cursor-pointer whitespace-nowrap"
                        title={`Agregar 1 caja (+${it.product.packSize} ${UNIT_LABELS[it.product.unit]})`}
                      >
                        +1 caja ({it.product.packSize})
                      </button>
                    )}
                  </div>
                  <div className="text-xs font-mono font-semibold text-slate-900 tabular-nums">
                    {money(Math.max(0, it.qty * it.unitPrice - it.discount))}
                  </div>
                </div>

                {(() => {
                  const variants = parseProductVariants(it.product.variantsJson);
                  const serials = parseAvailableSerials(it.product.availableSerialsJson);
                  const showVariantSelect = variants.length > 0;
                  const showVariantText = !showVariantSelect && it.product.category === 'ropa';
                  const showSerialField = it.product.trackSerial || serials.length > 0;
                  if (!showVariantSelect && !showVariantText && !showSerialField) return null;
                  const useManualSerial = serials.length === 0 || Boolean(manualSerialIds[lineId]);
                  const serialMissing =
                    data.store?.requireSerialOnSale !== false && it.product.trackSerial && !it.serialNumber.trim();
                  return (
                    <div className="space-y-1.5">
                      {showVariantSelect && (
                        <select
                          value={it.variant}
                          onChange={(e) => updateCartItem(lineId, { variant: e.target.value })}
                          className={`w-full text-[11px] bg-white border rounded-md px-2 py-1.5 focus:outline-none focus:border-[#0D6E62] ${
                            !it.variant ? 'border-amber-300 bg-amber-50/30' : 'border-slate-200'
                          }`}
                        >
                          <option value="">Elegir talla / color...</option>
                          {variants.map((v, idx) => {
                            const label = formatVariantLabel(v);
                            const display = [label, v.sku ? `[${v.sku}]` : '', `(${v.stock} disp.)`]
                              .filter(Boolean)
                              .join(' ');
                            return (
                              <option key={`${label}-${idx}`} value={label}>
                                {display}
                              </option>
                            );
                          })}
                        </select>
                      )}
                      {showVariantText && (
                        <input
                          type="text"
                          placeholder="Talla / color"
                          value={it.variant}
                          onChange={(e) => updateCartItem(lineId, { variant: e.target.value })}
                          className="w-full text-[11px] border border-slate-200 rounded-md px-2 py-1 focus:outline-none focus:border-[#0D6E62]"
                        />
                      )}
                      {showSerialField && (
                        <div className="flex items-center gap-1.5">
                          {useManualSerial ? (
                            <input
                              type="text"
                              placeholder={
                                data.store?.requireSerialOnSale !== false && it.product.trackSerial
                                  ? 'Núm. de serie *'
                                  : 'Núm. de serie'
                              }
                              value={it.serialNumber}
                              onChange={(e) => updateCartItem(lineId, { serialNumber: e.target.value })}
                              className={`flex-1 text-[11px] border rounded-md px-2 py-1 font-mono focus:outline-none focus:border-[#0D6E62] ${
                                serialMissing ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200'
                              }`}
                            />
                          ) : (
                            <select
                              value={it.serialNumber}
                              onChange={(e) => updateCartItem(lineId, { serialNumber: e.target.value })}
                              className={`flex-1 text-[11px] bg-white border rounded-md px-2 py-1.5 font-mono focus:outline-none focus:border-[#0D6E62] ${
                                serialMissing ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200'
                              }`}
                            >
                              <option value="">
                                {it.product.trackSerial && data.store?.requireSerialOnSale !== false
                                  ? 'Elegir serie disponible *'
                                  : 'Elegir serie disponible...'}
                              </option>
                              {serials.map((sn) => (
                                <option key={sn} value={sn}>
                                  {sn}
                                </option>
                              ))}
                            </select>
                          )}
                          {serials.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setManualSerialIds((prev) => ({
                                  ...prev,
                                  [lineId]: !prev[lineId],
                                }))
                              }
                              className="text-[10px] px-2 py-1 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                              title={useManualSerial ? 'Elegir de lista disponible' : 'Escribir serie manualmente'}
                            >
                              {useManualSerial ? 'Lista' : 'Manual'}
                            </button>
                          )}
                        </div>
                      )}
                      {(showVariantSelect || showSerialField) && (
                        <button
                          type="button"
                          onClick={() => duplicateCartLine(lineId)}
                          className="text-[10px] font-semibold text-[#0D6E62] hover:underline cursor-pointer"
                        >
                          + otra {showVariantSelect && showSerialField ? 'talla / serie' : showVariantSelect ? 'talla / color' : 'serie'}
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>
              );
            })}
          </div>
        )}

        {/* Discount & tax */}
        {cart.length > 0 && (
          <div className="border-t border-slate-100 pt-3 space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Descuento ($)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={globalDiscount}
                  onChange={(e) => setGlobalDiscount(e.target.value)}
                  className="w-full min-h-[36px] text-xs font-mono border border-slate-200 rounded-lg px-2.5 focus:outline-none focus:border-[#0D6E62]"
                />
              </div>
              <div className="flex items-end">
                {posTaxPolicy === 'opcional' ? (
                  <label className="w-full min-h-[36px] flex items-center gap-2 text-xs text-slate-700 border border-slate-200 rounded-lg px-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyTax}
                      onChange={(e) => setApplyTax(e.target.checked)}
                      className="accent-[#0D6E62]"
                    />
                    <span>
                      {cart.some((c) => c.product.taxProfile && c.product.taxProfile !== 'general')
                        ? 'Aplicar impuestos (IVA / IEPS)'
                        : `Aplicar IVA ${taxRate}%`}
                    </span>
                  </label>
                ) : (
                  <div className="w-full min-h-[36px] flex items-center justify-between text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5">
                    <span>
                      {posTaxPolicy === 'siempre'
                        ? cart.some((c) => c.product.taxProfile && c.product.taxProfile !== 'general')
                          ? 'Impuestos incluidos (fijo)'
                          : `IVA ${taxRate}% incluido (fijo)`
                        : 'Sin impuestos (fijo)'}
                    </span>
                  </div>
                )}
              </div>
            </div>
            {exceedsDiscountLimit && saleType !== 'cotizacion' && (
              <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                Descuento de <span className="font-mono font-semibold">{manualDiscountPct.toFixed(1)}%</span> supera tu límite (<span className="font-mono font-semibold">{maxDiscountPct}%</span>). Se pedirá autorización de dueño o administrador al cobrar.
              </div>
            )}

            {activePromotions.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1 text-[11px] text-slate-500">
                  <Tag className="w-3 h-3 text-[#0D6E62]" />
                  <span>Promociones activas</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activePromotions.map((promo) => {
                    const isApplied = appliedPromoId === promo.id;
                    const labelSuffix =
                      promo.kind === 'porcentaje' || promo.kind === 'mayoreo'
                        ? `-${promo.value}%`
                        : promo.kind === 'monto_fijo'
                        ? `-${money(promo.value)}`
                        : '2x1';
                    return (
                      <button
                        key={promo.id}
                        type="button"
                        onClick={() => applyPromotion(promo)}
                        className={`min-h-[30px] px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                          isApplied
                            ? 'border-[#0D6E62] bg-[#E6F4F2] text-[#0D6E62]'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {promo.name} <span className="font-mono">({labelSuffix})</span>
                      </button>
                    );
                  })}
                </div>
                {promoFeedback && (
                  <div className="text-[11px] text-[#0D6E62]">{promoFeedback}</div>
                )}
              </div>
            )}

            {saleType !== 'cotizacion' && availableCreditNotes.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span className="flex items-center gap-1">
                    <RotateCcw className="w-3 h-3 text-[#B45309]" />
                    <span>Notas de crédito activas</span>
                  </span>
                  {appliedCreditNote && (
                    <button
                      type="button"
                      onClick={() => {
                        setAppliedCreditNote(null);
                        setCreditNoteFeedback(null);
                      }}
                      className="text-[10px] font-semibold text-[#B91C1C] hover:underline cursor-pointer"
                    >
                      Quitar
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {availableCreditNotes.map((ret) => {
                    const isApplied = appliedCreditNote?.id === ret.id;
                    return (
                      <button
                        key={ret.id}
                        type="button"
                        onClick={() => applyCreditNote(ret)}
                        className={`min-h-[30px] px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                          isApplied
                            ? 'border-[#B45309] bg-amber-50 text-[#B45309]'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {ret.folio} · {ret.customerName}{' '}
                        <span className="font-mono">(-{money(ret.amount)})</span>
                      </button>
                    );
                  })}
                </div>
                {creditNoteFeedback && (
                  <div className="text-[11px] text-[#B45309]">{creditNoteFeedback}</div>
                )}
              </div>
            )}

            {loyaltyEnabled && saleType !== 'cotizacion' && selectedCustomer && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="flex items-center gap-1 font-semibold text-slate-700">
                    <Award className="w-3.5 h-3.5 text-[#0D6E62]" />
                    <span>Monedero: {selectedCustomer.points} pts</span>
                  </span>
                  <span className="text-[10px] font-mono text-[#0D6E62]">
                    +{totals.estimatedPointsEarned} pts en esta compra
                  </span>
                </div>
                {selectedCustomer.points > 0 && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min="0"
                      max={totals.maxRedeemablePoints}
                      step="1"
                      value={pointsToRedeem}
                      onChange={(e) => setPointsToRedeem(e.target.value)}
                      className="w-20 min-h-[30px] text-xs font-mono border border-slate-200 rounded-md px-2 bg-white"
                      aria-label="Puntos a canjear"
                    />
                    <button
                      type="button"
                      onClick={() => setPointsToRedeem(String(totals.maxRedeemablePoints))}
                      className="min-h-[30px] px-2 rounded-md border border-[#0D6E62]/30 bg-[#E6F4F2] text-[#0D6E62] text-[10px] font-semibold cursor-pointer"
                    >
                      Usar máx ({totals.maxRedeemablePoints})
                    </button>
                    {totals.redeemedPoints > 0 && (
                      <button
                        type="button"
                        onClick={() => setPointsToRedeem('0')}
                        className="text-[10px] text-[#B91C1C] font-semibold ml-auto cursor-pointer"
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                )}
                {totals.redeemedPoints > 0 && (
                  <div className="text-[10px] font-mono text-[#0D6E62]">
                    Descuento por puntos: -{money(totals.pointsDisc)} (1 pto = {money(loyaltyPointValue)})
                  </div>
                )}
              </div>
            )}

            {/* Payment method */}
            {saleType !== 'cotizacion' && (
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  {saleType === 'contado' ? 'Método de pago' : 'Método del enganche / anticipo'}
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {(['efectivo', 'tarjeta', 'transferencia', 'vales', ...(saleType === 'contado' ? ['mixto'] : [])] as PaymentMethod[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPaymentMethod(m)}
                      className={`py-1.5 text-[11px] font-medium rounded-lg border capitalize cursor-pointer ${
                        paymentMethod === m
                          ? 'border-[#0D6E62] bg-[#E6F4F2] text-[#0D6E62]'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Cash tendered / mixed */}
            {saleType === 'contado' && paymentMethod === 'efectivo' && (
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Recibe en efectivo</label>
                <input
                  type="number"
                  min="0"
                  placeholder={totals.total.toFixed(2)}
                  value={cashPaid}
                  onChange={(e) => setCashPaid(e.target.value)}
                  className="w-full min-h-[38px] text-sm font-mono border border-slate-200 rounded-lg px-2.5 focus:outline-none focus:border-[#0D6E62]"
                />
                <div className="mt-1.5 flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => setCashPaid(totals.total.toFixed(2))}
                    className="px-2 py-1 text-[10px] font-mono font-semibold rounded border border-[#0D6E62]/30 bg-[#E6F4F2] text-[#0D6E62] hover:opacity-90 cursor-pointer"
                  >
                    Exacto
                  </button>
                  {[100, 200, 500, 1000].map((bill) => (
                    <button
                      key={bill}
                      type="button"
                      onClick={() => setCashPaid(String(bill))}
                      className="px-2 py-1 text-[10px] font-mono font-medium rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      ${bill}
                    </button>
                  ))}
                </div>
                {totals.change > 0 && (
                  <div className="mt-1.5 text-xs font-mono font-semibold text-[#0D6E62]">
                    Cambio: {money(totals.change)}
                  </div>
                )}
              </div>
            )}

            {saleType === 'contado' && paymentMethod === 'mixto' && (
              <div className="space-y-1.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">Efectivo</label>
                    <input
                      type="number"
                      min="0"
                      value={cashPaid}
                      onChange={(e) => setCashPaid(e.target.value)}
                      className="w-full text-xs font-mono border border-slate-200 rounded-md px-2 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">Tarjeta</label>
                    <input
                      type="number"
                      min="0"
                      value={cardPaid}
                      onChange={(e) => setCardPaid(e.target.value)}
                      className="w-full text-xs font-mono border border-slate-200 rounded-md px-2 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">Transf.</label>
                    <input
                      type="number"
                      min="0"
                      value={transferPaid}
                      onChange={(e) => setTransferPaid(e.target.value)}
                      className="w-full text-xs font-mono border border-slate-200 rounded-md px-2 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">Vales</label>
                    <input
                      type="number"
                      min="0"
                      value={voucherPaid}
                      onChange={(e) => setVoucherPaid(e.target.value)}
                      className="w-full text-xs font-mono border border-slate-200 rounded-md px-2 py-1.5"
                    />
                  </div>
                </div>
                <div className="text-[11px] font-mono flex justify-between text-slate-600">
                  <span>Suma mixta: {money(totals.mixTotal)}</span>
                  {totals.change > 0 && <span className="text-[#0D6E62] font-semibold">Cambio: {money(totals.change)}</span>}
                </div>
              </div>
            )}

            {/* Credit / Layaway financing */}
            {(saleType === 'credito' || saleType === 'apartado') && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-800">
                  {saleType === 'credito' ? 'Condiciones del crédito' : 'Condiciones del apartado'}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">Enganche / Anticipo</label>
                    <input
                      type="number"
                      min="0"
                      value={downPayment}
                      onChange={(e) => setDownPayment(e.target.value)}
                      placeholder="0.00"
                      className="w-full text-xs font-mono border border-slate-200 rounded-md px-2 py-1.5 bg-white"
                    />
                  </div>
                  {saleType === 'credito' && (
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">Interés (%)</label>
                      <input
                        type="number"
                        min="0"
                        readOnly={!canOverrideCreditTerms}
                        disabled={!canOverrideCreditTerms}
                        value={canOverrideCreditTerms ? interestRate : String(effectiveInterestRate)}
                        onChange={(e) => setInterestRate(e.target.value)}
                        className={`w-full text-xs font-mono border border-slate-200 rounded-md px-2 py-1.5 ${
                          canOverrideCreditTerms ? 'bg-white' : 'bg-slate-100 text-slate-500 cursor-not-allowed'
                        }`}
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">Núm. de pagos</label>
                    <input
                      type="number"
                      min="1"
                      max="60"
                      readOnly={!canOverrideCreditTerms}
                      disabled={!canOverrideCreditTerms}
                      value={canOverrideCreditTerms ? installmentCount : String(effectiveInstallmentCount)}
                      onChange={(e) => setInstallmentCount(e.target.value)}
                      className={`w-full text-xs font-mono border border-slate-200 rounded-md px-2 py-1.5 ${
                        canOverrideCreditTerms ? 'bg-white' : 'bg-slate-100 text-slate-500 cursor-not-allowed'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">Frecuencia</label>
                    <select
                      disabled={!canOverrideCreditTerms}
                      value={effectiveFrequency}
                      onChange={(e) => {
                        const f = e.target.value as PayFrequency;
                        setFrequency(f);
                        setFirstDueDate(addFrequencyISO(todayISO(), f, 1));
                      }}
                      className={`w-full text-xs border border-slate-200 rounded-md px-2 py-1.5 ${
                        canOverrideCreditTerms ? 'bg-white' : 'bg-slate-100 text-slate-500 cursor-not-allowed'
                      }`}
                    >
                      <option value="semanal">Semanal</option>
                      <option value="quincenal">Quincenal</option>
                      <option value="mensual">Mensual</option>
                    </select>
                  </div>
                </div>
                {!canOverrideCreditTerms && (
                  <p className="text-[10px] text-slate-500">
                    Condiciones fijadas desde Configuración → Tienda.
                  </p>
                )}
                <div>
                  <label className="block text-[10px] text-slate-500 mb-0.5">Primer vencimiento</label>
                  <input
                    type="date"
                    value={firstDueDate}
                    onChange={(e) => setFirstDueDate(e.target.value)}
                    className="w-full text-xs border border-slate-200 rounded-md px-2 py-1.5 bg-white"
                  />
                </div>
                <div className="pt-1.5 border-t border-slate-200 text-[11px] flex justify-between font-mono tabular-nums">
                  <span className="text-slate-600">
                    {totals.count} pagos {effectiveFrequency}es de
                  </span>
                  <span className="font-bold text-slate-900">{money(totals.installmentAmt)}</span>
                </div>
              </div>
            )}

            {/* Home delivery toggle */}
            {saleType !== 'cotizacion' && (
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createDelivery}
                    onChange={(e) => setCreateDelivery(e.target.checked)}
                    className="accent-[#0D6E62]"
                  />
                  <span>Programar entrega a domicilio</span>
                </label>
                {createDelivery && (
                  <div className="grid grid-cols-1 gap-1.5 pl-5">
                    <input
                      type="text"
                      placeholder="Dirección de entrega"
                      value={deliveryAddress}
                      onChange={(e) => setDeliveryAddress(e.target.value)}
                      className="text-xs border border-slate-200 rounded-md px-2 py-1.5"
                    />
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="date"
                        value={deliveryDate}
                        onChange={(e) => setDeliveryDate(e.target.value)}
                        className="text-xs border border-slate-200 rounded-md px-2 py-1.5"
                      />
                      <input
                        type="number"
                        min="0"
                        readOnly={!canEditDeliveryFee}
                        disabled={!canEditDeliveryFee}
                        placeholder="Flete $"
                        value={canEditDeliveryFee ? deliveryFee : String(effectiveDeliveryFee)}
                        onChange={(e) => setDeliveryFee(e.target.value)}
                        className={`text-xs font-mono border border-slate-200 rounded-md px-2 py-1.5 ${
                          canEditDeliveryFee ? 'bg-white' : 'bg-slate-100 text-slate-500 cursor-not-allowed'
                        }`}
                      />
                    </div>
                    {!canEditDeliveryFee && (
                      <p className="text-[10px] text-slate-500">
                        Flete fijado desde Configuración → Tienda.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <input
              type="text"
              placeholder="Nota del ticket (opcional)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 focus:outline-none focus:border-[#0D6E62]"
            />
          </div>
        )}
      </div>

      {/* Totals & Submit */}
      <div className="px-4 py-3.5 border-t border-slate-200 bg-slate-50 space-y-2.5">
        {error && (
          <div className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-lg px-2.5 py-2 break-words [overflow-wrap:anywhere]">
            {error}
          </div>
        )}
        <div className="space-y-1 text-xs tabular-nums">
          <div className="flex justify-between text-slate-600">
            <span>Subtotal</span>
            <span className="font-mono">{money(totals.subtotal)}</span>
          </div>
          {totals.discount > 0 && (
            <div className="flex justify-between text-[#0D6E62]">
              <span>
                {appliedCreditNote || totals.redeemedPoints > 0 ? 'Descuento / Puntos / Nota' : 'Descuento'}
              </span>
              <span className="font-mono">-{money(totals.discount)}</span>
            </div>
          )}
          {totals.redeemedPoints > 0 && (
            <div className="flex justify-between text-[11px] text-[#0D6E62]">
              <span>Canje de {totals.redeemedPoints} puntos</span>
              <span className="font-mono">-{money(totals.pointsDisc)}</span>
            </div>
          )}
          {appliedCreditNote && (
            <div className="flex justify-between text-[11px] text-[#B45309]">
              <span>Incluye nota {appliedCreditNote.folio}</span>
              <span className="font-mono">-{money(Math.min(totals.subtotal, totals.creditNoteDisc))}</span>
            </div>
          )}
          {totals.tax > 0 && (
            <>
              {totals.iepsTax > 0 ? (
                <>
                  <div className="flex justify-between text-slate-600">
                    <span>IVA ({taxRate}%)</span>
                    <span className="font-mono">{money(totals.ivaTax)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>IEPS</span>
                    <span className="font-mono">{money(totals.iepsTax)}</span>
                  </div>
                </>
              ) : (
                <div className="flex justify-between text-slate-600">
                  <span>{totals.hasMixedTaxRates ? `IVA (según producto)` : `IVA (${taxRate}%)`}</span>
                  <span className="font-mono">{money(totals.tax)}</span>
                </div>
              )}
            </>
          )}
          {totals.fee > 0 && (
            <div className="flex justify-between text-slate-600">
              <span>Flete</span>
              <span className="font-mono">{money(totals.fee)}</span>
            </div>
          )}
          <div className="flex justify-between items-baseline pt-1.5 border-t border-slate-200">
            <span className="font-semibold text-slate-900 text-sm">Total</span>
            <span className="font-mono font-bold text-lg text-slate-900">{money(totals.total)}</span>
          </div>
          {(saleType === 'credito' || saleType === 'apartado') && (
            <div className="flex justify-between text-[11px] text-[#B45309] font-mono">
              <span>Saldo a financiar</span>
              <span>{money(totals.totalWithInterest)}</span>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleCheckout}
          disabled={cart.length === 0 || submitting || (!activeCashSession && saleType !== 'cotizacion')}
          className="w-full min-h-[46px] bg-[#0D6E62] hover:bg-[#0A584E] disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-xl px-4 py-2.5 transition-colors cursor-pointer"
        >
          {submitting
            ? 'Procesando...'
            : !activeCashSession && saleType !== 'cotizacion'
            ? 'Abre caja para cobrar'
            : saleType === 'contado'
            ? `Cobrar ${money(totals.total)}`
            : saleType === 'credito'
            ? `Registrar crédito`
            : saleType === 'apartado'
            ? `Registrar apartado`
            : 'Guardar cotización'}
        </button>
      </div>
    </div>
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left: Product search & grid */}
      <div className="lg:col-span-8 space-y-4">
        <div className="space-y-1">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                placeholder="Buscar producto, SKU, marca, anaquel o escanear..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                className="w-full min-h-[44px] bg-white border border-slate-200 rounded-xl pl-9 pr-4 text-sm text-slate-900 focus:outline-none focus:border-[#0D6E62]"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                const nextType: SaleType = saleType === 'cotizacion' ? 'contado' : 'cotizacion';
                setSaleType(nextType);
                if (nextType !== 'contado' && paymentMethod === 'mixto') {
                  setPaymentMethod('efectivo');
                }
                setCart((prev) =>
                  prev.map((it) => ({
                    ...it,
                    unitPrice: resolvePosUnitPrice(it.product, it.qty, nextType).price,
                  })),
                );
              }}
              className={`min-h-[44px] px-4 border rounded-xl flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer shrink-0 transition-colors ${
                saleType === 'cotizacion'
                  ? 'bg-[#0D6E62] border-[#0D6E62] text-white'
                  : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
              }`}
              title="Cambiar entre venta y modo cotización"
            >
              <FileText className={`w-4 h-4 ${saleType === 'cotizacion' ? 'text-white' : 'text-[#0D6E62]'}`} />
              <span>{saleType === 'cotizacion' ? 'Cotizando' : 'Cotizar'}</span>
            </button>
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="min-h-[44px] px-4 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-slate-700 flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer shrink-0"
              title="Escanear código con cámara (F8)"
            >
              <Camera className="w-4 h-4 text-[#0D6E62]" />
              <span>Escanear</span>
            </button>
          </div>
          <div className="hidden lg:flex items-center gap-3 px-1 text-[11px] text-slate-400 font-mono">
            <span>F2 Buscar</span>
            <span>·</span>
            <span>F4 Pausar ticket</span>
            <span>·</span>
            <span>F8 Escáner</span>
            <span>·</span>
            <span>F9 Cobrar</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCatFilter(c)}
              className={`min-h-[36px] px-3.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                catFilter === c
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {c === 'todas' ? 'Todas' : CATEGORY_LABELS[c]}
            </button>
          ))}
        </div>

        {heldNotice && (
          <div className="text-xs text-[#0D6E62] bg-[#E6F4F2] border border-[#0D6E62]/30 rounded-xl px-3.5 py-2 flex items-center justify-between gap-2">
            <span>{heldNotice}</span>
            <button
              type="button"
              onClick={() => setHeldNotice(null)}
              className="text-[#0D6E62] hover:opacity-70 cursor-pointer"
              aria-label="Cerrar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {heldCarts.length > 0 && (
          <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#B45309]">
                <Pause className="w-3.5 h-3.5" />
                <span>Tickets en espera ({heldCarts.length})</span>
              </div>
              <span className="text-[11px] text-slate-500">Guardados en este dispositivo</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
              {heldCarts.map((h) => {
                const count = h.items.reduce((acc, it) => acc + it.qty, 0);
                const savedTime = new Date(h.savedAt).toLocaleTimeString('es-MX', {
                  hour: '2-digit',
                  minute: '2-digit',
                });
                return (
                  <div
                    key={h.id}
                    className="bg-white border border-amber-200/80 rounded-lg p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">{h.label}</div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {count} art. · {money(h.totalPreview)} · {savedTime}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => resumeHeldCart(h.id)}
                        className="min-h-[30px] inline-flex items-center gap-1 px-2.5 rounded-md bg-[#0D6E62] hover:bg-[#0A584E] text-white text-[11px] font-semibold cursor-pointer"
                      >
                        <Play className="w-3 h-3" />
                        <span>Retomar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteHeldCart(h.id)}
                        className="min-h-[30px] min-w-[30px] inline-flex items-center justify-center rounded-md text-slate-400 hover:text-[#B91C1C] hover:bg-red-50 cursor-pointer"
                        aria-label={`Eliminar ticket ${h.label}`}
                        title="Eliminar"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeCombos.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <Boxes className="w-3.5 h-3.5 text-[#0D6E62]" />
              <span>Combos y paquetes</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {activeCombos.map(({ combo, resolved, regularSum, savings, buildable }) => (
                <button
                  key={combo.id}
                  type="button"
                  onClick={() => addComboToCart(combo)}
                  className="text-left bg-[#E6F4F2]/60 hover:bg-[#E6F4F2] border border-[#0D6E62]/30 rounded-xl p-3 flex flex-col justify-between transition-colors cursor-pointer"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 truncate">{combo.name}</span>
                      {savings > 0 && (
                        <span className="text-[10px] font-mono font-bold text-[#0D6E62] shrink-0">
                          -{money(savings)}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600 line-clamp-1">
                      {resolved.map((r) => `${r.item.qty}× ${r.product.name}`).join(' · ')}
                    </div>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-2 font-mono tabular-nums">
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-sm font-bold text-slate-900">{money(combo.price)}</span>
                      {savings > 0 && (
                        <span className="text-[10px] text-slate-400 line-through">{money(regularSum)}</span>
                      )}
                    </div>
                    <span className={`text-[10px] ${buildable <= 0 ? 'text-[#B91C1C]' : 'text-slate-600'}`}>
                      {buildable} disp.
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {filteredProducts.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl px-6 py-12 text-center text-sm text-slate-500 space-y-3">
            <div>
              No se encontraron productos cargados. Regístralos en Catálogo e inventario o busca por código exacto.
            </div>
            {search.trim() && (
              <button
                type="button"
                disabled={searchingCode}
                onClick={() => void lookupAndAddByCode(search, true)}
                className="min-h-[38px] px-4 rounded-lg border border-[#0D6E62] text-[#0D6E62] hover:bg-[#E6F4F2] text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {searchingCode ? 'Buscando en la nube...' : `Buscar código o SKU "${search.trim()}" en la nube`}
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
            {filteredProducts.map((p) => {
              const inCart = cart.find((it) => it.product.id === p.id);
              const reserved = Number(p.reservedStock) || 0;
              const available = getAvailableStock(p);
              const outOfStock = available <= 0;
              const rawP = rawProductMap.get(p.id) ?? p;
              const otherBranchStock =
                activeBranches.length > 1
                  ? roundMoney(
                      activeBranches.reduce((acc, b) => {
                        if (b.id === currentBranchId) return acc;
                        return acc + getProductStockForBranch(rawP, b.id, defaultBranchId);
                      }, 0),
                    )
                  : 0;
              return (
                <div
                  key={p.id}
                  className={`bg-white border rounded-xl flex flex-col justify-between overflow-hidden transition-colors ${
                    inCart
                      ? 'border-[#0D6E62] bg-[#E6F4F2]/40'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => addToCart(p)}
                    className="text-left p-3.5 flex-1 flex flex-col justify-between min-h-[116px] cursor-pointer"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500">
                        <span className="truncate">{CATEGORY_LABELS[p.category]}</span>
                        {inCart && (
                          <span className="font-mono font-bold text-[#0D6E62]">×{inCart.qty}</span>
                        )}
                      </div>
                      <div className="mt-1 text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
                        {p.name}
                      </div>
                      {(() => {
                        const vCount = parseProductVariants(p.variantsJson).length;
                        const sCount = parseAvailableSerials(p.availableSerialsJson).length;
                        const meta = [
                          p.brand,
                          p.model,
                          p.variantSummary,
                          vCount > 0 ? `${vCount} var.` : '',
                          sCount > 0 ? `${sCount} series` : '',
                          p.location,
                        ].filter(Boolean);
                        if (meta.length === 0) return null;
                        return (
                          <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                            {meta.join(' · ')}
                          </div>
                        );
                      })()}
                    </div>

                    <div className="mt-3 pt-2 border-t border-slate-100 flex items-baseline justify-between gap-1">
                      <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                        {money(saleType === 'credito' && p.creditPrice ? p.creditPrice : p.salePrice)}
                      </span>
                      <span
                        className={`text-[11px] font-mono tabular-nums text-right ${
                          outOfStock ? 'text-[#B91C1C]' : available <= p.minStock ? 'text-[#B45309]' : 'text-slate-500'
                        }`}
                      >
                        Disp: {available} {UNIT_LABELS[p.unit]}
                        {reserved > 0 && (
                          <span className="block text-[9.5px] text-[#B45309]">Ap: {reserved}</span>
                        )}
                      </span>
                    </div>
                  </button>
                  {activeBranches.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setStockModalProduct(rawP)}
                      className={`px-3 py-1.5 border-t border-slate-100 text-[11px] flex items-center justify-between gap-1.5 cursor-pointer transition-colors ${
                        outOfStock && otherBranchStock > 0
                          ? 'bg-[#E6F4F2]/70 hover:bg-[#E6F4F2] text-[#0D6E62] font-semibold'
                          : 'bg-slate-50/70 hover:bg-slate-100 text-slate-500'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1 truncate">
                        <Building2 className="w-3 h-3 shrink-0" />
                        <span className="truncate">
                          {outOfStock && otherBranchStock > 0
                            ? `En otras suc.: ${otherBranchStock} ${UNIT_LABELS[p.unit]}`
                            : 'Ver sucursales'}
                        </span>
                      </span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Right: Desktop Cart */}
      <div className="hidden lg:block lg:col-span-4 lg:sticky lg:top-20 lg:h-[calc(100vh-6.5rem)]">
        {renderCartPanel()}
      </div>

      {/* Mobile Floating Cart Button */}
      {cart.length > 0 && !cartOpenMobile && (
        <button
          type="button"
          onClick={() => setCartOpenMobile(true)}
          className="lg:hidden fixed bottom-20 left-4 right-4 z-20 min-h-[48px] bg-[#0D6E62] text-white rounded-xl px-4 flex items-center justify-between shadow-lg text-sm font-semibold"
        >
          <span>Ver ticket ({totalItems})</span>
          <span className="font-mono tabular-nums">{money(totals.total)}</span>
        </button>
      )}

      {/* Mobile Cart Sheet */}
      {cartOpenMobile && (
        <div className="lg:hidden fixed inset-0 z-50 bg-slate-900/50 flex flex-col justify-end">
          <div className="h-[88vh] bg-white rounded-t-2xl overflow-hidden">{renderCartPanel()}</div>
        </div>
      )}

      {/* Ticket Modal */}
      {ticket && data.store && (
        <TicketModal
          store={data.store}
          sale={ticket.sale}
          items={ticket.items}
          receivable={ticket.receivable}
          customer={
            ticket.sale.customerId
              ? data.customers.find((c) => c.id === ticket.sale.customerId) ?? null
              : null
          }
          customerPhone={ticket.customerPhone}
          products={data.products}
          mode={ticket.sale.saleType === 'cotizacion' ? 'quote' : 'ticket'}
          onClose={() => setTicket(null)}
        />
      )}

      {/* Barcode Scanner Modal */}
      {scannerOpen && (
        <BarcodeScannerModal
          title="Escanear producto para ticket"
          onDetected={(code) => {
            setScannerOpen(false);
            void lookupAndAddByCode(code, true);
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}
      {/* Read-only Branch Stock Modal */}
      {stockModalProduct && (
        <BranchStockModal
          product={stockModalProduct}
          branches={data.branches}
          stockTransfers={data.stockTransfers}
          activeBranchId={currentBranchId}
          defaultBranchId={defaultBranchId}
          onClose={() => setStockModalProduct(null)}
        />
      )}
    </div>
  );
}
