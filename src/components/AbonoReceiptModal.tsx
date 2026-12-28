import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { MessageCircle, Printer, X } from 'lucide-react';
import { StoreConfig } from '../types';
import { MultiPaymentReceiptResult } from '../services/posStore';
import {
  formatAttendedByName,
  formatDateShort,
  formatDateTime,
  formatMoney,
  whatsappUrl,
} from '../utils/format';
import { injectPrintPageStyle } from '../utils/code128';
import { Code128Barcode } from './Code128Barcode';
import { useBackHandler } from '../hooks/useBackStack';

type ReceiptFormat = '58mm' | '80mm' | 'carta';

interface AbonoReceiptModalProps {
  store: StoreConfig;
  receipt: MultiPaymentReceiptResult;
  branchName?: string;
  onClose: () => void;
}

const METHOD_LABELS: Record<MultiPaymentReceiptResult['method'], string> = {
  efectivo: 'Efectivo',
  tarjeta: 'Tarjeta',
  transferencia: 'Transferencia',
};

export function AbonoReceiptModal({
  store,
  receipt,
  branchName,
  onClose,
}: AbonoReceiptModalProps) {
  const defaultFormat: ReceiptFormat = store.ticketWidth === '58mm' ? '58mm' : '80mm';
  const [format, setFormat] = useState<ReceiptFormat>(defaultFormat);

  useBackHandler(
    () => {
      onClose();
      return true;
    },
    30,
    true,
    'modal:abono-receipt',
  );

  useEffect(() => {
    document.body.classList.add('nexo-modal-printing');
    return () => {
      document.body.classList.remove('nexo-modal-printing');
      injectPrintPageStyle('letter portrait', '10mm');
    };
  }, []);

  useEffect(() => {
    if (format === '58mm') injectPrintPageStyle('58mm auto', '1mm');
    else if (format === '80mm') injectPrintPageStyle('80mm auto', '2mm');
    else injectPrintPageStyle('letter portrait', '10mm');
  }, [format]);

  const money = (v: number) => formatMoney(v, store.currency);

  const handlePrint = () => {
    if (format === '58mm') injectPrintPageStyle('58mm auto', '1mm');
    else if (format === '80mm') injectPrintPageStyle('80mm auto', '2mm');
    else injectPrintPageStyle('letter portrait', '10mm');
    window.print();
  };

  const whatsappText = (() => {
    const lines = [
      `COMPROBANTE DE ABONO · ${store.name}`,
      `Recibo: ${receipt.receiptFolio}`,
      `Fecha: ${formatDateTime(receipt.createdAtIso)}`,
      `Cliente: ${receipt.customerName}`,
      `Método: ${METHOD_LABELS[receipt.method]}${receipt.reference ? ` (Ref: ${receipt.reference})` : ''}`,
      '',
      'Aplicación del pago:',
      ...receipt.allocations.map(
        (a) =>
          `• ${a.folio}: ${money(a.amountApplied)} (queda ${money(a.newBalance)}${a.settled ? ' - LIQUIDADO' : ''})`,
      ),
      '',
      `Total abonado: ${money(receipt.totalApplied)}`,
      ...(receipt.method === 'efectivo' && receipt.changeGiven > 0
        ? [`Recibido: ${money(receipt.cashReceived)}`, `Cambio: ${money(receipt.changeGiven)}`]
        : []),
      `Nuevo saldo total: ${money(receipt.newCustomerBalance)}`,
      '',
      '¡Gracias por su pago!',
    ];
    return lines.join('\n');
  })();

  const modalWidthClass =
    format === '58mm' ? 'max-w-[300px]' : format === '80mm' ? 'max-w-sm' : 'max-w-2xl';
  const printClass =
    format === '58mm'
      ? 'ticket-print-58mm'
      : format === '80mm'
        ? 'ticket-print-80mm'
        : 'ticket-print-carta';

  const modalContent = (
    <div className="nexo-print-portal print-surface-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div
        className={`print-surface-card bg-white rounded-2xl border border-slate-200 w-full ${modalWidthClass} overflow-hidden flex flex-col max-h-[92vh] transition-[max-width]`}
      >
        {/* Header (no print) */}
        <div className="no-print flex items-center justify-between px-4 py-3 border-b border-slate-200 gap-2">
          <div className="min-w-0">
            <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 truncate">
              Ticket de abono · {receipt.receiptFolio}
            </h3>
            <p className="text-[11px] text-[#0D6E62] font-medium">
              Abono registrado correctamente
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex items-center p-0.5 bg-slate-100 rounded-lg text-[10.5px] font-semibold">
              {(['58mm', '80mm', 'carta'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFormat(fmt)}
                  className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                    format === fmt
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {fmt === 'carta' ? 'Carta' : fmt}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              aria-label="Cerrar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable receipt body (always white for clean thermal/letter print) */}
        <div
          className={`print-surface-scroll overflow-y-auto bg-white ${
            format === 'carta'
              ? 'px-6 sm:px-8 py-6 text-xs text-slate-800'
              : `px-5 py-4 font-mono text-slate-800 ${format === '58mm' ? 'text-[10px]' : 'text-xs'}`
          }`}
        >
          <div className={`${printClass} space-y-3`}>
            {/* Store header */}
            <div className="text-center border-b border-dashed border-slate-300 pb-3">
              <div
                className={`font-sans font-bold text-slate-900 ${
                  format === '58mm' ? 'text-sm' : format === 'carta' ? 'text-lg' : 'text-base'
                }`}
              >
                {store.name}
              </div>
              {branchName && (
                <div className="text-[10.5px] font-semibold text-slate-700 mt-0.5">
                  Sucursal: {branchName}
                </div>
              )}
              {store.address && <div className="text-[10.5px] text-slate-600 mt-0.5">{store.address}</div>}
              {store.phone && <div className="text-[10.5px] text-slate-600">Tel: {store.phone}</div>}
              {store.rfc && <div className="text-[10.5px] text-slate-600">RFC: {store.rfc}</div>}
              <div className="mt-2 font-sans font-bold tracking-wide text-slate-900">
                COMPROBANTE DE ABONO
              </div>
              <div className="text-[10.5px] text-slate-600">Recibo: {receipt.receiptFolio}</div>
              <div className="text-[10.5px] text-slate-600">{formatDateTime(receipt.createdAtIso)}</div>
            </div>

            {/* Customer & payment metadata */}
            <div
              className={`border-b border-dashed border-slate-300 pb-2.5 ${
                format === 'carta' ? 'grid grid-cols-2 gap-2 text-xs' : 'space-y-0.5 text-[10.5px]'
              }`}
            >
              <div>
                <span className="text-slate-500">Cliente: </span>
                <span className="font-semibold text-slate-900">{receipt.customerName}</span>
              </div>
              {receipt.customerPhone && (
                <div>
                  <span className="text-slate-500">Tel: </span>
                  <span>{receipt.customerPhone}</span>
                </div>
              )}
              <div>
                <span className="text-slate-500">Atendió: </span>
                <span>{formatAttendedByName(receipt.cashierName)}</span>
              </div>
              <div>
                <span className="text-slate-500">Método: </span>
                <span className="font-semibold">{METHOD_LABELS[receipt.method]}</span>
              </div>
              {receipt.reference && (
                <div className={format === 'carta' ? 'col-span-2' : ''}>
                  <span className="text-slate-500">Referencia: </span>
                  <span className="font-mono">{receipt.reference}</span>
                </div>
              )}
              {receipt.notes && (
                <div className={format === 'carta' ? 'col-span-2' : ''}>
                  <span className="text-slate-500">Nota: </span>
                  <span>{receipt.notes}</span>
                </div>
              )}
            </div>

            {/* Allocations breakdown */}
            <div className="border-b border-dashed border-slate-300 pb-3 space-y-2">
              <div className="font-sans text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Tickets abonados ({receipt.allocations.length})
              </div>
              {format === 'carta' ? (
                <table className="w-full text-xs border border-slate-200 rounded-lg overflow-hidden">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Folio</th>
                      <th className="text-right px-3 py-2 font-semibold">Saldo ant.</th>
                      <th className="text-right px-3 py-2 font-semibold">Abono</th>
                      <th className="text-right px-3 py-2 font-semibold">Queda</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {receipt.allocations.map((a) => (
                      <tr key={a.receivableId}>
                        <td className="px-3 py-2 font-sans">
                          <span className="font-mono font-semibold text-slate-900">{a.folio}</span>
                          {a.settled && (
                            <span className="ml-2 inline-block px-1.5 py-0.5 text-[9.5px] font-bold rounded bg-[#E6F4F2] text-[#0D6E62]">
                              LIQUIDADO
                            </span>
                          )}
                          {a.lateFeeAdded > 0 && (
                            <div className="text-[10px] text-[#B91C1C]">
                              Incluye mora: {money(a.lateFeeAdded)}
                            </div>
                          )}
                          {!a.settled && (
                            <div className="text-[10px] text-slate-500">
                              Próx. vence: {formatDateShort(a.nextDueDate)}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-600">{money(a.previousBalance)}</td>
                        <td className="px-3 py-2 text-right font-bold text-[#0D6E62]">{money(a.amountApplied)}</td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-900">{money(a.newBalance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="space-y-2">
                  {receipt.allocations.map((a) => (
                    <div key={a.receivableId} className="space-y-0.5">
                      <div className="flex justify-between gap-2 font-semibold text-slate-900">
                        <span>
                          {a.folio}
                          {a.settled ? ' [LIQ.]' : ''}
                        </span>
                        <span className="tabular-nums">{money(a.amountApplied)}</span>
                      </div>
                      <div className="flex justify-between text-[10px] text-slate-500 tabular-nums">
                        <span>Ant: {money(a.previousBalance)}</span>
                        <span>Queda: {money(a.newBalance)}</span>
                      </div>
                      {a.lateFeeAdded > 0 && (
                        <div className="text-[9.5px] text-slate-600">
                          Incluye mora: {money(a.lateFeeAdded)}
                        </div>
                      )}
                      {!a.settled && (
                        <div className="text-[9.5px] text-slate-500">
                          Próx. vence: {formatDateShort(a.nextDueDate)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Totals */}
            <div className="space-y-1 tabular-nums text-[10.5px]">
              {receipt.totalLateFee > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Mora incluida</span>
                  <span>{money(receipt.totalLateFee)}</span>
                </div>
              )}
              <div className="flex justify-between font-sans font-bold text-sm text-slate-900 pt-1">
                <span>TOTAL ABONADO</span>
                <span className="font-mono">{money(receipt.totalApplied)}</span>
              </div>
              {receipt.method === 'efectivo' && (
                <>
                  <div className="flex justify-between text-slate-700">
                    <span>Efectivo recibido</span>
                    <span>{money(receipt.cashReceived)}</span>
                  </div>
                  <div className="flex justify-between font-semibold text-[#0D6E62]">
                    <span>Cambio entregado</span>
                    <span>{money(receipt.changeGiven)}</span>
                  </div>
                </>
              )}
              <div className="pt-1.5 mt-1 border-t border-dashed border-slate-200 space-y-0.5">
                <div className="flex justify-between text-slate-500">
                  <span>Saldo anterior total</span>
                  <span>{money(receipt.previousCustomerBalance)}</span>
                </div>
                <div className="flex justify-between font-bold text-slate-900">
                  <span>Nuevo saldo total</span>
                  <span>{money(receipt.newCustomerBalance)}</span>
                </div>
              </div>
            </div>

            {/* Barcode */}
            <div className="pt-2 border-t border-dashed border-slate-300 flex flex-col items-center gap-1">
              <div className="w-full max-w-[180px]">
                <Code128Barcode value={receipt.receiptFolio} height={format === '58mm' ? 24 : 30} />
              </div>
              <div className="text-[9.5px] text-slate-500 tracking-wider">{receipt.receiptFolio}</div>
            </div>

            <div className="text-center text-[10px] text-slate-500 pt-1 space-y-0.5">
              <div>¡Gracias por su pago!</div>
              {store.ticketFooter && <div>{store.ticketFooter}</div>}
            </div>
          </div>
        </div>

        {/* Actions (no print) */}
        <div className="no-print px-4 py-3 border-t border-slate-200 flex flex-wrap gap-2 bg-slate-50">
          <button
            type="button"
            onClick={handlePrint}
            className="flex-1 min-h-[42px] flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg px-3 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-4 h-4 shrink-0" />
            <span>Imprimir ({format === 'carta' ? 'Carta' : format})</span>
          </button>
          <a
            href={whatsappUrl(receipt.customerPhone, whatsappText)}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-h-[42px] flex items-center justify-center gap-2 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg px-3 transition-colors whitespace-nowrap"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            <span>Enviar por WhatsApp</span>
          </a>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer"
          >
            Listo
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
