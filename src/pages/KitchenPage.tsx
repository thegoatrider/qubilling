import React, { useEffect, useMemo, useState } from 'react';
import {
  CakeSlice,
  CheckCircle2,
  ChefHat,
  Clock,
  Coffee,
  Flame,
  Printer,
  Radio,
  Utensils,
} from 'lucide-react';
import { useAuth } from '../store/authStore';
import { usePosStore } from '../store/posStore';
import { getNextKotStatus, type LocalKotTicket } from '../lib/kot-router';
import { buildKotPrintJob } from '../lib/printJobBuilders';
import { playKotPrintSound } from '../lib/soundEffects';
import type { KotStatus } from '../lib/kot-state-derivation';
import type { Station } from '../lib/pricing-tax-engine';
import { ThermalPrintModal } from '../components/ThermalPrintModal';

const STATIONS: Array<{
  id: Station;
  title: string;
  subtitle: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'food', title: 'Food Kitchen', subtitle: 'Hot line & grill', icon: Utensils },
  { id: 'beverage', title: 'Beverage Bar', subtitle: 'Espresso & cold bar', icon: Coffee },
  { id: 'dessert', title: 'Dessert Pass', subtitle: 'Pastry & plating', icon: CakeSlice },
];

// Simplified 2-action KDS: Accept -> Mark Ready (only 2 buttons!)
const STATUS_META: Record<
  KotStatus,
  { label: string; pillClass: string; ctaLabel?: string; ctaClass?: string }
> = {
  pending: {
    label: 'New',
    pillClass: 'bg-amber-100 text-amber-900 border-amber-200',
    ctaLabel: 'Accept',
    ctaClass: 'bg-[#C2410C] text-white hover:bg-[#9A3412]',
  },
  accepted: {
    label: 'Accepted',
    pillClass: 'bg-sky-100 text-sky-900 border-sky-200',
    ctaLabel: 'Mark Ready',
    ctaClass: 'bg-emerald-600 text-white hover:bg-emerald-700',
  },
  preparing: {
    label: 'Accepted',
    pillClass: 'bg-sky-100 text-sky-900 border-sky-200',
    ctaLabel: 'Mark Ready',
    ctaClass: 'bg-emerald-600 text-white hover:bg-emerald-700',
  },
  ready: {
    label: 'Ready',
    pillClass: 'bg-emerald-100 text-emerald-900 border-emerald-200',
  },
  served: {
    label: 'Ready',
    pillClass: 'bg-emerald-100 text-emerald-900 border-emerald-200',
  },
  rejected: {
    label: 'Rejected',
    pillClass: 'bg-red-100 text-red-700 border-red-200',
  },
};

function formatElapsed(createdAtIso: string, nowMs: number, endAtIso?: string): {
  text: string;
  minutes: number;
} {
  const startMs = new Date(createdAtIso).getTime();
  const refMs = endAtIso ? new Date(endAtIso).getTime() : nowMs;
  const diffSec = Math.max(0, Math.floor((refMs - startMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return {
    text: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
    minutes: mins,
  };
}

export const KitchenPage: React.FC = () => {
  const { canBill } = useAuth();
  const {
    state,
    hardwarePrinter,
    printJobsSilently,
    advanceKotStatus,
    incrementKotReprint,
    getDerivedOrder,
  } = usePosStore();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [showReady, setShowReady] = useState(false);
  const [previewKot, setPreviewKot] = useState<LocalKotTicket | null>(null);
  const [printToast, setPrintToast] = useState<string | null>(null);

  const handlePrintKotClick = async (ticket: LocalKotTicket) => {
    if (!canBill) return;
    if (state.printer.kotBuzzer) {
      playKotPrintSound();
    }
    if (hardwarePrinter.connected || hardwarePrinter.transport !== null || hardwarePrinter.savedPrinter !== null) {
      const updated = { ...ticket, reprintCount: (ticket.reprintCount || 0) + 1 };
      const res = await printJobsSilently([buildKotPrintJob(state.restaurant, updated)]);
      if (res.printed) {
        incrementKotReprint(ticket.id);
        const printerLabel =
          res.deviceName || hardwarePrinter.deviceName || hardwarePrinter.savedPrinter?.deviceName || 'Thermal Printer';
        setPrintToast(`Reprinted ${ticket.kotNumber} directly to ${printerLabel}`);
        setTimeout(() => setPrintToast(null), 3000);
        return;
      }
    }
    setPreviewKot(ticket);
  };

  // Live 1-second timer tick
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const isDoneStatus = (s: KotStatus) => s === 'ready' || s === 'served';

  const isSameLocalDay = (iso: string | undefined, refMs: number): boolean => {
    if (!iso) return false;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return false;
    const ref = new Date(refMs);
    return (
      d.getFullYear() === ref.getFullYear() &&
      d.getMonth() === ref.getMonth() &&
      d.getDate() === ref.getDate()
    );
  };

  const todayDayKey = (() => {
    const d = new Date(nowMs);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  })();

  const visibleKots = useMemo(() => {
    const refMs = Date.now();
    return state.kots
      .filter((k) => {
        if (k.status === 'rejected') return false;
        if (!isDoneStatus(k.status)) return true;
        if (!showReady) return false;
        return isSameLocalDay(k.readyAt || k.createdAt, refMs);
      })
      .sort((a, b) => {
        const aDone = isDoneStatus(a.status) ? 1 : 0;
        const bDone = isDoneStatus(b.status) ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        return aDone === 0
          ? new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
          : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [state.kots, showReady, todayDayKey]);

  const counts = useMemo(() => {
    const refMs = Date.now();
    let pending = 0;
    let accepted = 0;
    let ready = 0;
    for (const k of state.kots) {
      if (k.status === 'pending') pending++;
      else if (k.status === 'accepted' || k.status === 'preparing') accepted++;
      else if (
        (k.status === 'ready' || k.status === 'served') &&
        isSameLocalDay(k.readyAt || k.createdAt, refMs)
      ) {
        ready++;
      }
    }
    return { pending, accepted, ready };
  }, [state.kots, todayDayKey]);

  const livePreviewKot = previewKot
    ? state.kots.find((k) => k.id === previewKot.id) || previewKot
    : null;

  return (
    <div className="mx-auto max-w-[1600px] px-3 py-4 sm:px-5">
      {/* Top KDS Toolbar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white px-4 py-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <ChefHat className="h-5 w-5 text-[#C2410C]" />
            <h1 className="text-base font-bold text-zinc-900">Kitchen Display System (KDS)</h1>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
            <Radio className="h-3.5 w-3.5 animate-pulse" />
            Live tab sync
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {printToast && (
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200">
              <Printer className="h-3.5 w-3.5" />
              {printToast}
            </span>
          )}
          <div className="flex items-center gap-1.5 text-xs font-semibold tabular-nums">
            <span className="rounded-lg bg-amber-50 px-2.5 py-1 text-amber-800">
              New: {counts.pending}
            </span>
            <span className="rounded-lg bg-sky-50 px-2.5 py-1 text-sky-800">
              Accepted: {counts.accepted}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowReady((s) => !s)}
            className={`min-h-[36px] rounded-xl border px-3 text-xs font-semibold transition ${
              showReady
                ? 'border-zinc-900 bg-zinc-900 text-white'
                : 'border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100'
            }`}
          >
            {showReady ? `Showing Today's Ready (${counts.ready})` : `Show Ready (${counts.ready})`}
          </button>
        </div>
      </div>

      {/* 3 Station Columns */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {STATIONS.map((station) => {
          const Icon = station.icon;
          const tickets = visibleKots.filter((k) => k.station === station.id);
          const activeCount = tickets.filter((k) => !isDoneStatus(k.status)).length;

          return (
            <section
              key={station.id}
              className="flex min-h-[calc(100vh-195px)] flex-col rounded-2xl border border-stone-200/90 bg-stone-100/70 p-3"
            >
              {/* Column Header */}
              <div className="mb-3 flex items-center justify-between rounded-xl bg-white px-3.5 py-2.5 shadow-2xs">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
                    <Icon className="h-5 w-5" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-zinc-900">{station.title}</h2>
                    <p className="text-[11px] text-stone-500">{station.subtitle}</p>
                  </div>
                </div>
                <span className="flex h-7 min-w-[28px] items-center justify-center rounded-full bg-zinc-900 px-2 text-xs font-bold text-white tabular-nums">
                  {activeCount}
                </span>
              </div>

              {/* Ticket Stack */}
              <div className="space-y-3">
                {tickets.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-stone-300 bg-white/60 px-4 py-12 text-center">
                    <CheckCircle2 className="mb-2 h-7 w-7 text-stone-300" />
                    <p className="text-sm font-semibold text-stone-500">All clear</p>
                    <p className="mt-1 text-xs text-stone-400">
                      New {station.id} items from POS appear here instantly.
                    </p>
                  </div>
                ) : (
                  tickets.map((ticket) => {
                    const meta = STATUS_META[ticket.status];
                    const nextStatus =
                      ticket.status === 'preparing'
                        ? 'ready'
                        : getNextKotStatus(ticket.status);
                    const done = isDoneStatus(ticket.status);
                    const elapsed = formatElapsed(
                      ticket.createdAt,
                      nowMs,
                      done ? ticket.readyAt || ticket.servedAt : undefined
                    );
                    const timerColor = done
                      ? 'bg-stone-100 text-stone-500'
                      : elapsed.minutes >= 10
                      ? 'bg-red-100 text-red-700'
                      : elapsed.minutes >= 5
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-stone-100 text-zinc-800';

                    const parentOrder = state.orders.find((o) => o.id === ticket.orderId);
                    const derived = parentOrder ? getDerivedOrder(parentOrder) : null;

                    return (
                      <article
                        key={ticket.id}
                        className={`rounded-2xl border bg-white p-4 shadow-xs transition ${
                          done
                            ? 'border-emerald-200 opacity-75'
                            : ticket.status === 'pending'
                            ? 'border-orange-300 ring-1 ring-orange-200'
                            : 'border-sky-300 ring-1 ring-sky-100'
                        }`}
                      >
                        {/* Ticket Header */}
                        <div className="flex items-start justify-between gap-2 border-b border-stone-100 pb-2.5">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-base font-extrabold text-zinc-900">
                                {ticket.tableLabel}
                              </span>
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${meta.pillClass}`}
                              >
                                {meta.label}
                              </span>
                            </div>
                            <p className="mt-0.5 font-mono-receipt text-[11px] text-stone-500">
                              {ticket.kotNumber} · {ticket.orderNumber}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-mono-receipt text-xs font-bold tabular-nums ${timerColor}`}
                            >
                              <Clock className="h-3.5 w-3.5" />
                              {elapsed.text}
                            </span>
                            <button
                              type="button"
                              disabled={!canBill}
                              onClick={() => void handlePrintKotClick(ticket)}
                              title={
                                !canBill
                                  ? 'KDS actions locked — active Qubill plan required'
                                  : hardwarePrinter.connected
                                  ? 'Reprint KOT directly to connected thermal printer (1 click)'
                                  : 'Preview & print KOT ticket'
                              }
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-stone-200 text-stone-600 transition hover:border-stone-300 hover:bg-stone-50 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-40"
                              aria-label={`Print preview ${ticket.kotNumber}`}
                            >
                              <Printer className="h-4 w-4" />
                            </button>
                          </div>
                        </div>

                        {/* Order-wide note */}
                        {ticket.specialInstructions && (
                          <div className="mt-2.5 flex items-center gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900">
                            <Flame className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                            <span>{ticket.specialInstructions}</span>
                          </div>
                        )}

                        {/* Ticket Items */}
                        <ul className="mt-3 space-y-2">
                          {ticket.items.map((item, idx) => (
                            <li key={idx} className="flex items-start gap-2.5">
                              <span className="flex h-6 min-w-[28px] shrink-0 items-center justify-center rounded-md bg-stone-900 px-1.5 text-xs font-bold text-white tabular-nums">
                                {item.quantity}x
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-bold leading-snug text-zinc-900">
                                  {item.name}
                                </p>
                                {item.modifiers && item.modifiers.length > 0 && (
                                  <p className="mt-0.5 text-xs font-medium text-stone-600">
                                    + {item.modifiers.map((m) => m.name).join(', ')}
                                  </p>
                                )}
                                {item.specialInstructions && (
                                  <p className="mt-0.5 text-xs font-semibold text-[#C2410C]">
                                    Note: {item.specialInstructions}
                                  </p>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>

                        {/* Footer Workflow Action: ONLY Accept or Mark Ready */}
                        <div className="mt-4 flex items-center justify-between gap-2 border-t border-stone-100 pt-3">
                          {derived && (
                            <span className="text-[11px] font-medium text-stone-500">
                              Order:{' '}
                              <strong className="text-zinc-700 capitalize">
                                {derived.orderStatus === 'served'
                                  ? 'Ready'
                                  : derived.orderStatus.replace('_', ' ')}
                              </strong>
                            </span>
                          )}

                          {nextStatus && meta.ctaLabel ? (
                            <button
                              type="button"
                              disabled={!canBill}
                              onClick={() => {
                                if (!canBill) return;
                                advanceKotStatus(ticket.id, nextStatus);
                              }}
                              className={`min-h-[42px] min-w-[136px] rounded-xl px-4 text-sm font-bold shadow-xs transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${meta.ctaClass}`}
                            >
                              {meta.ctaLabel} →
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                              <CheckCircle2 className="h-4 w-4" />
                              Ready
                            </span>
                          )}
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>

      {/* KOT Print Preview Modal */}
      {livePreviewKot && (
        <ThermalPrintModal
          restaurant={state.restaurant}
          kots={[livePreviewKot]}
          initialTab={livePreviewKot.id}
          onClose={() => setPreviewKot(null)}
          onReprintKot={incrementKotReprint}
        />
      )}
    </div>
  );
};
