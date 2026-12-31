import { isSupabaseProxied, supabase } from './supabaseClient';
import {
  DEFAULT_PRINTER_SETTINGS,
  DEFAULT_RESTAURANT,
  normalizeAcceptedPaymentModes,
  type MenuItem,
  type OrderRecord,
  type PaymentMode,
  type PersistedDemoState,
  type PrinterSettings,
  type RestaurantProfile,
  type RestaurantTable,
  type SplitPaymentLeg,
  type StockSpendEntry,
  type StockVariable,
} from '../data/seed';
import {
  DEFAULT_PRICING_SETTINGS,
  type PricingSettings,
  type Station,
} from './pricing-tax-engine';
import {
  deriveDailyCountersFromRecords,
  getLocalDateStamp,
  mergeDailyCounters,
  type LocalKotTicket,
} from './kot-router';
import type { KotStatus } from './kot-state-derivation';

export interface TenantScope {
  ownerId: string;
  organizationId?: string | null;
  outletId?: string | null;
}

export interface OrgSubscriptionSyncPayload {
  status: string;
  plan_name: string | null;
  expires_at: string | null;
  server_time: string;
  updated_at: string;
  subscription?: Record<string, unknown> | null;
  license?: Record<string, unknown> | null;
}

const orgSubscriptionSyncCache = new Map<string, OrgSubscriptionSyncPayload>();

/**
 * Persists the organization's active subscription/license snapshot into
 * restaurant_settings.printer_settings._org_subscription_sync so staff/cashier
 * logins in the same organization can inherit active billing access even when
 * the personal /api/subscription/me endpoint returns none.
 */
export async function syncOrgSubscriptionToSupabase(
  organizationId: string,
  payload: OrgSubscriptionSyncPayload,
  ownerId?: string
): Promise<boolean> {
  if (!supabase || !organizationId) return false;
  orgSubscriptionSyncCache.set(organizationId, payload);

  try {
    let { data: rows, error } = await supabase
      .from('restaurant_settings')
      .select('id, printer_settings')
      .eq('organization_id', organizationId);

    if ((!rows || rows.length === 0) && ownerId) {
      const ownerRes = await supabase
        .from('restaurant_settings')
        .select('id, printer_settings')
        .eq('owner_id', ownerId);
      if (!ownerRes.error && ownerRes.data && ownerRes.data.length > 0) {
        rows = ownerRes.data;
      }
    }

    if (error || !rows || rows.length === 0) return false;

    await Promise.all(
      rows.map(async (row) => {
        const current =
          row.printer_settings && typeof row.printer_settings === 'object'
            ? (row.printer_settings as Record<string, unknown>)
            : {};
        await supabase!
          .from('restaurant_settings')
          .update({
            organization_id: organizationId,
            printer_settings: {
              ...current,
              _org_subscription_sync: payload,
            },
          })
          .eq('id', String(row.id));
      })
    );
    return true;
  } catch {
    return false;
  }
}

function scopeColumns(scope: TenantScope) {
  return {
    owner_id: scope.ownerId,
    ...(scope.organizationId ? { organization_id: scope.organizationId } : {}),
    ...(scope.outletId ? { outlet_id: scope.outletId } : {}),
  };
}

function getScopeFilterColumn(scope: TenantScope): { column: 'outlet_id' | 'owner_id'; value: string } {
  if (scope.outletId) {
    return { column: 'outlet_id', value: scope.outletId };
  }
  return { column: 'owner_id', value: scope.ownerId };
}

function toOrderRow(scope: TenantScope, o: OrderRecord) {
  const serializedItems =
    o.items.length > 0 &&
    ((o.paymentMode === 'split' && o.splitPayments?.length) ||
      o.customerName ||
      o.customerPhone)
      ? o.items.map((item, idx) =>
          idx === 0
            ? {
                ...item,
                ...(o.paymentMode === 'split' && o.splitPayments?.length
                  ? { _splitPayments: o.splitPayments }
                  : {}),
                ...(o.customerName || o.customerPhone
                  ? {
                      _customer: {
                        name: o.customerName || '',
                        phone: o.customerPhone || '',
                      },
                    }
                  : {}),
              }
            : item
        )
      : o.items;

  return {
    id: o.id,
    ...scopeColumns(scope),
    order_number: o.orderNumber,
    invoice_number: o.invoiceNumber ?? null,
    slot_key: o.slotKey ?? null,
    source: o.source,
    order_type: o.orderType,
    table_number: o.tableNumber ?? null,
    table_label: o.tableLabel,
    base_status: o.baseStatus,
    items: serializedItems,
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
    tip_paise: o.tipPaise ?? 0,
    total_gross_paise: o.totalGrossPaise,
    payment_mode:
      o.paymentMode === 'split'
        ? o.splitPayments?.[0]?.method ?? 'cash'
        : o.paymentMode ?? null,
    cash_tendered_paise: o.cashTenderedPaise ?? null,
    change_due_paise: o.changeDuePaise ?? null,
    special_instructions: o.specialInstructions ?? null,
    created_at: o.createdAt,
    paid_at: o.paidAt ?? null,
  };
}

function fromOrderRow(r: Record<string, unknown>): OrderRecord {
  const rawItems = Array.isArray(r.items) ? (r.items as Array<Record<string, unknown>>) : [];
  let splitPayments: SplitPaymentLeg[] | undefined;
  let metaCustomer: { name?: string; phone?: string } | undefined;
  const cleanedItems = rawItems.map((item, idx) => {
    if (idx === 0 && item && (Array.isArray(item._splitPayments) || item._customer)) {
      const rest = { ...item };
      if (Array.isArray(item._splitPayments)) {
        splitPayments = item._splitPayments as SplitPaymentLeg[];
        delete rest._splitPayments;
      }
      if (item._customer && typeof item._customer === 'object') {
        metaCustomer = item._customer as { name?: string; phone?: string };
        delete rest._customer;
      }
      return rest;
    }
    return item;
  }) as OrderRecord['items'];

  const customerName =
    (r.customer_name ? String(r.customer_name) : '') ||
    (metaCustomer?.name ? String(metaCustomer.name) : '');
  const customerPhone =
    (r.customer_phone ? String(r.customer_phone) : '') ||
    (metaCustomer?.phone ? String(metaCustomer.phone) : '');

  return {
    id: String(r.id),
    orderNumber: String(r.order_number),
    invoiceNumber: r.invoice_number ? String(r.invoice_number) : undefined,
    slotKey: r.slot_key ? String(r.slot_key) : undefined,
    source: (r.source as 'pos' | 'guest') || 'pos',
    orderType: (r.order_type as 'dine_in' | 'takeaway') || 'dine_in',
    tableNumber: r.table_number != null ? Number(r.table_number) : undefined,
    tableLabel: String(r.table_label),
    customerName: customerName || undefined,
    customerPhone: customerPhone || undefined,
    baseStatus: r.base_status as OrderRecord['baseStatus'],
    items: cleanedItems,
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
    tipPaise: r.tip_paise != null ? Number(r.tip_paise) : undefined,
    totalGrossPaise: Number(r.total_gross_paise || 0),
    paymentMode: splitPayments?.length
      ? 'split'
      : r.payment_mode
      ? (r.payment_mode as PaymentMode)
      : undefined,
    splitPayments,
    cashTenderedPaise: r.cash_tendered_paise != null ? Number(r.cash_tendered_paise) : undefined,
    changeDuePaise: r.change_due_paise != null ? Number(r.change_due_paise) : undefined,
    specialInstructions: r.special_instructions ? String(r.special_instructions) : undefined,
    createdAt: String(r.created_at),
    paidAt: r.paid_at ? String(r.paid_at) : undefined,
  };
}

function toKotRow(scope: TenantScope, k: LocalKotTicket) {
  return {
    id: k.id,
    ...scopeColumns(scope),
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

const GUEST_UNAVAILABLE_META = '__meta_guest_unavailable';

function toMenuRow(scope: TenantScope, item: MenuItem, idx: number) {
  const baseModifiers = (item.modifiers ?? []).filter(
    (m) => m.name !== GUEST_UNAVAILABLE_META
  );
  const serializedModifiers =
    item.guestAvailable === false
      ? [...baseModifiers, { name: GUEST_UNAVAILABLE_META, pricePaise: 0 }]
      : baseModifiers.length > 0
      ? baseModifiers
      : null;

  return {
    id: item.id,
    ...scopeColumns(scope),
    name: item.name,
    description: item.description,
    price_paise: item.pricePaise,
    has_half: Boolean(item.hasHalf),
    half_price_paise: item.hasHalf && item.halfPricePaise != null ? item.halfPricePaise : null,
    station: item.station,
    is_veg: item.isVeg,
    popular: Boolean(item.popular),
    guest_available: item.guestAvailable !== false,
    modifiers: serializedModifiers,
    sort_order: idx,
  };
}

function fromMenuRow(r: Record<string, unknown>): MenuItem {
  const rawModifiers = Array.isArray(r.modifiers)
    ? (r.modifiers as NonNullable<MenuItem['modifiers']>)
    : undefined;
  const hasMetaUnavailable = Boolean(
    rawModifiers?.some((m) => m.name === GUEST_UNAVAILABLE_META)
  );
  const cleanedModifiers = rawModifiers?.filter(
    (m) => m.name !== GUEST_UNAVAILABLE_META
  );

  return {
    id: String(r.id),
    name: String(r.name),
    description: String(r.description || ''),
    pricePaise: Number(r.price_paise || 0),
    hasHalf: Boolean(r.has_half),
    halfPricePaise: r.half_price_paise != null ? Number(r.half_price_paise) : undefined,
    station: r.station as Station,
    isVeg: Boolean(r.is_veg),
    popular: Boolean(r.popular),
    guestAvailable: r.guest_available === false || hasMetaUnavailable ? false : true,
    modifiers: cleanedModifiers && cleanedModifiers.length > 0 ? cleanedModifiers : undefined,
  };
}

const STOCK_VAR_CATEGORY = 'stock_variable';
const STOCK_SPEND_CATEGORY = 'stock_spend';

function toStockVariableRow(scope: TenantScope, variable: StockVariable) {
  return {
    id: variable.id,
    ...scopeColumns(scope),
    name: variable.name,
    category: STOCK_VAR_CATEGORY,
    quantity: variable.entries.length,
    unit: 'INR',
    reorder_level: 0,
    unit_cost_paise: Math.max(0, Math.round(variable.totalSpentPaise)),
    updated_at: variable.updatedAt,
  };
}

function toStockSpendEntryRow(scope: TenantScope, variableId: string, entry: StockSpendEntry) {
  return {
    id: entry.id,
    ...scopeColumns(scope),
    name: entry.note || '',
    category: STOCK_SPEND_CATEGORY,
    quantity: 1,
    unit: variableId,
    reorder_level: 0,
    unit_cost_paise: Math.max(0, Math.round(entry.amountPaise)),
    updated_at: entry.spentAt,
  };
}

function parseStockVariablesFromRows(rows: Record<string, unknown>[]): StockVariable[] {
  const varRows = rows.filter((r) => r.category === STOCK_VAR_CATEGORY);
  const spendRows = rows.filter((r) => r.category === STOCK_SPEND_CATEGORY);

  const entriesByVar = new Map<string, StockSpendEntry[]>();
  for (const r of spendRows) {
    const varId = String(r.unit || '');
    if (!varId) continue;
    const entry: StockSpendEntry = {
      id: String(r.id),
      amountPaise: Math.max(0, Number(r.unit_cost_paise || 0)),
      spentAt: String(r.updated_at || new Date().toISOString()),
      note: r.name ? String(r.name) : undefined,
    };
    const list = entriesByVar.get(varId) || [];
    list.push(entry);
    entriesByVar.set(varId, list);
  }

  return varRows
    .map((r) => {
      const id = String(r.id);
      const entries = (entriesByVar.get(id) || []).sort(
        (a, b) => new Date(b.spentAt).getTime() - new Date(a.spentAt).getTime()
      );
      const totalFromEntries = entries.reduce((sum, e) => sum + e.amountPaise, 0);
      const totalSpentPaise =
        entries.length > 0 ? totalFromEntries : Math.max(0, Number(r.unit_cost_paise || 0));
      return {
        id,
        name: String(r.name),
        totalSpentPaise,
        entries,
        updatedAt: String(r.updated_at || new Date().toISOString()),
      };
    })
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

function normalizeTables(raw: unknown): RestaurantTable[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const cleaned: RestaurantTable[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const num = Math.floor(Number(rec.number));
    if (!Number.isFinite(num) || num < 1 || seen.has(num)) continue;
    seen.add(num);
    cleaned.push({
      id: typeof rec.id === 'string' && rec.id ? rec.id : `table-${num}`,
      number: num,
      label: typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : `Table ${num}`,
      createdAt:
        typeof rec.createdAt === 'string' && rec.createdAt
          ? rec.createdAt
          : new Date().toISOString(),
    });
  }
  return cleaned.sort((a, b) => a.number - b.number);
}

const resolvedSettingsIdMap = new Map<string, string>();

function getScopeKey(scope: TenantScope): string {
  return scope.outletId || scope.ownerId;
}

function toSettingsRow(scope: TenantScope, state: PersistedDemoState) {
  const scopeKey = getScopeKey(scope);
  return {
    id: resolvedSettingsIdMap.get(scopeKey) || scopeKey,
    ...scopeColumns(scope),
    name: state.restaurant.name,
    address: state.restaurant.address,
    gstin: state.restaurant.gstin,
    food_gst_percent: state.pricing.foodGstPercent,
    service_charge_percent: state.pricing.serviceChargePercent,
    service_charge_enabled: state.pricing.serviceChargeEnabled,
    printer_settings: {
      ...state.printer,
      _tables: state.tables,
      _acceptedPaymentModes: normalizeAcceptedPaymentModes(state.restaurant.acceptedPaymentModes),
      ...(scope.organizationId && orgSubscriptionSyncCache.has(scope.organizationId)
        ? { _org_subscription_sync: orgSubscriptionSyncCache.get(scope.organizationId) }
        : {}),
    },
    date_stamp: state.dateStamp,
    invoice_seq: state.invoiceSeq,
    order_seq: state.orderSeq,
    kot_seq: state.kotSeq,
    updated_at: new Date().toISOString(),
  };
}

function dedupeRowsById(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  const seen = new Set<string>();
  const out: Record<string, unknown>[] = [];
  for (const row of rows) {
    const id = String(row.id || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(row);
  }
  return out;
}

function buildOwnerOrOrgFilter(scope: TenantScope): string {
  return scope.organizationId
    ? `and(owner_id.eq.${scope.ownerId},organization_id.is.null),organization_id.eq.${scope.organizationId}`
    : `owner_id.eq.${scope.ownerId}`;
}

const SUPABASE_PAGE_SIZE = 1000;

async function fetchAllRows(
  buildQuery: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>
): Promise<Record<string, unknown>[]> {
  const all: Record<string, unknown>[] = [];
  let from = 0;
  while (true) {
    const to = from + SUPABASE_PAGE_SIZE - 1;
    const { data, error } = await buildQuery(from, to);
    if (error) {
      throw new Error(error.message);
    }
    const batch = (data || []) as Record<string, unknown>[];
    all.push(...batch);
    if (batch.length < SUPABASE_PAGE_SIZE) {
      break;
    }
    from += SUPABASE_PAGE_SIZE;
  }
  return dedupeRowsById(all);
}

async function backfillRescuedRowsToOutlet(
  scope: TenantScope,
  tables: {
    settingsIds: string[];
    menuIds: string[];
    invIds: string[];
    orderIds: string[];
    kotIds: string[];
  }
): Promise<void> {
  if (!supabase || !scope.outletId) return;
  const patch = {
    outlet_id: scope.outletId,
    ...(scope.organizationId ? { organization_id: scope.organizationId } : {}),
  };

  const backfillTable = async (table: string, ids: string[]) => {
    for (const chunk of chunkArray(ids, 100)) {
      await supabase!.from(table).update(patch).in('id', chunk);
    }
  };

  try {
    await Promise.all([
      backfillTable('restaurant_settings', tables.settingsIds),
      backfillTable('menu_items', tables.menuIds),
      backfillTable('inventory_items', tables.invIds),
      backfillTable('orders', tables.orderIds),
      backfillTable('kots', tables.kotIds),
    ]);
  } catch {
    // Best-effort background backfill
  }
}

/**
 * Loads the authenticated outlet's (or legacy owner's) isolated POS state from Supabase.
 * Automatically rescues legacy/unassigned (outlet_id IS NULL) rows and, for single-outlet
 * organizations, any orphaned rows under the same owner/organization so menu & bills never vanish.
 * Returns null only if this restaurant outlet has no settings AND no data anywhere.
 */
export async function fetchFullStateFromSupabase(
  scope: TenantScope,
  options?: { isSingleOutlet?: boolean; isPrimaryOutlet?: boolean }
): Promise<PersistedDemoState | null> {
  if (!supabase || !scope.ownerId) return null;
  const sb = supabase;
  const { column, value } = getScopeFilterColumn(scope);
  const ownerOrOrg = buildOwnerOrOrgFilter(scope);
  const isSingleOutletWithId = Boolean(scope.outletId && options?.isSingleOutlet);

  const [settingsRes, menuRowsInitial, invRowsInitial, orderRowsInitial, kotRowsInitial] =
    await Promise.all([
      sb
        .from('restaurant_settings')
        .select('*')
        .eq(column, value)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      fetchAllRows((from, to) =>
        sb
          .from('menu_items')
          .select('*')
          .eq(column, value)
          .order('sort_order', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows((from, to) =>
        isSingleOutletWithId
          ? sb
              .from('inventory_items')
              .select('*')
              .or(ownerOrOrg)
              .order('updated_at', { ascending: false })
              .order('id', { ascending: false })
              .range(from, to)
          : sb
              .from('inventory_items')
              .select('*')
              .eq(column, value)
              .order('updated_at', { ascending: false })
              .order('id', { ascending: false })
              .range(from, to)
      ),
      fetchAllRows((from, to) =>
        isSingleOutletWithId
          ? sb
              .from('orders')
              .select('*')
              .or(ownerOrOrg)
              .order('created_at', { ascending: false })
              .order('id', { ascending: false })
              .range(from, to)
          : sb
              .from('orders')
              .select('*')
              .eq(column, value)
              .order('created_at', { ascending: false })
              .order('id', { ascending: false })
              .range(from, to)
      ),
      fetchAllRows((from, to) =>
        isSingleOutletWithId
          ? sb
              .from('kots')
              .select('*')
              .or(ownerOrOrg)
              .order('created_at', { ascending: true })
              .order('id', { ascending: true })
              .range(from, to)
          : sb
              .from('kots')
              .select('*')
              .eq(column, value)
              .order('created_at', { ascending: true })
              .order('id', { ascending: true })
              .range(from, to)
      ),
    ]);

  if (settingsRes.error) {
    throw new Error(settingsRes.error.message);
  }

  let settingsData = (settingsRes.data as Record<string, unknown> | null) ?? null;
  let menuRows = menuRowsInitial;
  let invRows = invRowsInitial;
  let orderRows = orderRowsInitial;
  let kotRows = kotRowsInitial;

  const rescuedSettingsIds: string[] = [];
  const rescuedMenuIds: string[] = [];
  const rescuedInvIds: string[] = [];
  const rescuedOrderIds: string[] = [];
  const rescuedKotIds: string[] = [];

  if (isSingleOutletWithId && scope.outletId) {
    // Rescue settings & menu if missing for the current outlet_id
    if (!settingsData || menuRows.length === 0) {
      const [anySettings, anyMenu] = await Promise.all([
        !settingsData
          ? sb
              .from('restaurant_settings')
              .select('*')
              .or(ownerOrOrg)
              .order('updated_at', { ascending: false })
              .limit(1)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        menuRows.length === 0
          ? fetchAllRows((from, to) =>
              sb
                .from('menu_items')
                .select('*')
                .or(ownerOrOrg)
                .order('sort_order', { ascending: true })
                .order('id', { ascending: true })
                .range(from, to)
            )
          : Promise.resolve([] as Record<string, unknown>[]),
      ]);

      if (!settingsData && anySettings.data) {
        settingsData = anySettings.data as Record<string, unknown>;
      }
      if (menuRows.length === 0 && anyMenu.length > 0) {
        menuRows = anyMenu;
      }
    }

    const needsOutletBackfill = (r: Record<string, unknown>) =>
      String(r.outlet_id || '') !== scope.outletId ||
      (scope.organizationId ? String(r.organization_id || '') !== scope.organizationId : false);

    if (settingsData?.id && needsOutletBackfill(settingsData)) {
      rescuedSettingsIds.push(String(settingsData.id));
    }
    for (const r of menuRows) {
      if (needsOutletBackfill(r)) rescuedMenuIds.push(String(r.id));
    }
    for (const r of invRows) {
      if (needsOutletBackfill(r)) rescuedInvIds.push(String(r.id));
    }
    for (const r of orderRows) {
      if (needsOutletBackfill(r)) rescuedOrderIds.push(String(r.id));
    }
    for (const r of kotRows) {
      if (needsOutletBackfill(r)) rescuedKotIds.push(String(r.id));
    }
  } else if (
    scope.outletId &&
    (options?.isPrimaryOutlet || !settingsData || menuRows.length === 0 || orderRows.length === 0)
  ) {
    // Rescue legacy/unassigned (outlet_id IS NULL) rows for this owner/org
    const [nullSettings, nullMenu, nullInv, nullOrders, nullKots] = await Promise.all([
      !settingsData
        ? sb
            .from('restaurant_settings')
            .select('*')
            .or(ownerOrOrg)
            .is('outlet_id', null)
            .order('updated_at', { ascending: false })
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      menuRows.length === 0
        ? fetchAllRows((from, to) =>
            sb
              .from('menu_items')
              .select('*')
              .or(ownerOrOrg)
              .is('outlet_id', null)
              .order('sort_order', { ascending: true })
              .order('id', { ascending: true })
              .range(from, to)
          )
        : Promise.resolve([] as Record<string, unknown>[]),
      fetchAllRows((from, to) =>
        sb
          .from('inventory_items')
          .select('*')
          .or(ownerOrOrg)
          .is('outlet_id', null)
          .order('updated_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to)
      ),
      fetchAllRows((from, to) =>
        sb
          .from('orders')
          .select('*')
          .or(ownerOrOrg)
          .is('outlet_id', null)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to)
      ),
      fetchAllRows((from, to) =>
        sb
          .from('kots')
          .select('*')
          .or(ownerOrOrg)
          .is('outlet_id', null)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to)
      ),
    ]);

    if (!settingsData && nullSettings.data) {
      settingsData = nullSettings.data as Record<string, unknown>;
      if (settingsData.id) rescuedSettingsIds.push(String(settingsData.id));
    }
    if (menuRows.length === 0 && nullMenu.length > 0) {
      menuRows = nullMenu;
      rescuedMenuIds.push(...menuRows.map((r) => String(r.id)));
    }
    if (nullInv.length > 0) {
      rescuedInvIds.push(...nullInv.map((r) => String(r.id)));
      invRows = dedupeRowsById([...invRows, ...nullInv]);
    }
    if (nullOrders.length > 0) {
      rescuedOrderIds.push(...nullOrders.map((r) => String(r.id)));
      orderRows = dedupeRowsById([...orderRows, ...nullOrders]).sort(
        (a, b) =>
          new Date(String(b.created_at || 0)).getTime() -
          new Date(String(a.created_at || 0)).getTime()
      );
    }
    if (nullKots.length > 0) {
      rescuedKotIds.push(...nullKots.map((r) => String(r.id)));
      kotRows = dedupeRowsById([...kotRows, ...nullKots]).sort(
        (a, b) =>
          new Date(String(a.created_at || 0)).getTime() -
          new Date(String(b.created_at || 0)).getTime()
      );
    }
  }

  if (
    rescuedSettingsIds.length > 0 ||
    rescuedMenuIds.length > 0 ||
    rescuedInvIds.length > 0 ||
    rescuedOrderIds.length > 0 ||
    rescuedKotIds.length > 0
  ) {
    void backfillRescuedRowsToOutlet(scope, {
      settingsIds: rescuedSettingsIds,
      menuIds: rescuedMenuIds,
      invIds: rescuedInvIds,
      orderIds: rescuedOrderIds,
      kotIds: rescuedKotIds,
    });
  }

  if (settingsData?.id) {
    resolvedSettingsIdMap.set(getScopeKey(scope), String(settingsData.id));
  }

  const hasAnyData =
    menuRows.length > 0 ||
    orderRows.length > 0 ||
    invRows.length > 0 ||
    kotRows.length > 0;

  if (!settingsData && !hasAnyData) {
    return null; // Brand-new outlet — initialize blank settings
  }

  const s = settingsData ?? {};
  const rawPrinterObj =
    s.printer_settings && typeof s.printer_settings === 'object'
      ? ({ ...(s.printer_settings as Record<string, unknown>) } as Record<string, unknown>)
      : {};
  const tables = normalizeTables(rawPrinterObj._tables);
  delete rawPrinterObj._tables;
  const acceptedPaymentModes = normalizeAcceptedPaymentModes(rawPrinterObj._acceptedPaymentModes);
  delete rawPrinterObj._acceptedPaymentModes;
  if (
    scope.organizationId &&
    rawPrinterObj._org_subscription_sync &&
    typeof rawPrinterObj._org_subscription_sync === 'object'
  ) {
    orgSubscriptionSyncCache.set(
      scope.organizationId,
      rawPrinterObj._org_subscription_sync as OrgSubscriptionSyncPayload
    );
  }
  delete rawPrinterObj._org_subscription_sync;
  const printerPatch = rawPrinterObj as Partial<PrinterSettings>;
  const kotSeqRaw =
    s.kot_seq && typeof s.kot_seq === 'object'
      ? (s.kot_seq as Partial<Record<Station, number>>)
      : {};

  const todayStamp = getLocalDateStamp();
  const isSameDay = String(s.date_stamp || '') === todayStamp;
  const orders = orderRows.map((r) => fromOrderRow(r));
  const kots = kotRows.map((r) => fromKotRow(r));
  const mergedCounters = mergeDailyCounters(
    todayStamp,
    isSameDay
      ? {
          dateStamp: todayStamp,
          invoiceSeq: Number(s.invoice_seq || 0),
          orderSeq: Number(s.order_seq || 0),
          kotSeq: {
            food: Number(kotSeqRaw.food || 0),
            beverage: Number(kotSeqRaw.beverage || 0),
            dessert: Number(kotSeqRaw.dessert || 0),
          },
        }
      : null,
    deriveDailyCountersFromRecords(orders, kots, todayStamp)
  );

  return {
    version: 2,
    dateStamp: todayStamp,
    restaurant: {
      name: String(s.name || DEFAULT_RESTAURANT.name),
      address: String(s.address || ''),
      gstin: String(s.gstin || ''),
      acceptedPaymentModes,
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
    tables,
    menu: menuRows.map((r) => fromMenuRow(r)),
    stockVariables: parseStockVariablesFromRows(invRows),
    invoiceSeq: mergedCounters.invoiceSeq,
    orderSeq: mergedCounters.orderSeq,
    kotSeq: mergedCounters.kotSeq,
    orders,
    kots,
  };
}

/**
 * Non-destructively upserts the active outlet's dataset into Supabase without
 * deleting existing remote orders, KOTs, menu items, or inventory rows.
 */
export async function upsertFullStateToSupabase(
  scope: TenantScope,
  state: PersistedDemoState
): Promise<void> {
  if (!supabase || !scope.ownerId) return;

  await upsertSettingsRow(scope, state);

  if (state.menu.length > 0) {
    await upsertMenuRows(state.menu.map((m, i) => toMenuRow(scope, m, i)));
  }
  if (state.stockVariables.length > 0) {
    const rows = [
      ...state.stockVariables.map((v) => toStockVariableRow(scope, v)),
      ...state.stockVariables.flatMap((v) =>
        v.entries.map((entry) => toStockSpendEntryRow(scope, v.id, entry))
      ),
    ];
    for (const chunk of chunkArray(rows, 100)) {
      const invRes = await supabase.from('inventory_items').upsert(chunk);
      if (invRes.error) throw new Error(invRes.error.message);
    }
  }
  if (state.orders.length > 0) {
    await upsertOrdersRows(state.orders.map((o) => toOrderRow(scope, o)));
  }
  if (state.kots.length > 0) {
    for (const chunk of chunkArray(state.kots.map((k) => toKotRow(scope, k)), 100)) {
      const kotsRes = await supabase.from('kots').upsert(chunk);
      if (kotsRes.error) throw new Error(kotsRes.error.message);
    }
  }
}

/**
 * Replaces the active outlet's dataset in Supabase (for demo resets).
 */
export async function pushFullStateToSupabase(
  scope: TenantScope,
  state: PersistedDemoState
): Promise<void> {
  if (!supabase || !scope.ownerId) return;
  const { column, value } = getScopeFilterColumn(scope);

  const delKots = await supabase.from('kots').delete().eq(column, value);
  if (delKots.error) throw new Error(delKots.error.message);

  const delOrders = await supabase.from('orders').delete().eq(column, value);
  if (delOrders.error) throw new Error(delOrders.error.message);

  const delMenu = await supabase.from('menu_items').delete().eq(column, value);
  if (delMenu.error) throw new Error(delMenu.error.message);

  const delInv = await supabase.from('inventory_items').delete().eq(column, value);
  if (delInv.error) throw new Error(delInv.error.message);

  await upsertFullStateToSupabase(scope, state);
}

async function upsertSettingsRow(
  scope: TenantScope,
  state: PersistedDemoState
): Promise<void> {
  if (!supabase || !scope.ownerId) return;
  const row = toSettingsRow(scope, state);
  const { error } = await supabase.from('restaurant_settings').upsert(row);
  if (!error) return;

  const isUniqueConflict =
    error.code === '23505' ||
    (error.message &&
      (error.message.includes('duplicate key') ||
        error.message.includes('idx_restaurant_settings')));

  if (isUniqueConflict) {
    const existingQuery = scope.outletId
      ? supabase
          .from('restaurant_settings')
          .select('id')
          .eq('outlet_id', scope.outletId)
          .limit(1)
          .maybeSingle()
      : supabase
          .from('restaurant_settings')
          .select('id')
          .eq('owner_id', scope.ownerId)
          .is('outlet_id', null)
          .limit(1)
          .maybeSingle();

    const { data: existing } = await existingQuery;
    if (existing?.id) {
      const existingId = String(existing.id);
      resolvedSettingsIdMap.set(getScopeKey(scope), existingId);
      const { id: _ignoredId, ...updateFields } = row;
      const retry = await supabase
        .from('restaurant_settings')
        .update(updateFields)
        .eq('id', existingId);
      if (!retry.error) return;
      throw new Error(retry.error.message);
    }
  }

  throw new Error(error.message);
}

export async function syncSettingsToSupabase(
  scope: TenantScope,
  state: PersistedDemoState
): Promise<void> {
  await upsertSettingsRow(scope, state);
}

function chunkArray<T>(items: T[], size = 100): T[][] {
  if (items.length <= size) return items.length > 0 ? [items] : [];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Upserts menu_items rows in chunks and gracefully falls back if the remote `menu_items`
 * table does not yet have `has_half` / `half_price_paise` from migration 202612050001.
 */
async function upsertMenuRows(
  rows: ReturnType<typeof toMenuRow>[]
): Promise<void> {
  if (!supabase || rows.length === 0) return;
  for (const chunk of chunkArray(rows, 100)) {
    const { error } = await supabase.from('menu_items').upsert(chunk);
    if (!error) continue;
    if (
      error.message &&
      (error.message.includes('has_half') ||
        error.message.includes('half_price_paise') ||
        error.message.includes('guest_available'))
    ) {
      const stripHalf =
        error.message.includes('has_half') || error.message.includes('half_price_paise');
      const stripGuest = error.message.includes('guest_available');
      const legacyRows = chunk.map((row) => {
        const copy: Record<string, unknown> = { ...row };
        if (stripHalf) {
          delete copy.has_half;
          delete copy.half_price_paise;
        }
        if (stripGuest) {
          delete copy.guest_available;
        }
        return copy;
      });
      const retry = await supabase.from('menu_items').upsert(legacyRows);
      if (retry.error) throw new Error(retry.error.message);
      continue;
    }
    throw new Error(error.message);
  }
}

/**
 * Upserts order rows in chunks and gracefully falls back if the remote `orders` table
 * does not yet have the `tip_paise` column from migration 202612050001.
 */
async function upsertOrdersRows(
  rows: ReturnType<typeof toOrderRow>[]
): Promise<void> {
  if (!supabase || rows.length === 0) return;
  for (const chunk of chunkArray(rows, 100)) {
    const { error } = await supabase.from('orders').upsert(chunk);
    if (!error) continue;
    if (error.message && error.message.includes('tip_paise')) {
      const legacyRows = chunk.map(({ tip_paise: _tip, ...rest }) => rest);
      const retry = await supabase.from('orders').upsert(legacyRows);
      if (retry.error) throw new Error(retry.error.message);
      continue;
    }
    throw new Error(error.message);
  }
}

export async function syncOrderAndKotsToSupabase(
  scope: TenantScope,
  state: PersistedDemoState,
  order: OrderRecord,
  kotsToUpsert: LocalKotTicket[] = []
): Promise<void> {
  if (!supabase || !scope.ownerId) return;
  await upsertSettingsRow(scope, state);
  await upsertOrdersRows([toOrderRow(scope, order)]);
  if (kotsToUpsert.length > 0) {
    const kotsRes = await supabase
      .from('kots')
      .upsert(kotsToUpsert.map((k) => toKotRow(scope, k)));
    if (kotsRes.error) throw new Error(kotsRes.error.message);
  }
}

export async function syncOrdersBatchToSupabase(
  scope: TenantScope,
  orders: OrderRecord[]
): Promise<void> {
  if (!supabase || !scope.ownerId || orders.length === 0) return;
  await upsertOrdersRows(orders.map((o) => toOrderRow(scope, o)));
}

export async function syncKotToSupabase(
  scope: TenantScope,
  kot: LocalKotTicket
): Promise<void> {
  if (!supabase || !scope.ownerId) return;
  const { error } = await supabase.from('kots').upsert(toKotRow(scope, kot));
  if (error) throw new Error(error.message);
}

export async function syncMenuReplaceToSupabase(
  scope: TenantScope,
  menu: MenuItem[]
): Promise<void> {
  if (!supabase || !scope.ownerId) return;
  const { column, value } = getScopeFilterColumn(scope);
  if (menu.length === 0) {
    const delRes = await supabase.from('menu_items').delete().eq(column, value);
    if (delRes.error) throw new Error(delRes.error.message);
    return;
  }

  // Upsert new/updated menu items FIRST so a transient failure never leaves the remote menu empty.
  await upsertMenuRows(menu.map((m, i) => toMenuRow(scope, m, i)));

  const existingRes = await supabase.from('menu_items').select('id').eq(column, value);
  if (existingRes.error) throw new Error(existingRes.error.message);

  const keepIds = new Set(menu.map((m) => m.id));
  const staleIds = (existingRes.data || [])
    .map((r) => String((r as { id: string }).id))
    .filter((id) => !keepIds.has(id));

  for (const idChunk of chunkArray(staleIds, 100)) {
    const delRes = await supabase
      .from('menu_items')
      .delete()
      .eq(column, value)
      .in('id', idChunk);
    if (delRes.error) throw new Error(delRes.error.message);
  }
}

export async function syncMenuItemUpsertToSupabase(
  scope: TenantScope,
  item: MenuItem,
  sortOrder = 0
): Promise<void> {
  if (!supabase || !scope.ownerId) return;
  await upsertMenuRows([toMenuRow(scope, item, sortOrder)]);
}

export async function syncMenuItemDeleteToSupabase(
  scope: TenantScope,
  menuItemId: string
): Promise<void> {
  if (!supabase || !scope.ownerId) return;
  const { column, value } = getScopeFilterColumn(scope);
  const { error } = await supabase
    .from('menu_items')
    .delete()
    .eq(column, value)
    .eq('id', menuItemId);
  if (error) throw new Error(error.message);
}

export async function syncStockVariableUpsertToSupabase(
  scope: TenantScope,
  variable: StockVariable
): Promise<void> {
  if (!supabase || !scope.ownerId) return;
  const rows = [
    toStockVariableRow(scope, variable),
    ...variable.entries.map((entry) => toStockSpendEntryRow(scope, variable.id, entry)),
  ];
  const { error } = await supabase.from('inventory_items').upsert(rows);
  if (error) throw new Error(error.message);
}

export async function syncStockSpendEntryUpsertToSupabase(
  scope: TenantScope,
  variable: StockVariable,
  entry: StockSpendEntry
): Promise<void> {
  if (!supabase || !scope.ownerId) return;
  const { error } = await supabase
    .from('inventory_items')
    .upsert([
      toStockVariableRow(scope, variable),
      toStockSpendEntryRow(scope, variable.id, entry),
    ]);
  if (error) throw new Error(error.message);
}

export async function syncStockSpendEntryDeleteToSupabase(
  scope: TenantScope,
  variable: StockVariable,
  entryId: string
): Promise<void> {
  if (!supabase || !scope.ownerId) return;
  const { column, value } = getScopeFilterColumn(scope);
  const delRes = await supabase
    .from('inventory_items')
    .delete()
    .eq(column, value)
    .eq('id', entryId);
  if (delRes.error) throw new Error(delRes.error.message);
  const upsertRes = await supabase
    .from('inventory_items')
    .upsert(toStockVariableRow(scope, variable));
  if (upsertRes.error) throw new Error(upsertRes.error.message);
}

export async function syncStockVariableDeleteToSupabase(
  scope: TenantScope,
  variableId: string
): Promise<void> {
  if (!supabase || !scope.ownerId) return;
  const { column, value } = getScopeFilterColumn(scope);
  const delSpend = await supabase
    .from('inventory_items')
    .delete()
    .eq(column, value)
    .eq('category', STOCK_SPEND_CATEGORY)
    .eq('unit', variableId);
  if (delSpend.error) throw new Error(delSpend.error.message);
  const delVar = await supabase
    .from('inventory_items')
    .delete()
    .eq(column, value)
    .eq('id', variableId);
  if (delVar.error) throw new Error(delVar.error.message);
}

function createVisibilityAwarePoller(
  intervalMs: number,
  onTick: () => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  const runIfActive = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    onTick();
  };

  const timer = window.setInterval(runIfActive, intervalMs);
  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      runIfActive();
    }
  };
  const handleFocus = () => {
    runIfActive();
  };

  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('focus', handleFocus);

  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('focus', handleFocus);
  };
}

/**
 * Subscribes to live updates scoped strictly to this outlet (or legacy owner).
 * When routed through the same-origin /api/sb HTTP proxy (which cannot upgrade WebSockets
 * on Vercel rewrites), uses a lightweight visibility-aware poller instead of broken sockets.
 */
export function subscribeToSupabaseChanges(
  scope: TenantScope,
  onRemoteChange: () => void
): () => void {
  if (!supabase || !scope.ownerId) return () => {};

  if (isSupabaseProxied) {
    return createVisibilityAwarePoller(3000, onRemoteChange);
  }

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  const trigger = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      onRemoteChange();
    }, 250);
  };

  const { column, value } = getScopeFilterColumn(scope);
  const filter = `${column}=eq.${value}`;
  const channel = supabase
    .channel(`qubilling_realtime_${column}_${value}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'restaurant_settings', filter }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_items', filter }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_items', filter }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'kots', filter }, trigger)
    .subscribe();

  const stopFallbackPoller = createVisibilityAwarePoller(15_000, onRemoteChange);

  return () => {
    stopFallbackPoller();
    if (debounceTimer) clearTimeout(debounceTimer);
    void supabase?.removeChannel(channel);
  };
}

// ============================================================================
// PUBLIC GUEST QR ORDERING API (unauthenticated customers scanning table QR)
// Supports /guest?outlet=<outlet_id>&table=<n> and fallback /guest?r=<owner_id>&table=<n>
// ============================================================================

export interface GuestTenantTarget {
  outletId?: string | null;
  ownerId?: string | null;
}

export interface PublicGuestRestaurantData {
  ownerId: string;
  organizationId?: string | null;
  outletId?: string | null;
  restaurant: RestaurantProfile;
  pricing: PricingSettings;
  tables: RestaurantTable[];
  menu: MenuItem[];
  guestOrders: OrderRecord[];
  kots: LocalKotTicket[];
}

export async function fetchGuestRestaurantData(
  target: GuestTenantTarget
): Promise<PublicGuestRestaurantData | null> {
  if (!supabase || (!target.outletId && !target.ownerId)) return null;

  const settingsQuery = target.outletId
    ? supabase.from('restaurant_settings').select('*').eq('outlet_id', target.outletId).maybeSingle()
    : supabase
        .from('restaurant_settings')
        .select('*')
        .eq('owner_id', target.ownerId as string)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();

  const settingsRes = await settingsQuery;
  if (settingsRes.error) {
    throw new Error(settingsRes.error.message);
  }
  if (!settingsRes.data) {
    return null;
  }

  const s = settingsRes.data as Record<string, unknown>;
  const resolvedOwnerId = String(s.owner_id || target.ownerId || '');
  const resolvedOrgId = s.organization_id ? String(s.organization_id) : null;
  const resolvedOutletId = s.outlet_id ? String(s.outlet_id) : target.outletId ?? null;

  const filterCol = resolvedOutletId ? 'outlet_id' : 'owner_id';
  const filterVal = resolvedOutletId || resolvedOwnerId;

  const [menuRes, ordersRes, kotsRes] = await Promise.all([
    supabase
      .from('menu_items')
      .select('*')
      .eq(filterCol, filterVal)
      .order('sort_order', { ascending: true }),
    supabase
      .from('orders')
      .select('*')
      .eq(filterCol, filterVal)
      .eq('source', 'guest')
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('kots')
      .select('*')
      .eq(filterCol, filterVal)
      .order('created_at', { ascending: true })
      .limit(100),
  ]);

  const rawPrinterObj =
    s.printer_settings && typeof s.printer_settings === 'object'
      ? (s.printer_settings as Record<string, unknown>)
      : {};

  return {
    ownerId: resolvedOwnerId,
    organizationId: resolvedOrgId,
    outletId: resolvedOutletId,
    restaurant: {
      name: String(s.name || DEFAULT_RESTAURANT.name),
      address: String(s.address || ''),
      gstin: String(s.gstin || ''),
      acceptedPaymentModes: normalizeAcceptedPaymentModes(rawPrinterObj._acceptedPaymentModes),
    },
    pricing: {
      foodGstPercent: Number(s.food_gst_percent ?? DEFAULT_PRICING_SETTINGS.foodGstPercent),
      serviceChargePercent: Number(
        s.service_charge_percent ?? DEFAULT_PRICING_SETTINGS.serviceChargePercent
      ),
      serviceChargeEnabled: Boolean(s.service_charge_enabled),
    },
    tables: normalizeTables(rawPrinterObj._tables),
    menu: (menuRes.data || [])
      .map((r) => fromMenuRow(r as Record<string, unknown>))
      .filter((item) => item.guestAvailable !== false),
    guestOrders: (ordersRes.data || []).map((r) => fromOrderRow(r as Record<string, unknown>)),
    kots: (kotsRes.data || []).map((r) => fromKotRow(r as Record<string, unknown>)),
  };
}

export async function insertPublicGuestOrder(
  scope: TenantScope,
  order: OrderRecord
): Promise<void> {
  if (!supabase || !scope.ownerId) {
    throw new Error('Ordering service unavailable');
  }
  const row = toOrderRow(scope, order);
  const { error } = await supabase.from('orders').insert(row);
  if (!error) return;
  if (error.message && error.message.includes('tip_paise')) {
    const { tip_paise: _tip, ...legacyRow } = row;
    const retry = await supabase.from('orders').insert(legacyRow);
    if (retry.error) {
      throw new Error(retry.error.message);
    }
    return;
  }
  throw new Error(error.message);
}

export function subscribeToGuestOrderUpdates(
  target: GuestTenantTarget,
  onRemoteChange: () => void
): () => void {
  if (!supabase || (!target.outletId && !target.ownerId)) return () => {};

  if (isSupabaseProxied) {
    return createVisibilityAwarePoller(5000, onRemoteChange);
  }

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  const trigger = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      onRemoteChange();
    }, 300);
  };

  const column = target.outletId ? 'outlet_id' : 'owner_id';
  const value = (target.outletId || target.ownerId) as string;
  const filter = `${column}=eq.${value}`;
  const channel = supabase
    .channel(`qubilling_guest_${column}_${value}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'restaurant_settings', filter }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_items', filter }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'kots', filter }, trigger)
    .subscribe();

  const stopFallbackPoller = createVisibilityAwarePoller(15_000, onRemoteChange);

  return () => {
    stopFallbackPoller();
    if (debounceTimer) clearTimeout(debounceTimer);
    void supabase?.removeChannel(channel);
  };
}

export async function deleteOrderFromSupabase(
  scope: TenantScope,
  orderId: string
): Promise<void> {
  if (!supabase || !scope.ownerId) return;
  const { column, value } = getScopeFilterColumn(scope);

  const { error: kotErr } = await supabase
    .from('kots')
    .delete()
    .eq(column, value)
    .eq('order_id', orderId);
  if (kotErr) {
    throw new Error(kotErr.message);
  }

  const { error: orderErr } = await supabase
    .from('orders')
    .delete()
    .eq(column, value)
    .eq('id', orderId);
  if (orderErr) {
    throw new Error(orderErr.message);
  }
}

export type SyncOperation =
  | { type: 'settings'; state: PersistedDemoState }
  | { type: 'settings_and_orders'; state: PersistedDemoState; orders: OrderRecord[] }
  | { type: 'menu_upsert'; item: MenuItem; sortOrder: number }
  | { type: 'menu_delete'; menuItemId: string }
  | { type: 'menu_replace'; menu: MenuItem[] }
  | { type: 'order_and_kots'; state: PersistedDemoState; order: OrderRecord; kots: LocalKotTicket[] }
  | { type: 'orders_batch'; orders: OrderRecord[] }
  | { type: 'order_delete'; orderId: string }
  | { type: 'kot_upsert'; kot: LocalKotTicket }
  | { type: 'stock_var_upsert'; variable: StockVariable }
  | { type: 'stock_spend_upsert'; variable: StockVariable; entry: StockSpendEntry }
  | { type: 'stock_spend_delete'; variable: StockVariable; entryId: string }
  | { type: 'stock_var_delete'; variableId: string };

export async function executeSyncOperation(
  scope: TenantScope,
  op: SyncOperation
): Promise<void> {
  switch (op.type) {
    case 'settings':
      await syncSettingsToSupabase(scope, op.state);
      return;
    case 'settings_and_orders':
      await syncSettingsToSupabase(scope, op.state);
      if (op.orders.length > 0) {
        await syncOrdersBatchToSupabase(scope, op.orders);
      }
      return;
    case 'menu_upsert':
      await syncMenuItemUpsertToSupabase(scope, op.item, op.sortOrder);
      return;
    case 'menu_delete':
      await syncMenuItemDeleteToSupabase(scope, op.menuItemId);
      return;
    case 'menu_replace':
      await syncMenuReplaceToSupabase(scope, op.menu);
      return;
    case 'order_and_kots':
      await syncOrderAndKotsToSupabase(scope, op.state, op.order, op.kots);
      return;
    case 'orders_batch':
      await syncOrdersBatchToSupabase(scope, op.orders);
      return;
    case 'order_delete':
      await deleteOrderFromSupabase(scope, op.orderId);
      return;
    case 'kot_upsert':
      await syncKotToSupabase(scope, op.kot);
      return;
    case 'stock_var_upsert':
      await syncStockVariableUpsertToSupabase(scope, op.variable);
      return;
    case 'stock_spend_upsert':
      await syncStockSpendEntryUpsertToSupabase(scope, op.variable, op.entry);
      return;
    case 'stock_spend_delete':
      await syncStockSpendEntryDeleteToSupabase(scope, op.variable, op.entryId);
      return;
    case 'stock_var_delete':
      await syncStockVariableDeleteToSupabase(scope, op.variableId);
      return;
  }
}
