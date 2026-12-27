/**
 * Direct Chrome WebUSB + Web Bluetooth + WebSerial Silent Thermal Printer Driver
 * Zero dialog boxes: streams raw thermal printer bytes directly to a USB or Bluetooth printer.
 */

import { Capacitor, registerPlugin } from '@capacitor/core';
import { BleClient } from '@capacitor-community/bluetooth-le';
import { buildEscPosBytes, type StructuredPrintJobData } from './escpos';
import type { PrinterColumns, PrinterDpi, PrinterTechnology } from './printerProfiles';

// Minimal WebUSB, Web Bluetooth & WebSerial types (strict-TS safe)
interface WebUsbEndpoint {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
}

interface WebUsbAlternate {
  interfaceClass: number;
  endpoints: WebUsbEndpoint[];
}

interface WebUsbInterface {
  interfaceNumber: number;
  alternate: WebUsbAlternate;
  alternates: WebUsbAlternate[];
}

interface WebUsbConfiguration {
  configurationValue: number;
  interfaces: WebUsbInterface[];
}

interface WebUsbDevice {
  vendorId: number;
  productId: number;
  productName?: string;
  manufacturerName?: string;
  opened: boolean;
  configuration: WebUsbConfiguration | null;
  configurations: WebUsbConfiguration[];
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  releaseInterface(interfaceNumber: number): Promise<void>;
  transferOut(endpointNumber: number, data: BufferSource): Promise<{ status: string }>;
}

interface WebUsbNavigator {
  getDevices(): Promise<WebUsbDevice[]>;
  requestDevice(options: { filters: Array<Record<string, number>> }): Promise<WebUsbDevice>;
  addEventListener(type: 'connect' | 'disconnect', listener: (ev: { device: WebUsbDevice }) => void): void;
}

interface WebBluetoothCharacteristic {
  uuid: string;
  properties: {
    write?: boolean;
    writeWithoutResponse?: boolean;
  };
  writeValue(value: BufferSource): Promise<void>;
  writeValueWithoutResponse?(value: BufferSource): Promise<void>;
}

interface WebBluetoothService {
  uuid: string;
  getCharacteristics(): Promise<WebBluetoothCharacteristic[]>;
}

interface WebBluetoothGattServer {
  connected: boolean;
  connect(): Promise<WebBluetoothGattServer>;
  disconnect(): void;
  getPrimaryServices(): Promise<WebBluetoothService[]>;
}

interface WebBluetoothDevice {
  id: string;
  name?: string;
  gatt?: WebBluetoothGattServer;
  addEventListener(type: 'gattserverdisconnected', listener: () => void): void;
}

interface WebBluetoothNavigator {
  getDevices?: () => Promise<WebBluetoothDevice[]>;
  requestDevice(options: {
    acceptAllDevices?: boolean;
    optionalServices?: string[];
  }): Promise<WebBluetoothDevice>;
}

interface WebSerialPort {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
}

interface WebSerialNavigator {
  getPorts(): Promise<WebSerialPort[]>;
  requestPort(): Promise<WebSerialPort>;
  addEventListener(type: 'connect' | 'disconnect', listener: (ev: { target: WebSerialPort }) => void): void;
}

// Common GATT service UUIDs used by 2-inch and 80mm Bluetooth thermal printers
const BLE_THERMAL_PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000af30-0000-1000-8000-00805f9b34fb',
  'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
];

const LAST_BLE_DEVICE_ID_KEY = 'qubilling_last_ble_printer_id_v1';
const LAST_PRINTER_META_KEY = 'qubilling_last_printer_meta_v1';
const BLE_KEEPALIVE_INTERVAL_MS = 25_000;
const BLE_CHUNK_SIZE = 20;
const BLE_CHUNK_DELAY_MS = 50;
const CLASSIC_CHUNK_SIZE = 512;
const CLASSIC_CHUNK_DELAY_MS = 10;
const BLE_POST_WRITE_DELAY_MS = 300;
const BLE_RECONNECT_INITIAL_DELAY_MS = 600;
const BLE_RECONNECT_DELAYS_MS = [500, 1200, 2500];
const SPP_UUID = '00001101-0000-1000-8000-00805f9b34fb';

export interface SavedPrinterMeta {
  transport: Exclude<DirectTransport, null>;
  deviceName: string;
  deviceId?: string;
  bleDeviceId?: string;
  classicAddress?: string;
  usbVendorId?: number;
  usbProductId?: number;
}

export interface BluetoothPrinterCandidate {
  id: string;
  name: string;
  transport: 'classic' | 'ble';
  rssi?: number;
}

function getPrinterMetaStorageKey(storageId?: string): string {
  return storageId ? `${LAST_PRINTER_META_KEY}_${storageId}` : LAST_PRINTER_META_KEY;
}

function getBleIdStorageKey(storageId?: string): string {
  return storageId ? `${LAST_BLE_DEVICE_ID_KEY}_${storageId}` : LAST_BLE_DEVICE_ID_KEY;
}

function loadSavedPrinterMeta(storageId?: string): SavedPrinterMeta | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(getPrinterMetaStorageKey(storageId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedPrinterMeta>;
    if (
      parsed &&
      (parsed.transport === 'usb' ||
        parsed.transport === 'bluetooth' ||
        parsed.transport === 'ble' ||
        parsed.transport === 'classic' ||
        parsed.transport === 'serial') &&
      typeof parsed.deviceName === 'string' &&
      parsed.deviceName.trim().length > 0
    ) {
      return parsed as SavedPrinterMeta;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function savePrinterMeta(meta: SavedPrinterMeta, storageId?: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getPrinterMetaStorageKey(storageId), JSON.stringify(meta));
    const bleId = meta.bleDeviceId || meta.deviceId;
    if ((meta.transport === 'bluetooth' || meta.transport === 'ble') && bleId) {
      localStorage.setItem(getBleIdStorageKey(storageId), bleId);
    }
  } catch {
    // ignore storage errors
  }
}

function clearSavedPrinterMeta(storageId?: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(getPrinterMetaStorageKey(storageId));
    localStorage.removeItem(getBleIdStorageKey(storageId));
  } catch {
    // ignore storage errors
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type DirectTransport = 'usb' | 'bluetooth' | 'ble' | 'classic' | 'serial' | null;

export interface DirectPrinterState {
  supportedUsb: boolean;
  supportedBluetooth: boolean;
  supportedSerial: boolean;
  connected: boolean;
  transport: DirectTransport;
  deviceName: string | null;
  savedPrinter: SavedPrinterMeta | null;
  lastError: string | null;
}

export interface DirectPrintOptions {
  paperWidth: PrinterColumns;
  dpi?: PrinterDpi;
  technology?: PrinterTechnology;
  twoColorRibbon?: boolean;
  feedLines?: number;
  cut?: boolean;
  buzzer?: boolean;
  kickDrawer?: boolean;
}

type Listener = (state: DirectPrinterState) => void;

function getUsb(): WebUsbNavigator | null {
  if (typeof navigator === 'undefined') return null;
  return ((navigator as unknown as { usb?: WebUsbNavigator }).usb) || null;
}

function getBluetooth(): WebBluetoothNavigator | null {
  if (typeof navigator === 'undefined') return null;
  return ((navigator as unknown as { bluetooth?: WebBluetoothNavigator }).bluetooth) || null;
}

function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

interface BluetoothClassicDevice {
  name: string;
  address: string;
}

interface BluetoothClassicPlugin {
  isEnabled(): Promise<{ enabled: boolean }>;
  getBondedDevices(): Promise<{ devices: BluetoothClassicDevice[] }>;
  connect(options: { address: string }): Promise<{ connected: boolean; address: string; name: string }>;
  write(options: { data: string }): Promise<void>;
  disconnect(): Promise<void>;
  addListener(
    eventName: 'disconnected',
    listenerFunc: (data: { address: string }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const BluetoothClassic = registerPlugin<BluetoothClassicPlugin>('BluetoothClassic');

function bufferSourceToBase64(value: BufferSource): string {
  const bytes =
    value instanceof Uint8Array
      ? value
      : ArrayBuffer.isView(value)
      ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
      : new Uint8Array(value);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function createNativeClassicDeviceAdapter(address: string, name?: string): WebBluetoothDevice {
  let isConnected = false;
  const disconnectListeners = new Set<() => void>();
  let listenerHandle: { remove: () => Promise<void> } | null = null;

  const gatt: WebBluetoothGattServer = {
    get connected() {
      return isConnected;
    },
    async connect() {
      if (!listenerHandle) {
        listenerHandle = await BluetoothClassic.addListener('disconnected', (ev) => {
          if (ev?.address && ev.address.toUpperCase() !== address.toUpperCase()) return;
          isConnected = false;
          for (const listener of disconnectListeners) {
            listener();
          }
        });
      }
      await BluetoothClassic.connect({ address });
      isConnected = true;
      return gatt;
    },
    disconnect() {
      isConnected = false;
      if (listenerHandle) {
        void listenerHandle.remove().catch(() => undefined);
        listenerHandle = null;
      }
      void BluetoothClassic.disconnect().catch(() => undefined);
    },
    async getPrimaryServices() {
      return [
        {
          uuid: SPP_UUID,
          async getCharacteristics() {
            return [
              {
                uuid: SPP_UUID,
                properties: {
                  write: true,
                  writeWithoutResponse: false,
                },
                async writeValue(value: BufferSource) {
                  await BluetoothClassic.write({ data: bufferSourceToBase64(value) });
                },
              },
            ];
          },
        },
      ];
    },
  };

  return {
    id: address,
    name,
    gatt,
    addEventListener(type: 'gattserverdisconnected', listener: () => void) {
      if (type === 'gattserverdisconnected') {
        disconnectListeners.add(listener);
      }
    },
  };
}

let nativeBleInitPromise: Promise<void> | null = null;

async function ensureNativeBleInitialized(): Promise<void> {
  if (!nativeBleInitPromise) {
    nativeBleInitPromise = BleClient.initialize().catch((err) => {
      nativeBleInitPromise = null;
      throw err;
    });
  }
  return nativeBleInitPromise;
}

function toDataView(value: BufferSource): DataView {
  if (value instanceof DataView) return value;
  if (ArrayBuffer.isView(value)) {
    return new DataView(value.buffer, value.byteOffset, value.byteLength);
  }
  return new DataView(value);
}

function createNativeBleDeviceAdapter(deviceId: string, name?: string): WebBluetoothDevice {
  let isConnected = false;
  const disconnectListeners = new Set<() => void>();

  const gatt: WebBluetoothGattServer = {
    get connected() {
      return isConnected;
    },
    async connect() {
      await ensureNativeBleInitialized();
      await BleClient.connect(deviceId, () => {
        isConnected = false;
        for (const listener of disconnectListeners) {
          listener();
        }
      });
      isConnected = true;
      return gatt;
    },
    disconnect() {
      isConnected = false;
      void BleClient.disconnect(deviceId).catch(() => undefined);
    },
    async getPrimaryServices() {
      const services = await BleClient.getServices(deviceId);
      return services.map((svc): WebBluetoothService => ({
        uuid: svc.uuid,
        async getCharacteristics() {
          return svc.characteristics.map((ch): WebBluetoothCharacteristic => ({
            uuid: ch.uuid,
            properties: {
              write: ch.properties.write,
              writeWithoutResponse: ch.properties.writeWithoutResponse,
            },
            async writeValue(value: BufferSource) {
              await BleClient.write(deviceId, svc.uuid, ch.uuid, toDataView(value));
            },
            async writeValueWithoutResponse(value: BufferSource) {
              await BleClient.writeWithoutResponse(deviceId, svc.uuid, ch.uuid, toDataView(value));
            },
          }));
        },
      }));
    },
  };

  return {
    id: deviceId,
    name,
    gatt,
    addEventListener(type: 'gattserverdisconnected', listener: () => void) {
      if (type === 'gattserverdisconnected') {
        disconnectListeners.add(listener);
      }
    },
  };
}

function getSerial(): WebSerialNavigator | null {
  if (typeof navigator === 'undefined') return null;
  return ((navigator as unknown as { serial?: WebSerialNavigator }).serial) || null;
}

export class DirectThermalPrinterManager {
  private readonly storageId?: string;
  private readonly skipAutoReconnect: boolean;
  private usbDevice: WebUsbDevice | null = null;
  private usbInterfaceNumber = 0;
  private usbOutEndpoint = 1;

  private bleDevice: WebBluetoothDevice | null = null;
  private bleWriteChar: WebBluetoothCharacteristic | null = null;
  private blePreferredServiceUuid: string | null = null;
  private blePreferredCharUuid: string | null = null;
  private bleListenerAttached = new WeakSet<WebBluetoothDevice>();
  private bleReconnectPromise: Promise<boolean> | null = null;
  private bleReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private bleKeepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private autoReconnectPromise: Promise<boolean> | null = null;
  private manualDisconnect = false;

  private serialPort: WebSerialPort | null = null;
  private serialOpened = false;
  private serialBaudRate = 9600;

  private writeQueue: Promise<void> = Promise.resolve();
  private activeWrites = 0;
  private listeners = new Set<Listener>();

  private state: DirectPrinterState;

  constructor(storageId?: string, options?: { skipAutoReconnect?: boolean }) {
    this.storageId = storageId;
    this.skipAutoReconnect = Boolean(options?.skipAutoReconnect);
    const saved = loadSavedPrinterMeta(storageId);
    this.state = {
      supportedUsb: Boolean(getUsb()),
      supportedBluetooth: isNativePlatform() || Boolean(getBluetooth()),
      supportedSerial: Boolean(getSerial()),
      connected: false,
      transport: saved?.transport ?? null,
      deviceName: saved?.deviceName ?? null,
      savedPrinter: saved,
      lastError: null,
    };
    const usb = getUsb();
    if (usb) {
      usb.addEventListener('connect', () => {
        if (!this.manualDisconnect && !this.state.connected) {
          void this.tryAutoReconnect(this.serialBaudRate);
        }
      });
      usb.addEventListener('disconnect', (ev) => {
        if (this.usbDevice && ev.device === this.usbDevice) {
          this.usbDevice = null;
          this.updateState({
            connected: false,
            lastError: 'USB printer disconnected — will reconnect when plugged back in',
          });
        }
      });
    }

    const serial = getSerial();
    if (serial) {
      serial.addEventListener('connect', () => {
        if (!this.manualDisconnect && !this.state.connected) {
          void this.tryAutoReconnect(this.serialBaudRate);
        }
      });
      serial.addEventListener('disconnect', (ev) => {
        if (this.serialPort && ev.target === this.serialPort) {
          this.serialPort = null;
          this.serialOpened = false;
          this.updateState({
            connected: false,
            lastError: 'Serial printer disconnected — will reconnect on next print',
          });
        }
      });
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible' || this.manualDisconnect) return;
        if (this.bleDevice && !this.bleDevice.gatt?.connected) {
          void this.reconnectBle();
        } else if (!this.state.connected && this.state.savedPrinter) {
          void this.tryAutoReconnect(this.serialBaudRate);
        }
      });
    }

    // Attempt silent auto-reconnect to any previously authorized USB/Serial/BLE printer on page load
    if (!this.skipAutoReconnect && (!this.storageId || saved !== null)) {
      void this.tryAutoReconnect();
    }
  }

  private emit() {
    const snapshot = { ...this.state };
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private updateState(patch: Partial<DirectPrinterState>) {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  public getState(): DirectPrinterState {
    return { ...this.state };
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async openUsbDevice(device: WebUsbDevice): Promise<void> {
    if (!device.opened) {
      await device.open();
    }
    if (!device.configuration) {
      const cfgVal = device.configurations[0]?.configurationValue ?? 1;
      await device.selectConfiguration(cfgVal);
    }

    const interfaces = device.configuration?.interfaces || [];
    let chosenInterface: WebUsbInterface | null = null;
    let chosenEndpoint: WebUsbEndpoint | null = null;

    for (const iface of interfaces) {
      const alt = iface.alternate || iface.alternates[0];
      if (!alt) continue;
      const outEp =
        alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk') ||
        alt.endpoints.find((e) => e.direction === 'out');
      if (outEp) {
        if (alt.interfaceClass === 7) {
          chosenInterface = iface;
          chosenEndpoint = outEp;
          break;
        }
        if (!chosenInterface) {
          chosenInterface = iface;
          chosenEndpoint = outEp;
        }
      }
    }

    if (!chosenInterface || !chosenEndpoint) {
      throw new Error('No printable USB endpoint found on this device.');
    }

    await device.claimInterface(chosenInterface.interfaceNumber);
    this.usbDevice = device;
    this.usbInterfaceNumber = chosenInterface.interfaceNumber;
    this.usbOutEndpoint = chosenEndpoint.endpointNumber;

    const label =
      [device.manufacturerName, device.productName].filter(Boolean).join(' ').trim() ||
      `USB Printer (${device.vendorId.toString(16)}:${device.productId.toString(16)})`;

    const savedMeta: SavedPrinterMeta = {
      transport: 'usb',
      deviceName: label,
      usbVendorId: device.vendorId,
      usbProductId: device.productId,
    };
    savePrinterMeta(savedMeta, this.storageId);

    this.updateState({
      connected: true,
      transport: 'usb',
      deviceName: label,
      savedPrinter: savedMeta,
      lastError: null,
    });
  }

  private async openSerialPort(port: WebSerialPort, baudRate: number): Promise<void> {
    if (!port.writable) {
      await port.open({ baudRate });
    }
    this.serialPort = port;
    this.serialOpened = true;
    this.serialBaudRate = baudRate;

    const info = port.getInfo?.();
    const label =
      info?.usbVendorId && info?.usbProductId
        ? `Thermal Printer (${info.usbVendorId.toString(16)}:${info.usbProductId.toString(16)})`
        : 'Thermal Printer (COM)';

    const savedMeta: SavedPrinterMeta = {
      transport: 'serial',
      deviceName: label,
      usbVendorId: info?.usbVendorId,
      usbProductId: info?.usbProductId,
    };
    savePrinterMeta(savedMeta, this.storageId);

    this.updateState({
      connected: true,
      transport: 'serial',
      deviceName: label,
      savedPrinter: savedMeta,
      lastError: null,
    });
  }

  private stopBleTimers() {
    if (this.bleReconnectTimer) {
      clearTimeout(this.bleReconnectTimer);
      this.bleReconnectTimer = null;
    }
    if (this.bleKeepAliveTimer) {
      clearInterval(this.bleKeepAliveTimer);
      this.bleKeepAliveTimer = null;
    }
  }

  private async sendBleProbe(): Promise<void> {
    if (!this.bleDevice?.gatt?.connected || !this.bleWriteChar) {
      throw new Error('Bluetooth printer is not connected.');
    }
    // Use a harmless NUL byte (0x00) instead of ESC @ (0x1B 0x40) so idle keep-alive
    // never resets printer firmware state or triggers sleep/disconnect cycles.
    const probe = new Uint8Array([0x00]);
    const writeChar = this.bleWriteChar;
    if (writeChar.properties.writeWithoutResponse && writeChar.writeValueWithoutResponse) {
      await writeChar.writeValueWithoutResponse(probe);
    } else {
      await writeChar.writeValue(probe);
    }
  }

  private startBleKeepAlive() {
    if (this.bleKeepAliveTimer) {
      clearInterval(this.bleKeepAliveTimer);
    }
    this.bleKeepAliveTimer = setInterval(() => {
      if (this.manualDisconnect || !this.bleDevice) {
        this.stopBleTimers();
        return;
      }
      const isTabVisible =
        typeof document === 'undefined' || document.visibilityState === 'visible';
      if (!isTabVisible) return;

      if (!this.bleDevice.gatt?.connected || !this.bleWriteChar) {
        void this.reconnectBle();
        return;
      }

      if (this.state.connected && this.activeWrites === 0 && !this.bleReconnectPromise) {
        const keepAliveTask = async () => {
          if (
            this.manualDisconnect ||
            !this.bleDevice?.gatt?.connected ||
            !this.bleWriteChar ||
            this.bleReconnectPromise
          ) {
            return;
          }
          try {
            await this.sendBleProbe();
          } catch {
            if (
              !this.manualDisconnect &&
              this.bleDevice &&
              !this.bleDevice.gatt?.connected
            ) {
              await this.reconnectBle(true);
            }
          }
        };
        this.activeWrites++;
        const chained = this.writeQueue
          .then(keepAliveTask)
          .finally(() => {
            this.activeWrites--;
          });
        this.writeQueue = chained.catch(() => undefined);
      }
    }, BLE_KEEPALIVE_INTERVAL_MS);
  }

  private async discoverBleWritableChar(
    server: WebBluetoothGattServer
  ): Promise<{ serviceUuid: string; char: WebBluetoothCharacteristic }> {
    const services = await server.getPrimaryServices();
    const priorityIndex = (uuid: string) => {
      const lower = uuid.toLowerCase();
      if (this.blePreferredServiceUuid && lower === this.blePreferredServiceUuid.toLowerCase()) {
        return -1;
      }
      const idx = BLE_THERMAL_PRINTER_SERVICES.indexOf(lower);
      return idx === -1 ? BLE_THERMAL_PRINTER_SERVICES.length : idx;
    };

    const sortedServices = [...services].sort(
      (a, b) => priorityIndex(a.uuid) - priorityIndex(b.uuid)
    );

    for (const service of sortedServices) {
      try {
        const chars = await service.getCharacteristics();
        const preferred = this.blePreferredCharUuid
          ? chars.find((c) => c.uuid.toLowerCase() === this.blePreferredCharUuid!.toLowerCase())
          : undefined;
        const candidate =
          preferred ||
          chars.find((c) => c.properties.writeWithoutResponse) ||
          chars.find((c) => c.properties.write);
        if (candidate) {
          return { serviceUuid: service.uuid, char: candidate };
        }
      } catch {
        // Skip unreadable services
      }
    }

    throw new Error('No printable Bluetooth channel found on this device.');
  }

  private attachBleDisconnectListener(device: WebBluetoothDevice) {
    if (this.bleListenerAttached.has(device)) return;
    this.bleListenerAttached.add(device);
    device.addEventListener('gattserverdisconnected', () => {
      if (this.manualDisconnect || this.bleDevice !== device) return;
      this.bleWriteChar = null;
      this.updateState({
        connected: false,
        lastError: 'Bluetooth printer disconnected — reconnecting...',
      });
      this.scheduleBleReconnect();
    });
  }

  private isAnyBluetoothTransport(transport: DirectTransport = this.state.transport): boolean {
    return transport === 'bluetooth' || transport === 'ble' || transport === 'classic';
  }

  private async openBleDevice(
    device: WebBluetoothDevice,
    btTransport: 'bluetooth' | 'ble' | 'classic' = isNativePlatform() ? 'ble' : 'bluetooth'
  ): Promise<void> {
    if (!device.gatt) {
      throw new Error('Selected Bluetooth device does not support direct printing.');
    }

    this.bleDevice = device;
    this.attachBleDisconnectListener(device);

    const server = device.gatt.connected ? device.gatt : await device.gatt.connect();
    const { serviceUuid, char } = await this.discoverBleWritableChar(server);

    this.bleWriteChar = char;
    this.blePreferredServiceUuid = serviceUuid;
    this.blePreferredCharUuid = char.uuid;

    const label =
      device.name ||
      (btTransport === 'classic' ? 'Classic Bluetooth Printer' : 'Bluetooth Thermal Printer');
    const savedMeta: SavedPrinterMeta = {
      transport: btTransport,
      deviceName: label,
      deviceId: device.id,
      ...(btTransport === 'classic' ? { classicAddress: device.id } : { bleDeviceId: device.id }),
    };
    savePrinterMeta(savedMeta, this.storageId);

    this.updateState({
      connected: true,
      transport: btTransport,
      deviceName: label,
      savedPrinter: savedMeta,
      lastError: null,
    });
    this.startBleKeepAlive();
  }

  private async reconnectBle(force = false): Promise<boolean> {
    if (this.manualDisconnect || !this.bleDevice) return false;
    if (this.bleReconnectPromise) return this.bleReconnectPromise;
    if (!force && this.bleDevice.gatt?.connected && this.bleWriteChar) return true;

    const btTransport: 'bluetooth' | 'ble' | 'classic' =
      this.state.transport === 'classic'
        ? 'classic'
        : this.state.transport === 'ble'
        ? 'ble'
        : isNativePlatform()
        ? 'ble'
        : 'bluetooth';

    this.bleReconnectPromise = (async () => {
      const device = this.bleDevice;
      if (!device || this.manualDisconnect) return false;

      if (force) {
        this.bleWriteChar = null;
        try {
          if (device.gatt?.connected) {
            device.gatt.disconnect();
          }
        } catch {
          // ignore
        }
      }

      for (let attempt = 0; attempt < BLE_RECONNECT_DELAYS_MS.length; attempt++) {
        if (this.manualDisconnect || this.bleDevice !== device) return false;
        try {
          await this.openBleDevice(device, btTransport);
          return true;
        } catch {
          if (attempt < BLE_RECONNECT_DELAYS_MS.length - 1) {
            await delay(BLE_RECONNECT_DELAYS_MS[attempt]);
          }
        }
      }

      if (!this.manualDisconnect && this.bleDevice === device) {
        this.updateState({
          connected: false,
          transport: btTransport,
          deviceName: device.name || 'Bluetooth Thermal Printer',
          lastError: 'Bluetooth printer out of range or powered off. Will retry on next print.',
        });
      }
      return false;
    })().finally(() => {
      this.bleReconnectPromise = null;
    });

    return this.bleReconnectPromise;
  }

  private scheduleBleReconnect() {
    if (this.bleReconnectPromise || this.bleReconnectTimer || this.manualDisconnect || !this.bleDevice) return;
    this.bleReconnectTimer = setTimeout(() => {
      this.bleReconnectTimer = null;
      void this.reconnectBle();
    }, BLE_RECONNECT_INITIAL_DELAY_MS);
  }

  private async tryUsbAutoReconnect(savedMeta: SavedPrinterMeta | null): Promise<boolean> {
    const usb = getUsb();
    if (!usb) return false;
    try {
      const devices = await usb.getDevices();
      if (devices.length === 0) return false;
      const target =
        (savedMeta?.transport === 'usb' &&
          savedMeta.usbVendorId !== undefined &&
          devices.find(
            (d) =>
              d.vendorId === savedMeta.usbVendorId &&
              d.productId === savedMeta.usbProductId
          )) ||
        devices[0];
      await this.openUsbDevice(target);
      return true;
    } catch {
      return false;
    }
  }

  private async trySerialAutoReconnect(
    baudRate: number,
    savedMeta: SavedPrinterMeta | null
  ): Promise<boolean> {
    const serial = getSerial();
    if (!serial) return false;
    try {
      const ports = await serial.getPorts();
      if (ports.length === 0) return false;
      const target =
        (savedMeta?.transport === 'serial' &&
          savedMeta.usbVendorId !== undefined &&
          ports.find((p) => {
            const info = p.getInfo?.();
            return (
              info?.usbVendorId === savedMeta.usbVendorId &&
              info?.usbProductId === savedMeta.usbProductId
            );
          })) ||
        ports[0];
      await this.openSerialPort(target, baudRate);
      return true;
    } catch {
      return false;
    }
  }

  private async tryClassicAutoReconnect(savedMeta: SavedPrinterMeta | null): Promise<boolean> {
    if (!isNativePlatform()) return false;
    if (savedMeta?.transport !== 'classic') return false;
    const address = savedMeta.deviceId || savedMeta.classicAddress;
    if (!address) return false;
    try {
      const target = createNativeClassicDeviceAdapter(
        address,
        savedMeta.deviceName || 'Classic Bluetooth Printer'
      );
      this.bleDevice = target;
      this.attachBleDisconnectListener(target);
      this.updateState({
        connected: false,
        transport: 'classic',
        deviceName: target.name || savedMeta.deviceName || 'Classic Bluetooth Printer',
        lastError: null,
      });
      await this.openBleDevice(target, 'classic');
      return true;
    } catch {
      return false;
    }
  }

  private async tryBleAutoReconnect(savedMeta: SavedPrinterMeta | null): Promise<boolean> {
    if (savedMeta?.transport === 'classic') return false;
    let lastId: string | null = savedMeta?.bleDeviceId ?? savedMeta?.deviceId ?? null;
    if (!lastId) {
      try {
        lastId = localStorage.getItem(getBleIdStorageKey(this.storageId));
      } catch {
        // ignore
      }
    }

    if (isNativePlatform()) {
      if (!lastId) return false;
      try {
        await ensureNativeBleInitialized();
        const target = createNativeBleDeviceAdapter(
          lastId,
          savedMeta?.deviceName || 'Bluetooth Thermal Printer'
        );

        // Retain BLE device reference even if initial GATT connect fails (e.g. printer sleeping)
        this.bleDevice = target;
        this.attachBleDisconnectListener(target);
        this.updateState({
          connected: false,
          transport: 'ble',
          deviceName: target.name || savedMeta?.deviceName || 'Bluetooth Thermal Printer',
          lastError: null,
        });

        await this.openBleDevice(target, 'ble');
        return true;
      } catch {
        return false;
      }
    }

    const bt = getBluetooth();
    if (!bt?.getDevices) return false;
    try {
      const devices = await bt.getDevices();
      if (devices.length === 0) return false;
      const target = (lastId && devices.find((d) => d.id === lastId)) || devices[0];

      // Retain BLE device reference even if initial GATT connect fails (e.g. printer sleeping)
      this.bleDevice = target;
      this.attachBleDisconnectListener(target);
      this.updateState({
        connected: false,
        transport: 'bluetooth',
        deviceName: target.name || savedMeta?.deviceName || 'Bluetooth Thermal Printer',
        lastError: null,
      });

      await this.openBleDevice(target);
      return true;
    } catch {
      return false;
    }
  }

  public async tryAutoReconnect(baudRate = 9600): Promise<boolean> {
    if (this.manualDisconnect) return false;
    if (this.state.connected) return true;
    if (this.autoReconnectPromise) return this.autoReconnectPromise;

    this.serialBaudRate = baudRate;
    const savedMeta = loadSavedPrinterMeta(this.storageId);
    if (this.storageId && !savedMeta) return false;

    this.autoReconnectPromise = (async () => {
      const order: Array<Exclude<DirectTransport, null>> = [
        'usb',
        'serial',
        'classic',
        'ble',
        'bluetooth',
      ];
      if (savedMeta?.transport) {
        const idx = order.indexOf(savedMeta.transport);
        if (idx > 0) {
          order.splice(idx, 1);
          order.unshift(savedMeta.transport);
        }
      }

      for (const kind of order) {
        if (this.manualDisconnect) return false;
        if (kind === 'usb' && (await this.tryUsbAutoReconnect(savedMeta))) return true;
        if (kind === 'serial' && (await this.trySerialAutoReconnect(baudRate, savedMeta))) return true;
        if (kind === 'classic' && (await this.tryClassicAutoReconnect(savedMeta))) return true;
        if ((kind === 'ble' || kind === 'bluetooth') && (await this.tryBleAutoReconnect(savedMeta))) {
          return true;
        }
      }

      return false;
    })().finally(() => {
      this.autoReconnectPromise = null;
    });

    return this.autoReconnectPromise;
  }

  public async connectUsb(): Promise<boolean> {
    const usb = getUsb();
    if (!usb) {
      this.updateState({ lastError: 'USB printing requires Chrome or Edge.' });
      return false;
    }
    try {
      const device = await usb.requestDevice({ filters: [] });
      await this.disconnect(false);
      this.manualDisconnect = false;
      await this.openUsbDevice(device);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('no device selected') || msg.toLowerCase().includes('cancelled')) {
        return false;
      }
      const friendly =
        msg.toLowerCase().includes('claim') || msg.toLowerCase().includes('access denied')
          ? 'Could not access USB printer directly (port busy with OS driver).'
          : msg;
      this.updateState({ lastError: friendly });
      return false;
    }
  }

  public isNativeAndroidBluetooth(): boolean {
    return isNativePlatform();
  }

  public async listPairedClassicPrinters(): Promise<BluetoothPrinterCandidate[]> {
    if (!isNativePlatform()) return [];
    const { devices } = await BluetoothClassic.getBondedDevices();
    return devices.map((d) => ({
      id: d.address,
      name: d.name || d.address,
      transport: 'classic' as const,
    }));
  }

  public async scanBlePrinters(
    onDevice: (device: BluetoothPrinterCandidate) => void,
    durationMs = 6000
  ): Promise<void> {
    if (!isNativePlatform()) return;
    await ensureNativeBleInitialized();
    if (!(await BleClient.isEnabled())) {
      await BleClient.requestEnable();
    }
    const seen = new Set<string>();
    await BleClient.requestLEScan({ allowDuplicates: false }, (result) => {
      const id = result.device?.deviceId;
      if (!id || seen.has(id)) return;
      seen.add(id);
      const name = result.device.name || result.localName || id;
      onDevice({
        id,
        name,
        transport: 'ble',
        rssi: result.rssi,
      });
    });
    await delay(durationMs);
    await this.stopBleScan();
  }

  public async stopBleScan(): Promise<void> {
    if (!isNativePlatform()) return;
    try {
      await BleClient.stopLEScan();
    } catch {
      // ignore if not scanning
    }
  }

  public async connectPrinterCandidate(candidate: BluetoothPrinterCandidate): Promise<boolean> {
    await this.stopBleScan();
    try {
      const device =
        candidate.transport === 'classic'
          ? createNativeClassicDeviceAdapter(candidate.id, candidate.name)
          : createNativeBleDeviceAdapter(candidate.id, candidate.name);
      await this.disconnect(false);
      this.manualDisconnect = false;
      await this.openBleDevice(device, candidate.transport);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.updateState({ lastError: msg });
      return false;
    }
  }

  public async connectBluetooth(): Promise<boolean> {
    if (isNativePlatform()) {
      try {
        await ensureNativeBleInitialized();
        if (!(await BleClient.isEnabled())) {
          await BleClient.requestEnable();
        }
        const bleDev = await BleClient.requestDevice({
          optionalServices: BLE_THERMAL_PRINTER_SERVICES,
        });
        const device = createNativeBleDeviceAdapter(bleDev.deviceId, bleDev.name);
        await this.disconnect(false);
        this.manualDisconnect = false;
        await this.openBleDevice(device, 'ble');
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('cancel') || msg.toLowerCase().includes('no device')) {
          return false;
        }
        this.updateState({ lastError: msg });
        return false;
      }
    }

    const bt = getBluetooth();
    if (!bt) {
      this.updateState({ lastError: 'Bluetooth printing requires Chrome or Edge.' });
      return false;
    }
    try {
      const device = await bt.requestDevice({
        acceptAllDevices: true,
        optionalServices: BLE_THERMAL_PRINTER_SERVICES,
      });
      await this.disconnect(false);
      this.manualDisconnect = false;
      await this.openBleDevice(device);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('cancelled') || msg.toLowerCase().includes('no device')) {
        return false;
      }
      this.updateState({ lastError: msg });
      return false;
    }
  }

  public async connectSerial(baudRate = 9600): Promise<boolean> {
    const serial = getSerial();
    if (!serial) {
      this.updateState({ lastError: 'Serial printing requires Chrome or Edge on desktop.' });
      return false;
    }
    try {
      const port = await serial.requestPort();
      await this.disconnect(false);
      this.manualDisconnect = false;
      await this.openSerialPort(port, baudRate);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('no port selected') || msg.toLowerCase().includes('cancelled')) {
        return false;
      }
      this.updateState({ lastError: msg });
      return false;
    }
  }

  public async disconnect(clearSaved = true): Promise<void> {
    this.manualDisconnect = clearSaved;
    this.stopBleTimers();

    if (clearSaved) {
      clearSavedPrinterMeta(this.storageId);
    }

    if (this.usbDevice) {
      try {
        await this.usbDevice.releaseInterface(this.usbInterfaceNumber);
      } catch {
        // ignore
      }
      try {
        await this.usbDevice.close();
      } catch {
        // ignore
      }
      this.usbDevice = null;
    }

    if (this.bleDevice) {
      try {
        if (this.bleDevice.gatt?.connected) {
          this.bleDevice.gatt.disconnect();
        }
      } catch {
        // ignore
      }
      this.bleDevice = null;
      this.bleWriteChar = null;
    }

    this.blePreferredServiceUuid = null;
    this.blePreferredCharUuid = null;

    if (this.serialPort) {
      try {
        if (this.serialOpened) {
          await this.serialPort.close();
        }
      } catch {
        // ignore
      }
      this.serialPort = null;
      this.serialOpened = false;
    }

    this.updateState({
      connected: false,
      transport: clearSaved ? null : this.state.transport,
      deviceName: clearSaved ? null : this.state.deviceName,
      savedPrinter: clearSaved ? null : this.state.savedPrinter,
      lastError: null,
    });
  }

  private async writeBleChunks(bytes: Uint8Array): Promise<void> {
    if (!this.bleDevice?.gatt?.connected || !this.bleWriteChar) {
      const reconnected = await this.reconnectBle();
      if (!reconnected || !this.bleWriteChar) {
        throw new Error('Bluetooth printer is not connected.');
      }
    }

    const writeChar = this.bleWriteChar;
    const canWriteWithResponse = Boolean(writeChar.properties.write);
    const canWriteWithoutResponse = Boolean(
      writeChar.properties.writeWithoutResponse && writeChar.writeValueWithoutResponse
    );
    // Prefer hardware-ACKed writeValue (with response) when supported so packets are never dropped
    let preferWithoutResponse = !canWriteWithResponse && canWriteWithoutResponse;

    const isClassic = this.state.transport === 'classic';
    const chunkSize = isClassic ? CLASSIC_CHUNK_SIZE : BLE_CHUNK_SIZE;
    const chunkDelayMs = isClassic ? CLASSIC_CHUNK_DELAY_MS : BLE_CHUNK_DELAY_MS;

    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const chunk = bytes.slice(offset, offset + chunkSize);
      if (preferWithoutResponse && writeChar.writeValueWithoutResponse) {
        try {
          await writeChar.writeValueWithoutResponse(chunk);
          if (offset + chunkSize < bytes.length) {
            await delay(chunkDelayMs);
          }
        } catch (err) {
          if (canWriteWithResponse) {
            preferWithoutResponse = false;
            await writeChar.writeValue(chunk);
          } else {
            throw err;
          }
        }
      } else {
        try {
          await writeChar.writeValue(chunk);
        } catch (err) {
          if (canWriteWithoutResponse && writeChar.writeValueWithoutResponse) {
            preferWithoutResponse = true;
            await writeChar.writeValueWithoutResponse(chunk);
            if (offset + chunkSize < bytes.length) {
              await delay(chunkDelayMs);
            }
          } else {
            throw err;
          }
        }
      }
    }
    await delay(BLE_POST_WRITE_DELAY_MS);
  }

  private async writeUsbChunks(bytes: Uint8Array): Promise<void> {
    if (!this.usbDevice) {
      throw new Error('USB printer is not connected.');
    }
    if (!this.usbDevice.opened) {
      await this.openUsbDevice(this.usbDevice);
    }
    const chunkSize = 1024;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const chunk = bytes.slice(offset, offset + chunkSize);
      await this.usbDevice.transferOut(this.usbOutEndpoint, chunk);
    }
  }

  private async writeRawBytes(bytes: Uint8Array): Promise<void> {
    if (this.state.transport === 'usb' && this.usbDevice) {
      try {
        await this.writeUsbChunks(bytes);
      } catch (err) {
        if (this.manualDisconnect) throw err;
        try {
          if (this.usbDevice) {
            await this.openUsbDevice(this.usbDevice);
          } else {
            throw err;
          }
        } catch {
          const reconnected = await this.tryUsbAutoReconnect(this.state.savedPrinter);
          if (!reconnected) throw err;
        }
        await this.writeUsbChunks(bytes);
      }
      return;
    }

    if (this.isAnyBluetoothTransport() && this.bleDevice) {
      const maxRetries = 2;
      let lastErr: unknown;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          await this.writeBleChunks(bytes);
          return;
        } catch (err) {
          lastErr = err;
          if (this.manualDisconnect || !this.bleDevice || attempt === maxRetries) {
            throw err;
          }
          const ok = await this.reconnectBle(true);
          if (!ok) throw err;
        }
      }
      throw lastErr;
    }

    if (this.state.transport === 'serial' && this.serialPort) {
      const writeOnce = async () => {
        if (!this.serialPort) throw new Error('Serial printer disconnected.');
        if (!this.serialPort.writable) {
          await this.serialPort.open({ baudRate: this.serialBaudRate });
          this.serialOpened = true;
        }
        const writer = this.serialPort.writable!.getWriter();
        try {
          await writer.write(bytes);
        } finally {
          writer.releaseLock();
        }
      };
      try {
        await writeOnce();
      } catch (err) {
        if (this.manualDisconnect) throw err;
        try {
          await this.serialPort?.close().catch(() => undefined);
        } catch {
          // ignore close errors
        }
        this.serialOpened = false;
        const reconnected = await this.trySerialAutoReconnect(
          this.serialBaudRate,
          this.state.savedPrinter
        );
        if (!reconnected) throw err;
        await writeOnce();
      }
      return;
    }

    throw new Error('No thermal printer connected.');
  }

  public async printJobs(
    jobs: StructuredPrintJobData[],
    options: DirectPrintOptions
  ): Promise<{ printed: boolean; deviceName?: string; error?: string }> {
    if (jobs.length === 0) {
      return { printed: false };
    }

    // Wait for any in-flight startup auto-reconnect or BLE reconnect before checking connection
    if (this.autoReconnectPromise) {
      await this.autoReconnectPromise;
    }
    if (this.bleReconnectPromise) {
      await this.bleReconnectPromise;
    }

    // Attempt silent reconnect if printer was previously paired and not manually disconnected
    if (!this.state.connected && !this.manualDisconnect) {
      if (this.isAnyBluetoothTransport() && this.bleDevice) {
        const ok = await this.reconnectBle();
        if (!ok) {
          return { printed: false, error: this.state.lastError || 'Bluetooth printer disconnected' };
        }
      } else if (this.state.transport === 'usb' && this.usbDevice) {
        try {
          await this.openUsbDevice(this.usbDevice);
        } catch (err) {
          const recovered = await this.tryUsbAutoReconnect(this.state.savedPrinter);
          if (!recovered) {
            const msg = err instanceof Error ? err.message : 'USB printer disconnected';
            this.updateState({ lastError: msg });
            return { printed: false, error: msg };
          }
        }
      } else if (this.state.transport === 'serial' && this.serialPort) {
        try {
          await this.openSerialPort(this.serialPort, this.serialBaudRate);
        } catch (err) {
          const recovered = await this.trySerialAutoReconnect(
            this.serialBaudRate,
            this.state.savedPrinter
          );
          if (!recovered) {
            const msg = err instanceof Error ? err.message : 'Serial printer disconnected';
            this.updateState({ lastError: msg });
            return { printed: false, error: msg };
          }
        }
      } else if (this.state.savedPrinter) {
        await this.tryAutoReconnect(this.serialBaudRate);
      }
    }

    if (!this.state.connected) {
      return {
        printed: false,
        error: this.state.lastError || undefined,
      };
    }

    const task = async () => {
      const isBluetooth = this.isAnyBluetoothTransport();
      for (const job of jobs) {
        const isBle32 = this.state.transport === 'ble' && options.paperWidth === 32;
        const bytes = buildEscPosBytes(job, options.paperWidth, {
          // Always cut KOTs when auto-cut is enabled; only guard non-KOT slips on 2-inch BLE
          cut: isBle32 && job.type !== 'kot_ticket' ? false : options.cut,
          buzzer: isBluetooth ? false : options.buzzer,
          kickDrawer: isBluetooth ? false : options.kickDrawer,
          dpi: options.dpi,
          technology: options.technology,
          twoColorRibbon: options.twoColorRibbon,
          feedLines: options.feedLines,
        });
        await this.writeRawBytes(bytes);
      }
    };

    try {
      this.activeWrites++;
      const chained = this.writeQueue
        .then(task)
        .finally(() => {
          this.activeWrites--;
        });
      this.writeQueue = chained.catch(() => undefined);
      await chained;
      this.updateState({ lastError: null });
      return { printed: true, deviceName: this.state.deviceName || undefined };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Printer write failed';
      this.updateState({ lastError: msg });
      return { printed: false, error: msg };
    }
  }
}

export const directPrinter = new DirectThermalPrinterManager();
