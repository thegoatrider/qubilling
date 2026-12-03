import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  BarChart3,
  Check,
  ChefHat,
  Cloud,
  ExternalLink,
  Pencil,
  Printer,
  RotateCcw,
  Settings,
  ShoppingBag,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { usePosStore } from '../store/posStore';

export const AppHeader: React.FC = () => {
  const {
    state,
    isOnline,
    cloudStatus,
    hardwarePrinter,
    updateRestaurantName,
    resetDemo,
  } = usePosStore();
  const location = useLocation();

  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(state.restaurant.name);
  const [confirmReset, setConfirmReset] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraftName(state.restaurant.name);
  }, [state.restaurant.name]);

  useEffect(() => {
    if (editingName) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editingName]);

  useEffect(() => {
    if (!confirmReset) return;
    const t = setTimeout(() => setConfirmReset(false), 4500);
    return () => clearTimeout(t);
  }, [confirmReset]);

  // Active KDS tickets = pending or accepted (Ready completes the 2-step KDS workflow)
  const activeKotsCount = state.kots.filter(
    (k) => k.status === 'pending' || k.status === 'accepted' || k.status === 'preparing'
  ).length;
  const pendingGuestCount = state.orders.filter(
    (o) => o.baseStatus === 'payment_pending'
  ).length;

  const commitName = () => {
    const trimmed = draftName.trim();
    if (trimmed) {
      updateRestaurantName(trimmed);
    } else {
      setDraftName(state.restaurant.name);
    }
    setEditingName(false);
  };

  const defaultGuestTable =
    state.tables.find((t) => t.number === 3) || state.tables[0];
  const guestTableNum = defaultGuestTable?.number ?? 1;

  const navItems = [
    {
      to: '/',
      label: 'POS',
      icon: ShoppingBag,
      badge: pendingGuestCount > 0 ? pendingGuestCount : undefined,
      badgeColor: 'bg-amber-500 text-white',
    },
    {
      to: '/kitchen',
      label: 'Kitchen',
      icon: ChefHat,
      badge: activeKotsCount > 0 ? activeKotsCount : undefined,
      badgeColor: 'bg-[#C2410C] text-white',
    },
    {
      to: `/guest?table=${guestTableNum}`,
      label: `Guest T${guestTableNum}`,
      icon: Smartphone,
      matchPrefix: '/guest',
    },
    {
      to: '/reports',
      label: 'Reports',
      icon: BarChart3,
    },
    {
      to: '/admin',
      label: 'Admin',
      icon: Settings,
    },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-stone-200/90 bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-5">
        {/* Left: Editable Restaurant Name + Demo Tag */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#C2410C] text-sm font-bold text-white shadow-sm">
            {state.restaurant.name.slice(0, 1).toUpperCase()}
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {editingName ? (
                <div className="flex items-center gap-1">
                  <input
                    ref={inputRef}
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitName();
                      if (e.key === 'Escape') {
                        setDraftName(state.restaurant.name);
                        setEditingName(false);
                      }
                    }}
                    onBlur={commitName}
                    maxLength={36}
                    aria-label="Restaurant name"
                    className="h-8 w-44 rounded-lg border border-[#C2410C] bg-orange-50/40 px-2 text-sm font-semibold text-zinc-900 outline-none sm:w-56"
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={commitName}
                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#C2410C] text-white"
                    aria-label="Save restaurant name"
                  >
                    <Check className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingName(true)}
                  title="Tap to rename restaurant for your client pitch"
                  className="group flex max-w-[180px] items-center gap-1.5 rounded-lg px-1 py-0.5 text-left transition hover:bg-stone-100 sm:max-w-[260px]"
                >
                  <span className="truncate text-base font-bold tracking-tight text-zinc-900">
                    {state.restaurant.name}
                  </span>
                  <Pencil className="h-3.5 w-3.5 shrink-0 text-stone-400 transition group-hover:text-[#C2410C]" />
                </button>
              )}

              <span className="shrink-0 rounded-full border border-orange-200 bg-orange-50 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-[#C2410C]">
                Demo build
              </span>

              {!isOnline ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-zinc-900 px-2 py-0.5 text-[11px] font-medium text-white">
                  <WifiOff className="h-3 w-3" />
                  Offline
                </span>
              ) : cloudStatus === 'connected' ? (
                <span
                  title="Live cloud sync active (Supabase)"
                  className="hidden shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 sm:inline-flex"
                >
                  <Cloud className="h-3 w-3" />
                  Cloud Live
                </span>
              ) : null}
            </div>

            <p className="hidden truncate pl-1 text-[11px] text-stone-500 sm:block">
              GSTIN {state.restaurant.gstin} · GST {state.pricing.foodGstPercent}%
              {state.pricing.serviceChargeEnabled && state.pricing.serviceChargePercent > 0
                ? ` · SC ${state.pricing.serviceChargePercent}%`
                : ''}
            </p>
          </div>
        </div>

        {/* Center: Primary Navigation */}
        <nav className="order-3 flex w-full items-center gap-1 overflow-x-auto pt-1 sm:order-2 sm:w-auto sm:pt-0">
          {navItems.map((item) => {
            const active = item.matchPrefix
              ? location.pathname.startsWith(item.matchPrefix)
              : location.pathname === item.to;
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`relative flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition ${
                  active
                    ? 'bg-[#C2410C] text-white shadow-sm'
                    : 'text-stone-600 hover:bg-stone-100 hover:text-zinc-900'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
                {item.badge !== undefined && (
                  <span
                    className={`ml-0.5 flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[11px] font-bold tabular-nums ${
                      active ? 'bg-white text-[#C2410C]' : item.badgeColor
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </Link>
            );
          })}
          <a
            href="/kitchen"
            target="_blank"
            rel="noopener noreferrer"
            title="Open Kitchen Display in a new tab to demo live sync"
            className="hidden min-h-[40px] items-center gap-1 rounded-xl border border-stone-200 px-2.5 py-2 text-xs font-medium text-stone-600 transition hover:border-stone-300 hover:bg-stone-50 xl:inline-flex"
          >
            <span>Split Tab</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </nav>

        {/* Right: Direct Printer Status + Reset Demo */}
        <div className="order-2 flex items-center gap-2 sm:order-3">
          {hardwarePrinter.connected && (
            <Link
              to="/admin"
              title={`1-click silent printing active: ${hardwarePrinter.deviceName}`}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100"
            >
              <Printer className="h-3.5 w-3.5" />
              <span className="hidden md:inline">
                {hardwarePrinter.transport === 'bluetooth'
                  ? 'Bluetooth Ready'
                  : hardwarePrinter.transport === 'usb'
                  ? 'USB Ready'
                  : 'Printer Ready'}
              </span>
            </Link>
          )}
          {confirmReset ? (
            <div className="flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 p-1">
              <button
                type="button"
                onClick={() => {
                  resetDemo();
                  setConfirmReset(false);
                }}
                className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-red-700"
              >
                Confirm Reset
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded-lg p-1 text-red-700 hover:bg-red-100"
                aria-label="Cancel reset"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              title="Reset demo data back to initial state"
              className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-600 transition hover:border-stone-300 hover:bg-stone-50 hover:text-zinc-900"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Reset demo</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
