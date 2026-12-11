import React, { useState } from 'react';
import {
  AlertCircle,
  Bluetooth,
  Check,
  Printer,
  Unplug,
  Usb,
  X,
} from 'lucide-react';
import { usePosStore } from '../store/posStore';
import { directPrinter } from '../lib/directPrinter';
import { buildTestSlipPrintJob } from '../lib/printJobBuilders';
import { NativeBluetoothPickerModal, ThermalPrintModal } from './ThermalPrintModal';

interface PrinterSetupModalProps {
  onClose: () => void;
}

export const PrinterSetupModal: React.FC<PrinterSetupModalProps> = ({ onClose }) => {
  const {
    state,
    hardwarePrinter,
    connectUsbPrinter,
    connectBluetoothPrinter,
    disconnectHardwarePrinter,
    printJobsSilently,
    updatePrinterSettings,
  } = usePosStore();

  const [toast, setToast] = useState<string | null>(null);
  const [showBluetoothPicker, setShowBluetoothPicker] = useState(false);
  const [testPrinterName, setTestPrinterName] = useState<string | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2400);
  };

  const handlePrintTestSlip = async () => {
    const label = state.printer.receiptPrinterName;
    if (
      hardwarePrinter.connected ||
      hardwarePrinter.transport !== null ||
      hardwarePrinter.savedPrinter !== null
    ) {
      const res = await printJobsSilently([
        buildTestSlipPrintJob(
          state.restaurant,
          hardwarePrinter.deviceName || hardwarePrinter.savedPrinter?.deviceName || label
        ),
      ]);
      if (res.printed) {
        notify(`Test slip printed to ${res.deviceName || hardwarePrinter.deviceName}`);
        return;
      }
    }
    setTestPrinterName(label);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/45 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-2xl border border-stone-200 bg-white p-5 shadow-xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
              <Printer className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-zinc-900">Printer Setup</h2>
              <p className="text-xs text-stone-500">
                {hardwarePrinter.connected
                  ? `Connected: ${hardwarePrinter.deviceName}`
                  : hardwarePrinter.savedPrinter
                  ? `Saved: ${hardwarePrinter.savedPrinter.deviceName} (auto-connects on print)`
                  : 'Connect a USB or Bluetooth thermal printer'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-zinc-700"
            aria-label="Close printer setup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {toast && (
          <div className="mb-3 flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200">
            <Check className="h-4 w-4" />
            <span>{toast}</span>
          </div>
        )}

        {hardwarePrinter.lastError && (
          <div className="mb-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>{hardwarePrinter.lastError}</span>
          </div>
        )}

        <div className="mb-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={async () => {
              const ok = await connectUsbPrinter();
              if (ok) notify('USB printer connected');
            }}
            className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#C2410C] px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412]"
          >
            <Usb className="h-4 w-4" />
            <span>Connect USB</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              if (directPrinter.isNativeAndroidBluetooth()) {
                setShowBluetoothPicker(true);
                return;
              }
              const ok = await connectBluetoothPrinter();
              if (ok) notify('Bluetooth printer connected');
            }}
            className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-zinc-900 px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-zinc-800"
          >
            <Bluetooth className="h-4 w-4" />
            <span>Connect Bluetooth</span>
          </button>

          <button
            type="button"
            onClick={() => void handlePrintTestSlip()}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 text-xs font-bold text-zinc-800 transition hover:bg-stone-50"
          >
            <Printer className="h-4 w-4" />
            <span>Test Print</span>
          </button>

          {(hardwarePrinter.connected || hardwarePrinter.savedPrinter) && (
            <button
              type="button"
              onClick={async () => {
                await disconnectHardwarePrinter();
                notify('Printer disconnected');
              }}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 text-xs font-bold text-red-600 transition hover:bg-red-50"
            >
              <Unplug className="h-4 w-4" />
              <span>Disconnect</span>
            </button>
          )}
        </div>

        <div className="space-y-3 border-t border-stone-100 pt-4">
          <div>
            <p className="mb-1.5 text-xs font-semibold text-stone-600">Paper Size</p>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { cols: 32 as const, label: '58mm (2-inch)' },
                  { cols: 48 as const, label: '80mm (3-inch)' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.cols}
                  type="button"
                  onClick={() => {
                    updatePrinterSettings({ paperWidth: opt.cols });
                    notify(`Paper size set to ${opt.label}`);
                  }}
                  className={`min-h-[40px] rounded-xl border px-3 text-xs font-bold transition ${
                    state.printer.paperWidth === opt.cols
                      ? 'border-[#C2410C] bg-orange-50/70 text-[#C2410C]'
                      : 'border-stone-200 bg-stone-50/50 text-zinc-800 hover:border-stone-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-stone-200 bg-stone-50/60 p-3">
            {(
              [
                { key: 'autoCut' as const, title: 'Auto-Cut Paper' },
                { key: 'kotBuzzer' as const, title: 'Kitchen Beep on KOT' },
                { key: 'cashDrawerKick' as const, title: 'Open Cash Drawer on Cash Bill' },
              ] as const
            ).map((toggle) => (
              <div key={toggle.key} className="flex items-center justify-between gap-3">
                <span className="text-xs font-bold text-zinc-800">{toggle.title}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={state.printer[toggle.key]}
                  aria-label={toggle.title}
                  onClick={() =>
                    updatePrinterSettings({ [toggle.key]: !state.printer[toggle.key] })
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                    state.printer[toggle.key] ? 'bg-[#C2410C]' : 'bg-stone-300'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                      state.printer[toggle.key] ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {testPrinterName && (
        <ThermalPrintModal
          restaurant={state.restaurant}
          testSlipPrinterName={testPrinterName}
          initialTab="test"
          onClose={() => setTestPrinterName(null)}
        />
      )}

      {showBluetoothPicker && (
        <NativeBluetoothPickerModal
          onClose={() => setShowBluetoothPicker(false)}
          onConnected={() => {
            setShowBluetoothPicker(false);
            notify('Bluetooth printer connected');
          }}
        />
      )}
    </div>
  );
};
