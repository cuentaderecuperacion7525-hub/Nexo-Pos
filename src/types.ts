export type ProductCategory = 'abarrotes' | 'ropa' | 'muebles' | 'linea_blanca' | 'electrodomesticos' | 'otros';
export type ProductUnit = 'pieza' | 'kg' | 'g' | 'litro' | 'paquete' | 'caja';
export type ProductTaxProfile = 'general' | 'iva_0' | 'exento' | 'ieps';
export type SaleType = 'contado' | 'credito' | 'apartado' | 'cotizacion';
export type PaymentMethod = 'efectivo' | 'tarjeta' | 'transferencia' | 'vales' | 'mixto' | 'credito';
export type SimplePaymentMethod = 'efectivo' | 'tarjeta' | 'transferencia';
export type SaleStatus = 'completada' | 'pendiente' | 'cancelada';
export type ReceivableKind = 'credito' | 'apartado' | 'fiado';
export type ReceivableStatus = 'corriente' | 'vencida' | 'liquidada';
export type PayFrequency = 'semanal' | 'quincenal' | 'mensual';
export type PayableStatus = 'pendiente' | 'parcial' | 'vencida' | 'pagada';
export type ExpenseCategory =
  | 'renta'
  | 'luz'
  | 'agua'
  | 'internet'
  | 'sueldos'
  | 'transporte'
  | 'limpieza'
  | 'papeleria'
  | 'mantenimiento'
  | 'otro';
export type DeliveryStatus = 'pendiente' | 'en_ruta' | 'entregada' | 'cancelada';
export type StaffRole = 'owner' | 'admin' | 'manager' | 'cashier' | 'seller' | 'collector' | 'warehouse' | 'accountant';
export type MoveType = 'entrada' | 'salida' | 'venta' | 'ajuste' | 'merma' | 'devolucion' | 'compra';

export type ReturnResolution = 'efectivo' | 'transferencia' | 'nota_credito' | 'cambio';
export type ReturnStatus = 'activa' | 'aplicada' | 'reembolsada';
export type WarrantyStatus = 'recibido' | 'diagnostico' | 'reparacion' | 'listo' | 'entregado' | 'rechazado';
export type PromotionKind = 'porcentaje' | 'monto_fijo' | '2x1' | 'mayoreo';
export type PromotionScope = 'todas' | ProductCategory;

export type NavModule =
  | 'dashboard'
  | 'pos'
  | 'sales'
  | 'invoicing'
  | 'receivables'
  | 'payables'
  | 'banking'
  | 'catalog'
  | 'expiries'
  | 'inventory_count'
  | 'transfers'
  | 'expiry_adjustments'
  | 'combos'
  | 'customers'
  | 'purchases'
  | 'cash'
  | 'expenses'
  | 'deliveries'
  | 'returns'
  | 'warranties'
  | 'promotions'
  | 'reports'
  | 'staff'
  | 'updates';

export interface StoreConfig {
  id: string;
  ownerId: string;
  name: string;
  currency: string;
  taxRate: number;
  phone?: string;
  address?: string;
  rfc?: string;
  taxRegime?: string;
  postalCode?: string;
  municipality?: string;
  state?: string;
  ticketFooter?: string;
  ticketWidth?: '80mm' | '58mm';
  posTaxPolicy?: 'siempre' | 'nunca' | 'opcional';
  invoiceSeries?: string;
  invoiceNextFolio?: number;
  quoteValidityDays?: number;
  defaultCreditInterestRate?: number;
  defaultCreditFrequency?: PayFrequency;
  defaultCreditInstallments?: number;
  lockCreditTermsForStaff?: boolean;
  defaultLateFeePct?: number;
  defaultSellerCommissionPct?: number;
  inventoryBlindPolicy?: 'siempre' | 'nunca' | 'opcional';
  labelFormat?: 'carta' | 'termica';
  defaultDeliveryFee?: number;
  allowCashierEditDeliveryFee?: boolean;
  dailySalesGoal?: number;
  loyaltyEnabled?: boolean;
  loyaltyEarnPerAmount?: number;
  loyaltyPointValue?: number;
  nextFolio: number;
  outOfStockPolicy?: 'permitir' | 'supervisor' | 'bloquear';
  requireSerialOnSale?: boolean;
  costMethod?: 'ultimo_costo' | 'promedio_ponderado';
  transferOverdueDays?: number;
  roleMaxDiscounts?: Partial<Record<StaffRole, number>>;
  roleCanViewCosts?: Partial<Record<StaffRole, boolean>>;
  maxCashWithdrawalNoAuth?: number;
  requireAuthOnReturns?: boolean;
  requireAuthBelowCost?: boolean;
  requireAuthWaiveLateFee?: boolean;
  closedPeriodUntil?: string;
  inventoryFreezeActive?: boolean;
  inventoryFreezeBranchIds?: string[];
  inventoryFreezeReason?: string;
  inventoryFreezeBy?: string;
  inventoryFreezeAt?: string;
  blindCashClose?: boolean;
  appVersion: string;
  seeded: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StaffMember {
  id: string;
  ownerId: string;
  name: string;
  email: string;
  role: StaffRole;
  active: boolean;
  allowedBranchIds?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Branch {
  id: string;
  ownerId: string;
  name: string;
  address?: string;
  phone?: string;
  folioPrefix?: string;
  nextFolio?: number;
  active: boolean;
  isDefault: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProductVariant {
  size: string;
  color: string;
  stock: number;
  sku?: string;
}

export interface Product {
  id: string;
  ownerId: string;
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
  reservedStock?: number;
  branchStocksJson?: string;
  branchPricesJson?: string;
  minStock: number;
  variantSummary?: string;
  variantsJson?: string;
  expiryDate?: string;
  warrantyMonths?: number;
  trackSerial?: boolean;
  availableSerialsJson?: string;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InventoryMove {
  id: string;
  ownerId: string;
  productId: string;
  productName: string;
  type: MoveType;
  qty: number;
  previousStock: number;
  newStock: number;
  unitCost?: number;
  totalCost?: number;
  reason: string;
  referenceId?: string;
  reversedMoveId?: string;
  isReversal?: boolean;
  branchId?: string;
  branchName?: string;
  userId: string;
  userName: string;
  createdAt?: unknown;
}

export interface Customer {
  id: string;
  ownerId: string;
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
  creditBalance: number;
  points: number;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Supplier {
  id: string;
  ownerId: string;
  name: string;
  contactName?: string;
  phone: string;
  email?: string;
  address?: string;
  paymentTermsDays: number;
  balanceOwed: number;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SaleItem {
  id?: string;
  productId: string;
  productName: string;
  sku?: string;
  category?: string;
  unit?: string;
  qty: number;
  unitPrice: number;
  costPrice: number;
  discount: number;
  total: number;
  serialNumber?: string;
  variant?: string;
}

export interface Sale {
  id: string;
  ownerId: string;
  folio: string;
  saleType: SaleType;
  customerId?: string;
  customerName: string;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  downPayment: number;
  amountPaid: number;
  changeGiven: number;
  balanceDue: number;
  paymentMethod: PaymentMethod;
  paymentBreakdownCash?: number;
  paymentBreakdownCard?: number;
  paymentBreakdownTransfer?: number;
  paymentBreakdownVoucher?: number;
  pointsRedeemed?: number;
  pointsEarned?: number;
  itemCount: number;
  itemsSummary: string;
  status: SaleStatus;
  cashSessionId?: string;
  branchId?: string;
  branchName?: string;
  notes?: string;
  invoiceStatus?: 'ninguna' | 'emitida';
  invoiceFolio?: string;
  invoicedAt?: string;
  invoicedBy?: string;
  invoiceRfc?: string;
  invoiceFiscalName?: string;
  invoiceTaxRegime?: string;
  invoiceCfdiUse?: string;
  invoicePostalCode?: string;
  invoiceAddress?: string;
  invoiceNotes?: string;
  userId: string;
  userName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Receivable {
  id: string;
  ownerId: string;
  saleId?: string;
  folio: string;
  customerId: string;
  customerName: string;
  customerPhone?: string;
  kind: ReceivableKind;
  originalAmount: number;
  downPayment: number;
  financedAmount: number;
  interestRate: number;
  totalWithInterest: number;
  paidAmount: number;
  balanceDue: number;
  installmentCount: number;
  paidInstallments: number;
  installmentAmount: number;
  frequency: PayFrequency;
  nextDueDate: string;
  dueDate: string;
  status: ReceivableStatus;
  lateFeeAmount?: number;
  merchandiseStatus?: 'retenida' | 'entregada' | 'cancelada';
  stockReserved?: boolean;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReceivablePayment {
  id: string;
  ownerId: string;
  receivableId: string;
  amount: number;
  lateFeeAdded?: number;
  method: SimplePaymentMethod;
  previousBalance: number;
  newBalance: number;
  cashSessionId?: string;
  notes?: string;
  userId: string;
  userName: string;
  createdAt?: unknown;
}

export interface Payable {
  id: string;
  ownerId: string;
  supplierId: string;
  supplierName: string;
  invoiceNumber: string;
  purchaseId?: string;
  concept: string;
  originalAmount: number;
  paidAmount: number;
  balanceDue: number;
  issueDate: string;
  dueDate: string;
  status: PayableStatus;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PayablePayment {
  id: string;
  ownerId: string;
  payableId: string;
  amount: number;
  method: SimplePaymentMethod;
  source: 'caja' | 'banco';
  previousBalance: number;
  newBalance: number;
  cashSessionId?: string;
  notes?: string;
  userId: string;
  userName: string;
  createdAt?: unknown;
}

export interface Purchase {
  id: string;
  ownerId: string;
  folio: string;
  supplierId: string;
  supplierName: string;
  paymentType: 'contado' | 'credito';
  invoiceNumber: string;
  total: number;
  itemCount: number;
  itemsSummary: string;
  linesJson?: string;
  status: 'recibida' | 'pendiente' | 'cancelada';
  branchId?: string;
  branchName?: string;
  notes?: string;
  receivedAt?: string;
  userId: string;
  userName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CashSession {
  id: string;
  ownerId: string;
  status: 'abierta' | 'cerrada';
  openingFund: number;
  cashSales: number;
  cardSales: number;
  transferSales: number;
  voucherSales?: number;
  creditDownPayments: number;
  receivableCollectionsCash: number;
  payablePaymentsCash: number;
  cashIn: number;
  cashOut: number;
  expectedCash: number;
  countedCash?: number;
  difference?: number;
  openedBy: string;
  closedBy?: string;
  branchId?: string;
  branchName?: string;
  notes?: string;
  openedAt: string;
  closedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CashMovement {
  id: string;
  ownerId: string;
  cashSessionId: string;
  type: 'entrada' | 'salida';
  category: 'gasto' | 'proveedor' | 'retiro' | 'fondo' | 'cobro' | 'otro';
  amount: number;
  description: string;
  branchId?: string;
  branchName?: string;
  userId: string;
  userName: string;
  createdAt?: unknown;
}

export interface Expense {
  id: string;
  ownerId: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  method: SimplePaymentMethod;
  date: string;
  recurring: boolean;
  cashSessionId?: string;
  branchId?: string;
  branchName?: string;
  userId: string;
  createdAt?: unknown;
}

export interface Delivery {
  id: string;
  ownerId: string;
  saleId?: string;
  folio: string;
  customerId?: string;
  customerName: string;
  customerPhone?: string;
  address: string;
  itemsSummary: string;
  scheduledDate: string;
  driverName?: string;
  deliveryFee: number;
  status: DeliveryStatus;
  recipientName?: string;
  signatureSvgPath?: string;
  deliveredAt?: string;
  installedNotes?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AuditCategory = 'operacion' | 'autorizacion' | 'reimpresion' | 'seguridad';

export interface AuditLog {
  id: string;
  ownerId: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  category?: AuditCategory;
  beforeValue?: string;
  afterValue?: string;
  authorizedBy?: string;
  branchName?: string;
  userId: string;
  userName: string;
  createdAt?: unknown;
}

export interface CartItem {
  lineId?: string;
  product: Product;
  qty: number;
  unitPrice: number;
  discount: number;
  serialNumber: string;
  variant: string;
}

export interface ReturnRecord {
  id: string;
  ownerId: string;
  folio: string;
  saleFolio?: string;
  customerId?: string;
  customerName: string;
  productId?: string;
  productName: string;
  variant?: string;
  serialNumber?: string;
  qty: number;
  amount: number;
  resolution: ReturnResolution;
  reason: string;
  returnToStock: boolean;
  status: ReturnStatus;
  cashSessionId?: string;
  branchId?: string;
  branchName?: string;
  userId: string;
  userName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WarrantyTicket {
  id: string;
  ownerId: string;
  folio: string;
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
  status: WarrantyStatus;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Promotion {
  id: string;
  ownerId: string;
  name: string;
  kind: PromotionKind;
  value: number;
  scope: PromotionScope;
  minAmount: number;
  startDate?: string;
  endDate?: string;
  active: boolean;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StoreSnapshot {
  store: StoreConfig | null;
  products: Product[];
  customers: Customer[];
  suppliers: Supplier[];
  sales: Sale[];
  receivables: Receivable[];
  payables: Payable[];
  purchases: Purchase[];
  cashSessions: CashSession[];
  cashMovements: CashMovement[];
  expenses: Expense[];
  deliveries: Delivery[];
  inventoryMoves: InventoryMove[];
  staff: StaffMember[];
  auditLogs: AuditLog[];
  returns: ReturnRecord[];
  warranties: WarrantyTicket[];
  promotions: Promotion[];
  combos: Combo[];
  bankAccounts: BankAccount[];
  bankMovements: BankMovement[];
  accessCredentials: AccessCredential[];
  branches: Branch[];
  stockTransfers: StockTransfer[];
}

export type StockTransferStatus = 'en_transito' | 'recibido' | 'con_discrepancia' | 'cancelado';
export type TransferMissingResolution = 'regresar_origen' | 'pendiente_transito' | 'merma' | 'discrepancia';
export type TransferDiscrepancyParty = 'origen' | 'destino' | 'traslado';

export interface StockTransfer {
  id: string;
  ownerId: string;
  folio: string;
  shipmentFolio?: string;
  productId: string;
  productName: string;
  sku?: string;
  fromBranchId: string;
  fromBranchName: string;
  toBranchId: string;
  toBranchName: string;
  qty: number;
  receivedQty?: number;
  missingQty?: number;
  missingResolution?: TransferMissingResolution;
  discrepancyParty?: TransferDiscrepancyParty;
  discrepancyStatus?: 'abierta' | 'resuelta';
  discrepancyNotes?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  unitCost: number;
  status: StockTransferStatus;
  notes?: string;
  sentBy: string;
  receivedBy?: string;
  receivedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AccessCredential {
  id: string;
  ownerId: string;
  operatorId: string;
  username: string;
  displayName: string;
  role: StaffRole;
  salt: string;
  passwordHash: string;
  iterations: number;
  active: boolean;
  allowedBranchIds?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type BankAccountKind = 'banco' | 'terminal' | 'caja_fuerte' | 'billetera';
export type BankMovementType = 'deposito' | 'retiro' | 'comision' | 'transferencia_in' | 'transferencia_out';

export interface BankAccount {
  id: string;
  ownerId: string;
  name: string;
  bankName?: string;
  accountLast4?: string;
  kind: BankAccountKind;
  openingBalance: number;
  currentBalance: number;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BankMovement {
  id: string;
  ownerId: string;
  accountId: string;
  accountName: string;
  type: BankMovementType;
  amount: number;
  concept: string;
  date: string;
  reference?: string;
  reconciled: boolean;
  userId: string;
  userName: string;
  createdAt?: unknown;
}

export interface ComboItem {
  productId: string;
  productName: string;
  qty: number;
  unitPrice: number;
}

export interface Combo {
  id: string;
  ownerId: string;
  name: string;
  description?: string;
  category: PromotionScope;
  price: number;
  regularPrice: number;
  itemsJson: string;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const APP_VERSION = '1.73.0';

export const APP_RELEASES = [
  {
    version: '1.73.0',
    date: '2026-12-27',
    title: 'Consulta Rápida por Cliente (Perfil, Límite y Compras Pendientes)',
    changes: [
      'Nuevo selector y buscador rápido de cliente en Cuentas por Cobrar.',
      'Al seleccionar un cliente se despliega su tarjeta de información completa: Nombre, Dirección, Socio desde, Límite de crédito y saldo actual.',
      'Muestra de forma clara todas sus compras pendientes por pagar con el botón directo "Seleccionar y abonar".',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.72.0',
    date: '2026-12-27',
    title: 'Corte Ciego de Caja (Corte X y Cierre de Turno Ciego)',
    changes: [
      'Nuevo ajuste en Configuración → Tienda → Caja para activar el "Corte de caja ciego".',
      'Cuando está activo, el sistema oculta el efectivo esperado en cajón al momento de cerrar turno, exigiendo al cajero realizar el conteo físico real antes de revelar la diferencia y registrar el corte Z.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.71.0',
    date: '2026-12-27',
    title: 'Cuentas por Cobrar en Menú de Ventas y Detalle de Artículos por Ticket',
    changes: [
      'Se movió el módulo de Cuentas por Cobrar (abonos al cliente, créditos y apartados) al menú de Ventas y Caja para acceso directo y natural del cajero.',
      'Ahora en cada crédito o apartado puedes consultar el detalle de artículos (partidas) del ticket original con su desglose de cantidad, precio y saldo proporcional.',
      'Al registrar abonos se muestra el desglose por artículo para visualizar a qué productos se aplica el pago.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.70.0',
    date: '2026-12-27',
    title: 'Reabastecimiento Predictivo (Días de Inventario Restantes)',
    changes: [
      'En Compras y Proveedores → Resurtido ahora se calcula el ritmo de venta diario y los días de inventario restantes con tus ventas reales.',
      'Puedes elegir la ventana de análisis (7, 15 o 30 días), la cobertura objetivo (7, 15 o 30 días) y alternar entre "Riesgo + mínimo" o "Solo bajo mínimo".',
      'La tabla ahora ordena por urgencia (Agotado, Crítico ≤ 3 días, Pronto ≤ 7 días, Bajo mínimo y Planear) e incluye Venta/día, Días restantes y resumen rápido arriba.',
      'La exportación a Excel, el mensaje de WhatsApp y las notas al crear órdenes de compra ahora incluyen los días de inventario y cobertura elegida.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.69.0',
    date: '2026-12-27',
    title: 'Corrección de Retroceso Consecutivo (Sin Salirse en 2.º Atrás)',
    changes: [
      'Se corrigió el fallo en Android/Chrome/WebView donde dos retrocesos seguidos dentro de submenús saltaban el historial y cerraban la aplicación.',
      'Ahora cada cambio de módulo, submenú/pestaña, menú lateral y vista de impresión registra un paso real en el historial a partir del toque del usuario, por lo que puedes retroceder tantos niveles seguidos como necesites sin salirte.',
      'La protección de doble Atrás (2.5 s) ahora solo se activa cuando ya regresaste a la pantalla principal y se rearma automáticamente con el siguiente toque.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.68.0',
    date: '2026-12-27',
    title: 'Navegación Atrás Paso a Paso (Modales y Submenús)',
    changes: [
      'El gesto o botón Atrás ahora respeta cada nivel: primero cierra el menú lateral móvil, luego la vista previa/impresión de tickets, facturas o cotizaciones y cualquier ventana modal abierta.',
      'Después de cerrar modales, Atrás retrocede al submenú o pestaña interna anterior (por ejemplo: Cotizaciones → Todas, Configuración → Tienda → sección anterior, Catálogo → Etiquetas → Productos, Compras, Facturación, Bancos y Traspasos) antes de regresar al módulo anterior.',
      'Mantiene la protección de doble Atrás en menos de 2.5 segundos en la pantalla principal para evitar cierres accidentales en celular, tablet o computadora táctil.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.67.0',
    date: '2026-12-27',
    title: 'Navegación Atrás Integrada y Protección Doble-Atrás para Salir',
    changes: [
      'Ahora al deslizar desde el borde (izquierda a derecha o derecha a izquierda) o presionar Atrás en celular, tablet o computadora táctil regresas al menú anterior dentro de la app en lugar de cerrarla.',
      'Si el menú lateral móvil, guía de instalación o una ventana modal están abiertos, el gesto Atrás primero los cierra sin sacarte de tu pantalla.',
      'Al llegar a la pantalla principal se bloquea el cierre accidental: muestra un aviso breve y solo sale si vuelves a retroceder dos veces seguidas en menos de 2.5 segundos.',
      'Se desactivó el gesto horizontal de navegación accidental del navegador (overscroll-behavior-x: none).',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.66.0',
    date: '2026-12-27',
    title: 'Facturas más Limpias y Bloqueo hasta Liquidación Total',
    changes: [
      'Se quitaron las leyendas de caja (Pagado, Cambio, Enganche / Anticipo, Saldo pendiente y plan de pagos) de la vista previa, impresión y PDF de facturas formales; ahora muestran únicamente Subtotal, Descuento (si aplica), IVA y Total.',
      'El ticket térmico de compra conserva el desglose completo de cobro (Pagado, Cambio, Enganche y Saldo pendiente).',
      'En Facturación, las ventas a crédito o apartado ahora muestran "Pendiente de liquidar" con su saldo y no permiten emitir la factura hasta que la deuda esté 100% liquidada.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.65.0',
    date: '2026-12-27',
    title: 'Configuración de Tienda Reorganizada y Tema Centralizado',
    changes: [
      'La pestaña Configuración → Tienda se reorganizó en 6 secciones claras con filtro rápido: Identidad y fiscal, Tickets y facturas, Caja y flete, Crédito y puntos, Inventario y Equipo.',
      'Se amplió el diseño en pantalla de escritorio para reducir el scroll y agrupar los ajustes en tarjetas limpias con un solo botón principal de guardado.',
      'Se retiró el botón de cambio de tema (claro/oscuro) de la barra superior y del menú lateral móvil para evitar cambios accidentales durante el turno; ahora se controla desde Configuración → Tienda → Equipo.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.64.0',
    date: '2026-12-27',
    title: 'Flete Base, Meta Diaria en la Nube y Monedero de Puntos',
    changes: [
      'En Configuración → Tienda ahora defines el flete base para entregas a domicilio y si permites o bloqueas su edición al cajero en Caja POS.',
      'La meta diaria de ventas ahora se configura desde Configuración → Tienda y se sincroniza en la nube para todo el negocio (sin botón de edición directa en el Dashboard).',
      'Se agregaron controles del Monedero de Puntos en Configuración → Tienda: activar/desactivar el programa, cuántos pesos otorgan 1 punto y cuánto vale cada punto al canjear.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.63.0',
    date: '2026-12-27',
    title: 'Conteo a Ciegas y Formato de Etiquetas desde Configuración',
    changes: [
      'En Configuración → Tienda ahora defines la política de conteo a ciegas (siempre a ciegas con autorización de supervisor para revelar diferencias, nunca a ciegas o permitir elegir).',
      'El formato de impresión de etiquetas de precio y código de barras (Carta 3 col. o Térmica 58 mm) se movió a Configuración → Tienda y se bloqueó en el Catálogo para toda la tienda.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.62.0',
    date: '2026-12-27',
    title: 'Crédito, Cobranza y Comisiones desde Configuración',
    changes: [
      'En Configuración → Tienda ahora defines el interés (%) predeterminado, frecuencia de pagos, número de pagos, recargo moratorio (%) y el porcentaje de comisión de vendedores.',
      'Se agregó la opción "Bloquear condiciones de crédito en caja y cobranza" para que cajeros y vendedores no puedan cambiar interés, plazo, frecuencia ni mora (solo supervisores pueden editarlos).',
      'En Reportes, el porcentaje de comisión por vendedor ahora se toma automáticamente desde Configuración → Tienda en modo solo lectura.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.61.0',
    date: '2026-12-27',
    title: 'Política de IVA, Folios Automáticos de Factura y Vigencia de Cotizaciones',
    changes: [
      'En Configuración → Tienda ahora defines la política de IVA en Caja POS (siempre cobrar, nunca cobrar o permitir elegir en caja).',
      'Se agregaron Serie y Siguiente folio automático para Facturas: al emitir una factura el folio se asigna solo y queda protegido de edición manual.',
      'La vigencia de cotizaciones (días) ahora se configura desde Configuración → Tienda y se aplica automáticamente en la vista previa y en el PDF.',
      'Se corrigió la regla de permisos de tienda para permitir guardar el tamaño de ticket térmico junto con todas las nuevas configuraciones.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.60.0',
    date: '2026-12-27',
    title: 'Tamaño de Ticket Bloqueado desde Configuración de Tienda',
    changes: [
      'El ancho del ticket térmico (80 mm o 58 mm) ahora se configura exclusivamente desde Configuración → Tienda y se guarda sincronizado para toda la tienda.',
      'Se eliminó el selector de ancho al momento de imprimir el ticket en Caja POS, Historial y Facturación para evitar que los cajeros cambien el formato accidentalmente.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.59.0',
    date: '2026-12-27',
    title: 'Ticket Solo Impresión y Envío de PDF / XML por WhatsApp',
    changes: [
      'Los tickets de compra en Caja POS (80 mm / 58 mm) ya no muestran envío por WhatsApp; quedan exclusivamente para impresión térmica en tienda.',
      'Las cotizaciones ahora generan un archivo PDF tamaño Carta con QR, totales y vigencia para compartir directamente como archivo adjunto en WhatsApp o descargarlo.',
      'Las facturas generan su PDF y un archivo XML CFDI 4.0 de prueba (para configuraciones previas) que pueden enviarse juntos por WhatsApp o descargarse por separado.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.58.0',
    date: '2026-12-27',
    title: 'Ticket de Compra en Caja POS y Nuevo Módulo Dedicado de Facturación',
    changes: [
      'Al cobrar una venta en Caja POS o imprimir desde Ventas y Cotizaciones ahora se genera únicamente el Ticket de compra (80 mm / 58 mm), sin emitir factura en caja.',
      'Se agregó el nuevo módulo "Facturación" dentro de Ventas y Caja (habilitado para Dueño, Administrador, Gerente y consulta de Contador; bloqueado para Cajeros y Vendedores).',
      'Desde Facturación puedes buscar tickets vigentes, capturar o validar RFC, Razón Social, Régimen Fiscal, Uso de CFDI y Código Postal (con autocompletado SEPOMEX), emitir la Factura en Tamaño Carta e imprimirla o enviarla por WhatsApp.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.57.0',
    date: '2026-12-27',
    title: 'Compatibilidad Total al Actualizar Configuración de Tienda',
    changes: [
      'Se ajustó la validación de actualización en reglas de Firebase para validar estrictamente cada campo modificado sin rechazar documentos de tienda creados en versiones anteriores que contengan campos nulos o legados.',
      'Reglas desplegadas y listas en la nube.',
    ],
  },
  {
    version: '1.56.0',
    date: '2026-12-27',
    title: 'Guardado de Tienda Corregido y Autocompletado por Código Postal',
    changes: [
      'Se corrigió el error de permisos al guardar la configuración de tienda en cuentas creadas con versiones anteriores y se desplegaron las reglas actualizadas de Firebase.',
      'Al ingresar un código postal de 5 dígitos en Configuración → Tienda, ahora se cargan automáticamente sus colonias (SEPOMEX), además de rellenar Municipio, Estado y la colonia seleccionada dentro de la dirección.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.55.0',
    date: '2026-12-27',
    title: 'Lugar de Expedición con Municipio y Estado',
    changes: [
      'En cotizaciones y facturas, el campo "Lugar expedición" ahora muestra únicamente el municipio y estado configurados de la tienda (sin mostrar "SUC. Matriz" ni código postal ahí).',
      'Se agregaron los campos "Municipio / Alcaldía" y "Estado" en Configuración → Tienda y se actualizaron las reglas de seguridad de Firebase para guardarlos.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.54.0',
    date: '2026-12-27',
    title: 'Nombre Limpio en Campo Atendió (Sin Rol ni Repeticiones)',
    changes: [
      'En cotizaciones, facturas y tickets el campo "Atendió" ahora muestra únicamente el nombre limpio una sola vez, eliminando etiquetas de usuario/rol (como @admin) y apodos o apellidos repetidos.',
      'Las nuevas ventas y cotizaciones guardan directamente el nombre limpio de quien atiende, manteniendo el usuario en la bitácora interna de auditoría.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.53.0',
    date: '2026-12-27',
    title: 'Barra de Progreso al Actualizar y Documentos Más Limpios',
    changes: [
      'Se eliminó la franja superior informativa tanto en cotizaciones como en facturas para mantener el encabezado completamente limpio.',
      'Al confirmar "Instalar actualización" desde el aviso superior o Configuración, ahora se muestra una barra de progreso animada con porcentaje y etapa de instalación antes de reiniciar la app.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.52.0',
    date: '2026-12-27',
    title: 'Ajustes de Leyendas en Cotizaciones y Facturas',
    changes: [
      'En cotizaciones y facturas se eliminó la leyenda "Tamaño Carta (8.5 × 11 in)" y la frase "Gestiona tu tienda, facturas y cotizaciones".',
      'En el pie de cotizaciones ahora aparece junto a Nexo Pos: "Documento de cotización comercial: precios y existencias sujetos a disponibilidad al confirmar la compra."',
      'En cotizaciones se retiró el mensaje "¡Gracias por su compra! Revise su mercancía al salir." tanto en el documento impreso como en WhatsApp, sustituyéndolo por un aviso propio de vigencia de cotización.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.51.0',
    date: '2026-12-27',
    title: 'Guardado Directo de Cotizaciones y Protección de Folio',
    changes: [
      'Se separó el incremento del contador de folio de la transacción principal al registrar cotizaciones y ventas para que un campo antiguo en el registro de tienda o sucursal nunca bloquee el guardado del documento.',
      'Se reforzó la sanitización de importes, métodos de pago y referencias en cada partida de la cotización, manteniendo respaldo automático del siguiente folio en caso de que la tienda requiera migración.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.50.0',
    date: '2026-12-27',
    title: 'Corrección de Permisos al Guardar Cotizaciones y Datos Fiscales',
    changes: [
      'Se actualizaron y desplegaron las reglas de seguridad de Firebase para permitir guardar cotizaciones desde Caja POS y actualizar campos fiscales de tienda (RFC, Régimen Fiscal, Código Postal) y clientes (Régimen Fiscal, Uso de CFDI).',
      'Se reforzó la validación de folio, artículos e importes al registrar cotizaciones y ventas para evitar rechazos por datos incompletos.',
      'Se mejoró el ajuste de texto en los avisos de error de Caja POS y Configuración para que los mensajes largos se lean completos en pantalla de celular.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.49.0',
    date: '2026-12-26',
    title: 'Impresión Obligatoria en Tamaño Carta para Cotizaciones y Facturas',
    changes: [
      'Las cotizaciones ahora quedan bloqueadas exclusivamente en Tamaño Carta (8.5 × 11 in), sin opciones de ticket térmico.',
      'Todas las facturas y comprobantes de venta siempre abren e imprimen por defecto en Tamaño Carta (manteniendo el ticket térmico de 80 mm / 58 mm como opción manual temporal si requieres imprimir en mini-impresora).',
      'Se aisló la impresión del comprobante para evitar que aparezca el fondo del sistema y se corrigieron las columnas de Emisor, Receptor, Totales y QR para que se impriman a 2 columnas completas en hoja Carta.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.48.0',
    date: '2026-12-26',
    title: 'Formato Carta CFDI para Facturas y Cotizaciones',
    changes: [
      'Facturas, comprobantes de venta y cotizaciones ahora abren por defecto en tamaño Carta con diseño estructurado: Emisor, Folio, Receptor, tabla detallada de Conceptos con base e impuesto por partida, Forma y Método de pago, Importe en letra y código QR.',
      'Se agregaron campos fiscales opcionales (RFC, Régimen Fiscal y Código Postal en Configuración → Tienda, además de Régimen Fiscal y Uso de CFDI en Clientes) para completar el documento automáticamente.',
      'Los formatos térmicos de 80 mm y 58 mm siguen disponibles en el selector del comprobante cuando necesites imprimir en impresora de tickets.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.47.0',
    date: '2026-12-26',
    title: 'Acceso Directo para Hacer Cotizaciones',
    changes: [
      'Se agregó el botón "Nueva cotización" dentro de Ventas y cotizaciones para abrir Caja POS directamente en modo cotización.',
      'Se agregó un botón visible "Cotizar" en la barra superior de Caja POS (tanto en escritorio como en celular) y se aclaró la pestaña "Cotizar" en el panel del ticket.',
      'Ahora al estar la caja cerrada también se muestra el acceso directo para generar cotizaciones sin afectar caja ni inventario.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.46.1',
    date: '2026-12-21',
    title: 'Corrección de Registro PWA en Entorno de Desarrollo',
    changes: [
      'Se desactivó el registro del Service Worker de desarrollo cuando HMR está deshabilitado para eliminar el error SendBeforeConnectError al cargar la app.',
      'El soporte PWA offline y las actualizaciones en producción permanecen intactos.',
    ],
  },
  {
    version: '1.46.0',
    date: '2026-12-21',
    title: 'Consulta de Existencias por Sucursal (Solo Lectura)',
    changes: [
      'Desde Punto de Venta y Catálogo ahora puedes consultar en modo solo lectura cuántas piezas hay de cualquier SKU en todas las sucursales y cuántas van en tránsito.',
      'Cuando un producto tiene 0 existencia en tu tienda pero sí está disponible en otra sucursal, se muestra un indicador directo con la cantidad en otras tiendas.',
      'Solo se muestran cantidades físicas y en tránsito, protegiendo ventas, caja, precios y costos de las demás sucursales.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.45.0',
    date: '2026-12-21',
    title: 'Nueva Identidad de Marca: Nexo POS',
    changes: [
      'Se actualizó el nombre de la aplicación de CajaClara a Nexo POS en el menú principal, pantallas de acceso, instalación PWA, títulos del navegador y mensajes del sistema.',
      'Los archivos de respaldo, plantillas CSV y reportes exportados a Excel ahora usan el prefijo nexo_pos.',
      'Se conservaron intactas todas las sesiones, preferencias, PINs guardados y datos de tu negocio.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.44.0',
    date: '2026-12-21',
    title: 'Nombre Visible Personalizable en el Perfil del Dueño',
    changes: [
      'Se agregó el campo "Nombre visible" dentro de la tarjeta Acceso del Dueño en Personal y Accesos.',
      'Si el acceso del dueño tenía guardado únicamente "Dueño", ahora toma automáticamente el nombre de la cuenta de Google y permite editarlo para que aparezca en el perfil, cortes de caja y bitácora de auditoría.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.43.0',
    date: '2026-12-21',
    title: 'Cierre por Inventario Anual (Exclusivo Sistemas)',
    changes: [
      'Nuevo modo "Cierre por inventario anual" para congelar la operación globalmente o por sucursal sin afectar existencias ni caja durante el conteo físico.',
      'Control exclusivo del rol Administrador (Sistemas) una vez configurado (si aún no existe usuario Sistemas, el Dueño puede activarlo temporalmente).',
      'Exige caja cerrada (Corte Z) en las sucursales seleccionadas antes de activar el bloqueo.',
      'Durante el cierre quedan bloqueados Punto de Venta, Cortes de caja, Devoluciones, Traspasos, Caducidades/Ajustes manuales y acciones de escritura en Ventas, Compras, CxC, CxP, Bancos y Gastos.',
      'El módulo de Conteo físico, las consultas y las exportaciones Excel siguen disponibles en todo momento.',
      'Cada apertura y cierre queda registrado en la Bitácora de Auditoría (categoría Seguridad) con usuario, fecha, hora, motivo y sucursales.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.42.0',
    date: '2026-12-21',
    title: 'Roles y Permisos Fase 3: Bitácora Avanzada, Autorizaciones, Reimpresiones y Cierre de Periodo',
    changes: [
      'Bitácora de auditoría mejorada con filtros por categoría (Operaciones, Autorizaciones, Reimpresiones y Seguridad) y columnas de Antes → Después y quién autorizó.',
      'Registro automático de autorizaciones de supervisor (cancelaciones, devoluciones, retiros de caja, condonación de mora, descuentos/ventas bajo costo y cambios de precios o costos).',
      'Registro automático de cada reimpresión de ticket con folio, cliente y usuario.',
      'Nuevo bloqueo de periodo cerrado (configurable solo por el Dueño) para impedir cancelaciones, gastos o movimientos bancarios con fecha igual o anterior al corte contable.',
      'Exportación Excel de la bitácora ahora incluye categoría, autorizador, sucursal y valores antes/después.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.41.0',
    date: '2026-12-21',
    title: 'Roles y Permisos Fase 2: Gerente, Contador y Sucursales por Usuario',
    changes: [
      'Se agregaron los roles Gerente (supervisa operación diaria, cancelaciones, devoluciones, ajustes y autorizaciones sin tocar bancos, usuarios ni configuración) y Contador (acceso de solo lectura a ventas, compras, gastos, bancos, CxC, CxP y reportes con exportación Excel).',
      'Ahora puedes asignar una o varias sucursales específicas a cada colaborador desde Personal y Accesos (si no eliges ninguna, conserva acceso a todas).',
      'Al iniciar sesión, cada colaborador solo ve y opera sus sucursales asignadas; la vista consolidada queda reservada para quienes tienen acceso a todas.',
      'El modo solo lectura protege los módulos financieros y comerciales cuando ingresa un Contador.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.40.0',
    date: '2026-12-21',
    title: 'Roles y Permisos Fase 1: Visibilidad de Costos, Límites y Autorizaciones',
    changes: [
      'El Dueño ahora puede configurar desde Personal y Accesos qué roles ven costos y utilidades, el porcentaje máximo de descuento por rol y el retiro máximo de efectivo sin autorización.',
      'Los costos, márgenes y utilidades se ocultan automáticamente en Inicio, Catálogo, Kardex, Conteo físico, Caducidades, Ajustes, Traspasos, Resurtido, Reportes y exportaciones Excel cuando el rol no tiene permiso.',
      'Se exige autorización de supervisor en devoluciones/cambios y notas de crédito, retiros de efectivo arriba del límite, ventas por debajo del costo, cambios de precios o costos en productos existentes y condonación de mora en Cuentas por Cobrar.',
      'Se agregó la opción para condonar mora en Cuentas por Cobrar con registro en la bitácora de auditoría.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.39.0',
    date: '2026-12-20',
    title: 'Exportación Real a Excel (.xlsx) en Todos los Módulos',
    changes: [
      'Generación nativa de libros reales de Excel (.xlsx) con encabezados destacados, ancho automático de columnas y números listos para sumas y fórmulas.',
      'Se actualizaron todas las exportaciones existentes (Inventario, Kardex, Caducidades, Conteo físico/hoja ciega, Ajustes, Cuentas por Cobrar, Cuentas por Pagar, Bancos, Gastos y los 12 reportes) con el botón visible "Exportar Excel".',
      'Se agregó el botón "Exportar Excel" en los módulos que no lo tenían: Clientes, Compras, Resurtido, Proveedores, Historial de Ventas, Cortes de Caja (X y Z), Entregas, Devoluciones, Garantías, Promociones, Combos, Traspasos y Bitácora de Auditoría.',
      'Las plantillas de importación masiva (Productos, Clientes y Proveedores) conservan su formato CSV para compatibilidad con la carga masiva.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.38.5',
    date: '2026-12-20',
    title: 'Historial Compacto de Versiones (Última + 5 Anteriores)',
    changes: [
      'En Configuración y Actualizaciones ahora se muestra únicamente la actualización más reciente de forma predeterminada.',
      'Botón desplegable "Ver versiones anteriores" para consultar solo las últimas 5 versiones previas sin saturar la pantalla.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.38.4',
    date: '2026-12-20',
    title: 'Menú Acordeón Exclusivo (Contracción Automática)',
    changes: [
      'Al desplegar un menú padre o seleccionar cualquier submenú de otra categoría, el menú que estaba abierto anteriormente se contrae automáticamente para mantener la navegación compacta en celular, tableta y computadora.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.38.3',
    date: '2026-12-20',
    title: 'Detección Automática de Actualizaciones en App Instalada',
    changes: [
      'La aplicación instalada ahora busca nuevas versiones publicadas automáticamente al abrirse, al regresar desde segundo plano, al recuperar internet y cada 5 minutos.',
      'Limpieza automática de caché de versiones anteriores al instalar una actualización nueva para evitar que queden pantallas viejas.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.38.2',
    date: '2026-12-20',
    title: 'Claves Temporales para Colaboradores y Protección de Acceso del Dueño',
    changes: [
      'Cada fila en Personal y Accesos (y el alta de colaborador) ahora incluye botón ver/ocultar contraseña (ojo) y botón "Generar" para crear claves temporales listas para dictar o copiar si alguien olvida su contraseña.',
      'Aviso temporal con botón "Copiar clave" al crear o restablecer el acceso de un colaborador.',
      'La tarjeta "Acceso del Dueño" y las cuentas con rol de Dueño ahora quedan protegidas frente a Administradores para que solo el Dueño pueda modificar su propio usuario y contraseña.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.38.1',
    date: '2026-12-20',
    title: 'Limpieza de Datos, Respaldos y Reinicio Exclusivos para el Dueño',
    changes: [
      'Las opciones de respaldos, carga/eliminación de datos de ejemplo y reinicio total de la tienda ahora son exclusivas para el operador Dueño (quedan ocultas y bloqueadas para Administrador y demás roles).',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.38.0',
    date: '2026-12-20',
    title: 'Limpieza de Datos de Ejemplo y Reinicio Listo para Operar',
    changes: [
      'Nuevo botón "Eliminar solo datos de ejemplo" dentro de Sistema → Configuración y Actualizaciones para borrar únicamente los 9 productos, el cliente y el proveedor de muestra sin afectar tus registros reales.',
      'Nueva opción "Reiniciar tienda en cero para operar" (con confirmación escrita) para limpiar todas las ventas, cortes, compras, movimientos e historial de pruebas antes de abrir el negocio, conservando tu configuración, sucursales, cuentas bancarias, usuarios y contraseñas.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.37.3',
    date: '2026-12-20',
    title: 'Navegación Unificada en Menú Desplegable (Sin Barra Inferior)',
    changes: [
      'Se eliminó la barra inferior fija en celular y tableta para liberar espacio en pantalla y usar un único menú desplegable lateral con los 23 módulos organizados por categorías padre e hijos.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.37.2',
    date: '2026-12-20',
    title: 'Soporte y Versión en Configuración de Sistema',
    changes: [
      'Se movió la tarjeta de Soporte y versión del pie del menú lateral hacia la sección Sistema → Configuración y Actualizaciones.',
      'El menú lateral conserva un diseño más limpio con las categorías desplegables y la ficha inferior del operador activo.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.37.1',
    date: '2026-12-20',
    title: 'Mejoras en Menú Desplegable, Finanzas (CxC/CxP) y Scroll en Celular',
    changes: [
      'Cuentas por Cobrar y Cuentas por Pagar ahora aparecen juntas dentro del mismo menú padre "Compras y Finanzas".',
      'Botón rápido "Expandir todo / Contraer" dentro del menú lateral y desplegable para ver los 23 módulos completos en un toque.',
      'Corrección de altura dinámica y desplazamiento interno (scroll) en navegadores móviles para evitar recortes al desplegar varios submenús.',
      'Se restauraron dentro del menú desplegable móvil los accesos directos con etiqueta visible para Tema Claro/Oscuro y Cerrar turno / Salir.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.37.0',
    date: '2026-12-20',
    title: 'Menú Lateral Jerárquico (Padre / Hijos) Adaptable a Todas las Pantallas',
    changes: [
      'Nuevo diseño de menú lateral en tono turquesa de la marca con tarjeta blanca destacada para el módulo activo.',
      'Organización por menús padre desplegables tipo acordeón (Ventas y Caja, Clientes y Postventa, Inventario, Compras y Finanzas, y Sistema) con sus respectivos submenús hijos, alertas numéricas de cartera/facturas vencidas y candados por rol.',
      'Ficha inferior interactiva del operador/usuario activo y acceso rápido de soporte y versión.',
      'Diseño 100% adaptable: barra lateral fija en computadora (con opción de contraer/expandir), panel deslizable táctil desde el botón de menú en tabletas y celulares, más barra inferior rápida para pulgar en móvil.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.36.0',
    date: '2026-12-20',
    title: 'Panel Ejecutivo con Diseño Renovado (Sin Caja de Ventas)',
    changes: [
      'Tarjetas superiores con indicadores ejecutivos de Ingresos, Utilidad neta operativa, Posición financiera neta y Cumplimiento de meta con barra de progreso editable.',
      'Nueva gráfica de flujo de ingresos con área suave y comparativa diaria frente a compras y gastos, junto a gráfica circular (donut) por modalidad de venta o giro de producto.',
      'Sección de actividad comercial reciente (facturación, compras y gastos), ranking visual de productos más vendidos, comparativa por sucursal y rendimiento de clientes y equipo.',
      'Mosaico de salud financiera (Bancos, CxC, CxP e Inventario), resumen de pérdidas y ganancias (P&L) y alertas de stock crítico, mercancía en tránsito, caducidades y vencimientos con recordatorio por WhatsApp.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.35.0',
    date: '2026-12-20',
    title: 'Panel Ejecutivo Reorganizado para Dueño (Sin Caja de Ventas)',
    changes: [
      'Rediseño integral del Dashboard con selector de período (Hoy, 7 días, 30 días, Este mes) y KPIs ejecutivos: Ingresos del período, Utilidad bruta y neta estimada, Posición financiera neta (Bancos + CxC - CxP) y Capital en inventario.',
      'Gráfica comparativa de Ingresos vs Gastos y Compras por día, además de desglose visual por giro/categoría.',
      'Estado de resultados resumido, liquidez en cuentas bancarias, comparativa por sucursal (en multi-sucursal), top productos vendidos y radar de riesgos (cartera vencida, CxP, stock crítico, traspasos en tránsito, caducidades y garantías).',
      'Eliminación total de métricas, alertas y accesos directos de caja registradora o turnos de venta del panel principal.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.34.0',
    date: '2026-12-20',
    title: 'Variantes y Series Completas en Caja, Devoluciones y Compras',
    changes: [
      'En Caja POS ahora puedes agregar el mismo producto en líneas separadas para vender diferentes tallas/colores o números de serie en un mismo ticket.',
      'En Devoluciones ahora puedes elegir la variante (talla/color) o número de serie devuelto; al regresar al stock se restaura automáticamente en su variante y en la lista de series disponibles.',
      'En Compras y Recepción de Órdenes de Compra puedes capturar nuevos números de serie (separados por coma o salto de línea) y distribuir cantidades recibidas por talla/color.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.33.0',
    date: '2026-12-20',
    title: 'Traspasos Multi-Artículo por Folio',
    changes: [
      'Agrupa varios productos en un mismo folio de envío entre sucursales de forma atómica y con validación de stock disponible.',
      'Recepción por folio: al recibir se muestran únicamente los artículos incluidos en ese envío para confirmar cantidades reales.',
      'Filtros por estado, sucursal y búsqueda, además de vista imprimible de la hoja de traspaso.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.32.0',
    date: '2026-12-20',
    title: 'Recepción de Traspasos en Inventario y Control de Discrepancias',
    changes: [
      'Nuevo módulo "Recepción de Traspasos" dentro del menú Inventario para revisar envíos en tránsito y confirmar exactamente lo que llega.',
      'Resolución de faltantes en el mismo folio (por ejemplo, si enviaron 20 y llegaron 19): regresar a origen, dejar pendiente en tránsito, registrar merma/extravío o marcar discrepancia por aclarar imputable a origen, destino o traslado.',
      'Alerta configurable de traspasos retrasados (días en tránsito) para revisión humana sin regresar stock automáticamente.',
      'Indicadores de mercancía en tránsito en Panel ejecutivo, Inventario Actual y Reportes.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.31.0',
    date: '2026-12-20',
    title: 'Importación de Clientes/Proveedores y Restaurar Respaldo',
    changes: [
      'Importación masiva de clientes desde CSV en el módulo de Clientes, con plantilla descargable, vista previa y soporte de saldo inicial, límite de crédito, plazo, puntos, aval y referencias.',
      'Importación masiva de proveedores desde CSV en la pestaña de Proveedores, con plantilla descargable, vista previa y saldo inicial opcional.',
      'Nueva opción "Restaurar respaldo (JSON)" en Configuración y Actualizaciones: analiza el archivo, muestra el conteo por módulo y permite elegir entre solo agregar registros faltantes o también actualizar catálogos existentes sin sobrescribir el historial ni las credenciales actuales.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.30.0',
    date: '2026-12-20',
    title: 'Historiales Siempre al Día y Kardex desde CSV',
    changes: [
      'Carga ordenada por fecha más reciente en ventas, Kardex, cuentas por cobrar y pagar, compras, gastos, entregas, devoluciones, garantías, promociones, combos, movimientos bancarios, auditoría y traspasos para que nunca se oculten tus movimientos nuevos al crecer el negocio.',
      'La importación masiva de productos por CSV ahora registra automáticamente el movimiento de "Stock inicial (importación CSV)" en Kardex (con costo unitario y total) para cada producto con existencia mayor a cero.',
      'Lotes optimizados en importación CSV para mantener total seguridad dentro de los límites de guardado atómico en la nube.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.29.0',
    date: '2026-12-20',
    title: 'Variantes de Ropa y Series Disponibles',
    changes: [
      'Variantes estructuradas para Ropa (talla, color, stock específico y SKU opcional): edítalas desde Catálogo con resumen automático de tallas/colores y suma contra la existencia física.',
      'Descuento automático por variante en Caja POS: elige la talla/color desde un selector con stock disponible y al cobrar se descuenta tanto de esa variante como del total y Kardex.',
      'Números de serie disponibles para Línea Blanca y Electrodomésticos: registra las series en existencia (una por una o pegando varias), selecciónalas al vender en Caja POS y se eliminan automáticamente al completar la venta.',
      'Al cancelar una venta se restaura la existencia de la variante correspondiente y se reintegra el número de serie a los disponibles.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.28.0',
    date: '2026-12-20',
    title: 'Catálogo Escalable, Línea Blanca y Modelo',
    changes: [
      'Nueva categoría "Línea Blanca" disponible en todo el sistema: Catálogo, Caja POS, Promociones, Combos, Conteo Físico, Reportes, Análisis ABC e importación CSV.',
      'Nuevo campo opcional "Modelo" en productos: visible y buscable en Catálogo, Caja POS, exportación e importación CSV (sin afectar plantillas anteriores).',
      'Paginación escalable en Catálogo e Inventario: vista ágil en bloques de 25 productos y botón "Cargar más productos (+25)" desde la nube usando cursores sin requerir índices adicionales.',
      'Búsqueda directa por código de barras o SKU en la nube: si escaneas o buscas un código que aún no está cargado en pantalla, Caja POS y Catálogo lo consultan directamente y lo agregan sin descargar todo el catálogo.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.27.0',
    date: '2026-12-20',
    title: 'Traspasos en Tránsito, Recepción de Órdenes y Análisis ABC',
    changes: [
      'Traspasos en tránsito entre sucursales: descuenta del origen al enviar, mantiene la mercancía en estado "En tránsito" y permite confirmar la recepción real (total o parcial) o cancelar regresando el stock al origen con registro en Kardex.',
      'Órdenes de compra pendientes en Compras y Proveedores: crea órdenes sin afectar stock ni CxP (también en un clic desde Resurtido), envíalas por WhatsApp y recíbelas ajustando cantidades y costos reales (respetando costeo último o promedio ponderado).',
      'Nuevo Análisis ABC (Pareto 80/15/5) en Reportes: clasifica tu catálogo en Clases A, B y C por ventas del periodo o por valor de inventario a costo, con alertas de stock bajo en Clase A, filtros, impresión y exportación CSV.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.26.0',
    date: '2026-12-20',
    title: 'Movimientos Avanzados, Costeo Promedio y Conteo a Ciegas',
    changes: [
      'Nuevos motivos estandarizados de movimiento en Ajustes e Inventario: devolución a proveedor, muestra/cortesía, donación, consumo interno/reempaque y empaque abierto/merma operativa.',
      'Historial de ajustes y mermas ahora valora cada movimiento con el costo unitario y total guardado en el Kardex (sin alterarse si cambia el costo actual del producto) e incluye filtro por motivo.',
      'Nuevo método de costeo configurable en Configuración → Tienda: Último costo de compra o Costo promedio ponderado, con cálculo automático al recibir compras y vista previa del nuevo costo por línea.',
      'Nuevo Modo conteo a ciegas en Conteo Físico: oculta existencia del sistema, diferencias, impacto económico, botones de igualar y columnas en hoja impresa/CSV hasta pulsar "Revelar diferencias".',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.25.0',
    date: '2026-12-20',
    title: 'Kardex Blindado y Reglas en Caja',
    changes: [
      'Bloqueo de edición directa de existencias al editar productos: solo se captura stock inicial al dar de alta y los cambios posteriores se hacen desde el movimiento Kardex.',
      'Kardex estrictamente auditable con costo unitario y total en cada movimiento, filtros por producto/tipo/fecha, KPIs de entradas y salidas, exportación CSV y cancelación por movimiento inverso (sin borrar historial).',
      'Control de venta sin existencia configurable en Configuración → Tienda (permitir, pedir clave de supervisor o bloquear) y exigencia de número de serie obligatorio en productos marcados.',
      'Stock comprometido en Apartados: separa existencia física, apartada y disponible; al entregar descuenta ambos y registra salida en Kardex, y al cancelar libera la reserva sin alterar la existencia física.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.24.0',
    date: '2026-12-19',
    title: 'Logística y Multisucursal',
    changes: [
      'Comprobante de entrega con firma digital en pantalla (y notas de armado/instalación) en Entregas a Domicilio, con vista previa e impresión.',
      'Nuevo rol Almacenista con acceso enfocado a Inventario Actual, Caducidades, Ajustes y Códigos, Conteo Físico, Combos, Compras y Entregas.',
      'Precios diferenciados por sucursal en Catálogo de Productos (contado, mayoreo y crédito independientes por tienda o precio general automático).',
      'Series de folio y consecutivo independientes por sucursal (ej. MAT-1001, CEN-1001) en Configuración → Sucursales y Tickets.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.23.0',
    date: '2026-12-19',
    title: 'Catálogo e Inventario Avanzado',
    changes: [
      'Nuevos campos en Catálogo de Productos: Marca, Subcategoría y Ubicación en anaquel/pasillo, buscables en Catálogo, Caja POS y Conteo Físico.',
      'Unidad "Caja" y conversiones automáticas caja → piezas (ej. 1 caja = 12 pzas): captura compras por caja con cálculo automático de costo unitario y botón rápido "+1 caja" en Caja POS.',
      'Impuestos por producto configurables (IVA general de tienda, IVA 0%, Exento o IVA + IEPS con tasa personalizada) aplicados automáticamente en Caja POS y Tickets.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.22.0',
    date: '2026-12-19',
    title: 'Monedero de Puntos, Mayoreo Automático y Vales',
    changes: [
      'Canje de puntos / monedero electrónico directamente en Caja POS: cada punto acumulado vale $1.00 de descuento, actualizando el saldo del cliente e imprimiendo puntos canjeados y ganados en el ticket.',
      'Precios por volumen automáticos en Caja POS: configura la cantidad mínima de mayoreo por producto en Catálogo y el precio de mayoreo se aplica solo al alcanzarla.',
      'Nuevo método de pago "Vales" disponible en Caja POS (contado, pago mixto y enganche), reflejado en Cortes de Caja (X/Z), Tickets, Reportes e Historial.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.21.0',
    date: '2026-12-19',
    title: 'Reportes de Rentabilidad y Estado de Resultados',
    changes: [
      'Nuevo Estado de Resultados (P&L) con filtro por periodo (Hoy, 7 días, 30 días, Este mes, Todo o fechas personalizadas), costo de ventas real, utilidad bruta, gastos operativos, mermas y utilidad neta.',
      'Nueva vista de Margen por Producto y por Giro con ingresos netos, costo real de lo vendido, utilidad en dinero y porcentaje de margen.',
      'Nuevo reporte de Mercancía sin rotación configurable (15, 30, 60, 90 días o nunca vendidos) mostrando capital inmovilizado por producto.',
      'Exportación a CSV e impresión directa para Estado de Resultados, Rentabilidad por Producto y Productos sin rotación.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.20.0',
    date: '2026-12-19',
    title: 'Cobranza Inteligente, Mora y Apartados',
    changes: [
      'Ficha de cliente ampliada con aval/testigo, teléfono del aval, referencias personales, plazo de crédito predeterminado y opción de bloqueo automático por adeudo vencido.',
      'Bloqueo automático en Caja POS cuando un cliente tiene pagos vencidos (con opción de autorización de supervisor si decides hacer una excepción).',
      'Nueva pestaña "Ruta de hoy" en Cuentas por Cobrar con los clientes por cobrar hoy o vencidos, domicilio, monto sugerido, botón rápido de WhatsApp e impresión de ruta para el cobrador.',
      'Recargo por mora configurable al registrar abonos en cuentas vencidas con cálculo automático de nuevo saldo.',
      'Control completo de Apartados: liberación/entrega de mercancía al liquidar y cancelación con política de retención, nota de crédito o reembolso en caja.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.19.0',
    date: '2026-12-19',
    title: 'Operación Offline, Atajos POS y Comparativo por Sucursal',
    changes: [
      'Caché local persistente en Firebase (IndexedDB) para mantener catálogo, clientes y operaciones disponibles incluso si falla el internet, con sincronización automática al reconectarse.',
      'Aviso automático en barra superior cuando regresa la conexión a internet para sincronizar cambios sin interrumpir la venta.',
      'Atajos de teclado en Caja POS para operar más rápido en computadora: F2 (buscar/escanear), F4 (pausar ticket), F8 (escáner con cámara) y F9 (cobrar).',
      'Botones rápidos de efectivo en Caja POS (Exacto, $100, $200, $500 y $1,000) para calcular el cambio en un solo toque.',
      'Nuevo bloque de Desempeño por sucursal en Reportes con estado de caja, ventas, gastos, balance neto y exportación a CSV cuando manejas más de una sucursal.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.18.0',
    date: '2026-12-19',
    title: 'Control Multi-Sucursal y Acceso con Correo',
    changes: [
      'Nuevo soporte Multi-Sucursal: crea y administra varias sucursales (Matriz, Centro, Norte, etc.) desde Configuración → Sucursales y Traspasos.',
      'Cada sucursal opera de forma independiente con su propia caja abierta y cortes X/Z, ventas, gastos, compras, devoluciones y existencias separadas, compartiendo catálogo, clientes, proveedores y usuarios.',
      'Nuevo selector rápido de sucursal activa en la barra superior y menú lateral, con opción en Panel y Reportes de consultar solo la sucursal activa o el consolidado de todas.',
      'Traspasos de mercancía entre sucursales en un clic con registro automático en Kardex de salida y entrada.',
      'Opción adicional en la pantalla inicial para vincular tu tienda con Correo y Contraseña (además de Google), con verificación de correo y guía paso a paso.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.17.0',
    date: '2026-12-19',
    title: 'Impresión Térmica y Etiquetas Escaneables',
    changes: [
      'Los tickets de venta ahora permiten elegir y recordar el formato de impresión: 58 mm (rollo angosto), 80 mm (térmico estándar) o Carta, con vista previa real.',
      'Cada ticket ahora incluye un código de barras real (Code 128) del folio para agilizar devoluciones y búsquedas.',
      'Impresión sin recortes en tickets largos ni hojas múltiples.',
      'Inventario Actual → Etiquetas ahora genera códigos de barras Code 128 reales escaneables, cantidad de copias por producto y formato Hoja Carta (3 columnas) o Rollo térmico (58 mm).',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.16.0',
    date: '2026-12-19',
    title: 'Tiempo Real, Filtros por Fecha y Bloqueo por Inactividad',
    changes: [
      'La caja abierta ahora se sincroniza en tiempo real entre todos tus equipos: si otra caja abre, cobra o cierra turno, el estado y el efectivo esperado se actualizan solos.',
      'Aviso automático en barra superior y en Cortes de Caja cuando un turno lleva más de 24 horas abierto sin cierre (Corte Z).',
      'Ventas y Cotizaciones ahora incluye filtros por rango de fechas (Hoy, 7 días, 30 días, Desde/Hasta), paginación ágil y botón para cargar más historial desde la nube.',
      'Bloqueo automático por inactividad configurable en Configuración → Tienda (desactivado, 5, 15 o 30 min) que protege el equipo únicamente cuando la caja está cerrada.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.15.0',
    date: '2026-12-19',
    title: 'Precisión de Dinero, Inventario y Auditoría',
    changes: [
      'Cancelar una venta ahora devuelve automáticamente las piezas al inventario (Kardex), descuenta el efectivo de la caja abierta (o registra el reembolso si fue de otro turno) y anula el saldo pendiente de crédito del cliente.',
      'El tope de descuento por rol ahora sí se aplica en Caja POS: si Cajero (>15%) o Vendedor (>10%) lo superan, solicita usuario y contraseña de Dueño o Administrador antes de cobrar.',
      'Todas las operaciones (Ventas, Abonos CxC, Devoluciones, Ajustes, Movimientos y Bitácora de Auditoría) ahora registran el nombre y @usuario exacto del empleado que inició sesión.',
      'En Cuentas por Cobrar ya no se permiten abonos en efectivo mientras la caja esté cerrada (puedes abrirla en un clic o registrar tarjeta/transferencia).',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.14.5',
    date: '2026-12-19',
    title: 'Panel Ejecutivo Exclusivo para Dueño y Administrador',
    changes: [
      'El Panel ejecutivo (Dashboard) con resúmenes financieros y métricas del negocio ahora solo es visible para Dueño y Administrador.',
      'Para Cajero, Vendedor y Cobrador, la opción "Panel" aparece bloqueada con candado y pide usuario y contraseña de supervisor si intentan abrirla.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.14.4',
    date: '2026-12-19',
    title: 'Bloqueo de Cierre de Sesión con Caja Abierta',
    changes: [
      'El candado de "Cerrar turno / Cerrar sesión" (en menú lateral, barra superior y menú móvil) ya no permite salir si existe una caja abierta o con efectivo pendiente.',
      'También se bloquea la desvinculación de la cuenta de Google mientras la caja no esté retirada a $0.00 y cerrada.',
      'Al intentar salir con caja abierta, aparece un aviso claro con el monto pendiente y un botón directo para ir a Cortes de Caja.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.14.3',
    date: '2026-12-19',
    title: 'Historial de Cortes Exclusivo para Dueño y Administrador',
    changes: [
      'El Historial de cortes Z (quién abrió y quién cerró cada caja) ahora solo es visible para Dueño y Administrador.',
      'Para los demás roles, cuando ya hay una caja abierta en curso, se oculta el historial y se muestra únicamente el aviso de que no pueden abrir otra hasta dejarla en $0.00 y cerrarla.',
      'En el historial del Dueño/Admin ahora se muestra claramente si quien abrió la caja fue distinto de quien la cerró.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.14.2',
    date: '2026-12-19',
    title: 'Apertura Obligatoria de Caja al Iniciar Turno',
    changes: [
      'Si la caja está cerrada al iniciar sesión como Cajero, el sistema lo envía directo a "Abrir turno de caja" para capturar su fondo inicial; al abrirla pasa automáticamente a Caja POS.',
      'Caja POS ya no permite cobrar ventas (contado, crédito o apartado) mientras la caja esté cerrada; únicamente permite guardar cotizaciones.',
      'Cortes de Caja y movimientos ahora registran exactamente qué empleado (nombre y @usuario) abrió, retiró y cerró el turno.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.14.1',
    date: '2026-12-19',
    title: 'Control Estricto de Apertura y Cierre de Caja en $0.00',
    changes: [
      'No permite cerrar la caja (Corte Z) mientras quede efectivo esperado o contado en el cajón; ambos deben estar exactamente en $0.00 tras registrar los retiros.',
      'Botón rápido "Preparar retiro total" en Cortes de Caja para retirar todo el saldo pendiente y dejarla en cero sin errores de captura.',
      'No permite registrar un retiro mayor al efectivo disponible en la caja.',
      'Bloqueo real en Firebase para impedir abrir una segunda caja si ya existe una abierta en otro equipo o pestaña.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.14.0',
    date: '2026-12-19',
    title: 'Usuario Activo Visible y Tema Claro / Oscuro',
    changes: [
      'Ahora dentro del sistema se muestra claramente quién inició sesión (nombre, @usuario y rol) en la barra superior, el menú lateral y el menú móvil.',
      'Nuevo selector de Tema Claro y Tema Oscuro en un solo clic desde la barra superior, el login, el menú móvil y Configuración → Tienda.',
      'El tema elegido se guarda automáticamente en cada equipo y se mantiene al abrir tickets o cambiar de módulo, mientras que las impresiones salen siempre en fondo blanco.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.13.0',
    date: '2026-12-19',
    title: 'Login de Usuario y Contraseña Sincronizado en Firebase',
    changes: [
      'Credenciales cifradas (PBKDF2-SHA256 con salt único) guardadas directamente en Firebase para que cada empleado entre con el mismo usuario y contraseña en cualquier sucursal o dispositivo vinculado.',
      'Nueva pantalla de Login privada solo con campos Usuario y Contraseña: no muestra nombre de dueño, correo de Gmail, lista de empleados ni botón de desvincular.',
      'Módulo "Personal y Accesos" actualizado para crear usuario, rol y contraseña en un solo paso, cambiar contraseñas, activar/desactivar cuentas y revocar accesos en todas las sucursales al instante.',
      'La opción "Desvincular cuenta de Google de este equipo" ahora vive protegida dentro de Configuración → Tienda (solo Dueño/Admin).',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.12.1',
    date: '2026-12-19',
    title: 'Asignación Directa de PIN al Crear Colaborador',
    changes: [
      'El formulario "Agregar colaborador" en Personal y PIN ahora incluye directamente el campo de PIN de 4 dígitos (con botón para mostrar/ocultar) para crear usuario, rol y PIN en un solo paso.',
      'Aviso de confirmación inmediato al guardar el colaborador con su PIN.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.12.0',
    date: '2026-12-19',
    title: 'Login de Tienda por Usuario, Rol y PIN',
    changes: [
      'Nueva pantalla de inicio de sesión por usuario, rol y PIN al abrir CajaClara en un equipo vinculado (sin exponer tu cuenta de Google a los empleados).',
      'Al elegir usuario (Dueño, Administrador, Cajero, Vendedor o Cobrador) e ingresar su PIN, la app abre directamente en el módulo principal de su rol y oculta las secciones restringidas.',
      'Botón "Cerrar turno" en la barra superior y menú móvil para cambiar de persona o bloquear la caja al instante.',
      'Protección con PIN de supervisor para desvincular la cuenta de Google del equipo cuando el PIN está activo.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.11.1',
    date: '2026-12-19',
    title: 'Menús Separados: Inventario Actual, Caducidades y Ajustes',
    changes: [
      'Nuevo acceso independiente "Caducidades" en el menú Inventario dedicado solo al semáforo de fechas por vencer, dinero en riesgo, remates rápidos y baja directa a merma.',
      '"Inventario Actual" queda enfocado únicamente en existencias, costos, catálogo, Kardex y etiquetas (sin filtros de caducidad mezclados).',
      '"Ajustes y Códigos" queda enfocado únicamente en ajustar stock (agregar/quitar/fijar), alta de códigos de barras e historial de mermas.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.11.0',
    date: '2026-12-19',
    title: 'Tickets en Espera y Cuentas Bancarias con Conciliación',
    changes: [
      'Nueva función de Tickets en espera en Caja POS: pausa una venta mientras atiendes a otro cliente y retómala con todos sus productos, cliente y descuentos.',
      'Los tickets pausados se guardan en el dispositivo para no perderlos aunque cambies de módulo.',
      'Nuevo módulo Bancos y Conciliación en Compras y Finanzas para registrar cuentas bancarias, terminales de tarjeta, caja fuerte y billeteras.',
      'Registro de depósitos, retiros, comisiones y transferencias con actualización automática de saldo, filtro por estado y conciliación en un clic.',
      'Comparativo mensual Caja vs. Banco para verificar cobros en efectivo, tarjeta y transferencia contra los movimientos depositados.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.10.2',
    date: '2026-12-18',
    title: 'Resumen de Inventario Actual y Stock Visible en Celular',
    changes: [
      'Menú renombrado a "Inventario y Catálogo" para encontrar tus existencias actuales al instante.',
      'Nuevas tarjetas de resumen arriba de la lista: productos activos, unidades en stock, valor a costo, valor a venta y alertas de stock bajo/agotado con filtro rápido.',
      'Stock actual y precio visibles directamente debajo del nombre en celular sin tener que desplazar la tabla hacia la derecha.',
      'Botón directo para exportar el inventario actual filtrado a CSV.',
      'Actualización independiente lista para instalar desde Configuración y Actualizaciones.',
    ],
  },
  {
    version: '1.10.1',
    date: '2026-12-18',
    title: 'Menú Reorganizado y Más Claro',
    changes: [
      'Nuevo orden lógico en menú lateral y menú "Más" en celular: Principal, Ventas y Caja, Clientes y Postventa, Inventario, Compras y Finanzas, y Sistema.',
      'Panel ahora aparece primero arriba; Clientes y Compras se movieron fuera de Catálogo; Promociones y Combos están junto a Ventas y Caja.',
      'Nombres aclarados (Caducidad y Mermas, Catálogo de Productos, Configuración y Actualizaciones) e ícono de engrane en Configuración.',
      'Candado visual en opciones restringidas por rol también dentro del menú móvil.',
      'Actualización independiente lista para instalar desde el Centro de Actualizaciones.',
    ],
  },
  {
    version: '1.10.0',
    date: '2026-12-18',
    title: 'Alertas de Caducidad, Ajustes de Inventario y Alta de Códigos',
    changes: [
      'Nuevo módulo Caducidad y Ajustes en Catálogo con 4 pestañas visibles en cuadrícula 2×2 en celular.',
      'Semáforo de caducidad (vencidos, 1–7, 8–15 y 16–30 días) con dinero en riesgo a costo, baja directa a merma, remate/promo rápida y actualización de fecha.',
      'Ajustes de inventario individuales o por lote (agregar, quitar o fijar stock exacto) con motivos estandarizados, escáner de barras, impacto económico en vivo y control por PIN de supervisor.',
      'Alta rápida de nuevos códigos de barras y vinculación a productos existentes con detección automática de duplicados.',
      'Historial mensual de ajustes y mermas con KPIs económicos, filtros, impresión y exportación CSV.',
      'Actualización independiente lista para instalar desde el Centro de Actualizaciones.',
    ],
  },
  {
    version: '1.9.1',
    date: '2026-12-18',
    title: 'Acceso Directo a Personal, Roles y PIN',
    changes: [
      'Nuevo acceso directo "Personal y PIN" en el menú Sistema para configurar PIN y colaboradores sin buscar entre sub-pestañas.',
      'Pestañas de Actualizaciones y Ajustes ahora se muestran en cuadrícula 2×2 en celular para que las 4 secciones estén siempre visibles.',
      'Actualización independiente lista para instalar desde el Centro de Actualizaciones.',
    ],
  },
  {
    version: '1.9.0',
    date: '2026-12-18',
    title: 'PIN Rápido y Permisos por Rol en Caja',
    changes: [
      'PIN numérico rápido de 4 dígitos (cifrado localmente en este dispositivo) para dueño y cada colaborador desde Personal y roles.',
      'Selector rápido de turno / operador en la barra superior para cambiar de usuario en un clic con teclado táctil.',
      'Control de permisos por rol (Dueño, Admin, Cajero, Vendedor, Cobrador): bloquea módulos restringidos y solicita PIN de supervisor para acciones sensibles como cancelar ventas.',
      'Matriz visual de permisos por rol en la pestaña Personal y roles.',
      'Actualización independiente lista para instalar desde el Centro de Actualizaciones.',
    ],
  },
  {
    version: '1.8.0',
    date: '2026-12-18',
    title: 'Combos, Kits y Paquetes',
    changes: [
      'Nuevo módulo de Combos y Paquetes en Catálogo para armar despensas, kits de ropa, juegos de muebles o paquetes de electrodomésticos con precio especial.',
      'Cálculo automático del precio regular, ahorro para el cliente y disponibilidad real según el inventario de cada producto componente.',
      'Integración directa en Caja POS: al tocar un combo se agregan todos sus productos al ticket aplicando el descuento proporcional y descontando existencias exactas.',
      'Actualización independiente lista para instalar desde el Centro de Actualizaciones.',
    ],
  },
  {
    version: '1.7.0',
    date: '2026-12-18',
    title: 'Canje de Notas de Crédito en Caja y Pagaré / Contrato de Crédito',
    changes: [
      'Canje directo de notas de crédito activas dentro del ticket en Caja POS: descuenta el saldo automáticamente y marca la nota como aplicada al cobrar.',
      'Nuevo Pagaré y Contrato de Crédito imprimible en Cuentas por Cobrar (CxC) con datos de tienda y cliente, desglose financiero, fechas de vencimiento, campo opcional de aval/testigo y líneas de firma.',
      'Actualización independiente lista para instalar desde el Centro de Actualizaciones.',
    ],
  },
  {
    version: '1.6.0',
    date: '2026-12-18',
    title: 'Conteo Físico y Toma de Inventario',
    changes: [
      'Nuevo módulo de Conteo Físico en Catálogo para auditar anaqueles por escaneo de código de barras (cámara o USB) o captura directa.',
      'Cálculo automático de diferencias (sobrantes y faltantes/mermas) con impacto económico a costo y guardado local automático del avance.',
      'Aplicación de ajustes en lote directamente al inventario, Kardex y bitácora de auditoría.',
      'Hoja de conteo imprimible y exportación CSV con diferencias.',
      'Actualización independiente lista para instalar desde el Centro de Actualizaciones.',
    ],
  },
  {
    version: '1.5.0',
    date: '2026-12-18',
    title: 'Resurtido Automático, Órdenes de Compra y Búsqueda en CxC/CxP',
    changes: [
      'Nueva pestaña de Sugerencia de Resurtido en Compras y Proveedores: detecta stock bajo, calcula inversión estimada, envía pedido por WhatsApp o lo carga directo a nueva compra.',
      'Estado de cuenta por proveedor con historial de compras, facturas pendientes y contacto directo por WhatsApp.',
      'Búsqueda instantánea y exportación CSV directa dentro de Cuentas por Cobrar (CxC) y Cuentas por Pagar (CxP).',
      'Botón directo de WhatsApp en cada factura de CxP para confirmar saldos y pagos con proveedores.',
      'Actualización independiente lista para instalar desde el Centro de Actualizaciones.',
    ],
  },
  {
    version: '1.4.0',
    date: '2026-12-18',
    title: 'Arqueo por Denominación, Cortes Imprimibles, Hoja de Ruta y Top Productos',
    changes: [
      'Calculadora de arqueo por billetes y monedas en Cortes de Caja para llenar el Corte Z sin errores de conteo.',
      'Comprobante imprimible de Corte X (turno activo) y Corte Z (cierre histórico) con desglose completo por método.',
      'Resumen operativo y hoja de ruta imprimible en Entregas a domicilio para entregar al repartidor.',
      'Nuevos indicadores en Reportes: ticket promedio, top de productos más vendidos y exportación CSV de cortes Z.',
      'Actualización independiente lista para instalar desde el Centro de Actualizaciones.',
    ],
  },
  {
    version: '1.3.0',
    date: '2026-12-18',
    title: 'Estado de Cuenta, Gastos por Mes, Vencimientos y Meta Diaria',
    changes: [
      'Estado de cuenta completo por cliente en Clientes con compras, cuentas por cobrar, devoluciones, impresión y envío por WhatsApp.',
      'Análisis mensual de gastos y flujo neto en Gastos y Utilidad con filtro por mes y categoría, gráfica comparativa y exportación CSV.',
      'Centro de cobranza rápida y próximos vencimientos (7 días) de CxC y CxP directamente en el Panel ejecutivo con recordatorios por WhatsApp.',
      'Meta de ventas del día configurable con barra de progreso en tiempo real en el Panel ejecutivo.',
      'Actualización independiente lista para instalar desde el Centro de Actualizaciones.',
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-18',
    title: 'Ventas y Cotizaciones, Escáner de Barras, CSV y Tabla de Pagos',
    changes: [
      'Nuevo módulo de Ventas y Cotizaciones: consulta historial completo, reimprime tickets, reenvía por WhatsApp, cancela ventas o convierte cotizaciones directo a Caja POS.',
      'Escáner de código de barras con cámara integrado en Caja POS y Catálogo (compatible con lectores USB y entrada manual).',
      'Importación masiva de productos por CSV en Catálogo con plantilla descargable, vista previa y guardado por lote.',
      'Tabla de amortización y calendario de pagos en Cuentas por Cobrar con envío directo por WhatsApp e impresión.',
      'Actualización independiente lista para instalar desde el Centro de Actualizaciones.',
    ],
  },
  {
    version: '1.1.0',
    date: '2026-12-18',
    title: 'Devoluciones, Garantías, Promociones y Comisiones',
    changes: [
      'Nuevo módulo de Devoluciones, Cambios y Notas de Crédito vinculado al inventario (Kardex) y reembolsos en caja.',
      'Nuevo módulo de Garantías y Servicio Técnico para muebles y electrodomésticos con seguimiento de estados y avisos por WhatsApp.',
      'Nuevo módulo de Promociones y Descuentos (porcentaje, monto fijo, 2x1 y mayoreo) aplicable en un clic desde Caja POS.',
      'Reporte de Comisiones por vendedor en el módulo de Reportes con porcentaje configurable y exportación CSV.',
      'Actualización independiente lista para instalar desde el Centro de Actualizaciones.',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-12-18',
    title: 'Lanzamiento inicial completo',
    changes: [
      'Terminal de caja (POS) con contado, crédito con enganche, apartados, fiado y cotizaciones.',
      'Pagos mixtos (efectivo, tarjeta y transferencia) con cálculo de cambio y tickets imprimibles o por WhatsApp.',
      'Catálogo multi-giro: abarrotes (peso/caducidad), ropa (tallas/colores), muebles y electrodomésticos (garantía/serie).',
      'Cuentas por cobrar (CxC) con antigüedad de saldos, abonos parciales, intereses y recordatorios por WhatsApp.',
      'Cuentas por pagar (CxP) a proveedores con seguimiento de facturas, vencimientos y pagos desde caja o banco.',
      'Compras y recepción de mercancía integradas con Kardex y generación automática de CxP.',
      'Control de caja con apertura, entradas/salidas, Corte X parcial y Corte Z con arqueo.',
      'Gastos operativos, entregas a domicilio, reportes exportables a CSV, personal y bitácora de auditoría.',
      'Aplicación instalable (PWA) con centro de actualizaciones para celular, tableta y computadora.',
    ],
  },
];

export const CATEGORY_LABELS: Record<ProductCategory, string> = {
  abarrotes: 'Abarrotes',
  ropa: 'Ropa',
  muebles: 'Muebles',
  linea_blanca: 'Línea Blanca',
  electrodomesticos: 'Electrodomésticos',
  otros: 'Otros',
};

export const UNIT_LABELS: Record<ProductUnit, string> = {
  pieza: 'pza',
  kg: 'kg',
  g: 'g',
  litro: 'L',
  paquete: 'paq',
  caja: 'caja',
};

export const PRODUCT_TAX_LABELS: Record<ProductTaxProfile, string> = {
  general: 'IVA general',
  iva_0: 'IVA 0%',
  exento: 'Exento',
  ieps: 'IVA + IEPS',
};

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  renta: 'Renta',
  luz: 'Energía eléctrica',
  agua: 'Agua',
  internet: 'Internet y telefonía',
  sueldos: 'Sueldos',
  transporte: 'Fletes y transporte',
  limpieza: 'Limpieza',
  papeleria: 'Papelería y bolsas',
  mantenimiento: 'Mantenimiento',
  otro: 'Otro',
};

export const ROLE_LABELS: Record<StaffRole, string> = {
  owner: 'Dueño',
  admin: 'Administrador',
  manager: 'Gerente',
  cashier: 'Cajero',
  seller: 'Vendedor',
  collector: 'Cobrador',
  warehouse: 'Almacenista',
  accountant: 'Contador (solo lectura)',
};
