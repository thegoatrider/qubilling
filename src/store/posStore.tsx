import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  calculateOrderBill,
  type DiscountInput,
  type LineItemInput,
  type PricingSettings,
  type Station,
} from '../lib/pricing-tax-engine';
import {
  decomposeOrderIntoStationKots,
  formatInvoiceNumber,
  type LocalKotTicket,
} from '../lib/kot-router';
import { deriveOrderStatus, type DerivedOrderState, type KotStatus } from '../lib/kot-state-derivation';
import { directPrinter, type DirectPrinterState } from '../lib/directPrinter';
import type { StructuredPrintJobData } from '../lib/escpos';
import { isSupabaseConfigured } from '../lib/supabaseClient';
import {
  fetchFullStateFromSupabase,
  pushFullStateToSupabase,
  subscribeToSupabaseChanges,
  syncKotToSupabase,
  syncMenuItemDeleteToSupabase,
  syncMenuItemUpsertToSupabase,
  syncMenuReplaceToSupabase,
  syncOrderAndKotsToSupabase,
  syncOrdersBatchToSupabase,
  syncSettingsToSupabase,
  syncStockSpendEntryDeleteToSupabase,
  syncStockSpendEntryUpsertToSupabase,
  syncStockVariableDeleteToSupabase,
  syncStockVariableUpsertToSupabase,
} from '../lib/supabaseSync';
import {
  createDefaultTables,
  createInitialSeedState,
  createSampleStockVariables,
  DEFAULT_PRINTER_SETTINGS,
  SAMPLE_MENU,
  type MenuItem,
  type OrderRecord,
  type PaymentMode,
  type PersistedDemoState,
  type PrinterSettings,
  type RestaurantProfile,
  type RestaurantTable,
  type StockSpendEntry,
  type StockVariable,
} from '../data/seed';

const STORAGE_KEY = 'restro_pos_demo_state_v1';
const CHANNEL_NAME = 'restro_pos_demo_sync_v1';
const DIRTY_SYNC_KEY = 'restro_pos_pending_cloud_sync_v1';

export type CloudSyncStatus = 'local_only' | 'connecting' | 'connected' | 'offline';

function loadState(): PersistedDemoState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seeded = createInitialSeedState();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw) as PersistedDemoState;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.orders)) {
      const seeded = createInitialSeedState();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    parsed.printer = {
      ...DEFAULT_PRINTER_SETTINGS,
      ...(parsed.printer || {}),
    };
    if (!Array.isArray(parsed.menu)) {
      parsed.menu = SAMPLE_MENU.map((item) => ({
        ...item,
        modifiers: item.modifiers ? item.modifiers.map((m) => ({ ...m })) : undefined,
      }));
    }
    if (!Array.isArray(parsed.tables)) {
      parsed.tables = createDefaultTables();
    }
    if (!Array.isArray(parsed.stockVariables)) {
      parsed.stockVariables = createSampleStockVariables();
    }
    return parsed;
  } catch {
    return createInitialSeedState();
  }
}

function saveState(state: PersistedDemoState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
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
  items: PosBillLineInput[];
  discount?: DiscountInput;
  specialInstructions?: string;
}

export interface CompletePosOrderParams {
  openOrderId?: string;
  slotKey: string;
  orderType: 'dine_in' | 'takeaway';
  tableNumber?: number;
  items: PosBillLineInput[];
  discount?: DiscountInput;
  paymentMode: PaymentMode;
  cashTenderedPaise?: number;
  specialInstructions?: string;
}

export interface PosStoreContextValue {
  state: PersistedDemoState;
  isOnline: boolean;
  cloudStatus: CloudSyncStatus;
  hardwarePrinter: DirectPrinterState;
  connectUsbPrinter: () => Promise<boolean>;
  connectBluetoothPrinter: () => Promise<boolean>;
  connectSerialPrinter: () => Promise<boolean>;
  disconnectHardwarePrinter: () => Promise<void>;
  printJobsSilently: (jobs: StructuredPrintJobData[]) => Promise<{ printed: boolean; error?: string }>;
  updateRestaurantName: (name: string) => void;
  updateRestaurantProfile: (patch: Partial<RestaurantProfile>) => void;
  updatePricingSettings: (patch: Partial<PricingSettings>) => void;
  updatePrinterSettings: (patch: Partial<PrinterSettings>) => void;
  addMenuItem: (item: Omit<MenuItem, 'id'>) => MenuItem;
  deleteMenuItem: (menuItemId: string) => void;
  clearMenu: () => void;
  loadMenuItems: (items: Array<Omit<MenuItem, 'id'> & { id?: string }>, mode: 'replace' | 'append') => number;
  restoreDefaultMenu: () => void;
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
  createGuestOrder: (params: {
    tableNumber: number;
    items: LineItemInput[];
    specialInstructions?: string;
  }) => OrderRecord;
  markGuestOrderPaid: (params: {
    orderId: string;
    paymentMode: PaymentMode;
    cashTenderedPaise?: number;
    discount?: DiscountInput;
  }) => { order: OrderRecord; kots: LocalKotTicket[] } | null;
  cancelPendingOrder: (orderId: string) => void;
  advanceKotStatus: (kotId: string, nextStatus: KotStatus) => void;
  incrementKotReprint: (kotId: string) => void;
  getDerivedOrder: (order: OrderRecord) => DerivedOrderState;
  resetDemo: () => void;
}

const PosStoreContext = createContext<PosStoreContextValue | null>(null);

export const PosStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<PersistedDemoState>(() => loadState());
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
  const [hardwarePrinter, setHardwarePrinter] = useState<DirectPrinterState>(() =>
    directPrinter.getState()
  );
  const channelRef = useRef<BroadcastChannel | null>(null);
  const tabIdRef = useRef<string>(`tab_${Math.random().toString(36).slice(2, 9)}`);
  const inFlightWritesRef = useRef<number>(0);

  // Queue background Supabase write safely with offline fallback
  const runCloudWrite = useCallback((task: () => Promise<void>) => {
    if (!isSupabaseConfigured) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      try {
        localStorage.setItem(DIRTY_SYNC_KEY, '1');
      } catch {
        // ignore
      }
      setCloudStatus('offline');
      return;
    }
    inFlightWritesRef.current += 1;
    void task()
      .then(() => {
        setCloudStatus('connected');
      })
      .catch(() => {
        try {
          localStorage.setItem(DIRTY_SYNC_KEY, '1');
        } catch {
          // ignore
        }
      })
      .finally(() => {
        inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
      });
  }, []);

  // Hydrate & subscribe to Supabase Realtime on mount
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let cancelled = false;

    const hydrateFromCloud = async () => {
      if (inFlightWritesRef.current > 0) return;
      try {
        // If offline changes were made earlier, push them first before pulling
        const hasPendingOfflineWrites = localStorage.getItem(DIRTY_SYNC_KEY) === '1';
        if (hasPendingOfflineWrites) {
          const local = loadState();
          await pushFullStateToSupabase(local);
          localStorage.removeItem(DIRTY_SYNC_KEY);
          if (!cancelled) setCloudStatus('connected');
          return;
        }

        const remote = await fetchFullStateFromSupabase();
        if (cancelled) return;
        if (remote) {
          saveState(remote);
          setState(remote);
        } else {
          // Brand-new Supabase DB: seed it with initial state
          const initial = loadState();
          await pushFullStateToSupabase(initial);
        }
        if (!cancelled) setCloudStatus('connected');
      } catch {
        if (!cancelled) {
          setCloudStatus(navigator.onLine ? 'connecting' : 'offline');
        }
      }
    };

    void hydrateFromCloud();

    const unsubscribe = subscribeToSupabaseChanges(() => {
      if (!cancelled && inFlightWritesRef.current === 0) {
        void hydrateFromCloud();
      }
    });

    const handleBackOnline = () => {
      void hydrateFromCloud();
    };
    window.addEventListener('online', handleBackOnline);

    return () => {
      cancelled = true;
      unsubscribe();
      window.removeEventListener('online', handleBackOnline);
    };
  }, []);

  useEffect(() => {
    return directPrinter.subscribe(setHardwarePrinter);
  }, []);

  const connectUsbPrinter = useCallback(() => directPrinter.connectUsb(), []);
  const connectBluetoothPrinter = useCallback(() => directPrinter.connectBluetooth(), []);
  const connectSerialPrinter = useCallback(
    () => directPrinter.connectSerial(state.printer.serialBaudRate),
    [state.printer.serialBaudRate]
  );
  const disconnectHardwarePrinter = useCallback(() => directPrinter.disconnect(), []);

  const printJobsSilently = useCallback(
    (jobs: StructuredPrintJobData[]) =>
      directPrinter.printJobs(jobs, {
        paperWidth: state.printer.paperWidth,
        cut: state.printer.autoCut,
        buzzer: state.printer.kotBuzzer,
        kickDrawer: state.printer.cashDrawerKick,
      }),
    [
      state.printer.paperWidth,
      state.printer.autoCut,
      state.printer.kotBuzzer,
      state.printer.cashDrawerKick,
    ]
  );

  // Persist & broadcast helper (reads fresh localStorage before mutating to prevent stale cross-tab overwrites)
  const commit = useCallback(
    <T,>(updater: (prev: PersistedDemoState) => { next: PersistedDemoState; result: T }): T => {
      const latest = loadState();
      const { next, result } = updater(latest);
      saveState(next);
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
    []
  );

  // Live cross-tab sync via BroadcastChannel + storage event fallback
  useEffect(() => {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(CHANNEL_NAME);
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
  }, []);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && e.newValue) {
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
  }, []);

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
      runCloudWrite(() => syncSettingsToSupabase(nextState));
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
          },
        };
        return { next, result: next };
      });
      runCloudWrite(() => syncSettingsToSupabase(nextState));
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

      runCloudWrite(async () => {
        await syncSettingsToSupabase(nextState);
        if (updatedOrders.length > 0) {
          await syncOrdersBatchToSupabase(updatedOrders);
        }
      });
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
      runCloudWrite(() => syncSettingsToSupabase(nextState));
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
      runCloudWrite(() => syncMenuItemUpsertToSupabase(created, 0));
      return created;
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
      runCloudWrite(() => syncMenuItemDeleteToSupabase(menuItemId));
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
    runCloudWrite(() => syncMenuReplaceToSupabase([]));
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
            station: i.station,
            isVeg: i.isVeg,
            popular: i.popular,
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
      runCloudWrite(() => syncMenuReplaceToSupabase(finalMenu));
      return count;
    },
    [commit, runCloudWrite]
  );

  const restoreDefaultMenu = useCallback(() => {
    const restored = commit((prev) => {
      const menu = SAMPLE_MENU.map((item) => ({
        ...item,
        modifiers: item.modifiers ? item.modifiers.map((m) => ({ ...m })) : undefined,
      }));
      return {
        next: {
          ...prev,
          menu,
        },
        result: menu,
      };
    });
    runCloudWrite(() => syncMenuReplaceToSupabase(restored));
  }, [commit, runCloudWrite]);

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
        runCloudWrite(() => syncSettingsToSupabase(nextState));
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
      runCloudWrite(() => syncSettingsToSupabase(nextState));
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
      runCloudWrite(() => syncStockVariableUpsertToSupabase(created));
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
        runCloudWrite(() => syncStockSpendEntryUpsertToSupabase(outcome.variable, outcome.entry));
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
        runCloudWrite(() => syncStockSpendEntryDeleteToSupabase(updatedVar, entryId));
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
      runCloudWrite(() => syncStockVariableDeleteToSupabase(variableId));
    },
    [commit, runCloudWrite]
  );

  const saveOpenBill = useCallback(
    (params: SaveOpenBillParams) => {
      const { nextState, order, newKots } = commit((prev) => {
        const now = new Date();
        const existing = prev.orders.find(
          (o) => o.baseStatus === 'held' && o.slotKey === params.slotKey
        );

        const matchedTable =
          params.orderType === 'dine_in'
            ? prev.tables.find((t) => t.number === (params.tableNumber ?? 1))
            : undefined;
        const tableLabel =
          params.orderType === 'takeaway'
            ? 'Takeaway'
            : matchedTable?.label || `Table ${params.tableNumber ?? 1}`;

        const bill = calculateOrderBill(params.items, prev.pricing, params.discount);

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

        const nextOrderSeq = existing ? prev.orderSeq : prev.orderSeq + 1;
        const orderNumber = existing
          ? existing.orderNumber
          : `ORD-${String(nextOrderSeq).padStart(3, '0')}`;
        const orderId = existing ? existing.id : `ord_${now.getTime()}_${nextOrderSeq}`;

        const order: OrderRecord = {
          id: orderId,
          orderNumber,
          slotKey: params.slotKey,
          source: 'pos',
          orderType: params.orderType,
          tableNumber: params.orderType === 'dine_in' ? params.tableNumber ?? 1 : undefined,
          tableLabel,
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
          totalGrossPaise: bill.totalGrossPaise,
          specialInstructions: params.specialInstructions?.trim() || undefined,
          createdAt: existing ? existing.createdAt : now.toISOString(),
        };

        const kotSeq = { ...prev.kotSeq };
        const allocate = (st: Station) => {
          kotSeq[st] = (kotSeq[st] || 0) + 1;
          return kotSeq[st];
        };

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
                now
              )
            : [];

        const nextOrders = existing
          ? prev.orders.map((o) => (o.id === orderId ? order : o))
          : [order, ...prev.orders];

        const next: PersistedDemoState = {
          ...prev,
          orderSeq: nextOrderSeq,
          kotSeq,
          orders: nextOrders,
          kots: [...prev.kots, ...newKots],
        };

        return { next, result: { nextState: next, order, newKots } };
      });
      runCloudWrite(() => syncOrderAndKotsToSupabase(nextState, order, newKots));
      return { order, newKots };
    },
    [commit, runCloudWrite]
  );

  const completePosOrder = useCallback(
    (params: CompletePosOrderParams) => {
      const { nextState, order, updatedKots } = commit((prev) => {
        const now = new Date();
        const existing = params.openOrderId
          ? prev.orders.find((o) => o.id === params.openOrderId && o.baseStatus === 'held')
          : prev.orders.find(
              (o) => o.baseStatus === 'held' && o.slotKey === params.slotKey
            );

        const nextOrderSeq = existing ? prev.orderSeq : prev.orderSeq + 1;
        const nextInvoiceSeq = prev.invoiceSeq + 1;
        const orderNumber = existing
          ? existing.orderNumber
          : `ORD-${String(nextOrderSeq).padStart(3, '0')}`;
        const invoiceNumber = formatInvoiceNumber(nextInvoiceSeq, now);
        const orderId = existing ? existing.id : `ord_${now.getTime()}_${nextOrderSeq}`;
        const matchedTable =
          params.orderType === 'dine_in'
            ? prev.tables.find((t) => t.number === (params.tableNumber ?? 1))
            : undefined;
        const tableLabel =
          params.orderType === 'takeaway'
            ? 'Takeaway'
            : matchedTable?.label || `Table ${params.tableNumber ?? 1}`;

        const bill = calculateOrderBill(params.items, prev.pricing, params.discount);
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
          totalGrossPaise: bill.totalGrossPaise,
          paymentMode: params.paymentMode,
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
          orderSeq: nextOrderSeq,
          invoiceSeq: nextInvoiceSeq,
          orders: nextOrders,
          kots: nextKots,
        };

        const updatedKots = nextKots.filter((k) => k.orderId === orderId);
        return { next, result: { nextState: next, order: finalizedOrder, updatedKots } };
      });
      runCloudWrite(() => syncOrderAndKotsToSupabase(nextState, order, updatedKots));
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
        runCloudWrite(() => syncOrdersBatchToSupabase([voided]));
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
      const { nextState, order } = commit((prev) => {
        const now = new Date();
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
          totalGrossPaise: bill.totalGrossPaise,
          specialInstructions: params.specialInstructions?.trim() || undefined,
          createdAt: now.toISOString(),
        };

        const next: PersistedDemoState = {
          ...prev,
          orderSeq: nextOrderSeq,
          orders: [order, ...prev.orders],
        };

        return { next, result: { nextState: next, order } };
      });
      runCloudWrite(() => syncOrderAndKotsToSupabase(nextState, order, []));
      return order;
    },
    [commit, runCloudWrite]
  );

  const markGuestOrderPaid = useCallback(
    (params: {
      orderId: string;
      paymentMode: PaymentMode;
      cashTenderedPaise?: number;
      discount?: DiscountInput;
    }) => {
      const outcome = commit((prev) => {
        const existing = prev.orders.find((o) => o.id === params.orderId);
        if (!existing || existing.baseStatus !== 'payment_pending') {
          return { next: prev, result: null };
        }

        const now = new Date();
        const nextInvoiceSeq = prev.invoiceSeq + 1;
        const invoiceNumber = formatInvoiceNumber(nextInvoiceSeq, now);

        const lineInputs: LineItemInput[] = existing.items.map((i) => ({
          menuItemId: i.menuItemId,
          name: i.name,
          quantity: i.quantity,
          unitPricePaise: i.unitPricePaise,
          station: i.station,
          specialInstructions: i.specialInstructions,
          modifiers: i.modifiers,
        }));

        const bill = calculateOrderBill(lineInputs, prev.pricing, params.discount);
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
          totalGrossPaise: bill.totalGrossPaise,
          paymentMode: params.paymentMode,
          cashTenderedPaise,
          changeDuePaise,
          paidAt: now.toISOString(),
        };

        const kotSeq = { ...prev.kotSeq };
        const allocate = (st: Station) => {
          kotSeq[st] = (kotSeq[st] || 0) + 1;
          return kotSeq[st];
        };

        const newKots = decomposeOrderIntoStationKots(
          {
            orderId: paidOrder.id,
            orderNumber: paidOrder.orderNumber,
            invoiceNumber,
            tableLabel: paidOrder.tableLabel,
            items: lineInputs,
            specialInstructions: paidOrder.specialInstructions,
            createdAt: now.toISOString(),
          },
          allocate,
          now
        );

        const next: PersistedDemoState = {
          ...prev,
          invoiceSeq: nextInvoiceSeq,
          kotSeq,
          orders: prev.orders.map((o) => (o.id === paidOrder.id ? paidOrder : o)),
          kots: [...prev.kots, ...newKots],
        };

        return { next, result: { nextState: next, order: paidOrder, kots: newKots } };
      });
      if (!outcome) return null;
      runCloudWrite(() =>
        syncOrderAndKotsToSupabase(outcome.nextState, outcome.order, outcome.kots)
      );
      return { order: outcome.order, kots: outcome.kots };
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
        runCloudWrite(() => syncOrdersBatchToSupabase([cancelled]));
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
        runCloudWrite(() => syncKotToSupabase(updatedKot));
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
        runCloudWrite(() => syncKotToSupabase(updatedKot));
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

  const resetDemo = useCallback(() => {
    const fresh = createInitialSeedState();
    saveState(fresh);
    setState(fresh);
    try {
      localStorage.removeItem(DIRTY_SYNC_KEY);
      channelRef.current?.postMessage({
        type: 'STATE_SYNC',
        sender: tabIdRef.current,
        state: fresh,
      });
    } catch {
      // ignore
    }
    runCloudWrite(() => pushFullStateToSupabase(fresh));
  }, [runCloudWrite]);

  return (
    <PosStoreContext.Provider
      value={{
        state,
        isOnline,
        cloudStatus,
        hardwarePrinter,
        connectUsbPrinter,
        connectBluetoothPrinter,
        connectSerialPrinter,
        disconnectHardwarePrinter,
        printJobsSilently,
        updateRestaurantName,
        updateRestaurantProfile,
        updatePricingSettings,
        updatePrinterSettings,
        addMenuItem,
        deleteMenuItem,
        clearMenu,
        loadMenuItems,
        restoreDefaultMenu,
        addTable,
        deleteTable,
        addStockVariable,
        addStockSpend,
        deleteStockSpendEntry,
        deleteStockVariable,
        saveOpenBill,
        completePosOrder,
        voidOpenBill,
        createGuestOrder,
        markGuestOrderPaid,
        cancelPendingOrder,
        advanceKotStatus,
        incrementKotReprint,
        getDerivedOrder,
        resetDemo,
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
