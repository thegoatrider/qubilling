import {
  DirectThermalPrinterManager,
  directPrinter,
  type BluetoothPrinterCandidate,
  type DirectPrintOptions,
  type DirectPrinterState,
  type DirectTransport,
  type SavedPrinterMeta,
} from './directPrinter';
import type { StructuredPrintJobData } from './escpos';
import {
  detectPrinterSpec,
  getDefaultSpecForColumns,
  getPrinterSpecById,
  type PrinterColumns,
  type PrinterDpi,
  type PrinterHardwareSpec,
  type PrinterTechnology,
} from './printerProfiles';

export type PrinterCounter = 'pos' | 'food' | 'beverage' | 'dessert';

export const PRINTER_COUNTER_OPTIONS: ReadonlyArray<{
  id: PrinterCounter;
  label: string;
  shortLabel: string;
}> = [
  { id: 'pos', label: 'POS / Bills', shortLabel: 'POS' },
  { id: 'food', label: 'Kitchen (Food)', shortLabel: 'Kitchen' },
  { id: 'beverage', label: 'Beverage / Bar', shortLabel: 'Bar' },
  { id: 'dessert', label: 'Dessert', shortLabel: 'Dessert' },
];

export interface StoredPrinterProfile {
  id: string;
  name: string;
  transport: Exclude<DirectTransport, null>;
  counters: PrinterCounter[];
  meta: SavedPrinterMeta;
  modelId?: string;
  paperWidth?: PrinterColumns;
  dpi?: PrinterDpi;
  technology?: PrinterTechnology;
}

export interface PrinterProfileView extends StoredPrinterProfile {
  connected: boolean;
  lastError: string | null;
  resolvedSpec: PrinterHardwareSpec;
}

export interface MultiPrinterSnapshot {
  profiles: PrinterProfileView[];
  supportedUsb: boolean;
  supportedBluetooth: boolean;
  supportedSerial: boolean;
  anyConnected: boolean;
  anySaved: boolean;
  lastError: string | null;
}

export interface MultiPrintResult {
  printed: boolean;
  deviceName?: string;
  printedDevices: string[];
  fallbackUsed: boolean;
  error?: string;
}

const PROFILES_STORAGE_KEY = 'qubilling_printer_profiles_v1';

function loadStoredProfiles(): StoredPrinterProfile[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PROFILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is StoredPrinterProfile =>
        Boolean(p && typeof p.id === 'string' && typeof p.name === 'string' && p.meta)
    );
  } catch {
    return [];
  }
}

function saveStoredProfiles(profiles: StoredPrinterProfile[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // ignore storage errors
  }
}

function isSameHardware(a: SavedPrinterMeta, b: SavedPrinterMeta): boolean {
  if (a.transport !== b.transport) return false;
  if (a.deviceId && b.deviceId && a.deviceId === b.deviceId) return true;
  if (a.classicAddress && b.classicAddress && a.classicAddress === b.classicAddress) return true;
  if (a.bleDeviceId && b.bleDeviceId && a.bleDeviceId === b.bleDeviceId) return true;
  if (
    a.usbVendorId !== undefined &&
    b.usbVendorId !== undefined &&
    a.usbVendorId === b.usbVendorId &&
    a.usbProductId === b.usbProductId &&
    a.deviceName === b.deviceName
  ) {
    return true;
  }
  return false;
}

export function getJobCounter(job: StructuredPrintJobData): PrinterCounter {
  if (job.type === 'kot_ticket' || job.type === 'cancelled_slip') {
    return job.station || 'food';
  }
  return 'pos';
}

type MultiListener = (snapshot: MultiPrinterSnapshot) => void;

class MultiPrinterManager {
  private profiles: StoredPrinterProfile[] = [];
  private managers = new Map<string, DirectThermalPrinterManager>();
  private states = new Map<string, DirectPrinterState>();
  private listeners = new Set<MultiListener>();
  private lastConnectError: string | null = null;

  constructor() {
    const stored = loadStoredProfiles();
    if (stored.length > 0) {
      this.profiles = stored;
      for (const profile of this.profiles) {
        this.attachManager(profile.id);
      }
    } else {
      // Migrate legacy single printer if present
      const legacyState = directPrinter.getState();
      if (legacyState.savedPrinter) {
        const legacyProfile: StoredPrinterProfile = {
          id: 'default',
          name: legacyState.savedPrinter.deviceName,
          transport: legacyState.savedPrinter.transport,
          counters: ['pos', 'food', 'beverage', 'dessert'],
          meta: legacyState.savedPrinter,
        };
        this.profiles = [legacyProfile];
        saveStoredProfiles(this.profiles);
        // Use the default directPrinter instance for storageId 'default' (no prefix)
        this.managers.set('default', directPrinter);
        this.states.set('default', legacyState);
        directPrinter.subscribe((st) => {
          this.states.set('default', st);
          this.emit();
        });
      }
    }
  }

  private attachManager(profileId: string): DirectThermalPrinterManager {
    const existing = this.managers.get(profileId);
    if (existing) return existing;

    const mgr =
      profileId === 'default'
        ? directPrinter
        : new DirectThermalPrinterManager(profileId);
    this.managers.set(profileId, mgr);
    this.states.set(profileId, mgr.getState());
    mgr.subscribe((st) => {
      this.states.set(profileId, st);
      this.emit();
    });
    return mgr;
  }

  private resolveProfileSpec(profile: StoredPrinterProfile): PrinterHardwareSpec {
    const byId = getPrinterSpecById(profile.modelId);
    const detected =
      byId ??
      detectPrinterSpec({
        deviceName: profile.name,
        transport: profile.transport,
        usbVendorId: profile.meta.usbVendorId,
      });

    const columns = profile.paperWidth ?? detected.columns;
    const technology = profile.technology ?? detected.technology;
    const dpi = profile.dpi ?? detected.dpi;
    const fallbackByCols = getDefaultSpecForColumns(columns, technology);

    return {
      ...detected,
      columns,
      paperSize: fallbackByCols.paperSize,
      paperLabel: fallbackByCols.paperLabel,
      dotsWidth: fallbackByCols.dotsWidth,
      cssWidthMm: fallbackByCols.cssWidthMm,
      printFontSizePx: fallbackByCols.printFontSizePx,
      printLineHeight: fallbackByCols.printLineHeight,
      dpi,
      technology,
    };
  }

  private buildProfileOptions(
    profile: StoredPrinterProfile,
    globalOptions: DirectPrintOptions
  ): DirectPrintOptions {
    const spec = this.resolveProfileSpec(profile);
    return {
      paperWidth: spec.columns,
      dpi: spec.dpi,
      technology: spec.technology,
      twoColorRibbon: spec.supportsTwoColorRibbon,
      feedLines: spec.feedLinesAfterPrint,
      cut: spec.supportsAutoCut ? globalOptions.cut : false,
      buzzer: spec.supportsBuzzer ? globalOptions.buzzer : false,
      kickDrawer: spec.supportsCashDrawer ? globalOptions.kickDrawer : false,
    };
  }

  public getSnapshot(): MultiPrinterSnapshot {
    const baseState = directPrinter.getState();
    const views: PrinterProfileView[] = this.profiles.map((p) => {
      const st = this.states.get(p.id);
      const resolvedSpec = this.resolveProfileSpec(p);
      return {
        ...p,
        name: st?.deviceName || p.name,
        paperWidth: resolvedSpec.columns,
        dpi: resolvedSpec.dpi,
        technology: resolvedSpec.technology,
        modelId: p.modelId || resolvedSpec.id,
        connected: Boolean(st?.connected),
        lastError: st?.lastError ?? null,
        resolvedSpec,
      };
    });

    return {
      profiles: views,
      supportedUsb: baseState.supportedUsb,
      supportedBluetooth: baseState.supportedBluetooth,
      supportedSerial: baseState.supportedSerial,
      anyConnected: views.some((v) => v.connected),
      anySaved: views.length > 0,
      lastError: this.lastConnectError || views.find((v) => v.lastError)?.lastError || null,
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  public subscribe(listener: MultiListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private defaultCountersForNewPrinter(): PrinterCounter[] {
    if (this.profiles.length === 0) {
      return ['pos', 'food', 'beverage', 'dessert'];
    }
    const hasPos = this.profiles.some((p) => p.counters.includes('pos'));
    if (!hasPos) return ['pos'];
    const hasFood = this.profiles.some((p) => p.counters.includes('food'));
    if (!hasFood) return ['food', 'beverage', 'dessert'];
    return [];
  }

  private async connectWithTempManager(
    connector: (mgr: DirectThermalPrinterManager) => Promise<boolean>
  ): Promise<PrinterProfileView | null> {
    this.lastConnectError = null;
    const tempId = `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const tempMgr = new DirectThermalPrinterManager(tempId, { skipAutoReconnect: true });
    const ok = await connector(tempMgr);
    const st = tempMgr.getState();

    if (!ok || !st.savedPrinter) {
      if (st.lastError) {
        this.lastConnectError = st.lastError;
      }
      this.emit();
      return null;
    }

    // Check if this hardware printer is already registered
    const duplicate = this.profiles.find((p) => isSameHardware(p.meta, st.savedPrinter!));
    if (duplicate) {
      // Replace duplicate's manager with the newly connected one
      const oldMgr = this.managers.get(duplicate.id);
      if (oldMgr && oldMgr !== directPrinter) {
        await oldMgr.disconnect(false).catch(() => undefined);
      }
      duplicate.name = st.deviceName || st.savedPrinter.deviceName;
      duplicate.transport = st.savedPrinter.transport;
      duplicate.meta = st.savedPrinter;
      this.profiles = this.profiles.map((p) => (p.id === duplicate.id ? duplicate : p));
      // Keep tempId as the manager key under duplicate.id? Better: swap id to tempId so storage matches
      const updatedProfiles = this.profiles.map((p) =>
        p.id === duplicate.id ? { ...p, id: tempId } : p
      );
      this.profiles = updatedProfiles;
      this.managers.delete(duplicate.id);
      this.states.delete(duplicate.id);
      this.managers.set(tempId, tempMgr);
      this.states.set(tempId, st);
      tempMgr.subscribe((nextSt) => {
        this.states.set(tempId, nextSt);
        this.emit();
      });
      saveStoredProfiles(this.profiles);
      this.emit();
      return this.getSnapshot().profiles.find((p) => p.id === tempId) ?? null;
    }

    const detectedSpec = detectPrinterSpec({
      deviceName: st.deviceName || st.savedPrinter.deviceName,
      transport: st.savedPrinter.transport,
      usbVendorId: st.savedPrinter.usbVendorId,
    });

    const newProfile: StoredPrinterProfile = {
      id: tempId,
      name: st.deviceName || st.savedPrinter.deviceName,
      transport: st.savedPrinter.transport,
      counters: this.defaultCountersForNewPrinter(),
      meta: st.savedPrinter,
      modelId: detectedSpec.id,
      paperWidth: detectedSpec.columns,
      dpi: detectedSpec.dpi,
      technology: detectedSpec.technology,
    };

    this.profiles = [...this.profiles, newProfile];
    this.managers.set(tempId, tempMgr);
    this.states.set(tempId, st);
    tempMgr.subscribe((nextSt) => {
      this.states.set(tempId, nextSt);
      this.emit();
    });
    saveStoredProfiles(this.profiles);
    this.emit();
    return this.getSnapshot().profiles.find((p) => p.id === tempId) ?? null;
  }

  public async connectUsb(): Promise<PrinterProfileView | null> {
    return this.connectWithTempManager((mgr) => mgr.connectUsb());
  }

  public async connectBluetooth(): Promise<PrinterProfileView | null> {
    return this.connectWithTempManager((mgr) => mgr.connectBluetooth());
  }

  public async connectPrinterCandidate(
    candidate: BluetoothPrinterCandidate
  ): Promise<PrinterProfileView | null> {
    return this.connectWithTempManager((mgr) => mgr.connectPrinterCandidate(candidate));
  }

  public async connectSerial(baudRate = 9600): Promise<PrinterProfileView | null> {
    return this.connectWithTempManager((mgr) => mgr.connectSerial(baudRate));
  }

  public setProfileSpec(
    profileId: string,
    patch: {
      modelId?: string;
      paperWidth?: PrinterColumns;
      dpi?: PrinterDpi;
      technology?: PrinterTechnology;
    }
  ): void {
    this.profiles = this.profiles.map((p) => {
      if (p.id !== profileId) return p;
      const specFromModel = patch.modelId ? getPrinterSpecById(patch.modelId) : null;
      if (specFromModel) {
        return {
          ...p,
          modelId: specFromModel.id,
          paperWidth: specFromModel.columns,
          dpi: specFromModel.dpi,
          technology: specFromModel.technology,
        };
      }
      return {
        ...p,
        ...patch,
      };
    });
    saveStoredProfiles(this.profiles);
    this.emit();
  }

  public setProfileCounters(profileId: string, counters: PrinterCounter[]): void {
    this.profiles = this.profiles.map((p) =>
      p.id === profileId ? { ...p, counters: Array.from(new Set(counters)) } : p
    );
    saveStoredProfiles(this.profiles);
    this.emit();
  }

  public toggleProfileCounter(profileId: string, counter: PrinterCounter): void {
    const target = this.profiles.find((p) => p.id === profileId);
    if (!target) return;
    const has = target.counters.includes(counter);
    const next = has
      ? target.counters.filter((c) => c !== counter)
      : [...target.counters, counter];
    this.setProfileCounters(profileId, next);
  }

  public async reconnectProfile(profileId: string): Promise<boolean> {
    const mgr = this.managers.get(profileId);
    if (!mgr) return false;
    return mgr.tryAutoReconnect();
  }

  public async disconnectProfile(profileId: string): Promise<void> {
    const mgr = this.managers.get(profileId);
    if (mgr) {
      await mgr.disconnect(false);
    }
    this.emit();
  }

  public async removeProfile(profileId: string): Promise<void> {
    const mgr = this.managers.get(profileId);
    if (mgr) {
      await mgr.disconnect(true);
    }
    this.managers.delete(profileId);
    this.states.delete(profileId);
    this.profiles = this.profiles.filter((p) => p.id !== profileId);
    this.lastConnectError = null;
    saveStoredProfiles(this.profiles);
    this.emit();
  }

  public async printTestSlip(
    profileId: string,
    job: StructuredPrintJobData,
    options: DirectPrintOptions
  ): Promise<MultiPrintResult> {
    const mgr = this.managers.get(profileId);
    const profile = this.profiles.find((p) => p.id === profileId);
    if (!mgr || !profile) {
      return {
        printed: false,
        printedDevices: [],
        fallbackUsed: false,
        error: 'Printer not found',
      };
    }
    const profileOptions = this.buildProfileOptions(profile, options);
    const res = await mgr.printJobs([job], profileOptions);
    return {
      printed: res.printed,
      deviceName: res.deviceName,
      printedDevices: res.printed && res.deviceName ? [res.deviceName] : [],
      fallbackUsed: false,
      error: res.error,
    };
  }

  private resolveTargetProfiles(counter: PrinterCounter): {
    primary: StoredPrinterProfile[];
    fallback: StoredPrinterProfile[];
  } {
    const assigned = this.profiles.filter((p) => p.counters.includes(counter));
    const posProfiles = this.profiles.filter((p) => p.counters.includes('pos'));
    const anyProfiles = this.profiles;

    const fallback =
      posProfiles.length > 0
        ? posProfiles.filter((p) => !assigned.some((a) => a.id === p.id))
        : anyProfiles.filter((p) => !assigned.some((a) => a.id === p.id));

    return { primary: assigned, fallback };
  }

  public async printJobsToCounters(
    jobs: StructuredPrintJobData[],
    options: DirectPrintOptions
  ): Promise<MultiPrintResult> {
    if (jobs.length === 0 || this.profiles.length === 0) {
      return { printed: false, printedDevices: [], fallbackUsed: false };
    }

    const printedDevices: string[] = [];
    let fallbackUsed = false;
    let lastError: string | undefined;
    let anyPrinted = false;

    for (const job of jobs) {
      const counter = getJobCounter(job);
      const { primary, fallback } = this.resolveTargetProfiles(counter);

      let jobPrinted = false;

      // Try assigned counter printer(s) first
      for (const profile of primary) {
        const mgr = this.managers.get(profile.id);
        if (!mgr) continue;
        const profileOptions = this.buildProfileOptions(profile, options);
        const res = await mgr.printJobs([job], profileOptions);
        if (res.printed) {
          jobPrinted = true;
          anyPrinted = true;
          if (res.deviceName && !printedDevices.includes(res.deviceName)) {
            printedDevices.push(res.deviceName);
          }
          break;
        } else if (res.error) {
          lastError = res.error;
        }
      }

      // Fallback to default/POS printer (or any available printer) if primary wasn't assigned or failed
      if (!jobPrinted && fallback.length > 0) {
        for (const profile of fallback) {
          const mgr = this.managers.get(profile.id);
          if (!mgr) continue;
          const profileOptions = this.buildProfileOptions(profile, options);
          const res = await mgr.printJobs([job], profileOptions);
          if (res.printed) {
            jobPrinted = true;
            anyPrinted = true;
            fallbackUsed = true;
            if (res.deviceName && !printedDevices.includes(res.deviceName)) {
              printedDevices.push(res.deviceName);
            }
            break;
          } else if (res.error) {
            lastError = res.error;
          }
        }
      }
    }

    return {
      printed: anyPrinted,
      deviceName: printedDevices.join(', ') || undefined,
      printedDevices,
      fallbackUsed,
      error: anyPrinted ? undefined : lastError,
    };
  }
}

export const multiPrinter = new MultiPrinterManager();
