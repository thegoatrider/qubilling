import React, { useState } from 'react';
import {
  AlertCircle,
  Bluetooth,
  Check,
  Printer,
  RefreshCw,
  Trash2,
  Usb,
} from 'lucide-react';
import { usePosStore } from '../store/posStore';
import { directPrinter } from '../lib/directPrinter';
import { PRINTER_COUNTER_OPTIONS } from '../lib/multiPrinter';
import {
  SUPPORTED_PRINTER_CATALOG,
  formatPrinterSizeAndResolution,
  getDefaultSpecForColumns,
  type PrinterColumns,
  type PrinterDpi,
} from '../lib/printerProfiles';
import { buildTestSlipPrintJob } from '../lib/printJobBuilders';
import { NativeBluetoothPickerModal, ThermalPrintModal } from './ThermalPrintModal';

interface PrinterManagerPanelProps {
  onNotify?: (msg: string) => void;
  onSubModalChange?: (open: boolean) => void;
}

export const PrinterManagerPanel: React.FC<PrinterManagerPanelProps> = ({
  onNotify,
  onSubModalChange,
}) => {
  const {
    state,
    hardwarePrinter,
    multiPrinterState,
    connectUsbPrinter,
    connectBluetoothPrinter,
    togglePrinterCounter,
    setPrinterProfileSpec,
    reconnectPrinterProfile,
    disconnectPrinterProfile,
    removePrinterProfile,
    printTestSlipToProfile,
    printJobsSilently,
    updatePrinterSettings,
  } = usePosStore();

  const [localToast, setLocalToast] = useState<string | null>(null);
  const [showBluetoothPicker, setShowBluetoothPicker] = useState(false);
  const [testPrinterName, setTestPrinterName] = useState<string | null>(null);

  const notify = (msg: string) => {
    if (onNotify) {
      onNotify(msg);
    } else {
      setLocalToast(msg);
      setTimeout(() => setLocalToast(null), 2400);
    }
  };

  const openBtPicker = (open: boolean) => {
    setShowBluetoothPicker(open);
    onSubModalChange?.(open || Boolean(testPrinterName));
  };

  const openTestPreview = (name: string | null) => {
    setTestPrinterName(name);
    onSubModalChange?.(showBluetoothPicker || Boolean(name));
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
      openTestPreview(profile?.name || label);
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
    openTestPreview(label);
  };

  return (
    <div className="space-y-4">
      {!onNotify && localToast && (
        <div className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200">
          <Check className="h-4 w-4 shrink-0" />
          <span>{localToast}</span>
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
              openBtPicker(true);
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
          <p className="text-xs font-bold tracking-wide text-stone-600 uppercase">
            Connected Printers &amp; Counter Assignment
          </p>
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
                    <p className="text-[10px] font-medium text-stone-500">
                      {formatPrinterSizeAndResolution(profile.resolvedSpec)}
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

              <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-stone-200/70 pt-2.5">
                <label className="text-[11px] font-semibold text-stone-500">
                  Printer Model:
                  <select
                    value={profile.modelId || profile.resolvedSpec.id}
                    onChange={(e) => {
                      setPrinterProfileSpec(profile.id, { modelId: e.target.value });
                      notify('Printer model & resolution updated');
                    }}
                    className="ml-1.5 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] font-semibold text-zinc-800"
                  >
                    <option value="generic_80mm">Generic 80mm Thermal (48 cols · 203 DPI)</option>
                    <option value="generic_2inch">Generic 2-inch Thermal (32 cols · 203 DPI)</option>
                    <option value="generic_76mm">Generic 76mm Dot-Matrix (40 cols · 160 DPI)</option>
                    {SUPPORTED_PRINTER_CATALOG.map((spec) => (
                      <option key={spec.id} value={spec.id}>
                        {spec.brand} {spec.model} ({spec.paperLabel} · {spec.dpi} DPI)
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-[11px] font-semibold text-stone-500">
                  Size:
                  <select
                    value={profile.resolvedSpec.columns}
                    onChange={(e) => {
                      const cols = Number(e.target.value) as PrinterColumns;
                      const def = getDefaultSpecForColumns(cols);
                      setPrinterProfileSpec(profile.id, {
                        paperWidth: cols,
                        dpi: def.dpi,
                        technology: def.technology,
                      });
                    }}
                    className="ml-1 rounded-lg border border-stone-200 bg-white px-1.5 py-1 text-[11px] font-semibold text-zinc-800"
                  >
                    <option value={48}>80mm (48 cols)</option>
                    <option value={40}>76mm (40 cols)</option>
                    <option value={32}>2-inch (32 cols)</option>
                  </select>
                </label>
                <label className="text-[11px] font-semibold text-stone-500">
                  DPI:
                  <select
                    value={profile.resolvedSpec.dpi}
                    onChange={(e) =>
                      setPrinterProfileSpec(profile.id, {
                        dpi: Number(e.target.value) as PrinterDpi,
                      })
                    }
                    className="ml-1 rounded-lg border border-stone-200 bg-white px-1.5 py-1 text-[11px] font-semibold text-zinc-800"
                  >
                    <option value={203}>203 DPI</option>
                    <option value={180}>180 DPI</option>
                    <option value={160}>160 DPI (Impact)</option>
                  </select>
                </label>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-stone-200/70 pt-2">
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
          No hardware printers added yet. Connect a USB or Bluetooth printer above to assign
          it to POS / Bills, Kitchen, Bar, or Dessert counters.
        </div>
      )}

      {/* Paper Size, Resolution & Hardware Toggles */}
      <div className="space-y-3 border-t border-stone-100 pt-4">
        <div>
          <p className="mb-1.5 text-xs font-semibold text-stone-600">
            Default Paper Size &amp; Printer Type
          </p>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                {
                  cols: 32 as const,
                  dpi: 203 as const,
                  tech: 'thermal' as const,
                  modelId: 'generic_2inch',
                  label: '2-inch Roll',
                  sub: '32 cols · 203 DPI',
                },
                {
                  cols: 40 as const,
                  dpi: 160 as const,
                  tech: 'dot_matrix' as const,
                  modelId: 'generic_76mm',
                  label: '76mm Impact',
                  sub: '40 cols · 160 DPI',
                },
                {
                  cols: 48 as const,
                  dpi: 203 as const,
                  tech: 'thermal' as const,
                  modelId: 'generic_80mm',
                  label: '80mm (3-inch)',
                  sub: '48 cols · 203 DPI',
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.cols}
                type="button"
                onClick={() => {
                  updatePrinterSettings({
                    paperWidth: opt.cols,
                    printerDpi: opt.dpi,
                    printerTechnology: opt.tech,
                    printerModelId: opt.modelId,
                  });
                  notify(`Paper size set to ${opt.label}`);
                }}
                className={`min-h-[44px] rounded-xl border px-2 py-1.5 text-center transition ${
                  state.printer.paperWidth === opt.cols
                    ? 'border-[#C2410C] bg-orange-50/70 text-[#C2410C]'
                    : 'border-stone-200 bg-stone-50/50 text-zinc-800 hover:border-stone-300'
                }`}
              >
                <span className="block text-xs font-bold">{opt.label}</span>
                <span className="block text-[10px] font-medium opacity-75">{opt.sub}</span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-xs font-semibold text-stone-600">
            Print Resolution (DPI)
          </p>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { dpi: 203 as const, label: '203 DPI', sub: 'Standard Thermal' },
                { dpi: 180 as const, label: '180 DPI', sub: 'Epson Thermal' },
                { dpi: 160 as const, label: '160 DPI', sub: 'Dot-Matrix' },
              ] as const
            ).map((res) => (
              <button
                key={res.dpi}
                type="button"
                onClick={() => {
                  updatePrinterSettings({
                    printerDpi: res.dpi,
                    printerTechnology: res.dpi === 160 ? 'dot_matrix' : 'thermal',
                  });
                  notify(`Resolution set to ${res.label}`);
                }}
                className={`min-h-[40px] rounded-xl border px-2 py-1 text-center transition ${
                  (state.printer.printerDpi ?? 203) === res.dpi
                    ? 'border-[#C2410C] bg-orange-50/70 text-[#C2410C]'
                    : 'border-stone-200 bg-stone-50/50 text-zinc-800 hover:border-stone-300'
                }`}
              >
                <span className="block text-xs font-bold">{res.label}</span>
                <span className="block text-[10px] font-medium opacity-75">{res.sub}</span>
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

      {testPrinterName && (
        <ThermalPrintModal
          restaurant={state.restaurant}
          testSlipPrinterName={testPrinterName}
          initialTab="test"
          onClose={() => openTestPreview(null)}
        />
      )}

      {showBluetoothPicker && (
        <NativeBluetoothPickerModal
          useMultiPrinter
          onClose={() => openBtPicker(false)}
          onConnected={() => {
            openBtPicker(false);
            notify('Bluetooth printer connected');
          }}
        />
      )}
    </div>
  );
};
