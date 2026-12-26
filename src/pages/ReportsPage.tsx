import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Banknote,
  BarChart3,
  Calculator,
  Calendar,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Download,
  Eye,
  IndianRupee,
  Pencil,
  Receipt,
  RefreshCw,
  Smartphone,
  Split,
  Trash2,
  TrendingUp,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../store/authStore';
import { usePosStore } from '../store/posStore';
import { formatPaiseInr } from '../lib/pricing-tax-engine';
import { formatDateTimeDDMMYYYY } from '../lib/dateTimeFormat';
import { downloadCsvFile } from '../lib/csvDownload';
import type { OrderRecord, PaymentMode, SplitPaymentLeg } from '../data/seed';
import { ThermalPrintModal } from '../components/ThermalPrintModal';
import {
  buildReportCsv,
  calculateRevenueProjections,
  computeCustomRangeReport,
  computePeriodReport,
  type ReportPeriod,
} from '../lib/reportsCalculator';

const PERIOD_TABS: Array<{ id: ReportPeriod; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'quarterly', label: 'Quarterly' },
  { id: 'annually', label: 'Annually' },
];

const HOLD_DELETE_DURATION_MS = 1200;
const HOLD_DELETE_COOLDOWN_MS = 1000;
let lastHoldDeleteCompletedAt = 0;

const HoldToDeleteButton: React.FC<{
  orderId: string;
  label: string;
  onConfirmDelete: () => void;
}> = ({ orderId, label, onConfirmDelete }) => {
  const [progress, setProgress] = useState(0);
  const timerRef = useRef<number | null>(null);
  const startRef = useRef<number>(0);
  const firedForOrderRef = useRef<string | null>(null);

  const cancelHold = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setProgress(0);
  };

  useEffect(() => {
    firedForOrderRef.current = null;
    cancelHold();
    return cancelHold;
  }, [orderId]);

  const startHold = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (Date.now() - lastHoldDeleteCompletedAt < HOLD_DELETE_COOLDOWN_MS) return;
    if (firedForOrderRef.current === orderId) return;
    cancelHold();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported
    }
    startRef.current = Date.now();
    timerRef.current = window.setInterval(() => {
      const elapsed = Date.now() - startRef.current;
      const pct = Math.min(100, (elapsed / HOLD_DELETE_DURATION_MS) * 100);
      setProgress(pct);
      if (elapsed >= HOLD_DELETE_DURATION_MS) {
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        if (firedForOrderRef.current !== orderId) {
          firedForOrderRef.current = orderId;
          lastHoldDeleteCompletedAt = Date.now();
          setProgress(0);
          onConfirmDelete();
        }
      }
    }, 25);
  };

  const endHold = (e: React.PointerEvent<HTMLButtonElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    cancelHold();
  };

  return (
    <button
      type="button"
      onPointerDown={startHold}
      onPointerUp={endHold}
      onPointerLeave={endHold}
      onPointerCancel={endHold}
      onContextMenu={(e) => e.preventDefault()}
      title="Press and hold to delete bill"
      aria-label={label}
      className={`relative inline-flex touch-none select-none items-center gap-1 overflow-hidden rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold transition-colors ${
        progress >= 45 ? 'border-red-600 text-white' : 'text-red-600 hover:bg-red-50'
      }`}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 bg-red-600 transition-[width] duration-75 ease-linear"
        style={{ width: `${progress}%` }}
      />
      <Trash2 className="relative z-10 h-3.5 w-3.5" />
      <span className="relative z-10">
        {progress > 0 ? 'Deleting...' : 'Hold to Delete'}
      </span>
    </button>
  );
};

export const ReportsPage: React.FC = () => {
  const { rolePermissions } = useAuth();
  const isOwner = rolePermissions.role === 'owner';
  const {
    state,
    incrementKotReprint,
    deletePaidOrder,
    updatePaidOrderPaymentMode,
  } = usePosStore();
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [viewingOrder, setViewingOrder] = useState<OrderRecord | null>(null);
  const [editingPaymentOrder, setEditingPaymentOrder] = useState<OrderRecord | null>(null);
  const [editPaymentMode, setEditPaymentMode] = useState<PaymentMode>('upi');
  const [editSplitUpi, setEditSplitUpi] = useState<string>('');
  const [editSplitCard, setEditSplitCard] = useState<string>('');
  const [editSplitCash, setEditSplitCash] = useState<string>('');
  const [editPaymentError, setEditPaymentError] = useState<string | null>(null);

  const openEditPaymentModal = (order: OrderRecord) => {
    const mode = order.paymentMode || 'upi';
    setEditingPaymentOrder(order);
    setEditPaymentMode(mode);
    setEditPaymentError(null);
    if (mode === 'split' && order.splitPayments && order.splitPayments.length > 0) {
      const byMethod = { upi: 0, card: 0, cash: 0 };
      for (const leg of order.splitPayments) {
        byMethod[leg.method] = (byMethod[leg.method] || 0) + leg.amountPaise;
      }
      setEditSplitUpi(byMethod.upi > 0 ? (byMethod.upi / 100).toFixed(2) : '');
      setEditSplitCard(byMethod.card > 0 ? (byMethod.card / 100).toFixed(2) : '');
      setEditSplitCash(byMethod.cash > 0 ? (byMethod.cash / 100).toFixed(2) : '');
    } else {
      setEditSplitUpi('');
      setEditSplitCard('');
      setEditSplitCash('');
    }
  };

  const handleSavePaymentEdit = () => {
    if (!editingPaymentOrder || !isOwner) return;
    if (editPaymentMode === 'split') {
      const legs: SplitPaymentLeg[] = [];
      const u = Math.round((parseFloat(editSplitUpi) || 0) * 100);
      const c = Math.round((parseFloat(editSplitCard) || 0) * 100);
      const k = Math.round((parseFloat(editSplitCash) || 0) * 100);
      if (u > 0) legs.push({ method: 'upi', amountPaise: u });
      if (c > 0) legs.push({ method: 'card', amountPaise: c });
      if (k > 0) legs.push({ method: 'cash', amountPaise: k });
      if (legs.length < 2) {
        setEditPaymentError('Enter amounts for at least two payment methods for Split.');
        return;
      }
      const sum = u + c + k;
      if (sum !== editingPaymentOrder.totalGrossPaise) {
        setEditPaymentError(
          `Split total (${formatPaiseInr(sum)}) must equal bill total (${formatPaiseInr(
            editingPaymentOrder.totalGrossPaise
          )}).`
        );
        return;
      }
      updatePaidOrderPaymentMode(editingPaymentOrder.id, 'split', legs);
    } else {
      updatePaidOrderPaymentMode(editingPaymentOrder.id, editPaymentMode);
    }
    setEditingPaymentOrder(null);
  };

  // Active report period + offset (0 = current, -1 = previous, etc.)
  const [period, setPeriod] = useState<ReportPeriod>('weekly');
  const [offset, setOffset] = useState<number>(0);

  const todayIso = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  }, []);
  const [customExportOpen, setCustomExportOpen] = useState(false);
  const [customFromDate, setCustomFromDate] = useState<string>(todayIso);
  const [customToDate, setCustomToDate] = useState<string>(todayIso);

  // Live overview summaries for all 5 core periods (today/week/month/quarter/year)
  const referenceDate = useMemo(
    () => new Date(),
    [state.orders, state.stockVariables, period, offset]
  );

  const overview = useMemo(() => {
    return {
      today: computePeriodReport(state.orders, state.stockVariables, 'today', 0, referenceDate),
      weekly: computePeriodReport(state.orders, state.stockVariables, 'weekly', 0, referenceDate),
      monthly: computePeriodReport(state.orders, state.stockVariables, 'monthly', 0, referenceDate),
      quarterly: computePeriodReport(state.orders, state.stockVariables, 'quarterly', 0, referenceDate),
      annually: computePeriodReport(state.orders, state.stockVariables, 'annually', 0, referenceDate),
    };
  }, [state.orders, state.stockVariables, referenceDate]);

  // Active selected period report
  const report = useMemo(
    () => computePeriodReport(state.orders, state.stockVariables, period, offset, referenceDate),
    [state.orders, state.stockVariables, period, offset, referenceDate]
  );

  // Interactive Revenue & Profit Calculator state (seeded from live POS metrics)
  const defaultAvgBillRupees =
    overview.annually.avgBillPaise > 0
      ? Math.round(overview.annually.avgBillPaise / 100)
      : 650;
  const defaultDailyOrders = Math.max(1, overview.today.billCount || 15);
  const defaultDailySpendRupees =
    overview.today.stockSpendPaise > 0
      ? Math.round(overview.today.stockSpendPaise / 100)
      : 2500;

  const [calcDailyOrders, setCalcDailyOrders] = useState<string>(() =>
    String(defaultDailyOrders)
  );
  const [calcAvgBill, setCalcAvgBill] = useState<string>(() =>
    String(defaultAvgBillRupees)
  );
  const [calcOpDays, setCalcOpDays] = useState<string>('7');
  const [calcDailySpend, setCalcDailySpend] = useState<string>(() =>
    String(defaultDailySpendRupees)
  );
  const [calcGstPct, setCalcGstPct] = useState<string>(() =>
    String(state.pricing.foodGstPercent)
  );

  const projections = useMemo(
    () =>
      calculateRevenueProjections({
        dailyOrders: parseFloat(calcDailyOrders) || 0,
        avgBillRupees: parseFloat(calcAvgBill) || 0,
        operatingDaysPerWeek: parseFloat(calcOpDays) || 7,
        dailyStockSpendRupees: parseFloat(calcDailySpend) || 0,
        gstPercent: parseFloat(calcGstPct) || 0,
      }),
    [calcDailyOrders, calcAvgBill, calcOpDays, calcDailySpend, calcGstPct]
  );

  const syncCalculatorFromLiveSales = () => {
    const todayOrders = overview.today.billCount;
    const avgBill =
      overview.today.avgBillPaise > 0
        ? Math.round(overview.today.avgBillPaise / 100)
        : overview.annually.avgBillPaise > 0
        ? Math.round(overview.annually.avgBillPaise / 100)
        : 650;
    const dailySpend = Math.round(overview.today.stockSpendPaise / 100);

    setCalcDailyOrders(String(Math.max(1, todayOrders)));
    setCalcAvgBill(String(avgBill));
    setCalcDailySpend(String(dailySpend));
    setCalcGstPct(String(state.pricing.foodGstPercent));
  };

  const pendingOrdersCount = useMemo(
    () => state.orders.filter((o) => o.baseStatus === 'payment_pending').length,
    [state.orders]
  );

  const openHeldCount = useMemo(
    () => state.orders.filter((o) => o.baseStatus === 'held').length,
    [state.orders]
  );

  const paymentRows: Array<{
    id: PaymentMode;
    label: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'upi', label: 'UPI', icon: Smartphone },
    { id: 'card', label: 'Card', icon: CreditCard },
    { id: 'cash', label: 'Cash', icon: Banknote },
  ];

  const maxBucketValue = useMemo(() => {
    let maxVal = 0;
    for (const b of report.buckets) {
      maxVal = Math.max(maxVal, b.grossRevenuePaise, b.stockSpendPaise);
    }
    return maxVal;
  }, [report.buckets]);

  const customReportPreview = useMemo(() => {
    if (!customExportOpen) return null;
    return computeCustomRangeReport(
      state.orders,
      state.stockVariables,
      customFromDate,
      customToDate
    );
  }, [customExportOpen, state.orders, state.stockVariables, customFromDate, customToDate]);

  const handleCustomExportCsv = async () => {
    const targetReport = computeCustomRangeReport(
      state.orders,
      state.stockVariables,
      customFromDate,
      customToDate
    );
    const csv = buildReportCsv(state.restaurant.name, targetReport);
    const [a, b] =
      customFromDate <= customToDate
        ? [customFromDate, customToDate]
        : [customToDate, customFromDate];
    await downloadCsvFile(`report-${a}-to-${b}.csv`, csv);
    setCustomExportOpen(false);
  };

  const selectedOrderKots = selectedOrder
    ? state.kots.filter((k) => k.orderId === selectedOrder.id)
    : [];

  const overviewCards: Array<{
    id: ReportPeriod;
    title: string;
    data: typeof overview.weekly;
  }> = [
    { id: 'today', title: 'Today (Day-wise)', data: overview.today },
    { id: 'weekly', title: 'Weekly Revenue', data: overview.weekly },
    { id: 'monthly', title: 'Monthly Revenue', data: overview.monthly },
    { id: 'quarterly', title: 'Quarterly Revenue', data: overview.quarterly },
    { id: 'annually', title: 'Annual Revenue', data: overview.annually },
  ];

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 px-3 py-5 sm:px-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-[#C2410C]" />
            <h1 className="text-lg font-extrabold tracking-tight text-zinc-900">
              Revenue, Spend &amp; Tax Reports
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-stone-500">
            {state.restaurant.name}
            {state.restaurant.gstin ? ` · GSTIN ${state.restaurant.gstin}` : ''} · Weekly, Monthly, Quarterly &amp; Annual Ledger
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          {openHeldCount > 0 && (
            <span className="rounded-xl bg-orange-100 px-3 py-1.5 text-[#C2410C] tabular-nums">
              {openHeldCount} Open {openHeldCount === 1 ? 'Bill' : 'Bills'}
            </span>
          )}
          {pendingOrdersCount > 0 && (
            <span className="rounded-xl bg-amber-100 px-3 py-1.5 text-amber-900 tabular-nums">
              {pendingOrdersCount} Pending Guest
            </span>
          )}
          <button
            type="button"
            onClick={() => setCustomExportOpen(true)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#C2410C]/30 bg-orange-50/60 px-3.5 py-1.5 text-xs font-bold text-[#C2410C] shadow-2xs transition hover:bg-[#C2410C] hover:text-white"
            title="Select any custom timeframe and download CSV report"
          >
            <Calendar className="h-3.5 w-3.5" />
            Custom
          </button>
        </div>
      </div>

      {customExportOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Download Custom Report"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCustomExportOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between border-b border-stone-200 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-zinc-900">
                  Custom Report Download
                </h3>
                <p className="mt-0.5 text-xs text-stone-500">
                  Select any date range to download revenue, spend, tax &amp; bill details.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCustomExportOpen(false)}
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-zinc-900"
                aria-label="Close custom report dialog"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-zinc-700">
                From Date
                <input
                  type="date"
                  value={customFromDate}
                  max={todayIso}
                  onChange={(e) => setCustomFromDate(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 py-2 text-xs font-semibold text-zinc-900 focus:border-[#C2410C] focus:bg-white focus:outline-none"
                />
              </label>
              <label className="block text-xs font-semibold text-zinc-700">
                To Date
                <input
                  type="date"
                  value={customToDate}
                  max={todayIso}
                  onChange={(e) => setCustomToDate(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 py-2 text-xs font-semibold text-zinc-900 focus:border-[#C2410C] focus:bg-white focus:outline-none"
                />
              </label>
            </div>

            {customReportPreview && (
              <div className="mt-4 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2.5 text-xs text-zinc-700">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-stone-600">
                    {customReportPreview.bounds.label}
                  </span>
                  <span className="font-bold text-zinc-900 tabular-nums">
                    {customReportPreview.billCount}{' '}
                    {customReportPreview.billCount === 1 ? 'bill' : 'bills'} ·{' '}
                    {formatPaiseInr(customReportPreview.grossRevenuePaise)}
                  </span>
                </div>
              </div>
            )}

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCustomExportOpen(false)}
                className="rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleCustomExportCsv()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#C2410C] px-4 py-2 text-xs font-bold text-white shadow-2xs transition hover:bg-[#9A3412]"
              >
                <Download className="h-3.5 w-3.5" />
                Download CSV
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5-Period Revenue Overview Strip (Today / Weekly / Monthly / Quarterly / Annually) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {overviewCards.map((card) => {
          const active = period === card.id && offset === 0;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => {
                setPeriod(card.id);
                setOffset(0);
              }}
              className={`rounded-2xl border p-4 text-left transition ${
                active
                  ? 'border-[#C2410C] bg-orange-50/40 ring-1 ring-[#C2410C]/20'
                  : 'border-stone-200 bg-white hover:border-stone-300'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-stone-600">{card.title}</span>
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                    active
                      ? 'bg-[#C2410C] text-white'
                      : 'bg-stone-100 text-stone-500'
                  }`}
                >
                  {card.data.bounds.label}
                </span>
              </div>
              <p className="mt-2 text-2xl font-extrabold text-zinc-900 tabular-nums">
                {formatPaiseInr(card.data.grossRevenuePaise)}
              </p>
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-stone-500 tabular-nums">
                <span>
                  {card.data.billCount} {card.data.billCount === 1 ? 'bill' : 'bills'}
                </span>
                <span>
                  Spend: <strong className="text-zinc-700">{formatPaiseInr(card.data.stockSpendPaise)}</strong>
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Period Selector & Date Range Navigator */}
      <div className="flex flex-col gap-3 rounded-2xl border border-stone-200 bg-white p-3.5 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1 overflow-x-auto">
          {PERIOD_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setPeriod(tab.id);
                setOffset(0);
              }}
              className={`min-h-[36px] shrink-0 rounded-xl px-3.5 text-xs font-bold transition ${
                period === tab.id
                  ? 'bg-[#C2410C] text-white shadow-xs'
                  : 'bg-stone-100 text-stone-600 hover:bg-stone-200 hover:text-zinc-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2 sm:justify-end">
          <button
            type="button"
            onClick={() => setOffset((o) => o - 1)}
            aria-label="Previous period"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-stone-200 bg-white text-stone-700 transition hover:bg-stone-50"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div className="min-w-[175px] text-center">
            <p className="flex items-center justify-center gap-1.5 text-xs font-extrabold text-zinc-900">
              <Calendar className="h-3.5 w-3.5 text-[#C2410C]" />
              {report.bounds.label}
            </p>
            <p className="text-[11px] text-stone-500">{report.bounds.sublabel}</p>
          </div>
          <button
            type="button"
            disabled={offset >= 0}
            onClick={() => setOffset((o) => Math.min(0, o + 1))}
            aria-label="Next period"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-stone-200 bg-white text-stone-700 transition hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          {offset !== 0 && (
            <button
              type="button"
              onClick={() => setOffset(0)}
              className="rounded-lg bg-stone-100 px-2.5 py-1.5 text-[11px] font-bold text-stone-700 hover:bg-stone-200"
            >
              Current
            </button>
          )}
        </div>
      </div>

      {/* Selected Period KPI Cards (5 Metrics: Gross, Taxable Net, GST, Stock Spend, Net Profit) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-stone-500">Gross Revenue</span>
            <TrendingUp className="h-4 w-4 text-[#C2410C]" />
          </div>
          <p className="mt-2 text-xl font-extrabold text-zinc-900 tabular-nums">
            {formatPaiseInr(report.grossRevenuePaise)}
          </p>
          <p className="mt-1 text-xs text-stone-500 tabular-nums">
            {report.billCount} {report.billCount === 1 ? 'bill' : 'bills'} · Avg {formatPaiseInr(report.avgBillPaise)}
            {report.totalTipsPaise > 0 ? ` · Tips ${formatPaiseInr(report.totalTipsPaise)}` : ''}
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-stone-500">Taxable Net Sales</span>
            <Receipt className="h-4 w-4 text-stone-400" />
          </div>
          <p className="mt-2 text-xl font-extrabold text-zinc-900 tabular-nums">
            {formatPaiseInr(report.taxableNetSalesPaise)}
          </p>
          <p className="mt-1 text-xs text-stone-500 tabular-nums">
            Discounts: {formatPaiseInr(report.discountPaise)}
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-stone-500">Total GST</span>
            <span className="rounded-md bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-[#C2410C]">
              CGST + SGST
            </span>
          </div>
          <p className="mt-2 text-xl font-extrabold text-zinc-900 tabular-nums">
            {formatPaiseInr(report.totalGstPaise)}
          </p>
          <p className="mt-1 text-xs text-stone-500 tabular-nums">
            C: {formatPaiseInr(report.cgstPaise)} · S: {formatPaiseInr(report.sgstPaise)}
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-stone-500">Stock Spend</span>
            <Wallet className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-xl font-extrabold text-zinc-900 tabular-nums">
            {formatPaiseInr(report.stockSpendPaise)}
          </p>
          <p className="mt-1 text-xs text-stone-500 tabular-nums">
            Across {report.spendByVariable.length}{' '}
            {report.spendByVariable.length === 1 ? 'variable' : 'variables'}
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-stone-500">Net Profit (ex-GST)</span>
            <span
              className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                report.netProfitPaise >= 0
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-red-50 text-red-700'
              }`}
            >
              {report.profitMarginPercent}%
            </span>
          </div>
          <p
            className={`mt-2 text-xl font-extrabold tabular-nums ${
              report.netProfitPaise >= 0 ? 'text-emerald-700' : 'text-red-600'
            }`}
          >
            {report.netProfitPaise < 0 ? '-' : ''}
            {formatPaiseInr(Math.abs(report.netProfitPaise))}
          </p>
          <p className="mt-1 text-xs text-stone-500">Net Sales − Stock Spend</p>
        </div>
      </div>

      {/* Period Breakdown Chart & Table */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-zinc-900">
              {period === 'today'
                ? 'Time-of-Day Breakdown'
                : period === 'weekly'
                ? 'Daily Revenue & Spend Breakdown (Mon – Sun)'
                : period === 'monthly'
                ? 'Weekly Revenue & Spend Breakdown'
                : period === 'quarterly'
                ? 'Monthly Breakdown in Quarter'
                : 'Monthly & Quarterly Annual Breakdown'}
            </h2>
            <p className="text-xs text-stone-500">
              {report.bounds.label} ({report.bounds.sublabel})
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] font-semibold text-stone-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#C2410C]" />
              Gross Revenue
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-zinc-800" />
              Stock Spend
            </span>
          </div>
        </div>

        {/* Visual Bar Chart */}
        <div className="mb-5 flex h-44 items-end gap-2 overflow-x-auto rounded-xl border border-stone-100 bg-stone-50/50 px-3 pt-4 pb-2">
          {report.buckets.map((bucket) => {
            const revPct =
              maxBucketValue > 0
                ? Math.max(bucket.grossRevenuePaise > 0 ? 6 : 0, Math.round((bucket.grossRevenuePaise / maxBucketValue) * 100))
                : 0;
            const spendPct =
              maxBucketValue > 0
                ? Math.max(bucket.stockSpendPaise > 0 ? 6 : 0, Math.round((bucket.stockSpendPaise / maxBucketValue) * 100))
                : 0;

            return (
              <div
                key={bucket.key}
                className="flex h-full min-w-[54px] flex-1 flex-col items-center justify-end gap-1.5"
                title={`${bucket.label}: Revenue ${formatPaiseInr(bucket.grossRevenuePaise)} | Spend ${formatPaiseInr(bucket.stockSpendPaise)}`}
              >
                <div className="flex h-full w-full items-end justify-center gap-1">
                  <div
                    className="w-3.5 rounded-t-md bg-[#C2410C] transition-all duration-300 sm:w-4"
                    style={{ height: `${revPct}%` }}
                  />
                  <div
                    className="w-3.5 rounded-t-md bg-zinc-800 transition-all duration-300 sm:w-4"
                    style={{ height: `${spendPct}%` }}
                  />
                </div>
                <span className="max-w-full truncate text-[10px] font-semibold text-stone-500">
                  {bucket.label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Quarterly Rollup Strip when viewing Annual */}
        {report.quarterlyRollup && (
          <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {report.quarterlyRollup.map((q) => (
              <div
                key={q.key}
                className="rounded-xl border border-stone-200 bg-stone-50/70 p-3 text-xs tabular-nums"
              >
                <p className="font-bold text-stone-600">{q.label}</p>
                <p className="mt-1 text-base font-extrabold text-zinc-900">
                  {formatPaiseInr(q.grossRevenuePaise)}
                </p>
                <p className="mt-0.5 text-[11px] text-stone-500">
                  {q.billCount} {q.billCount === 1 ? 'bill' : 'bills'} · Spend {formatPaiseInr(q.stockSpendPaise)}
                </p>
              </div>
            ))}
          </div>
        )}

        {/* Numeric Breakdown Table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead>
              <tr className="border-b border-stone-200 text-[11px] font-semibold tracking-wider text-stone-400 uppercase">
                <th className="pr-3 pb-2">Period</th>
                <th className="px-2 pb-2 text-right">Bills</th>
                <th className="px-2 pb-2 text-right">Gross Revenue</th>
                <th className="px-2 pb-2 text-right">Net Sales</th>
                <th className="px-2 pb-2 text-right">GST</th>
                <th className="px-2 pb-2 text-right">Stock Spend</th>
                <th className="pl-2 pb-2 text-right">Net Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 whitespace-nowrap tabular-nums">
              {report.buckets.map((b) => (
                <tr key={b.key} className="hover:bg-stone-50/70">
                  <td className="py-2 pr-3 font-semibold text-zinc-800">{b.label}</td>
                  <td className="px-2 py-2 text-right text-stone-600">{b.billCount}</td>
                  <td className="px-2 py-2 text-right font-bold text-zinc-900">
                    {formatPaiseInr(b.grossRevenuePaise)}
                  </td>
                  <td className="px-2 py-2 text-right text-stone-700">
                    {formatPaiseInr(b.netSalesPaise)}
                  </td>
                  <td className="px-2 py-2 text-right text-stone-500">
                    {formatPaiseInr(b.gstPaise)}
                  </td>
                  <td className="px-2 py-2 text-right font-semibold text-amber-800">
                    {formatPaiseInr(b.stockSpendPaise)}
                  </td>
                  <td
                    className={`py-2 pl-2 text-right font-bold ${
                      b.netProfitPaise >= 0 ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {b.netProfitPaise < 0 ? '-' : ''}
                    {formatPaiseInr(Math.abs(b.netProfitPaise))}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-stone-200 bg-stone-50/80 font-extrabold whitespace-nowrap tabular-nums">
                <td className="py-2.5 pr-3 text-zinc-900">Total</td>
                <td className="px-2 py-2.5 text-right text-zinc-800">{report.billCount}</td>
                <td className="px-2 py-2.5 text-right text-zinc-900">
                  {formatPaiseInr(report.grossRevenuePaise)}
                </td>
                <td className="px-2 py-2.5 text-right text-zinc-800">
                  {formatPaiseInr(report.taxableNetSalesPaise)}
                </td>
                <td className="px-2 py-2.5 text-right text-stone-700">
                  {formatPaiseInr(report.totalGstPaise)}
                </td>
                <td className="px-2 py-2.5 text-right text-amber-800">
                  {formatPaiseInr(report.stockSpendPaise)}
                </td>
                <td
                  className={`py-2.5 pl-2 text-right ${
                    report.netProfitPaise >= 0 ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {report.netProfitPaise < 0 ? '-' : ''}
                  {formatPaiseInr(Math.abs(report.netProfitPaise))}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Interactive Revenue & Profit Calculator (Weekly / Monthly / Quarterly / Annually) */}
      <section className="rounded-2xl border border-orange-200 bg-white p-5 shadow-2xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
              <Calculator className="h-5 w-5" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-zinc-900">
                  Revenue &amp; Profit Projection Simulator
                </h2>
                <span className="rounded-md bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-[#C2410C] uppercase">
                  What-If Estimate
                </span>
              </div>
              <p className="text-xs text-stone-500">
                Simulate projected revenue, GST, stock spend, and net profit (not actual ledger totals)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={syncCalculatorFromLiveSales}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50 px-3 text-xs font-bold text-[#C2410C] transition hover:bg-[#C2410C] hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Auto-fill from Live POS
          </button>
        </div>

        {/* Inputs */}
        <div className="mb-4 grid grid-cols-2 gap-3 rounded-2xl border border-stone-200 bg-stone-50/70 p-3.5 sm:grid-cols-5">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-stone-600">
              Daily Orders
            </label>
            <input
              type="number"
              min="0"
              step="1"
              value={calcDailyOrders}
              onChange={(e) => setCalcDailyOrders(e.target.value)}
              className="h-9 w-full rounded-lg border border-stone-200 bg-white px-2.5 text-sm font-bold tabular-nums outline-none focus:border-[#C2410C]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-stone-600">
              Avg Bill (₹ incl. GST)
            </label>
            <div className="relative">
              <IndianRupee className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
              <input
                type="number"
                min="0"
                step="10"
                value={calcAvgBill}
                onChange={(e) => setCalcAvgBill(e.target.value)}
                className="h-9 w-full rounded-lg border border-stone-200 bg-white pr-2.5 pl-7 text-sm font-bold tabular-nums outline-none focus:border-[#C2410C]"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-stone-600">
              Open Days / Week
            </label>
            <input
              type="number"
              min="1"
              max="7"
              step="1"
              value={calcOpDays}
              onChange={(e) => setCalcOpDays(e.target.value)}
              className="h-9 w-full rounded-lg border border-stone-200 bg-white px-2.5 text-sm font-bold tabular-nums outline-none focus:border-[#C2410C]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-stone-600">
              Daily Stock Spend (₹)
            </label>
            <div className="relative">
              <IndianRupee className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
              <input
                type="number"
                min="0"
                step="100"
                value={calcDailySpend}
                onChange={(e) => setCalcDailySpend(e.target.value)}
                className="h-9 w-full rounded-lg border border-stone-200 bg-white pr-2.5 pl-7 text-sm font-bold tabular-nums outline-none focus:border-[#C2410C]"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-stone-600">
              GST Rate (%)
            </label>
            <input
              type="number"
              min="0"
              max="28"
              step="0.5"
              value={calcGstPct}
              onChange={(e) => setCalcGstPct(e.target.value)}
              className="h-9 w-full rounded-lg border border-stone-200 bg-white px-2.5 text-sm font-bold tabular-nums outline-none focus:border-[#C2410C]"
            />
          </div>
        </div>

        {/* Calculated Output Table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[740px] text-left text-xs">
            <thead>
              <tr className="border-b border-stone-200 text-[11px] font-semibold tracking-wider text-stone-400 uppercase">
                <th className="pr-3 pb-2.5">Timeframe</th>
                <th className="px-2.5 pb-2.5 text-right">Days</th>
                <th className="px-2.5 pb-2.5 text-right">Est. Orders</th>
                <th className="px-2.5 pb-2.5 text-right">Gross Revenue</th>
                <th className="px-2.5 pb-2.5 text-right">Net Revenue</th>
                <th className="px-2.5 pb-2.5 text-right">GST</th>
                <th className="px-2.5 pb-2.5 text-right">Stock Spend</th>
                <th className="pl-2.5 pb-2.5 text-right">Est. Net Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 whitespace-nowrap tabular-nums">
              {projections.map((row) => (
                <tr key={row.id} className="hover:bg-orange-50/30">
                  <td className="py-2.5 pr-3 font-extrabold text-zinc-900">{row.label}</td>
                  <td className="px-2.5 py-2.5 text-right text-stone-500">{row.operatingDays}d</td>
                  <td className="px-2.5 py-2.5 text-right font-semibold text-stone-700">
                    {row.estimatedOrders.toLocaleString('en-IN')}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-extrabold text-[#C2410C]">
                    {formatPaiseInr(row.grossRevenuePaise)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-semibold text-zinc-800">
                    {formatPaiseInr(row.netRevenuePaise)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right text-stone-500">
                    {formatPaiseInr(row.gstPaise)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-semibold text-amber-800">
                    {formatPaiseInr(row.stockSpendPaise)}
                  </td>
                  <td className="py-2.5 pl-2.5 text-right">
                    <span
                      className={`font-extrabold ${
                        row.netProfitPaise >= 0 ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      {row.netProfitPaise < 0 ? '-' : ''}
                      {formatPaiseInr(Math.abs(row.netProfitPaise))}
                    </span>
                    <span className="ml-1.5 text-[10px] font-semibold text-stone-400">
                      ({row.marginPercent}%)
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-stone-200 bg-stone-50/80 font-extrabold whitespace-nowrap tabular-nums">
                <td className="py-2.5 pr-3 text-zinc-900">Total</td>
                <td className="px-2 py-2.5 text-right text-zinc-800">{report.billCount}</td>
                <td className="px-2 py-2.5 text-right text-zinc-900">
                  {formatPaiseInr(report.grossRevenuePaise)}
                </td>
                <td className="px-2 py-2.5 text-right text-zinc-800">
                  {formatPaiseInr(report.taxableNetSalesPaise)}
                </td>
                <td className="px-2 py-2.5 text-right text-stone-700">
                  {formatPaiseInr(report.totalGstPaise)}
                </td>
                <td className="px-2 py-2.5 text-right text-amber-800">
                  {formatPaiseInr(report.stockSpendPaise)}
                </td>
                <td
                  className={`py-2.5 pl-2 text-right ${
                    report.netProfitPaise >= 0 ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {report.netProfitPaise < 0 ? '-' : ''}
                  {formatPaiseInr(Math.abs(report.netProfitPaise))}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Payment Modes + Stock Spend by Variable + Top Selling Items */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Payment Modes */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
          <h2 className="mb-4 text-sm font-bold text-zinc-900">Payment Mode Breakdown</h2>
          <div className="space-y-4">
            {paymentRows.map((row) => {
              const Icon = row.icon;
              const stat = report.paymentModes[row.id];
              const pct =
                report.grossRevenuePaise > 0
                  ? Math.round((stat.totalPaise / report.grossRevenuePaise) * 100)
                  : 0;
              return (
                <div key={row.id}>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 font-semibold text-zinc-800">
                      <Icon className="h-4 w-4 text-[#C2410C]" />
                      <span>{row.label}</span>
                      <span className="font-normal text-stone-500 tabular-nums">
                        ({stat.count})
                      </span>
                    </div>
                    <div className="flex items-center gap-2 tabular-nums">
                      <span className="font-semibold text-stone-500">{pct}%</span>
                      <span className="font-bold text-zinc-900">
                        {formatPaiseInr(stat.totalPaise)}
                      </span>
                    </div>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-stone-100">
                    <div
                      className="h-full rounded-full bg-[#C2410C] transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Stock Spend by Variable */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
          <h2 className="mb-4 text-sm font-bold text-zinc-900">
            Stock Spend by Variable
          </h2>
          {report.spendByVariable.length === 0 ? (
            <p className="py-8 text-center text-xs text-stone-400">
              No stock spend recorded in {report.bounds.label.toLowerCase()}.
            </p>
          ) : (
            <div className="space-y-3">
              {report.spendByVariable.map((v) => {
                const pct =
                  report.stockSpendPaise > 0
                    ? Math.round((v.amountPaise / report.stockSpendPaise) * 100)
                    : 0;
                return (
                  <div key={v.variableId}>
                    <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-semibold text-zinc-800">{v.name}</span>
                      <span className="shrink-0 font-bold text-zinc-900 tabular-nums">
                        {formatPaiseInr(v.amountPaise)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-stone-100">
                      <div
                        className="h-full rounded-full bg-zinc-800 transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Top Selling Items */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
          <h2 className="mb-4 text-sm font-bold text-zinc-900">Top Selling Items</h2>
          {report.topItems.length === 0 ? (
            <p className="py-8 text-center text-xs text-stone-400">
              No items sold in {report.bounds.label.toLowerCase()}.
            </p>
          ) : (
            <div className="space-y-2">
              {report.topItems.map((item, idx) => (
                <div
                  key={item.name}
                  className="flex items-center justify-between gap-2 border-b border-stone-100 pb-2 text-xs last:border-b-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-zinc-900">
                      <span className="mr-1.5 text-stone-400 tabular-nums">{idx + 1}.</span>
                      {item.name}
                    </p>
                    <span className="text-[10px] font-medium text-stone-400 capitalize">
                      {item.station} · {item.qty} sold
                    </span>
                  </div>
                  <span className="shrink-0 font-bold text-zinc-900 tabular-nums">
                    {formatPaiseInr(item.revenuePaise)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Period GST Invoices Table */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-zinc-900">
            GST Invoices — {report.bounds.label} ({report.orders.length})
          </h2>
          <span className="text-xs text-stone-500">Tap any invoice to view/print receipt</span>
        </div>

        {report.orders.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-200 bg-stone-50/70 py-8 text-center text-xs text-stone-500">
            No paid bills recorded in {report.bounds.label} ({report.bounds.sublabel}).
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-stone-200 text-[11px] font-semibold tracking-wider text-stone-400 uppercase">
                  <th className="pb-2.5">Invoice #</th>
                  <th className="pb-2.5">Date &amp; Time</th>
                  <th className="pb-2.5">Table / Source</th>
                  <th className="pb-2.5">Customer</th>
                  <th className="pb-2.5">Mode</th>
                  <th className="pb-2.5 text-right">GST</th>
                  <th className="pb-2.5 text-right">Total</th>
                  <th className="pb-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {report.orders.map((order) => (
                  <tr key={order.id} className="hover:bg-stone-50/80">
                    <td className="py-3 pr-3 font-mono-receipt text-xs font-bold text-zinc-900">
                      {order.invoiceNumber}
                    </td>
                    <td className="py-3 pr-3 text-xs text-stone-500 tabular-nums">
                      {formatDateTimeDDMMYYYY(order.paidAt || order.createdAt)}
                    </td>
                    <td className="py-3 pr-3 text-xs font-semibold text-zinc-800">
                      {order.tableLabel}
                      {order.source === 'guest' && (
                        <span className="ml-1.5 rounded bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-[#C2410C]">
                          Guest QR
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-xs">
                      {order.customerName || order.customerPhone ? (
                        <div>
                          <p className="font-semibold text-zinc-800">
                            {order.customerName || '—'}
                          </p>
                          {order.customerPhone && (
                            <p className="text-[11px] text-stone-500 tabular-nums">
                              {order.customerPhone}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-stone-400">—</span>
                      )}
                    </td>
                    <td className="py-3 pr-3">
                      <span className="rounded-md bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-700 uppercase">
                        {order.paymentMode}
                      </span>
                      {order.paymentMode === 'split' && order.splitPayments && order.splitPayments.length > 0 && (
                        <p className="mt-0.5 text-[10px] text-stone-500">
                          {order.splitPayments
                            .map((s) => `${s.method.toUpperCase()} ${formatPaiseInr(s.amountPaise)}`)
                            .join(' + ')}
                        </p>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-right text-xs text-stone-600 tabular-nums">
                      {formatPaiseInr(order.totalGstPaise)}
                    </td>
                    <td className="py-3 pr-3 text-right font-bold text-zinc-900 tabular-nums">
                      {formatPaiseInr(order.totalGrossPaise)}
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setViewingOrder(order)}
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition hover:border-zinc-400 hover:bg-stone-50"
                          title="View bill details"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          View Bill
                        </button>
                        {rolePermissions.canManageReportBills && (
                          <button
                            type="button"
                            onClick={() => setSelectedOrder(order)}
                            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition hover:border-[#C2410C] hover:text-[#C2410C]"
                            title="Reprint bill"
                          >
                            <UtensilsCrossed className="h-3.5 w-3.5" />
                            Reprint
                          </button>
                        )}
                        {isOwner && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditPaymentModal(order)}
                              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition hover:border-[#C2410C] hover:text-[#C2410C]"
                              title="Edit payment method (Owner only)"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit Payment
                            </button>
                            <HoldToDeleteButton
                              key={order.id}
                              orderId={order.id}
                              label={`Hold to delete ${order.invoiceNumber || order.orderNumber}`}
                              onConfirmDelete={() => deletePaidOrder(order.id)}
                            />
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {viewingOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="View Bill Details"
          onClick={(e) => {
            if (e.target === e.currentTarget) setViewingOrder(null);
          }}
        >
          <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-stone-100 px-5 py-4">
              <div>
                <h3 className="text-sm font-extrabold text-zinc-900">
                  Bill {viewingOrder.invoiceNumber || viewingOrder.orderNumber}
                </h3>
                <p className="text-xs text-stone-500">
                  {viewingOrder.tableLabel} · {formatDateTimeDDMMYYYY(viewingOrder.paidAt || viewingOrder.createdAt)}
                </p>
                {(viewingOrder.customerName || viewingOrder.customerPhone) && (
                  <p className="mt-0.5 text-xs font-semibold text-zinc-700 tabular-nums">
                    Customer: {viewingOrder.customerName || 'Guest'}
                    {viewingOrder.customerPhone ? ` · ${viewingOrder.customerPhone}` : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setViewingOrder(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-stone-200 text-stone-500 hover:bg-stone-100"
                aria-label="Close bill view"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-5 text-xs">
              <div className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-stone-50/50 px-3">
                {viewingOrder.items.map((item, idx) => (
                  <div key={`${item.menuItemId}-${idx}`} className="flex items-start justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <p className="font-bold text-zinc-900">
                        {item.quantity}x {item.name}
                        {item.portion === 'half' ? ' (Half)' : ''}
                      </p>
                      {item.modifiers && item.modifiers.length > 0 && (
                        <p className="text-[11px] text-stone-500">
                          + {item.modifiers.map((m) => m.name).join(', ')}
                        </p>
                      )}
                      {item.specialInstructions && (
                        <p className="text-[11px] text-stone-500">
                          * {item.specialInstructions}
                        </p>
                      )}
                    </div>
                    <span className="font-bold text-zinc-900 tabular-nums">
                      {formatPaiseInr(item.lineSubtotalPaise)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5 rounded-xl border border-stone-200 bg-white p-3">
                <div className="flex justify-between text-stone-600">
                  <span>Subtotal</span>
                  <span className="font-semibold tabular-nums">{formatPaiseInr(viewingOrder.subtotalPaise)}</span>
                </div>
                {viewingOrder.discountPaise > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discount{viewingOrder.discountReason ? ` (${viewingOrder.discountReason})` : ''}</span>
                    <span className="font-semibold tabular-nums">-{formatPaiseInr(viewingOrder.discountPaise)}</span>
                  </div>
                )}
                {viewingOrder.serviceChargePaise > 0 && (
                  <div className="flex justify-between text-stone-600">
                    <span>Service Charge ({viewingOrder.serviceChargePercent}%)</span>
                    <span className="font-semibold tabular-nums">{formatPaiseInr(viewingOrder.serviceChargePaise)}</span>
                  </div>
                )}
                <div className="flex justify-between text-stone-600">
                  <span>GST ({viewingOrder.gstPercent}%)</span>
                  <span className="font-semibold tabular-nums">{formatPaiseInr(viewingOrder.totalGstPaise)}</span>
                </div>
                {viewingOrder.tipPaise && viewingOrder.tipPaise > 0 ? (
                  <div className="flex justify-between text-stone-600">
                    <span>Tip</span>
                    <span className="font-semibold tabular-nums">{formatPaiseInr(viewingOrder.tipPaise)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between border-t border-stone-200 pt-2 text-sm font-extrabold text-zinc-900">
                  <span>Grand Total</span>
                  <span className="tabular-nums">{formatPaiseInr(viewingOrder.totalGrossPaise)}</span>
                </div>
                <div className="flex justify-between pt-1 text-stone-600">
                  <span>Payment</span>
                  <span className="font-bold uppercase">
                    {viewingOrder.paymentMode === 'split' && viewingOrder.splitPayments?.length
                      ? viewingOrder.splitPayments
                          .map((s) => `${s.method.toUpperCase()} ${formatPaiseInr(s.amountPaise)}`)
                          .join(' + ')
                      : viewingOrder.paymentMode || 'N/A'}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-stone-100 bg-stone-50/70 px-5 py-3">
              {isOwner && (
                <button
                  type="button"
                  onClick={() => {
                    const target = viewingOrder;
                    setViewingOrder(null);
                    openEditPaymentModal(target);
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 text-xs font-bold text-zinc-800 hover:border-[#C2410C] hover:text-[#C2410C]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit Payment
                </button>
              )}
              {rolePermissions.canManageReportBills && (
                <button
                  type="button"
                  onClick={() => {
                    const target = viewingOrder;
                    setViewingOrder(null);
                    setSelectedOrder(target);
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 text-xs font-bold text-zinc-800 hover:border-[#C2410C] hover:text-[#C2410C]"
                >
                  <UtensilsCrossed className="h-3.5 w-3.5" />
                  Reprint
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewingOrder(null)}
                className="min-h-[38px] rounded-xl bg-zinc-900 px-4 text-xs font-bold text-white hover:bg-zinc-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {isOwner && editingPaymentOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Bill Payment Method"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingPaymentOrder(null);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between border-b border-stone-200 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-zinc-900">
                  Edit Payment Method
                </h3>
                <p className="mt-0.5 text-xs text-stone-500">
                  {editingPaymentOrder.invoiceNumber || editingPaymentOrder.orderNumber} ·{' '}
                  {formatPaiseInr(editingPaymentOrder.totalGrossPaise)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingPaymentOrder(null)}
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-zinc-900"
                aria-label="Close edit payment dialog"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(
                [
                  { id: 'upi', label: 'UPI', Icon: Smartphone },
                  { id: 'card', label: 'Card', Icon: CreditCard },
                  { id: 'cash', label: 'Cash', Icon: Banknote },
                  { id: 'split', label: 'Split', Icon: Split },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = editPaymentMode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setEditPaymentMode(id);
                      setEditPaymentError(null);
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                      active
                        ? 'border-[#C2410C] bg-[#C2410C] text-white shadow-xs'
                        : 'border-stone-200 bg-stone-50/50 text-zinc-700 hover:border-stone-300'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                );
              })}
            </div>

            {editPaymentMode === 'split' && (
              <div className="mt-4 grid grid-cols-3 gap-2.5">
                <label className="block text-[11px] font-semibold text-zinc-700">
                  UPI (₹)
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editSplitUpi}
                    onChange={(e) => setEditSplitUpi(e.target.value)}
                    placeholder="0.00"
                    className="mt-1 w-full rounded-xl border border-stone-200 px-2.5 py-2 text-xs font-semibold text-zinc-900 focus:border-[#C2410C] focus:outline-none"
                  />
                </label>
                <label className="block text-[11px] font-semibold text-zinc-700">
                  Card (₹)
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editSplitCard}
                    onChange={(e) => setEditSplitCard(e.target.value)}
                    placeholder="0.00"
                    className="mt-1 w-full rounded-xl border border-stone-200 px-2.5 py-2 text-xs font-semibold text-zinc-900 focus:border-[#C2410C] focus:outline-none"
                  />
                </label>
                <label className="block text-[11px] font-semibold text-zinc-700">
                  Cash (₹)
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editSplitCash}
                    onChange={(e) => setEditSplitCash(e.target.value)}
                    placeholder="0.00"
                    className="mt-1 w-full rounded-xl border border-stone-200 px-2.5 py-2 text-xs font-semibold text-zinc-900 focus:border-[#C2410C] focus:outline-none"
                  />
                </label>
              </div>
            )}

            {editPaymentError && (
              <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {editPaymentError}
              </div>
            )}

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingPaymentOrder(null)}
                className="rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSavePaymentEdit}
                className="rounded-xl bg-[#C2410C] px-4 py-2 text-xs font-bold text-white shadow-2xs transition hover:bg-[#9A3412]"
              >
                Save Payment Method
              </button>
            </div>
          </div>
        </div>
      )}

      {rolePermissions.canManageReportBills && selectedOrder && (
        <ThermalPrintModal
          restaurant={state.restaurant}
          order={selectedOrder}
          kots={selectedOrderKots}
          initialTab="receipt"
          onClose={() => setSelectedOrder(null)}
          onReprintKot={incrementKotReprint}
        />
      )}
    </div>
  );
};
