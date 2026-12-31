import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Banknote,
  BellRing,
  Check,
  CheckCircle2,
  ChefHat,
  CreditCard,
  Lock,
  Minus,
  Percent,
  Plus,
  Printer,
  Receipt,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Smartphone,
  Split,
  Trash2,
  X,
} from 'lucide-react';
import {
  ALL_BASE_PAYMENT_MODES,
  DISCOUNT_REASONS,
  normalizeAcceptedPaymentModes,
  type BasePaymentMode,
  type MenuItem,
  type OrderRecord,
  type PaymentMode,
  type SplitPaymentLeg,
} from '../data/seed';
import {
  calculateOrderBill,
  formatPaiseInr,
  type DiscountInput,
  type Station,
} from '../lib/pricing-tax-engine';
import type { LocalKotTicket } from '../lib/kot-router';
import { directPrinter } from '../lib/directPrinter';
import { renderStructuredJobToAscii, type StructuredPrintJobData } from '../lib/escpos';
import { applyPrintPageCssVars, resolveActiveFallbackSpec } from '../lib/printerProfiles';
import { buildKotPrintJob, buildReceiptPrintJob } from '../lib/printJobBuilders';
import { triggerHaptic } from '../lib/haptics';
import { playKotPrintSound } from '../lib/soundEffects';
import { formatTakeawayLabel, usePosStore, type PosBillLineInput } from '../store/posStore';
import { useAuth } from '../store/authStore';
import { ModifierModal } from '../components/ModifierModal';
import { ThermalPrintModal } from '../components/ThermalPrintModal';

interface CartLine extends PosBillLineInput {
  cartKey: string;
}

function buildCartKey(
  menuItemId: string,
  modifiers?: Array<{ name: string; pricePaise: number }>,
  notes?: string,
  portion: 'full' | 'half' = 'full'
): string {
  const modSig = (modifiers || [])
    .map((m) => `${m.name}:${m.pricePaise}`)
    .sort()
    .join('|');
  return `${menuItemId}::${portion}__${modSig}__${(notes || '').trim().toLowerCase()}`;
}

function hydrateCartFromOrder(order: OrderRecord): CartLine[] {
  return order.items.map((item) => ({
    cartKey:
      item.cartKey ||
      buildCartKey(item.menuItemId, item.modifiers, item.specialInstructions, item.portion || 'full'),
    menuItemId: item.menuItemId,
    name: item.name,
    portion: item.portion,
    quantity: item.quantity,
    sentToKitchenQty: item.sentToKitchenQty ?? item.quantity,
    unitPricePaise: item.unitPricePaise,
    station: item.station,
    modifiers: item.modifiers,
    specialInstructions: item.specialInstructions,
  }));
}

const BASE_PAYMENT_METHODS: ReadonlyArray<{ id: BasePaymentMode; label: string }> = [
  { id: 'cash', label: 'Cash' },
  { id: 'upi', label: 'UPI' },
  { id: 'card', label: 'Card' },
];

function pickAlternateMethod(
  current: BasePaymentMode,
  available: readonly BasePaymentMode[] = ALL_BASE_PAYMENT_MODES
): BasePaymentMode {
  return available.find((m) => m !== current) ?? current;
}

function computeSplitPayment(
  totalGrossPaise: number,
  method1: BasePaymentMode,
  method2: BasePaymentMode,
  amount1Rupees: string
): { amt1Paise: number; amt2Paise: number; valid: boolean; legs: SplitPaymentLeg[] } {
  const parsed = Number(amount1Rupees);
  const amt1Paise =
    amount1Rupees.trim() === '' || Number.isNaN(parsed)
      ? Math.floor(totalGrossPaise / 2)
      : Math.round(parsed * 100);
  const amt2Paise = totalGrossPaise - amt1Paise;
  const valid =
    totalGrossPaise > 0 &&
    method1 !== method2 &&
    amt1Paise > 0 &&
    amt2Paise > 0;
  return {
    amt1Paise,
    amt2Paise,
    valid,
    legs: [
      { method: method1, amountPaise: amt1Paise },
      { method: method2, amountPaise: amt2Paise },
    ],
  };
}

const SplitPaymentEditor: React.FC<{
  totalGrossPaise: number;
  method1: BasePaymentMode;
  method2: BasePaymentMode;
  amount1Rupees: string;
  availableMethods?: BasePaymentMode[];
  onChangeMethod1: (m: BasePaymentMode) => void;
  onChangeMethod2: (m: BasePaymentMode) => void;
  onChangeAmount1: (val: string) => void;
}> = ({
  totalGrossPaise,
  method1,
  method2,
  amount1Rupees,
  availableMethods = ALL_BASE_PAYMENT_MODES,
  onChangeMethod1,
  onChangeMethod2,
  onChangeAmount1,
}) => {
  const methodOptions = BASE_PAYMENT_METHODS.filter((m) =>
    availableMethods.includes(m.id)
  );
  const { amt1Paise, amt2Paise, valid } = computeSplitPayment(
    totalGrossPaise,
    method1,
    method2,
    amount1Rupees
  );
  return (
    <div className="mb-3 space-y-2 rounded-xl border border-stone-200 bg-white p-2.5">
      <div className="flex items-center justify-between gap-2">
        <select
          aria-label="First payment method"
          value={method1}
          onChange={(e) => {
            const next = e.target.value as BasePaymentMode;
            onChangeMethod1(next);
            if (next === method2) onChangeMethod2(pickAlternateMethod(next, availableMethods));
          }}
          className="h-8 rounded-lg border border-stone-200 bg-stone-50 px-2 text-xs font-bold text-zinc-800 outline-none focus:border-[#C2410C]"
        >
          {methodOptions.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-1">
          <span className="text-xs font-semibold text-stone-500">₹</span>
          <input
            type="number"
            min="1"
            step="1"
            value={amount1Rupees}
            onChange={(e) => onChangeAmount1(e.target.value)}
            placeholder={(Math.floor(totalGrossPaise / 2) / 100).toFixed(0)}
            aria-label="First split amount"
            className="h-8 w-24 rounded-lg border border-stone-200 px-2 text-right text-sm font-bold tabular-nums outline-none focus:border-[#C2410C]"
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <select
          aria-label="Second payment method"
          value={method2}
          onChange={(e) => {
            const next = e.target.value as BasePaymentMode;
            onChangeMethod2(next);
            if (next === method1) onChangeMethod1(pickAlternateMethod(next, availableMethods));
          }}
          className="h-8 rounded-lg border border-stone-200 bg-stone-50 px-2 text-xs font-bold text-zinc-800 outline-none focus:border-[#C2410C]"
        >
          {methodOptions.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <span
          className={`text-sm font-bold tabular-nums ${
            valid ? 'text-emerald-700' : 'text-red-600'
          }`}
        >
          {formatPaiseInr(amt2Paise)}
        </span>
      </div>

      {!valid && (
        <p className="text-[11px] font-medium text-red-600">
          Enter an amount between ₹1 and {formatPaiseInr(Math.max(0, totalGrossPaise - 100))}, and pick two different methods.
        </p>
      )}
      {valid && amt1Paise + amt2Paise === totalGrossPaise && (
        <p className="text-[11px] text-stone-500">
          Remaining {formatPaiseInr(amt2Paise)} auto-assigned to {method2.toUpperCase()}.
        </p>
      )}
    </div>
  );
};

export const PosPage: React.FC = () => {
  const { canBill, rolePermissions } = useAuth();
  const {
    ownerId,
    outletId,
    state,
    hardwarePrinter,
    printJobsSilently,
    saveOpenBill,
    completePosOrder,
    voidOpenBill,
    markGuestOrderPaid,
    ensureGuestOrderKots,
    cancelPendingOrder,
    incrementKotReprint,
  } = usePosStore();

  // Catalog state
  const [stationFilter, setStationFilter] = useState<'all' | 'popular' | Station>('all');
  const [search, setSearch] = useState('');
  const [customizingItem, setCustomizingItem] = useState<MenuItem | null>(null);

  // Active slot selector: Dynamic Tables or Takeaway (supports multiple concurrent takeaway slots)
  const [orderType, setOrderType] = useState<'dine_in' | 'takeaway'>('dine_in');
  const [selectedTable, setSelectedTable] = useState<number>(
    () => state.tables[0]?.number ?? 1
  );
  const [selectedTakeawaySlot, setSelectedTakeawaySlot] = useState<string>('takeaway-1');

  // Keep selectedTable valid if tables are added/deleted from Admin
  useEffect(() => {
    if (state.tables.length === 0) return;
    if (!state.tables.some((t) => t.number === selectedTable)) {
      setSelectedTable(state.tables[0].number);
    }
  }, [state.tables, selectedTable]);

  const activeTableLabel = useMemo(() => {
    const found = state.tables.find((t) => t.number === selectedTable);
    return found ? found.label : `Table ${selectedTable}`;
  }, [state.tables, selectedTable]);

  const activeTakeawayLabel = useMemo(
    () => formatTakeawayLabel(selectedTakeawaySlot),
    [selectedTakeawaySlot]
  );

  const activeSlotKey =
    orderType === 'takeaway' ? selectedTakeawaySlot : `table-${selectedTable}`;

  // Per-slot local draft edits (preserved when switching between tables/takeaway)
  const [draftCartsBySlot, setDraftCartsBySlot] = useState<Record<string, CartLine[]>>({});
  const [draftNotesBySlot, setDraftNotesBySlot] = useState<Record<string, string>>({});
  const [draftCustomersBySlot, setDraftCustomersBySlot] = useState<
    Record<string, { name: string; phone: string }>
  >({});

  // Discount state
  const [showDiscount, setShowDiscount] = useState(false);
  const [discountType, setDiscountType] = useState<'none' | 'percent' | 'flat'>('none');
  const [discountInputVal, setDiscountInputVal] = useState('');
  const [discountReason, setDiscountReason] = useState<string>(DISCOUNT_REASONS[0]);
  const [discountError, setDiscountError] = useState('');

  // Payment & Tip state
  const acceptedPaymentModes = useMemo(
    () => normalizeAcceptedPaymentModes(state.restaurant.acceptedPaymentModes),
    [state.restaurant.acceptedPaymentModes]
  );
  const acceptedBasePaymentModes = useMemo(
    () => ALL_BASE_PAYMENT_MODES.filter((m) => acceptedPaymentModes.includes(m)),
    [acceptedPaymentModes]
  );
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('upi');
  const [cashTenderedRupees, setCashTenderedRupees] = useState<string>('');
  const [splitMethod1, setSplitMethod1] = useState<BasePaymentMode>('cash');
  const [splitMethod2, setSplitMethod2] = useState<BasePaymentMode>('upi');
  const [splitAmount1Rupees, setSplitAmount1Rupees] = useState<string>('');
  const [tipRupees, setTipRupees] = useState<string>('');

  // Mobile drawer & direct silent print toast
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [confirmVoid, setConfirmVoid] = useState(false);
  const [silentPrintBanner, setSilentPrintBanner] = useState<{
    message: string;
    previewPayload?: {
      order?: OrderRecord;
      kots?: LocalKotTicket[];
      initialTab?: 'receipt' | string;
    };
  } | null>(null);

  // Pending guest payment modal state
  const [settlingOrder, setSettlingOrder] = useState<OrderRecord | null>(null);
  const [settlePayMode, setSettlePayMode] = useState<PaymentMode>('upi');
  const [settleSplitMethod1, setSettleSplitMethod1] = useState<BasePaymentMode>('cash');
  const [settleSplitMethod2, setSettleSplitMethod2] = useState<BasePaymentMode>('upi');
  const [settleSplitAmount1Rupees, setSettleSplitAmount1Rupees] = useState<string>('');
  const [settleTipRupees, setSettleTipRupees] = useState<string>('');

  // Keep selected payment & split modes aligned with Admin-accepted payment modes
  useEffect(() => {
    if (!acceptedPaymentModes.includes(paymentMode)) {
      setPaymentMode(acceptedPaymentModes[0]);
    }
    if (!acceptedPaymentModes.includes(settlePayMode)) {
      setSettlePayMode(acceptedPaymentModes[0]);
    }
    if (acceptedBasePaymentModes.length >= 2) {
      const m1 = acceptedBasePaymentModes.includes(splitMethod1)
        ? splitMethod1
        : acceptedBasePaymentModes[0];
      const m2 =
        acceptedBasePaymentModes.includes(splitMethod2) && splitMethod2 !== m1
          ? splitMethod2
          : pickAlternateMethod(m1, acceptedBasePaymentModes);
      if (m1 !== splitMethod1) setSplitMethod1(m1);
      if (m2 !== splitMethod2) setSplitMethod2(m2);

      const sm1 = acceptedBasePaymentModes.includes(settleSplitMethod1)
        ? settleSplitMethod1
        : acceptedBasePaymentModes[0];
      const sm2 =
        acceptedBasePaymentModes.includes(settleSplitMethod2) && settleSplitMethod2 !== sm1
          ? settleSplitMethod2
          : pickAlternateMethod(sm1, acceptedBasePaymentModes);
      if (sm1 !== settleSplitMethod1) setSettleSplitMethod1(sm1);
      if (sm2 !== settleSplitMethod2) setSettleSplitMethod2(sm2);
    }
  }, [
    acceptedPaymentModes,
    acceptedBasePaymentModes,
    paymentMode,
    settlePayMode,
    splitMethod1,
    splitMethod2,
    settleSplitMethod1,
    settleSplitMethod2,
  ]);

  // Print preview modal (only opened manually via banner "View", never auto-popped on Save/Complete)
  const [printPreview, setPrintPreview] = useState<{
    order?: OrderRecord;
    kots?: LocalKotTicket[];
    initialTab?: 'receipt' | string;
  } | null>(null);
  const [directPrintAscii, setDirectPrintAscii] = useState<string>('');
  const [directPrintHasReceipt, setDirectPrintHasReceipt] = useState<boolean>(false);

  // Open/saved running bills across all tables & takeaway
  const openHeldOrders = useMemo(
    () => state.orders.filter((o) => o.baseStatus === 'held'),
    [state.orders]
  );

  const openHeldBySlot = useMemo(() => {
    const map = new Map<string, OrderRecord>();
    for (const o of openHeldOrders) {
      if (o.slotKey) {
        map.set(o.slotKey, o);
      } else if (o.orderType === 'dine_in' && o.tableNumber != null) {
        map.set(`table-${o.tableNumber}`, o);
      } else if (o.orderType === 'takeaway') {
        map.set('takeaway', o);
      }
    }
    return map;
  }, [openHeldOrders]);

  const activeOpenOrder = openHeldBySlot.get(activeSlotKey) || null;

  // Current cart for the active table/takeaway:
  // If user has unsaved edits for this slot use them, else hydrate from the slot's open saved bill (if any)
  const cart: CartLine[] = useMemo(() => {
    if (draftCartsBySlot[activeSlotKey] !== undefined) {
      return draftCartsBySlot[activeSlotKey];
    }
    if (activeOpenOrder) {
      return hydrateCartFromOrder(activeOpenOrder);
    }
    return [];
  }, [draftCartsBySlot, activeSlotKey, activeOpenOrder]);

  const orderNote =
    draftNotesBySlot[activeSlotKey] !== undefined
      ? draftNotesBySlot[activeSlotKey]
      : activeOpenOrder?.specialInstructions || '';

  const customerName =
    draftCustomersBySlot[activeSlotKey]?.name !== undefined
      ? draftCustomersBySlot[activeSlotKey].name
      : activeOpenOrder?.customerName || '';

  const customerPhone =
    draftCustomersBySlot[activeSlotKey]?.phone !== undefined
      ? draftCustomersBySlot[activeSlotKey].phone
      : activeOpenOrder?.customerPhone || '';

  const setActiveCustomer = (patch: Partial<{ name: string; phone: string }>) => {
    setDraftCustomersBySlot((prev) => {
      const current = prev[activeSlotKey] ?? {
        name: activeOpenOrder?.customerName || '',
        phone: activeOpenOrder?.customerPhone || '',
      };
      return {
        ...prev,
        [activeSlotKey]: { ...current, ...patch },
      };
    });
  };

  const setActiveCart = (updater: (prev: CartLine[]) => CartLine[]) => {
    setDraftCartsBySlot((prevMap) => {
      const base =
        prevMap[activeSlotKey] !== undefined
          ? prevMap[activeSlotKey]
          : activeOpenOrder
          ? hydrateCartFromOrder(activeOpenOrder)
          : [];
      return {
        ...prevMap,
        [activeSlotKey]: updater(base),
      };
    });
  };

  const setActiveNote = (val: string) => {
    setDraftNotesBySlot((prev) => ({
      ...prev,
      [activeSlotKey]: val,
    }));
  };

  const clearSlotDraft = (slotKey: string) => {
    setDraftCartsBySlot((prev) => {
      const next = { ...prev };
      delete next[slotKey];
      return next;
    });
    setDraftNotesBySlot((prev) => {
      const next = { ...prev };
      delete next[slotKey];
      return next;
    });
    setDraftCustomersBySlot((prev) => {
      const next = { ...prev };
      delete next[slotKey];
      return next;
    });
  };

  const pendingGuestOrders = useMemo(
    () => state.orders.filter((o) => o.baseStatus === 'payment_pending'),
    [state.orders]
  );

  // Auto-generate and direct-print KOTs when a guest places an order from a table or takeaway QR
  const autoPrintedGuestOrdersRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (pendingGuestOrders.length === 0) return;
    const storageKey = `qubilling_autoprinted_guest_kots_v1_${outletId || ownerId}`;
    let persistedIds: string[] = [];
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) persistedIds = parsed.map(String);
      }
    } catch {
      // Ignore storage errors
    }
    const seen = new Set<string>([
      ...persistedIds,
      ...Array.from(autoPrintedGuestOrdersRef.current),
    ]);

    const newGuestOrders = pendingGuestOrders.filter(
      (o) =>
        o.source === 'guest' &&
        !seen.has(o.id) &&
        !state.kots.some((k) => k.orderId === o.id)
    );
    if (newGuestOrders.length === 0) return;

    const allKots: LocalKotTicket[] = [];
    for (const order of newGuestOrders) {
      autoPrintedGuestOrdersRef.current.add(order.id);
      seen.add(order.id);
      const kots = ensureGuestOrderKots(order.id);
      allKots.push(...kots);
    }

    try {
      localStorage.setItem(storageKey, JSON.stringify(Array.from(seen).slice(-200)));
    } catch {
      // Ignore storage errors
    }

    if (allKots.length > 0) {
      if (state.printer.kotBuzzer) {
        playKotPrintSound();
      }
      const jobs = allKots.map((k) => buildKotPrintJob(state.restaurant, k));
      void printJobsSilently(jobs).then((res) => {
        const label = allKots[0]?.tableLabel || 'Guest Order';
        const previewPayload = { kots: allKots, initialTab: allKots[0]?.id };
        setSilentPrintBanner({
          message: res.printed
            ? `Auto-printed ${allKots.length} KOT${allKots.length > 1 ? 's' : ''} for ${label}`
            : `New order from ${label} — ${allKots.length} KOT${allKots.length > 1 ? 's' : ''} ready`,
          previewPayload,
        });
        setTimeout(() => setSilentPrintBanner(null), 4500);
      });
    }
  }, [
    pendingGuestOrders,
    state.kots,
    state.printer.kotBuzzer,
    state.restaurant,
    outletId,
    ownerId,
    ensureGuestOrderKots,
    printJobsSilently,
  ]);

  const activeKitchenTables = useMemo(() => {
    const set = new Set<string>();
    for (const kot of state.kots) {
      if (kot.status === 'pending' || kot.status === 'accepted' || kot.status === 'preparing') {
        set.add(kot.tableLabel);
      }
    }
    return set;
  }, [state.kots]);

  const filteredMenu = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.menu.filter((item) => {
      if (stationFilter === 'popular' && !item.popular) return false;
      if (stationFilter !== 'all' && stationFilter !== 'popular' && item.station !== stationFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [state.menu, stationFilter, search]);

  const itemCountInCart = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart) {
      map.set(line.menuItemId, (map.get(line.menuItemId) || 0) + line.quantity);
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
    const cartKey = buildCartKey(item.id, modifiers, specialInstructions, resolvedPortion);
    const displayName = resolvedPortion === 'half' ? `${item.name} (Half)` : item.name;
    const unitPricePaise = overridePricePaise ?? item.pricePaise;
    setActiveCart((prev) => {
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
          portion: portion,
          quantity,
          sentToKitchenQty: 0,
          unitPricePaise,
          station: item.station,
          modifiers: modifiers && modifiers.length > 0 ? modifiers : undefined,
          specialInstructions,
        },
      ];
    });
  };

  const updateCartQty = (cartKey: string, delta: number) => {
    setActiveCart((prev) =>
      prev
        .map((l) => (l.cartKey === cartKey ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0)
    );
  };

  // Inline + / - directly on menu cards: adjusts base line (or latest variant for this item)
  const adjustMenuItemQtyInline = (item: MenuItem, delta: 1 | -1) => {
    const baseKey = buildCartKey(item.id);
    setActiveCart((prev) => {
      // Prefer exact base line if present
      const baseLine = prev.find((l) => l.cartKey === baseKey);
      if (baseLine) {
        return prev
          .map((l) =>
            l.cartKey === baseKey ? { ...l, quantity: l.quantity + delta } : l
          )
          .filter((l) => l.quantity > 0);
      }
      // Otherwise find the last-added variant for this menu item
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
      // If none exists and incrementing, add 1 base item
      if (delta > 0) {
        return [
          ...prev,
          {
            cartKey: baseKey,
            menuItemId: item.id,
            name: item.name,
            quantity: 1,
            sentToKitchenQty: 0,
            unitPricePaise: item.pricePaise,
            station: item.station,
          },
        ];
      }
      return prev;
    });
  };

  const removeMenuItemFromCart = (menuItemId: string) => {
    setActiveCart((prev) => prev.filter((l) => l.menuItemId !== menuItemId));
  };

  const activeDiscount: DiscountInput | undefined = useMemo(() => {
    if (discountType === 'none') return undefined;
    const parsed = parseFloat(discountInputVal);
    if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
    return {
      type: discountType,
      value: discountType === 'flat' ? Math.round(parsed * 100) : parsed,
      reason: discountReason,
    };
  }, [discountType, discountInputVal, discountReason]);

  const tipPaise = useMemo(() => {
    const n = parseFloat(tipRupees);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n * 100);
  }, [tipRupees]);

  const settleTipPaise = useMemo(() => {
    const n = parseFloat(settleTipRupees);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n * 100);
  }, [settleTipRupees]);

  const calculatedBill = useMemo(
    () => calculateOrderBill(cart, state.pricing, activeDiscount, tipPaise),
    [cart, state.pricing, activeDiscount, tipPaise]
  );

  const cashTenderedPaise = useMemo(() => {
    const n = parseFloat(cashTenderedRupees);
    if (!Number.isFinite(n) || n <= 0) return calculatedBill.totalGrossPaise;
    return Math.round(n * 100);
  }, [cashTenderedRupees, calculatedBill.totalGrossPaise]);

  const cashChangePaise = Math.max(0, cashTenderedPaise - calculatedBill.totalGrossPaise);
  const totalItemCount = cart.reduce((s, l) => s + l.quantity, 0);

  // Count newly added/increased item units not yet fired to kitchen
  const unsentItemCount = useMemo(
    () =>
      cart.reduce((sum, line) => {
        const sent = line.sentToKitchenQty ?? 0;
        return sum + Math.max(0, line.quantity - sent);
      }, 0),
    [cart]
  );

  const executeDirectPrint = async (
    jobs: StructuredPrintJobData[],
    formatSuccessMessage: (printerLabel: string) => string,
    previewPayload: {
      order?: OrderRecord;
      kots?: LocalKotTicket[];
      initialTab?: 'receipt' | string;
    }
  ) => {
    if (jobs.length === 0) return;

    if (
      hardwarePrinter.connected ||
      hardwarePrinter.transport !== null ||
      hardwarePrinter.savedPrinter !== null
    ) {
      const res = await printJobsSilently(jobs);
      if (res.printed) {
        const printerLabel =
          res.deviceName ||
          hardwarePrinter.deviceName ||
          hardwarePrinter.savedPrinter?.deviceName ||
          'Thermal Printer';
        setSilentPrintBanner({
          message: formatSuccessMessage(printerLabel),
          previewPayload,
        });
        setTimeout(() => setSilentPrintBanner(null), 4500);
        return;
      }
      if (directPrinter.isNativeAndroidBluetooth()) {
        setSilentPrintBanner({
          message: `Printer error: ${
            res.error || 'Could not reach saved printer. Check printer power/Bluetooth.'
          }`,
          previewPayload,
        });
        setTimeout(() => setSilentPrintBanner(null), 6000);
        return;
      }
    }

    // Browser / OS printer fallback: print directly via hidden #thermal-print-area without opening preview modal
    const fallbackSpec = resolveActiveFallbackSpec(state.printer);
    applyPrintPageCssVars(fallbackSpec);
    const combinedAscii = jobs
      .map((j) =>
        renderStructuredJobToAscii(j, fallbackSpec.columns, {
          dpi: fallbackSpec.dpi,
          technology: fallbackSpec.technology,
        })
      )
      .join(`\n\n${'-'.repeat(fallbackSpec.columns)}\n\n`);
    setDirectPrintAscii(combinedAscii);
    setDirectPrintHasReceipt(jobs.some((j) => j.type === 'customer_receipt'));
    setTimeout(() => {
      window.print();
    }, 60);
  };

  // Save Bill -> saves/updates the single open bill for this table/takeaway & prints KOT(s) directly
  const handleSaveBill = async () => {
    if (!canBill || cart.length === 0) return;

    triggerHaptic('success');
    playKotPrintSound();

    const { newKots } = saveOpenBill({
      slotKey: activeSlotKey,
      orderType,
      tableNumber: orderType === 'dine_in' ? selectedTable : undefined,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      items: cart,
      discount: activeDiscount,
      specialInstructions: orderNote,
    });

    clearSlotDraft(activeSlotKey);
    setConfirmVoid(false);
    setMobileCartOpen(false);

    if (newKots.length > 0) {
      const payload = { kots: newKots, initialTab: newKots[0].id };
      await executeDirectPrint(
        newKots.map((k) => buildKotPrintJob(state.restaurant, k)),
        (printerLabel) =>
          `Printed ${newKots.length} KOT${newKots.length > 1 ? 's' : ''} directly to ${printerLabel}`,
        payload
      );
    }
  };

  // Complete Order -> does NOT print KOT; consolidates & prints GST Bill directly and closes table/takeaway
  const handleCompleteOrder = async () => {
    if (!canBill || !rolePermissions.canSettlePayments || cart.length === 0) return;
    if (activeDiscount && !discountReason.trim()) {
      setDiscountError('Please enter a discount reason.');
      return;
    }
    setDiscountError('');

    let splitPayments: SplitPaymentLeg[] | undefined;
    if (paymentMode === 'split') {
      const split = computeSplitPayment(
        calculatedBill.totalGrossPaise,
        splitMethod1,
        splitMethod2,
        splitAmount1Rupees
      );
      if (!split.valid) return;
      splitPayments = split.legs;
    }

    const { order } = completePosOrder({
      openOrderId: activeOpenOrder?.id,
      slotKey: activeSlotKey,
      orderType,
      tableNumber: orderType === 'dine_in' ? selectedTable : undefined,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      items: cart,
      discount: activeDiscount,
      tipPaise,
      paymentMode,
      splitPayments,
      cashTenderedPaise: paymentMode === 'cash' ? cashTenderedPaise : undefined,
      specialInstructions: orderNote,
    });

    clearSlotDraft(activeSlotKey);
    setDiscountType('none');
    setDiscountInputVal('');
    setShowDiscount(false);
    setCashTenderedRupees('');
    setSplitAmount1Rupees('');
    setTipRupees('');
    setConfirmVoid(false);
    setMobileCartOpen(false);
    triggerHaptic('success');

    const payload = { order, kots: [] as LocalKotTicket[], initialTab: 'receipt' as const };
    await executeDirectPrint(
      [buildReceiptPrintJob(state.restaurant, order, state.printer)],
      (printerLabel) => `Printed Bill ${order.invoiceNumber} directly to ${printerLabel}`,
      payload
    );
  };

  const handleSettleGuestOrder = async (
    order: OrderRecord,
    mode: PaymentMode,
    tipOverridePaise = 0,
    splitPayments?: SplitPaymentLeg[]
  ) => {
    if (!canBill || !rolePermissions.canSettlePayments) return;
    const result = markGuestOrderPaid({
      orderId: order.id,
      paymentMode: mode,
      splitPayments,
      tipPaise: tipOverridePaise,
    });
    setSettleSplitAmount1Rupees('');
    setSettlingOrder(null);
    if (result) {
      triggerHaptic('success');
      if (result.kots.length > 0 && state.printer.kotBuzzer) {
        playKotPrintSound();
      }
      const payload = {
        order: result.order,
        kots: result.kots,
        initialTab: 'receipt' as const,
      };
      const jobs = [
        buildReceiptPrintJob(state.restaurant, result.order, state.printer),
        ...result.kots.map((k) => buildKotPrintJob(state.restaurant, k)),
      ];
      await executeDirectPrint(
        jobs,
        (printerLabel) =>
          `Printed Guest Bill ${result.order.invoiceNumber} + ${result.kots.length} KOT(s) to ${printerLabel}`,
        payload
      );
    }
  };

  const selectSlotFromOpenOrder = (order: OrderRecord) => {
    setConfirmVoid(false);
    if (order.orderType === 'takeaway') {
      setOrderType('takeaway');
      setSelectedTakeawaySlot(order.slotKey || 'takeaway');
    } else {
      setOrderType('dine_in');
      setSelectedTable(order.tableNumber ?? 1);
    }
  };

  const stationCartCounts = useMemo(() => {
    let total = 0;
    let popular = 0;
    let food = 0;
    let beverage = 0;
    let dessert = 0;
    for (const line of cart) {
      total += line.quantity;
      const menuItem = state.menu.find((m) => m.id === line.menuItemId);
      if (menuItem?.popular) popular += line.quantity;
      if (line.station === 'food') food += line.quantity;
      else if (line.station === 'beverage') beverage += line.quantity;
      else if (line.station === 'dessert') dessert += line.quantity;
    }
    return { total, popular, food, beverage, dessert };
  }, [cart, state.menu]);

  const stationTabs: Array<{
    id: 'all' | 'popular' | Station;
    label: string;
    count: number;
    cartQty: number;
  }> = [
    { id: 'all', label: 'All Items', count: state.menu.length, cartQty: stationCartCounts.total },
    ...(state.menu.some((i) => i.popular)
      ? [
          {
            id: 'popular' as const,
            label: 'Best Seller',
            count: state.menu.filter((i) => i.popular).length,
            cartQty: stationCartCounts.popular,
          },
        ]
      : []),
    {
      id: 'food',
      label: 'Food',
      count: state.menu.filter((i) => i.station === 'food').length,
      cartQty: stationCartCounts.food,
    },
    {
      id: 'beverage',
      label: 'Beverage',
      count: state.menu.filter((i) => i.station === 'beverage').length,
      cartQty: stationCartCounts.beverage,
    },
    {
      id: 'dessert',
      label: 'Dessert',
      count: state.menu.filter((i) => i.station === 'dessert').length,
      cartQty: stationCartCounts.dessert,
    },
  ];

  const openTakeawayOrders = useMemo(
    () => openHeldOrders.filter((o) => o.orderType === 'takeaway'),
    [openHeldOrders]
  );

  const takeawaySlots = useMemo(() => {
    const slotSet = new Set<string>();
    for (const o of openTakeawayOrders) {
      slotSet.add(o.slotKey || 'takeaway');
    }
    for (const [key, lines] of Object.entries(draftCartsBySlot)) {
      if (key.startsWith('takeaway') && lines.length > 0) {
        slotSet.add(key);
      }
    }
    slotSet.add(selectedTakeawaySlot);

    const parseNum = (s: string) => {
      const m = s.match(/^takeaway-(\d+)$/);
      return m ? Number(m[1]) : 0;
    };
    return Array.from(slotSet).sort((a, b) => parseNum(a) - parseNum(b));
  }, [openTakeawayOrders, draftCartsBySlot, selectedTakeawaySlot]);

  const handleNewTakeawayOrder = () => {
    setConfirmVoid(false);
    const currentOpen = openHeldBySlot.get(selectedTakeawaySlot);
    const currentDraftLen = draftCartsBySlot[selectedTakeawaySlot]?.length ?? 0;
    if (!currentOpen && currentDraftLen === 0 && orderType === 'takeaway') {
      return;
    }
    let maxNum = 0;
    for (const slot of takeawaySlots) {
      const m = slot.match(/^takeaway-(\d+)$/);
      if (m) {
        maxNum = Math.max(maxNum, Number(m[1]));
      } else if (slot === 'takeaway') {
        maxNum = Math.max(maxNum, 1);
      }
    }
    const nextSlot = `takeaway-${maxNum + 1}`;
    setOrderType('takeaway');
    setSelectedTakeawaySlot(nextSlot);
  };

  // Billing Panel JSX reused for desktop sidebar & mobile slide-up sheet
  // (Dine-In/Takeaway and Table selection now live at the top of the main menu!)
  const renderBillingPanel = () => (
    <div className="flex h-full min-h-0 flex-col bg-white">
      {/* Bill Summary Header */}
      <div className="shrink-0 border-b border-stone-200 px-4 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-extrabold text-zinc-900">Bill Summary</h2>
              <span className="rounded-lg bg-orange-50 px-2 py-0.5 text-xs font-bold text-[#C2410C]">
                {orderType === 'takeaway' ? activeTakeawayLabel : activeTableLabel}
              </span>
              {activeOpenOrder && orderType === 'dine_in' && (
                <span className="rounded-lg bg-amber-100 px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wide text-amber-900">
                  Occupied
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-stone-500">
              {totalItemCount === 0
                ? 'Select items from the menu to start billing'
                : `${totalItemCount} ${totalItemCount === 1 ? 'item' : 'items'} · Save Bill (KOT) or Complete Order`}
            </p>
          </div>

          {!activeOpenOrder && cart.length > 0 && (
            <button
              type="button"
              onClick={() => clearSlotDraft(activeSlotKey)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-stone-500 transition hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </button>
          )}
        </div>

        {/* Active Open Saved Bill Lock Banner */}
        {activeOpenOrder && (
          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-orange-200 bg-orange-50/80 px-3 py-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#C2410C]">
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {activeOpenOrder.orderType === 'dine_in' ? 'Occupied' : 'Open Bill'} ·{' '}
                  {activeOpenOrder.orderNumber} ({activeOpenOrder.tableLabel})
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-orange-900/80">
                {activeOpenOrder.orderType === 'dine_in'
                  ? 'KOT saved, bill not printed yet — new orders cannot start on this table. Add items or Complete Order to free table.'
                  : 'Open takeaway bill — add more items or Complete Order to close.'}
              </p>
            </div>
            {rolePermissions.canVoidBills && (confirmVoid ? (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    voidOpenBill(activeOpenOrder.id);
                    clearSlotDraft(activeSlotKey);
                    setConfirmVoid(false);
                  }}
                  className="rounded-lg bg-red-600 px-2 py-1 text-[11px] font-bold text-white"
                >
                  Void
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmVoid(false)}
                  className="rounded-lg p-1 text-stone-500 hover:bg-white"
                  aria-label="Cancel void"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmVoid(true)}
                title="Void this open bill"
                className="shrink-0 rounded-lg p-1.5 text-orange-700/70 transition hover:bg-orange-100 hover:text-red-600"
                aria-label="Void open bill"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Scrollable Cart Items + Customer/Discount/Totals/Payment */}
      <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
        {/* Cart Items */}
        <div className="px-4 py-3">
          {cart.length === 0 ? (
            <div className="flex min-h-[160px] flex-col items-center justify-center text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-stone-100 text-stone-400">
              <ShoppingBag className="h-6 w-6" />
            </div>
            <p className="text-sm font-semibold text-zinc-700">No items in current bill</p>
            <p className="mt-1 max-w-[230px] text-xs text-stone-500">
              Tap + on menu items for{' '}
              {orderType === 'takeaway' ? activeTakeawayLabel : activeTableLabel}, then Save
              Bill (KOT) or Complete Order.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {calculatedBill.lineItems.map((line, idx) => {
              const cartLine = cart[idx];
              const sentQty = cartLine.sentToKitchenQty ?? 0;
              const newQty = Math.max(0, line.quantity - sentQty);
              return (
                <div
                  key={cartLine.cartKey}
                  className="rounded-xl border border-stone-100 bg-stone-50/60 p-3 transition"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-sm font-semibold text-zinc-900">{line.name}</p>
                        {sentQty > 0 && newQty === 0 && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                            KOT sent
                          </span>
                        )}
                        {activeOpenOrder && newQty > 0 && (
                          <span className="rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-[#C2410C]">
                            +{newQty} new
                          </span>
                        )}
                      </div>
                      {line.modifiers && line.modifiers.length > 0 && (
                        <p className="mt-0.5 text-xs text-stone-500">
                          + {line.modifiers.map((m) => m.name).join(', ')}
                        </p>
                      )}
                      {line.specialInstructions && (
                        <p className="mt-0.5 text-xs font-medium text-[#C2410C]">
                          Note: {line.specialInstructions}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 text-sm font-bold text-zinc-900 tabular-nums">
                      {formatPaiseInr(line.lineSubtotalPaise)}
                    </span>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between">
                    <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-stone-500 capitalize">
                      {line.station} · {formatPaiseInr(line.effectiveUnitPricePaise, true)} ea
                    </span>
                    <div className="flex items-center gap-1 rounded-lg border border-stone-200 bg-white p-0.5">
                      <button
                        type="button"
                        onClick={() => updateCartQty(cartLine.cartKey, -1)}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-stone-700 hover:bg-stone-100"
                        aria-label={`Remove one ${line.name}`}
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-7 text-center text-sm font-bold tabular-nums">
                        {line.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateCartQty(cartLine.cartKey, 1)}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-stone-700 hover:bg-stone-100"
                        aria-label={`Add one ${line.name}`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Optional Order Note */}
            <input
              type="text"
              value={orderNote}
              onChange={(e) => setActiveNote(e.target.value)}
              placeholder="Add order-wide kitchen note (optional)..."
              maxLength={80}
              className="mt-1 h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-xs text-zinc-800 outline-none focus:border-[#C2410C]"
            />
          </div>
        )}
        </div>

        {/* Customer + Discount + Totals + Payment */}
        <div className="border-t border-stone-200 bg-stone-50/70 p-4">
        {/* Optional Customer Name & Phone */}
        <div className="mb-3 rounded-xl border border-stone-200 bg-white p-2.5">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-bold tracking-wide text-stone-600 uppercase">
              Customer Details
            </span>
            <span className="text-[10px] font-medium text-stone-400">
              Optional
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={customerName}
              onChange={(e) => setActiveCustomer({ name: e.target.value })}
              placeholder="Customer name (optional)"
              aria-label="Customer name"
              className="h-9 min-w-0 rounded-lg border border-stone-200 bg-stone-50/60 px-2.5 text-xs font-medium text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white"
            />
            <input
              type="tel"
              inputMode="tel"
              value={customerPhone}
              onChange={(e) => setActiveCustomer({ phone: e.target.value })}
              placeholder="Phone number (optional)"
              aria-label="Customer phone number"
              className="h-9 min-w-0 rounded-lg border border-stone-200 bg-stone-50/60 px-2.5 text-xs font-medium text-zinc-900 tabular-nums outline-none focus:border-[#C2410C] focus:bg-white"
            />
          </div>
        </div>

        {/* Discount Toggle & Editor */}
        {rolePermissions.canApplyDiscounts && (
        <div className="mb-3">
          <button
            type="button"
            onClick={() => {
              const next = !showDiscount;
              setShowDiscount(next);
              if (next && discountType === 'none') {
                setDiscountType('percent');
                setDiscountInputVal('10');
              }
            }}
            className="flex w-full items-center justify-between rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-700 transition hover:border-stone-300"
          >
            <span className="inline-flex items-center gap-1.5">
              <Percent className="h-3.5 w-3.5 text-[#C2410C]" />
              {calculatedBill.discountPaise > 0
                ? `Discount Applied (-${formatPaiseInr(calculatedBill.discountPaise)})`
                : 'Add Discount with Reason'}
            </span>
            <span className="text-[11px] text-stone-400">{showDiscount ? 'Hide' : 'Edit'}</span>
          </button>

          {showDiscount && (
            <div className="mt-2 space-y-2 rounded-xl border border-stone-200 bg-white p-3">
              <div className="flex items-center gap-1.5">
                {(['none', 'percent', 'flat'] as const).map((dt) => (
                  <button
                    key={dt}
                    type="button"
                    onClick={() => {
                      setDiscountType(dt);
                      if (dt === 'none') setDiscountInputVal('');
                    }}
                    className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition ${
                      discountType === dt
                        ? 'bg-zinc-900 text-white'
                        : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                    }`}
                  >
                    {dt === 'none' ? 'None' : dt === 'percent' ? '% Off' : '₹ Flat'}
                  </button>
                ))}
              </div>

              {discountType !== 'none' && (
                <>
                  <div className="flex items-center gap-2">
                    <div className="relative w-28 shrink-0">
                      <input
                        type="number"
                        min="0"
                        max={discountType === 'percent' ? 100 : 100000}
                        step="1"
                        value={discountInputVal}
                        onChange={(e) => setDiscountInputVal(e.target.value)}
                        placeholder={discountType === 'percent' ? '10' : '100'}
                        className="h-9 w-full rounded-lg border border-stone-200 px-2.5 pr-7 text-sm font-semibold tabular-nums outline-none focus:border-[#C2410C]"
                      />
                      <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs font-bold text-stone-400">
                        {discountType === 'percent' ? '%' : '₹'}
                      </span>
                    </div>
                    <input
                      type="text"
                      value={discountReason}
                      onChange={(e) => {
                        setDiscountReason(e.target.value);
                        setDiscountError('');
                      }}
                      placeholder="Reason (required)"
                      maxLength={40}
                      className="h-9 flex-1 rounded-lg border border-stone-200 px-2.5 text-xs outline-none focus:border-[#C2410C]"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {DISCOUNT_REASONS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => {
                          setDiscountReason(r);
                          setDiscountError('');
                        }}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                          discountReason === r
                            ? 'bg-orange-100 text-[#C2410C]'
                            : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                  {discountError && (
                    <p className="text-xs font-medium text-red-600">{discountError}</p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        )}

        {/* Price Summary */}
        <div className="mb-3 space-y-1 text-xs text-stone-600 tabular-nums">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span className="font-medium text-zinc-800">
              {formatPaiseInr(calculatedBill.subtotalPaise)}
            </span>
          </div>
          {calculatedBill.discountPaise > 0 && (
            <div className="flex justify-between text-emerald-700">
              <span>Discount ({discountReason || 'Promo'})</span>
              <span className="font-medium">-{formatPaiseInr(calculatedBill.discountPaise)}</span>
            </div>
          )}
          {calculatedBill.serviceChargePaise > 0 && (
            <div className="flex justify-between">
              <span>Service Charge ({state.pricing.serviceChargePercent}%)</span>
              <span className="font-medium text-zinc-800">
                {formatPaiseInr(calculatedBill.serviceChargePaise)}
              </span>
            </div>
          )}
          {state.pricing.foodGstPercent === 0 ? (
            <div className="flex justify-between">
              <span>GST (0%)</span>
              <span className="font-medium text-zinc-800">{formatPaiseInr(0)}</span>
            </div>
          ) : (
            <>
              <div className="flex justify-between">
                <span>CGST ({(state.pricing.foodGstPercent / 2).toFixed(1)}%)</span>
                <span className="font-medium text-zinc-800">
                  {formatPaiseInr(calculatedBill.cgstPaise)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>SGST ({(state.pricing.foodGstPercent / 2).toFixed(1)}%)</span>
                <span className="font-medium text-zinc-800">
                  {formatPaiseInr(calculatedBill.sgstPaise)}
                </span>
              </div>
            </>
          )}
          {/* Tip (Optional, Post-Tax) */}
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-xs font-medium text-stone-600">Tip (₹)</span>
            <div className="flex items-center gap-1">
              {[0, 20, 50, 100].map((amt) => {
                const active = (amt === 0 && tipPaise === 0) || tipPaise === amt * 100;
                return (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setTipRupees(amt === 0 ? '' : String(amt))}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                      active
                        ? 'bg-[#C2410C] text-white'
                        : 'bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-stone-100'
                    }`}
                  >
                    {amt === 0 ? 'None' : `₹${amt}`}
                  </button>
                );
              })}
              <input
                type="number"
                min="0"
                step="1"
                value={tipRupees}
                onChange={(e) => setTipRupees(e.target.value)}
                placeholder="Custom"
                aria-label="Custom tip in rupees"
                className="h-6 w-16 rounded-md border border-stone-200 bg-white px-1.5 text-right text-[11px] font-bold tabular-nums outline-none focus:border-[#C2410C]"
              />
            </div>
          </div>

          {calculatedBill.tipPaise > 0 && (
            <div className="flex justify-between text-emerald-700">
              <span>Tip</span>
              <span className="font-medium">{formatPaiseInr(calculatedBill.tipPaise)}</span>
            </div>
          )}

          <div className="flex items-baseline justify-between border-t border-stone-200 pt-2 text-base font-bold text-zinc-900">
            <span>Total</span>
            <span className="text-lg">{formatPaiseInr(calculatedBill.totalGrossPaise)}</span>
          </div>
        </div>

        {/* Payment Mode */}
        <div
          className={`mb-3 grid gap-1.5 ${
            acceptedPaymentModes.length === 1
              ? 'grid-cols-1'
              : acceptedPaymentModes.length === 2
              ? 'grid-cols-2'
              : acceptedPaymentModes.length === 3
              ? 'grid-cols-3'
              : 'grid-cols-4'
          }`}
        >
          {(
            [
              { id: 'upi', label: 'UPI', icon: Smartphone },
              { id: 'card', label: 'Card', icon: CreditCard },
              { id: 'cash', label: 'Cash', icon: Banknote },
              { id: 'split', label: 'Split', icon: Split },
            ] as const
          )
            .filter((pm) => acceptedPaymentModes.includes(pm.id))
            .map((pm) => {
            const Icon = pm.icon;
            const active = paymentMode === pm.id;
            return (
              <button
                key={pm.id}
                type="button"
                onClick={() => setPaymentMode(pm.id)}
                className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition ${
                  active
                    ? 'border-[#C2410C] bg-orange-50 text-[#C2410C]'
                    : 'border-stone-200 bg-white text-stone-700 hover:border-stone-300'
                }`}
              >
                <Icon className="h-4 w-4" />
                {pm.label}
              </button>
            );
          })}
        </div>

        {/* Cash Tender Calculator */}
        {paymentMode === 'cash' && cart.length > 0 && (
          <div className="mb-3 rounded-xl border border-stone-200 bg-white p-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-stone-600">Cash Tendered (₹)</label>
              <input
                type="number"
                min="0"
                step="1"
                value={cashTenderedRupees}
                onChange={(e) => setCashTenderedRupees(e.target.value)}
                placeholder={(calculatedBill.totalGrossPaise / 100).toFixed(0)}
                className="h-8 w-28 rounded-lg border border-stone-200 px-2 text-right text-sm font-bold tabular-nums outline-none focus:border-[#C2410C]"
              />
            </div>
            <div className="mt-2 flex items-center justify-between gap-1.5">
              <div className="flex gap-1">
                {[500, 1000, 2000].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setCashTenderedRupees(String(amt))}
                    className="rounded-md bg-stone-100 px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-200"
                  >
                    ₹{amt}
                  </button>
                ))}
              </div>
              <span className="text-xs font-bold text-emerald-700 tabular-nums">
                Change: {formatPaiseInr(cashChangePaise)}
              </span>
            </div>
          </div>
        )}

        {/* Split Payment Calculator */}
        {paymentMode === 'split' && cart.length > 0 && (
          <SplitPaymentEditor
            totalGrossPaise={calculatedBill.totalGrossPaise}
            method1={splitMethod1}
            method2={splitMethod2}
            amount1Rupees={splitAmount1Rupees}
            availableMethods={acceptedBasePaymentModes}
            onChangeMethod1={setSplitMethod1}
            onChangeMethod2={setSplitMethod2}
            onChangeAmount1={setSplitAmount1Rupees}
          />
        )}
        </div>
      </div>

      {/* Pinned Primary CTAs: Save Bill (KOT) + Complete Order (Direct Bill, No KOT) */}
      <div className="shrink-0 border-t border-stone-200 bg-white p-3.5">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!canBill || cart.length === 0 || (Boolean(activeOpenOrder) && unsentItemCount === 0)}
            onClick={handleSaveBill}
            title={
              canBill
                ? 'Save open bill for this table/takeaway and print KOT for kitchen'
                : 'Billing is paused — renew your Qubill license to continue'
            }
            className="flex min-h-[52px] flex-col items-center justify-center rounded-xl border-2 border-zinc-900 bg-zinc-900 px-3 py-1.5 text-white shadow-xs transition hover:bg-zinc-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:border-stone-200 disabled:bg-stone-100 disabled:text-stone-400"
          >
            <span className="inline-flex items-center gap-1.5 text-sm font-bold">
              {activeOpenOrder && unsentItemCount === 0 ? (
                <>
                  <Check className="h-4 w-4 text-emerald-600" />
                  <span>Bill Saved</span>
                </>
              ) : (
                <>
                  <ChefHat className="h-4 w-4" />
                  <span>Save Bill</span>
                </>
              )}
            </span>
            <span className="text-[10px] font-medium opacity-80">
              {activeOpenOrder
                ? unsentItemCount > 0
                  ? `Print +${unsentItemCount} KOT`
                  : 'KOT sent to kitchen'
                : 'Saves & prints KOT'}
            </span>
          </button>

          {rolePermissions.canSettlePayments && (
          <button
            type="button"
            disabled={
              !canBill ||
              cart.length === 0 ||
              (paymentMode === 'split' &&
                !computeSplitPayment(
                  calculatedBill.totalGrossPaise,
                  splitMethod1,
                  splitMethod2,
                  splitAmount1Rupees
                ).valid)
            }
            onClick={handleCompleteOrder}
            title={
              canBill
                ? 'Close single consolidated bill and print GST receipt directly without printing KOT'
                : 'Billing is paused — renew your Qubill license to continue'
            }
            className="flex min-h-[52px] flex-col items-center justify-center rounded-xl bg-[#C2410C] px-3 py-1.5 text-white shadow-sm transition hover:bg-[#9A3412] active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-stone-300 disabled:text-stone-500"
          >
            <span className="inline-flex items-center gap-1.5 text-sm font-bold">
              <Receipt className="h-4 w-4" />
              <span>Complete Order</span>
            </span>
            <span className="text-[10px] font-medium opacity-90 tabular-nums">
              {cart.length > 0
                ? `Bill ${formatPaiseInr(calculatedBill.totalGrossPaise)} · No KOT`
                : 'Prints bill directly'}
            </span>
          </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="mx-auto flex min-h-[calc(100vh-64px)] max-w-[1600px] flex-col lg:h-[calc(100vh-64px)] lg:flex-row lg:overflow-hidden">
      {/* LEFT: Frozen Order-Type + Table + Category Bar above Scrollable Menu */}
      <section className="flex min-w-0 flex-1 flex-col lg:overflow-hidden">
        {/* FROZEN TOP CONTROLS: 1) Dine-In/Takeaway + Table Selector  2) All Menu/Food/Beverage/Dessert */}
        <div className="sticky top-[57px] z-20 shrink-0 border-b border-stone-200/90 bg-[#F7F6F3]/95 px-3 pt-3 pb-3 backdrop-blur-md sm:px-5 lg:static lg:bg-[#F7F6F3]">
          {/* Row 1: Dine-In / Takeaway + Table T1-T8 */}
          <div className="mb-3 flex flex-wrap items-center gap-2.5">
            <div className="inline-flex shrink-0 rounded-xl border border-stone-200 bg-white p-1 shadow-2xs">
              <button
                type="button"
                onClick={() => {
                  setOrderType('dine_in');
                  setConfirmVoid(false);
                }}
                className={`min-h-[38px] rounded-lg px-3.5 text-xs font-bold transition ${
                  orderType === 'dine_in'
                    ? 'bg-[#C2410C] text-white shadow-xs'
                    : 'text-stone-600 hover:text-zinc-900'
                }`}
              >
                Dine-In
              </button>
              <button
                type="button"
                onClick={() => {
                  setOrderType('takeaway');
                  setConfirmVoid(false);
                }}
                className={`relative flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold transition ${
                  orderType === 'takeaway'
                    ? 'bg-[#C2410C] text-white shadow-xs'
                    : 'text-stone-600 hover:text-zinc-900'
                }`}
              >
                <span>Takeaway</span>
                {openTakeawayOrders.length > 0 && (
                  <span
                    title={`${openTakeawayOrders.length} open takeaway ${openTakeawayOrders.length === 1 ? 'bill' : 'bills'}`}
                    className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-extrabold tabular-nums ${
                      orderType === 'takeaway'
                        ? 'bg-white/25 text-white'
                        : 'bg-[#C2410C] text-white'
                    }`}
                  >
                    {openTakeawayOrders.length}
                  </span>
                )}
              </button>
            </div>

            {orderType === 'dine_in' && (
              <div className="flex flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
                <span className="hidden shrink-0 text-xs font-semibold text-stone-500 sm:inline">
                  Table:
                </span>
                {state.tables.length === 0 ? (
                  <span className="text-xs font-medium text-stone-400">
                    No tables configured — add tables in Admin
                  </span>
                ) : (
                  state.tables.map((table) => {
                    const t = table.number;
                    const slot = `table-${t}`;
                    const active = selectedTable === t;
                    const isOccupied = openHeldBySlot.has(slot);
                    const hasKitchen =
                      activeKitchenTables.has(table.label) ||
                      activeKitchenTables.has(`Table ${t}`);
                    const hasPending = pendingGuestOrders.some((o) => o.tableNumber === t);
                    return (
                      <button
                        key={table.id}
                        type="button"
                        onClick={() => {
                          setSelectedTable(t);
                          setConfirmVoid(false);
                        }}
                        title={
                          isOccupied
                            ? `${table.label} is Occupied (KOT saved, bill not printed yet) — tap to view/add items or complete bill`
                            : `Select ${table.label}`
                        }
                        aria-label={isOccupied ? `${table.label} Occupied` : table.label}
                        className={`relative flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 text-sm font-bold transition tabular-nums ${
                          active
                            ? isOccupied
                              ? 'bg-[#C2410C] text-white shadow-xs ring-2 ring-amber-400/70'
                              : 'bg-[#C2410C] text-white shadow-xs'
                            : isOccupied
                            ? 'border-2 border-amber-500/80 bg-amber-50 text-amber-900 hover:bg-amber-100/80'
                            : 'border border-stone-200 bg-white text-stone-700 hover:border-stone-300 hover:bg-stone-50'
                        }`}
                      >
                        <span>T{t}</span>
                        {isOccupied && (
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${
                              active
                                ? 'bg-white/20 text-white'
                                : 'bg-amber-500/20 text-amber-900'
                            }`}
                          >
                            Occupied
                          </span>
                        )}
                        {hasPending && (
                          <span
                            title="Pending guest payment"
                            className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-amber-500 ring-2 ring-[#F7F6F3]"
                          />
                        )}
                        {!hasPending && !isOccupied && hasKitchen && (
                          <span
                            title="Active in kitchen"
                            className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-[#F7F6F3]"
                          />
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            )}

            {orderType === 'takeaway' && (
              <div className="flex flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
                {takeawaySlots.map((slot) => {
                  const active = selectedTakeawaySlot === slot;
                  const openOrder = openHeldBySlot.get(slot);
                  const draftCount = (draftCartsBySlot[slot] || []).reduce(
                    (sum, l) => sum + l.quantity,
                    0
                  );
                  const shortLabel = slot.match(/^takeaway-(\d+)$/)
                    ? `TA #${slot.match(/^takeaway-(\d+)$/)![1]}`
                    : 'TA';
                  return (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => {
                        setSelectedTakeawaySlot(slot);
                        setConfirmVoid(false);
                      }}
                      title={
                        openOrder
                          ? `${formatTakeawayLabel(slot)} (${openOrder.orderNumber}) — tap to view/add items or complete bill`
                          : `Select ${formatTakeawayLabel(slot)}`
                      }
                      className={`relative flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 text-sm font-bold transition tabular-nums ${
                        active
                          ? openOrder
                            ? 'bg-[#C2410C] text-white shadow-xs ring-2 ring-amber-400/70'
                            : 'bg-[#C2410C] text-white shadow-xs'
                          : openOrder
                          ? 'border-2 border-amber-500/80 bg-amber-50 text-amber-900 hover:bg-amber-100/80'
                          : 'border border-stone-200 bg-white text-stone-700 hover:border-stone-300 hover:bg-stone-50'
                      }`}
                    >
                      <span>{shortLabel}</span>
                      {openOrder && (
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'bg-amber-500/20 text-amber-900'
                          }`}
                        >
                          Open
                        </span>
                      )}
                      {!openOrder && draftCount > 0 && (
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'bg-stone-100 text-stone-700'
                          }`}
                        >
                          {draftCount}
                        </span>
                      )}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={handleNewTakeawayOrder}
                  className="flex h-10 shrink-0 items-center gap-1 rounded-xl border border-dashed border-stone-300 bg-white px-3 text-xs font-bold text-stone-700 transition hover:border-[#C2410C] hover:text-[#C2410C]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>New Takeaway</span>
                </button>
              </div>
            )}
          </div>

          {/* Row 2 (FROZEN): Search */}
          <div className="flex items-center justify-between gap-2">
            <div className="relative w-full sm:max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`Search ${state.menu.length} items...`}
                className="h-10 w-full rounded-xl border border-stone-200 bg-white pr-8 pl-9 text-sm text-zinc-900 outline-none transition focus:border-[#C2410C]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-stone-400 hover:text-zinc-700"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* SPLIT BODY: Left Vertical Category Sidebar + Right Big-Tile Dish Grid */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Vertical Category Sidebar */}
          <aside
            aria-label="Menu categories"
            className="thin-scroll w-[90px] shrink-0 space-y-1.5 overflow-y-auto border-r border-stone-200/90 bg-white/80 p-1.5 pb-24 sm:w-[120px] sm:p-2 lg:pb-4"
          >
            {stationTabs.map((tab) => {
              const active = stationFilter === tab.id;
              const hasCartItems = tab.cartQty > 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStationFilter(tab.id)}
                  className={`flex w-full flex-col items-start justify-center rounded-xl border px-2 py-2.5 text-left text-xs leading-tight transition sm:px-2.5 sm:text-[13px] ${
                    active
                      ? 'border-amber-500 bg-amber-400/90 font-extrabold text-zinc-950 shadow-2xs'
                      : hasCartItems
                      ? 'border-emerald-300 bg-emerald-100/90 font-bold text-emerald-950 hover:bg-emerald-100'
                      : 'border-stone-200 bg-stone-50/70 font-semibold text-stone-700 hover:border-stone-300 hover:bg-stone-100'
                  }`}
                >
                  <span className="break-words">{tab.label}</span>
                  <span className="mt-0.5 text-[11px] font-bold tabular-nums opacity-80">
                    ({tab.cartQty})
                  </span>
                </button>
              );
            })}
          </aside>

          {/* SCROLLABLE MENU BODY (Silent Print Toast + Open Bills strip + Pending Guest Orders + Big Tile Cards) */}
          <div className="thin-scroll flex-1 overflow-y-auto px-2.5 pt-3 pb-24 sm:px-4 lg:pb-6">
          {/* 1-Click Direct Print Confirmation Banner */}
          {silentPrintBanner && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-emerald-900 shadow-xs">
              <div className="flex items-center gap-2 text-xs font-bold">
                <Printer className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>{silentPrintBanner.message}</span>
              </div>
              <div className="flex items-center gap-2">
                {silentPrintBanner.previewPayload && (
                  <button
                    type="button"
                    onClick={() => {
                      setPrintPreview(silentPrintBanner.previewPayload!);
                      setSilentPrintBanner(null);
                    }}
                    className="rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100"
                  >
                    View Slip
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSilentPrintBanner(null)}
                  className="text-emerald-700 hover:text-emerald-950"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
          {/* Open Saved Bills Quick Switcher */}
          {openHeldOrders.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-orange-200 bg-orange-50/70 px-3.5 py-2.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#C2410C]">
                <Lock className="h-3.5 w-3.5" />
                Occupied / Open Bills ({openHeldOrders.length}):
              </span>
              {openHeldOrders.map((ord) => {
                const isSelected = ord.slotKey === activeSlotKey;
                return (
                  <button
                    key={ord.id}
                    type="button"
                    onClick={() => selectSlotFromOpenOrder(ord)}
                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-xl px-3 py-1 text-xs font-bold transition tabular-nums ${
                      isSelected
                        ? 'bg-[#C2410C] text-white shadow-xs'
                        : 'border border-orange-200 bg-white text-zinc-800 hover:border-[#C2410C]'
                    }`}
                  >
                    <span>{ord.tableLabel}</span>
                    <span className={isSelected ? 'text-orange-100' : 'text-stone-400'}>·</span>
                    <span>{formatPaiseInr(ord.totalGrossPaise, true)}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Pending Guest Orders Queue */}
          {pendingGuestOrders.length > 0 && (
            <div className="mb-4 rounded-2xl border border-amber-300 bg-amber-50/90 p-3.5 shadow-xs">
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500 text-white">
                    <BellRing className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-amber-950">
                      Guest Orders — Pending Payment ({pendingGuestOrders.length})
                    </h2>
                    <p className="text-xs text-amber-800">
                      Tap Paid to generate GST invoice and fire station KOTs to Kitchen
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                {pendingGuestOrders.map((order) => (
                  <div
                    key={order.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-white p-3 shadow-2xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900">
                          {order.tableLabel}
                        </span>
                        <span className="text-xs font-semibold text-stone-500">
                          {order.orderNumber}
                        </span>
                        {order.paymentMode && (
                          <span className="rounded-md bg-orange-100 px-2 py-0.5 text-[10px] font-bold tracking-wide text-[#C2410C] uppercase">
                            {order.paymentMode}
                          </span>
                        )}
                      </div>
                      {(order.customerName || order.customerPhone) && (
                        <p className="mt-1 truncate text-xs font-semibold text-zinc-700 tabular-nums">
                          {order.customerName || 'Guest'}
                          {order.customerPhone ? ` · ${order.customerPhone}` : ''}
                        </p>
                      )}
                      <p className="mt-1 truncate text-xs text-stone-600">
                        {order.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
                      </p>
                      <p className="mt-0.5 text-sm font-bold text-zinc-900 tabular-nums">
                        {formatPaiseInr(order.totalGrossPaise)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSettlingOrder(order);
                          const preferredMode =
                            order.paymentMode && acceptedPaymentModes.includes(order.paymentMode)
                              ? order.paymentMode
                              : acceptedPaymentModes[0];
                          setSettlePayMode(preferredMode);
                          setSettleTipRupees(
                            order.tipPaise && order.tipPaise > 0
                              ? String(Math.round(order.tipPaise / 100))
                              : ''
                          );
                        }}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        Paid
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Menu Cards Grid with Inline - qty + Stepper */}
          {filteredMenu.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-stone-300 bg-white px-6 py-14 text-center">
              <p className="text-base font-bold text-zinc-900">
                {state.menu.length === 0 ? 'Your menu is empty' : 'No matching menu items'}
              </p>
              <p className="mx-auto mt-1 max-w-sm text-xs text-stone-500">
                {state.menu.length === 0
                  ? 'Start by adding your restaurant details, tables (with QR codes), and menu items in Admin.'
                  : 'Try clearing your search or switching menu categories.'}
              </p>
              {state.menu.length === 0 && (
                <Link
                  to="/admin"
                  className="mt-4 inline-flex min-h-[42px] items-center justify-center rounded-xl bg-[#C2410C] px-4 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412]"
                >
                  Open Admin Setup →
                </Link>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 2xl:grid-cols-4">
              {filteredMenu.map((item) => {
              const qty = itemCountInCart.get(item.id) || 0;
              const hasMods = Boolean(item.modifiers && item.modifiers.length > 0);
              const hasHalf = Boolean(item.hasHalf && item.halfPricePaise != null);
              const needsModal = hasMods || hasHalf;
              return (
                <div
                  key={item.id}
                  onClick={() => {
                    if (needsModal) {
                      setCustomizingItem(item);
                    } else {
                      addToCart(item, 1);
                    }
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
                  className={`group relative flex min-h-[142px] cursor-pointer flex-col justify-between rounded-xl border p-2 text-left transition select-none sm:min-h-[224px] sm:rounded-2xl sm:p-3.5 ${
                    qty > 0
                      ? 'border-2 border-emerald-600 bg-emerald-50/75 shadow-sm ring-1 ring-emerald-600/20'
                      : 'border-stone-200/90 bg-white hover:border-stone-300 hover:shadow-md'
                  }`}
                >
                  {/* Top-right red clear badge when item is in cart */}
                  {qty > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeMenuItemFromCart(item.id);
                      }}
                      title={`Remove ${item.name} from bill`}
                      aria-label={`Remove ${item.name} from bill`}
                      className="absolute -top-1.5 -right-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-lg bg-red-600 text-white shadow-sm transition hover:bg-red-700 active:scale-95 sm:-top-2 sm:-right-2 sm:h-7 sm:w-7"
                    >
                      <X className="h-3.5 w-3.5 stroke-[2.75] sm:h-4 sm:w-4" />
                    </button>
                  )}

                  {/* Clean Blank Tile Header (no logo/photo) */}
                  <div>
                    <div
                      className={`relative flex h-12 w-full items-center justify-center rounded-lg border sm:h-20 sm:rounded-xl ${
                        qty > 0
                          ? 'border-emerald-200 bg-white/90'
                          : 'border-stone-200/80 bg-stone-50/70'
                      }`}
                    >
                      {/* Veg / Non-Veg indicator */}
                      <span
                        title={item.isVeg ? 'Veg' : 'Non-Veg'}
                        className={`absolute top-1.5 left-1.5 inline-flex h-3.5 w-3.5 items-center justify-center rounded-xs border bg-white sm:top-2 sm:left-2 sm:h-4 sm:w-4 ${
                          item.isVeg ? 'border-emerald-600' : 'border-red-600'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full sm:h-2 sm:w-2 ${
                            item.isVeg ? 'bg-emerald-600' : 'bg-red-600'
                          }`}
                        />
                      </span>

                      {/* Station tag */}
                      <span className="absolute top-1.5 right-1.5 rounded-md bg-white/90 px-1 py-0.5 text-[8px] font-bold tracking-wider text-stone-500 uppercase shadow-2xs sm:top-2 sm:right-2 sm:px-1.5 sm:text-[10px]">
                        {item.station}
                      </span>

                      {/* Options / Half pill */}
                      {(hasMods || hasHalf) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCustomizingItem(item);
                          }}
                          className="absolute right-1 bottom-1 inline-flex items-center gap-0.5 rounded-md bg-white/95 px-1.5 py-0.5 text-[9px] font-bold text-stone-700 shadow-2xs ring-1 ring-stone-200 transition hover:bg-orange-50 hover:text-[#C2410C] sm:right-2 sm:bottom-2 sm:gap-1 sm:rounded-lg sm:px-2 sm:text-[11px]"
                        >
                          <SlidersHorizontal className="h-2.5 w-2.5 sm:h-3 sm:w-3" />
                          {hasHalf && item.halfPricePaise != null
                            ? `Half ${formatPaiseInr(item.halfPricePaise, true)}`
                            : 'Options'}
                        </button>
                      )}
                    </div>

                    {/* Clear Item Name */}
                    <h3 className="mt-1.5 line-clamp-2 text-center text-xs font-extrabold leading-tight text-zinc-900 transition-colors group-hover:text-[#C2410C] sm:mt-2.5 sm:text-base sm:leading-snug">
                      {item.name}
                    </h3>
                  </div>

                  {/* Bottom Bar: Qty Stepper / Count + Highlighted Price Pill */}
                  <div className="mt-1.5 flex items-center justify-between gap-1.5 pt-0.5 sm:mt-3 sm:gap-2 sm:pt-1">
                    {qty > 0 ? (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex h-7 items-center rounded-lg bg-emerald-600 p-0.5 text-white shadow-xs sm:h-9 sm:rounded-xl"
                      >
                        <button
                          type="button"
                          onClick={() => adjustMenuItemQtyInline(item, -1)}
                          className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-white/15 active:scale-95 sm:h-8 sm:w-8 sm:rounded-lg"
                          aria-label={`Decrease quantity of ${item.name}`}
                        >
                          <Minus className="h-3.5 w-3.5 stroke-[2.5] sm:h-4 sm:w-4" />
                        </button>
                        <span className="min-w-[20px] text-center text-xs font-extrabold tabular-nums sm:min-w-[26px] sm:text-sm">
                          {qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => adjustMenuItemQtyInline(item, 1)}
                          className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-white/15 active:scale-95 sm:h-8 sm:w-8 sm:rounded-lg"
                          aria-label={`Increase quantity of ${item.name}`}
                        >
                          <Plus className="h-3.5 w-3.5 stroke-[2.5] sm:h-4 sm:w-4" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (needsModal) setCustomizingItem(item);
                          else adjustMenuItemQtyInline(item, 1);
                        }}
                        title="Add item"
                        className="inline-flex h-7 min-w-[32px] items-center justify-center rounded-lg border border-stone-300 bg-stone-50 px-2 text-xs font-bold text-stone-600 tabular-nums transition hover:border-[#C2410C] hover:bg-orange-50 hover:text-[#C2410C] active:scale-95 sm:h-9 sm:min-w-[42px] sm:rounded-xl sm:px-2.5 sm:text-sm"
                        aria-label={`Quick add ${item.name}`}
                      >
                        0
                      </button>
                    )}

                    <span
                      className={`rounded-lg border border-dashed px-2 py-0.5 text-xs font-extrabold tabular-nums sm:rounded-xl sm:px-2.5 sm:py-1 sm:text-base ${
                        qty > 0
                          ? 'border-emerald-400 bg-white text-emerald-900'
                          : 'border-stone-300 bg-stone-50 text-zinc-900'
                      }`}
                    >
                      {formatPaiseInr(item.pricePaise, true)}
                    </span>
                  </div>
                </div>
              );
            })}
            </div>
          )}
          </div>
        </div>
      </section>

      {/* RIGHT: Persistent Desktop/Tablet Landscape Billing Panel */}
      <aside className="hidden w-[400px] shrink-0 border-l border-stone-200 xl:w-[440px] lg:block">
        {renderBillingPanel()}
      </aside>

      {/* MOBILE: Sticky Bottom Cart Bar */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-stone-200 bg-white/95 p-3 backdrop-blur-md lg:hidden">
        <button
          type="button"
          onClick={() => setMobileCartOpen(true)}
          className="flex min-h-[50px] w-full items-center justify-between rounded-xl bg-[#C2410C] px-4 text-white shadow-md"
        >
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 min-w-[28px] items-center justify-center rounded-lg bg-white/20 px-2 text-sm font-bold tabular-nums">
              {totalItemCount}
            </span>
            <span className="text-sm font-bold">
              {orderType === 'takeaway' ? activeTakeawayLabel : activeTableLabel}
              {activeOpenOrder
                ? orderType === 'dine_in'
                  ? ' (Occupied)'
                  : ' (Open Bill)'
                : ' Bill'}
            </span>
          </div>
          <span className="text-base font-bold tabular-nums">
            {formatPaiseInr(calculatedBill.totalGrossPaise)} →
          </span>
        </button>
      </div>

      {/* MOBILE: Slide-up Billing Sheet */}
      {mobileCartOpen && (
        <div
          className="fixed inset-0 z-40 flex flex-col justify-end bg-zinc-950/50 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileCartOpen(false)}
        >
          <div
            className="flex h-[88vh] flex-col overflow-hidden rounded-t-2xl bg-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3">
              <h2 className="text-base font-bold text-zinc-900">
                {activeOpenOrder
                  ? `${activeOpenOrder.orderType === 'dine_in' ? 'Occupied' : 'Open Bill'} · ${activeOpenOrder.tableLabel}`
                  : 'Current Bill'}
              </h2>
              <button
                type="button"
                onClick={() => setMobileCartOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1">{renderBillingPanel()}</div>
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

      {/* Settle Guest Pending Order Modal */}
      {settlingOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-xs"
          onClick={() => setSettlingOrder(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <div>
                <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900">
                  {settlingOrder.tableLabel} · {settlingOrder.orderNumber}
                </span>
                <h3 className="mt-1.5 text-lg font-bold text-zinc-900">
                  Confirm Guest Payment
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSettlingOrder(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 hover:bg-stone-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-4 max-h-40 space-y-1.5 overflow-y-auto rounded-xl bg-stone-50 p-3 text-xs">
              {settlingOrder.items.map((i, idx) => (
                <div key={idx} className="flex justify-between gap-2">
                  <span className="text-zinc-800">
                    {i.quantity}x {i.name}
                    {i.modifiers && i.modifiers.length > 0
                      ? ` (+${i.modifiers.map((m) => m.name).join(', ')})`
                      : ''}
                  </span>
                  <span className="font-semibold tabular-nums">
                    {formatPaiseInr(i.lineSubtotalPaise)}
                  </span>
                </div>
              ))}
              {settleTipPaise > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Tip</span>
                  <span className="font-semibold tabular-nums">
                    {formatPaiseInr(settleTipPaise)}
                  </span>
                </div>
              )}
              <div className="flex justify-between border-t border-stone-200 pt-2 text-sm font-bold text-zinc-900">
                <span>Total (incl. GST &amp; Tip)</span>
                <span className="tabular-nums">
                  {formatPaiseInr(
                    settlingOrder.taxableBasePaise + settlingOrder.totalGstPaise + settleTipPaise
                  )}
                </span>
              </div>
            </div>

            <div className="mb-4">
              <p className="mb-1.5 text-xs font-semibold tracking-wider text-stone-500 uppercase">
                Tip (Optional)
              </p>
              <div className="flex items-center gap-1.5">
                {[0, 20, 50, 100].map((amt) => {
                  const active = (amt === 0 && settleTipPaise === 0) || settleTipPaise === amt * 100;
                  return (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setSettleTipRupees(amt === 0 ? '' : String(amt))}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'bg-[#C2410C] text-white'
                          : 'border border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                      }`}
                    >
                      {amt === 0 ? 'None' : `₹${amt}`}
                    </button>
                  );
                })}
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={settleTipRupees}
                  onChange={(e) => setSettleTipRupees(e.target.value)}
                  placeholder="Custom ₹"
                  aria-label="Settle custom tip"
                  className="h-8 flex-1 rounded-lg border border-stone-200 px-2.5 text-right text-xs font-bold tabular-nums outline-none focus:border-[#C2410C]"
                />
              </div>
            </div>

            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
                Payment Mode Received
              </p>
              {settlingOrder.paymentMode && (
                <span className="rounded-md bg-orange-50 px-2 py-0.5 text-[11px] font-bold text-[#C2410C] uppercase">
                  Guest selected: {settlingOrder.paymentMode}
                </span>
              )}
            </div>
            <div
              className={`mb-3 grid gap-1.5 ${
                acceptedPaymentModes.length === 1
                  ? 'grid-cols-1'
                  : acceptedPaymentModes.length === 2
                  ? 'grid-cols-2'
                  : acceptedPaymentModes.length === 3
                  ? 'grid-cols-3'
                  : 'grid-cols-4'
              }`}
            >
              {acceptedPaymentModes.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSettlePayMode(m)}
                  className={`min-h-[42px] rounded-xl border text-xs font-bold uppercase transition ${
                    settlePayMode === m
                      ? 'border-[#C2410C] bg-orange-50 text-[#C2410C]'
                      : 'border-stone-200 bg-white text-stone-600'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            {settlePayMode === 'split' && (
              <SplitPaymentEditor
                totalGrossPaise={settlingOrder.totalGrossPaise - (settlingOrder.tipPaise ?? 0) + settleTipPaise}
                method1={settleSplitMethod1}
                method2={settleSplitMethod2}
                amount1Rupees={settleSplitAmount1Rupees}
                availableMethods={acceptedBasePaymentModes}
                onChangeMethod1={setSettleSplitMethod1}
                onChangeMethod2={setSettleSplitMethod2}
                onChangeAmount1={setSettleSplitAmount1Rupees}
              />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  cancelPendingOrder(settlingOrder.id);
                  setSettlingOrder(null);
                }}
                className="min-h-[44px] rounded-xl border border-stone-200 px-3.5 text-xs font-semibold text-stone-600 hover:bg-red-50 hover:text-red-600"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  settlePayMode === 'split' &&
                  !computeSplitPayment(
                    settlingOrder.totalGrossPaise - (settlingOrder.tipPaise ?? 0) + settleTipPaise,
                    settleSplitMethod1,
                    settleSplitMethod2,
                    settleSplitAmount1Rupees
                  ).valid
                }
                onClick={() => {
                  const totalWithTip =
                    settlingOrder.totalGrossPaise - (settlingOrder.tipPaise ?? 0) + settleTipPaise;
                  const split =
                    settlePayMode === 'split'
                      ? computeSplitPayment(
                          totalWithTip,
                          settleSplitMethod1,
                          settleSplitMethod2,
                          settleSplitAmount1Rupees
                        )
                      : null;
                  if (split && !split.valid) return;
                  void handleSettleGuestOrder(
                    settlingOrder,
                    settlePayMode,
                    settleTipPaise,
                    split?.legs
                  );
                }}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-stone-300"
              >
                <CheckCircle2 className="h-4 w-4" />
                Mark Paid &amp; Fire KOTs
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden print-only slip container for direct window.print() without modal */}
      {!printPreview && directPrintAscii && (
        <div
          id="thermal-print-area"
          aria-hidden="true"
          className="pointer-events-none fixed -left-[9999px] top-0 text-black opacity-0"
        >
          {directPrintHasReceipt && state.printer.billLogoDataUrl && (
            <div className="mb-2 flex justify-center">
              <img
                src={state.printer.billLogoDataUrl}
                alt="Restaurant Logo"
                className="max-h-[56px] max-w-[160px] object-contain"
              />
            </div>
          )}
          <pre className="font-mono text-[11px] leading-[1.38] whitespace-pre">
            {directPrintAscii}
          </pre>
          {directPrintHasReceipt && state.printer.paymentQrDataUrl && (
            <div className="mt-2.5 flex flex-col items-center">
              <img
                src={state.printer.paymentQrDataUrl}
                alt="Payment QR Code"
                className="h-[132px] w-[132px] object-contain"
              />
              <span className="mt-1 font-mono text-[10px] font-semibold">Scan to Pay</span>
            </div>
          )}
        </div>
      )}

      {/* Receipt / KOT Preview Modal (only shown when explicitly opened via View) */}
      {printPreview && (
        <ThermalPrintModal
          restaurant={state.restaurant}
          order={printPreview.order}
          kots={printPreview.kots}
          initialTab={printPreview.initialTab}
          onClose={() => setPrintPreview(null)}
          onReprintKot={incrementKotReprint}
        />
      )}
    </div>
  );
};
