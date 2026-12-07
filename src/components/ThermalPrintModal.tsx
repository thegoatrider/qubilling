import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Printer, Receipt, UtensilsCrossed, X } from 'lucide-react';
import { renderStructuredJobToAscii, type StructuredPrintJobData } from '../lib/escpos';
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
    connectUsbPrinter,
    connectBluetoothPrinter,
    connectSerialPrinter,
    printJobsSilently,
  } = usePosStore();
  const paperWidth = state.printer.paperWidth;
  const paperLabel = paperWidth === 48 ? '80mm' : '58mm';

  const [activeTab, setActiveTab] = useState<string>(
    testSlipPrinterName
      ? 'test'
      : initialTab === 'receipt' && !order && kots[0]
      ? kots[0].id
      : initialTab
  );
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
      return buildReceiptPrintJob(restaurant, order);
    }
    if (selectedKot) {
      return buildKotPrintJob(restaurant, selectedKot);
    }
    return null;
  }, [activeTab, order, selectedKot, restaurant, testSlipPrinterName]);

  const asciiText = useMemo(
    () => (currentJob ? renderStructuredJobToAscii(currentJob, paperWidth) : ''),
    [currentJob, paperWidth]
  );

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
            <p className="text-xs text-stone-500">{paperLabel} Thermal Print</p>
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
            className={`mx-auto rounded-md border border-stone-200 bg-white px-4 py-5 shadow-md ${
              paperWidth === 48 ? 'w-[370px]' : 'w-[280px]'
            }`}
          >
            <pre
              id="thermal-print-area"
              className="font-mono-receipt text-[11.5px] leading-[1.42] tracking-tight text-zinc-900 whitespace-pre"
            >
              {asciiText}
            </pre>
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
    </div>
  );
};
