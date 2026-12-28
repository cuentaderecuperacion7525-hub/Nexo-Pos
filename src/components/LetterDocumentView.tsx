import {
  Customer,
  PRODUCT_TAX_LABELS,
  Product,
  Receivable,
  Sale,
  SaleItem,
  StoreConfig,
  UNIT_LABELS,
} from '../types';
import {
  addDaysISO,
  formatAttendedByName,
  formatDateShort,
  formatDateTimeISO,
  formatMoney,
  numberToSpanishWords,
  roundMoney,
  toISODateOnly,
} from '../utils/format';
import { QrCodeImg } from './QrCodeImg';

interface LetterDocumentViewProps {
  store: StoreConfig;
  sale: Sale;
  items: SaleItem[];
  receivable?: Receivable;
  customer?: Customer | null;
  customerPhone?: string;
  products?: Product[];
}

function getFormaPagoLabel(method: Sale['paymentMethod'], isQuote: boolean): string {
  if (isQuote) return 'Por definir al confirmar';
  switch (method) {
    case 'efectivo':
      return '01 Efectivo';
    case 'transferencia':
      return '03 Transferencia electrónica de fondos';
    case 'tarjeta':
      return '04 Tarjeta de crédito / débito';
    case 'vales':
      return '08 Vales de despensa';
    case 'mixto':
      return 'Pago mixto (varias formas)';
    case 'credito':
      return '99 Por definir (Crédito)';
    default:
      return String(method);
  }
}

function getMetodoPagoLabel(saleType: Sale['saleType']): string {
  if (saleType === 'contado') return 'PUE Pago en una sola exhibición';
  if (saleType === 'credito') return 'PPD Pago en parcialidades o diferido';
  if (saleType === 'apartado') return 'PPD Apartado con anticipo';
  return 'Cotización sujeta a disponibilidad';
}

function getUnitCfdiLabel(unit?: string): string {
  switch (unit) {
    case 'pieza':
      return 'H87 - Pieza';
    case 'kg':
      return 'KGM - Kilogramo';
    case 'g':
      return 'GRM - Gramo';
    case 'litro':
      return 'LTR - Litro';
    case 'paquete':
      return 'XPK - Paquete';
    case 'caja':
      return 'XBX - Caja';
    default:
      return unit ? UNIT_LABELS[unit as keyof typeof UNIT_LABELS] ?? unit : 'XUN - Unidad';
  }
}

export function LetterDocumentView({
  store,
  sale,
  items,
  receivable,
  customer,
  customerPhone,
  products = [],
}: LetterDocumentViewProps) {
  const money = (v: number) => formatMoney(v, store.currency);
  const isQuote = sale.saleType === 'cotizacion';
  const productMap = new Map(products.map((p) => [p.id, p]));

  const isInvoiceDoc = !isQuote && Boolean(sale.invoiceFolio || sale.invoiceStatus === 'emitida');
  const displayFolio = isInvoiceDoc ? (sale.invoiceFolio?.trim() || sale.folio) : sale.folio;
  const emissionISO = formatDateTimeISO(isInvoiceDoc && sale.invoicedAt ? sale.invoicedAt : sale.createdAt);
  const baseDateOnly = toISODateOnly(isInvoiceDoc && sale.invoicedAt ? sale.invoicedAt : sale.createdAt) || new Date().toISOString().slice(0, 10);
  const quoteValidityDays = Math.max(1, Math.min(365, Math.round(Number(store.quoteValidityDays) || 15)));
  const validUntilISO = addDaysISO(baseDateOnly, quoteValidityDays);
  const currency = (store.currency || 'MXN').toUpperCase();
  const storeTaxRate = Math.max(0, Number(store.taxRate) || 0);

  const issuerAddressParts = [
    store.address?.trim(),
    sale.branchName ? `Sucursal: ${sale.branchName}` : '',
    store.postalCode ? `C.P. ${store.postalCode}` : '',
  ].filter(Boolean);

  const receptorName =
    sale.invoiceFiscalName?.trim() ||
    customer?.name ||
    sale.customerName ||
    'VENTA AL PÚBLICO EN GENERAL';
  const receptorRfc =
    sale.invoiceRfc?.trim() ||
    customer?.rfcOrId?.trim() ||
    (isQuote ? 'Por confirmar' : 'XAXX010101000');
  const receptorRegime =
    sale.invoiceTaxRegime?.trim() ||
    customer?.taxRegime?.trim() ||
    '616 - Sin obligaciones fiscales';
  const receptorAddress =
    [
      sale.invoiceAddress?.trim() || customer?.address?.trim(),
      sale.invoicePostalCode?.trim() ? `C.P. ${sale.invoicePostalCode.trim()}` : '',
    ]
      .filter(Boolean)
      .join(' · ') ||
    store.postalCode?.trim() ||
    '—';
  const receptorPhone = customer?.phone?.trim() || customerPhone?.trim() || '';
  const receptorUse =
    sale.invoiceCfdiUse?.trim() ||
    customer?.cfdiUse?.trim() ||
    (isQuote ? 'Presupuesto / Cotización' : 'S01 - Sin efectos fiscales');

  const hasTax = sale.tax > 0;
  const lineTotalsSum = items.reduce((acc, it) => acc + Math.max(0, Number(it.total) || 0), 0);
  const orderDiscountRatio =
    lineTotalsSum > 0 ? Math.max(0, (lineTotalsSum - Math.max(0, sale.discount)) / lineTotalsSum) : 1;

  const qrPayload = [
    `APP:NEXO_POS`,
    `DOC:${isQuote ? 'COTIZACION' : 'FACTURA'}`,
    `FOLIO:${displayFolio}`,
    ...(isInvoiceDoc && displayFolio !== sale.folio ? [`TICKET:${sale.folio}`] : []),
    `EMISOR:${store.name}`,
    store.rfc ? `RFC_E:${store.rfc}` : '',
    `RECEPTOR:${receptorName}`,
    `RFC_R:${receptorRfc}`,
    `TOTAL:${roundMoney(sale.total).toFixed(2)} ${currency}`,
    `FECHA:${emissionISO}`,
  ]
    .filter(Boolean)
    .join('|');

  const docTitle = isQuote ? 'Cotización' : 'Factura';
  const docTypeLabel = isQuote
    ? 'Cotización comercial'
    : sale.saleType === 'contado'
      ? 'I (Ingreso) · Contado'
      : sale.saleType === 'credito'
        ? 'I (Ingreso) · Crédito'
        : 'I (Ingreso) · Apartado';

  return (
    <div className="ticket-print-carta bg-white text-slate-900 font-sans text-[11px] leading-[1.42] select-text">
      {/* Header: Logo left + Folio Box right */}
      <div className="flex items-start justify-between gap-4 mb-4">
        <div className="flex items-center gap-3">
          <div className="w-14 h-14 rounded-xl bg-slate-900 p-1.5 flex items-center justify-center border border-slate-200 shrink-0">
            <img src="/icon.svg" alt={store.name} className="w-full h-full rounded-lg object-contain" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 truncate">{store.name}</div>
            {sale.branchName && (
              <div className="text-[10.5px] text-slate-500">Sucursal: {sale.branchName}</div>
            )}
          </div>
        </div>

        <div className="w-40 border border-slate-300 rounded overflow-hidden text-center shrink-0">
          <div className="bg-slate-100 border-b border-slate-300 py-1 px-2 text-[10px] font-semibold text-slate-600">
            Folio
          </div>
          <div className="py-1.5 px-2 font-mono text-sm font-bold text-slate-900 tracking-wide">
            {displayFolio}
          </div>
        </div>
      </div>

      {/* Document Title */}
      <h1 className="font-display text-[22px] font-bold text-[#2E68B2] leading-tight mb-3">
        {docTitle}
      </h1>

      {/* Two-Column Emisor & Metadata */}
      <div className="grid grid-cols-1 md:grid-cols-12 print:grid-cols-12 gap-5 print:gap-4 mb-4 print:mb-3 print:break-inside-avoid">
        <div className="md:col-span-6 print:col-span-6">
          <div className="border-t border-slate-300 pt-1.5 mb-2">
            <span className="text-xs font-bold text-[#2E68B2]">Emisor</span>
          </div>
          <div className="space-y-0.5 text-[11px] text-slate-800">
            <div className="font-bold uppercase tracking-tight text-slate-900">{store.name}</div>
            {issuerAddressParts.length > 0 && (
              <div>
                <span className="font-semibold text-slate-700">Domicilio </span>
                <span>{issuerAddressParts.join(' · ')}</span>
              </div>
            )}
            {store.phone && (
              <div>
                <span className="font-semibold text-slate-700">Teléfono </span>
                <span className="font-mono">{store.phone}</span>
              </div>
            )}
            <div>
              <span className="font-semibold text-slate-700">RFC </span>
              <span className="font-mono uppercase">{store.rfc?.trim() || 'Por configurar'}</span>
            </div>
            <div>
              <span className="font-semibold text-slate-700">Régimen Fiscal </span>
              <span>{store.taxRegime?.trim() || '601 - General de Ley Personas Morales'}</span>
            </div>
          </div>
        </div>

        <div className="md:col-span-6 print:col-span-6 border-t border-slate-300 pt-2">
          <div className="grid grid-cols-12 gap-y-1 text-[11px]">
            <div className="col-span-5 font-semibold text-slate-700">
              {isInvoiceDoc ? 'Folio de factura' : 'Folio de documento'}
            </div>
            <div className="col-span-7 font-mono text-slate-900">{displayFolio}</div>

            {isInvoiceDoc && displayFolio !== sale.folio && (
              <>
                <div className="col-span-5 font-semibold text-slate-700">Ticket origen</div>
                <div className="col-span-7 font-mono text-slate-900">{sale.folio}</div>
              </>
            )}

            <div className="col-span-5 font-semibold text-slate-700">Tipo de comprobante</div>
            <div className="col-span-7 text-slate-900">{docTypeLabel}</div>

            <div className="col-span-5 font-semibold text-slate-700">Lugar expedición</div>
            <div className="col-span-7 text-slate-900">
              {[store.municipality?.trim(), store.state?.trim()].filter(Boolean).join(', ') || 'Por configurar'}
            </div>

            <div className="col-span-5 font-semibold text-slate-700">Fecha emisión</div>
            <div className="col-span-7 font-mono text-slate-900">{emissionISO}</div>

            {isQuote && (
              <>
                <div className="col-span-5 font-semibold text-slate-700">Vigencia</div>
                <div className="col-span-7 font-mono text-slate-900">
                  Hasta {formatDateShort(validUntilISO)}
                </div>
              </>
            )}

            <div className="col-span-5 font-semibold text-slate-700">
              {isInvoiceDoc && sale.invoicedBy ? 'Facturó' : 'Atendió'}
            </div>
            <div className="col-span-7 text-slate-900">
              {formatAttendedByName((isInvoiceDoc && sale.invoicedBy) || sale.userName)}
            </div>
          </div>
        </div>
      </div>

      {/* Receptor Section */}
      <div className="mb-4 print:mb-3 print:break-inside-avoid">
        <div className="border-t border-slate-300 pt-1.5 mb-2">
          <span className="text-xs font-bold text-[#2E68B2]">Receptor</span>
        </div>
        <div className="grid grid-cols-12 gap-y-1 text-[11px]">
          <div className="col-span-4 sm:col-span-3 print:col-span-3 font-semibold text-slate-700">Razón Social</div>
          <div className="col-span-8 sm:col-span-9 print:col-span-9 font-medium text-slate-900 uppercase">
            {receptorName}
          </div>

          <div className="col-span-4 sm:col-span-3 print:col-span-3 font-semibold text-slate-700">RFC / ID</div>
          <div className="col-span-8 sm:col-span-9 print:col-span-9 font-mono text-slate-900 uppercase">
            {receptorRfc}
          </div>

          <div className="col-span-4 sm:col-span-3 print:col-span-3 font-semibold text-slate-700">Régimen Fiscal</div>
          <div className="col-span-8 sm:col-span-9 print:col-span-9 text-slate-800">{receptorRegime}</div>

          <div className="col-span-4 sm:col-span-3 print:col-span-3 font-semibold text-slate-700">Domicilio</div>
          <div className="col-span-8 sm:col-span-9 print:col-span-9 text-slate-800">
            {receptorAddress}
            {receptorPhone ? ` · Tel: ${receptorPhone}` : ''}
          </div>

          <div className="col-span-4 sm:col-span-3 print:col-span-3 font-semibold text-slate-700">
            {isQuote ? 'Referencia' : 'Uso del CFDI'}
          </div>
          <div className="col-span-8 sm:col-span-9 print:col-span-9 text-slate-800">{receptorUse}</div>
        </div>
      </div>

      {/* Conceptos Table */}
      <div className="mb-4 border-t border-b border-[#2E68B2]/70">
        <table className="w-full text-[11px] border-collapse">
          <thead>
            <tr className="border-b border-[#2E68B2]/70 text-slate-700">
              <th className="text-left font-semibold py-2 pr-2">Clave / SKU</th>
              <th className="text-left font-semibold py-2 px-2">Concepto</th>
              <th className="text-right font-semibold py-2 px-2">Cant.</th>
              <th className="text-left font-semibold py-2 px-2">Unidad</th>
              <th className="text-right font-semibold py-2 px-2">Precio Unitario</th>
              <th className="text-right font-semibold py-2 pl-2">Importe</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {items.map((it, idx) => {
              const prod = productMap.get(it.productId);
              const skuCode = it.sku || prod?.sku || '—';
              const unitText = getUnitCfdiLabel(it.unit || prod?.unit);
              const lineAmount = roundMoney(Number(it.total) || it.qty * it.unitPrice - (it.discount || 0));
              const taxProfile = prod?.taxProfile ?? 'general';
              const netBase = roundMoney(lineAmount * orderDiscountRatio);

              let lineTaxDesc = '';
              let lineTaxAmount = 0;
              if (hasTax) {
                if (taxProfile === 'iva_0' || taxProfile === 'exento') {
                  lineTaxDesc = `${PRODUCT_TAX_LABELS[taxProfile]}, Base: ${money(netBase)}`;
                  lineTaxAmount = 0;
                } else if (taxProfile === 'ieps') {
                  const iepsRate = Math.max(0, Number(prod?.iepsRate ?? 8) || 0);
                  lineTaxAmount = roundMoney(netBase * ((storeTaxRate + iepsRate) / 100));
                  lineTaxDesc = `IVA ${storeTaxRate}% + IEPS ${iepsRate}%, Base: ${money(netBase)}`;
                } else {
                  lineTaxAmount = roundMoney(netBase * (storeTaxRate / 100));
                  lineTaxDesc = `IVA ${storeTaxRate}%, Base: ${money(netBase)}`;
                }
              }

              return (
                <tr key={it.id ?? `${it.productId}-${idx}`} className="align-top">
                  <td className="py-2 pr-2 font-mono text-[10.5px] text-slate-700 whitespace-nowrap">
                    {skuCode}
                  </td>
                  <td className="py-2 px-2">
                    <div className="font-medium text-slate-900">{it.productName}</div>
                    {(it.variant || it.serialNumber || (it.discount ?? 0) > 0) && (
                      <div className="text-[10px] text-slate-500">
                        {[
                          it.variant ? `Var: ${it.variant}` : '',
                          it.serialNumber ? `S/N: ${it.serialNumber}` : '',
                          (it.discount ?? 0) > 0 ? `Desc: -${money(it.discount)}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}
                    {hasTax && (
                      <div className="mt-1 text-[10px] text-slate-500 italic">{lineTaxDesc}</div>
                    )}
                  </td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-800">
                    {it.qty}
                  </td>
                  <td className="py-2 px-2 text-slate-700 whitespace-nowrap">{unitText}</td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                    {money(it.unitPrice)}
                  </td>
                  <td className="py-2 pl-2 text-right font-mono tabular-nums whitespace-nowrap">
                    <div className="font-medium text-slate-900">{money(lineAmount)}</div>
                    {hasTax && (
                      <div className="mt-1 text-[10px] text-slate-500">{money(lineTaxAmount)}</div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Payment Info & Totals Two-Column Block */}
      <div className="grid grid-cols-1 md:grid-cols-12 print:grid-cols-12 gap-5 print:gap-4 pb-4 print:pb-3 border-b border-slate-300 mb-4 print:mb-3 print:break-inside-avoid">
        <div className="md:col-span-8 print:col-span-8 space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-3">
            <div>
              <div className="text-[10.5px] font-semibold text-slate-700">Forma de pago</div>
              <div className="text-[11px] text-slate-900">
                {getFormaPagoLabel(sale.paymentMethod, isQuote)}
              </div>
            </div>
            <div>
              <div className="text-[10.5px] font-semibold text-slate-700">Método de pago</div>
              <div className="text-[11px] text-slate-900">{getMetodoPagoLabel(sale.saleType)}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 print:grid-cols-12 gap-3">
            <div className="sm:col-span-3 print:col-span-3">
              <div className="text-[10.5px] font-semibold text-slate-700">Moneda</div>
              <div className="text-[11px] font-mono text-slate-900">{currency}</div>
            </div>
            <div className="sm:col-span-9 print:col-span-9">
              <div className="text-[10.5px] font-semibold text-slate-700">Importe en letra</div>
              <div className="text-[11px] font-medium text-slate-900 uppercase">
                {numberToSpanishWords(sale.total, currency)}
              </div>
            </div>
          </div>
        </div>

        <div className="md:col-span-4 print:col-span-4 space-y-1 text-[11px] tabular-nums">
          <div className="flex justify-between gap-2">
            <span className="text-slate-600">Subtotal</span>
            <span className="font-mono text-slate-900">{money(sale.subtotal)}</span>
          </div>
          {sale.discount > 0 && (
            <div className="flex justify-between gap-2 text-[#0D6E62]">
              <span>Descuento</span>
              <span className="font-mono">-{money(sale.discount)}</span>
            </div>
          )}
          <div className="flex justify-between gap-2">
            <span className="text-slate-600">IVA {hasTax ? `${storeTaxRate}%` : '0%'}</span>
            <span className="font-mono text-slate-900">{money(sale.tax)}</span>
          </div>
          <div className="flex justify-between gap-2 pt-1.5 mt-1 border-t border-slate-300 text-sm font-bold text-slate-900">
            <span>Total</span>
            <span className="font-mono">{money(sale.total)}</span>
          </div>

          {!isInvoiceDoc && sale.downPayment > 0 && (
            <div className="flex justify-between gap-2 pt-1 text-[10.5px]">
              <span className="text-slate-600">Enganche / Anticipo</span>
              <span className="font-mono">{money(sale.downPayment)}</span>
            </div>
          )}
          {!isInvoiceDoc && sale.amountPaid > 0 && sale.saleType === 'contado' && (
            <div className="flex justify-between gap-2 text-[10.5px]">
              <span className="text-slate-600">Pagado</span>
              <span className="font-mono">{money(sale.amountPaid)}</span>
            </div>
          )}
          {!isInvoiceDoc && sale.changeGiven > 0 && (
            <div className="flex justify-between gap-2 text-[10.5px]">
              <span className="text-slate-600">Cambio</span>
              <span className="font-mono">{money(sale.changeGiven)}</span>
            </div>
          )}
          {!isInvoiceDoc && sale.balanceDue > 0 && (
            <div className="flex justify-between gap-2 text-[10.5px] font-semibold text-[#B45309]">
              <span>Saldo pendiente</span>
              <span className="font-mono">{money(sale.balanceDue)}</span>
            </div>
          )}
        </div>
      </div>

      {/* QR Code & Verification / Terms Block */}
      <div className="flex flex-col sm:flex-row print:flex-row items-start gap-4 pb-4 print:pb-3 border-b border-slate-300 mb-3 print:break-inside-avoid">
        <div className="shrink-0 flex flex-col items-center">
          <QrCodeImg value={qrPayload} size={112} className="border border-slate-200 p-1 rounded" />
          <div className="mt-1 text-[9.5px] font-mono font-semibold text-slate-600">
            Folio: {displayFolio}
          </div>
        </div>

        <div className="flex-1 min-w-0 space-y-2 text-[10px] text-slate-700">
          {!isInvoiceDoc && receivable && (
            <div className="bg-slate-50 border border-slate-200 rounded px-3 py-2 space-y-0.5">
              <div className="font-semibold text-slate-900">Plan de pagos acordado</div>
              <div>
                {receivable.installmentCount} pagos {receivable.frequency}es de{' '}
                <span className="font-mono font-semibold">{money(receivable.installmentAmount)}</span>
                {receivable.interestRate > 0 ? ` · Interés: ${receivable.interestRate}%` : ''}
              </div>
              <div>Primer vencimiento: {formatDateShort(receivable.nextDueDate)}</div>
            </div>
          )}

          {!isQuote && ((sale.pointsRedeemed ?? 0) > 0 || (sale.pointsEarned ?? 0) > 0) && (
            <div className="text-[#0D6E62] font-medium">
              {(sale.pointsRedeemed ?? 0) > 0 &&
                `Puntos canjeados: -${sale.pointsRedeemed} pts (-${money(sale.pointsRedeemed ?? 0)}) · `}
              {(sale.pointsEarned ?? 0) > 0 && `Puntos ganados en esta compra: +${sale.pointsEarned} pts`}
            </div>
          )}

          <div>
            <div className="font-semibold text-slate-800">Resumen de verificación</div>
            <div className="font-mono break-all text-[9.5px] text-slate-600 mt-0.5">
              ||NEXO_POS|{isQuote ? 'COT' : isInvoiceDoc ? 'FAC' : 'VTA'}|{displayFolio}|{emissionISO}|{store.rfc || 'SIN_RFC'}|
              {receptorRfc}|{roundMoney(sale.total).toFixed(2)}|{currency}||
            </div>
          </div>

          {(sale.invoiceNotes || sale.notes) && (
            <div>
              <span className="font-semibold text-slate-800">Observaciones: </span>
              <span>{isInvoiceDoc && sale.invoiceNotes ? sale.invoiceNotes : sale.notes}</span>
            </div>
          )}

          {isQuote ? (
            <div className="text-slate-600 italic">
              Cotización válida por {quoteValidityDays} {quoteValidityDays === 1 ? 'día' : 'días'}. No representa una compra confirmada ni aparta mercancía hasta confirmar el pago.
            </div>
          ) : (
            store.ticketFooter && <div className="text-slate-600 italic">{store.ticketFooter}</div>
          )}
        </div>
      </div>

      {/* Bottom Legal / Brand Legend */}
      <div className="text-center text-[10.5px] text-[#2E68B2] font-medium mb-3">
        {isQuote
          ? 'Este documento es una cotización comercial informativa y no constituye un comprobante fiscal'
          : 'CFDI 4.0 · Representación impresa de prueba para configuraciones previas (sin timbrado PAC)'}
      </div>

      <div className="flex items-center justify-between text-[10px] text-slate-500 pt-1">
        <div className="flex items-center gap-1.5">
          <img src="/icon.svg" alt="Nexo Pos" className="w-4 h-4 rounded" />
          <span>
            <strong className="text-slate-700">Nexo Pos</strong>
            {isQuote
              ? ' · Documento de cotización comercial: precios y existencias sujetos a disponibilidad al confirmar la compra.'
              : ''}
          </span>
        </div>
      </div>
    </div>
  );
}
