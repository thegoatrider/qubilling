import { supabase } from './supabaseClient';
import {
  DEFAULT_PRINTER_SETTINGS,
  DEFAULT_RESTAURANT,
  type InventoryCategory,
  type InventoryItem,
  type InventoryUnit,
  type MenuItem,
  type OrderRecord,
  type PaymentMode,
  type PersistedDemoState,
  type PrinterSettings,
} from '../data/seed';
import { DEFAULT_PRICING_SETTINGS, type Station } from './pricing-tax-engine';
import { getLocalDateStamp, type LocalKotTicket } from './kot-router';
import type { KotStatus } from './kot-state-derivation';

function toOrderRow(o: OrderRecord) {
  return {
    id: o.id,
    order_number: o.orderNumber,
    invoice_number: o.invoiceNumber ?? null,
    slot_key: o.slotKey ?? null,
    source: o.source,
    order_type: o.orderType,
    table_number: o.tableNumber ?? null,
    table_label: o.tableLabel,
    base_status: o.baseStatus,
    items: o.items,
    subtotal_paise: o.subtotalPaise,
    discount_paise: o.discountPaise,
    discount_reason: o.discountReason ?? null,
    service_charge_paise: o.serviceChargePaise,
    service_charge_percent: o.serviceChargePercent,
    taxable_base_paise: o.taxableBasePaise,
    cgst_paise: o.cgstPaise,
    sgst_paise: o.sgstPaise,
    total_gst_paise: o.totalGstPaise,
    gst_percent: o.gstPercent,
    total_gross_paise: o.totalGrossPaise,
    payment_mode: o.paymentMode ?? null,
    cash_tendered_paise: o.cashTenderedPaise ?? null,
    change_due_paise: o.changeDuePaise ?? null,
    special_instructions: o.specialInstructions ?? null,
    created_at: o.createdAt,
    paid_at: o.paidAt ?? null,
  };
}

function fromOrderRow(r: Record<string, unknown>): OrderRecord {
  return {
    id: String(r.id),
    orderNumber: String(r.order_number),
    invoiceNumber: r.invoice_number ? String(r.invoice_number) : undefined,
    slotKey: r.slot_key ? String(r.slot_key) : undefined,
    source: (r.source as 'pos' | 'guest') || 'pos',
    orderType: (r.order_type as 'dine_in' | 'takeaway') || 'dine_in',
    tableNumber: r.table_number != null ? Number(r.table_number) : undefined,
    tableLabel: String(r.table_label),
    baseStatus: r.base_status as OrderRecord['baseStatus'],
    items: Array.isArray(r.items) ? (r.items as OrderRecord['items']) : [],
    subtotalPaise: Number(r.subtotal_paise || 0),
    discountPaise: Number(r.discount_paise || 0),
    discountReason: r.discount_reason ? String(r.discount_reason) : undefined,
    serviceChargePaise: Number(r.service_charge_paise || 0),
    serviceChargePercent: Number(r.service_charge_percent || 0),
    taxableBasePaise: Number(r.taxable_base_paise || 0),
    cgstPaise: Number(r.cgst_paise || 0),
    sgstPaise: Number(r.sgst_paise || 0),
    totalGstPaise: Number(r.total_gst_paise || 0),
    gstPercent: Number(r.gst_percent ?? 5),
    totalGrossPaise: Number(r.total_gross_paise || 0),
    paymentMode: r.payment_mode ? (r.payment_mode as PaymentMode) : undefined,
    cashTenderedPaise: r.cash_tendered_paise != null ? Number(r.cash_tendered_paise) : undefined,
    changeDuePaise: r.change_due_paise != null ? Number(r.change_due_paise) : undefined,
    specialInstructions: r.special_instructions ? String(r.special_instructions) : undefined,
    createdAt: String(r.created_at),
    paidAt: r.paid_at ? String(r.paid_at) : undefined,
  };
}

function toKotRow(k: LocalKotTicket) {
  return {
    id: k.id,
    order_id: k.orderId,
    order_number: k.orderNumber,
    invoice_number: k.invoiceNumber ?? null,
    table_label: k.tableLabel,
    kot_number: k.kotNumber,
    station: k.station,
    status: k.status,
    items: k.items,
    special_instructions: k.specialInstructions ?? null,
    created_at: k.createdAt,
    accepted_at: k.acceptedAt ?? null,
    preparing_at: k.preparingAt ?? null,
    ready_at: k.readyAt ?? null,
    served_at: k.servedAt ?? null,
    reprint_count: k.reprintCount || 0,
  };
}

function fromKotRow(r: Record<string, unknown>): LocalKotTicket {
  return {
    id: String(r.id),
    orderId: String(r.order_id),
    orderNumber: String(r.order_number),
    invoiceNumber: r.invoice_number ? String(r.invoice_number) : undefined,
    tableLabel: String(r.table_label),
    kotNumber: String(r.kot_number),
    station: r.station as Station,
    status: r.status as KotStatus,
    items: Array.isArray(r.items) ? (r.items as LocalKotTicket['items']) : [],
    specialInstructions: r.special_instructions ? String(r.special_instructions) : undefined,
    createdAt: String(r.created_at),
    acceptedAt: r.accepted_at ? String(r.accepted_at) : undefined,
    preparingAt: r.preparing_at ? String(r.preparing_at) : undefined,
    readyAt: r.ready_at ? String(r.ready_at) : undefined,
    servedAt: r.served_at ? String(r.served_at) : undefined,
    reprintCount: Number(r.reprint_count || 0),
  };
}

function toMenuRow(item: MenuItem, idx: number) {
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    price_paise: item.pricePaise,
    station: item.station,
    is_veg: item.isVeg,
    popular: Boolean(item.popular),
    modifiers: item.modifiers ?? null,
    sort_order: idx,
  };
}

function fromMenuRow(r: Record<string, unknown>): MenuItem {
  return {
    id: String(r.id),
    name: String(r.name),
    description: String(r.description || ''),
    pricePaise: Number(r.price_paise || 0),
    station: r.station as Station,
    isVeg: Boolean(r.is_veg),
    popular: Boolean(r.popular),
    modifiers: Array.isArray(r.modifiers) ? (r.modifiers as MenuItem['modifiers']) : undefined,
  };
}

function toInventoryRow(item: InventoryItem) {
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    quantity: item.quantity,
    unit: item.unit,
    reorder_level: item.reorderLevel,
    unit_cost_paise: item.unitCostPaise,
    updated_at: item.updatedAt,
  };
}

function fromInventoryRow(r: Record<string, unknown>): InventoryItem {
  return {
    id: String(r.id),
    name: String(r.name),
    category: r.category as InventoryCategory,
    quantity: Number(r.quantity || 0),
    unit: r.unit as InventoryUnit,
    reorderLevel: Number(r.reorder_level || 0),
    unitCostPaise: Number(r.unit_cost_paise || 0),
    updatedAt: String(r.updated_at),
  };
}

function toSettingsRow(state: PersistedDemoState) {
  return {
    id: 'default',
    name: state.restaurant.name,
    address: state.restaurant.address,
    gstin: state.restaurant.gstin,
    food_gst_percent: state.pricing.foodGstPercent,
    service_charge_percent: state.pricing.serviceChargePercent,
    service_charge_enabled: state.pricing.serviceChargeEnabled,
    printer_settings: state.printer,
    date_stamp: state.dateStamp,
    invoice_seq: state.invoiceSeq,
    order_seq: state.orderSeq,
    kot_seq: state.kotSeq,
    updated_at: new Date().toISOString(),
  };
}

/**
 * Loads the full POS state from Supabase. Returns null if the DB has not been seeded yet.
 */
export async function fetchFullStateFromSupabase(): Promise<PersistedDemoState | null> {
  if (!supabase) return null;

  const [settingsRes, menuRes, invRes, ordersRes, kotsRes] = await Promise.all([
    supabase.from('restaurant_settings').select('*').eq('id', 'default').maybeSingle(),
    supabase.from('menu_items').select('*').order('sort_order', { ascending: true }),
    supabase.from('inventory_items').select('*').order('updated_at', { ascending: false }),
    supabase.from('orders').select('*').order('created_at', { ascending: false }).limit(250),
    supabase.from('kots').select('*').order('created_at', { ascending: true }).limit(400),
  ]);

  if (settingsRes.error) {
    throw new Error(settingsRes.error.message);
  }
  if (!settingsRes.data) {
    return null; // Fresh DB — needs initial seed
  }

  const s = settingsRes.data as Record<string, unknown>;
  const printerPatch =
    s.printer_settings && typeof s.printer_settings === 'object'
      ? (s.printer_settings as Partial<PrinterSettings>)
      : {};
  const kotSeqRaw =
    s.kot_seq && typeof s.kot_seq === 'object'
      ? (s.kot_seq as Partial<Record<Station, number>>)
      : {};

  return {
    version: 1,
    dateStamp: String(s.date_stamp || getLocalDateStamp()),
    restaurant: {
      name: String(s.name || DEFAULT_RESTAURANT.name),
      address: String(s.address || DEFAULT_RESTAURANT.address),
      gstin: String(s.gstin || DEFAULT_RESTAURANT.gstin),
    },
    pricing: {
      foodGstPercent: Number(s.food_gst_percent ?? DEFAULT_PRICING_SETTINGS.foodGstPercent),
      serviceChargePercent: Number(
        s.service_charge_percent ?? DEFAULT_PRICING_SETTINGS.serviceChargePercent
      ),
      serviceChargeEnabled: Boolean(s.service_charge_enabled),
    },
    printer: {
      ...DEFAULT_PRINTER_SETTINGS,
      ...printerPatch,
    },
    menu: (menuRes.data || []).map((r) => fromMenuRow(r as Record<string, unknown>)),
    inventory: (invRes.data || []).map((r) => fromInventoryRow(r as Record<string, unknown>)),
    invoiceSeq: Number(s.invoice_seq || 0),
    orderSeq: Number(s.order_seq || 0),
    kotSeq: {
      food: Number(kotSeqRaw.food || 0),
      beverage: Number(kotSeqRaw.beverage || 0),
      dessert: Number(kotSeqRaw.dessert || 0),
    },
    orders: (ordersRes.data || []).map((r) => fromOrderRow(r as Record<string, unknown>)),
    kots: (kotsRes.data || []).map((r) => fromKotRow(r as Record<string, unknown>)),
  };
}

/**
 * Replaces the entire Supabase dataset with the provided state (used for initial seed & Reset Demo).
 */
export async function pushFullStateToSupabase(state: PersistedDemoState): Promise<void> {
  if (!supabase) return;

  // Clear child tables first (kots cascades from orders, delete explicitly for cleanliness)
  await supabase.from('kots').delete().neq('id', '__none__');
  await supabase.from('orders').delete().neq('id', '__none__');
  await supabase.from('menu_items').delete().neq('id', '__none__');
  await supabase.from('inventory_items').delete().neq('id', '__none__');

  await supabase.from('restaurant_settings').upsert(toSettingsRow(state));

  if (state.menu.length > 0) {
    await supabase.from('menu_items').upsert(state.menu.map((m, i) => toMenuRow(m, i)));
  }
  if (state.inventory.length > 0) {
    await supabase.from('inventory_items').upsert(state.inventory.map(toInventoryRow));
  }
  if (state.orders.length > 0) {
    await supabase.from('orders').upsert(state.orders.map(toOrderRow));
  }
  if (state.kots.length > 0) {
    await supabase.from('kots').upsert(state.kots.map(toKotRow));
  }
}

export async function syncSettingsToSupabase(state: PersistedDemoState): Promise<void> {
  if (!supabase) return;
  await supabase.from('restaurant_settings').upsert(toSettingsRow(state));
}

export async function syncOrderAndKotsToSupabase(
  state: PersistedDemoState,
  order: OrderRecord,
  kotsToUpsert: LocalKotTicket[] = []
): Promise<void> {
  if (!supabase) return;
  await supabase.from('restaurant_settings').upsert(toSettingsRow(state));
  await supabase.from('orders').upsert(toOrderRow(order));
  if (kotsToUpsert.length > 0) {
    await supabase.from('kots').upsert(kotsToUpsert.map(toKotRow));
  }
}

export async function syncOrdersBatchToSupabase(orders: OrderRecord[]): Promise<void> {
  if (!supabase || orders.length === 0) return;
  await supabase.from('orders').upsert(orders.map(toOrderRow));
}

export async function syncKotToSupabase(kot: LocalKotTicket): Promise<void> {
  if (!supabase) return;
  await supabase.from('kots').upsert(toKotRow(kot));
}

export async function syncMenuReplaceToSupabase(menu: MenuItem[]): Promise<void> {
  if (!supabase) return;
  await supabase.from('menu_items').delete().neq('id', '__none__');
  if (menu.length > 0) {
    await supabase.from('menu_items').upsert(menu.map((m, i) => toMenuRow(m, i)));
  }
}

export async function syncMenuItemUpsertToSupabase(item: MenuItem, sortOrder = 0): Promise<void> {
  if (!supabase) return;
  await supabase.from('menu_items').upsert(toMenuRow(item, sortOrder));
}

export async function syncMenuItemDeleteToSupabase(menuItemId: string): Promise<void> {
  if (!supabase) return;
  await supabase.from('menu_items').delete().eq('id', menuItemId);
}

export async function syncInventoryUpsertToSupabase(item: InventoryItem): Promise<void> {
  if (!supabase) return;
  await supabase.from('inventory_items').upsert(toInventoryRow(item));
}

export async function syncInventoryDeleteToSupabase(id: string): Promise<void> {
  if (!supabase) return;
  await supabase.from('inventory_items').delete().eq('id', id);
}

/**
 * Subscribes to live Postgres Changes across all 5 tables so multiple devices stay synced in real time.
 */
export function subscribeToSupabaseChanges(onRemoteChange: () => void): () => void {
  if (!supabase) return () => {};

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  const trigger = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      onRemoteChange();
    }, 250);
  };

  const channel = supabase
    .channel('qubilling_realtime_sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'restaurant_settings' }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_items' }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_items' }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'kots' }, trigger)
    .subscribe();

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    void supabase?.removeChannel(channel);
  };
}
