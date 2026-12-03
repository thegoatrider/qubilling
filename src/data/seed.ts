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
  station: Station;
  isVeg: boolean;
  popular?: boolean;
  modifiers?: ModifierOption[];
}

export interface RestaurantProfile {
  name: string;
  address: string;
  gstin: string;
}

export interface PrinterSettings {
  paperWidth: 32 | 48; // 32 cols (58mm) or 48 cols (80mm)
  autoPrint: boolean;  // Auto-trigger OS print dialog fallback when no direct USB/Serial printer is paired
  autoCut: boolean;
  kotBuzzer: boolean;
  cashDrawerKick: boolean;
  serialBaudRate: 9600 | 115200;
  receiptPrinterName: string;
  foodPrinterName: string;
  beveragePrinterName: string;
  dessertPrinterName: string;
}

export type PaymentMode = 'cash' | 'card' | 'upi';

export interface OrderRecord {
  id: string;
  orderNumber: string;
  invoiceNumber?: string;
  slotKey?: string;
  source: 'pos' | 'guest';
  orderType: 'dine_in' | 'takeaway';
  tableNumber?: number;
  tableLabel: string;
  baseStatus: 'payment_pending' | 'held' | 'paid' | 'cancelled';
  items: Array<{
    cartKey?: string;
    menuItemId: string;
    name: string;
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
  totalGrossPaise: number;
  paymentMode?: PaymentMode;
  cashTenderedPaise?: number;
  changeDuePaise?: number;
  specialInstructions?: string;
  createdAt: string;
  paidAt?: string;
}

export type InventoryCategory =
  | 'Ingredients'
  | 'Dairy'
  | 'Bakery'
  | 'Beverages'
  | 'Packaging';

export type InventoryUnit = 'kg' | 'g' | 'L' | 'ml' | 'pcs' | 'packs';

export interface InventoryItem {
  id: string;
  name: string;
  category: InventoryCategory;
  quantity: number;
  unit: InventoryUnit;
  reorderLevel: number;
  unitCostPaise: number;
  updatedAt: string;
}

export interface PersistedDemoState {
  version: number;
  dateStamp: string;
  restaurant: RestaurantProfile;
  pricing: PricingSettings;
  printer: PrinterSettings;
  menu: MenuItem[];
  inventory: InventoryItem[];
  invoiceSeq: number;
  orderSeq: number;
  kotSeq: Record<Station, number>;
  orders: OrderRecord[];
  kots: LocalKotTicket[];
}

export const DEFAULT_RESTAURANT: RestaurantProfile = {
  name: 'Saffron & Bean Bistro',
  address: '100 Ft Rd, Indiranagar, Bengaluru',
  gstin: '29AABCS1429B1Z5',
};

export const DEFAULT_PRINTER_SETTINGS: PrinterSettings = {
  paperWidth: 32,
  autoPrint: false,
  autoCut: true,
  kotBuzzer: true,
  cashDrawerKick: false,
  serialBaudRate: 9600,
  receiptPrinterName: 'Counter Thermal 58mm (Direct USB)',
  foodPrinterName: 'Kitchen Hot Line Printer',
  beveragePrinterName: 'Espresso Bar Printer',
  dessertPrinterName: 'Dessert Pass Printer',
};

export const TABLES = [1, 2, 3, 4, 5, 6, 7, 8] as const;

export const DISCOUNT_REASONS = [
  'Regular guest',
  'Promo 10%',
  'Staff meal',
  'Manager comp',
  'Birthday treat',
] as const;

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
 * 20 pre-seeded café/bistro items across Food (9), Beverage (7), and Dessert (4).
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

export const SAMPLE_INVENTORY: Omit<InventoryItem, 'updatedAt'>[] = [
  {
    id: 'inv-beans',
    name: 'Chikmagalur Espresso Beans',
    category: 'Beverages',
    quantity: 8.5,
    unit: 'kg',
    reorderLevel: 3,
    unitCostPaise: 95000,
  },
  {
    id: 'inv-oat-milk',
    name: 'Barista Oat Milk',
    category: 'Dairy',
    quantity: 6,
    unit: 'L',
    reorderLevel: 8,
    unitCostPaise: 24000,
  },
  {
    id: 'inv-milk',
    name: 'Full Cream Milk',
    category: 'Dairy',
    quantity: 24,
    unit: 'L',
    reorderLevel: 10,
    unitCostPaise: 6800,
  },
  {
    id: 'inv-sourdough',
    name: 'Country Sourdough Loaves',
    category: 'Bakery',
    quantity: 12,
    unit: 'pcs',
    reorderLevel: 5,
    unitCostPaise: 14000,
  },
  {
    id: 'inv-avocado',
    name: 'Hass Avocados',
    category: 'Ingredients',
    quantity: 14,
    unit: 'pcs',
    reorderLevel: 10,
    unitCostPaise: 11000,
  },
  {
    id: 'inv-paneer',
    name: 'Fresh Malai Paneer',
    category: 'Dairy',
    quantity: 4,
    unit: 'kg',
    reorderLevel: 2,
    unitCostPaise: 42000,
  },
  {
    id: 'inv-burrata',
    name: 'Artisanal Burrata Cheese',
    category: 'Dairy',
    quantity: 5,
    unit: 'pcs',
    reorderLevel: 6,
    unitCostPaise: 21000,
  },
  {
    id: 'inv-cups',
    name: 'Takeaway Paper Cups (250ml)',
    category: 'Packaging',
    quantity: 180,
    unit: 'pcs',
    reorderLevel: 60,
    unitCostPaise: 650,
  },
];

/**
 * Generates clean initial pre-seeded state:
 * - 3 realistic completed & served orders from earlier today (so Daily Reports look great immediately)
 * - 0 active KOTs on the Kitchen board so the live client demo starts clean
 */
export function createInitialSeedState(): PersistedDemoState {
  const now = new Date();
  const dateStamp = getLocalDateStamp(now);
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
      const menu = SAMPLE_MENU.find((m) => m.id === entry.id)!;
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
    const orderId = `ord_seed_${orderSeq}`;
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
      cashTenderedPaise: spec.paymentMode === 'cash' ? Math.ceil(bill.totalGrossPaise / 10000) * 10000 : undefined,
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
      status: 'ready' as const,
      acceptedAt: ts.toISOString(),
      readyAt: servedTs,
    }));

    kots.push(...ticketBatch);
  }

  return {
    version: 1,
    dateStamp,
    restaurant: { ...DEFAULT_RESTAURANT },
    pricing: { ...DEFAULT_PRICING_SETTINGS },
    printer: { ...DEFAULT_PRINTER_SETTINGS },
    menu: SAMPLE_MENU.map((item) => ({
      ...item,
      modifiers: item.modifiers ? item.modifiers.map((m) => ({ ...m })) : undefined,
    })),
    inventory: SAMPLE_INVENTORY.map((item) => ({
      ...item,
      updatedAt: now.toISOString(),
    })),
    invoiceSeq,
    orderSeq,
    kotSeq,
    orders,
    kots,
  };
}
