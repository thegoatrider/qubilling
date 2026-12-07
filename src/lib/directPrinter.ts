/**
 * Direct Chrome WebUSB + Web Bluetooth + WebSerial Silent Thermal Printer Driver
 * Zero dialog boxes: streams raw thermal printer bytes directly to a USB or Bluetooth printer.
 */

import { buildEscPosBytes, type StructuredPrintJobData } from './escpos';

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
  addEventListener(type: 'disconnect', listener: (ev: { device: WebUsbDevice }) => void): void;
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
  addEventListener(type: 'disconnect', listener: (ev: { target: WebSerialPort }) => void): void;
}

// Common GATT service UUIDs used by 58mm/80mm Bluetooth thermal printers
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
const BLE_KEEPALIVE_INTERVAL_MS = 8_000;
const BLE_CHUNK_SIZE = 20;
const BLE_CHUNK_DELAY_MS = 50;
const BLE_RECONNECT_INITIAL_DELAY_MS = 800;
const BLE_RECONNECT_DELAYS_MS = [800, 1500, 2500, 4000, 6000];

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type DirectTransport = 'usb' | 'bluetooth' | 'serial' | null;

export interface DirectPrinterState {
  supportedUsb: boolean;
  supportedBluetooth: boolean;
  supportedSerial: boolean;
  connected: boolean;
  transport: DirectTransport;
  deviceName: string | null;
  lastError: string | null;
}

export interface DirectPrintOptions {
  paperWidth: 32 | 48;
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

function getSerial(): WebSerialNavigator | null {
  if (typeof navigator === 'undefined') return null;
  return ((navigator as unknown as { serial?: WebSerialNavigator }).serial) || null;
}

class DirectThermalPrinterManager {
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
  private manualDisconnect = false;

  private serialPort: WebSerialPort | null = null;
  private serialOpened = false;
  private serialBaudRate = 9600;

  private writeQueue: Promise<void> = Promise.resolve();
  private listeners = new Set<Listener>();

  private state: DirectPrinterState = {
    supportedUsb: Boolean(getUsb()),
    supportedBluetooth: Boolean(getBluetooth()),
    supportedSerial: Boolean(getSerial()),
    connected: false,
    transport: null,
    deviceName: null,
    lastError: null,
  };

  constructor() {
    const usb = getUsb();
    if (usb) {
      usb.addEventListener('disconnect', (ev) => {
        if (this.usbDevice && ev.device === this.usbDevice) {
          this.usbDevice = null;
          this.updateState({
            connected: false,
            transport: null,
            deviceName: null,
            lastError: 'USB printer disconnected',
          });
        }
      });
    }

    const serial = getSerial();
    if (serial) {
      serial.addEventListener('disconnect', (ev) => {
        if (this.serialPort && ev.target === this.serialPort) {
          this.serialPort = null;
          this.serialOpened = false;
          this.updateState({
            connected: false,
            transport: null,
            deviceName: null,
            lastError: 'Printer disconnected',
          });
        }
      });
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (
          document.visibilityState === 'visible' &&
          !this.manualDisconnect &&
          this.bleDevice &&
          !this.bleDevice.gatt?.connected
        ) {
          void this.reconnectBle();
        }
      });
    }

    // Attempt silent auto-reconnect to any previously authorized USB/Serial/BLE printer on page load
    void this.tryAutoReconnect();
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

    this.updateState({
      connected: true,
      transport: 'usb',
      deviceName: label,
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

    this.updateState({
      connected: true,
      transport: 'serial',
      deviceName: label,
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

  private startBleKeepAlive() {
    if (this.bleKeepAliveTimer) {
      clearInterval(this.bleKeepAliveTimer);
    }
    this.bleKeepAliveTimer = setInterval(() => {
      if (this.manualDisconnect || !this.bleDevice) {
        this.stopBleTimers();
        return;
      }
      if (
        !this.bleDevice.gatt?.connected &&
        (typeof document === 'undefined' || document.visibilityState === 'visible')
      ) {
        void this.reconnectBle();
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

  private async openBleDevice(device: WebBluetoothDevice): Promise<void> {
    if (!device.gatt) {
      throw new Error('Selected Bluetooth device does not support direct printing.');
    }

    const server = device.gatt.connected ? device.gatt : await device.gatt.connect();
    const { serviceUuid, char } = await this.discoverBleWritableChar(server);

    if (!this.bleListenerAttached.has(device)) {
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

    this.bleDevice = device;
    this.bleWriteChar = char;
    this.blePreferredServiceUuid = serviceUuid;
    this.blePreferredCharUuid = char.uuid;

    try {
      localStorage.setItem(LAST_BLE_DEVICE_ID_KEY, device.id);
    } catch {
      // ignore storage errors
    }

    this.updateState({
      connected: true,
      transport: 'bluetooth',
      deviceName: device.name || 'Bluetooth Thermal Printer',
      lastError: null,
    });
    this.startBleKeepAlive();
  }

  private async reconnectBle(): Promise<boolean> {
    if (this.manualDisconnect || !this.bleDevice) return false;
    if (this.bleDevice.gatt?.connected && this.bleWriteChar) return true;
    if (this.bleReconnectPromise) return this.bleReconnectPromise;

    this.bleReconnectPromise = (async () => {
      const device = this.bleDevice;
      if (!device || this.manualDisconnect) return false;

      for (let attempt = 0; attempt < BLE_RECONNECT_DELAYS_MS.length; attempt++) {
        if (this.manualDisconnect || this.bleDevice !== device) return false;
        try {
          await this.openBleDevice(device);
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
          transport: 'bluetooth',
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
    if (this.bleReconnectTimer || this.manualDisconnect || !this.bleDevice) return;
    this.bleReconnectTimer = setTimeout(() => {
      this.bleReconnectTimer = null;
      void this.reconnectBle();
    }, BLE_RECONNECT_INITIAL_DELAY_MS);
  }

  public async tryAutoReconnect(baudRate = 9600): Promise<boolean> {
    const usb = getUsb();
    if (usb) {
      try {
        const devices = await usb.getDevices();
        if (devices.length > 0) {
          await this.openUsbDevice(devices[0]);
          return true;
        }
      } catch {
        // Ignore silent auto-reconnect errors
      }
    }

    const serial = getSerial();
    if (serial) {
      try {
        const ports = await serial.getPorts();
        if (ports.length > 0) {
          await this.openSerialPort(ports[0], baudRate);
          return true;
        }
      } catch {
        // Ignore silent auto-reconnect errors
      }
    }

    const bt = getBluetooth();
    if (bt?.getDevices) {
      try {
        const devices = await bt.getDevices();
        if (devices.length > 0) {
          let lastId: string | null = null;
          try {
            lastId = localStorage.getItem(LAST_BLE_DEVICE_ID_KEY);
          } catch {
            // ignore
          }
          const target = (lastId && devices.find((d) => d.id === lastId)) || devices[0];
          await this.openBleDevice(target);
          return true;
        }
      } catch {
        // Ignore silent auto-reconnect errors
      }
    }

    return false;
  }

  public async connectUsb(): Promise<boolean> {
    const usb = getUsb();
    if (!usb) {
      this.updateState({ lastError: 'USB printing requires Chrome or Edge.' });
      return false;
    }
    try {
      await this.disconnect();
      this.manualDisconnect = false;
      const device = await usb.requestDevice({ filters: [] });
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

  public async connectBluetooth(): Promise<boolean> {
    const bt = getBluetooth();
    if (!bt) {
      this.updateState({ lastError: 'Bluetooth printing requires Chrome or Edge.' });
      return false;
    }
    try {
      await this.disconnect();
      this.manualDisconnect = false;
      const device = await bt.requestDevice({
        acceptAllDevices: true,
        optionalServices: BLE_THERMAL_PRINTER_SERVICES,
      });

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
      await this.disconnect();
      this.manualDisconnect = false;
      const port = await serial.requestPort();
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

  public async disconnect(): Promise<void> {
    this.manualDisconnect = true;
    this.stopBleTimers();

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
      transport: null,
      deviceName: null,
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

    for (let offset = 0; offset < bytes.length; offset += BLE_CHUNK_SIZE) {
      const chunk = bytes.slice(offset, offset + BLE_CHUNK_SIZE);
      if (preferWithoutResponse && writeChar.writeValueWithoutResponse) {
        try {
          await writeChar.writeValueWithoutResponse(chunk);
          if (offset + BLE_CHUNK_SIZE < bytes.length) {
            await delay(BLE_CHUNK_DELAY_MS);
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
            if (offset + BLE_CHUNK_SIZE < bytes.length) {
              await delay(BLE_CHUNK_DELAY_MS);
            }
          } else {
            throw err;
          }
        }
      }
    }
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
        if (this.manualDisconnect || !this.usbDevice) throw err;
        await this.openUsbDevice(this.usbDevice);
        await this.writeUsbChunks(bytes);
      }
      return;
    }

    if (this.state.transport === 'bluetooth' && this.bleDevice) {
      try {
        await this.writeBleChunks(bytes);
      } catch (err) {
        if (this.manualDisconnect || !this.bleDevice) throw err;
        const ok = await this.reconnectBle();
        if (!ok) throw err;
        await this.writeBleChunks(bytes);
      }
      return;
    }

    if (this.state.transport === 'serial' && this.serialPort) {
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
      return;
    }

    throw new Error('No thermal printer connected.');
  }

  public async printJobs(
    jobs: StructuredPrintJobData[],
    options: DirectPrintOptions
  ): Promise<{ printed: boolean; error?: string }> {
    if (jobs.length === 0) {
      return { printed: false };
    }

    // If BLE temporarily dropped due to printer sleep/idle, auto-reconnect before printing
    if (!this.state.connected && this.state.transport === 'bluetooth' && this.bleDevice && !this.manualDisconnect) {
      const ok = await this.reconnectBle();
      if (!ok) {
        return { printed: false, error: this.state.lastError || 'Bluetooth printer disconnected' };
      }
    }

    if (!this.state.connected) {
      return { printed: false };
    }

    const task = async () => {
      const isBluetooth = this.state.transport === 'bluetooth';
      for (const job of jobs) {
        const bytes = buildEscPosBytes(job, options.paperWidth, {
          // Many portable 58mm BLE printers lack cutters/buzzers and drop GATT on ESC B / GS V
          cut: isBluetooth && options.paperWidth === 32 ? false : options.cut,
          buzzer: isBluetooth ? false : options.buzzer,
          kickDrawer: isBluetooth ? false : options.kickDrawer,
        });
        await this.writeRawBytes(bytes);
      }
    };

    try {
      const chained = this.writeQueue.then(task);
      this.writeQueue = chained.catch(() => undefined);
      await chained;
      this.updateState({ lastError: null });
      return { printed: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Printer write failed';
      this.updateState({ lastError: msg });
      return { printed: false, error: msg };
    }
  }
}

export const directPrinter = new DirectThermalPrinterManager();
