import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bluetooth, Printer, Receipt, RefreshCw, UtensilsCrossed, X } from 'lucide-react';
import { directPrinter, type BluetoothPrinterCandidate } from '../lib/directPrinter';
import { multiPrinter } from '../lib/multiPrinter';
import { renderStructuredJobToAscii, type StructuredPrintJobData } from '../lib/escpos';
import {
  applyPrintPageCssVars,
  formatPrinterSizeAndResolution,
  resolveActiveFallbackSpec,
} from '../lib/printerProfiles';
import {
  buildKotPrintJob,
  buildReceiptPrintJob,
  buildTestSlipPrintJob,
} from '../lib/printJobBuilders';
import type { OrderRecord, RestaurantProfile } from '../data/seed';
import type { LocalKotTicket } from '../lib/kot-router';
import { usePosStore } from '../store/posStore';
import { playKotPrintSound } from '../lib/soundEffects';

interface ThermalPrintModalProps {
  restaurant: RestaurantProfile;
  order?: OrderRecord;
  kots?: LocalKotTicket[];
  testSlipPrinterName?: string;
  initialTab?: 'receipt' | 'test' | string; // 'receipt', 'test', or kotId
  onClose: () => void;
  onReprintKot?: (kotId: string) => void;
}

export const ThermalPrintModal: React.FC<ThermalPrintModalProps> = ({
  restaurant,
  order,
  kots = [],
  testSlipPrinterName,
  initialTab = 'receipt',
  onClose,
  onReprintKot,
}) => {
  const {
    state,
    hardwarePrinter,
    multiPrinterState,
    connectUsbPrinter,
    connectBluetoothPrinter,
    connectSerialPrinter,
    printJobsSilently,
  } = usePosStore();

  const [activeTab, setActiveTab] = useState<string>(
    testSlipPrinterName
      ? 'test'
      : initialTab === 'receipt' && !order && kots[0]
      ? kots[0].id
      : initialTab
  );
  const [showNativePicker, setShowNativePicker] = useState(false);
  const autoPrintedRef = useRef(false);

  const selectedKot = useMemo(
    () => kots.find((k) => k.id === activeTab),
    [kots, activeTab]
  );

  const currentJob = useMemo<StructuredPrintJobData | null>(() => {
    if (activeTab === 'test' && testSlipPrinterName) {
      return buildTestSlipPrintJob(restaurant, testSlipPrinterName);
    }
    if (activeTab === 'receipt' && order) {
      return buildReceiptPrintJob(restaurant, order, state.printer);
    }
    if (selectedKot) {
      return buildKotPrintJob(restaurant, selectedKot);
    }
    return null;
  }, [activeTab, order, selectedKot, restaurant, testSlipPrinterName, state.printer]);

  const activeSpec = useMemo(() => {
    const targetCounter =
      currentJob?.type === 'kot_ticket' || currentJob?.type === 'cancelled_slip'
        ? currentJob.station || 'food'
        : 'pos';
    const matchedProfile =
      multiPrinterState.profiles.find((p) => p.counters.includes(targetCounter)) ??
      multiPrinterState.profiles.find((p) => p.counters.includes('pos')) ??
      multiPrinterState.profiles[0];
    if (matchedProfile) {
      return matchedProfile.resolvedSpec;
    }
    return resolveActiveFallbackSpec(state.printer);
  }, [currentJob, multiPrinterState.profiles, state.printer]);

  const paperWidth = activeSpec.columns;
  const paperLabel = activeSpec.paperLabel;

  const asciiText = useMemo(
    () =>
      currentJob
        ? renderStructuredJobToAscii(currentJob, paperWidth, {
            dpi: activeSpec.dpi,
            technology: activeSpec.technology,
          })
        : '',
    [currentJob, paperWidth, activeSpec.dpi, activeSpec.technology]
  );

  useEffect(() => {
    applyPrintPageCssVars(activeSpec);
  }, [activeSpec]);

  useEffect(() => {
    if (
      state.printer.autoPrint &&
      !hardwarePrinter.connected &&
      hardwarePrinter.transport === null &&
      !hardwarePrinter.savedPrinter &&
      !autoPrintedRef.current &&
      asciiText
    ) {
      autoPrintedRef.current = true;
      const t = setTimeout(() => window.print(), 180);
      return () => clearTimeout(t);
    }
  }, [
    state.printer.autoPrint,
    hardwarePrinter.connected,
    hardwarePrinter.transport,
    hardwarePrinter.savedPrinter,
    asciiText,
  ]);

  const handlePrint = async () => {
    if (currentJob?.type === 'kot_ticket' && state.printer.kotBuzzer) {
      playKotPrintSound();
    }
    if (selectedKot && onReprintKot) {
      onReprintKot(selectedKot.id);
    }
    if (
      (hardwarePrinter.connected ||
        hardwarePrinter.transport !== null ||
        hardwarePrinter.savedPrinter !== null) &&
      currentJob
    ) {
      const res = await printJobsSilently([currentJob]);
      if (res.printed) {
        onClose();
        return;
      }
    }
    window.print();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/55 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3.5">
          <div>
            <h2 className="text-base font-bold text-zinc-900">
              {activeTab === 'test'
                ? 'Test Slip'
                : activeTab === 'receipt'
                ? 'Tax Invoice'
                : 'Kitchen Ticket (KOT)'}
            </h2>
            <p className="text-xs text-stone-500">
              {formatPrinterSizeAndResolution(activeSpec)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-stone-500 transition hover:bg-stone-100 hover:text-zinc-900"
            aria-label="Close preview"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Switch Tabs if both receipt & KOTs exist */}
        {(order || kots.length > 1) && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-b border-stone-100 bg-stone-50/70 px-4 py-2">
            {order && (
              <button
                type="button"
                onClick={() => setActiveTab('receipt')}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  activeTab === 'receipt'
                    ? 'bg-[#C2410C] text-white shadow-xs'
                    : 'bg-white text-stone-600 hover:bg-stone-100'
                }`}
              >
                <Receipt className="h-3.5 w-3.5" />
                GST Receipt
              </button>
            )}
            {kots.map((kot) => (
              <button
                key={kot.id}
                type="button"
                onClick={() => setActiveTab(kot.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${
                  activeTab === kot.id
                    ? 'bg-[#C2410C] text-white shadow-xs'
                    : 'bg-white text-stone-600 hover:bg-stone-100'
                }`}
              >
                <UtensilsCrossed className="h-3.5 w-3.5" />
                {kot.station} KOT
              </button>
            ))}
          </div>
        )}

        {/* Thermal Paper Preview */}
        <div className="thin-scroll flex-1 overflow-y-auto bg-stone-100/90 p-5">
          <div
            id="thermal-print-area"
            className={`mx-auto rounded-md border border-stone-200 bg-white px-4 py-5 shadow-md ${
              paperWidth === 48
                ? 'w-[370px]'
                : paperWidth === 40
                ? 'w-[330px]'
                : 'w-[280px]'
            }`}
          >
            {currentJob?.type === 'customer_receipt' && state.printer.billLogoDataUrl && (
              <div className="mb-2.5 flex justify-center">
                <img
                  src={state.printer.billLogoDataUrl}
                  alt="Restaurant Logo"
                  className="max-h-[56px] max-w-[160px] object-contain"
                />
              </div>
            )}
            <pre className="font-mono-receipt text-[11.5px] leading-[1.42] tracking-tight text-zinc-900 whitespace-pre">
              {asciiText}
            </pre>
            {currentJob?.type === 'customer_receipt' && state.printer.paymentQrDataUrl && (
              <div className="mt-3 flex flex-col items-center">
                <img
                  src={state.printer.paymentQrDataUrl}
                  alt="Payment QR Code"
                  className="h-[132px] w-[132px] object-contain"
                />
                <span className="mt-1 font-mono-receipt text-[10px] font-semibold tracking-wide text-zinc-700">
                  Scan to Pay
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Footer Action: Direct printer connect/reconnect + Print button */}
        <div className="space-y-2 border-t border-stone-200 bg-white px-5 py-3.5">
          {!hardwarePrinter.connected &&
            currentJob &&
            (hardwarePrinter.savedPrinter || hardwarePrinter.supportedBluetooth) && (
              <button
                type="button"
                onClick={async () => {
                  const saved = hardwarePrinter.savedPrinter;
                  if (saved) {
                    const retryRes = await printJobsSilently([currentJob]);
                    if (retryRes.printed) {
                      onClose();
                      return;
                    }
                  }
                  if (directPrinter.isNativeAndroidBluetooth()) {
                    setShowNativePicker(true);
                    return;
                  }
                  const ok =
                    saved?.transport === 'usb'
                      ? await connectUsbPrinter()
                      : saved?.transport === 'serial'
                      ? await connectSerialPrinter()
                      : await connectBluetoothPrinter();
                  if (ok) {
                    const res = await printJobsSilently([currentJob]);
                    if (res.printed) onClose();
                  }
                }}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-zinc-900 px-5 text-sm font-bold text-white shadow-xs transition hover:bg-zinc-800 active:scale-[0.99]"
              >
                <Printer className="h-4 w-4" />
                {hardwarePrinter.savedPrinter
                  ? `Reconnect ${hardwarePrinter.savedPrinter.deviceName} & Print`
                  : 'Connect Bluetooth & Print'}
              </button>
            )}
          <button
            type="button"
            onClick={() => void handlePrint()}
            className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#C2410C] px-5 text-sm font-bold text-white shadow-sm transition hover:bg-[#9A3412] active:scale-[0.99]"
          >
            <Printer className="h-4 w-4" />
            Print {paperLabel} Slip
          </button>
        </div>
      </div>

      {showNativePicker && currentJob && (
        <NativeBluetoothPickerModal
          useMultiPrinter
          onClose={() => setShowNativePicker(false)}
          onConnected={async () => {
            setShowNativePicker(false);
            const res = await printJobsSilently([currentJob]);
            if (res.printed) onClose();
          }}
        />
      )}
    </div>
  );
};

export const NativeBluetoothPickerModal: React.FC<{
  useMultiPrinter?: boolean;
  onConnected: () => void | Promise<void>;
  onClose: () => void;
}> = ({ useMultiPrinter = false, onConnected, onClose }) => {
  const [classicDevices, setClassicDevices] = useState<BluetoothPrinterCandidate[]>([]);
  const [bleDevices, setBleDevices] = useState<BluetoothPrinterCandidate[]>([]);
  const [scanningBle, setScanningBle] = useState(false);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPrinters = async () => {
    setError(null);
    setBleDevices([]);
    try {
      const paired = await directPrinter.listPairedClassicPrinters();
      setClassicDevices(paired);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load paired Bluetooth printers.');
    }
    setScanningBle(true);
    try {
      await directPrinter.scanBlePrinters((dev) => {
        setBleDevices((prev) => (prev.some((p) => p.id === dev.id) ? prev : [...prev, dev]));
      }, 6000);
    } catch (err) {
      setError((prev) => prev || (err instanceof Error ? err.message : 'BLE scan failed.'));
    } finally {
      setScanningBle(false);
    }
  };

  useEffect(() => {
    void loadPrinters();
    return () => {
      void directPrinter.stopBleScan();
    };
  }, []);

  const handleSelect = async (device: BluetoothPrinterCandidate) => {
    setConnectingId(device.id);
    setError(null);
    const ok = useMultiPrinter
      ? Boolean(await multiPrinter.connectPrinterCandidate(device))
      : await directPrinter.connectPrinterCandidate(device);
    setConnectingId(null);
    if (ok) {
      await onConnected();
    } else {
      const errMsg = useMultiPrinter
        ? multiPrinter.getSnapshot().lastError
        : directPrinter.getState().lastError;
      setError(errMsg || `Could not connect to ${device.name}.`);
    }
  };

  const modal = (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Select Bluetooth Printer"
    >
      <div className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3.5">
          <div className="flex items-center gap-2">
            <Bluetooth className="h-4 w-4 text-[#C2410C]" />
            <h3 className="text-sm font-bold text-zinc-900">Select Bluetooth Printer</h3>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={scanningBle || Boolean(connectingId)}
              onClick={() => void loadPrinters()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-stone-200 px-2.5 text-xs font-semibold text-zinc-700 hover:bg-stone-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanningBle ? 'animate-spin' : ''}`} />
              {scanningBle ? 'Scanning...' : 'Rescan'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <p className="border-b border-stone-100 bg-stone-50 px-4 py-2 text-xs text-stone-600">
          Classic printers must be paired in Android Bluetooth settings first.
        </p>

        {error && (
          <div className="mx-4 mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950">
            {error}
          </div>
        )}

        <div className="thin-scroll flex-1 space-y-4 overflow-y-auto p-4">
          <div>
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-stone-500">
              Paired (Classic)
            </p>
            {classicDevices.length === 0 ? (
              <p className="rounded-xl border border-dashed border-stone-200 px-3 py-2.5 text-xs text-stone-500">
                No paired Classic Bluetooth devices found.
              </p>
            ) : (
              <div className="space-y-1.5">
                {classicDevices.map((dev) => (
                  <button
                    key={`classic-${dev.id}`}
                    type="button"
                    disabled={Boolean(connectingId)}
                    onClick={() => void handleSelect(dev)}
                    className="flex w-full items-center justify-between rounded-xl border border-stone-200 px-3 py-2.5 text-left transition hover:border-orange-300 hover:bg-orange-50/40 disabled:opacity-60"
                  >
                    <div>
                      <p className="text-xs font-bold text-zinc-900">{dev.name}</p>
                      <p className="text-[11px] text-stone-500">{dev.id}</p>
                    </div>
                    <span className="rounded-md bg-stone-100 px-2 py-0.5 text-[10px] font-bold text-stone-700">
                      {connectingId === dev.id ? 'Connecting...' : 'Classic'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-stone-500">
              Scan (BLE)
            </p>
            {bleDevices.length === 0 ? (
              <p className="rounded-xl border border-dashed border-stone-200 px-3 py-2.5 text-xs text-stone-500">
                {scanningBle ? 'Scanning for nearby BLE printers...' : 'No BLE devices found.'}
              </p>
            ) : (
              <div className="space-y-1.5">
                {bleDevices.map((dev) => (
                  <button
                    key={`ble-${dev.id}`}
                    type="button"
                    disabled={Boolean(connectingId)}
                    onClick={() => void handleSelect(dev)}
                    className="flex w-full items-center justify-between rounded-xl border border-stone-200 px-3 py-2.5 text-left transition hover:border-orange-300 hover:bg-orange-50/40 disabled:opacity-60"
                  >
                    <div>
                      <p className="text-xs font-bold text-zinc-900">{dev.name}</p>
                      <p className="text-[11px] text-stone-500">{dev.id}</p>
                    </div>
                    <span className="rounded-md bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-[#C2410C]">
                      {connectingId === dev.id ? 'Connecting...' : 'BLE'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modal;
  return createPortal(modal, document.body);
};
