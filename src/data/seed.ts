import type { ModifierOption, PricingSettings, Station } from '../lib/pricing-tax-engine';
import { DEFAULT_PRICING_SETTINGS } from '../lib/pricing-tax-engine';
import { getLocalDateStamp, type LocalKotTicket } from '../lib/kot-router';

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

export const DISCOUNT_REASONS = [
  'Regular guest',
  'Promo 10%',
  'Staff meal',
  'Manager comp',
  'Birthday treat',
] as const;

/**
 * Creates a completely blank workspace state for every newly registered/signed-in restaurant.
 */
export function createBlankState(defaultRestaurantName?: string): PersistedDemoState {
  const now = new Date();
  return {
    version: 2,
    dateStamp: getLocalDateStamp(now),
    restaurant: {
      name: defaultRestaurantName?.trim() || DEFAULT_RESTAURANT.name,
      address: '',
      gstin: '',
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
