import React, { useEffect, useMemo, useState } from 'react';
import { useBackTabState } from '../../hooks/useBackStack';
import {
  CheckCircle2,
  Download,
  FileCheck2,
  FileText,
  Pencil,
  Printer,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  Customer,
  Receivable,
  Sale,
  SaleItem,
  StoreSnapshot,
} from '../../types';
import {
  addDaysISO,
  exportExcel,
  formatDateShort,
  formatDateTime,
  formatMoney,
  todayISO,
  toTimestampMs,
} from '../../utils/format';
import { lookupMexicoPostalCode, PostalCodeLookupResult } from '../../utils/mexicoPostalCode';
import { SAT_CFDI_USES, SAT_TAX_REGIMES } from '../../utils/satCatalogs';
import { fetchSalesHistory, formatInvoiceFolio, getSaleItems, issueSaleInvoice, logAuditEvent } from '../../services/posStore';
import { TicketModal } from '../TicketModal';

interface InvoicingViewProps {
  storeId: string;
  data: StoreSnapshot;
  onReload: () => Promise<void>;
  canIssueInvoices: boolean;
  readOnly?: boolean;
}

type InvoiceFilterTab = 'por_facturar' | 'emitidas' | 'todas';

interface InvoiceModalState {
  sale: Sale;
  customerId: string;
  invoiceFolio: string;
  rfc: string;
  fiscalName: string;
  taxRegime: string;
  cfdiUse: string;
  postalCode: string;
  address: string;
  notes: string;
  saveToCustomer: boolean;
}

export function InvoicingView({
  storeId,
  data,
  onReload,
  canIssueInvoices,
  readOnly = false,
}: InvoicingViewProps) {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useBackTabState<InvoiceFilterTab>('por_facturar', 10);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [visibleCount, setVisibleCount] = useState(30);
  const [extraSales, setExtraSales] = useState<Sale[] | null>(null);
  const [salesFetchLimit, setSalesFetchLimit] = useState(150);
  const [loadingMore, setLoadingMore] = useState(false);

  const [busy, setBusy] = useState(false);
  const [loadingDocId, setLoadingDocId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const [modal, setModal] = useState<InvoiceModalState | null>(null);
  const [modalError, setModalError] = useState('');
  const [cpLookup, setCpLookup] = useState<PostalCodeLookupResult | null>(null);
  const [cpLoading, setCpLoading] = useState(false);
  const [selectedColony, setSelectedColony] = useState('');

  const [documentModal, setDocumentModal] = useState<{
    sale: Sale;
    items: SaleItem[];
    receivable?: Receivable;
    customer?: Customer | null;
    mode: 'invoice' | 'ticket';
  } | null>(null);

  const currency = data.store?.currency ?? 'MXN';
  const money = (v: number) => formatMoney(v, currency);
  const nextAutoFolio = formatInvoiceFolio(data.store?.invoiceSeries, data.store?.invoiceNextFolio);

  const allSales = extraSales ?? data.sales;
  const mayHaveMoreInCloud = allSales.length >= salesFetchLimit;

  // Solo ventas reales vigentes (no cotizaciones, no canceladas)
  const invoiceableSales = useMemo(
    () => allSales.filter((s) => s.saleType !== 'cotizacion' && s.status !== 'cancelada'),
    [allSales],
  );

  const receivablesBySaleId = useMemo(() => {
    const map = new Map<string, Receivable>();
    for (const r of data.receivables) {
      if (r.saleId) map.set(r.saleId, r);
    }
    return map;
  }, [data.receivables]);

  const getSalePendingBalance = (sale: Sale): number => {
    if (sale.saleType !== 'credito' && sale.saleType !== 'apartado') return 0;
    const rec = receivablesBySaleId.get(sale.id);
    if (rec) {
      return rec.status === 'liquidada' ? 0 : Math.max(0, Number(rec.balanceDue) || 0);
    }
    return Math.max(0, Number(sale.balanceDue) || 0);
  };

  const isSaleSettledForInvoice = (sale: Sale): boolean => {
    if (sale.saleType !== 'credito' && sale.saleType !== 'apartado') return true;
    return getSalePendingBalance(sale) <= 0.01;
  };

  const stats = useMemo(() => {
    const pending = invoiceableSales.filter(
      (s) => s.invoiceStatus !== 'emitida' && isSaleSettledForInvoice(s),
    );
    const issued = invoiceableSales.filter((s) => s.invoiceStatus === 'emitida');
    return {
      pendingCount: pending.length,
      pendingTotal: pending.reduce((acc, s) => acc + s.total, 0),
      issuedCount: issued.length,
      issuedTotal: issued.reduce((acc, s) => acc + s.total, 0),
      issuedTax: issued.reduce((acc, s) => acc + (s.tax || 0), 0),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceableSales, receivablesBySaleId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : 0;
    const toMs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : 0;
    return invoiceableSales.filter((s) => {
      if (tab === 'por_facturar' && s.invoiceStatus === 'emitida') return false;
      if (tab === 'emitidas' && s.invoiceStatus !== 'emitida') return false;
      if (fromMs || toMs) {
        const ts = toTimestampMs(s.createdAt);
        if (fromMs && ts < fromMs) return false;
        if (toMs && ts > toMs) return false;
      }
      if (!q) return true;
      return (
        s.folio.toLowerCase().includes(q) ||
        (s.invoiceFolio ?? '').toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        (s.invoiceFiscalName ?? '').toLowerCase().includes(q) ||
        (s.invoiceRfc ?? '').toLowerCase().includes(q) ||
        s.itemsSummary.toLowerCase().includes(q)
      );
    });
  }, [invoiceableSales, search, tab, dateFrom, dateTo]);

  const visibleSales = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);

  // Lookup CP en SEPOMEX cuando el usuario captura 5 dígitos
  useEffect(() => {
    if (!modal) {
      setCpLookup(null);
      setCpLoading(false);
      setSelectedColony('');
      return;
    }
    const cleanCp = modal.postalCode.replace(/\D/g, '').slice(0, 5);
    if (cleanCp.length !== 5) {
      setCpLookup(null);
      setCpLoading(false);
      setSelectedColony('');
      return;
    }
    const controller = new AbortController();
    setCpLoading(true);
    lookupMexicoPostalCode(cleanCp, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setCpLookup(res);
          setSelectedColony('');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setCpLoading(false);
        }
      });
    return () => controller.abort();
  }, [modal?.postalCode]);

  const applyDatePreset = (preset: 'todo' | 'hoy' | '7d' | '30d') => {
    const today = todayISO();
    setVisibleCount(30);
    if (preset === 'todo') {
      setDateFrom('');
      setDateTo('');
    } else if (preset === 'hoy') {
      setDateFrom(today);
      setDateTo(today);
    } else if (preset === '7d') {
      setDateFrom(addDaysISO(today, -6));
      setDateTo(today);
    } else {
      setDateFrom(addDaysISO(today, -29));
      setDateTo(today);
    }
  };

  const handleLoadMoreFromCloud = async () => {
    setLoadingMore(true);
    setFeedback(null);
    const nextLimit = salesFetchLimit + 150;
    try {
      const rows = await fetchSalesHistory(storeId, nextLimit);
      setExtraSales(rows);
      setSalesFetchLimit(nextLimit);
      setVisibleCount((prev) => prev + 30);
    } catch {
      setFeedback({ kind: 'error', text: 'No se pudo cargar más historial desde la nube.' });
    } finally {
      setLoadingMore(false);
    }
  };

  const handleExportExcel = () => {
    exportExcel(
      `nexo_pos_facturacion_${todayISO()}.xlsx`,
      [
        'TicketFolio',
        'FacturaFolio',
        'EstadoFacturacion',
        'FechaTicket',
        'FechaFactura',
        'ClienteTicket',
        'RazonSocial',
        'RFC',
        'RegimenFiscal',
        'UsoCFDI',
        'CodigoPostal',
        'DomicilioFiscal',
        'Subtotal',
        'Descuento',
        'IVA',
        'Total',
        'MetodoPago',
        'Sucursal',
        'FacturadoPor',
      ],
      filtered.map((s) => [
        s.folio,
        s.invoiceFolio ?? '',
        s.invoiceStatus === 'emitida' ? 'Emitida' : 'Sin facturar',
        formatDateTime(s.createdAt),
        s.invoicedAt ? formatDateTime(s.invoicedAt) : '',
        s.customerName,
        s.invoiceFiscalName ?? '',
        s.invoiceRfc ?? '',
        s.invoiceTaxRegime ?? '',
        s.invoiceCfdiUse ?? '',
        s.invoicePostalCode ?? '',
        s.invoiceAddress ?? '',
        s.subtotal,
        s.discount,
        s.tax,
        s.total,
        s.paymentMethod,
        s.branchName ?? '',
        s.invoicedBy ?? '',
      ]),
      'Facturación',
    );
  };

  const openDocumentModal = async (sale: Sale, mode: 'invoice' | 'ticket') => {
    setFeedback(null);
    setLoadingDocId(`${sale.id}_${mode}`);
    try {
      const items = await getSaleItems(storeId, sale.id);
      const receivable = data.receivables.find((r) => r.saleId === sale.id);
      const customer = sale.customerId
        ? data.customers.find((c) => c.id === sale.customerId) ?? null
        : null;
      setDocumentModal({
        sale,
        items,
        receivable,
        customer,
        mode,
      });
    } catch {
      setFeedback({ kind: 'error', text: 'No se pudieron cargar las partidas del documento.' });
    } finally {
      setLoadingDocId(null);
    }
  };

  const openIssueModal = (sale: Sale) => {
    if (sale.invoiceStatus !== 'emitida' && !isSaleSettledForInvoice(sale)) {
      const pendingBal = getSalePendingBalance(sale);
      setFeedback({
        kind: 'error',
        text: `No se puede facturar el ticket ${sale.folio} porque aún tiene saldo pendiente (${money(pendingBal)}). Liquida la deuda primero.`,
      });
      return;
    }
    const matchedCustomer = sale.customerId
      ? data.customers.find((c) => c.id === sale.customerId)
      : undefined;
    const defaultName =
      sale.invoiceFiscalName ||
      (matchedCustomer?.name && matchedCustomer.name !== 'Público en general'
        ? matchedCustomer.name
        : sale.customerName !== 'Público en general'
        ? sale.customerName
        : '');
    setModalError('');
    setModal({
      sale,
      customerId: matchedCustomer?.id ?? '',
      invoiceFolio: sale.invoiceFolio || nextAutoFolio,
      rfc: sale.invoiceRfc || matchedCustomer?.rfcOrId || '',
      fiscalName: defaultName,
      taxRegime:
        sale.invoiceTaxRegime ||
        matchedCustomer?.taxRegime ||
        '616 - Sin obligaciones fiscales',
      cfdiUse:
        sale.invoiceCfdiUse ||
        matchedCustomer?.cfdiUse ||
        'G03 - Gastos en general',
      postalCode: sale.invoicePostalCode || '',
      address: sale.invoiceAddress || matchedCustomer?.address || '',
      notes: sale.invoiceNotes || '',
      saveToCustomer: Boolean(matchedCustomer),
    });
  };

  const handleSelectCustomerInModal = (customerId: string) => {
    if (!modal) return;
    const cust = data.customers.find((c) => c.id === customerId);
    if (!cust) {
      setModal({ ...modal, customerId: '', saveToCustomer: false });
      return;
    }
    setModal({
      ...modal,
      customerId: cust.id,
      rfc: cust.rfcOrId || modal.rfc,
      fiscalName: cust.name !== 'Público en general' ? cust.name : modal.fiscalName,
      taxRegime: cust.taxRegime || modal.taxRegime,
      cfdiUse: cust.cfdiUse || modal.cfdiUse,
      address: cust.address || modal.address,
      saveToCustomer: true,
    });
  };

  const handleApplyPublicoGeneral = () => {
    if (!modal) return;
    setModal({
      ...modal,
      rfc: 'XAXX010101000',
      fiscalName: 'PÚBLICO EN GENERAL',
      taxRegime: '616 - Sin obligaciones fiscales',
      cfdiUse: 'S01 - Sin efectos fiscales',
      postalCode: modal.postalCode || data.store?.postalCode || '',
    });
  };

  const handleApplyColony = (colonyName: string) => {
    setSelectedColony(colonyName);
    if (!modal || !colonyName || !cpLookup) return;
    const parts = [
      `Col. ${colonyName}`,
      cpLookup.municipality,
      cpLookup.state,
      `C.P. ${cpLookup.postalCode}`,
    ].filter(Boolean);
    setModal({
      ...modal,
      address: parts.join(', '),
    });
  };

  const handleConfirmIssueInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modal) return;
    if (modal.sale.invoiceStatus !== 'emitida' && !isSaleSettledForInvoice(modal.sale)) {
      const pendingBal = getSalePendingBalance(modal.sale);
      setModalError(
        `Esta venta aún tiene saldo pendiente (${money(pendingBal)}). Solo se emiten facturas cuando la deuda está liquidada.`,
      );
      return;
    }
    const cleanRfc = modal.rfc.trim().toUpperCase();
    const cleanName = modal.fiscalName.trim();
    if (cleanRfc.length < 10) {
      setModalError('Ingresa un RFC válido (12 o 13 caracteres).');
      return;
    }
    if (!cleanName) {
      setModalError('Ingresa la razón social o nombre fiscal del receptor.');
      return;
    }

    setBusy(true);
    setModalError('');
    setFeedback(null);
    try {
      const selectedCustomer = modal.customerId
        ? data.customers.find((c) => c.id === modal.customerId)
        : undefined;
      const updatedSale = await issueSaleInvoice(storeId, {
        sale: modal.sale,
        customer: selectedCustomer,
        invoiceFolio: modal.invoiceFolio,
        fiscalName: cleanName,
        rfc: cleanRfc,
        taxRegime: modal.taxRegime,
        cfdiUse: modal.cfdiUse,
        postalCode: modal.postalCode,
        address: modal.address,
        notes: modal.notes,
        saveToCustomer: modal.saveToCustomer && Boolean(selectedCustomer),
      });

      if (extraSales) {
        setExtraSales((prev) =>
          prev ? prev.map((row) => (row.id === updatedSale.id ? updatedSale : row)) : prev,
        );
      }

      setModal(null);
      setFeedback({
        kind: 'ok',
        text: `Factura ${updatedSale.invoiceFolio} emitida para el ticket ${updatedSale.folio}.`,
      });
      await onReload();
      await openDocumentModal(updatedSale, 'invoice');
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : 'No se pudo emitir la factura. Intenta nuevamente.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI summary */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Tickets por facturar ({stats.pendingCount})</div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#B45309] tabular-nums">
            {money(stats.pendingTotal)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Facturas emitidas ({stats.issuedCount})</div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#0D6E62] tabular-nums">
            {money(stats.issuedTotal)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">IVA en facturas emitidas</div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {money(stats.issuedTax)}
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`text-xs border rounded-xl px-4 py-2.5 flex items-center justify-between gap-2 ${
            feedback.kind === 'error'
              ? 'text-[#B91C1C] bg-red-50 border-red-200'
              : 'text-[#0D6E62] bg-[#E6F4F2] border-[#0D6E62]/20'
          }`}
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {feedback.text}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row gap-3 lg:items-center">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setVisibleCount(30);
              }}
              placeholder="Buscar por folio de ticket, folio de factura, cliente, RFC o producto..."
              className="w-full min-h-[40px] pl-9 pr-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0D6E62]"
            />
          </div>
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
            {([
              ['por_facturar', `Por facturar (${stats.pendingCount})`],
              ['emitidas', `Emitidas (${stats.issuedCount})`],
              ['todas', 'Todos'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setTab(key);
                  setVisibleCount(30);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  tab === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">Desde</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setVisibleCount(30);
              }}
              className="min-h-[34px] border border-slate-200 rounded-lg px-2 text-xs bg-white"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">Hasta</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setVisibleCount(30);
              }}
              className="min-h-[34px] border border-slate-200 rounded-lg px-2 text-xs bg-white"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1 ml-auto">
            {([
              ['todo', 'Todo'],
              ['hoy', 'Hoy'],
              ['7d', '7 días'],
              ['30d', '30 días'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => applyDatePreset(key)}
                className="min-h-[32px] px-2.5 border border-slate-200 hover:bg-slate-50 rounded-lg text-[11px] font-medium text-slate-700 cursor-pointer"
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={filtered.length === 0}
              className="min-h-[32px] inline-flex items-center gap-1.5 px-3 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 rounded-lg text-[11px] font-semibold text-slate-700 cursor-pointer ml-1 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#0D6E62]" />
              <span>Exportar Excel</span>
            </button>
          </div>
        </div>
      </div>

      {/* Invoices / Tickets Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            No se encontraron tickets para facturación con los filtros seleccionados.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500">
                  <th className="text-left font-medium px-5 py-2.5">Ticket / Fecha</th>
                  <th className="text-left font-medium px-3 py-2.5">Cliente / Receptor</th>
                  <th className="text-left font-medium px-3 py-2.5">Pago</th>
                  <th className="text-left font-medium px-3 py-2.5">Facturación</th>
                  <th className="text-right font-medium px-3 py-2.5">Total / IVA</th>
                  <th className="text-right font-medium px-5 py-2.5">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleSales.map((s) => {
                  const isInvoiced = s.invoiceStatus === 'emitida';
                  const pendingBalance = getSalePendingBalance(s);
                  const isSettled = isSaleSettledForInvoice(s);
                  const customer = s.customerId
                    ? data.customers.find((c) => c.id === s.customerId)
                    : undefined;
                  const displayName = isInvoiced
                    ? s.invoiceFiscalName || s.customerName
                    : s.customerName;
                  const displayRfc = isInvoiced ? s.invoiceRfc : customer?.rfcOrId;

                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3 whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-slate-900">{s.folio}</div>
                        <div className="text-[11px] text-slate-500">
                          {formatDateShort(s.createdAt)}
                          {s.branchName ? ` · ${s.branchName}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-3 max-w-[280px]">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {displayName}
                        </div>
                        {displayRfc && (
                          <div className="font-mono text-[11px] text-slate-500 truncate">
                            RFC {displayRfc}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500 truncate">{s.itemsSummary}</div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-xs text-slate-600 capitalize">
                        <div>{s.saleType}</div>
                        <div className="text-[11px] text-slate-400">{s.paymentMethod}</div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-xs">
                        {isInvoiced ? (
                          <div>
                            <div className="font-semibold text-[#0D6E62]">
                              Emitida · <span className="font-mono">{s.invoiceFolio || 'FAC'}</span>
                            </div>
                            {s.invoicedAt && (
                              <div className="text-[11px] text-slate-500">
                                {formatDateShort(s.invoicedAt)}
                                {s.invoicedBy ? ` · ${s.invoicedBy}` : ''}
                              </div>
                            )}
                          </div>
                        ) : !isSettled ? (
                          <div>
                            <div className="font-medium text-slate-600">Pendiente de liquidar</div>
                            <div className="font-mono text-[11px] text-[#B45309] tabular-nums">
                              Saldo {money(pendingBalance)}
                            </div>
                          </div>
                        ) : (
                          <span className="font-medium text-[#B45309]">Sin facturar</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                          {money(s.total)}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                          IVA {money(s.tax || 0)}
                        </div>
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {isInvoiced ? (
                            <button
                              type="button"
                              onClick={() => openDocumentModal(s, 'invoice')}
                              disabled={loadingDocId === `${s.id}_invoice`}
                              className="min-h-[32px] px-2.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>{loadingDocId === `${s.id}_invoice` ? '...' : 'Ver Factura'}</span>
                            </button>
                          ) : !isSettled ? (
                            <span
                              className="min-h-[32px] px-2.5 inline-flex items-center text-[11px] font-medium text-slate-500 whitespace-nowrap"
                              title="Se habilitará al liquidar el saldo total en Cuentas por Cobrar"
                            >
                              Esperando pago
                            </span>
                          ) : (
                            !readOnly &&
                            canIssueInvoices && (
                              <button
                                type="button"
                                onClick={() => openIssueModal(s)}
                                className="min-h-[32px] px-3 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                              >
                                <FileCheck2 className="w-3.5 h-3.5" />
                                <span>Facturar</span>
                              </button>
                            )
                          )}
                          {isInvoiced && !readOnly && canIssueInvoices && (
                            <button
                              type="button"
                              onClick={() => openIssueModal(s)}
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                              title="Editar datos fiscales de la factura"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openDocumentModal(s, 'ticket')}
                            disabled={loadingDocId === `${s.id}_ticket`}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                            title="Ver ticket de compra"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {(filtered.length > visibleCount || mayHaveMoreInCloud) && (
          <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              Mostrando <strong className="font-mono text-slate-700">{visibleSales.length}</strong> de{' '}
              <strong className="font-mono text-slate-700">{filtered.length}</strong> tickets
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {filtered.length > visibleCount && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + 30)}
                  className="min-h-[34px] px-3.5 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-semibold rounded-lg cursor-pointer"
                >
                  Mostrar 30 más
                </button>
              )}
              {mayHaveMoreInCloud && (
                <button
                  type="button"
                  onClick={handleLoadMoreFromCloud}
                  disabled={loadingMore}
                  className="min-h-[34px] px-3.5 bg-[#0D6E62] hover:bg-[#0A584E] text-white font-semibold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {loadingMore ? 'Cargando...' : 'Cargar más historial'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Modal Emitir / Editar Factura */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 overflow-y-auto">
          <form
            onSubmit={handleConfirmIssueInvoice}
            className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full p-6 space-y-4 my-auto"
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {modal.sale.invoiceStatus === 'emitida'
                    ? `Actualizar factura ${modal.sale.invoiceFolio}`
                    : `Emitir factura · Ticket ${modal.sale.folio}`}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {formatDateTime(modal.sale.createdAt)} · Subtotal {money(modal.sale.subtotal)} · IVA{' '}
                  {money(modal.sale.tax)} · Total{' '}
                  <strong className="font-mono text-slate-900">{money(modal.sale.total)}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                {modalError}
              </div>
            )}

            {/* Quick Customer / Público en general selector */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Cargar datos desde cliente registrado
                </label>
                <select
                  value={modal.customerId}
                  onChange={(e) => handleSelectCustomerInModal(e.target.value)}
                  className="w-full min-h-[36px] border border-slate-200 rounded-lg px-2.5 text-xs bg-white text-slate-800"
                >
                  <option value="">-- Captura manual --</option>
                  {data.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.rfcOrId ? ` (${c.rfcOrId})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={handleApplyPublicoGeneral}
                  className="w-full min-h-[36px] inline-flex items-center justify-center gap-1.5 border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg px-3 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#0D6E62]" />
                  <span>Público en General (XAXX010101000)</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {modal.sale.invoiceStatus === 'emitida'
                    ? 'Folio de factura'
                    : 'Folio automático'}
                </label>
                <input
                  type="text"
                  value={modal.sale.invoiceStatus === 'emitida' ? modal.invoiceFolio : nextAutoFolio}
                  readOnly
                  disabled
                  className="w-full min-h-[38px] border border-slate-200 bg-slate-50 text-slate-600 rounded-lg px-3 font-mono text-xs cursor-not-allowed"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  {modal.sale.invoiceStatus === 'emitida'
                    ? 'Folio bloqueado.'
                    : 'Se asigna desde Configuración.'}
                </p>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  RFC del receptor *
                </label>
                <input
                  type="text"
                  value={modal.rfc}
                  onChange={(e) => setModal({ ...modal, rfc: e.target.value.toUpperCase() })}
                  placeholder="XAXX010101000"
                  maxLength={13}
                  className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 font-mono text-xs uppercase focus:outline-none focus:border-[#0D6E62]"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Razón social / Nombre fiscal *
              </label>
              <input
                type="text"
                value={modal.fiscalName}
                onChange={(e) => setModal({ ...modal, fiscalName: e.target.value })}
                placeholder="Nombre o razón social tal como aparece en la constancia fiscal"
                className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 text-xs focus:outline-none focus:border-[#0D6E62]"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Régimen fiscal
                </label>
                <select
                  value={modal.taxRegime}
                  onChange={(e) => setModal({ ...modal, taxRegime: e.target.value })}
                  className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs bg-white text-slate-800 focus:outline-none focus:border-[#0D6E62]"
                >
                  {!SAT_TAX_REGIMES.some((r) => r === modal.taxRegime) && modal.taxRegime && (
                    <option value={modal.taxRegime}>{modal.taxRegime}</option>
                  )}
                  {SAT_TAX_REGIMES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Uso de CFDI
                </label>
                <select
                  value={modal.cfdiUse}
                  onChange={(e) => setModal({ ...modal, cfdiUse: e.target.value })}
                  className="w-full min-h-[38px] border border-slate-200 rounded-lg px-2.5 text-xs bg-white text-slate-800 focus:outline-none focus:border-[#0D6E62]"
                >
                  {!SAT_CFDI_USES.some((u) => u === modal.cfdiUse) && modal.cfdiUse && (
                    <option value={modal.cfdiUse}>{modal.cfdiUse}</option>
                  )}
                  {SAT_CFDI_USES.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  C.P. fiscal (5 dígitos)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={modal.postalCode}
                  onChange={(e) =>
                    setModal({ ...modal, postalCode: e.target.value.replace(/\D/g, '').slice(0, 5) })
                  }
                  placeholder="Ej. 44100"
                  maxLength={5}
                  className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 font-mono text-xs focus:outline-none focus:border-[#0D6E62]"
                />
                {cpLoading && (
                  <p className="text-[10px] text-slate-500 mt-1">Buscando colonias...</p>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {cpLookup && cpLookup.colonies.length > 0
                    ? `Colonia (${cpLookup.municipality}, ${cpLookup.state})`
                    : 'Domicilio fiscal'}
                </label>
                {cpLookup && cpLookup.colonies.length > 0 && (
                  <select
                    value={selectedColony}
                    onChange={(e) => handleApplyColony(e.target.value)}
                    className="w-full min-h-[36px] border border-slate-200 rounded-lg px-2.5 text-xs bg-white text-slate-800 mb-2 focus:outline-none focus:border-[#0D6E62]"
                  >
                    <option value="">Elegir colonia para rellenar domicilio...</option>
                    {cpLookup.colonies.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name} ({c.settlementType})
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  value={modal.address}
                  onChange={(e) => setModal({ ...modal, address: e.target.value })}
                  placeholder="Calle, número, colonia, municipio, estado"
                  className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 text-xs focus:outline-none focus:border-[#0D6E62]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Observaciones de factura (opcional)
              </label>
              <input
                type="text"
                value={modal.notes}
                onChange={(e) => setModal({ ...modal, notes: e.target.value })}
                placeholder="Ej. Pedido / orden de compra / referencia fiscal"
                className="w-full min-h-[38px] border border-slate-200 rounded-lg px-3 text-xs focus:outline-none focus:border-[#0D6E62]"
              />
            </div>

            {modal.customerId && (
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={modal.saveToCustomer}
                  onChange={(e) => setModal({ ...modal, saveToCustomer: e.target.checked })}
                  className="w-4 h-4 rounded border-slate-300 text-[#0D6E62] focus:ring-[#0D6E62]"
                />
                <span>Guardar estos datos fiscales en la ficha del cliente para futuras facturas</span>
              </label>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setModal(null)}
                className="min-h-[38px] px-4 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[38px] px-5 bg-[#0D6E62] hover:bg-[#0A584E] text-white rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {busy
                  ? 'Generando factura...'
                  : modal.sale.invoiceStatus === 'emitida'
                  ? 'Actualizar y ver factura'
                  : 'Emitir y ver factura'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Document Print / WhatsApp Modal */}
      {documentModal && data.store && (
        <TicketModal
          store={data.store}
          sale={documentModal.sale}
          items={documentModal.items}
          receivable={documentModal.receivable}
          customer={documentModal.customer}
          customerPhone={documentModal.customer?.phone}
          products={data.products}
          mode={documentModal.mode}
          onPrint={() => {
            const action = documentModal.mode === 'invoice' ? 'reimprimir_factura' : 'reimprimir_ticket';
            const docLabel =
              documentModal.mode === 'invoice'
                ? documentModal.sale.invoiceFolio || `FAC-${documentModal.sale.folio}`
                : documentModal.sale.folio;
            void logAuditEvent(
              storeId,
              action,
              'sale',
              documentModal.sale.id,
              `Impresión de ${documentModal.mode === 'invoice' ? 'factura' : 'ticket'} ${docLabel} · ${documentModal.sale.invoiceFiscalName || documentModal.sale.customerName}`,
              {
                category: 'reimpresion',
                afterValue: `Total ${money(documentModal.sale.total)}`,
              },
            );
          }}
          onClose={() => setDocumentModal(null)}
        />
      )}
    </div>
  );
}
