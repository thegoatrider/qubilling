import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  Check,
  ChefHat,
  Cloud,
  ExternalLink,
  LogOut,
  Pencil,
  Printer,
  RotateCcw,
  Settings,
  ShoppingBag,
  Smartphone,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import { usePosStore } from '../store/posStore';
import { useAuth } from '../store/authStore';

export const AppHeader: React.FC = () => {
  const {
    user,
    organizations,
    activeOrg,
    activeOutlet,
    rolePermissions,
    isDemoEngine,
    subscriptionCache,
    selectOutlet,
    signOut,
  } = useAuth();
  const {
    ownerId,
    outletId,
    state,
    isOnline,
    cloudStatus,
    cloudError,
    hardwarePrinter,
    updateRestaurantName,
    resetDemoData,
    demoResetting,
  } = usePosStore();
  const location = useLocation();

  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(state.restaurant.name);
  const [confirmReset, setConfirmReset] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!confirmReset) return;
    const timer = window.setTimeout(() => setConfirmReset(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmReset]);

  const handleHeaderDemoReset = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setConfirmReset(false);
    await resetDemoData();
  };

  useEffect(() => {
    setDraftName(state.restaurant.name);
  }, [state.restaurant.name]);

  useEffect(() => {
    if (editingName) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editingName]);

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

  const defaultGuestTable = state.tables[0];
  const guestTableNum = defaultGuestTable?.number ?? 1;
  const guestQuery = outletId
    ? `outlet=${encodeURIComponent(outletId)}`
    : `r=${encodeURIComponent(ownerId)}`;

  const allOutletOptions = organizations.flatMap((org) =>
    org.outlets.map((outlet) => ({
      orgId: org.id,
      orgName: org.name,
      outlet,
    }))
  );

  const navItems = [
    ...(rolePermissions.canAccessPos
      ? [
          {
            to: '/',
            label: 'POS',
            icon: ShoppingBag,
            badge: pendingGuestCount > 0 ? pendingGuestCount : undefined,
            badgeColor: 'bg-amber-500 text-white',
          },
        ]
      : []),
    ...(rolePermissions.canAccessKds
      ? [
          {
            to: '/kitchen',
            label: 'Kitchen',
            icon: ChefHat,
            badge: activeKotsCount > 0 ? activeKotsCount : undefined,
            badgeColor: 'bg-[#C2410C] text-white',
          },
        ]
      : []),
    ...(rolePermissions.canAccessGuestQr
      ? [
          {
            to: `/guest?${guestQuery}&table=${guestTableNum}`,
            label: defaultGuestTable ? `Guest T${guestTableNum}` : 'Guest QR',
            icon: Smartphone,
            matchPrefix: '/guest',
          },
        ]
      : []),
    ...(rolePermissions.canAccessReports
      ? [
          {
            to: '/reports',
            label: 'Reports',
            icon: BarChart3,
          },
        ]
      : []),
    ...(rolePermissions.canAccessAdmin
      ? [
          {
            to: '/admin',
            label: 'Admin',
            icon: Settings,
          },
        ]
      : []),
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-stone-200/90 bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-5">
        {/* Left: Editable Restaurant Name + Cloud Status */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#C2410C] text-sm font-bold text-white shadow-sm">
            {state.restaurant.name.slice(0, 1).toUpperCase()}
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {editingName && rolePermissions.canEditOrgSettings ? (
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
              ) : rolePermissions.canEditOrgSettings ? (
                <button
                  type="button"
                  onClick={() => setEditingName(true)}
                  title="Tap to rename your restaurant"
                  className="group flex max-w-[180px] items-center gap-1.5 rounded-lg px-1 py-0.5 text-left transition hover:bg-stone-100 sm:max-w-[260px]"
                >
                  <span className="truncate text-base font-bold tracking-tight text-zinc-900">
                    {state.restaurant.name}
                  </span>
                  <Pencil className="h-3.5 w-3.5 shrink-0 text-stone-400 transition group-hover:text-[#C2410C]" />
                </button>
              ) : (
                <span className="max-w-[180px] truncate px-1 py-0.5 text-base font-bold tracking-tight text-zinc-900 sm:max-w-[260px]">
                  {state.restaurant.name}
                </span>
              )}

              {isDemoEngine && (
                <span
                  title="Qubill Demo Engine — isolated demo organization (no customer data)"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold tracking-wide text-indigo-700"
                >
                  <Sparkles className="h-3 w-3" />
                  Demo Mode
                </span>
              )}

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
              ) : cloudStatus === 'error' ? (
                <span
                  title={cloudError || 'Cloud sync needs database migration'}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800"
                >
                  <AlertTriangle className="h-3 w-3" />
                  Sync Error
                </span>
              ) : null}
            </div>

            <p className="hidden truncate pl-1 text-[11px] text-stone-500 sm:block">
              {activeOutlet?.code ? `${activeOutlet.code} · ` : ''}
              {state.restaurant.gstin ? `GSTIN ${state.restaurant.gstin} · ` : ''}
              GST {state.pricing.foodGstPercent}%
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
          {rolePermissions.canAccessKds && rolePermissions.canAccessPos && (
            <a
              href="/kitchen"
              target="_blank"
              rel="noopener noreferrer"
              title="Open Kitchen Display in a new tab"
              className="hidden min-h-[40px] items-center gap-1 rounded-xl border border-stone-200 px-2.5 py-2 text-xs font-medium text-stone-600 transition hover:border-stone-300 hover:bg-stone-50 xl:inline-flex"
            >
              <span>Split Tab</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </nav>

        {/* Right: Demo Reset + Outlet Switcher + Direct Printer Status + Signed-in Account / Sign Out */}
        <div className="order-2 flex items-center gap-2 sm:order-3">
          {isDemoEngine && (
            <button
              type="button"
              disabled={demoResetting}
              onClick={() => void handleHeaderDemoReset()}
              title="Reset and seed sample demo menu, tables, stock & orders for this outlet"
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${
                confirmReset
                  ? 'border-indigo-500 bg-indigo-600 text-white hover:bg-indigo-700'
                  : 'border-indigo-200 bg-indigo-50/70 text-indigo-700 hover:border-indigo-300 hover:bg-indigo-100/80'
              }`}
            >
              <RotateCcw className={`h-3.5 w-3.5 ${demoResetting ? 'animate-spin' : ''}`} />
              <span className="hidden md:inline">
                {demoResetting
                  ? 'Seeding...'
                  : confirmReset
                  ? 'Confirm Reset?'
                  : 'Reset Demo'}
              </span>
            </button>
          )}
          {allOutletOptions.length > 1 && activeOrg && activeOutlet && (
            <select
              aria-label="Active outlet"
              value={`${activeOrg.id}::${activeOutlet.id}`}
              onChange={(e) => {
                const [nextOrgId, nextOutletId] = e.target.value.split('::');
                if (nextOrgId && nextOutletId) {
                  selectOutlet(nextOrgId, nextOutletId);
                }
              }}
              className="h-9 max-w-[180px] rounded-xl border border-stone-200 bg-stone-50 px-2.5 text-xs font-semibold text-zinc-800 outline-none transition hover:border-stone-300 focus:border-[#C2410C]"
            >
              {allOutletOptions.map(({ orgId, orgName, outlet }) => (
                <option key={outlet.id} value={`${orgId}::${outlet.id}`}>
                  {outlet.code ? `${outlet.code} · ` : ''}
                  {outlet.name}
                  {organizations.length > 1 ? ` (${orgName})` : ''}
                </option>
              ))}
            </select>
          )}
          {(hardwarePrinter.connected || hardwarePrinter.transport !== null || hardwarePrinter.savedPrinter !== null) &&
            (rolePermissions.canAccessAdmin ? (
              <Link
                to="/admin"
                title={
                  hardwarePrinter.connected
                    ? `1-click silent printing active: ${hardwarePrinter.deviceName}`
                    : `Bluetooth printer reconnecting: ${hardwarePrinter.deviceName || 'Printer'}`
                }
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-bold transition ${
                  hardwarePrinter.connected
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                }`}
              >
                <Printer className="h-3.5 w-3.5" />
                <span className="hidden md:inline">
                  {!hardwarePrinter.connected
                    ? 'Reconnecting...'
                    : hardwarePrinter.transport === 'bluetooth'
                    ? 'Bluetooth Ready'
                    : hardwarePrinter.transport === 'usb'
                    ? 'USB Ready'
                    : 'Printer Ready'}
                </span>
              </Link>
            ) : (
              <span
                title={
                  hardwarePrinter.connected
                    ? `1-click silent printing active: ${hardwarePrinter.deviceName}`
                    : `Bluetooth printer reconnecting: ${hardwarePrinter.deviceName || 'Printer'}`
                }
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-bold ${
                  hardwarePrinter.connected
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                <Printer className="h-3.5 w-3.5" />
                <span className="hidden md:inline">
                  {!hardwarePrinter.connected
                    ? 'Reconnecting...'
                    : hardwarePrinter.transport === 'bluetooth'
                    ? 'Bluetooth Ready'
                    : hardwarePrinter.transport === 'usb'
                    ? 'USB Ready'
                    : 'Printer Ready'}
                </span>
              </span>
            ))}
          {!isDemoEngine && rolePermissions.canManageSubscription && subscriptionCache && (
            <span
              title={`Plan: ${subscriptionCache.plan_name || subscriptionCache.status}${
                subscriptionCache.expires_at
                  ? ` · Expires ${new Date(subscriptionCache.expires_at).toLocaleDateString()}`
                  : ''
              }`}
              className="hidden items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] font-semibold text-stone-700 lg:inline-flex"
            >
              <span className="font-bold text-zinc-900">
                {subscriptionCache.plan_name ||
                  (subscriptionCache.status === 'trial' ? 'Trial' : subscriptionCache.status)}
              </span>
              {subscriptionCache.expires_at && (
                <span className="text-stone-500">
                  · Exp{' '}
                  {new Date(subscriptionCache.expires_at).toLocaleDateString(undefined, {
                    day: 'numeric',
                    month: 'short',
                  })}
                </span>
              )}
            </span>
          )}
          {!isDemoEngine && (
            <span
              title={`Signed in role: ${rolePermissions.label}`}
              className="hidden rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-stone-600 md:inline-block"
            >
              {rolePermissions.label}
            </span>
          )}
          {user?.email && (
            <span
              title={user.email}
              className="hidden max-w-[160px] truncate text-xs font-medium text-stone-500 xl:inline"
            >
              {user.email}
            </span>
          )}
          <button
            type="button"
            onClick={() => void signOut()}
            title="Sign out of QUBilling"
            className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-600 transition hover:border-red-200 hover:bg-red-50 hover:text-red-700"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </div>
    </header>
  );
};
