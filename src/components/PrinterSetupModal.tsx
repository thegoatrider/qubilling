import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Bluetooth,
  Check,
  Printer,
  RefreshCw,
  Trash2,
  Usb,
  X,
} from 'lucide-react';
import { usePosStore } from '../store/posStore';
import { directPrinter } from '../lib/directPrinter';
import { PRINTER_COUNTER_OPTIONS } from '../lib/multiPrinter';
import { buildTestSlipPrintJob } from '../lib/printJobBuilders';
import { NativeBluetoothPickerModal, ThermalPrintModal } from './ThermalPrintModal';

interface PrinterSetupModalProps {
  onClose: () => void;
}

export const PrinterSetupModal: React.FC<PrinterSetupModalProps> = ({ onClose }) => {
  const {
    state,
    hardwarePrinter,
    multiPrinterState,
    connectUsbPrinter,
    connectBluetoothPrinter,
    togglePrinterCounter,
    reconnectPrinterProfile,
    disconnectPrinterProfile,
    removePrinterProfile,
    printTestSlipToProfile,
    printJobsSilently,
    updatePrinterSettings,
  } = usePosStore();

  const [toast, setToast] = useState<string | null>(null);
  const [showBluetoothPicker, setShowBluetoothPicker] = useState(false);
  const [testPrinterName, setTestPrinterName] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !showBluetoothPicker && !testPrinterName) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, showBluetoothPicker, testPrinterName]);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2400);
  };

  const handlePrintTestSlip = async (profileId?: string) => {
    const label = state.printer.receiptPrinterName;
    if (profileId) {
      const profile = multiPrinterState.profiles.find((p) => p.id === profileId);
      const res = await printTestSlipToProfile(
        profileId,
        buildTestSlipPrintJob(state.restaurant, profile?.name || label)
      );
      if (res.printed) {
        notify(`Test slip printed to ${res.deviceName || profile?.name || 'printer'}`);
        return;
      }
      setTestPrinterName(profile?.name || label);
      return;
    }

    if (multiPrinterState.profiles.length > 0) {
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

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Printer Setup"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-stone-100 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
              <Printer className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-zinc-900">
                Printers & Counter Routing
              </h2>
              <p className="text-xs text-stone-500">
                {multiPrinterState.anyConnected
                  ? `${multiPrinterState.profiles.filter((p) => p.connected).length} connected · ${multiPrinterState.profiles.length} configured`
                  : multiPrinterState.anySaved
                  ? `${multiPrinterState.profiles.length} saved printer(s) · auto-connects on print`
                  : 'Connect one or more USB / Bluetooth thermal printers'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-stone-200 bg-white text-stone-500 transition hover:bg-stone-100 hover:text-zinc-900"
            aria-label="Close printer setup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {toast && (
            <div className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200">
              <Check className="h-4 w-4 shrink-0" />
              <span>{toast}</span>
            </div>
          )}

          {hardwarePrinter.lastError && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950">
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
              <span>{hardwarePrinter.lastError}</span>
            </div>
          )}

          {/* Add Printer Actions */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={async () => {
                const ok = await connectUsbPrinter();
                if (ok) notify('USB printer connected');
              }}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#C2410C] px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412]"
            >
              <Usb className="h-4 w-4" />
              <span>+ Add USB Printer</span>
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
              <span>+ Add Bluetooth Printer</span>
            </button>

            {multiPrinterState.profiles.length === 0 && (
              <button
                type="button"
                onClick={() => void handlePrintTestSlip()}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 text-xs font-bold text-zinc-800 transition hover:bg-stone-50"
              >
                <Printer className="h-4 w-4" />
                <span>Test Print</span>
              </button>
            )}
          </div>

          {/* Connected / Saved Printers List */}
          {multiPrinterState.profiles.length > 0 ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold tracking-wide text-stone-600 uppercase">
                  Connected Printers & Counter Assignment
                </p>
              </div>
              {multiPrinterState.profiles.map((profile) => (
                <div
                  key={profile.id}
                  className="rounded-xl border border-stone-200 bg-stone-50/60 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                          profile.connected
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-amber-100 text-amber-700'
                        }`}
                      >
                        {profile.transport === 'usb' ? (
                          <Usb className="h-3.5 w-3.5" />
                        ) : (
                          <Bluetooth className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-zinc-900">
                          {profile.name}
                        </p>
                        <p className="text-[11px] text-stone-500">
                          {profile.transport.toUpperCase()} ·{' '}
                          <span
                            className={
                              profile.connected
                                ? 'font-semibold text-emerald-700'
                                : 'font-semibold text-amber-700'
                            }
                          >
                            {profile.connected ? 'Connected' : 'Saved (offline / standby)'}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {!profile.connected && (
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await reconnectPrinterProfile(profile.id);
                            notify(
                              ok
                                ? `Reconnected ${profile.name}`
                                : `Could not reach ${profile.name}`
                            );
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 text-[11px] font-semibold text-zinc-700 hover:bg-stone-100"
                          title="Reconnect printer"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Reconnect
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handlePrintTestSlip(profile.id)}
                        className="inline-flex h-7 items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 text-[11px] font-semibold text-zinc-700 hover:bg-stone-100"
                        title="Print test slip to this printer"
                      >
                        <Printer className="h-3 w-3" />
                        Test
                      </button>
                      {profile.connected && (
                        <button
                          type="button"
                          onClick={async () => {
                            await disconnectPrinterProfile(profile.id);
                            notify(`Disconnected ${profile.name}`);
                          }}
                          className="inline-flex h-7 items-center rounded-lg border border-stone-200 bg-white px-2 text-[11px] font-semibold text-stone-600 hover:bg-stone-100"
                        >
                          Disconnect
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await removePrinterProfile(profile.id);
                          notify(`Removed ${profile.name}`);
                        }}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50"
                        title="Remove printer"
                        aria-label={`Remove ${profile.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Counter Assignment Pills */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-stone-200/70 pt-2.5">
                    <span className="mr-1 text-[11px] font-semibold text-stone-500">
                      Assigned Counters:
                    </span>
                    {PRINTER_COUNTER_OPTIONS.map((counter) => {
                      const active = profile.counters.includes(counter.id);
                      return (
                        <button
                          key={counter.id}
                          type="button"
                          onClick={() => togglePrinterCounter(profile.id, counter.id)}
                          className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold transition ${
                            active
                              ? 'border-[#C2410C] bg-orange-50 text-[#C2410C]'
                              : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300'
                          }`}
                        >
                          {active && <Check className="h-3 w-3" />}
                          {counter.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              <p className="text-[11px] text-stone-500">
                If a counter (e.g. Beverage / Kitchen) has no printer assigned or is offline,
                prints automatically fall back to your POS / Bills printer.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-stone-200 bg-stone-50/60 p-4 text-center text-xs text-stone-500">
              No hardware printers added yet. Connect a USB or Bluetooth printer above to
              assign it to POS / Bills, Kitchen, Bar, or Dessert counters.
            </div>
          )}

          {/* Paper Size & Hardware Toggles */}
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

        {/* Footer with explicit Close button */}
        <div className="flex items-center justify-end border-t border-stone-100 bg-stone-50/70 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-xl bg-zinc-900 px-5 text-xs font-bold text-white transition hover:bg-zinc-800"
          >
            Done
          </button>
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
          useMultiPrinter
          onClose={() => setShowBluetoothPicker(false)}
          onConnected={() => {
            setShowBluetoothPicker(false);
            notify('Bluetooth printer connected');
          }}
        />
      )}
    </div>
  );

  if (typeof document === 'undefined') return modalContent;
  return createPortal(modalContent, document.body);
};
