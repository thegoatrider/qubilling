import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  calculateOrderBill,
  type DiscountInput,
  type LineItemInput,
  type PricingSettings,
  type Station,
} from '../lib/pricing-tax-engine';
import {
  allocateNextInvoiceSeq,
  decomposeOrderIntoStationKots,
  deriveDailyCountersFromRecords,
  formatInvoiceNumber,
  getLocalDateStamp,
  mergeDailyCounters,
  parseDailyKotSeq,
  parseDailyOrderSeq,
  type DailyCounters,
  type LocalKotTicket,
} from '../lib/kot-router';
import { deriveOrderStatus, type DerivedOrderState, type KotStatus } from '../lib/kot-state-derivation';
import { directPrinter, type DirectPrinterState } from '../lib/directPrinter';
import {
  multiPrinter,
  type MultiPrinterSnapshot,
  type PrinterCounter,
} from '../lib/multiPrinter';
import type { StructuredPrintJobData } from '../lib/escpos';
import { isSupabaseConfigured } from '../lib/supabaseClient';
import {
  executeSyncOperation,
  fetchFullStateFromSupabase,
  pushFullStateToSupabase,
  subscribeToSupabaseChanges,
  syncSettingsToSupabase,
  upsertFullStateToSupabase,
  type SyncOperation,
  type TenantScope,
} from '../lib/supabaseSync';
import {
  createBlankState,
  createDemoSeedState,
  DEFAULT_PRINTER_SETTINGS,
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

const LEGACY_DEMO_KEYS = [
  'restro_pos_demo_state_v1',
  'restro_pos_pending_cloud_sync_v1',
];

function getStorageKey(workspaceKey: string): string {
  return `qubilling_state_v2_${workspaceKey}`;
}

function getChannelName(workspaceKey: string): string {
  return `qubilling_sync_v2_${workspaceKey}`;
}

function getDirtyKey(workspaceKey: string): string {
  return `qubilling_pending_sync_v2_${workspaceKey}`;
}

function getSyncQueueKey(workspaceKey: string): string {
  return `qubilling_sync_queue_v1_${workspaceKey}`;
}

function loadSyncQueue(workspaceKey: string): SyncOperation[] {
  try {
    const raw = localStorage.getItem(getSyncQueueKey(workspaceKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SyncOperation[]) : [];
  } catch {
    return [];
  }
}

function saveSyncQueue(workspaceKey: string, queue: SyncOperation[]): void {
  try {
    const key = getSyncQueueKey(workspaceKey);
    if (queue.length === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(queue));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function enqueueSyncOperation(workspaceKey: string, op: SyncOperation): SyncOperation[] {
  let queue = loadSyncQueue(workspaceKey);
  if (op.type === 'settings') {
    queue = queue.filter((q) => q.type !== 'settings');
  } else if (op.type === 'menu_replace') {
    queue = queue.filter(
      (q) => q.type !== 'menu_replace' && q.type !== 'menu_upsert' && q.type !== 'menu_delete'
    );
  } else if (op.type === 'menu_upsert') {
    queue = queue.filter(
      (q) =>
        !(
          (q.type === 'menu_upsert' && q.item.id === op.item.id) ||
          (q.type === 'menu_delete' && q.menuItemId === op.item.id)
        )
    );
  } else if (op.type === 'menu_delete') {
    queue = queue.filter(
      (q) =>
        !(
          (q.type === 'menu_upsert' && q.item.id === op.menuItemId) ||
          (q.type === 'menu_delete' && q.menuItemId === op.menuItemId)
        )
    );
  } else if (op.type === 'kot_upsert') {
    queue = queue.filter((q) => !(q.type === 'kot_upsert' && q.kot.id === op.kot.id));
  } else if (op.type === 'order_delete') {
    queue = queue.filter(
      (q) =>
        !(
          (q.type === 'order_and_kots' && q.order.id === op.orderId) ||
          (q.type === 'order_delete' && q.orderId === op.orderId)
        )
    );
  }
  queue.push(op);
  saveSyncQueue(workspaceKey, queue);
  return queue;
}

function getCounterCacheKey(workspaceKey: string): string {
  return `qubilling_daily_counters_v1_${workspaceKey}`;
}

function loadDailyCounterCache(
  workspaceKey: string,
  todayStamp = getLocalDateStamp()
): DailyCounters | null {
  try {
    const raw = localStorage.getItem(getCounterCacheKey(workspaceKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DailyCounters>;
    if (!parsed || parsed.dateStamp !== todayStamp) return null;
    return mergeDailyCounters(todayStamp, parsed);
  } catch {
    return null;
  }
}

function saveDailyCounterCache(
  workspaceKey: string,
  counters: DailyCounters,
  forceOverwrite = false
): void {
  try {
    const todayStamp = getLocalDateStamp();
    if (counters.dateStamp !== todayStamp) return;
    const next = forceOverwrite
      ? mergeDailyCounters(todayStamp, counters)
      : mergeDailyCounters(todayStamp, loadDailyCounterCache(workspaceKey, todayStamp), counters);
    localStorage.setItem(getCounterCacheKey(workspaceKey), JSON.stringify(next));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

export type CloudSyncStatus = 'local_only' | 'connecting' | 'connected' | 'offline' | 'error';

function purgeLegacyDemoStorage(): void {
  try {
    for (const k of LEGACY_DEMO_KEYS) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore
  }
}

function normalizeDailyCounters(
  state: PersistedDemoState,
  now = new Date()
): PersistedDemoState {
  const todayStamp = getLocalDateStamp(now);
  const derived = deriveDailyCountersFromRecords(state.orders, state.kots, todayStamp);
  if (state.dateStamp === todayStamp) {
    const merged = mergeDailyCounters(todayStamp, state, derived);
    if (
      merged.orderSeq === state.orderSeq &&
      merged.invoiceSeq === state.invoiceSeq &&
      merged.kotSeq.food === (state.kotSeq?.food || 0) &&
      merged.kotSeq.beverage === (state.kotSeq?.beverage || 0) &&
      merged.kotSeq.dessert === (state.kotSeq?.dessert || 0)
    ) {
      return state;
    }
    return {
      ...state,
      dateStamp: todayStamp,
      orderSeq: merged.orderSeq,
      invoiceSeq: merged.invoiceSeq,
      kotSeq: merged.kotSeq,
    };
  }
  return {
    ...state,
    dateStamp: todayStamp,
    orderSeq: derived.orderSeq,
    invoiceSeq: derived.invoiceSeq,
    kotSeq: derived.kotSeq,
  };
}

function applyCachedDailyCounters(
  workspaceKey: string,
  state: PersistedDemoState,
  now = new Date()
): PersistedDemoState {
  const todayStamp = getLocalDateStamp(now);
  const normalized = normalizeDailyCounters(state, now);
  const cached = loadDailyCounterCache(workspaceKey, todayStamp);
  const merged = mergeDailyCounters(todayStamp, normalized, cached);
  saveDailyCounterCache(workspaceKey, merged);
  if (
    merged.orderSeq === normalized.orderSeq &&
    merged.invoiceSeq === normalized.invoiceSeq &&
    merged.kotSeq.food === normalized.kotSeq.food &&
    merged.kotSeq.beverage === normalized.kotSeq.beverage &&
    merged.kotSeq.dessert === normalized.kotSeq.dessert
  ) {
    return normalized;
  }
  return {
    ...normalized,
    dateStamp: todayStamp,
    orderSeq: merged.orderSeq,
    invoiceSeq: merged.invoiceSeq,
    kotSeq: merged.kotSeq,
  };
}

function loadState(
  workspaceKey: string,
  defaultProfile?: Partial<RestaurantProfile>,
  isDemoEngine = false,
  fallbackOwnerId?: string,
  isSingleOutlet = false
): PersistedDemoState {
  purgeLegacyDemoStorage();
  const key = getStorageKey(workspaceKey);
  const createInitial = () =>
    isDemoEngine
      ? createDemoSeedState(defaultProfile, workspaceKey)
      : createBlankState(defaultProfile);
  try {
    let raw = localStorage.getItem(key);
    if (!raw && !isDemoEngine && isSingleOutlet && fallbackOwnerId && fallbackOwnerId !== workspaceKey) {
      const legacyRaw = localStorage.getItem(getStorageKey(fallbackOwnerId));
      if (legacyRaw) {
        const legacyParsed = JSON.parse(legacyRaw) as PersistedDemoState;
        if (
          legacyParsed &&
          legacyParsed.version === 2 &&
          Array.isArray(legacyParsed.orders) &&
          (legacyParsed.menu?.length > 0 ||
            legacyParsed.orders.length > 0 ||
            legacyParsed.tables?.length > 0 ||
            legacyParsed.stockVariables?.length > 0)
        ) {
          raw = legacyRaw;
          localStorage.setItem(key, legacyRaw);
        }
      }
    }
    if (!raw) {
      const initial = applyCachedDailyCounters(workspaceKey, createInitial());
      localStorage.setItem(key, JSON.stringify(initial));
      return initial;
    }
    const parsed = JSON.parse(raw) as PersistedDemoState;
    if (!parsed || parsed.version !== 2 || !Array.isArray(parsed.orders)) {
      const initial = applyCachedDailyCounters(workspaceKey, createInitial());
      localStorage.setItem(key, JSON.stringify(initial));
      return initial;
    }
    parsed.printer = {
      ...DEFAULT_PRINTER_SETTINGS,
      ...(parsed.printer || {}),
    };
    if (!Array.isArray(parsed.menu)) parsed.menu = [];
    if (!Array.isArray(parsed.tables)) parsed.tables = [];
    if (!Array.isArray(parsed.stockVariables)) parsed.stockVariables = [];
    if (!Array.isArray(parsed.kots)) parsed.kots = [];
    return applyCachedDailyCounters(workspaceKey, parsed);
  } catch {
    return applyCachedDailyCounters(workspaceKey, createInitial());
  }
}

function saveState(workspaceKey: string, state: PersistedDemoState): void {
  try {
    saveDailyCounterCache(workspaceKey, state);
    localStorage.setItem(getStorageKey(workspaceKey), JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

export interface PosBillLineInput extends LineItemInput {
  cartKey?: string;
  sentToKitchenQty?: number;
}

export interface SaveOpenBillParams {
  slotKey: string;
  orderType: 'dine_in' | 'takeaway';
  tableNumber?: number;
  customerName?: string;
  customerPhone?: string;
  items: PosBillLineInput[];
  discount?: DiscountInput;
  tipPaise?: number;
  specialInstructions?: string;
}

export interface CompletePosOrderParams {
  openOrderId?: string;
  slotKey: string;
  orderType: 'dine_in' | 'takeaway';
  tableNumber?: number;
  customerName?: string;
  customerPhone?: string;
  items: PosBillLineInput[];
  discount?: DiscountInput;
  tipPaise?: number;
  paymentMode: PaymentMode;
  splitPayments?: SplitPaymentLeg[];
  cashTenderedPaise?: number;
  specialInstructions?: string;
}

export interface PosStoreContextValue {
  ownerId: string;
  organizationId: string | null;
  outletId: string | null;
  scope: TenantScope;
  state: PersistedDemoState;
  isOnline: boolean;
  cloudStatus: CloudSyncStatus;
  cloudError: string | null;
  hardwarePrinter: DirectPrinterState;
  multiPrinterState: MultiPrinterSnapshot;
  connectUsbPrinter: () => Promise<boolean>;
  connectBluetoothPrinter: () => Promise<boolean>;
  connectSerialPrinter: () => Promise<boolean>;
  disconnectHardwarePrinter: () => Promise<void>;
  togglePrinterCounter: (profileId: string, counter: PrinterCounter) => void;
  setPrinterProfileSpec: (
    profileId: string,
    patch: {
      modelId?: string;
      paperWidth?: 32 | 40 | 48;
      dpi?: 160 | 180 | 203;
      technology?: 'thermal' | 'dot_matrix';
    }
  ) => void;
  reconnectPrinterProfile: (profileId: string) => Promise<boolean>;
  disconnectPrinterProfile: (profileId: string) => Promise<void>;
  removePrinterProfile: (profileId: string) => Promise<void>;
  printTestSlipToProfile: (
    profileId: string,
    job: StructuredPrintJobData
  ) => Promise<{ printed: boolean; deviceName?: string; error?: string }>;
  printJobsSilently: (
    jobs: StructuredPrintJobData[]
  ) => Promise<{ printed: boolean; deviceName?: string; fallbackUsed?: boolean; error?: string }>;
  updateRestaurantName: (name: string) => void;
  updateRestaurantProfile: (patch: Partial<RestaurantProfile>) => void;
  updatePricingSettings: (patch: Partial<PricingSettings>) => void;
  updatePrinterSettings: (patch: Partial<PrinterSettings>) => void;
  addMenuItem: (item: Omit<MenuItem, 'id'>) => MenuItem;
  setMenuItemGuestAvailability: (menuItemId: string, guestAvailable: boolean) => void;
  deleteMenuItem: (menuItemId: string) => void;
  clearMenu: () => void;
  loadMenuItems: (items: Array<Omit<MenuItem, 'id'> & { id?: string }>, mode: 'replace' | 'append') => number;
  addTable: (params?: { number?: number; label?: string }) => RestaurantTable | null;
  deleteTable: (tableId: string) => void;
  addStockVariable: (name: string, initialSpendPaise?: number, note?: string) => StockVariable;
  addStockSpend: (variableId: string, amountPaise: number, note?: string, spentAt?: string) => void;
  deleteStockSpendEntry: (variableId: string, entryId: string) => void;
  deleteStockVariable: (variableId: string) => void;
  saveOpenBill: (params: SaveOpenBillParams) => {
    order: OrderRecord;
    newKots: LocalKotTicket[];
  };
  completePosOrder: (params: CompletePosOrderParams) => {
    order: OrderRecord;
  };
  voidOpenBill: (orderId: string) => void;
  deletePaidOrder: (orderId: string) => void;
  updatePaidOrderPaymentMode: (
    orderId: string,
    paymentMode: PaymentMode,
    splitPayments?: SplitPaymentLeg[]
  ) => void;
  createGuestOrder: (params: {
    tableNumber: number;
    items: LineItemInput[];
    specialInstructions?: string;
  }) => OrderRecord;
  markGuestOrderPaid: (params: {
    orderId: string;
    paymentMode: PaymentMode;
    splitPayments?: SplitPaymentLeg[];
    cashTenderedPaise?: number;
    discount?: DiscountInput;
    tipPaise?: number;
  }) => { order: OrderRecord; kots: LocalKotTicket[] } | null;
  ensureGuestOrderKots: (orderId: string) => LocalKotTicket[];
  cancelPendingOrder: (orderId: string) => void;
  advanceKotStatus: (kotId: string, nextStatus: KotStatus) => void;
  incrementKotReprint: (kotId: string) => void;
  getDerivedOrder: (order: OrderRecord) => DerivedOrderState;
  resetDemoData: () => Promise<void>;
  demoResetting: boolean;
}

/**
 * Returns the active unprinted/held order for a table or takeaway slot, if any.
 * A dine-in table with a held order (KOT saved, final bill not printed) is occupied
 * and cannot have a second concurrent order started on it.
 */
export function findOpenHeldOrderForSlot(
  orders: OrderRecord[],
  slotKey: string,
  orderType: 'dine_in' | 'takeaway',
  tableNumber?: number
): OrderRecord | undefined {
  return orders.find(
    (o) =>
      o.baseStatus === 'held' &&
      (o.slotKey === slotKey ||
        (orderType === 'dine_in' &&
          o.orderType === 'dine_in' &&
          o.tableNumber === (tableNumber ?? 1)))
  );
}

export function formatTakeawayLabel(slotKey?: string): string {
  const match = slotKey?.match(/^takeaway-(\d+)$/);
  return match ? `Takeaway #${match[1]}` : 'Takeaway';
}

/**
 * Returns true when a dine-in table is occupied (has an open held bill whose KOT
 * has been saved and whose final bill has not yet been printed/completed).
 */
export function isTableOccupied(orders: OrderRecord[], tableNumber: number): boolean {
  return Boolean(findOpenHeldOrderForSlot(orders, `table-${tableNumber}`, 'dine_in', tableNumber));
}

const PosStoreContext = createContext<PosStoreContextValue | null>(null);

function snapshotToHardwareState(snap: MultiPrinterSnapshot): DirectPrinterState {
  const connectedNames = snap.profiles.filter((p) => p.connected).map((p) => p.name);
  const primary =
    snap.profiles.find((p) => p.counters.includes('pos')) || snap.profiles[0] || null;
  return {
    supportedUsb: snap.supportedUsb,
    supportedBluetooth: snap.supportedBluetooth,
    supportedSerial: snap.supportedSerial,
    connected: snap.anyConnected,
    transport: primary?.transport ?? null,
    deviceName:
      connectedNames.length > 0 ? connectedNames.join(' + ') : primary?.name ?? null,
    savedPrinter: primary?.meta ?? null,
    lastError: snap.lastError,
  };
}

export const PosStoreProvider: React.FC<{
  ownerId: string;
  organizationId?: string | null;
  outletId?: string | null;
  isSingleOutlet?: boolean;
  isPrimaryOutlet?: boolean;
  isDemoEngine?: boolean;
  defaultProfile?: Partial<RestaurantProfile>;
  children: React.ReactNode;
}> = ({
  ownerId,
  organizationId = null,
  outletId = null,
  isSingleOutlet = false,
  isPrimaryOutlet = false,
  isDemoEngine = false,
  defaultProfile,
  children,
}) => {
  const scope = useMemo<TenantScope>(
    () => ({ ownerId, organizationId, outletId }),
    [ownerId, organizationId, outletId]
  );
  const workspaceKey = outletId || ownerId;

  const [state, setState] = useState<PersistedDemoState>(() =>
    loadState(workspaceKey, defaultProfile, isDemoEngine, ownerId, isSingleOutlet)
  );
  const [demoResetting, setDemoResetting] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>(() =>
    !isSupabaseConfigured
      ? 'local_only'
      : typeof navigator !== 'undefined' && !navigator.onLine
      ? 'offline'
      : 'connecting'
  );
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [multiPrinterState, setMultiPrinterState] = useState<MultiPrinterSnapshot>(() =>
    multiPrinter.getSnapshot()
  );
  const [hardwarePrinter, setHardwarePrinter] = useState<DirectPrinterState>(() =>
    snapshotToHardwareState(multiPrinter.getSnapshot())
  );
  const channelRef = useRef<BroadcastChannel | null>(null);
  const tabIdRef = useRef<string>(`tab_${Math.random().toString(36).slice(2, 9)}`);
  const inFlightWritesRef = useRef<number>(0);
  const writeEpochRef = useRef<number>(0);
  const flushPromiseRef = useRef<Promise<boolean> | null>(null);
  const lastAppliedProfileRef = useRef<string>('');

  // Keep React state aligned immediately if workspaceKey changes (e.g. outletId resolves or switches)
  const prevWorkspaceKeyRef = useRef<string>(workspaceKey);
  useEffect(() => {
    if (prevWorkspaceKeyRef.current !== workspaceKey) {
      prevWorkspaceKeyRef.current = workspaceKey;
      setState(loadState(workspaceKey, defaultProfile, isDemoEngine, ownerId, isSingleOutlet));
    }
  }, [workspaceKey, defaultProfile, isDemoEngine, ownerId, isSingleOutlet]);

  // Reflect backend restaurant profile updates (on login, launch, resume, 30m refresh)
  useEffect(() => {
    const nextName = defaultProfile?.name?.trim() || '';
    const nextAddress = defaultProfile?.address?.trim() || '';
    const nextGstin = defaultProfile?.gstin?.trim() || '';
    const signature = `${nextName}|${nextAddress}|${nextGstin}`;
    if (!nextName && !nextAddress && !nextGstin) return;
    if (lastAppliedProfileRef.current === '') {
      lastAppliedProfileRef.current = signature;
      return;
    }
    if (lastAppliedProfileRef.current === signature) return;
    lastAppliedProfileRef.current = signature;

    setState((prev) => ({
      ...prev,
      restaurant: {
        ...prev.restaurant,
        ...(nextName ? { name: nextName } : {}),
        ...(nextAddress ? { address: nextAddress } : {}),
        ...(nextGstin ? { gstin: nextGstin } : {}),
      },
    }));
  }, [defaultProfile?.name, defaultProfile?.address, defaultProfile?.gstin]);

  const flushSyncQueue = useCallback(async (): Promise<boolean> => {
    if (!isSupabaseConfigured || !scope.ownerId) return true;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setCloudStatus('offline');
      return false;
    }
    if (flushPromiseRef.current) {
      return flushPromiseRef.current;
    }

    const run = (async () => {
      let queue = loadSyncQueue(workspaceKey);
      if (queue.length === 0) return true;
      inFlightWritesRef.current += 1;
      try {
        while (queue.length > 0) {
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            setCloudStatus('offline');
            return false;
          }
          try {
            await executeSyncOperation(scope, queue[0]);
          } catch (opErr: unknown) {
            const opMsg = opErr instanceof Error ? opErr.message : String(opErr || '');
            const lower = opMsg.toLowerCase();
            const isTransientNetwork =
              (typeof navigator !== 'undefined' && !navigator.onLine) ||
              lower.includes('failed to fetch') ||
              lower.includes('networkerror') ||
              lower.includes('load failed') ||
              lower.includes('timeout') ||
              lower.includes('502') ||
              lower.includes('503') ||
              lower.includes('504');
            if (isTransientNetwork) {
              throw opErr;
            }
            // Drop permanently failing op so it doesn't poison all subsequent online syncs
            console.warn('[SyncQueue] Dropping failed sync op:', queue[0]?.type, opMsg);
          }
          queue = loadSyncQueue(workspaceKey);
          queue.shift();
          saveSyncQueue(workspaceKey, queue);
        }
        setCloudStatus('connected');
        setCloudError(null);
        return true;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Cloud sync error';
        setCloudError(msg);
        setCloudStatus(
          typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error'
        );
        return false;
      } finally {
        inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
      }
    })();

    flushPromiseRef.current = run;
    try {
      return await run;
    } finally {
      if (flushPromiseRef.current === run) {
        flushPromiseRef.current = null;
      }
    }
  }, [scope, workspaceKey]);

  // Online-first cloud write with persistent ordered offline queue fallback
  const runCloudWrite = useCallback(
    (op: SyncOperation) => {
      if (!isSupabaseConfigured || !scope.ownerId) return;
      writeEpochRef.current += 1;
      enqueueSyncOperation(workspaceKey, op);
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setCloudStatus('offline');
        return;
      }
      void flushSyncQueue();
    },
    [scope.ownerId, workspaceKey, flushSyncQueue]
  );

  // Hydrate & subscribe to Supabase updates scoped to this outlet (or owner fallback)
  useEffect(() => {
    if (!isSupabaseConfigured || !scope.ownerId) return;
    let cancelled = false;
    let hydrating = false;
    const dirtyKey = getDirtyKey(workspaceKey);

    const hydrateFromCloud = async () => {
      if (hydrating || inFlightWritesRef.current > 0) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (!cancelled) setCloudStatus('offline');
        return;
      }
      hydrating = true;
      const startEpoch = writeEpochRef.current;
      try {
        // 1. Flush any queued offline/failed mutations first (ordered, non-destructive upserts/deletes)
        const flushed = await flushSyncQueue();
        if (!flushed || cancelled) {
          return;
        }

        // 2. Fetch latest authoritative cloud state (with legacy/single-outlet rescue)
        const remote = await fetchFullStateFromSupabase(scope, { isSingleOutlet, isPrimaryOutlet });
        if (
          cancelled ||
          inFlightWritesRef.current > 0 ||
          writeEpochRef.current !== startEpoch ||
          loadSyncQueue(workspaceKey).length > 0
        ) {
          return;
        }

        // Clean up any legacy dirty flag safely without overwriting remote data from other devices
        const hadLegacyDirty = localStorage.getItem(dirtyKey) === '1';
        if (hadLegacyDirty) {
          localStorage.removeItem(dirtyKey);
        }

        const localState = loadState(workspaceKey, defaultProfile, isDemoEngine, ownerId, isSingleOutlet);
        const localHasMenuOrOrders = localState.menu.length > 0 || localState.orders.length > 0;
        const localHasData =
          localHasMenuOrOrders ||
          localState.tables.length > 0 ||
          localState.stockVariables.length > 0;

        const isCompletelyEmpty =
          remote !== null &&
          remote.menu.length === 0 &&
          remote.tables.length === 0 &&
          remote.orders.length === 0 &&
          remote.stockVariables.length === 0;

        const remoteMissingMenuAndOrders =
          remote !== null && remote.menu.length === 0 && remote.orders.length === 0;
        const remoteMissingLocalOrders =
          remote !== null && remote.orders.length === 0 && localState.orders.length > 1;

        if (
          !isDemoEngine &&
          localHasData &&
          (remote === null ||
            isCompletelyEmpty ||
            (remoteMissingMenuAndOrders && localHasMenuOrOrders))
        ) {
          // Never wipe non-empty local menu/orders with an empty or uninitialized remote workspace.
          // Preserve local data and push it to Supabase so backend and device stay in sync.
          inFlightWritesRef.current += 1;
          try {
            await upsertFullStateToSupabase(scope, localState);
          } finally {
            inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
          }
          saveState(workspaceKey, localState);
          if (!cancelled) setState(localState);
        } else if (!isDemoEngine && remote && remoteMissingLocalOrders) {
          // Remote has menu/settings but 0 orders while this device has multiple local orders:
          // preserve & upsert local orders instead of overwriting local history with empty remote orders.
          const mergedWithLocalOrders: PersistedDemoState = {
            ...remote,
            orders: localState.orders,
            kots: remote.kots.length > 0 ? remote.kots : localState.kots,
          };
          inFlightWritesRef.current += 1;
          try {
            await upsertFullStateToSupabase(scope, mergedWithLocalOrders);
          } finally {
            inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
          }
          saveState(workspaceKey, mergedWithLocalOrders);
          if (!cancelled) setState(mergedWithLocalOrders);
        } else if (remote && !(isDemoEngine && isCompletelyEmpty)) {
          const mergedRemote = applyCachedDailyCounters(workspaceKey, remote);
          const countersAdvancedBeyondRemote =
            mergedRemote.orderSeq > remote.orderSeq ||
            mergedRemote.invoiceSeq > remote.invoiceSeq ||
            mergedRemote.kotSeq.food > (remote.kotSeq?.food || 0) ||
            mergedRemote.kotSeq.beverage > (remote.kotSeq?.beverage || 0) ||
            mergedRemote.kotSeq.dessert > (remote.kotSeq?.dessert || 0);

          const serializedRemote = JSON.stringify(mergedRemote);
          let currentSerialized: string | null = null;
          try {
            currentSerialized = localStorage.getItem(getStorageKey(workspaceKey));
          } catch {
            // ignore storage errors
          }
          if (serializedRemote !== currentSerialized) {
            saveState(workspaceKey, mergedRemote);
            setState(mergedRemote);
            try {
              channelRef.current?.postMessage({
                type: 'STATE_SYNC',
                sender: tabIdRef.current,
                state: mergedRemote,
              });
            } catch {
              // Ignore BroadcastChannel errors
            }
          }
          if (countersAdvancedBeyondRemote) {
            runCloudWrite({ type: 'settings', state: mergedRemote });
          }
        } else if (isDemoEngine) {
          // Demo Engine outlet: seed sample menu, tables, stock variables & completed orders
          const seeded = applyCachedDailyCounters(
            workspaceKey,
            createDemoSeedState(defaultProfile, workspaceKey)
          );
          inFlightWritesRef.current += 1;
          try {
            await pushFullStateToSupabase(scope, seeded);
          } finally {
            inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
          }
          saveState(workspaceKey, seeded);
          if (!cancelled) setState(seeded);
        } else {
          // Brand-new customer outlet: initialize blank workspace pre-filled with Qubill outlet profile
          const blank = applyCachedDailyCounters(workspaceKey, createBlankState(defaultProfile));
          await syncSettingsToSupabase(scope, blank);
          saveState(workspaceKey, blank);
          if (!cancelled) setState(blank);
        }
        if (!cancelled) {
          setCloudStatus('connected');
          setCloudError(null);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'Unable to sync with database';
          setCloudError(msg);
          setCloudStatus(navigator.onLine ? 'error' : 'offline');
        }
      } finally {
        hydrating = false;
      }
    };

    void hydrateFromCloud();

    const unsubscribe = subscribeToSupabaseChanges(scope, () => {
      if (!cancelled && inFlightWritesRef.current === 0) {
        void hydrateFromCloud();
      }
    });

    const handleBackOnline = () => {
      void hydrateFromCloud();
    };
    window.addEventListener('online', handleBackOnline);

    // Retry pending offline/failed queue items every 5s while online
    const retryTimer = window.setInterval(() => {
      if (
        !cancelled &&
        typeof navigator !== 'undefined' &&
        navigator.onLine &&
        loadSyncQueue(workspaceKey).length > 0 &&
        inFlightWritesRef.current === 0
      ) {
        void hydrateFromCloud();
      }
    }, 5000);

    return () => {
      cancelled = true;
      unsubscribe();
      window.removeEventListener('online', handleBackOnline);
      window.clearInterval(retryTimer);
    };
  }, [scope, workspaceKey, defaultProfile, isDemoEngine, ownerId, isSingleOutlet, isPrimaryOutlet, flushSyncQueue, runCloudWrite]);

  useEffect(() => {
    const unsubMulti = multiPrinter.subscribe((snap) => {
      setMultiPrinterState(snap);
      setHardwarePrinter(snapshotToHardwareState(snap));
    });
    return () => {
      unsubMulti();
    };
  }, []);

  const connectUsbPrinter = useCallback(async () => Boolean(await multiPrinter.connectUsb()), []);
  const connectBluetoothPrinter = useCallback(
    async () => Boolean(await multiPrinter.connectBluetooth()),
    []
  );
  const connectSerialPrinter = useCallback(
    async () => Boolean(await multiPrinter.connectSerial(state.printer.serialBaudRate)),
    [state.printer.serialBaudRate]
  );
  const disconnectHardwarePrinter = useCallback(async () => {
    const snap = multiPrinter.getSnapshot();
    for (const p of snap.profiles) {
      await multiPrinter.disconnectProfile(p.id);
    }
    await directPrinter.disconnect();
  }, []);

  const togglePrinterCounter = useCallback(
    (profileId: string, counter: PrinterCounter) => {
      multiPrinter.toggleProfileCounter(profileId, counter);
    },
    []
  );

  const setPrinterProfileSpec = useCallback(
    (
      profileId: string,
      patch: {
        modelId?: string;
        paperWidth?: 32 | 40 | 48;
        dpi?: 160 | 180 | 203;
        technology?: 'thermal' | 'dot_matrix';
      }
    ) => {
      multiPrinter.setProfileSpec(profileId, patch);
    },
    []
  );

  const reconnectPrinterProfile = useCallback(
    (profileId: string) => multiPrinter.reconnectProfile(profileId),
    []
  );

  const disconnectPrinterProfile = useCallback(
    (profileId: string) => multiPrinter.disconnectProfile(profileId),
    []
  );

  const removePrinterProfile = useCallback(
    (profileId: string) => multiPrinter.removeProfile(profileId),
    []
  );

  const printTestSlipToProfile = useCallback(
    (profileId: string, job: StructuredPrintJobData) =>
      multiPrinter.printTestSlip(profileId, job, {
        paperWidth: state.printer.paperWidth,
        dpi: state.printer.printerDpi,
        technology: state.printer.printerTechnology,
        cut: state.printer.autoCut,
        buzzer: state.printer.kotBuzzer,
        kickDrawer: state.printer.cashDrawerKick,
      }),
    [
      state.printer.paperWidth,
      state.printer.printerDpi,
      state.printer.printerTechnology,
      state.printer.autoCut,
      state.printer.kotBuzzer,
      state.printer.cashDrawerKick,
    ]
  );

  const printJobsSilently = useCallback(
    (jobs: StructuredPrintJobData[]) =>
      multiPrinter.printJobsToCounters(jobs, {
        paperWidth: state.printer.paperWidth,
        dpi: state.printer.printerDpi,
        technology: state.printer.printerTechnology,
        cut: state.printer.autoCut,
        buzzer: state.printer.kotBuzzer,
        kickDrawer: state.printer.cashDrawerKick,
      }),
    [
      state.printer.paperWidth,
      state.printer.printerDpi,
      state.printer.printerTechnology,
      state.printer.autoCut,
      state.printer.kotBuzzer,
      state.printer.cashDrawerKick,
    ]
  );

  // Persist & broadcast helper scoped to this outlet workspace
  const commit = useCallback(
    <T,>(updater: (prev: PersistedDemoState) => { next: PersistedDemoState; result: T }): T => {
      writeEpochRef.current += 1;
      const latest = loadState(workspaceKey, defaultProfile, isDemoEngine, ownerId, isSingleOutlet);
      const { next, result } = updater(latest);
      saveState(workspaceKey, next);
      setState(next);
      try {
        channelRef.current?.postMessage({
          type: 'STATE_SYNC',
          sender: tabIdRef.current,
          state: next,
        });
      } catch {
        // Ignore BroadcastChannel errors
      }
      return result;
    },
    [workspaceKey, defaultProfile, isDemoEngine]
  );

  // Live cross-tab sync via BroadcastChannel + storage event fallback (scoped by outlet workspace)
  useEffect(() => {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(getChannelName(workspaceKey));
      channelRef.current = ch;
      ch.onmessage = (event) => {
        const msg = event.data;
        if (msg?.type === 'STATE_SYNC' && msg.sender !== tabIdRef.current && msg.state) {
          setState(msg.state);
        }
      };
      return () => {
        ch.close();
        channelRef.current = null;
      };
    }
  }, [workspaceKey]);

  useEffect(() => {
    const storageKey = getStorageKey(workspaceKey);
    const onStorage = (e: StorageEvent) => {
      if (e.key === storageKey && e.newValue) {
        try {
          setState(JSON.parse(e.newValue));
        } catch {
          // Ignore malformed storage payload
        }
      }
    };
    const onOnline = () => {
      setIsOnline(true);
      if (isSupabaseConfigured) setCloudStatus('connecting');
    };
    const onOffline = () => {
      setIsOnline(false);
      if (isSupabaseConfigured) setCloudStatus('offline');
    };

    window.addEventListener('storage', onStorage);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [workspaceKey]);

  const updateRestaurantName = useCallback(
    (name: string) => {
      const cleaned = name.trim();
      if (!cleaned) return;
      const nextState = commit((prev) => {
        const next: PersistedDemoState = {
          ...prev,
          restaurant: {
            ...prev.restaurant,
            name: cleaned,
          },
        };
        return { next, result: next };
      });
      runCloudWrite({ type: 'settings', state: nextState });
    },
    [commit, runCloudWrite]
  );

  const updateRestaurantProfile = useCallback(
    (patch: Partial<RestaurantProfile>) => {
      const nextState = commit((prev) => {
        const next: PersistedDemoState = {
          ...prev,
          restaurant: {
            ...prev.restaurant,
            ...(patch.name !== undefined ? { name: patch.name.trim() || prev.restaurant.name } : {}),
            ...(patch.address !== undefined ? { address: patch.address.trim() } : {}),
            ...(patch.gstin !== undefined ? { gstin: patch.gstin.trim().toUpperCase() } : {}),
            ...(patch.acceptedPaymentModes !== undefined
              ? { acceptedPaymentModes: normalizeAcceptedPaymentModes(patch.acceptedPaymentModes) }
              : {}),
          },
        };
        return { next, result: next };
      });
      runCloudWrite({ type: 'settings', state: nextState });
    },
    [commit, runCloudWrite]
  );

  const updatePricingSettings = useCallback(
    (patch: Partial<PricingSettings>) => {
      const { nextState, updatedOrders } = commit((prev) => {
        const nextPricing: PricingSettings = {
          ...prev.pricing,
          ...patch,
          foodGstPercent:
            patch.foodGstPercent !== undefined
              ? Math.min(28, Math.max(0, Number(patch.foodGstPercent) || 0))
              : prev.pricing.foodGstPercent,
          serviceChargePercent:
            patch.serviceChargePercent !== undefined
              ? Math.min(25, Math.max(0, Number(patch.serviceChargePercent) || 0))
              : prev.pricing.serviceChargePercent,
        };

        const touched: OrderRecord[] = [];
        const recalculatedOrders = prev.orders.map((order) => {
          if (order.baseStatus !== 'held' && order.baseStatus !== 'payment_pending') {
            return order;
          }
          const discount: DiscountInput | undefined =
            order.discountPaise > 0
              ? {
                  type: 'flat',
                  value: order.discountPaise,
                  reason: order.discountReason || '',
                }
              : undefined;
          const bill = calculateOrderBill(order.items, nextPricing, discount);
          const updated: OrderRecord = {
            ...order,
            subtotalPaise: bill.subtotalPaise,
            discountPaise: bill.discountPaise,
            serviceChargePaise: bill.serviceChargePaise,
            serviceChargePercent: nextPricing.serviceChargePercent,
            taxableBasePaise: bill.taxableBasePaise,
            cgstPaise: bill.cgstPaise,
            sgstPaise: bill.sgstPaise,
            totalGstPaise: bill.totalGstPaise,
            gstPercent: nextPricing.foodGstPercent,
            totalGrossPaise: bill.totalGrossPaise,
          };
          touched.push(updated);
          return updated;
        });

        const next: PersistedDemoState = {
          ...prev,
          pricing: nextPricing,
          orders: recalculatedOrders,
        };
        return { next, result: { nextState: next, updatedOrders: touched } };
      });

      runCloudWrite({ type: 'settings_and_orders', state: nextState, orders: updatedOrders });
    },
    [commit, runCloudWrite]
  );

  const updatePrinterSettings = useCallback(
    (patch: Partial<PrinterSettings>) => {
      const nextState = commit((prev) => {
        const next: PersistedDemoState = {
          ...prev,
          printer: {
            ...prev.printer,
            ...patch,
          },
        };
        return { next, result: next };
      });
      runCloudWrite({ type: 'settings', state: nextState });
    },
    [commit, runCloudWrite]
  );

  const addMenuItem = useCallback(
    (item: Omit<MenuItem, 'id'>) => {
      const created = commit((prev) => {
        const nextItem: MenuItem = {
          ...item,
          id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: item.name.trim(),
          description: item.description.trim(),
          pricePaise: Math.max(0, Math.round(item.pricePaise)),
          modifiers:
            item.modifiers && item.modifiers.length > 0
              ? item.modifiers.map((m, idx) => ({
                  id: m.id || `mod_${Date.now()}_${idx}`,
                  name: m.name.trim(),
                  pricePaise: Math.max(0, Math.round(m.pricePaise)),
                }))
              : undefined,
        };
        return {
          next: {
            ...prev,
            menu: [nextItem, ...prev.menu],
          },
          result: nextItem,
        };
      });
      runCloudWrite({ type: 'menu_upsert', item: created, sortOrder: 0 });
      return created;
    },
    [commit, runCloudWrite]
  );

  const setMenuItemGuestAvailability = useCallback(
    (menuItemId: string, guestAvailable: boolean) => {
      const updated = commit((prev) => {
        let target: { item: MenuItem; idx: number } | null = null;
        const nextMenu = prev.menu.map((m, idx) => {
          if (m.id === menuItemId) {
            const nextItem: MenuItem = { ...m, guestAvailable };
            target = { item: nextItem, idx };
            return nextItem;
          }
          return m;
        });
        return {
          next: { ...prev, menu: nextMenu },
          result: target as { item: MenuItem; idx: number } | null,
        };
      });
      if (updated) {
        runCloudWrite({ type: 'menu_upsert', item: updated.item, sortOrder: updated.idx });
      }
    },
    [commit, runCloudWrite]
  );

  const deleteMenuItem = useCallback(
    (menuItemId: string) => {
      commit((prev) => ({
        next: {
          ...prev,
          menu: prev.menu.filter((m) => m.id !== menuItemId),
        },
        result: undefined,
      }));
      runCloudWrite({ type: 'menu_delete', menuItemId });
    },
    [commit, runCloudWrite]
  );

  const clearMenu = useCallback(() => {
    commit((prev) => ({
      next: {
        ...prev,
        menu: [],
      },
      result: undefined,
    }));
    runCloudWrite({ type: 'menu_replace', menu: [] });
  }, [commit, runCloudWrite]);

  const loadMenuItems = useCallback(
    (
      items: Array<Omit<MenuItem, 'id'> & { id?: string }>,
      mode: 'replace' | 'append'
    ) => {
      const { count, finalMenu } = commit((prev) => {
        const now = Date.now();
        const normalized: MenuItem[] = items
          .filter((i) => i.name.trim().length > 0)
          .map((i, idx) => ({
            id: i.id || `imp_${now}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
            name: i.name.trim(),
            description: (i.description || '').trim(),
            pricePaise: Math.max(0, Math.round(i.pricePaise)),
            hasHalf: i.hasHalf,
            halfPricePaise: i.halfPricePaise,
            station: i.station,
            isVeg: i.isVeg,
            popular: i.popular,
            guestAvailable: i.guestAvailable,
            modifiers:
              i.modifiers && i.modifiers.length > 0
                ? i.modifiers.map((m, mIdx) => ({
                    id: m.id || `mod_${now}_${idx}_${mIdx}`,
                    name: m.name.trim(),
                    pricePaise: Math.max(0, Math.round(m.pricePaise)),
                  }))
                : undefined,
          }));
        const nextMenu = mode === 'replace' ? normalized : [...normalized, ...prev.menu];
        return {
          next: {
            ...prev,
            menu: nextMenu,
          },
          result: { count: normalized.length, finalMenu: nextMenu },
        };
      });
      runCloudWrite({ type: 'menu_replace', menu: finalMenu });
      return count;
    },
    [commit, runCloudWrite]
  );

  const addTable = useCallback(
    (params?: { number?: number; label?: string }) => {
      const { nextState, created } = commit((prev) => {
        const existingNumbers = new Set(prev.tables.map((t) => t.number));
        let nextNum: number;
        if (params?.number !== undefined && Number.isFinite(params.number) && params.number >= 1) {
          nextNum = Math.floor(params.number);
          if (existingNumbers.has(nextNum)) {
            return { next: prev, result: { nextState: prev, created: null as RestaurantTable | null } };
          }
        } else {
          const maxNum = prev.tables.reduce((max, t) => Math.max(max, t.number), 0);
          nextNum = maxNum + 1;
        }
        const cleanedLabel = params?.label?.trim() || `Table ${nextNum}`;
        const createdTable: RestaurantTable = {
          id: `table-${nextNum}-${Date.now().toString(36)}`,
          number: nextNum,
          label: cleanedLabel,
          createdAt: new Date().toISOString(),
        };
        const nextTables = [...prev.tables, createdTable].sort((a, b) => a.number - b.number);
        const next: PersistedDemoState = {
          ...prev,
          tables: nextTables,
        };
        return { next, result: { nextState: next, created: createdTable as RestaurantTable | null } };
      });
      if (created) {
        runCloudWrite({ type: 'settings', state: nextState });
      }
      return created;
    },
    [commit, runCloudWrite]
  );

  const deleteTable = useCallback(
    (tableId: string) => {
      const nextState = commit((prev) => {
        const next: PersistedDemoState = {
          ...prev,
          tables: prev.tables.filter((t) => t.id !== tableId),
        };
        return { next, result: next };
      });
      runCloudWrite({ type: 'settings', state: nextState });
    },
    [commit, runCloudWrite]
  );

  const addStockVariable = useCallback(
    (name: string, initialSpendPaise = 0, note?: string) => {
      const created = commit((prev) => {
        const nowIso = new Date().toISOString();
        const cleanedName = name.trim();
        const spendPaise = Math.max(0, Math.round(initialSpendPaise));
        const entries: StockSpendEntry[] =
          spendPaise > 0
            ? [
                {
                  id: `spend_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  amountPaise: spendPaise,
                  spentAt: nowIso,
                  note: note?.trim() || undefined,
                },
              ]
            : [];
        const nextVar: StockVariable = {
          id: `var_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: cleanedName,
          totalSpentPaise: spendPaise,
          entries,
          updatedAt: nowIso,
        };
        return {
          next: {
            ...prev,
            stockVariables: [nextVar, ...prev.stockVariables],
          },
          result: nextVar,
        };
      });
      runCloudWrite({ type: 'stock_var_upsert', variable: created });
      return created;
    },
    [commit, runCloudWrite]
  );

  const addStockSpend = useCallback(
    (variableId: string, amountPaise: number, note?: string, spentAt?: string) => {
      const cleanedAmount = Math.max(0, Math.round(amountPaise));
      if (cleanedAmount <= 0) return;

      const outcome = commit((prev) => {
        const nowIso = spentAt || new Date().toISOString();
        const entry: StockSpendEntry = {
          id: `spend_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          amountPaise: cleanedAmount,
          spentAt: nowIso,
          note: note?.trim() || undefined,
        };
        let touched: StockVariable | null = null;
        const nextVars = prev.stockVariables.map((v) => {
          if (v.id !== variableId) return v;
          const nextEntries = [entry, ...v.entries];
          touched = {
            ...v,
            entries: nextEntries,
            totalSpentPaise: v.totalSpentPaise + cleanedAmount,
            updatedAt: nowIso,
          };
          return touched;
        });
        return {
          next: {
            ...prev,
            stockVariables: nextVars,
          },
          result: touched ? { variable: touched as StockVariable, entry } : null,
        };
      });

      if (outcome) {
        runCloudWrite({
          type: 'stock_spend_upsert',
          variable: outcome.variable,
          entry: outcome.entry,
        });
      }
    },
    [commit, runCloudWrite]
  );

  const deleteStockSpendEntry = useCallback(
    (variableId: string, entryId: string) => {
      const updatedVar = commit((prev) => {
        let touched: StockVariable | null = null;
        const nextVars = prev.stockVariables.map((v) => {
          if (v.id !== variableId) return v;
          const nextEntries = v.entries.filter((e) => e.id !== entryId);
          const nextTotal = nextEntries.reduce((sum, e) => sum + e.amountPaise, 0);
          touched = {
            ...v,
            entries: nextEntries,
            totalSpentPaise: nextTotal,
            updatedAt: new Date().toISOString(),
          };
          return touched;
        });
        return {
          next: {
            ...prev,
            stockVariables: nextVars,
          },
          result: touched as StockVariable | null,
        };
      });
      if (updatedVar) {
        runCloudWrite({ type: 'stock_spend_delete', variable: updatedVar, entryId });
      }
    },
    [commit, runCloudWrite]
  );

  const deleteStockVariable = useCallback(
    (variableId: string) => {
      commit((prev) => ({
        next: {
          ...prev,
          stockVariables: prev.stockVariables.filter((v) => v.id !== variableId),
        },
        result: undefined,
      }));
      runCloudWrite({ type: 'stock_var_delete', variableId });
    },
    [commit, runCloudWrite]
  );

  const saveOpenBill = useCallback(
    (params: SaveOpenBillParams) => {
      const { nextState, order, newKots } = commit((rawPrev) => {
        const now = new Date();
        const prev = normalizeDailyCounters(rawPrev, now);
        const existing = findOpenHeldOrderForSlot(
          prev.orders,
          params.slotKey,
          params.orderType,
          params.tableNumber
        );

        const matchedTable =
          params.orderType === 'dine_in'
            ? prev.tables.find((t) => t.number === (params.tableNumber ?? 1))
            : undefined;
        const tableLabel =
          params.orderType === 'takeaway'
            ? formatTakeawayLabel(params.slotKey)
            : matchedTable?.label || `Table ${params.tableNumber ?? 1}`;

        const bill = calculateOrderBill(params.items, prev.pricing, params.discount, params.tipPaise ?? 0);

        // Compute delta items that have not yet been sent to kitchen
        const prevSentByKey = new Map<string, number>();
        if (existing) {
          for (const prevItem of existing.items) {
            const k = prevItem.cartKey || prevItem.menuItemId;
            prevSentByKey.set(
              k,
              (prevSentByKey.get(k) || 0) + (prevItem.sentToKitchenQty ?? prevItem.quantity)
            );
          }
        }

        const deltaItems: LineItemInput[] = [];
        const updatedLineItems = bill.lineItems.map((line, idx) => {
          const src = params.items[idx];
          const k = src.cartKey || line.menuItemId;
          const alreadySent = prevSentByKey.get(k) || 0;
          const deltaQty = Math.max(0, line.quantity - alreadySent);
          if (deltaQty > 0) {
            deltaItems.push({
              menuItemId: line.menuItemId,
              name: line.name,
              quantity: deltaQty,
              unitPricePaise: line.unitPricePaise,
              station: line.station,
              modifiers: line.modifiers,
              specialInstructions: line.specialInstructions,
            });
          }
          return {
            ...line,
            cartKey: k,
            sentToKitchenQty: Math.max(alreadySent, line.quantity),
          };
        });

        const todayStamp = getLocalDateStamp(now);
        const existingKots = existing ? prev.kots.filter((k) => k.orderId === existing.id) : [];
        let existingSeq: number | null =
          existing && getLocalDateStamp(new Date(existing.createdAt)) === todayStamp
            ? parseDailyOrderSeq(existing.orderNumber)
            : null;
        if (existingSeq === null) {
          for (const k of existingKots) {
            const parsed = parseDailyKotSeq(k.kotNumber, todayStamp, k.station);
            if (parsed) {
              existingSeq = parsed.seq;
              break;
            }
          }
        }
        const activeSeq = allocateNextInvoiceSeq(
          prev.orders,
          prev.invoiceSeq,
          prev.orderSeq,
          existingSeq,
          now,
          existing?.id
        );
        const nextOrderSeq = Math.max(prev.orderSeq, activeSeq);
        const orderNumber = existing
          ? existing.orderNumber
          : `ORD-${String(activeSeq).padStart(3, '0')}`;
        const orderId = existing ? existing.id : `ord_${now.getTime()}_${activeSeq}`;

        const order: OrderRecord = {
          id: orderId,
          orderNumber,
          slotKey: params.slotKey,
          source: 'pos',
          orderType: params.orderType,
          tableNumber: params.orderType === 'dine_in' ? params.tableNumber ?? 1 : undefined,
          tableLabel,
          customerName: params.customerName?.trim() || existing?.customerName,
          customerPhone: params.customerPhone?.trim() || existing?.customerPhone,
          baseStatus: 'held',
          items: updatedLineItems,
          subtotalPaise: bill.subtotalPaise,
          discountPaise: bill.discountPaise,
          discountReason: bill.discountReason,
          serviceChargePaise: bill.serviceChargePaise,
          serviceChargePercent: prev.pricing.serviceChargePercent,
          taxableBasePaise: bill.taxableBasePaise,
          cgstPaise: bill.cgstPaise,
          sgstPaise: bill.sgstPaise,
          totalGstPaise: bill.totalGstPaise,
          gstPercent: prev.pricing.foodGstPercent,
          tipPaise: bill.tipPaise,
          totalGrossPaise: bill.totalGrossPaise,
          specialInstructions: params.specialInstructions?.trim() || undefined,
          createdAt: existing ? existing.createdAt : now.toISOString(),
        };

        // Keep all KOTs for this order (across all stations & add-on rounds) synced to the same daily number
        const kotSeq = {
          food: Math.max(prev.kotSeq.food || 0, activeSeq),
          beverage: Math.max(prev.kotSeq.beverage || 0, activeSeq),
          dessert: Math.max(prev.kotSeq.dessert || 0, activeSeq),
        };
        const allocate = (_st: Station) => activeSeq;

        const newKots =
          deltaItems.length > 0
            ? decomposeOrderIntoStationKots(
                {
                  orderId,
                  orderNumber,
                  tableLabel,
                  items: deltaItems,
                  specialInstructions: order.specialInstructions,
                  createdAt: now.toISOString(),
                },
                allocate,
                now,
                existingKots.length
              )
            : [];

        const nextOrders = existing
          ? prev.orders.map((o) => (o.id === orderId ? order : o))
          : [order, ...prev.orders];

        const next: PersistedDemoState = {
          ...prev,
          dateStamp: getLocalDateStamp(now),
          orderSeq: nextOrderSeq,
          invoiceSeq: Math.max(prev.invoiceSeq, nextOrderSeq),
          kotSeq,
          orders: nextOrders,
          kots: [...prev.kots, ...newKots],
        };

        return { next, result: { nextState: next, order, newKots } };
      });
      runCloudWrite({
        type: 'order_and_kots',
        state: nextState,
        order,
        kots: newKots,
      });
      return { order, newKots };
    },
    [commit, runCloudWrite]
  );

  const completePosOrder = useCallback(
    (params: CompletePosOrderParams) => {
      const { nextState, order, updatedKots } = commit((rawPrev) => {
        const now = new Date();
        const prev = normalizeDailyCounters(rawPrev, now);
        if (params.openOrderId) {
          const alreadyPaid = prev.orders.find(
            (o) => o.id === params.openOrderId && o.baseStatus === 'paid'
          );
          if (alreadyPaid) {
            const existingKots = prev.kots.filter((k) => k.orderId === alreadyPaid.id);
            return { next: prev, result: { nextState: prev, order: alreadyPaid, updatedKots: existingKots } };
          }
        }
        const existing = params.openOrderId
          ? prev.orders.find((o) => o.id === params.openOrderId && o.baseStatus === 'held')
          : findOpenHeldOrderForSlot(
              prev.orders,
              params.slotKey,
              params.orderType,
              params.tableNumber
            );

        const todayStamp = getLocalDateStamp(now);
        const existingKots = existing ? prev.kots.filter((k) => k.orderId === existing.id) : [];
        let existingSeq: number | null =
          existing && getLocalDateStamp(new Date(existing.createdAt)) === todayStamp
            ? parseDailyOrderSeq(existing.orderNumber)
            : null;
        if (existingSeq === null) {
          for (const k of existingKots) {
            const parsed = parseDailyKotSeq(k.kotNumber, todayStamp, k.station);
            if (parsed) {
              existingSeq = parsed.seq;
              break;
            }
          }
        }
        const activeSeq = allocateNextInvoiceSeq(
          prev.orders,
          prev.invoiceSeq,
          prev.orderSeq,
          existingSeq,
          now,
          existing?.id
        );
        const nextOrderSeq = Math.max(prev.orderSeq, activeSeq);
        const nextInvoiceSeq = Math.max(prev.invoiceSeq, activeSeq);
        const orderNumber = existing
          ? existing.orderNumber
          : `ORD-${String(activeSeq).padStart(3, '0')}`;
        const invoiceNumber = formatInvoiceNumber(activeSeq, now);
        const orderId = existing ? existing.id : `ord_${now.getTime()}_${activeSeq}`;
        const matchedTable =
          params.orderType === 'dine_in'
            ? prev.tables.find((t) => t.number === (params.tableNumber ?? 1))
            : undefined;
        const tableLabel =
          params.orderType === 'takeaway'
            ? formatTakeawayLabel(params.slotKey)
            : matchedTable?.label || `Table ${params.tableNumber ?? 1}`;

        const bill = calculateOrderBill(params.items, prev.pricing, params.discount, params.tipPaise ?? 0);
        const cashTenderedPaise =
          params.paymentMode === 'cash'
            ? Math.max(bill.totalGrossPaise, params.cashTenderedPaise ?? bill.totalGrossPaise)
            : undefined;
        const changeDuePaise =
          params.paymentMode === 'cash' && cashTenderedPaise !== undefined
            ? Math.max(0, cashTenderedPaise - bill.totalGrossPaise)
            : undefined;

        const finalizedOrder: OrderRecord = {
          id: orderId,
          orderNumber,
          invoiceNumber,
          slotKey: params.slotKey,
          source: 'pos',
          orderType: params.orderType,
          tableNumber: params.orderType === 'dine_in' ? params.tableNumber ?? 1 : undefined,
          tableLabel,
          customerName: params.customerName?.trim() || existing?.customerName,
          customerPhone: params.customerPhone?.trim() || existing?.customerPhone,
          baseStatus: 'paid',
          items: bill.lineItems.map((line, idx) => ({
            ...line,
            cartKey: params.items[idx]?.cartKey || line.menuItemId,
            sentToKitchenQty: params.items[idx]?.sentToKitchenQty ?? 0,
          })),
          subtotalPaise: bill.subtotalPaise,
          discountPaise: bill.discountPaise,
          discountReason: bill.discountReason,
          serviceChargePaise: bill.serviceChargePaise,
          serviceChargePercent: prev.pricing.serviceChargePercent,
          taxableBasePaise: bill.taxableBasePaise,
          cgstPaise: bill.cgstPaise,
          sgstPaise: bill.sgstPaise,
          totalGstPaise: bill.totalGstPaise,
          gstPercent: prev.pricing.foodGstPercent,
          tipPaise: bill.tipPaise,
          totalGrossPaise: bill.totalGrossPaise,
          paymentMode: params.paymentMode,
          splitPayments:
            params.paymentMode === 'split' ? params.splitPayments : undefined,
          cashTenderedPaise,
          changeDuePaise,
          specialInstructions: params.specialInstructions?.trim() || undefined,
          createdAt: existing ? existing.createdAt : now.toISOString(),
          paidAt: now.toISOString(),
        };

        // Complete Order intentionally does NOT generate or print new KOTs;
        // it finalizes the single consolidated GST invoice directly.
        const nextOrders = existing
          ? prev.orders.map((o) => (o.id === orderId ? finalizedOrder : o))
          : [finalizedOrder, ...prev.orders];

        // Stamp invoice number onto any previously saved KOTs for this order
        const nextKots = prev.kots.map((k) =>
          k.orderId === orderId ? { ...k, invoiceNumber } : k
        );

        const next: PersistedDemoState = {
          ...prev,
          dateStamp: getLocalDateStamp(now),
          orderSeq: nextOrderSeq,
          invoiceSeq: nextInvoiceSeq,
          kotSeq: {
            food: Math.max(prev.kotSeq.food || 0, activeSeq),
            beverage: Math.max(prev.kotSeq.beverage || 0, activeSeq),
            dessert: Math.max(prev.kotSeq.dessert || 0, activeSeq),
          },
          orders: nextOrders,
          kots: nextKots,
        };

        const updatedKots = nextKots.filter((k) => k.orderId === orderId);
        return { next, result: { nextState: next, order: finalizedOrder, updatedKots } };
      });
      runCloudWrite({
        type: 'order_and_kots',
        state: nextState,
        order,
        kots: updatedKots,
      });
      return { order };
    },
    [commit, runCloudWrite]
  );

  const voidOpenBill = useCallback(
    (orderId: string) => {
      const voided = commit((prev) => {
        let target: OrderRecord | null = null;
        const orders = prev.orders.map((o) => {
          if (o.id === orderId && o.baseStatus === 'held') {
            target = { ...o, baseStatus: 'cancelled' };
            return target;
          }
          return o;
        });
        return {
          next: { ...prev, orders },
          result: target as OrderRecord | null,
        };
      });
      if (voided) {
        runCloudWrite({ type: 'orders_batch', orders: [voided] });
      }
    },
    [commit, runCloudWrite]
  );

  const deletePaidOrder = useCallback(
    (orderId: string) => {
      const removed = commit((prev) => {
        const exists = prev.orders.some((o) => o.id === orderId);
        if (!exists) return { next: prev, result: false };
        return {
          next: {
            ...prev,
            orders: prev.orders.filter((o) => o.id !== orderId),
            kots: prev.kots.filter((k) => k.orderId !== orderId),
          },
          result: true,
        };
      });
      if (removed) {
        runCloudWrite({ type: 'order_delete', orderId });
      }
    },
    [commit, runCloudWrite]
  );

  const updatePaidOrderPaymentMode = useCallback(
    (orderId: string, paymentMode: PaymentMode, splitPayments?: SplitPaymentLeg[]) => {
      const updated = commit((prev) => {
        let target: OrderRecord | null = null;
        const orders = prev.orders.map((o) => {
          if (o.id === orderId && o.baseStatus === 'paid') {
            target = {
              ...o,
              paymentMode,
              splitPayments: paymentMode === 'split' ? splitPayments : undefined,
              cashTenderedPaise: paymentMode === 'cash' ? o.totalGrossPaise : undefined,
              changeDuePaise: paymentMode === 'cash' ? 0 : undefined,
            };
            return target;
          }
          return o;
        });
        return {
          next: { ...prev, orders },
          result: target as OrderRecord | null,
        };
      });
      if (updated) {
        runCloudWrite({ type: 'orders_batch', orders: [updated] });
      }
    },
    [commit, runCloudWrite]
  );

  const createGuestOrder = useCallback(
    (params: {
      tableNumber: number;
      items: LineItemInput[];
      specialInstructions?: string;
    }) => {
      const { nextState, order } = commit((rawPrev) => {
        const now = new Date();
        const prev = normalizeDailyCounters(rawPrev, now);
        const nextOrderSeq = prev.orderSeq + 1;
        const orderNumber = `ORD-${String(nextOrderSeq).padStart(3, '0')}`;
        const orderId = `ord_guest_${now.getTime()}_${nextOrderSeq}`;
        const matchedTable = prev.tables.find((t) => t.number === params.tableNumber);
        const tableLabel = matchedTable?.label || `Table ${params.tableNumber}`;
        const bill = calculateOrderBill(params.items, prev.pricing);

        const order: OrderRecord = {
          id: orderId,
          orderNumber,
          source: 'guest',
          orderType: 'dine_in',
          tableNumber: params.tableNumber,
          tableLabel,
          baseStatus: 'payment_pending',
          items: bill.lineItems,
          subtotalPaise: bill.subtotalPaise,
          discountPaise: 0,
          serviceChargePaise: bill.serviceChargePaise,
          serviceChargePercent: prev.pricing.serviceChargePercent,
          taxableBasePaise: bill.taxableBasePaise,
          cgstPaise: bill.cgstPaise,
          sgstPaise: bill.sgstPaise,
          totalGstPaise: bill.totalGstPaise,
          gstPercent: prev.pricing.foodGstPercent,
          tipPaise: bill.tipPaise,
          totalGrossPaise: bill.totalGrossPaise,
          specialInstructions: params.specialInstructions?.trim() || undefined,
          createdAt: now.toISOString(),
        };

        const next: PersistedDemoState = {
          ...prev,
          dateStamp: getLocalDateStamp(now),
          orderSeq: nextOrderSeq,
          invoiceSeq: Math.max(prev.invoiceSeq, nextOrderSeq),
          orders: [order, ...prev.orders],
        };

        return { next, result: { nextState: next, order } };
      });
      runCloudWrite({ type: 'order_and_kots', state: nextState, order, kots: [] });
      return order;
    },
    [commit, runCloudWrite]
  );

  const markGuestOrderPaid = useCallback(
    (params: {
      orderId: string;
      paymentMode: PaymentMode;
      splitPayments?: SplitPaymentLeg[];
      cashTenderedPaise?: number;
      discount?: DiscountInput;
      tipPaise?: number;
    }) => {
      const outcome = commit((rawPrev) => {
        const now = new Date();
        const prev = normalizeDailyCounters(rawPrev, now);
        const existing = prev.orders.find((o) => o.id === params.orderId);
        if (!existing || existing.baseStatus !== 'payment_pending') {
          return { next: prev, result: null };
        }

        const todayStamp = getLocalDateStamp(now);
        const existingKots = prev.kots.filter((k) => k.orderId === existing.id);
        let existingSeq: number | null =
          getLocalDateStamp(new Date(existing.createdAt)) === todayStamp
            ? parseDailyOrderSeq(existing.orderNumber)
            : null;
        if (existingSeq === null) {
          for (const k of existingKots) {
            const parsed = parseDailyKotSeq(k.kotNumber, todayStamp, k.station);
            if (parsed) {
              existingSeq = parsed.seq;
              break;
            }
          }
        }
        const activeSeq = allocateNextInvoiceSeq(
          prev.orders,
          prev.invoiceSeq,
          prev.orderSeq,
          existingSeq,
          now,
          existing.id
        );
        const nextOrderSeq = Math.max(prev.orderSeq, activeSeq);
        const nextInvoiceSeq = Math.max(prev.invoiceSeq, activeSeq);
        const invoiceNumber = formatInvoiceNumber(activeSeq, now);

        const lineInputs: LineItemInput[] = existing.items.map((i) => ({
          menuItemId: i.menuItemId,
          name: i.name,
          portion: i.portion,
          quantity: i.quantity,
          unitPricePaise: i.unitPricePaise,
          station: i.station,
          specialInstructions: i.specialInstructions,
          modifiers: i.modifiers,
        }));

        const effectiveTipPaise = params.tipPaise !== undefined ? params.tipPaise : (existing.tipPaise ?? 0);
        const bill = calculateOrderBill(lineInputs, prev.pricing, params.discount, effectiveTipPaise);
        const cashTenderedPaise =
          params.paymentMode === 'cash'
            ? Math.max(bill.totalGrossPaise, params.cashTenderedPaise ?? bill.totalGrossPaise)
            : undefined;
        const changeDuePaise =
          params.paymentMode === 'cash' && cashTenderedPaise !== undefined
            ? Math.max(0, cashTenderedPaise - bill.totalGrossPaise)
            : undefined;

        const paidOrder: OrderRecord = {
          ...existing,
          invoiceNumber,
          baseStatus: 'paid',
          items: bill.lineItems,
          subtotalPaise: bill.subtotalPaise,
          discountPaise: bill.discountPaise,
          discountReason: bill.discountReason,
          serviceChargePaise: bill.serviceChargePaise,
          serviceChargePercent: prev.pricing.serviceChargePercent,
          taxableBasePaise: bill.taxableBasePaise,
          cgstPaise: bill.cgstPaise,
          sgstPaise: bill.sgstPaise,
          totalGstPaise: bill.totalGstPaise,
          gstPercent: prev.pricing.foodGstPercent,
          tipPaise: bill.tipPaise,
          totalGrossPaise: bill.totalGrossPaise,
          paymentMode: params.paymentMode,
          splitPayments:
            params.paymentMode === 'split' ? params.splitPayments : undefined,
          cashTenderedPaise,
          changeDuePaise,
          paidAt: now.toISOString(),
        };

        const kotSeq = {
          food: Math.max(prev.kotSeq.food || 0, activeSeq),
          beverage: Math.max(prev.kotSeq.beverage || 0, activeSeq),
          dessert: Math.max(prev.kotSeq.dessert || 0, activeSeq),
        };
        const allocate = (_st: Station) => activeSeq;

        const newKots =
          existingKots.length > 0
            ? []
            : decomposeOrderIntoStationKots(
                {
                  orderId: paidOrder.id,
                  orderNumber: paidOrder.orderNumber,
                  invoiceNumber,
                  tableLabel: paidOrder.source === 'guest' && !paidOrder.tableLabel.includes('(QR)')
                    ? `${paidOrder.tableLabel} (QR)`
                    : paidOrder.tableLabel,
                  items: lineInputs,
                  specialInstructions: paidOrder.specialInstructions,
                  createdAt: now.toISOString(),
                },
                allocate,
                now
              );

        const next: PersistedDemoState = {
          ...prev,
          dateStamp: getLocalDateStamp(now),
          orderSeq: nextOrderSeq,
          invoiceSeq: nextInvoiceSeq,
          kotSeq,
          orders: prev.orders.map((o) => (o.id === paidOrder.id ? paidOrder : o)),
          kots: [...prev.kots, ...newKots],
        };

        return { next, result: { nextState: next, order: paidOrder, kots: newKots } };
      });
      if (outcome) {
        runCloudWrite({
          type: 'order_and_kots',
          state: outcome.nextState,
          order: outcome.order,
          kots: outcome.kots,
        });
      }
      return outcome ? { order: outcome.order, kots: outcome.kots } : null;
    },
    [commit, runCloudWrite]
  );

  const ensureGuestOrderKots = useCallback(
    (orderId: string): LocalKotTicket[] => {
      const outcome = commit((rawPrev) => {
        const now = new Date();
        const prev = normalizeDailyCounters(rawPrev, now);
        const existing = prev.orders.find((o) => o.id === orderId);
        if (!existing || existing.baseStatus === 'cancelled') {
          return { next: prev, result: null };
        }
        if (prev.kots.some((k) => k.orderId === existing.id)) {
          return { next: prev, result: null };
        }

        const existingSeq =
          getLocalDateStamp(new Date(existing.createdAt)) === getLocalDateStamp(now)
            ? parseDailyOrderSeq(existing.orderNumber)
            : null;
        const activeSeq = allocateNextInvoiceSeq(
          prev.orders,
          prev.invoiceSeq,
          prev.orderSeq,
          existingSeq,
          now,
          existing.id
        );
        const kotSeq = {
          food: Math.max(prev.kotSeq.food || 0, activeSeq),
          beverage: Math.max(prev.kotSeq.beverage || 0, activeSeq),
          dessert: Math.max(prev.kotSeq.dessert || 0, activeSeq),
        };
        const allocate = (_st: Station) => activeSeq;
        const kotLabel = existing.tableLabel.includes('(QR)')
          ? existing.tableLabel
          : `${existing.tableLabel} (QR)`;

        const lineInputs: LineItemInput[] = existing.items.map((i) => ({
          menuItemId: i.menuItemId,
          name: i.name,
          portion: i.portion,
          quantity: i.quantity,
          unitPricePaise: i.unitPricePaise,
          station: i.station,
          specialInstructions: i.specialInstructions,
          modifiers: i.modifiers,
        }));

        const newKots = decomposeOrderIntoStationKots(
          {
            orderId: existing.id,
            orderNumber: existing.orderNumber,
            invoiceNumber: existing.invoiceNumber,
            tableLabel: kotLabel,
            items: lineInputs,
            specialInstructions: existing.specialInstructions,
            createdAt: existing.createdAt || now.toISOString(),
          },
          allocate,
          now
        );

        if (newKots.length === 0) {
          return { next: prev, result: null };
        }

        const next: PersistedDemoState = {
          ...prev,
          dateStamp: getLocalDateStamp(now),
          orderSeq: Math.max(prev.orderSeq, activeSeq),
          invoiceSeq: Math.max(prev.invoiceSeq, activeSeq),
          kotSeq,
          kots: [...prev.kots, ...newKots],
        };
        return { next, result: { nextState: next, kots: newKots } };
      });

      if (outcome) {
        runCloudWrite({ type: 'settings', state: outcome.nextState });
        for (const k of outcome.kots) {
          runCloudWrite({ type: 'kot_upsert', kot: k });
        }
        return outcome.kots;
      }
      return [];
    },
    [commit, runCloudWrite]
  );

  const cancelPendingOrder = useCallback(
    (orderId: string) => {
      const cancelled = commit((prev) => {
        let target: OrderRecord | null = null;
        const orders = prev.orders.map((o) => {
          if (o.id === orderId && o.baseStatus === 'payment_pending') {
            target = { ...o, baseStatus: 'cancelled' };
            return target;
          }
          return o;
        });
        return {
          next: { ...prev, orders },
          result: target as OrderRecord | null,
        };
      });
      if (cancelled) {
        runCloudWrite({ type: 'orders_batch', orders: [cancelled] });
      }
    },
    [commit, runCloudWrite]
  );

  const advanceKotStatus = useCallback(
    (kotId: string, nextStatus: KotStatus) => {
      const updatedKot = commit((prev) => {
        const nowIso = new Date().toISOString();
        let touched: LocalKotTicket | null = null;
        const kots = prev.kots.map((k) => {
          if (k.id !== kotId) return k;
          touched = {
            ...k,
            status: nextStatus,
            acceptedAt: nextStatus === 'accepted' ? nowIso : k.acceptedAt,
            preparingAt: nextStatus === 'preparing' ? nowIso : k.preparingAt,
            readyAt: nextStatus === 'ready' ? nowIso : k.readyAt,
            servedAt: nextStatus === 'served' ? nowIso : k.servedAt,
          };
          return touched;
        });
        return {
          next: { ...prev, kots },
          result: touched as LocalKotTicket | null,
        };
      });
      if (updatedKot) {
        runCloudWrite({ type: 'kot_upsert', kot: updatedKot });
      }
    },
    [commit, runCloudWrite]
  );

  const incrementKotReprint = useCallback(
    (kotId: string) => {
      const updatedKot = commit((prev) => {
        let touched: LocalKotTicket | null = null;
        const kots = prev.kots.map((k) => {
          if (k.id !== kotId) return k;
          touched = { ...k, reprintCount: (k.reprintCount || 0) + 1 };
          return touched;
        });
        return {
          next: { ...prev, kots },
          result: touched as LocalKotTicket | null,
        };
      });
      if (updatedKot) {
        runCloudWrite({ type: 'kot_upsert', kot: updatedKot });
      }
    },
    [commit, runCloudWrite]
  );

  const getDerivedOrder = useCallback(
    (order: OrderRecord) => {
      const orderKots = state.kots.filter((k) => k.orderId === order.id);
      return deriveOrderStatus(order.baseStatus, orderKots);
    },
    [state.kots]
  );

  const resetDemoData = useCallback(async () => {
    if (!isDemoEngine) return;
    setDemoResetting(true);
    try {
      const seeded = createDemoSeedState(defaultProfile, workspaceKey);
      saveDailyCounterCache(workspaceKey, seeded, true);
      saveState(workspaceKey, seeded);
      setState(seeded);
      try {
        channelRef.current?.postMessage({
          type: 'STATE_SYNC',
          sender: tabIdRef.current,
          state: seeded,
        });
      } catch {
        // Ignore BroadcastChannel errors
      }

      if (isSupabaseConfigured && scope.ownerId) {
        const dirtyKey = getDirtyKey(workspaceKey);
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          try {
            localStorage.setItem(dirtyKey, '1');
          } catch {
            // ignore
          }
          setCloudStatus('offline');
          return;
        }
        inFlightWritesRef.current += 1;
        try {
          await pushFullStateToSupabase(scope, seeded);
          localStorage.removeItem(dirtyKey);
          setCloudStatus('connected');
          setCloudError(null);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : 'Unable to sync demo reset';
          setCloudError(msg);
          setCloudStatus('error');
          try {
            localStorage.setItem(dirtyKey, '1');
          } catch {
            // ignore
          }
        } finally {
          inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
        }
      }
    } finally {
      setDemoResetting(false);
    }
  }, [isDemoEngine, defaultProfile, workspaceKey, scope]);

  return (
    <PosStoreContext.Provider
      value={{
        ownerId,
        organizationId,
        outletId,
        scope,
        state,
        isOnline,
        cloudStatus,
        cloudError,
        hardwarePrinter,
        multiPrinterState,
        connectUsbPrinter,
        connectBluetoothPrinter,
        connectSerialPrinter,
        disconnectHardwarePrinter,
        togglePrinterCounter,
        setPrinterProfileSpec,
        reconnectPrinterProfile,
        disconnectPrinterProfile,
        removePrinterProfile,
        printTestSlipToProfile,
        printJobsSilently,
        updateRestaurantName,
        updateRestaurantProfile,
        updatePricingSettings,
        updatePrinterSettings,
        addMenuItem,
        setMenuItemGuestAvailability,
        deleteMenuItem,
        clearMenu,
        loadMenuItems,
        addTable,
        deleteTable,
        addStockVariable,
        addStockSpend,
        deleteStockSpendEntry,
        deleteStockVariable,
        saveOpenBill,
        completePosOrder,
        voidOpenBill,
        deletePaidOrder,
        updatePaidOrderPaymentMode,
        createGuestOrder,
        markGuestOrderPaid,
        ensureGuestOrderKots,
        cancelPendingOrder,
        advanceKotStatus,
        incrementKotReprint,
        getDerivedOrder,
        resetDemoData,
        demoResetting,
      }}
    >
      {children}
    </PosStoreContext.Provider>
  );
};

export function usePosStore(): PosStoreContextValue {
  const ctx = useContext(PosStoreContext);
  if (!ctx) throw new Error('usePosStore must be used inside PosStoreProvider');
  return ctx;
}
