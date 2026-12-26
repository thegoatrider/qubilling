import type { OrderRecord, PaymentMode, StockVariable } from '../data/seed';
import type { Station } from './pricing-tax-engine';

export type ReportPeriod = 'today' | 'weekly' | 'monthly' | 'quarterly' | 'annually';

export interface PeriodBounds {
  period: ReportPeriod | 'custom';
  offset: number;
  start: Date;
  end: Date;
  label: string;
  sublabel: string;
}

export interface ReportBucket {
  key: string;
  label: string;
  grossRevenuePaise: number;
  netSalesPaise: number;
  gstPaise: number;
  stockSpendPaise: number;
  netProfitPaise: number;
  billCount: number;
}

export interface VariableSpendSummary {
  variableId: string;
  name: string;
  amountPaise: number;
  entryCount: number;
}

export interface PeriodReportMetrics {
  bounds: PeriodBounds;
  orders: OrderRecord[];
  billCount: number;
  grossRevenuePaise: number;
  taxableNetSalesPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  totalGstPaise: number;
  discountPaise: number;
  discountedCount: number;
  serviceChargePaise: number;
  totalTipsPaise: number;
  avgBillPaise: number;
  stockSpendPaise: number;
  netProfitPaise: number;
  profitMarginPercent: number;
  paymentModes: Record<PaymentMode, { count: number; totalPaise: number }>;
  stationRevenue: Record<Station, { qty: number; totalPaise: number }>;
  topItems: Array<{ name: string; station: Station; qty: number; revenuePaise: number }>;
  spendByVariable: VariableSpendSummary[];
  buckets: ReportBucket[];
  quarterlyRollup?: ReportBucket[];
}

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const FULL_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

function formatShortDate(d: Date): string {
  return `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}`;
}

export function getPeriodBounds(
  period: ReportPeriod,
  offset = 0,
  referenceDate = new Date()
): PeriodBounds {
  const ref = new Date(referenceDate);

  if (period === 'today') {
    const target = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + offset);
    const start = startOfDay(target);
    const end = endOfDay(target);
    const dateStr = `${formatShortDate(target)} ${target.getFullYear()}`;
    return {
      period,
      offset,
      start,
      end,
      label: offset === 0 ? 'Today' : offset === -1 ? 'Yesterday' : dateStr,
      sublabel: dateStr,
    };
  }

  if (period === 'weekly') {
    // ISO Monday-based week
    const dayOfWeek = (ref.getDay() + 6) % 7; // Mon=0 ... Sun=6
    const monday = new Date(
      ref.getFullYear(),
      ref.getMonth(),
      ref.getDate() - dayOfWeek + offset * 7
    );
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    const start = startOfDay(monday);
    const end = endOfDay(sunday);
    const sameYear = monday.getFullYear() === sunday.getFullYear();
    const rangeStr = sameYear
      ? `${formatShortDate(monday)} – ${formatShortDate(sunday)} ${sunday.getFullYear()}`
      : `${formatShortDate(monday)} ${monday.getFullYear()} – ${formatShortDate(sunday)} ${sunday.getFullYear()}`;
    return {
      period,
      offset,
      start,
      end,
      label: offset === 0 ? 'This Week' : offset === -1 ? 'Last Week' : rangeStr,
      sublabel: rangeStr,
    };
  }

  if (period === 'monthly') {
    const first = new Date(ref.getFullYear(), ref.getMonth() + offset, 1);
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
    const start = startOfDay(first);
    const end = endOfDay(last);
    const title = `${FULL_MONTHS[first.getMonth()]} ${first.getFullYear()}`;
    return {
      period,
      offset,
      start,
      end,
      label: title,
      sublabel: `${formatShortDate(first)} – ${formatShortDate(last)}`,
    };
  }

  if (period === 'quarterly') {
    const currentQuarterIndex = Math.floor(ref.getMonth() / 3);
    const totalQuarters = ref.getFullYear() * 4 + currentQuarterIndex + offset;
    const year = Math.floor(totalQuarters / 4);
    const qIdx = ((totalQuarters % 4) + 4) % 4; // 0..3
    const startMonth = qIdx * 3;
    const first = new Date(year, startMonth, 1);
    const last = new Date(year, startMonth + 3, 0);
    const start = startOfDay(first);
    const end = endOfDay(last);
    const qLabel = `Q${qIdx + 1} ${year}`;
    return {
      period,
      offset,
      start,
      end,
      label: qLabel,
      sublabel: `${SHORT_MONTHS[startMonth]} – ${SHORT_MONTHS[startMonth + 2]} ${year}`,
    };
  }

  // annually
  const year = ref.getFullYear() + offset;
  const first = new Date(year, 0, 1);
  const last = new Date(year, 11, 31);
  return {
    period: 'annually',
    offset,
    start: startOfDay(first),
    end: endOfDay(last),
    label: `Year ${year}`,
    sublabel: `Jan – Dec ${year}`,
  };
}

function createEmptyBuckets(bounds: PeriodBounds): ReportBucket[] {
  const mk = (key: string, label: string): ReportBucket => ({
    key,
    label,
    grossRevenuePaise: 0,
    netSalesPaise: 0,
    gstPaise: 0,
    stockSpendPaise: 0,
    netProfitPaise: 0,
    billCount: 0,
  });

  if (bounds.period === 'today') {
    return [
      mk('morning', 'Morning (0–12)'),
      mk('afternoon', 'Afternoon (12–16)'),
      mk('evening', 'Evening (16–20)'),
      mk('night', 'Night (20–24)'),
    ];
  }

  if (bounds.period === 'weekly') {
    return WEEKDAYS.map((day, idx) => {
      const d = new Date(
        bounds.start.getFullYear(),
        bounds.start.getMonth(),
        bounds.start.getDate() + idx
      );
      return mk(`d-${idx}`, `${day} ${formatShortDate(d)}`);
    });
  }

  if (bounds.period === 'monthly') {
    const daysInMonth = bounds.end.getDate();
    const list: ReportBucket[] = [
      mk('w-0', 'Week 1 (1–7)'),
      mk('w-1', 'Week 2 (8–14)'),
      mk('w-2', 'Week 3 (15–21)'),
      mk('w-3', 'Week 4 (22–28)'),
    ];
    if (daysInMonth > 28) {
      list.push(mk('w-4', `Week 5 (29–${daysInMonth})`));
    }
    return list;
  }

  if (bounds.period === 'quarterly') {
    const startMonth = bounds.start.getMonth();
    return [0, 1, 2].map((i) => mk(`m-${i}`, FULL_MONTHS[startMonth + i]));
  }

  if (bounds.period === 'custom') {
    const startDay = new Date(bounds.start.getFullYear(), bounds.start.getMonth(), bounds.start.getDate());
    const endDay = new Date(bounds.end.getFullYear(), bounds.end.getMonth(), bounds.end.getDate());
    const totalDays = Math.max(1, Math.round((endDay.getTime() - startDay.getTime()) / 86400000) + 1);
    if (totalDays > 62) {
      const list: ReportBucket[] = [];
      const cursor = new Date(startDay.getFullYear(), startDay.getMonth(), 1);
      while (cursor.getTime() <= endDay.getTime()) {
        list.push(
          mk(
            `cm-${cursor.getFullYear()}-${cursor.getMonth()}`,
            `${SHORT_MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`
          )
        );
        cursor.setMonth(cursor.getMonth() + 1);
      }
      return list;
    }
    const list: ReportBucket[] = [];
    for (let i = 0; i < totalDays; i++) {
      const d = new Date(startDay.getFullYear(), startDay.getMonth(), startDay.getDate() + i);
      list.push(mk(`cd-${i}`, formatShortDate(d)));
    }
    return list;
  }

  // annually: 12 months
  return SHORT_MONTHS.map((m, idx) => mk(`m-${idx}`, m));
}

function getBucketIndex(date: Date, bounds: PeriodBounds): number {
  if (bounds.period === 'today') {
    const h = date.getHours();
    if (h < 12) return 0;
    if (h < 16) return 1;
    if (h < 20) return 2;
    return 3;
  }
  if (bounds.period === 'weekly') {
    return (date.getDay() + 6) % 7;
  }
  if (bounds.period === 'monthly') {
    return Math.min(4, Math.floor((date.getDate() - 1) / 7));
  }
  if (bounds.period === 'quarterly') {
    return Math.max(0, Math.min(2, date.getMonth() - bounds.start.getMonth()));
  }
  if (bounds.period === 'custom') {
    const startDay = new Date(bounds.start.getFullYear(), bounds.start.getMonth(), bounds.start.getDate());
    const endDay = new Date(bounds.end.getFullYear(), bounds.end.getMonth(), bounds.end.getDate());
    const totalDays = Math.max(1, Math.round((endDay.getTime() - startDay.getTime()) / 86400000) + 1);
    if (totalDays > 62) {
      return (
        (date.getFullYear() - startDay.getFullYear()) * 12 +
        (date.getMonth() - startDay.getMonth())
      );
    }
    const targetDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    return Math.max(0, Math.round((targetDay.getTime() - startDay.getTime()) / 86400000));
  }
  return date.getMonth();
}

export function computePeriodReport(
  allOrders: OrderRecord[],
  stockVariables: StockVariable[],
  period: ReportPeriod,
  offset = 0,
  referenceDate = new Date()
): PeriodReportMetrics {
  const bounds = getPeriodBounds(period, offset, referenceDate);
  return computeReportForBounds(allOrders, stockVariables, bounds);
}

function parseLocalYyyyMmDd(value: string, fallback: Date): Date {
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return fallback;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? fallback : d;
}

export function computeCustomRangeReport(
  allOrders: OrderRecord[],
  stockVariables: StockVariable[],
  fromDateStr: string,
  toDateStr: string
): PeriodReportMetrics {
  const today = new Date();
  let startDay = parseLocalYyyyMmDd(fromDateStr, today);
  let endDay = parseLocalYyyyMmDd(toDateStr, today);
  if (startDay.getTime() > endDay.getTime()) {
    [startDay, endDay] = [endDay, startDay];
  }
  const start = new Date(startDay.getFullYear(), startDay.getMonth(), startDay.getDate(), 0, 0, 0, 0);
  const end = new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate(), 23, 59, 59, 999);
  const label =
    start.toDateString() === end.toDateString()
      ? formatShortDate(start)
      : `${formatShortDate(start)} – ${formatShortDate(end)}`;
  return computeReportForBounds(allOrders, stockVariables, {
    period: 'custom',
    offset: 0,
    start,
    end,
    label,
    sublabel: `${fromDateStr} to ${toDateStr}`,
  });
}

function computeReportForBounds(
  allOrders: OrderRecord[],
  stockVariables: StockVariable[],
  bounds: PeriodBounds
): PeriodReportMetrics {
  const startMs = bounds.start.getTime();
  const endMs = bounds.end.getTime();

  const orders = allOrders.filter((o) => {
    if (o.baseStatus !== 'paid') return false;
    const ts = new Date(o.paidAt || o.createdAt).getTime();
    return Number.isFinite(ts) && ts >= startMs && ts <= endMs;
  });

  const buckets = createEmptyBuckets(bounds);

  let grossRevenuePaise = 0;
  let taxableNetSalesPaise = 0;
  let cgstPaise = 0;
  let sgstPaise = 0;
  let totalGstPaise = 0;
  let discountPaise = 0;
  let discountedCount = 0;
  let serviceChargePaise = 0;
  let totalTipsPaise = 0;

  const paymentModes: Record<PaymentMode, { count: number; totalPaise: number }> = {
    upi: { count: 0, totalPaise: 0 },
    card: { count: 0, totalPaise: 0 },
    cash: { count: 0, totalPaise: 0 },
    split: { count: 0, totalPaise: 0 },
  };

  const stationRevenue: Record<Station, { qty: number; totalPaise: number }> = {
    food: { qty: 0, totalPaise: 0 },
    beverage: { qty: 0, totalPaise: 0 },
    dessert: { qty: 0, totalPaise: 0 },
  };

  const itemAgg = new Map<
    string,
    { name: string; station: Station; qty: number; revenuePaise: number }
  >();

  for (const order of orders) {
    const orderGross = Math.round(Number(order.totalGrossPaise) || 0);
    const orderTaxable = Math.round(Number(order.taxableBasePaise) || 0);
    const orderCgst = Math.round(Number(order.cgstPaise) || 0);
    const orderSgst = Math.round(Number(order.sgstPaise) || 0);
    const orderGst = Math.round(Number(order.totalGstPaise) || 0);
    const orderDiscount = Math.round(Number(order.discountPaise) || 0);
    const orderServiceCharge = Math.round(Number(order.serviceChargePaise) || 0);
    const orderTip = Math.round(Number(order.tipPaise) || 0);

    grossRevenuePaise += orderGross;
    taxableNetSalesPaise += orderTaxable;
    cgstPaise += orderCgst;
    sgstPaise += orderSgst;
    totalGstPaise += orderGst;
    discountPaise += orderDiscount;
    if (orderDiscount > 0) discountedCount++;
    serviceChargePaise += orderServiceCharge;
    totalTipsPaise += orderTip;

    if (order.paymentMode === 'split' && order.splitPayments && order.splitPayments.length > 0) {
      paymentModes.split.count += 1;
      paymentModes.split.totalPaise += orderGross;
      for (const leg of order.splitPayments) {
        if (paymentModes[leg.method]) {
          paymentModes[leg.method].count += 1;
          paymentModes[leg.method].totalPaise += Math.round(Number(leg.amountPaise) || 0);
        }
      }
    } else if (order.paymentMode && paymentModes[order.paymentMode]) {
      paymentModes[order.paymentMode].count += 1;
      paymentModes[order.paymentMode].totalPaise += orderGross;
    }

    const orderDate = new Date(order.paidAt || order.createdAt);
    const bIdx = getBucketIndex(orderDate, bounds);
    if (buckets[bIdx]) {
      buckets[bIdx].grossRevenuePaise += orderGross;
      buckets[bIdx].netSalesPaise += orderTaxable;
      buckets[bIdx].gstPaise += orderGst;
      buckets[bIdx].billCount += 1;
    }

    for (const item of order.items) {
      const qty = Number(item.quantity) || 0;
      const lineSub = Math.round(Number(item.lineSubtotalPaise) || 0);
      if (stationRevenue[item.station]) {
        stationRevenue[item.station].qty += qty;
        stationRevenue[item.station].totalPaise += lineSub;
      }

      const existing = itemAgg.get(item.menuItemId);
      if (existing) {
        existing.qty += qty;
        existing.revenuePaise += lineSub;
      } else {
        itemAgg.set(item.menuItemId, {
          name: item.name,
          station: item.station,
          qty,
          revenuePaise: lineSub,
        });
      }
    }
  }

  // Aggregate stock spend entries falling in this period
  let stockSpendPaise = 0;
  const spendByVariable: VariableSpendSummary[] = [];

  for (const variable of stockVariables) {
    let varSpend = 0;
    let varCount = 0;

    for (const entry of variable.entries || []) {
      const ts = new Date(entry.spentAt).getTime();
      const amt = Math.round(Number(entry.amountPaise) || 0);
      if (Number.isFinite(ts) && ts >= startMs && ts <= endMs && amt > 0) {
        varSpend += amt;
        varCount += 1;
        const bIdx = getBucketIndex(new Date(ts), bounds);
        if (buckets[bIdx]) {
          buckets[bIdx].stockSpendPaise += amt;
        }
      }
    }

    if (varSpend > 0) {
      stockSpendPaise += varSpend;
      spendByVariable.push({
        variableId: variable.id,
        name: variable.name,
        amountPaise: varSpend,
        entryCount: varCount,
      });
    }
  }

  spendByVariable.sort((a, b) => b.amountPaise - a.amountPaise);

  for (const b of buckets) {
    b.netProfitPaise = b.netSalesPaise - b.stockSpendPaise;
  }

  let quarterlyRollup: ReportBucket[] | undefined;
  if (bounds.period === 'annually') {
    quarterlyRollup = [0, 1, 2, 3].map((q) => {
      const slice = buckets.slice(q * 3, q * 3 + 3);
      const gross = slice.reduce((s, b) => s + b.grossRevenuePaise, 0);
      const net = slice.reduce((s, b) => s + b.netSalesPaise, 0);
      const gst = slice.reduce((s, b) => s + b.gstPaise, 0);
      const spend = slice.reduce((s, b) => s + b.stockSpendPaise, 0);
      const bills = slice.reduce((s, b) => s + b.billCount, 0);
      return {
        key: `q-${q}`,
        label: `Q${q + 1} (${SHORT_MONTHS[q * 3]}–${SHORT_MONTHS[q * 3 + 2]})`,
        grossRevenuePaise: gross,
        netSalesPaise: net,
        gstPaise: gst,
        stockSpendPaise: spend,
        netProfitPaise: net - spend,
        billCount: bills,
      };
    });
  }

  const topItems = Array.from(itemAgg.values())
    .sort((a, b) => b.revenuePaise - a.revenuePaise || b.qty - a.qty)
    .slice(0, 8);

  const avgBillPaise =
    orders.length > 0 ? Math.round(grossRevenuePaise / orders.length) : 0;

  const netProfitPaise = taxableNetSalesPaise - stockSpendPaise;
  const profitMarginPercent =
    taxableNetSalesPaise > 0
      ? Math.round((netProfitPaise / taxableNetSalesPaise) * 1000) / 10
      : 0;

  return {
    bounds,
    orders,
    billCount: orders.length,
    grossRevenuePaise,
    taxableNetSalesPaise,
    cgstPaise,
    sgstPaise,
    totalGstPaise,
    discountPaise,
    discountedCount,
    serviceChargePaise,
    totalTipsPaise,
    avgBillPaise,
    stockSpendPaise,
    netProfitPaise,
    profitMarginPercent,
    paymentModes,
    stationRevenue,
    topItems,
    spendByVariable,
    buckets,
    quarterlyRollup,
  };
}

export interface ProjectionInputs {
  dailyOrders: number;
  avgBillRupees: number;
  operatingDaysPerWeek: number;
  dailyStockSpendRupees: number;
  gstPercent: number;
}

export interface ProjectionRow {
  id: 'weekly' | 'monthly' | 'quarterly' | 'annually';
  label: string;
  operatingDays: number;
  estimatedOrders: number;
  grossRevenuePaise: number;
  netRevenuePaise: number;
  gstPaise: number;
  stockSpendPaise: number;
  netProfitPaise: number;
  marginPercent: number;
}

export function calculateRevenueProjections(inputs: ProjectionInputs): ProjectionRow[] {
  const dailyOrders = Math.max(0, Number(inputs.dailyOrders) || 0);
  const avgBillPaise = Math.max(0, Math.round((Number(inputs.avgBillRupees) || 0) * 100));
  const opDays = Math.min(7, Math.max(1, Math.round(Number(inputs.operatingDaysPerWeek) || 7)));
  const dailySpendPaise = Math.max(
    0,
    Math.round((Number(inputs.dailyStockSpendRupees) || 0) * 100)
  );
  const gstPct = Math.min(28, Math.max(0, Number(inputs.gstPercent) || 0));

  const periods: Array<{
    id: ProjectionRow['id'];
    label: string;
    days: number;
  }> = [
    { id: 'weekly', label: 'Weekly', days: opDays },
    {
      id: 'monthly',
      label: 'Monthly',
      days: opDays === 7 ? 30 : Math.round((opDays * 52) / 12),
    },
    { id: 'quarterly', label: 'Quarterly', days: opDays * 13 },
    { id: 'annually', label: 'Annually', days: opDays === 7 ? 365 : opDays * 52 },
  ];

  return periods.map((p) => {
    const estimatedOrders = Math.round(dailyOrders * p.days);
    const grossRevenuePaise = estimatedOrders * avgBillPaise;
    const netRevenuePaise = Math.round(grossRevenuePaise / (1 + gstPct / 100));
    const gstPaise = grossRevenuePaise - netRevenuePaise;
    const stockSpendPaise = dailySpendPaise * p.days;
    const netProfitPaise = netRevenuePaise - stockSpendPaise;
    const marginPercent =
      netRevenuePaise > 0 ? Math.round((netProfitPaise / netRevenuePaise) * 1000) / 10 : 0;

    return {
      id: p.id,
      label: p.label,
      operatingDays: p.days,
      estimatedOrders,
      grossRevenuePaise,
      netRevenuePaise,
      gstPaise,
      stockSpendPaise,
      netProfitPaise,
      marginPercent,
    };
  });
}

export function buildReportCsv(restaurantName: string, report: PeriodReportMetrics): string {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const inr = (paise: number) => (paise / 100).toFixed(2);

  const lines: string[] = [
    [esc('Restaurant'), esc(restaurantName)].join(','),
    [esc('Report Period'), esc(`${report.bounds.label} (${report.bounds.sublabel})`)].join(','),
    [esc('Generated At'), esc(new Date().toISOString())].join(','),
    '',
    [esc('Summary Metric'), esc('Value')].join(','),
    [esc('Paid Bills'), report.billCount].join(','),
    [esc('Gross Revenue (incl. GST & Tips) (INR)'), inr(report.grossRevenuePaise)].join(','),
    [esc('Taxable Net Sales (INR)'), inr(report.taxableNetSalesPaise)].join(','),
    [esc('Service Charge (INR)'), inr(report.serviceChargePaise)].join(','),
    [esc('CGST (INR)'), inr(report.cgstPaise)].join(','),
    [esc('SGST (INR)'), inr(report.sgstPaise)].join(','),
    [esc('Total GST (INR)'), inr(report.totalGstPaise)].join(','),
    [esc('Tips Collected (INR)'), inr(report.totalTipsPaise)].join(','),
    [esc('Discounts Given (INR)'), inr(report.discountPaise)].join(','),
    [esc('Average Bill (INR)'), inr(report.avgBillPaise)].join(','),
    [esc('Stock Spend (INR)'), inr(report.stockSpendPaise)].join(','),
    [esc('Estimated Net Profit (Net Sales - Stock Spend) (INR)'), inr(report.netProfitPaise)].join(','),
    [esc('Profit Margin (%)'), `${report.profitMarginPercent}%`].join(','),
    '',
    [
      esc('Period Breakdown'),
      esc('Bills'),
      esc('Gross Revenue (INR)'),
      esc('Net Sales (INR)'),
      esc('GST (INR)'),
      esc('Stock Spend (INR)'),
      esc('Net Profit (INR)'),
    ].join(','),
    ...report.buckets.map((b) =>
      [
        esc(b.label),
        b.billCount,
        inr(b.grossRevenuePaise),
        inr(b.netSalesPaise),
        inr(b.gstPaise),
        inr(b.stockSpendPaise),
        inr(b.netProfitPaise),
      ].join(',')
    ),
    [
      esc('Total'),
      report.billCount,
      inr(report.grossRevenuePaise),
      inr(report.taxableNetSalesPaise),
      inr(report.totalGstPaise),
      inr(report.stockSpendPaise),
      inr(report.netProfitPaise),
    ].join(','),
  ];

  if (report.quarterlyRollup && report.quarterlyRollup.length > 0) {
    lines.push(
      '',
      [
        esc('Quarterly Rollup'),
        esc('Bills'),
        esc('Gross Revenue (INR)'),
        esc('Net Sales (INR)'),
        esc('GST (INR)'),
        esc('Stock Spend (INR)'),
        esc('Net Profit (INR)'),
      ].join(','),
      ...report.quarterlyRollup.map((q) =>
        [
          esc(q.label),
          q.billCount,
          inr(q.grossRevenuePaise),
          inr(q.netSalesPaise),
          inr(q.gstPaise),
          inr(q.stockSpendPaise),
          inr(q.netProfitPaise),
        ].join(',')
      ),
      [
        esc('Total'),
        report.billCount,
        inr(report.grossRevenuePaise),
        inr(report.taxableNetSalesPaise),
        inr(report.totalGstPaise),
        inr(report.stockSpendPaise),
        inr(report.netProfitPaise),
      ].join(',')
    );
  }

  lines.push(
    '',
    [esc('Payment Mode'), esc('Transactions'), esc('Amount (INR)')].join(','),
    [esc('UPI'), report.paymentModes.upi.count, inr(report.paymentModes.upi.totalPaise)].join(','),
    [esc('Card'), report.paymentModes.card.count, inr(report.paymentModes.card.totalPaise)].join(','),
    [esc('Cash'), report.paymentModes.cash.count, inr(report.paymentModes.cash.totalPaise)].join(','),
    [
      esc('Total'),
      report.paymentModes.upi.count +
        report.paymentModes.card.count +
        report.paymentModes.cash.count,
      inr(
        report.paymentModes.upi.totalPaise +
          report.paymentModes.card.totalPaise +
          report.paymentModes.cash.totalPaise
      ),
    ].join(',')
  );

  if (report.spendByVariable.length > 0) {
    lines.push(
      '',
      [esc('Stock Spend Variable'), esc('Entries'), esc('Amount (INR)')].join(','),
      ...report.spendByVariable.map((v) =>
        [esc(v.name), v.entryCount, inr(v.amountPaise)].join(',')
      ),
      [
        esc('Total'),
        report.spendByVariable.reduce((s, v) => s + v.entryCount, 0),
        inr(report.stockSpendPaise),
      ].join(',')
    );
  }

  if (report.orders.length > 0) {
    lines.push(
      '',
      [
        esc('Invoice #'),
        esc('Date & Time'),
        esc('Table / Source'),
        esc('Customer'),
        esc('Phone'),
        esc('Payment Mode'),
        esc('Taxable Net (INR)'),
        esc('CGST (INR)'),
        esc('SGST (INR)'),
        esc('Total GST (INR)'),
        esc('Tips (INR)'),
        esc('Grand Total (INR)'),
      ].join(','),
      ...report.orders.map((o) =>
        [
          esc(o.invoiceNumber || o.orderNumber),
          esc(o.paidAt || o.createdAt),
          esc(o.tableLabel),
          esc(o.customerName || ''),
          esc(o.customerPhone || ''),
          esc((o.paymentMode || '').toUpperCase()),
          inr(o.taxableBasePaise),
          inr(o.cgstPaise),
          inr(o.sgstPaise),
          inr(o.totalGstPaise),
          inr(o.tipPaise || 0),
          inr(o.totalGrossPaise),
        ].join(',')
      )
    );
  }

  return lines.join('\n');
}
