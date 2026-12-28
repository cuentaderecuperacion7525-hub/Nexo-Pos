import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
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
} from './format';

export interface DocumentRenderContext {
  store: StoreConfig;
  sale: Sale;
  items: SaleItem[];
  receivable?: Receivable;
  customer?: Customer | null;
  customerPhone?: string;
  products?: Product[];
}

function sanitizeFilenamePart(raw: string): string {
  return (raw || 'DOC')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'DOC';
}

function escapeXml(raw: string | number | undefined | null): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function extractSatCode(value: string | undefined, fallback: string): string {
  const match = (value ?? '').trim().match(/^([A-Z0-9]{2,4})\b/i);
  return match ? match[1].toUpperCase() : fallback;
}

function getFormaPagoCode(method: Sale['paymentMethod']): string {
  switch (method) {
    case 'efectivo':
      return '01';
    case 'transferencia':
      return '03';
    case 'tarjeta':
      return '04';
    case 'vales':
      return '08';
    default:
      return '99';
  }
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

function getUnitCfdiLabel(unit?: string): { code: string; label: string } {
  switch (unit) {
    case 'pieza':
      return { code: 'H87', label: 'H87 - Pieza' };
    case 'kg':
      return { code: 'KGM', label: 'KGM - Kilogramo' };
    case 'g':
      return { code: 'GRM', label: 'GRM - Gramo' };
    case 'litro':
      return { code: 'LTR', label: 'LTR - Litro' };
    case 'paquete':
      return { code: 'XPK', label: 'XPK - Paquete' };
    case 'caja':
      return { code: 'XBX', label: 'XBX - Caja' };
    default:
      return {
        code: 'XUN',
        label: unit ? `${UNIT_LABELS[unit as keyof typeof UNIT_LABELS] ?? unit}` : 'XUN - Unidad',
      };
  }
}

function buildDeterministicTestUuid(seedText: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seedText.length; i += 1) {
    const ch = seedText.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  const hex = (n: number, len = 8) => n.toString(16).toUpperCase().padStart(len, '0');
  const p1 = hex(h1, 8);
  const p2 = hex(h2 >>> 16, 4);
  const p3 = `4${hex(h2 & 0x0fff, 3)}`;
  const p4 = `8${hex((h1 ^ h2) & 0x0fff, 3)}`;
  const p5 = `${hex(h1 ^ 0xa5a5a5a5, 8)}${hex(h2 ^ 0x5a5a5a5a, 4)}`;
  return `${p1}-${p2}-${p3}-${p4}-${p5}`;
}

export function buildTestCfdiXmlFile(ctx: DocumentRenderContext): File {
  const { store, sale, items, customer, products = [] } = ctx;
  const productMap = new Map(products.map((p) => [p.id, p]));
  const displayFolio = sale.invoiceFolio?.trim() || `FAC-${sale.folio}`;
  const rawDate = formatDateTimeISO(sale.invoicedAt || sale.createdAt);
  const isoCfdiDate =
    rawDate && rawDate !== '—'
      ? rawDate.replace(' ', 'T')
      : new Date().toISOString().slice(0, 19);
  const currency = (store.currency || 'MXN').toUpperCase();
  const storeTaxRate = Math.max(0, Number(store.taxRate) || 0);
  const postalOrigin = (store.postalCode || '00000').replace(/\D/g, '').slice(0, 5).padStart(5, '0');

  const emisorRfc = (store.rfc?.trim() || 'XAXX010101000').toUpperCase();
  const emisorNombre = store.name.trim().toUpperCase();
  const emisorRegimen = extractSatCode(store.taxRegime, '601');

  const receptorRfc = (sale.invoiceRfc?.trim() || customer?.rfcOrId?.trim() || 'XAXX010101000').toUpperCase();
  const receptorNombre = (
    sale.invoiceFiscalName?.trim() ||
    customer?.name ||
    sale.customerName ||
    'PUBLICO EN GENERAL'
  ).toUpperCase();
  const receptorCp =
    (sale.invoicePostalCode?.trim() || store.postalCode?.trim() || '00000')
      .replace(/\D/g, '')
      .slice(0, 5)
      .padStart(5, '0');
  const receptorRegimen = extractSatCode(sale.invoiceTaxRegime || customer?.taxRegime, '616');
  const receptorUso = extractSatCode(sale.invoiceCfdiUse || customer?.cfdiUse, 'S01');

  const formaPago = getFormaPagoCode(sale.paymentMethod);
  const metodoPago = sale.saleType === 'contado' ? 'PUE' : 'PPD';

  const lineTotalsSum = items.reduce((acc, it) => acc + Math.max(0, Number(it.total) || 0), 0);
  const orderDiscount = Math.max(0, roundMoney(sale.discount));
  const orderDiscountRatio =
    lineTotalsSum > 0 ? Math.max(0, (lineTotalsSum - orderDiscount) / lineTotalsSum) : 1;
  const hasTax = sale.tax > 0;

  let totalIvaTrasladado = 0;
  let totalIepsTrasladado = 0;

  const conceptoBlocks = items.map((it) => {
    const prod = productMap.get(it.productId);
    const skuCode = it.sku || prod?.sku || '01010101';
    const unitInfo = getUnitCfdiLabel(it.unit || prod?.unit);
    const qty = Math.max(0.0001, Number(it.qty) || 1);
    const unitPrice = roundMoney(Number(it.unitPrice) || 0);
    const lineGross = roundMoney(Number(it.total) || qty * unitPrice - (it.discount || 0));
    const lineDiscount = roundMoney(Math.max(0, (it.discount || 0) + lineGross * (1 - orderDiscountRatio)));
    const taxProfile = prod?.taxProfile ?? 'general';
    const netBase = roundMoney(Math.max(0, lineGross * orderDiscountRatio));

    let objetoImp = '01';
    const trasladosXml: string[] = [];

    if (hasTax && taxProfile !== 'exento') {
      objetoImp = '02';
      if (taxProfile === 'iva_0') {
        trasladosXml.push(
          `          <cfdi:Traslado Base="${netBase.toFixed(2)}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.000000" Importe="0.00" />`,
        );
      } else if (taxProfile === 'ieps') {
        const iepsRate = Math.max(0, Number(prod?.iepsRate ?? 8) || 0);
        const iepsAmt = roundMoney(netBase * (iepsRate / 100));
        const ivaAmt = roundMoney(netBase * (storeTaxRate / 100));
        totalIepsTrasladado = roundMoney(totalIepsTrasladado + iepsAmt);
        totalIvaTrasladado = roundMoney(totalIvaTrasladado + ivaAmt);
        trasladosXml.push(
          `          <cfdi:Traslado Base="${netBase.toFixed(2)}" Impuesto="003" TipoFactor="Tasa" TasaOCuota="${(iepsRate / 100).toFixed(6)}" Importe="${iepsAmt.toFixed(2)}" />`,
        );
        trasladosXml.push(
          `          <cfdi:Traslado Base="${netBase.toFixed(2)}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="${(storeTaxRate / 100).toFixed(6)}" Importe="${ivaAmt.toFixed(2)}" />`,
        );
      } else {
        const ivaAmt = roundMoney(netBase * (storeTaxRate / 100));
        totalIvaTrasladado = roundMoney(totalIvaTrasladado + ivaAmt);
        trasladosXml.push(
          `          <cfdi:Traslado Base="${netBase.toFixed(2)}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="${(storeTaxRate / 100).toFixed(6)}" Importe="${ivaAmt.toFixed(2)}" />`,
        );
      }
    }

    const attrs = [
      `ClaveProdServ="01010101"`,
      `NoIdentificacion="${escapeXml(skuCode)}"`,
      `Cantidad="${qty}"`,
      `ClaveUnidad="${escapeXml(unitInfo.code)}"`,
      `Unidad="${escapeXml(unitInfo.label)}"`,
      `Descripcion="${escapeXml(it.productName)}"`,
      `ValorUnitario="${unitPrice.toFixed(2)}"`,
      `Importe="${lineGross.toFixed(2)}"`,
      ...(lineDiscount > 0 ? [`Descuento="${lineDiscount.toFixed(2)}"`] : []),
      `ObjetoImp="${objetoImp}"`,
    ].join(' ');

    if (trasladosXml.length === 0) {
      return `    <cfdi:Concepto ${attrs} />`;
    }

    return [
      `    <cfdi:Concepto ${attrs}>`,
      `      <cfdi:Impuestos>`,
      `        <cfdi:Traslados>`,
      ...trasladosXml,
      `        </cfdi:Traslados>`,
      `      </cfdi:Impuestos>`,
      `    </cfdi:Concepto>`,
    ].join('\n');
  });

  const summaryTraslados: string[] = [];
  const totalTaxesSum = roundMoney(totalIvaTrasladado + totalIepsTrasladado);
  const summaryBase = roundMoney(Math.max(0, sale.subtotal - orderDiscount));

  if (hasTax) {
    if (totalIvaTrasladado > 0 || totalIepsTrasladado === 0) {
      const ivaToReport = totalIvaTrasladado > 0 ? totalIvaTrasladado : roundMoney(sale.tax);
      summaryTraslados.push(
        `      <cfdi:Traslado Base="${summaryBase.toFixed(2)}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="${(storeTaxRate / 100).toFixed(6)}" Importe="${ivaToReport.toFixed(2)}" />`,
      );
    }
    if (totalIepsTrasladado > 0) {
      summaryTraslados.push(
        `      <cfdi:Traslado Base="${summaryBase.toFixed(2)}" Impuesto="003" TipoFactor="Tasa" TasaOCuota="0.080000" Importe="${totalIepsTrasladado.toFixed(2)}" />`,
      );
    }
  }

  const totalImpuestosTrasladados = hasTax
    ? roundMoney(totalTaxesSum > 0 ? totalTaxesSum : sale.tax)
    : 0;

  const testUuid = buildDeterministicTestUuid(`${displayFolio}|${sale.id}|${emisorRfc}|${receptorRfc}`);
  const testCert = '00001000000500000000';
  const testSeal = btoa(`PRUEBA-NEXO-POS|${displayFolio}|${testUuid}|${roundMoney(sale.total).toFixed(2)}`).slice(0, 88);

  const xmlParts = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!-- XML CFDI 4.0 DE PRUEBA GENERADO EN NEXO POS PARA CONFIGURACIONES PREVIAS (NO TIMBRADO ANTE EL SAT) -->`,
    `<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" xsi:schemaLocation="http://www.sat.gob.mx/cfd/4 http://www.sat.gob.mx/sitio_internet/cfd/4/cfdv40.xsd" Version="4.0" Serie="PRUEBA" Folio="${escapeXml(displayFolio)}" Fecha="${escapeXml(isoCfdiDate)}" Sello="${escapeXml(testSeal)}" FormaPago="${formaPago}" NoCertificado="${testCert}" Certificado="PRUEBA_CERTIFICADO_SIN_VALIDEZ_FISCAL" SubTotal="${roundMoney(sale.subtotal).toFixed(2)}"${orderDiscount > 0 ? ` Descuento="${orderDiscount.toFixed(2)}"` : ''} Moneda="${escapeXml(currency)}" Total="${roundMoney(sale.total).toFixed(2)}" TipoDeComprobante="I" Exportacion="01" MetodoPago="${metodoPago}" LugarExpedicion="${postalOrigin}">`,
    `  <cfdi:Emisor Rfc="${escapeXml(emisorRfc)}" Nombre="${escapeXml(emisorNombre)}" RegimenFiscal="${escapeXml(emisorRegimen)}" />`,
    `  <cfdi:Receptor Rfc="${escapeXml(receptorRfc)}" Nombre="${escapeXml(receptorNombre)}" DomicilioFiscalReceptor="${escapeXml(receptorCp)}" RegimenFiscalReceptor="${escapeXml(receptorRegimen)}" UsoCFDI="${escapeXml(receptorUso)}" />`,
    `  <cfdi:Conceptos>`,
    ...conceptoBlocks,
    `  </cfdi:Conceptos>`,
    ...(hasTax && summaryTraslados.length > 0
      ? [
          `  <cfdi:Impuestos TotalImpuestosTrasladados="${totalImpuestosTrasladados.toFixed(2)}">`,
          `    <cfdi:Traslados>`,
          ...summaryTraslados,
          `    </cfdi:Traslados>`,
          `  </cfdi:Impuestos>`,
        ]
      : []),
    `  <cfdi:Complemento>`,
    `    <tfd:TimbreFiscalDigital xsi:schemaLocation="http://www.sat.gob.mx/TimbreFiscalDigital http://www.sat.gob.mx/sitio_internet/cfd/TimbreFiscalDigital/TimbreFiscalDigitalv11.xsd" Version="1.1" UUID="${testUuid}" FechaTimbrado="${escapeXml(isoCfdiDate)}" RfcProvCertif="SAT970701NN3" SelloCFD="${escapeXml(testSeal)}" NoCertificadoSAT="00001000000500000000" SelloSAT="${escapeXml(testSeal)}" />`,
    `  </cfdi:Complemento>`,
    `</cfdi:Comprobante>`,
  ];

  const xmlContent = xmlParts.join('\n');
  const fileName = `Factura_${sanitizeFilenamePart(displayFolio)}_PRUEBA.xml`;
  return new File([xmlContent], fileName, { type: 'application/xml' });
}

export async function generateLetterDocumentPdfFile(
  ctx: DocumentRenderContext,
  mode: 'invoice' | 'quote',
): Promise<File> {
  const { store, sale, items, receivable, customer, customerPhone, products = [] } = ctx;
  const isQuote = mode === 'quote' || sale.saleType === 'cotizacion';
  const productMap = new Map(products.map((p) => [p.id, p]));
  const money = (v: number) => formatMoney(v, store.currency);

  const isInvoiceDoc = !isQuote;
  const displayFolio = isInvoiceDoc ? (sale.invoiceFolio?.trim() || `FAC-${sale.folio}`) : sale.folio;
  const emissionISO = formatDateTimeISO(isInvoiceDoc && sale.invoicedAt ? sale.invoicedAt : sale.createdAt);
  const baseDateOnly =
    toISODateOnly(isInvoiceDoc && sale.invoicedAt ? sale.invoicedAt : sale.createdAt) ||
    new Date().toISOString().slice(0, 10);
  const quoteValidityDays = Math.max(1, Math.min(365, Math.round(Number(store.quoteValidityDays) || 15)));
  const validUntilISO = addDaysISO(baseDateOnly, quoteValidityDays);
  const currency = (store.currency || 'MXN').toUpperCase();
  const storeTaxRate = Math.max(0, Number(store.taxRate) || 0);

  const issuerAddressParts = [
    store.address?.trim(),
    sale.branchName ? `Sucursal: ${sale.branchName}` : '',
    store.postalCode ? `C.P. ${store.postalCode}` : '',
  ].filter(Boolean);

  const receptorName = (
    sale.invoiceFiscalName?.trim() ||
    customer?.name ||
    sale.customerName ||
    'VENTA AL PÚBLICO EN GENERAL'
  ).toUpperCase();
  const receptorRfc = (
    sale.invoiceRfc?.trim() ||
    customer?.rfcOrId?.trim() ||
    (isQuote ? 'Por confirmar' : 'XAXX010101000')
  ).toUpperCase();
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

  const docTypeLabel = isQuote
    ? 'Cotización comercial'
    : sale.saleType === 'contado'
      ? 'I (Ingreso) · Contado'
      : sale.saleType === 'credito'
        ? 'I (Ingreso) · Crédito'
        : 'I (Ingreso) · Apartado';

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

  let qrDataUrl = '';
  try {
    qrDataUrl = await QRCode.toDataURL(qrPayload, {
      margin: 0,
      width: 240,
      errorCorrectionLevel: 'M',
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });
  } catch {
    qrDataUrl = '';
  }

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
  const pageWidth = 215.9;
  const pageHeight = 279.4;
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const bottomLimit = pageHeight - 16;

  const brandBlue: [number, number, number] = [46, 104, 178];
  const slateDark: [number, number, number] = [15, 23, 42];
  const slateText: [number, number, number] = [51, 65, 85];
  const slateMuted: [number, number, number] = [100, 116, 139];
  const borderGray: [number, number, number] = [203, 213, 225];

  let y = 14;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > bottomLimit) {
      doc.addPage();
      y = 14;
    }
  };

  // Top Header: Store name left + Folio box right
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...slateDark);
  doc.text(store.name, marginX, y + 4);
  if (sale.branchName) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...slateMuted);
    doc.text(`Sucursal: ${sale.branchName}`, marginX, y + 9);
  }

  const boxW = 46;
  const boxX = pageWidth - marginX - boxW;
  doc.setDrawColor(...borderGray);
  doc.setFillColor(241, 245, 249);
  doc.rect(boxX, y, boxW, 5.5, 'FD');
  doc.setFillColor(255, 255, 255);
  doc.rect(boxX, y + 5.5, boxW, 8, 'D');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...slateText);
  doc.text('Folio', boxX + boxW / 2, y + 4, { align: 'center' });
  doc.setFont('courier', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...slateDark);
  doc.text(displayFolio, boxX + boxW / 2, y + 11, { align: 'center' });

  y += 17;

  // Document Title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(...brandBlue);
  doc.text(isQuote ? 'Cotización' : 'Factura', marginX, y);
  y += 5;

  // Two-column Emisor & Metadata
  const colGap = 6;
  const leftW = (contentWidth - colGap) / 2;
  const rightX = marginX + leftW + colGap;

  doc.setDrawColor(...borderGray);
  doc.line(marginX, y, marginX + leftW, y);
  doc.line(rightX, y, rightX + leftW, y);
  y += 4;

  let yLeft = y;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...brandBlue);
  doc.text('Emisor', marginX, yLeft);
  yLeft += 4.2;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...slateDark);
  const emisorNameLines = doc.splitTextToSize(store.name.toUpperCase(), leftW);
  doc.text(emisorNameLines, marginX, yLeft);
  yLeft += emisorNameLines.length * 3.6;

  const drawLabelValue = (
    x: number,
    currY: number,
    maxW: number,
    label: string,
    val: string,
    mono = false,
  ): number => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...slateText);
    const labelStr = `${label} `;
    const labelW = doc.getTextWidth(labelStr);
    doc.text(labelStr, x, currY);
    doc.setFont(mono ? 'courier' : 'helvetica', 'normal');
    doc.setTextColor(...slateDark);
    const availW = Math.max(20, maxW - labelW);
    const lines = doc.splitTextToSize(val || '—', availW);
    doc.text(lines[0], x + labelW, currY);
    if (lines.length > 1) {
      doc.text(lines.slice(1), x, currY + 3.5);
    }
    return currY + lines.length * 3.6;
  };

  if (issuerAddressParts.length > 0) {
    yLeft = drawLabelValue(marginX, yLeft, leftW, 'Domicilio:', issuerAddressParts.join(' · '));
  }
  if (store.phone) {
    yLeft = drawLabelValue(marginX, yLeft, leftW, 'Teléfono:', store.phone, true);
  }
  yLeft = drawLabelValue(marginX, yLeft, leftW, 'RFC:', (store.rfc?.trim() || 'Por configurar').toUpperCase(), true);
  yLeft = drawLabelValue(
    marginX,
    yLeft,
    leftW,
    'Régimen Fiscal:',
    store.taxRegime?.trim() || '601 - General de Ley Personas Morales',
  );

  let yRight = y;
  const metaRows: Array<[string, string, boolean?]> = [
    [isInvoiceDoc ? 'Folio factura:' : 'Folio:', displayFolio, true],
    ...(isInvoiceDoc && displayFolio !== sale.folio ? [['Ticket origen:', sale.folio, true] as [string, string, boolean]] : []),
    ['Comprobante:', docTypeLabel, false],
    ['Lugar expedición:', [store.municipality?.trim(), store.state?.trim()].filter(Boolean).join(', ') || 'Por configurar', false],
    ['Fecha emisión:', emissionISO, true],
    ...(isQuote ? [['Vigencia:', `Hasta ${formatDateShort(validUntilISO)}`, true] as [string, string, boolean]] : []),
    [
      isInvoiceDoc && sale.invoicedBy ? 'Facturó:' : 'Atendió:',
      formatAttendedByName((isInvoiceDoc && sale.invoicedBy) || sale.userName),
      false,
    ],
  ];

  for (const [label, val, mono] of metaRows) {
    yRight = drawLabelValue(rightX, yRight, leftW, label, val, Boolean(mono));
  }

  y = Math.max(yLeft, yRight) + 4;

  // Receptor Section
  ensureSpace(28);
  doc.setDrawColor(...borderGray);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...brandBlue);
  doc.text('Receptor', marginX, y);
  y += 4.2;

  y = drawLabelValue(marginX, y, contentWidth, 'Razón Social:', receptorName);
  y = drawLabelValue(marginX, y, contentWidth, 'RFC / ID:', receptorRfc, true);
  y = drawLabelValue(marginX, y, contentWidth, 'Régimen Fiscal:', receptorRegime);
  y = drawLabelValue(
    marginX,
    y,
    contentWidth,
    'Domicilio:',
    `${receptorAddress}${receptorPhone ? ` · Tel: ${receptorPhone}` : ''}`,
  );
  y = drawLabelValue(marginX, y, contentWidth, isQuote ? 'Referencia:' : 'Uso del CFDI:', receptorUse);
  y += 4;

  // Conceptos Table Header
  const cols = {
    sku: marginX,
    desc: marginX + 26,
    qty: marginX + 106,
    unit: marginX + 122,
    price: marginX + 146,
    amount: pageWidth - marginX,
  };

  const drawTableHeader = () => {
    doc.setDrawColor(...brandBlue);
    doc.setLineWidth(0.35);
    doc.line(marginX, y, pageWidth - marginX, y);
    y += 4.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...slateText);
    doc.text('Clave / SKU', cols.sku, y);
    doc.text('Concepto', cols.desc, y);
    doc.text('Cant.', cols.qty + 10, y, { align: 'right' });
    doc.text('Unidad', cols.unit, y);
    doc.text('P. Unitario', cols.price + 16, y, { align: 'right' });
    doc.text('Importe', cols.amount, y, { align: 'right' });
    y += 2;
    doc.line(marginX, y, pageWidth - marginX, y);
    doc.setLineWidth(0.2);
    y += 4;
  };

  ensureSpace(18);
  drawTableHeader();

  const hasTax = sale.tax > 0;
  const lineTotalsSum = items.reduce((acc, it) => acc + Math.max(0, Number(it.total) || 0), 0);
  const orderDiscountRatio =
    lineTotalsSum > 0 ? Math.max(0, (lineTotalsSum - Math.max(0, sale.discount)) / lineTotalsSum) : 1;

  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    const prod = productMap.get(it.productId);
    const skuCode = it.sku || prod?.sku || '—';
    const unitText = getUnitCfdiLabel(it.unit || prod?.unit).label;
    const lineAmount = roundMoney(Number(it.total) || it.qty * it.unitPrice - (it.discount || 0));
    const taxProfile = prod?.taxProfile ?? 'general';
    const netBase = roundMoney(lineAmount * orderDiscountRatio);

    let lineTaxDesc = '';
    let lineTaxAmount = 0;
    if (hasTax) {
      if (taxProfile === 'iva_0' || taxProfile === 'exento') {
        lineTaxDesc = `${PRODUCT_TAX_LABELS[taxProfile]}, Base: ${money(netBase)}`;
      } else if (taxProfile === 'ieps') {
        const iepsRate = Math.max(0, Number(prod?.iepsRate ?? 8) || 0);
        lineTaxAmount = roundMoney(netBase * ((storeTaxRate + iepsRate) / 100));
        lineTaxDesc = `IVA ${storeTaxRate}% + IEPS ${iepsRate}%, Base: ${money(netBase)}`;
      } else {
        lineTaxAmount = roundMoney(netBase * (storeTaxRate / 100));
        lineTaxDesc = `IVA ${storeTaxRate}%, Base: ${money(netBase)}`;
      }
    }

    const nameLines = doc.splitTextToSize(it.productName, 76);
    const extraMeta = [
      it.variant ? `Var: ${it.variant}` : '',
      it.serialNumber ? `S/N: ${it.serialNumber}` : '',
      (it.discount ?? 0) > 0 ? `Desc: -${money(it.discount)}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const rowHeight = Math.max(
      6,
      nameLines.length * 3.6 + (extraMeta ? 3.5 : 0) + (hasTax ? 3.8 : 0) + 2,
    );

    if (y + rowHeight > bottomLimit) {
      doc.addPage();
      y = 14;
      drawTableHeader();
    }

    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...slateText);
    doc.text(skuCode.slice(0, 14), cols.sku, y);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...slateDark);
    doc.text(nameLines, cols.desc, y);

    let subY = y + nameLines.length * 3.6;
    if (extraMeta) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(...slateMuted);
      doc.text(doc.splitTextToSize(extraMeta, 76), cols.desc, subY);
      subY += 3.5;
    }
    if (hasTax && lineTaxDesc) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7);
      doc.setTextColor(...slateMuted);
      doc.text(lineTaxDesc, cols.desc, subY);
    }

    doc.setFont('courier', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...slateDark);
    doc.text(String(it.qty), cols.qty + 10, y, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(unitText.slice(0, 15), cols.unit, y);

    doc.setFont('courier', 'normal');
    doc.setFontSize(8);
    doc.text(money(it.unitPrice), cols.price + 16, y, { align: 'right' });
    doc.setFont('courier', 'bold');
    doc.text(money(lineAmount), cols.amount, y, { align: 'right' });
    if (hasTax) {
      doc.setFont('courier', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(...slateMuted);
      doc.text(money(lineTaxAmount), cols.amount, y + 3.8, { align: 'right' });
    }

    y += rowHeight;
    if (i < items.length - 1) {
      doc.setDrawColor(226, 232, 240);
      doc.line(marginX, y - 1, pageWidth - marginX, y - 1);
    }
  }

  doc.setDrawColor(...brandBlue);
  doc.setLineWidth(0.35);
  doc.line(marginX, y, pageWidth - marginX, y);
  doc.setLineWidth(0.2);
  y += 5;

  // Payment Details & Totals
  ensureSpace(36);
  const payLeftW = contentWidth * 0.62;
  const totX = marginX + payLeftW + 6;
  const totW = contentWidth - payLeftW - 6;

  let yPay = y;
  yPay = drawLabelValue(marginX, yPay, payLeftW, 'Forma de pago:', getFormaPagoLabel(sale.paymentMethod, isQuote));
  yPay = drawLabelValue(marginX, yPay, payLeftW, 'Método de pago:', getMetodoPagoLabel(sale.saleType));
  yPay = drawLabelValue(marginX, yPay, payLeftW, 'Moneda:', currency, true);
  yPay = drawLabelValue(
    marginX,
    yPay,
    payLeftW,
    'Importe en letra:',
    numberToSpanishWords(sale.total, currency),
  );

  let yTot = y;
  const drawTotalRow = (label: string, val: string, bold = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(bold ? 9.5 : 8);
    doc.setTextColor(...(bold ? slateDark : slateText));
    doc.text(label, totX, yTot);
    doc.setFont('courier', bold ? 'bold' : 'normal');
    doc.text(val, totX + totW, yTot, { align: 'right' });
    yTot += bold ? 5 : 4;
  };

  drawTotalRow('Subtotal', money(sale.subtotal));
  if (sale.discount > 0) {
    drawTotalRow('Descuento', `-${money(sale.discount)}`);
  }
  drawTotalRow(`IVA ${hasTax ? `${storeTaxRate}%` : '0%'}`, money(sale.tax));
  doc.setDrawColor(...borderGray);
  doc.line(totX, yTot - 1.5, totX + totW, yTot - 1.5);
  yTot += 1.5;
  drawTotalRow('Total', money(sale.total), true);
  if (!isInvoiceDoc) {
    if (sale.downPayment > 0) drawTotalRow('Enganche / Anticipo', money(sale.downPayment));
    if (sale.amountPaid > 0 && sale.saleType === 'contado') drawTotalRow('Pagado', money(sale.amountPaid));
    if (sale.changeGiven > 0) drawTotalRow('Cambio', money(sale.changeGiven));
    if (sale.balanceDue > 0) drawTotalRow('Saldo pendiente', money(sale.balanceDue));
  }

  y = Math.max(yPay, yTot) + 4;
  doc.setDrawColor(...borderGray);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 4;

  // QR Code + Verification Chain + Notes
  ensureSpace(34);
  const qrSize = 26;
  if (qrDataUrl) {
    doc.addImage(qrDataUrl, 'PNG', marginX, y, qrSize, qrSize);
  } else {
    doc.setDrawColor(...borderGray);
    doc.rect(marginX, y, qrSize, qrSize);
  }
  doc.setFont('courier', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(...slateMuted);
  doc.text(`Folio: ${displayFolio}`, marginX + qrSize / 2, y + qrSize + 3.5, { align: 'center' });

  const infoX = marginX + qrSize + 5;
  const infoW = contentWidth - qrSize - 5;
  let yInfo = y + 2;

  if (!isInvoiceDoc && receivable) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...slateDark);
    doc.text('Plan de pagos acordado', infoX, yInfo);
    yInfo += 3.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...slateText);
    doc.text(
      `${receivable.installmentCount} pagos ${receivable.frequency}es de ${money(receivable.installmentAmount)} · 1er vencimiento: ${formatDateShort(receivable.nextDueDate)}`,
      infoX,
      yInfo,
    );
    yInfo += 4.5;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...slateText);
  doc.text('Resumen de verificación', infoX, yInfo);
  yInfo += 3.3;

  const verifyChain = `||NEXO_POS|${isQuote ? 'COT' : 'FAC'}|${displayFolio}|${emissionISO}|${store.rfc || 'SIN_RFC'}|${receptorRfc}|${roundMoney(sale.total).toFixed(2)}|${currency}||`;
  doc.setFont('courier', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(...slateMuted);
  const chainLines = doc.splitTextToSize(verifyChain, infoW);
  doc.text(chainLines, infoX, yInfo);
  yInfo += chainLines.length * 3.1 + 1.5;

  const docNotes = isInvoiceDoc && sale.invoiceNotes ? sale.invoiceNotes : sale.notes;
  if (docNotes) {
    yInfo = drawLabelValue(infoX, yInfo, infoW, 'Observaciones:', docNotes);
  }

  if (isQuote) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.2);
    doc.setTextColor(...slateMuted);
    const quoteLegal = doc.splitTextToSize(
      `Cotización válida por ${quoteValidityDays} ${quoteValidityDays === 1 ? 'día' : 'días'}. No representa una compra confirmada ni aparta mercancía hasta confirmar el pago.`,
      infoW,
    );
    doc.text(quoteLegal, infoX, yInfo);
  } else if (store.ticketFooter) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.2);
    doc.setTextColor(...slateMuted);
    doc.text(doc.splitTextToSize(store.ticketFooter, infoW), infoX, yInfo);
  }

  y = Math.max(y + qrSize + 8, yInfo + 6);
  ensureSpace(10);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...brandBlue);
  doc.text(
    isQuote
      ? 'Este documento es una cotización comercial informativa y no constituye un comprobante fiscal'
      : 'CFDI 4.0 · Archivo de prueba para configuraciones previas (sin timbrado PAC)',
    pageWidth / 2,
    y,
    { align: 'center' },
  );

  const pdfBlob = doc.output('blob');
  const prefix = isQuote ? 'Cotizacion' : 'Factura';
  const fileName = `${prefix}_${sanitizeFilenamePart(displayFolio)}.pdf`;
  return new File([pdfBlob], fileName, { type: 'application/pdf' });
}

export function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function shareDocumentFiles(
  files: File[],
  title: string,
): Promise<'shared' | 'cancelled' | 'downloaded_fallback'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const canShareFiles =
      typeof navigator.canShare === 'function' ? navigator.canShare({ files }) : false;
    if (canShareFiles) {
      try {
        await navigator.share({
          files,
          title,
        });
        return 'shared';
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return 'cancelled';
        }
        // Caer a descarga si la plataforma rechaza el share
      }
    }
  }

  for (let i = 0; i < files.length; i += 1) {
    if (i > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, 180));
    }
    downloadFile(files[i]);
  }
  return 'downloaded_fallback';
}
