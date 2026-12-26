import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Banknote,
  CheckCircle2,
  ChefHat,
  Clock,
  CreditCard,
  Minus,
  Plus,
  ShoppingBag,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  UtensilsCrossed,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ALL_BASE_PAYMENT_MODES,
  normalizeAcceptedPaymentModes,
  type BasePaymentMode,
  type MenuItem,
  type OrderRecord,
} from '../data/seed';
import {
  calculateOrderBill,
  formatPaiseInr,
  type LineItemInput,
  type Station,
} from '../lib/pricing-tax-engine';
import { deriveOrderStatus } from '../lib/kot-state-derivation';
import {
  fetchGuestRestaurantData,
  insertPublicGuestOrder,
  subscribeToGuestOrderUpdates,
  type PublicGuestRestaurantData,
} from '../lib/supabaseSync';
import { useAuth } from '../store/authStore';
import { ModifierModal } from '../components/ModifierModal';
import { triggerHaptic } from '../lib/haptics';

interface GuestCartLine extends LineItemInput {
  cartKey: string;
}

const PROGRESS_STEPS = [
  { key: 'payment_pending', label: 'Pay at Counter' },
  { key: 'paid', label: 'Sent to Kitchen' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'ready', label: 'Ready' },
] as const;

function getStepIndex(status: string): number {
  switch (status) {
    case 'payment_pending':
      return 0;
    case 'paid':
      return 1;
    case 'accepted':
    case 'preparing':
      return 2;
    case 'ready':
    case 'served':
      return 3;
    default:
      return 0;
  }
}

export const GuestPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const { user, activeOrg, activeOutlet } = useAuth();

  // Tenant resolution: prefer multi-outlet ?outlet=<outlet_id>, fall back to legacy ?r=<owner_id>
  // or the signed-in staff account's active outlet / owner.
  const paramOutletId = (searchParams.get('outlet') || '').trim();
  const paramOwnerId = (searchParams.get('r') || '').trim();
  const targetOutletId = paramOutletId || (!paramOwnerId ? activeOutlet?.id || '' : '');
  const targetOwnerId = paramOwnerId || (!targetOutletId ? activeOrg?.owner_id || user?.id || '' : '');
  const hasTarget = Boolean(targetOutletId || targetOwnerId);

  const [data, setData] = useState<PublicGuestRestaurantData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const [stationFilter, setStationFilter] = useState<'all' | Station>('all');
  const [orderType, setOrderType] = useState<'dine_in' | 'takeaway'>('dine_in');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [cart, setCart] = useState<GuestCartLine[]>([]);
  const [customizingItem, setCustomizingItem] = useState<MenuItem | null>(null);
  const [bagOpen, setBagOpen] = useState(false);
  const [orderNote, setOrderNote] = useState('');
  const [tipRupees, setTipRupees] = useState('');
  const [selectedPaymentMode, setSelectedPaymentMode] = useState<BasePaymentMode | null>(null);
  const [placingOrder, setPlacingOrder] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [justPlacedOrderNumber, setJustPlacedOrderNumber] = useState<string | null>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const refreshRestaurant = useCallback(async () => {
    if (!hasTarget) {
      setData(null);
      setLoading(false);
      return;
    }
    try {
      const res = await fetchGuestRestaurantData({
        outletId: targetOutletId || null,
        ownerId: targetOwnerId || null,
      });
      setData((prev) => (JSON.stringify(prev) === JSON.stringify(res) ? prev : res));
      setLoadError(null);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load menu');
    } finally {
      setLoading(false);
    }
  }, [hasTarget, targetOutletId, targetOwnerId]);

  useEffect(() => {
    setLoading(true);
    void refreshRestaurant();
    if (!hasTarget) return;
    const unsub = subscribeToGuestOrderUpdates(
      { outletId: targetOutletId || null, ownerId: targetOwnerId || null },
      () => {
        void refreshRestaurant();
      }
    );
    return unsub;
  }, [hasTarget, targetOutletId, targetOwnerId, refreshRestaurant]);

  const fallbackTableNumber = data?.tables[0]?.number ?? 1;
  const rawTableParam = searchParams.get('table');
  const rawTable = rawTableParam ? parseInt(rawTableParam, 10) : NaN;
  const tableNumber =
    Number.isFinite(rawTable) && rawTable >= 1 && rawTable <= 999
      ? rawTable
      : fallbackTableNumber;
  const matchedTable = data?.tables.find((t) => t.number === tableNumber);
  const dineInTableLabel = matchedTable?.label || `Table ${tableNumber}`;
  const activeOrderLabel = orderType === 'takeaway' ? 'Takeaway' : dineInTableLabel;

  const availablePaymentModes = useMemo<BasePaymentMode[]>(() => {
    const normalized = normalizeAcceptedPaymentModes(
      data?.restaurant.acceptedPaymentModes
    );
    const filtered = ALL_BASE_PAYMENT_MODES.filter((m) => normalized.includes(m));
    return filtered.length > 0 ? filtered : [...ALL_BASE_PAYMENT_MODES];
  }, [data?.restaurant.acceptedPaymentModes]);

  useEffect(() => {
    if (selectedPaymentMode && !availablePaymentModes.includes(selectedPaymentMode)) {
      setSelectedPaymentMode(null);
    }
  }, [availablePaymentModes, selectedPaymentMode]);

  const tableOrders = useMemo(
    () =>
      (data?.guestOrders || [])
        .filter(
          (o) =>
            o.source === 'guest' &&
            o.baseStatus !== 'cancelled' &&
            (orderType === 'takeaway'
              ? o.orderType === 'takeaway'
              : o.orderType === 'dine_in' && o.tableNumber === tableNumber)
        )
        .slice(0, 3),
    [data?.guestOrders, orderType, tableNumber]
  );

  const filteredMenu = useMemo(
    () =>
      (data?.menu || []).filter(
        (item) =>
          item.guestAvailable !== false &&
          (stationFilter === 'all' || item.station === stationFilter)
      ),
    [data?.menu, stationFilter]
  );

  const itemCountInCart = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of cart) {
      map.set(l.menuItemId, (map.get(l.menuItemId) || 0) + l.quantity);
    }
    return map;
  }, [cart]);

  const addToCart = (
    item: MenuItem,
    quantity = 1,
    modifiers?: Array<{ name: string; pricePaise: number }>,
    specialInstructions?: string,
    portion?: 'full' | 'half',
    overridePricePaise?: number
  ) => {
    const resolvedPortion: 'full' | 'half' = portion || 'full';
    const modSig = (modifiers || [])
      .map((m) => `${m.name}:${m.pricePaise}`)
      .sort()
      .join('|');
    const cartKey = `${item.id}::${resolvedPortion}__${modSig}__${(specialInstructions || '').trim()}`;
    const displayName = resolvedPortion === 'half' ? `${item.name} (Half)` : item.name;
    const unitPricePaise = overridePricePaise ?? item.pricePaise;
    setCart((prev) => {
      const existing = prev.find((l) => l.cartKey === cartKey);
      if (existing) {
        return prev.map((l) =>
          l.cartKey === cartKey ? { ...l, quantity: l.quantity + quantity } : l
        );
      }
      return [
        ...prev,
        {
          cartKey,
          menuItemId: item.id,
          name: displayName,
          portion,
          quantity,
          unitPricePaise,
          station: item.station,
          modifiers: modifiers && modifiers.length > 0 ? modifiers : undefined,
          specialInstructions,
        },
      ];
    });
  };

  const updateQty = (cartKey: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) => (l.cartKey === cartKey ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0)
    );
  };

  const adjustMenuItemQtyInline = (item: MenuItem, delta: 1 | -1) => {
    const baseKey = `${item.id}____`;
    setCart((prev) => {
      const baseLine = prev.find((l) => l.cartKey === baseKey);
      if (baseLine) {
        return prev
          .map((l) =>
            l.cartKey === baseKey ? { ...l, quantity: l.quantity + delta } : l
          )
          .filter((l) => l.quantity > 0);
      }
      for (let i = prev.length - 1; i >= 0; i--) {
        if (prev[i].menuItemId === item.id) {
          const targetKey = prev[i].cartKey;
          return prev
            .map((l) =>
              l.cartKey === targetKey ? { ...l, quantity: l.quantity + delta } : l
            )
            .filter((l) => l.quantity > 0);
        }
      }
      if (delta > 0) {
        return [
          ...prev,
          {
            cartKey: baseKey,
            menuItemId: item.id,
            name: item.name,
            quantity: 1,
            unitPricePaise: item.pricePaise,
            station: item.station,
          },
        ];
      }
      return prev;
    });
  };

  const pricing = data?.pricing ?? {
    foodGstPercent: 5,
    serviceChargePercent: 0,
    serviceChargeEnabled: false,
  };

  const tipPaise = useMemo(() => {
    const n = parseFloat(tipRupees);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n * 100);
  }, [tipRupees]);

  const bill = useMemo(
    () => calculateOrderBill(cart, pricing, undefined, tipPaise),
    [cart, pricing, tipPaise]
  );
  const totalQty = cart.reduce((s, l) => s + l.quantity, 0);

  const handlePlaceOrder = async () => {
    if (cart.length === 0 || !data || !data.ownerId) return;
    const cleanName = customerName.trim();
    const phoneDigits = customerPhone.replace(/\D/g, '');
    if (!cleanName) {
      setPlaceError('Please enter your name before placing the order.');
      return;
    }
    if (phoneDigits.length < 10) {
      setPlaceError('Please enter a valid 10-digit phone number.');
      return;
    }
    if (!selectedPaymentMode || !availablePaymentModes.includes(selectedPaymentMode)) {
      setPlaceError('Please select a payment method before placing your order.');
      return;
    }

    setPlaceError(null);
    setPlacingOrder(true);
    try {
      const now = new Date();
      const suffix = String(now.getTime()).slice(-4);
      const orderNumber = `QR-${suffix}`;
      const orderId = `ord_guest_${now.getTime()}_${Math.random().toString(36).slice(2, 6)}`;
      const lineInputs = cart.map(({ cartKey: _k, ...rest }) => rest);
      const computed = calculateOrderBill(lineInputs, data.pricing, undefined, tipPaise);

      const newOrder: OrderRecord = {
        id: orderId,
        orderNumber,
        source: 'guest',
        orderType,
        tableNumber: orderType === 'dine_in' ? tableNumber : undefined,
        tableLabel: orderType === 'takeaway' ? 'Takeaway' : dineInTableLabel,
        customerName: cleanName,
        customerPhone: customerPhone.trim(),
        baseStatus: 'payment_pending',
        paymentMode: selectedPaymentMode,
        items: computed.lineItems,
        subtotalPaise: computed.subtotalPaise,
        discountPaise: 0,
        serviceChargePaise: computed.serviceChargePaise,
        serviceChargePercent: data.pricing.serviceChargePercent,
        taxableBasePaise: computed.taxableBasePaise,
        cgstPaise: computed.cgstPaise,
        sgstPaise: computed.sgstPaise,
        totalGstPaise: computed.totalGstPaise,
        gstPercent: data.pricing.foodGstPercent,
        tipPaise: computed.tipPaise,
        totalGrossPaise: computed.totalGrossPaise,
        specialInstructions: orderNote.trim() || undefined,
        createdAt: now.toISOString(),
      };

      await insertPublicGuestOrder(
        {
          ownerId: data.ownerId,
          organizationId: data.organizationId ?? null,
          outletId: data.outletId ?? null,
        },
        newOrder
      );

      setData((prev) =>
        prev ? { ...prev, guestOrders: [newOrder, ...prev.guestOrders] } : prev
      );
      setCart([]);
      setOrderNote('');
      setTipRupees('');
      setSelectedPaymentMode(null);
      setBagOpen(false);
      setJustPlacedOrderNumber(orderNumber);
      triggerHaptic('success');
    } catch (err: unknown) {
      setPlaceError(
        err instanceof Error ? err.message : 'Could not place order. Please try again.'
      );
    } finally {
      setPlacingOrder(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F6F3] px-4">
        <div className="text-center">
          <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-3 border-stone-200 border-t-[#C2410C]" />
          <p className="text-xs font-semibold text-stone-500">Loading restaurant menu...</p>
        </div>
      </div>
    );
  }

  if (!hasTarget || !data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F6F3] px-4">
        <div className="w-full max-w-sm rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-xs">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-50 text-[#C2410C]">
            <UtensilsCrossed className="h-6 w-6" />
          </div>
          <h1 className="text-base font-extrabold text-zinc-900">
            {loadError ? 'Unable to Load Menu' : 'Invalid Table QR Link'}
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-stone-500">
            {loadError
              ? loadError
              : 'Please scan the QR code placed on your restaurant table to open the ordering menu.'}
          </p>
          {user && (
            <Link
              to="/admin"
              className="mt-4 inline-flex min-h-[40px] items-center justify-center rounded-xl bg-[#C2410C] px-4 text-xs font-bold text-white hover:bg-[#9A3412]"
            >
              Back to Admin
            </Link>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F6F3] pb-28">
      {/* Guest Header */}
      <header className="sticky top-0 z-20 border-b border-stone-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-base font-extrabold tracking-tight text-zinc-900">
                {data.restaurant.name}
              </h1>
              {!isOnline && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-zinc-900 px-2 py-0.5 text-[10px] font-semibold text-white">
                  <WifiOff className="h-3 w-3" />
                  Offline
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-stone-500">
              Self-Order Menu · GST {data.pricing.foodGstPercent}% extra
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="inline-flex rounded-xl border border-stone-200 bg-stone-100 p-0.5">
              <button
                type="button"
                onClick={() => setOrderType('dine_in')}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                  orderType === 'dine_in'
                    ? 'bg-[#C2410C] text-white shadow-xs'
                    : 'text-stone-600 hover:text-zinc-900'
                }`}
              >
                {dineInTableLabel}
              </button>
              <button
                type="button"
                onClick={() => setOrderType('takeaway')}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                  orderType === 'takeaway'
                    ? 'bg-[#C2410C] text-white shadow-xs'
                    : 'text-stone-600 hover:text-zinc-900'
                }`}
              >
                Takeaway
              </button>
            </div>
            {user && (
              <Link
                to="/"
                title="Back to Staff POS"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-stone-200 px-2 text-xs font-semibold text-stone-600 hover:bg-stone-100"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                POS
              </Link>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-2xl px-4 pt-4">
        {/* Confirmation Toast Banner */}
        {justPlacedOrderNumber && (
          <div className="mb-4 flex items-start justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-xs">
            <div className="flex items-start gap-2.5">
              <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div>
                <p className="text-sm font-bold text-amber-950">
                  Order {justPlacedOrderNumber} sent to counter!
                </p>
                <p className="mt-0.5 text-xs text-amber-800">
                  Status is <strong>Pending Payment</strong>. Once staff tap Paid on POS, your order
                  will fire directly to the kitchen.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setJustPlacedOrderNumber(null)}
              className="text-amber-700 hover:text-amber-950"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Live Guest Order Tracker(s) */}
        {tableOrders.length > 0 && (
          <div className="mb-5 space-y-3">
            <p className="text-xs font-bold tracking-wider text-stone-500 uppercase">
              Your {activeOrderLabel} Orders (Live Status)
            </p>
            {tableOrders.map((order) => {
              const orderKots = data.kots.filter((k) => k.orderId === order.id);
              const derived = deriveOrderStatus(order.baseStatus, orderKots);
              const stepIdx = getStepIndex(derived.orderStatus);
              return (
                <div
                  key={order.id}
                  className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-zinc-900">
                        {order.orderNumber}
                      </span>
                      {order.paymentMode && (
                        <span className="rounded-md bg-stone-100 px-2 py-0.5 text-[10px] font-bold tracking-wide text-stone-700 uppercase">
                          {order.paymentMode}
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          derived.orderStatus === 'payment_pending'
                            ? 'bg-amber-100 text-amber-900'
                            : derived.orderStatus === 'served'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-orange-100 text-[#C2410C]'
                        }`}
                      >
                        {derived.orderStatus === 'payment_pending' ? (
                          <>
                            <Clock className="h-3 w-3" /> Pending Payment
                          </>
                        ) : derived.orderStatus === 'served' ? (
                          <>
                            <CheckCircle2 className="h-3 w-3" /> Served
                          </>
                        ) : (
                          <>
                            <ChefHat className="h-3 w-3" />{' '}
                            {derived.orderStatus === 'paid'
                              ? 'Sent to Kitchen'
                              : derived.orderStatus.charAt(0).toUpperCase() +
                                derived.orderStatus.slice(1)}
                          </>
                        )}
                      </span>
                    </div>
                    <span className="text-sm font-bold text-zinc-900 tabular-nums">
                      {formatPaiseInr(order.totalGrossPaise)}
                    </span>
                  </div>

                  <p className="mt-1.5 text-xs text-stone-500">
                    {order.items.map((i) => `${i.quantity}x ${i.name}`).join(' · ')}
                  </p>

                  {/* 4-step visual progress bar */}
                  <div className="mt-3 grid grid-cols-4 gap-1.5">
                    {PROGRESS_STEPS.map((st, idx) => {
                      const done = idx <= stepIdx;
                      return (
                        <div key={st.key} className="space-y-1">
                          <div
                            className={`h-1.5 rounded-full transition-colors ${
                              done ? 'bg-[#C2410C]' : 'bg-stone-200'
                            }`}
                          />
                          <p
                            className={`truncate text-[10px] font-semibold ${
                              done ? 'text-zinc-800' : 'text-stone-400'
                            }`}
                          >
                            {st.label}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Station Filter Pills */}
        <div className="mb-4 flex items-center gap-1.5 overflow-x-auto pb-1">
          {(
            [
              { id: 'all', label: 'All Menu' },
              { id: 'food', label: 'Food' },
              { id: 'beverage', label: 'Beverage' },
              { id: 'dessert', label: 'Dessert' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStationFilter(tab.id)}
              className={`min-h-[40px] shrink-0 rounded-xl px-4 text-sm font-semibold transition ${
                stationFilter === tab.id
                  ? 'bg-zinc-900 text-white'
                  : 'border border-stone-200 bg-white text-stone-600'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Menu List */}
        {filteredMenu.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-stone-300 bg-white px-5 py-12 text-center">
            <p className="text-sm font-bold text-zinc-800">Menu is currently empty</p>
            <p className="mt-1 text-xs text-stone-500">
              {data.menu.length === 0
                ? 'This restaurant has not added menu items yet.'
                : 'No items available in this category.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredMenu.map((item) => {
              const qty = itemCountInCart.get(item.id) || 0;
              const hasMods = Boolean(item.modifiers && item.modifiers.length > 0);
              const hasHalf = Boolean(item.hasHalf && item.halfPricePaise != null);
              const needsModal = hasMods || hasHalf;
              return (
                <div
                  key={item.id}
                  onClick={() => {
                    if (needsModal) setCustomizingItem(item);
                    else addToCart(item, 1);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (needsModal) setCustomizingItem(item);
                      else addToCart(item, 1);
                    }
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-4 rounded-2xl border bg-white p-4 transition active:scale-[0.99] ${
                    qty > 0 ? 'border-[#C2410C] ring-1 ring-[#C2410C]/15' : 'border-stone-200'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex items-center gap-2">
                      <span
                        className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-xs border ${
                          item.isVeg ? 'border-emerald-600' : 'border-red-600'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            item.isVeg ? 'bg-emerald-600' : 'bg-red-600'
                          }`}
                        />
                      </span>
                      <span className="text-[11px] font-semibold tracking-wider text-stone-400 uppercase">
                        {item.station}
                      </span>
                      {item.popular && (
                        <span className="rounded-md bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-[#C2410C]">
                          Popular
                        </span>
                      )}
                    </div>
                    <h3 className="text-[15px] font-bold text-zinc-900">{item.name}</h3>
                    <p className="mt-0.5 text-xs leading-relaxed text-stone-500">
                      {item.description}
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-sm font-extrabold text-zinc-900 tabular-nums">
                        {formatPaiseInr(item.pricePaise, true)}
                      </span>
                      {hasHalf && item.halfPricePaise != null && (
                        <span className="rounded-md bg-orange-50 px-1.5 py-0.5 text-[11px] font-bold text-[#C2410C] tabular-nums">
                          Half {formatPaiseInr(item.halfPricePaise, true)}
                        </span>
                      )}
                      {hasMods && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-500">
                          <SlidersHorizontal className="h-3 w-3" />
                          Customizable
                        </span>
                      )}
                    </div>
                  </div>

                  {qty > 0 ? (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex h-10 shrink-0 items-center rounded-xl bg-[#C2410C] p-0.5 text-white shadow-xs"
                    >
                      <button
                        type="button"
                        onClick={() => adjustMenuItemQtyInline(item, -1)}
                        className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-white/15"
                        aria-label={`Decrease quantity of ${item.name}`}
                      >
                        <Minus className="h-4 w-4 stroke-[2.5]" />
                      </button>
                      <span className="min-w-[26px] text-center text-sm font-extrabold tabular-nums">
                        {qty}
                      </span>
                      <button
                        type="button"
                        onClick={() => adjustMenuItemQtyInline(item, 1)}
                        className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-white/15"
                        aria-label={`Increase quantity of ${item.name}`}
                      >
                        <Plus className="h-4 w-4 stroke-[2.5]" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (hasMods) setCustomizingItem(item);
                        else adjustMenuItemQtyInline(item, 1);
                      }}
                      className="flex min-h-[42px] min-w-[78px] shrink-0 items-center justify-center gap-1 rounded-xl border border-[#C2410C]/40 bg-orange-50 px-3 text-sm font-bold text-[#C2410C] transition hover:bg-[#C2410C] hover:text-white"
                    >
                      Add +
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Sticky Bottom Bag CTA */}
      {totalQty > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-stone-200 bg-white/95 p-3 backdrop-blur-md">
          <div className="mx-auto max-w-2xl">
            <button
              type="button"
              onClick={() => {
                setPlaceError(null);
                setBagOpen(true);
              }}
              className="flex min-h-[52px] w-full items-center justify-between rounded-2xl bg-[#C2410C] px-5 text-white shadow-lg transition hover:bg-[#9A3412] active:scale-[0.99]"
            >
              <div className="flex items-center gap-2.5">
                <ShoppingBag className="h-5 w-5" />
                <span className="text-sm font-bold">
                  {totalQty} {totalQty === 1 ? 'item' : 'items'} · {activeOrderLabel}
                </span>
              </div>
              <span className="text-base font-extrabold tabular-nums">
                Review Order · {formatPaiseInr(bill.totalGrossPaise)}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Modifier Modal */}
      {customizingItem && (
        <ModifierModal
          item={customizingItem}
          onClose={() => setCustomizingItem(null)}
          onConfirm={({ item, portion, unitPricePaise, quantity, modifiers, specialInstructions }) => {
            addToCart(item, quantity, modifiers, specialInstructions, portion, unitPricePaise);
            setCustomizingItem(null);
          }}
        />
      )}

      {/* Review & Place Order Modal */}
      {bagOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/50 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={() => setBagOpen(false)}
        >
          <div
            className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4">
              <div>
                <h2 className="text-base font-bold text-zinc-900">
                  {activeOrderLabel} Order Summary
                </h2>
                <p className="text-xs text-stone-500">
                  Order goes to POS as &ldquo;Pending Payment&rdquo;
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBagOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="thin-scroll flex-1 space-y-2.5 overflow-y-auto px-5 py-4">
              {placeError && (
                <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{placeError}</span>
                </div>
              )}

              {bill.lineItems.map((line, idx) => {
                const c = cart[idx];
                return (
                  <div
                    key={c.cartKey}
                    className="flex items-center justify-between gap-3 rounded-xl border border-stone-100 bg-stone-50 p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-zinc-900">{line.name}</p>
                      {line.modifiers && line.modifiers.length > 0 && (
                        <p className="text-xs text-stone-500">
                          + {line.modifiers.map((m) => m.name).join(', ')}
                        </p>
                      )}
                      <p className="mt-0.5 text-xs font-semibold text-zinc-700 tabular-nums">
                        {formatPaiseInr(line.lineSubtotalPaise)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 rounded-lg border border-stone-200 bg-white p-0.5">
                      <button
                        type="button"
                        onClick={() => updateQty(c.cartKey, -1)}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-stone-700 hover:bg-stone-100"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-6 text-center text-sm font-bold tabular-nums">
                        {line.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(c.cartKey, 1)}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-stone-700 hover:bg-stone-100"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}

              <div className="grid grid-cols-2 gap-2 rounded-xl bg-stone-100 p-1">
                <button
                  type="button"
                  onClick={() => setOrderType('dine_in')}
                  className={`rounded-lg py-2 text-xs font-bold transition ${
                    orderType === 'dine_in'
                      ? 'bg-white text-[#C2410C] shadow-xs'
                      : 'text-stone-600 hover:text-zinc-900'
                  }`}
                >
                  Dine-In ({dineInTableLabel})
                </button>
                <button
                  type="button"
                  onClick={() => setOrderType('takeaway')}
                  className={`rounded-lg py-2 text-xs font-bold transition ${
                    orderType === 'takeaway'
                      ? 'bg-white text-[#C2410C] shadow-xs'
                      : 'text-stone-600 hover:text-zinc-900'
                  }`}
                >
                  Takeaway (No Table)
                </button>
              </div>

              <div className="space-y-2 rounded-xl border border-stone-200 bg-stone-50/70 p-3">
                <p className="text-[11px] font-bold tracking-wide text-stone-600 uppercase">
                  Your Details <span className="text-red-600">*</span>
                </p>
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => {
                    setCustomerName(e.target.value);
                    if (placeError) setPlaceError(null);
                  }}
                  placeholder="Your full name *"
                  aria-label="Your name"
                  className="h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm outline-none focus:border-[#C2410C]"
                />
                <input
                  type="tel"
                  inputMode="tel"
                  value={customerPhone}
                  onChange={(e) => {
                    setCustomerPhone(e.target.value);
                    if (placeError) setPlaceError(null);
                  }}
                  placeholder="Phone number (10 digits) *"
                  aria-label="Your phone number"
                  className="h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm tabular-nums outline-none focus:border-[#C2410C]"
                />
              </div>

              <div className="space-y-2 rounded-xl border border-stone-200 bg-stone-50/70 p-3">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-bold tracking-wide text-stone-600 uppercase">
                    Payment Method <span className="text-red-600">*</span>
                  </p>
                  {!selectedPaymentMode && (
                    <span className="text-[11px] font-medium text-amber-700">
                      Required
                    </span>
                  )}
                </div>
                <div
                  className={`grid gap-2 ${
                    availablePaymentModes.length === 1
                      ? 'grid-cols-1'
                      : availablePaymentModes.length === 2
                      ? 'grid-cols-2'
                      : 'grid-cols-3'
                  }`}
                >
                  {availablePaymentModes.map((mode) => {
                    const meta =
                      mode === 'upi'
                        ? { label: 'UPI', icon: Smartphone }
                        : mode === 'card'
                        ? { label: 'Card', icon: CreditCard }
                        : { label: 'Cash', icon: Banknote };
                    const Icon = meta.icon;
                    const active = selectedPaymentMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          setSelectedPaymentMode(mode);
                          if (placeError) setPlaceError(null);
                        }}
                        className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition ${
                          active
                            ? 'border-[#C2410C] bg-orange-50 text-[#C2410C] shadow-2xs'
                            : 'border-stone-200 bg-white text-stone-700 hover:border-stone-300'
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <input
                type="text"
                value={orderNote}
                onChange={(e) => setOrderNote(e.target.value)}
                placeholder="Any allergies or special request? (optional)"
                maxLength={80}
                className="h-11 w-full rounded-xl border border-stone-200 px-3.5 text-sm outline-none focus:border-[#C2410C]"
              />

              <div className="mb-4">
                <label className="mb-1.5 block text-xs font-semibold text-stone-600">
                  Add a Tip (Optional)
                </label>
                <div className="flex items-center gap-1.5">
                  {[0, 20, 50, 100].map((amt) => {
                    const active = (amt === 0 && tipPaise === 0) || tipPaise === amt * 100;
                    return (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setTipRupees(amt === 0 ? '' : String(amt))}
                        className={`min-h-[36px] rounded-xl px-3 text-xs font-semibold transition ${
                          active
                            ? 'bg-[#C2410C] text-white'
                            : 'border border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                        }`}
                      >
                        {amt === 0 ? 'No Tip' : `₹${amt}`}
                      </button>
                    );
                  })}
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={tipRupees}
                    onChange={(e) => setTipRupees(e.target.value)}
                    placeholder="Custom ₹"
                    aria-label="Custom tip in rupees"
                    className="h-9 min-w-0 flex-1 rounded-xl border border-stone-200 bg-stone-50/70 px-2.5 text-right text-xs font-bold tabular-nums outline-none focus:border-[#C2410C] focus:bg-white"
                  />
                </div>
              </div>

              <div className="space-y-1 rounded-xl bg-stone-50 p-3 text-xs text-stone-600 tabular-nums">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>{formatPaiseInr(bill.subtotalPaise)}</span>
                </div>
                {bill.serviceChargePaise > 0 && (
                  <div className="flex justify-between">
                    <span>Service Charge ({data.pricing.serviceChargePercent}%)</span>
                    <span>{formatPaiseInr(bill.serviceChargePaise)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>GST ({data.pricing.foodGstPercent}%)</span>
                  <span>{formatPaiseInr(bill.totalGstPaise)}</span>
                </div>
                {bill.tipPaise > 0 && (
                  <div className="flex justify-between font-medium text-emerald-700">
                    <span>Tip</span>
                    <span>{formatPaiseInr(bill.tipPaise)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-stone-200 pt-2 text-base font-extrabold text-zinc-900">
                  <span>Payable at Counter</span>
                  <span>{formatPaiseInr(bill.totalGrossPaise)}</span>
                </div>
              </div>
            </div>

            <div className="border-t border-stone-200 p-4">
              <button
                type="button"
                disabled={placingOrder}
                onClick={() => void handlePlaceOrder()}
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#C2410C] px-5 text-base font-bold text-white shadow-sm transition hover:bg-[#9A3412] disabled:opacity-60"
              >
                {placingOrder
                  ? 'Sending Order...'
                  : `Place Order · ${formatPaiseInr(bill.totalGrossPaise)}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
