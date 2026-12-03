import React, { useMemo, useState } from 'react';
import {
  Banknote,
  BarChart3,
  CreditCard,
  Percent,
  Receipt,
  Smartphone,
  TrendingUp,
  UtensilsCrossed,
} from 'lucide-react';
import { usePosStore } from '../store/posStore';
import { formatPaiseInr, type Station } from '../lib/pricing-tax-engine';
import type { OrderRecord, PaymentMode } from '../data/seed';
import { ThermalPrintModal } from '../components/ThermalPrintModal';

export const ReportsPage: React.FC = () => {
  const { state, incrementKotReprint } = usePosStore();
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);

  const paidOrders = useMemo(
    () => state.orders.filter((o) => o.baseStatus === 'paid'),
    [state.orders]
  );

  const pendingOrdersCount = useMemo(
    () => state.orders.filter((o) => o.baseStatus === 'payment_pending').length,
    [state.orders]
  );

  const openHeldCount = useMemo(
    () => state.orders.filter((o) => o.baseStatus === 'held').length,
    [state.orders]
  );

  const metrics = useMemo(() => {
    let grossPaise = 0;
    let taxableBasePaise = 0;
    let cgstPaise = 0;
    let sgstPaise = 0;
    let totalGstPaise = 0;
    let discountPaise = 0;
    let discountedCount = 0;
    let serviceChargePaise = 0;

    const paymentModes: Record<PaymentMode, { count: number; totalPaise: number }> = {
      upi: { count: 0, totalPaise: 0 },
      card: { count: 0, totalPaise: 0 },
      cash: { count: 0, totalPaise: 0 },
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

    for (const order of paidOrders) {
      grossPaise += order.totalGrossPaise;
      taxableBasePaise += order.taxableBasePaise;
      cgstPaise += order.cgstPaise;
      sgstPaise += order.sgstPaise;
      totalGstPaise += order.totalGstPaise;
      discountPaise += order.discountPaise;
      if (order.discountPaise > 0) discountedCount++;
      serviceChargePaise += order.serviceChargePaise;

      if (order.paymentMode) {
        paymentModes[order.paymentMode].count += 1;
        paymentModes[order.paymentMode].totalPaise += order.totalGrossPaise;
      }

      for (const item of order.items) {
        stationRevenue[item.station].qty += item.quantity;
        stationRevenue[item.station].totalPaise += item.lineSubtotalPaise;

        const existing = itemAgg.get(item.menuItemId);
        if (existing) {
          existing.qty += item.quantity;
          existing.revenuePaise += item.lineSubtotalPaise;
        } else {
          itemAgg.set(item.menuItemId, {
            name: item.name,
            station: item.station,
            qty: item.quantity,
            revenuePaise: item.lineSubtotalPaise,
          });
        }
      }
    }

    const topItems = Array.from(itemAgg.values())
      .sort((a, b) => b.revenuePaise - a.revenuePaise || b.qty - a.qty)
      .slice(0, 8);

    const avgBillPaise =
      paidOrders.length > 0 ? Math.round(grossPaise / paidOrders.length) : 0;

    return {
      grossPaise,
      taxableBasePaise,
      cgstPaise,
      sgstPaise,
      totalGstPaise,
      discountPaise,
      discountedCount,
      serviceChargePaise,
      avgBillPaise,
      paymentModes,
      stationRevenue,
      topItems,
    };
  }, [paidOrders]);

  const paymentRows: Array<{
    id: PaymentMode;
    label: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'upi', label: 'UPI', icon: Smartphone },
    { id: 'card', label: 'Card', icon: CreditCard },
    { id: 'cash', label: 'Cash', icon: Banknote },
  ];

  const selectedOrderKots = selectedOrder
    ? state.kots.filter((k) => k.orderId === selectedOrder.id)
    : [];

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 px-3 py-5 sm:px-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-[#C2410C]" />
            <h1 className="text-lg font-extrabold tracking-tight text-zinc-900">
              Daily Sales &amp; Tax Report
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-stone-500">
            {state.restaurant.name} · GSTIN {state.restaurant.gstin} · Live local ledger (integer paise)
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-semibold">
          <span className="rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-zinc-700 tabular-nums">
            {paidOrders.length} Paid Bills
          </span>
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
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-stone-500">Gross Sales</span>
            <TrendingUp className="h-4 w-4 text-[#C2410C]" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-zinc-900 tabular-nums">
            {formatPaiseInr(metrics.grossPaise)}
          </p>
          <p className="mt-1 text-xs text-stone-500 tabular-nums">
            Avg ticket: {formatPaiseInr(metrics.avgBillPaise)}
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-stone-500">Taxable Net Sales</span>
            <Receipt className="h-4 w-4 text-stone-400" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-zinc-900 tabular-nums">
            {formatPaiseInr(metrics.taxableBasePaise)}
          </p>
          <p className="mt-1 text-xs text-stone-500 tabular-nums">
            Service Chg: {formatPaiseInr(metrics.serviceChargePaise)}
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-stone-500">
              Total GST ({state.pricing.foodGstPercent}%)
            </span>
            <span className="rounded-md bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-[#C2410C]">
              CGST + SGST
            </span>
          </div>
          <p className="mt-2 text-2xl font-extrabold text-zinc-900 tabular-nums">
            {formatPaiseInr(metrics.totalGstPaise)}
          </p>
          <p className="mt-1 text-xs text-stone-500 tabular-nums">
            CGST {formatPaiseInr(metrics.cgstPaise)} · SGST {formatPaiseInr(metrics.sgstPaise)}
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-stone-500">Discounts Given</span>
            <Percent className="h-4 w-4 text-stone-400" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-zinc-900 tabular-nums">
            {formatPaiseInr(metrics.discountPaise)}
          </p>
          <p className="mt-1 text-xs text-stone-500 tabular-nums">
            Applied on {metrics.discountedCount}{' '}
            {metrics.discountedCount === 1 ? 'bill' : 'bills'}
          </p>
        </div>
      </div>

      {/* Payment Modes + Station Mix */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
          <h2 className="mb-4 text-sm font-bold text-zinc-900">Payment Mode Breakdown</h2>
          <div className="space-y-4">
            {paymentRows.map((row) => {
              const Icon = row.icon;
              const stat = metrics.paymentModes[row.id];
              const pct =
                metrics.grossPaise > 0
                  ? Math.round((stat.totalPaise / metrics.grossPaise) * 100)
                  : 0;
              return (
                <div key={row.id}>
                  <div className="mb-1.5 flex items-center justify-between text-sm">
                    <div className="flex items-center gap-2 font-semibold text-zinc-800">
                      <Icon className="h-4 w-4 text-[#C2410C]" />
                      <span>{row.label}</span>
                      <span className="text-xs font-normal text-stone-500 tabular-nums">
                        ({stat.count} {stat.count === 1 ? 'bill' : 'bills'})
                      </span>
                    </div>
                    <div className="flex items-center gap-2 tabular-nums">
                      <span className="text-xs font-semibold text-stone-500">{pct}%</span>
                      <span className="font-bold text-zinc-900">
                        {formatPaiseInr(stat.totalPaise)}
                      </span>
                    </div>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-stone-100">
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

        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
          <h2 className="mb-4 text-sm font-bold text-zinc-900">Top Selling Items</h2>
          {metrics.topItems.length === 0 ? (
            <p className="py-8 text-center text-sm text-stone-400">No items sold yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-stone-100 text-[11px] font-semibold tracking-wider text-stone-400 uppercase">
                    <th className="pb-2">Item</th>
                    <th className="pb-2">Station</th>
                    <th className="pb-2 text-right">Qty</th>
                    <th className="pb-2 text-right">Net Sales</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {metrics.topItems.map((item, idx) => (
                    <tr key={item.name}>
                      <td className="py-2.5 pr-2 font-semibold text-zinc-900">
                        <span className="mr-2 text-xs text-stone-400 tabular-nums">
                          {idx + 1}.
                        </span>
                        {item.name}
                      </td>
                      <td className="py-2.5 pr-2">
                        <span className="rounded-md bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-600 capitalize">
                          {item.station}
                        </span>
                      </td>
                      <td className="py-2.5 text-right font-semibold text-stone-700 tabular-nums">
                        {item.qty}
                      </td>
                      <td className="py-2.5 text-right font-bold text-zinc-900 tabular-nums">
                        {formatPaiseInr(item.revenuePaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Recent Invoices Table */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-zinc-900">Today&apos;s GST Invoices</h2>
          <span className="text-xs text-stone-500">Tap any invoice to view/print 58mm receipt</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-stone-200 text-[11px] font-semibold tracking-wider text-stone-400 uppercase">
                <th className="pb-2.5">Invoice #</th>
                <th className="pb-2.5">Time</th>
                <th className="pb-2.5">Table / Source</th>
                <th className="pb-2.5">Mode</th>
                <th className="pb-2.5 text-right">GST</th>
                <th className="pb-2.5 text-right">Total</th>
                <th className="pb-2.5 text-right">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {paidOrders.map((order) => (
                <tr key={order.id} className="hover:bg-stone-50/80">
                  <td className="py-3 pr-3 font-mono-receipt text-xs font-bold text-zinc-900">
                    {order.invoiceNumber}
                  </td>
                  <td className="py-3 pr-3 text-xs text-stone-500 tabular-nums">
                    {new Date(order.paidAt || order.createdAt).toLocaleTimeString('en-IN', {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: true,
                    })}
                  </td>
                  <td className="py-3 pr-3 text-xs font-semibold text-zinc-800">
                    {order.tableLabel}
                    {order.source === 'guest' && (
                      <span className="ml-1.5 rounded bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-[#C2410C]">
                        Guest QR
                      </span>
                    )}
                  </td>
                  <td className="py-3 pr-3">
                    <span className="rounded-md bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-700 uppercase">
                      {order.paymentMode}
                    </span>
                  </td>
                  <td className="py-3 pr-3 text-right text-xs text-stone-600 tabular-nums">
                    {formatPaiseInr(order.totalGstPaise)}
                  </td>
                  <td className="py-3 pr-3 text-right font-bold text-zinc-900 tabular-nums">
                    {formatPaiseInr(order.totalGrossPaise)}
                  </td>
                  <td className="py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelectedOrder(order)}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition hover:border-[#C2410C] hover:text-[#C2410C]"
                    >
                      <UtensilsCrossed className="h-3.5 w-3.5" />
                      58mm
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {selectedOrder && (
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
