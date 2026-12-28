import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, FileCode2, MessageCircle, Printer, X } from 'lucide-react';
import { Customer, Product, Receivable, Sale, SaleItem, StoreConfig } from '../types';
import { formatAttendedByName, formatDateShort, formatDateTime, formatMoney } from '../utils/format';
import { injectPrintPageStyle } from '../utils/code128';
import {
  buildTestCfdiXmlFile,
  downloadFile,
  generateLetterDocumentPdfFile,
  shareDocumentFiles,
} from '../utils/documentFiles';
import { Code128Barcode } from './Code128Barcode';
import { LetterDocumentView } from './LetterDocumentView';
import { useBackHandler } from '../hooks/useBackStack';

type TicketFormat = 'carta' | '80mm' | '58mm';
type ThermalFormat = '80mm' | '58mm';
type DocumentMode = 'ticket' | 'invoice' | 'quote';

interface TicketModalProps {
  store: StoreConfig;
  sale: Sale;
  items: SaleItem[];
  receivable?: Receivable;
  customer?: Customer | null;
  customerPhone?: string;
  products?: Product[];
  mode?: DocumentMode;
  onPrint?: () => void;
  onClose: () => void;
}

export function TicketModal({
  store,
  sale,
  items,
  receivable,
  customer,
  customerPhone,
  products,
  mode,
  onPrint,
  onClose,
}: TicketModalProps) {
  const isQuote = sale.saleType === 'cotizacion';
  const resolvedMode: DocumentMode = isQuote ? 'quote' : (mode ?? 'ticket');
  const isLetterLocked = resolvedMode === 'quote' || resolvedMode === 'invoice';
  const configuredTicketWidth: ThermalFormat = store.ticketWidth === '58mm' ? '58mm' : '80mm';
  const activeFormat: TicketFormat = isLetterLocked ? 'carta' : configuredTicketWidth;

  const [busyAction, setBusyAction] = useState<'share' | 'pdf' | 'xml' | null>(null);
  const [actionNotice, setActionNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  useBackHandler(
    () => {
      onClose();
      return true;
    },
    30,
    true,
    'modal:ticket',
  );

  useEffect(() => {
    document.body.classList.add('nexo-modal-printing');
    return () => {
      document.body.classList.remove('nexo-modal-printing');
      injectPrintPageStyle('letter portrait', '10mm');
    };
  }, []);

  useEffect(() => {
    if (activeFormat === '58mm') injectPrintPageStyle('58mm auto', '1mm');
    else if (activeFormat === '80mm') injectPrintPageStyle('80mm auto', '2mm');
    else injectPrintPageStyle('letter portrait', '10mm');
  }, [activeFormat]);

  const handlePrint = () => {
    if (activeFormat === '58mm') injectPrintPageStyle('58mm auto', '1mm');
    else if (activeFormat === '80mm') injectPrintPageStyle('80mm auto', '2mm');
    else injectPrintPageStyle('letter portrait', '10mm');
    onPrint?.();
    window.print();
  };

  const docContext = {
    store,
    sale,
    items,
    receivable,
    customer,
    customerPhone,
    products,
  };

  const handleDownloadPdf = async () => {
    if (resolvedMode === 'ticket') return;
    setActionNotice(null);
    setBusyAction('pdf');
    try {
      const pdfFile = await generateLetterDocumentPdfFile(
        docContext,
        resolvedMode === 'quote' ? 'quote' : 'invoice',
      );
      downloadFile(pdfFile);
    } catch {
      setActionNotice({ kind: 'error', text: 'No se pudo generar el archivo PDF.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadXml = () => {
    if (resolvedMode !== 'invoice') return;
    setActionNotice(null);
    setBusyAction('xml');
    try {
      const xmlFile = buildTestCfdiXmlFile(docContext);
      downloadFile(xmlFile);
    } catch {
      setActionNotice({ kind: 'error', text: 'No se pudo generar el archivo XML de prueba.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleShareWhatsAppFiles = async () => {
    if (resolvedMode === 'ticket') return;
    setActionNotice(null);
    setBusyAction('share');
    try {
      const letterMode = resolvedMode === 'quote' ? 'quote' : 'invoice';
      const pdfFile = await generateLetterDocumentPdfFile(docContext, letterMode);
      const files: File[] =
        resolvedMode === 'invoice'
          ? [pdfFile, buildTestCfdiXmlFile(docContext)]
          : [pdfFile];
      const title =
        resolvedMode === 'quote'
          ? `Cotización ${sale.folio} - ${store.name}`
          : `Factura ${sale.invoiceFolio || sale.folio} - ${store.name}`;

      const outcome = await shareDocumentFiles(files, title);
      if (outcome === 'downloaded_fallback') {
        setActionNotice({
          kind: 'info',
          text:
            resolvedMode === 'invoice'
              ? 'Tu navegador descargó el PDF y el XML de prueba en este dispositivo para que puedas adjuntarlos manualmente en WhatsApp.'
              : 'Tu navegador descargó el PDF de la cotización en este dispositivo para que puedas adjuntarlo manualmente en WhatsApp.',
        });
      }
    } catch {
      setActionNotice({ kind: 'error', text: 'No se pudieron preparar los archivos para compartir.' });
    } finally {
      setBusyAction(null);
    }
  };

  const money = (v: number) => formatMoney(v, store.currency);
  const typeLabel =
    sale.saleType === 'contado'
      ? 'VENTA DE CONTADO'
      : sale.saleType === 'credito'
      ? 'VENTA A CRÉDITO'
      : sale.saleType === 'apartado'
      ? 'COMPROBANTE DE APARTADO'
      : 'COTIZACIÓN';

  const modalWidthClass =
    activeFormat === '58mm' ? 'max-w-[280px]' : activeFormat === '80mm' ? 'max-w-sm' : 'max-w-4xl';
  const printClass =
    activeFormat === '58mm'
      ? 'ticket-print-58mm'
      : activeFormat === '80mm'
      ? 'ticket-print-80mm'
      : 'ticket-print-carta';

  const modalTitle =
    resolvedMode === 'quote'
      ? `Cotización ${sale.folio}`
      : resolvedMode === 'invoice'
      ? `Factura ${sale.invoiceFolio || sale.folio}`
      : `Ticket de compra ${sale.folio}`;

  const modalContent = (
    <div className="nexo-print-portal print-surface-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className={`print-surface-card bg-white rounded-2xl border border-slate-200 w-full ${modalWidthClass} overflow-hidden flex flex-col max-h-[92vh] transition-[max-width]`}>
        <div className="no-print flex items-center justify-between px-4 py-3 border-b border-slate-200 gap-2">
          <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 truncate">
            {modalTitle}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          className={`print-surface-scroll overflow-y-auto bg-white ${
            activeFormat === 'carta'
              ? 'px-5 sm:px-8 py-5 sm:py-7'
              : `px-5 py-4 font-mono text-slate-800 space-y-3 ${activeFormat === '58mm' ? 'text-[10.5px]' : 'text-xs'}`
          }`}
        >
          {activeFormat === 'carta' ? (
            <LetterDocumentView
              store={store}
              sale={sale}
              items={items}
              receivable={receivable}
              customer={customer}
              customerPhone={customerPhone}
              products={products}
            />
          ) : (
            <div className={`${printClass} space-y-3`}>
              <div className="text-center border-b border-dashed border-slate-300 pb-3">
                <div className={`font-sans font-bold text-slate-900 ${activeFormat === '58mm' ? 'text-sm' : 'text-base'}`}>
                  {store.name}
                </div>
                {sale.branchName && (
                  <div className="text-[10.5px] font-semibold text-slate-700 mt-0.5">
                    Sucursal: {sale.branchName}
                  </div>
                )}
                {store.address && <div className="text-[10.5px] text-slate-600 mt-0.5">{store.address}</div>}
                {store.phone && <div className="text-[10.5px] text-slate-600">Tel: {store.phone}</div>}
                <div className="mt-2 font-semibold text-slate-900">{typeLabel}</div>
                <div className="text-[10.5px] text-slate-600">Folio: {sale.folio}</div>
                <div className="text-[10.5px] text-slate-600">{formatDateTime(sale.createdAt)}</div>
              </div>

              <div className="border-b border-dashed border-slate-300 pb-2.5 space-y-0.5 text-[10.5px]">
                <div>Cliente: {sale.customerName}</div>
                <div>Atendió: {formatAttendedByName(sale.userName)}</div>
                <div>Método: {sale.paymentMethod}</div>
              </div>

              <div className="border-b border-dashed border-slate-300 pb-3 space-y-2">
                {items.map((it, idx) => (
                  <div key={idx} className="flex justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{it.productName}</div>
                      <div className="text-[10px] text-slate-500">
                        {it.qty} × {money(it.unitPrice)}
                        {it.variant ? ` · ${it.variant}` : ''}
                        {it.serialNumber ? ` · S/N: ${it.serialNumber}` : ''}
                      </div>
                    </div>
                    <div className="tabular-nums shrink-0">{money(it.total)}</div>
                  </div>
                ))}
              </div>

              <div className="space-y-1 text-[10.5px] tabular-nums">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>{money(sale.subtotal)}</span>
                </div>
                {sale.discount > 0 && (
                  <div className="flex justify-between text-[#0D6E62]">
                    <span>Descuento</span>
                    <span>-{money(sale.discount)}</span>
                  </div>
                )}
                {sale.tax > 0 && (
                  <div className="flex justify-between">
                    <span>Impuestos (IVA/IEPS)</span>
                    <span>{money(sale.tax)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-sm text-slate-900 pt-1.5 border-t border-slate-200">
                  <span>TOTAL</span>
                  <span>{money(sale.total)}</span>
                </div>
                {sale.downPayment > 0 && (
                  <div className="flex justify-between">
                    <span>Enganche / Anticipo</span>
                    <span>{money(sale.downPayment)}</span>
                  </div>
                )}
                {sale.amountPaid > 0 && sale.saleType === 'contado' && (
                  <div className="flex justify-between">
                    <span>Pagado</span>
                    <span>{money(sale.amountPaid)}</span>
                  </div>
                )}
                {sale.changeGiven > 0 && (
                  <div className="flex justify-between">
                    <span>Cambio</span>
                    <span>{money(sale.changeGiven)}</span>
                  </div>
                )}
                {sale.balanceDue > 0 && (
                  <div className="flex justify-between font-semibold text-[#B45309]">
                    <span>Saldo pendiente</span>
                    <span>{money(sale.balanceDue)}</span>
                  </div>
                )}
                {((sale.pointsRedeemed ?? 0) > 0 || (sale.pointsEarned ?? 0) > 0) && (
                  <div className="pt-1.5 mt-1 border-t border-dashed border-slate-200 space-y-0.5 text-[10px] text-[#0D6E62]">
                    {(sale.pointsRedeemed ?? 0) > 0 && (
                      <div className="flex justify-between">
                        <span>Puntos canjeados</span>
                        <span>-{sale.pointsRedeemed} pts (-{money(sale.pointsRedeemed ?? 0)})</span>
                      </div>
                    )}
                    {(sale.pointsEarned ?? 0) > 0 && (
                      <div className="flex justify-between">
                        <span>Puntos ganados</span>
                        <span>+{sale.pointsEarned} pts</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {receivable && (
                <div className="border-t border-dashed border-slate-300 pt-2.5 text-[10.5px] space-y-0.5">
                  <div className="font-semibold">Plan de pagos</div>
                  <div>
                    {receivable.installmentCount} pagos {receivable.frequency}es de {money(receivable.installmentAmount)}
                  </div>
                  {receivable.interestRate > 0 && <div>Interés aplicado: {receivable.interestRate}%</div>}
                  <div>Primer vencimiento: {formatDateShort(receivable.nextDueDate)}</div>
                </div>
              )}

              <div className="pt-2 border-t border-dashed border-slate-300 flex flex-col items-center gap-1">
                <div className="w-full max-w-[180px]">
                  <Code128Barcode value={sale.folio} height={activeFormat === '58mm' ? 26 : 32} />
                </div>
                <div className="text-[9.5px] text-slate-500 tracking-wider">{sale.folio}</div>
              </div>

              {store.ticketFooter && (
                <div className="text-center text-[10px] text-slate-500 pt-1">
                  {store.ticketFooter}
                </div>
              )}
            </div>
          )}
        </div>

        {actionNotice && (
          <div
            className={`no-print px-4 py-2 text-[11px] border-t flex items-center justify-between gap-2 ${
              actionNotice.kind === 'error'
                ? 'bg-red-50 text-[#B91C1C] border-red-200'
                : 'bg-[#E6F4F2] text-[#0D6E62] border-[#0D6E62]/20'
            }`}
          >
            <span>{actionNotice.text}</span>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              className="text-slate-500 hover:text-slate-900 cursor-pointer shrink-0"
              aria-label="Cerrar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="no-print px-4 py-3 border-t border-slate-200 flex flex-wrap gap-2 bg-slate-50">
          <button
            type="button"
            onClick={handlePrint}
            className="flex-1 min-h-[42px] flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg px-3 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-4 h-4 shrink-0" />
            <span>
              {activeFormat === 'carta'
                ? isQuote
                  ? 'Imprimir Cotización'
                  : 'Imprimir Factura'
                : `Imprimir Ticket (${activeFormat === '58mm' ? '58 mm' : '80 mm'})`}
            </span>
          </button>

          {resolvedMode !== 'ticket' && (
            <>
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={busyAction !== null}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold rounded-lg px-3 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                title="Descargar PDF"
              >
                <Download className="w-4 h-4 text-[#0D6E62] shrink-0" />
                <span>{busyAction === 'pdf' ? 'Generando...' : 'PDF'}</span>
              </button>

              {resolvedMode === 'invoice' && (
                <button
                  type="button"
                  onClick={handleDownloadXml}
                  disabled={busyAction !== null}
                  className="min-h-[42px] inline-flex items-center justify-center gap-1.5 border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold rounded-lg px-3 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                  title="Descargar XML CFDI 4.0 de prueba"
                >
                  <FileCode2 className="w-4 h-4 text-[#2E68B2] shrink-0" />
                  <span>XML</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleShareWhatsAppFiles}
                disabled={busyAction !== null}
                className="flex-1 min-h-[42px] flex items-center justify-center gap-2 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg px-3 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>
                  {busyAction === 'share'
                    ? 'Preparando...'
                    : resolvedMode === 'invoice'
                      ? 'Enviar PDF + XML por WhatsApp'
                      : 'Enviar PDF por WhatsApp'}
                </span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
