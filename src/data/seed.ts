import type { EscPosRasterData } from '../lib/billImageUtils';
import type { ModifierOption, PricingSettings, Station } from '../lib/pricing-tax-engine';
import { calculateOrderBill, DEFAULT_PRICING_SETTINGS } from '../lib/pricing-tax-engine';
import {
  decomposeOrderIntoStationKots,
  formatInvoiceNumber,
  getLocalDateStamp,
  type LocalKotTicket,
} from '../lib/kot-router';

export interface MenuItem {
  id: string;
  name: string;
  description: string;
  pricePaise: number;
  hasHalf?: boolean;
  halfPricePaise?: number;
  station: Station;
  isVeg: boolean;
  popular?: boolean;
  guestAvailable?: boolean;
  modifiers?: ModifierOption[];
}

export interface RestaurantProfile {
  name: string;
  address: string;
  gstin: string;
  acceptedPaymentModes?: PaymentMode[];
}

export interface PrinterSettings {
  paperWidth: 32 | 40 | 48; // 32 cols (2-inch), 40 cols (76mm dot-matrix), or 48 cols (80mm)
  printerDpi?: 160 | 180 | 203;
  printerTechnology?: 'thermal' | 'dot_matrix';
  printerModelId?: string;
  autoPrint: boolean;  // Auto-trigger OS print dialog fallback when no direct USB/Serial printer is paired
  autoCut: boolean;
  kotBuzzer: boolean;
  cashDrawerKick: boolean;
  serialBaudRate: 9600 | 115200;
  receiptPrinterName: string;
  foodPrinterName: string;
  beveragePrinterName: string;
  dessertPrinterName: string;
  billLogoDataUrl?: string;
  billLogoEscPos?: EscPosRasterData;
  paymentQrDataUrl?: string;
  paymentQrEscPos?: EscPosRasterData;
}

export type BasePaymentMode = 'cash' | 'card' | 'upi';
export type PaymentMode = BasePaymentMode | 'split';

export const ALL_BASE_PAYMENT_MODES: BasePaymentMode[] = ['upi', 'card', 'cash'];
export const DEFAULT_ACCEPTED_PAYMENT_MODES: PaymentMode[] = ['upi', 'card', 'cash', 'split'];

export function normalizeAcceptedPaymentModes(raw: unknown): PaymentMode[] {
  if (!Array.isArray(raw)) {
    return [...DEFAULT_ACCEPTED_PAYMENT_MODES];
  }
  const set = new Set<PaymentMode>();
  for (const item of raw) {
    if (item === 'upi' || item === 'card' || item === 'cash' || item === 'split') {
      set.add(item);
    }
  }
  const baseModes = ALL_BASE_PAYMENT_MODES.filter((m) => set.has(m));
  if (baseModes.length === 0) {
    return [...DEFAULT_ACCEPTED_PAYMENT_MODES];
  }
  const result: PaymentMode[] = [...baseModes];
  if (baseModes.length >= 2 && set.has('split')) {
    result.push('split');
  }
  return result;
}

export interface SplitPaymentLeg {
  method: BasePaymentMode;
  amountPaise: number;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  invoiceNumber?: string;
  slotKey?: string;
  source: 'pos' | 'guest';
  orderType: 'dine_in' | 'takeaway';
  tableNumber?: number;
  tableLabel: string;
  customerName?: string;
  customerPhone?: string;
  baseStatus: 'payment_pending' | 'held' | 'paid' | 'cancelled';
  items: Array<{
    cartKey?: string;
    menuItemId: string;
    name: string;
    portion?: 'full' | 'half';
    quantity: number;
    sentToKitchenQty?: number;
    unitPricePaise: number;
    effectiveUnitPricePaise: number;
    lineSubtotalPaise: number;
    station: Station;
    specialInstructions?: string;
    modifiers?: Array<{ name: string; pricePaise: number }>;
  }>;
  subtotalPaise: number;
  discountPaise: number;
  discountReason?: string;
  serviceChargePaise: number;
  serviceChargePercent: number;
  taxableBasePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  totalGstPaise: number;
  gstPercent: number;
  tipPaise?: number;
  totalGrossPaise: number;
  paymentMode?: PaymentMode;
  splitPayments?: SplitPaymentLeg[];
  cashTenderedPaise?: number;
  changeDuePaise?: number;
  specialInstructions?: string;
  createdAt: string;
  paidAt?: string;
}

export interface StockSpendEntry {
  id: string;
  amountPaise: number;
  spentAt: string;
  note?: string;
}

export interface StockVariable {
  id: string;
  name: string;
  totalSpentPaise: number;
  entries: StockSpendEntry[];
  updatedAt: string;
}

export interface RestaurantTable {
  id: string;
  number: number;
  label: string;
  createdAt: string;
}

export interface PersistedDemoState {
  version: number;
  dateStamp: string;
  restaurant: RestaurantProfile;
  pricing: PricingSettings;
  printer: PrinterSettings;
  tables: RestaurantTable[];
  menu: MenuItem[];
  stockVariables: StockVariable[];
  invoiceSeq: number;
  orderSeq: number;
  kotSeq: Record<Station, number>;
  orders: OrderRecord[];
  kots: LocalKotTicket[];
}

export const DEFAULT_RESTAURANT: RestaurantProfile = {
  name: 'My Restaurant',
  address: '',
  gstin: '',
  acceptedPaymentModes: DEFAULT_ACCEPTED_PAYMENT_MODES,
};

export const DEFAULT_PRINTER_SETTINGS: PrinterSettings = {
  paperWidth: 48,
  printerDpi: 203,
  printerTechnology: 'thermal',
  printerModelId: 'generic_80mm',
  autoPrint: false,
  autoCut: true,
  kotBuzzer: true,
  cashDrawerKick: false,
  serialBaudRate: 9600,
  receiptPrinterName: 'Counter Thermal Printer (80mm)',
  foodPrinterName: 'Kitchen Hot Line Printer',
  beveragePrinterName: 'Espresso Bar Printer',
  dessertPrinterName: 'Dessert Pass Printer',
};

export const DISCOUNT_REASONS = [
  'Regular guest',
  'Promo 10%',
  'Staff meal',
  'Manager comp',
  'Birthday treat',
] as const;

/**
 * Creates a completely blank workspace state for every newly registered/signed-in restaurant outlet.
 */
export function createBlankState(
  defaultProfile?: string | Partial<RestaurantProfile>
): PersistedDemoState {
  const now = new Date();
  const profile: Partial<RestaurantProfile> =
    typeof defaultProfile === 'string' ? { name: defaultProfile } : defaultProfile || {};
  return {
    version: 2,
    dateStamp: getLocalDateStamp(now),
    restaurant: {
      name: profile.name?.trim() || DEFAULT_RESTAURANT.name,
      address: profile.address?.trim() || '',
      gstin: profile.gstin?.trim().toUpperCase() || '',
    },
    pricing: { ...DEFAULT_PRICING_SETTINGS },
    printer: { ...DEFAULT_PRINTER_SETTINGS },
    tables: [],
    menu: [],
    stockVariables: [],
    invoiceSeq: 0,
    orderSeq: 0,
    kotSeq: { food: 0, beverage: 0, dessert: 0 },
    orders: [],
    kots: [],
  };
}

export const DEMO_DEFAULT_RESTAURANT: RestaurantProfile = {
  name: 'Qubill Demo Bistro',
  address: '100 Ft Rd, Indiranagar, Bengaluru',
  gstin: '29AABCS1429B1Z5',
};

export const DEFAULT_TABLE_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

export function createDefaultTables(nowIso = new Date().toISOString()): RestaurantTable[] {
  return DEFAULT_TABLE_NUMBERS.map((num) => ({
    id: `table-${num}`,
    number: num,
    label: `Table ${num}`,
    createdAt: nowIso,
  }));
}

const COFFEE_MODIFIERS: ModifierOption[] = [
  { id: 'mod-extra-shot', name: 'Extra Espresso Shot', pricePaise: 5000 },
  { id: 'mod-oat-milk', name: 'Oat Milk', pricePaise: 6000 },
  { id: 'mod-hazelnut', name: 'Hazelnut Syrup', pricePaise: 4000 },
  { id: 'mod-iced', name: 'Make it Iced', pricePaise: 2000 },
];

const FOOD_ADDONS: ModifierOption[] = [
  { id: 'mod-extra-cheese', name: 'Extra Aged Cheddar', pricePaise: 4500 },
  { id: 'mod-truffle-oil', name: 'Truffle Oil Drizzle', pricePaise: 7000 },
  { id: 'mod-gf-bread', name: 'Gluten-Free Bread', pricePaise: 5000 },
];

const DESSERT_ADDONS: ModifierOption[] = [
  { id: 'mod-vanilla-scoop', name: 'Vanilla Gelato Scoop', pricePaise: 8000 },
  { id: 'mod-choco-sauce', name: 'Warm Dark Chocolate', pricePaise: 4000 },
];

/**
 * 20 sample café/bistro items across Food (9), Beverage (7), and Dessert (4) for Demo Engine mode.
 */
export const SAMPLE_MENU: MenuItem[] = [
  // FOOD (9 items)
  {
    id: 'food-avo-toast',
    name: 'Avocado Sourdough Toast',
    description: 'Smashed Hass avocado, poached egg option, chilli oil, dukkah',
    pricePaise: 32000,
    station: 'food',
    isVeg: true,
    popular: true,
    modifiers: [
      { id: 'mod-poached-egg', name: 'Add Poached Egg', pricePaise: 5500 },
      { id: 'mod-feta', name: 'Crumbled Feta', pricePaise: 5000 },
      { id: 'mod-gf-bread', name: 'Gluten-Free Bread', pricePaise: 5000 },
    ],
  },
  {
    id: 'food-truffle-fries',
    name: 'Truffle Parmesan Fries',
    description: 'Hand-cut crispy fries, white truffle oil, aged parmesan, aioli',
    pricePaise: 24000,
    station: 'food',
    isVeg: true,
    popular: true,
    modifiers: [
      { id: 'mod-extra-aioli', name: 'Extra Garlic Aioli', pricePaise: 3500 },
      { id: 'mod-extra-cheese', name: 'Extra Parmesan', pricePaise: 4500 },
    ],
  },
  {
    id: 'food-paneer-panini',
    name: 'Smoked Paneer Pesto Panini',
    description: 'Char-grilled malai paneer, basil pesto, sun-dried tomato, focaccia',
    pricePaise: 31000,
    station: 'food',
    isVeg: true,
    modifiers: FOOD_ADDONS,
  },
  {
    id: 'food-chicken-burger',
    name: 'Crispy Buttermilk Chicken Burger',
    description: 'Brioche bun, spiced slaw, pickled jalapeños, chipotle mayo',
    pricePaise: 38000,
    station: 'food',
    isVeg: false,
    popular: true,
    modifiers: [
      { id: 'mod-extra-cheese', name: 'Extra Aged Cheddar', pricePaise: 4500 },
      { id: 'mod-side-fries', name: 'Side of Fries', pricePaise: 9000 },
    ],
  },
  {
    id: 'food-margherita',
    name: 'Wood-Fired Burrata Flatbread',
    description: 'San Marzano tomato, fresh burrata, sweet basil, cold-pressed olive oil',
    pricePaise: 44000,
    station: 'food',
    isVeg: true,
    popular: true,
    modifiers: [
      { id: 'mod-truffle-oil', name: 'Truffle Oil Drizzle', pricePaise: 7000 },
      { id: 'mod-jalapeno', name: 'Pickled Jalapenos', pricePaise: 3000 },
    ],
  },
  {
    id: 'food-pesto-pasta',
    name: 'Rigatoni Alla Vodka',
    description: 'Slow-simmered tomato cream, Calabrian chilli, roasted garlic, basil',
    pricePaise: 42000,
    station: 'food',
    isVeg: true,
    modifiers: [
      { id: 'mod-grilled-chicken', name: 'Add Grilled Chicken', pricePaise: 9500 },
      { id: 'mod-extra-cheese', name: 'Extra Parmesan', pricePaise: 4500 },
    ],
  },
  {
    id: 'food-shakshuka',
    name: 'Spiced Skillet Shakshuka',
    description: 'Two baked eggs in roasted pepper-tomato ragout with grilled sourdough',
    pricePaise: 35000,
    station: 'food',
    isVeg: false,
    modifiers: [
      { id: 'mod-extra-sourdough', name: 'Extra Sourdough', pricePaise: 5000 },
      { id: 'mod-feta', name: 'Crumbled Feta', pricePaise: 5000 },
    ],
  },
  {
    id: 'food-hummus-bowl',
    name: 'Mezze & Roasted Garlic Hummus',
    description: 'Whipped chickpea hummus, zaatar pita, marinated olives, falafel',
    pricePaise: 29000,
    station: 'food',
    isVeg: true,
  },
  {
    id: 'food-katsu-sando',
    name: 'Mushroom Truffle Melt',
    description: 'Sauteed cremini & shiitake, caramelized onion, gruyere on country loaf',
    pricePaise: 34000,
    station: 'food',
    isVeg: true,
    modifiers: FOOD_ADDONS,
  },

  // BEVERAGES (7 items)
  {
    id: 'bev-flat-white',
    name: 'Single-Origin Flat White',
    description: 'Chikmagalur Estate double ristretto with velvety microfoam',
    pricePaise: 21000,
    station: 'beverage',
    isVeg: true,
    popular: true,
    modifiers: COFFEE_MODIFIERS,
  },
  {
    id: 'bev-cold-brew',
    name: '18-Hour Craft Cold Brew',
    description: 'Smooth chocolatey cold brew served over crystal ice',
    pricePaise: 22000,
    station: 'beverage',
    isVeg: true,
    popular: true,
    modifiers: [
      { id: 'mod-oat-milk', name: 'Oat Milk Splash', pricePaise: 6000 },
      { id: 'mod-tonic', name: 'Botanical Tonic Top-up', pricePaise: 5000 },
      { id: 'mod-vanilla-syrup', name: 'Madagascar Vanilla', pricePaise: 4000 },
    ],
  },
  {
    id: 'bev-cappuccino',
    name: 'Artisan Cappuccino',
    description: 'Balanced espresso, steamed milk, dense glossy foam',
    pricePaise: 19500,
    station: 'beverage',
    isVeg: true,
    modifiers: COFFEE_MODIFIERS,
  },
  {
    id: 'bev-matcha',
    name: 'Ceremonial Iced Matcha Latte',
    description: 'Uji grade-A matcha whisked over ice with creamy milk',
    pricePaise: 26000,
    station: 'beverage',
    isVeg: true,
    popular: true,
    modifiers: [
      { id: 'mod-oat-milk', name: 'Oat Milk', pricePaise: 6000 },
      { id: 'mod-honey', name: 'Wildflower Honey', pricePaise: 3000 },
    ],
  },
  {
    id: 'bev-masala-chai',
    name: 'House Kadak Masala Chai',
    description: 'Assam CTC steeped with crushed green cardamom, ginger & clove',
    pricePaise: 14000,
    station: 'beverage',
    isVeg: true,
  },
  {
    id: 'bev-yuzu-cooler',
    name: 'Yuzu & Mint Sparkling Cooler',
    description: 'Japanese yuzu citrus, fresh mint, sparkling soda',
    pricePaise: 19000,
    station: 'beverage',
    isVeg: true,
  },
  {
    id: 'bev-berry-smoothie',
    name: 'Wild Berry Protein Smoothie',
    description: 'Blueberry, strawberry, Greek yogurt, chia seeds',
    pricePaise: 25000,
    station: 'beverage',
    isVeg: true,
  },

  // DESSERTS (4 items)
  {
    id: 'des-tiramisu',
    name: 'Classic Espresso Tiramisu',
    description: 'Mascarpone zabaglione, espresso-soaked savoiardi, Valrhona cocoa',
    pricePaise: 28000,
    station: 'dessert',
    isVeg: true,
    popular: true,
    modifiers: DESSERT_ADDONS,
  },
  {
    id: 'des-basque-cheesecake',
    name: 'Burnt Basque Cheesecake',
    description: 'Caramelized crust, molten creamy center, berry compote',
    pricePaise: 31000,
    station: 'dessert',
    isVeg: true,
    popular: true,
    modifiers: DESSERT_ADDONS,
  },
  {
    id: 'des-choco-brownie',
    name: '70% Belgian Chocolate Brownie',
    description: 'Warm fudgy dark chocolate brownie with sea salt flakes',
    pricePaise: 22000,
    station: 'dessert',
    isVeg: true,
    modifiers: DESSERT_ADDONS,
  },
  {
    id: 'des-croissant',
    name: 'Almond Butter Croissant',
    description: 'Twice-baked French laminated pastry filled with frangipane',
    pricePaise: 18500,
    station: 'dessert',
    isVeg: true,
  },
];

function makeDemoIdPrefix(scopeId?: string): string {
  const cleaned = (scopeId || 'demo')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);
  return `demo_${cleaned || 'outlet'}`;
}

export function createSampleStockVariables(
  now = new Date(),
  idPrefix = 'demo_outlet'
): StockVariable[] {
  const iso = now.toISOString();
  const earlierToday = new Date(now.getTime() - 180 * 60_000).toISOString();
  return [
    {
      id: `${idPrefix}_var-vegetables`,
      name: 'Vegetables & Produce',
      totalSpentPaise: 85000,
      entries: [
        {
          id: `${idPrefix}_spend-veg-1`,
          amountPaise: 85000,
          spentAt: earlierToday,
          note: 'Morning mandi supply',
        },
      ],
      updatedAt: earlierToday,
    },
    {
      id: `${idPrefix}_var-dairy`,
      name: 'Dairy & Milk',
      totalSpentPaise: 62000,
      entries: [
        {
          id: `${idPrefix}_spend-dairy-1`,
          amountPaise: 62000,
          spentAt: earlierToday,
          note: 'Milk, oat milk & paneer',
        },
      ],
      updatedAt: earlierToday,
    },
    {
      id: `${idPrefix}_var-coffee-bev`,
      name: 'Coffee Beans & Beverages',
      totalSpentPaise: 110000,
      entries: [
        {
          id: `${idPrefix}_spend-coffee-1`,
          amountPaise: 110000,
          spentAt: iso,
          note: 'Roastery restock',
        },
      ],
      updatedAt: iso,
    },
    {
      id: `${idPrefix}_var-dry-spices`,
      name: 'Groceries & Spices',
      totalSpentPaise: 0,
      entries: [],
      updatedAt: iso,
    },
    {
      id: `${idPrefix}_var-packaging`,
      name: 'Packaging & Disposables',
      totalSpentPaise: 0,
      entries: [],
      updatedAt: iso,
    },
  ];
}

/**
 * Generates a rich pre-seeded workspace for the Qubill Demo Engine account:
 * - 20 café/bistro menu items with modifiers across Food, Beverage, and Dessert stations
 * - 8 dine-in tables ready for POS & Guest QR demos
 * - 5 stock spend categories with morning entries
 * - 3 realistic completed & served orders from earlier today (so Reports look live immediately)
 * - 0 active KOTs on the Kitchen board so each live customer demo starts clean
 * All IDs are prefixed with `scopeId` so multiple outlets in the Demo Engine org never collide in Postgres.
 */
export function createDemoSeedState(
  defaultProfile?: string | Partial<RestaurantProfile>,
  scopeId?: string
): PersistedDemoState {
  const now = new Date();
  const dateStamp = getLocalDateStamp(now);
  const idPrefix = makeDemoIdPrefix(scopeId);
  const profile: Partial<RestaurantProfile> =
    typeof defaultProfile === 'string' ? { name: defaultProfile } : defaultProfile || {};

  const scopedMenu: MenuItem[] = SAMPLE_MENU.map((item) => ({
    ...item,
    id: `${idPrefix}_${item.id}`,
    modifiers: item.modifiers ? item.modifiers.map((m) => ({ ...m })) : undefined,
  }));

  const kotSeq: Record<Station, number> = { food: 0, beverage: 0, dessert: 0 };
  const allocateStationSeq = (st: Station) => {
    kotSeq[st] += 1;
    return kotSeq[st];
  };

  const seedSpecs: Array<{
    minutesAgo: number;
    tableNumber?: number;
    orderType: 'dine_in' | 'takeaway';
    paymentMode: PaymentMode;
    items: Array<{ id: string; qty: number; modIds?: string[] }>;
  }> = [
    {
      minutesAgo: 95,
      tableNumber: 2,
      orderType: 'dine_in',
      paymentMode: 'upi',
      items: [
        { id: 'food-avo-toast', qty: 1 },
        { id: 'bev-flat-white', qty: 2, modIds: ['mod-oat-milk'] },
        { id: 'des-tiramisu', qty: 1 },
      ],
    },
    {
      minutesAgo: 58,
      tableNumber: 5,
      orderType: 'dine_in',
      paymentMode: 'card',
      items: [
        { id: 'food-margherita', qty: 1 },
        { id: 'food-truffle-fries', qty: 1 },
        { id: 'bev-matcha', qty: 1 },
        { id: 'bev-cold-brew', qty: 1 },
      ],
    },
    {
      minutesAgo: 24,
      orderType: 'takeaway',
      paymentMode: 'cash',
      items: [
        { id: 'food-chicken-burger', qty: 1, modIds: ['mod-extra-cheese'] },
        { id: 'des-basque-cheesecake', qty: 1 },
      ],
    },
  ];

  const orders: OrderRecord[] = [];
  const kots: LocalKotTicket[] = [];
  let invoiceSeq = 0;
  let orderSeq = 0;

  for (const spec of seedSpecs) {
    invoiceSeq += 1;
    orderSeq += 1;
    const ts = new Date(now.getTime() - spec.minutesAgo * 60_000);
    const servedTs = new Date(ts.getTime() + 11 * 60_000).toISOString();

    const lineInputs = spec.items.map((entry) => {
      const scopedId = `${idPrefix}_${entry.id}`;
      const menu = scopedMenu.find((m) => m.id === scopedId)!;
      const mods = (entry.modIds || [])
        .map((mid) => menu.modifiers?.find((mo) => mo.id === mid))
        .filter((x): x is ModifierOption => Boolean(x))
        .map((m) => ({ name: m.name, pricePaise: m.pricePaise }));

      return {
        menuItemId: menu.id,
        name: menu.name,
        quantity: entry.qty,
        unitPricePaise: menu.pricePaise,
        station: menu.station,
        modifiers: mods.length > 0 ? mods : undefined,
      };
    });

    const bill = calculateOrderBill(lineInputs, DEFAULT_PRICING_SETTINGS);
    const invoiceNumber = formatInvoiceNumber(invoiceSeq, ts);
    const orderNumber = `ORD-${String(orderSeq).padStart(3, '0')}`;
    const orderId = `${idPrefix}_ord_seed_${orderSeq}`;
    const tableLabel =
      spec.orderType === 'takeaway' ? 'Takeaway' : `Table ${spec.tableNumber}`;

    orders.push({
      id: orderId,
      orderNumber,
      invoiceNumber,
      source: 'pos',
      orderType: spec.orderType,
      tableNumber: spec.tableNumber,
      tableLabel,
      baseStatus: 'paid',
      items: bill.lineItems,
      subtotalPaise: bill.subtotalPaise,
      discountPaise: bill.discountPaise,
      serviceChargePaise: bill.serviceChargePaise,
      serviceChargePercent: DEFAULT_PRICING_SETTINGS.serviceChargePercent,
      taxableBasePaise: bill.taxableBasePaise,
      cgstPaise: bill.cgstPaise,
      sgstPaise: bill.sgstPaise,
      totalGstPaise: bill.totalGstPaise,
      gstPercent: DEFAULT_PRICING_SETTINGS.foodGstPercent,
      totalGrossPaise: bill.totalGrossPaise,
      paymentMode: spec.paymentMode,
      cashTenderedPaise:
        spec.paymentMode === 'cash'
          ? Math.ceil(bill.totalGrossPaise / 10000) * 10000
          : undefined,
      changeDuePaise:
        spec.paymentMode === 'cash'
          ? Math.ceil(bill.totalGrossPaise / 10000) * 10000 - bill.totalGrossPaise
          : undefined,
      createdAt: ts.toISOString(),
      paidAt: ts.toISOString(),
    });

    const ticketBatch = decomposeOrderIntoStationKots(
      {
        orderId,
        orderNumber,
        invoiceNumber,
        tableLabel,
        items: lineInputs,
        createdAt: ts.toISOString(),
      },
      allocateStationSeq,
      ts
    ).map((t) => ({
      ...t,
      id: `${idPrefix}_${t.id}`,
      status: 'ready' as const,
      acceptedAt: ts.toISOString(),
      readyAt: servedTs,
    }));

    kots.push(...ticketBatch);
  }

  return {
    version: 2,
    dateStamp,
    restaurant: {
      name: profile.name?.trim() || DEMO_DEFAULT_RESTAURANT.name,
      address: profile.address?.trim() || DEMO_DEFAULT_RESTAURANT.address,
      gstin: profile.gstin?.trim().toUpperCase() || DEMO_DEFAULT_RESTAURANT.gstin,
    },
    pricing: { ...DEFAULT_PRICING_SETTINGS },
    printer: { ...DEFAULT_PRINTER_SETTINGS },
    tables: createDefaultTables(now.toISOString()),
    menu: scopedMenu,
    stockVariables: createSampleStockVariables(now, idPrefix),
    invoiceSeq,
    orderSeq,
    kotSeq,
    orders,
    kots,
  };
}
