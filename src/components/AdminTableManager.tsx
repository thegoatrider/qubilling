import React, { useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Plus,
  Printer,
  QrCode,
  Trash2,
  X,
} from 'lucide-react';
import { usePosStore } from '../store/posStore';
import type { RestaurantTable } from '../data/seed';

interface AdminTableManagerProps {
  onNotify: (msg: string) => void;
}

const PUBLIC_WEB_ORIGIN = (
  (import.meta.env.VITE_QUBILLING_PUBLIC_URL as string | undefined)?.trim() ||
  'https://qubilling-pos.fixstay.workers.dev'
).replace(/\/+$/, '');

function getTableOrderUrl(
  params: { outletId?: string | null; ownerId: string },
  tableNumber: number
): string {
  const tenantQuery = params.outletId
    ? `outlet=${encodeURIComponent(params.outletId)}`
    : `r=${encodeURIComponent(params.ownerId)}`;
  const path = `/guest?${tenantQuery}&table=${tableNumber}`;
  if (typeof window === 'undefined') return `${PUBLIC_WEB_ORIGIN}${path}`;

  const { origin, hostname, protocol } = window.location;
  const isLocalOrNative =
    Capacitor.isNativePlatform() ||
    protocol === 'capacitor:' ||
    protocol === 'file:' ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '0.0.0.0';

  return `${isLocalOrNative ? PUBLIC_WEB_ORIGIN : origin}${path}`;
}

/**
 * Generates a high-resolution printable PNG standee card (restaurant name, table label, QR, CTA).
 */
async function buildPrintableQrCardDataUrl(
  restaurantName: string,
  table: RestaurantTable,
  url: string
): Promise<string> {
  const qrDataUrl = await QRCode.toDataURL(url, {
    width: 440,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#18181b', light: '#ffffff' },
  });

  const canvas = document.createElement('canvas');
  const w = 640;
  const h = 840;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return qrDataUrl;

  // Card background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);

  // Subtle border
  ctx.strokeStyle = '#e7e5e4';
  ctx.lineWidth = 4;
  ctx.strokeRect(20, 20, w - 40, h - 40);

  // Top accent bar
  ctx.fillStyle = '#C2410C';
  ctx.fillRect(20, 20, w - 40, 14);

  // Restaurant Name
  ctx.fillStyle = '#18181b';
  ctx.font = 'bold 34px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(restaurantName.slice(0, 32), w / 2, 102);

  // Table pill
  ctx.fillStyle = '#FFF7ED';
  ctx.fillRect(w / 2 - 140, 126, 280, 54);
  ctx.strokeStyle = '#FDBA74';
  ctx.lineWidth = 2;
  ctx.strokeRect(w / 2 - 140, 126, 280, 54);

  ctx.fillStyle = '#C2410C';
  ctx.font = 'bold 28px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
  ctx.fillText(table.label, w / 2, 163);

  // Draw QR image
  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, (w - 440) / 2, 210, 440, 440);
      resolve();
    };
    img.onerror = reject;
    img.src = qrDataUrl;
  });

  // Footer CTA
  ctx.fillStyle = '#18181b';
  ctx.font = 'bold 26px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
  ctx.fillText('Scan to View Menu & Order', w / 2, 704);

  ctx.fillStyle = '#78716c';
  ctx.font = '18px ui-monospace, SFMono-Regular, Menlo, monospace';
  const shortUrl = url.length > 48 ? `${url.slice(0, 45)}...` : url;
  ctx.fillText(shortUrl, w / 2, 748);

  return canvas.toDataURL('image/png');
}

export const AdminTableManager: React.FC<AdminTableManagerProps> = ({ onNotify }) => {
  const { ownerId, outletId, state, addTable, deleteTable } = usePosStore();

  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customNumber, setCustomNumber] = useState('');
  const [customLabel, setCustomLabel] = useState('');
  const [formError, setFormError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [qrMap, setQrMap] = useState<Record<string, string>>({});
  const [activeQrTable, setActiveQrTable] = useState<RestaurantTable | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const nextAvailableNumber = useMemo(() => {
    const maxNum = state.tables.reduce((max, t) => Math.max(max, t.number), 0);
    return maxNum + 1;
  }, [state.tables]);

  const busyTableNumbers = useMemo(() => {
    const set = new Set<number>();
    for (const o of state.orders) {
      if (
        (o.baseStatus === 'held' || o.baseStatus === 'payment_pending') &&
        o.tableNumber != null
      ) {
        set.add(o.tableNumber);
      }
    }
    return set;
  }, [state.orders]);

  // Generate QR data URLs for all configured tables
  useEffect(() => {
    let cancelled = false;
    const generateAll = async () => {
      const nextMap: Record<string, string> = {};
      await Promise.all(
        state.tables.map(async (table) => {
          const url = getTableOrderUrl({ outletId, ownerId }, table.number);
          try {
            nextMap[table.id] = await QRCode.toDataURL(url, {
              width: 280,
              margin: 1,
              errorCorrectionLevel: 'M',
              color: { dark: '#18181b', light: '#ffffff' },
            });
          } catch {
            // ignore QR generation failure
          }
        })
      );
      if (!cancelled) {
        setQrMap(nextMap);
      }
    };
    void generateAll();
    return () => {
      cancelled = true;
    };
  }, [state.tables, outletId, ownerId]);

  const handleQuickAddTable = () => {
    const created = addTable();
    if (created) {
      onNotify(`Added ${created.label} — QR code ready`);
      setActiveQrTable(created);
    }
  };

  const handleCustomAddTable = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const parsedNum = customNumber.trim()
      ? parseInt(customNumber.trim(), 10)
      : nextAvailableNumber;

    if (!Number.isFinite(parsedNum) || parsedNum < 1 || parsedNum > 999) {
      setFormError('Enter a valid table number (1–999).');
      return;
    }

    const created = addTable({
      number: parsedNum,
      label: customLabel.trim() || `Table ${parsedNum}`,
    });

    if (!created) {
      setFormError(`Table #${parsedNum} already exists.`);
      return;
    }

    onNotify(`Added ${created.label} — QR code ready`);
    setCustomNumber('');
    setCustomLabel('');
    setShowCustomForm(false);
    setActiveQrTable(created);
  };

  const handleDeleteTable = (table: RestaurantTable) => {
    if (busyTableNumbers.has(table.number) && confirmDeleteId !== table.id) {
      setConfirmDeleteId(table.id);
      return;
    }
    deleteTable(table.id);
    setConfirmDeleteId(null);
    if (activeQrTable?.id === table.id) {
      setActiveQrTable(null);
    }
    onNotify(`Deleted ${table.label}`);
  };

  const handleCopyLink = async (table: RestaurantTable) => {
    const url = getTableOrderUrl({ outletId, ownerId }, table.number);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(table.id);
      onNotify(`Copied customer order link for ${table.label}`);
      setTimeout(() => setCopiedId((prev) => (prev === table.id ? null : prev)), 2000);
    } catch {
      onNotify(`Link: ${url}`);
    }
  };

  const handleDownloadQrCard = async (table: RestaurantTable) => {
    const url = getTableOrderUrl({ outletId, ownerId }, table.number);
    const dataUrl = await buildPrintableQrCardDataUrl(state.restaurant.name, table, url);
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${table.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-qr.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    onNotify(`Downloaded QR standee PNG for ${table.label}`);
  };

  const handlePrintQrCard = async (table: RestaurantTable) => {
    const url = getTableOrderUrl({ outletId, ownerId }, table.number);
    const dataUrl = await buildPrintableQrCardDataUrl(state.restaurant.name, table, url);
    const popup = window.open('', '_blank', 'width=560,height=740');
    if (!popup) {
      await handleDownloadQrCard(table);
      return;
    }
    popup.document.write(`<!doctype html>
<html>
  <head>
    <title>${table.label} QR Code — ${state.restaurant.name}</title>
    <style>
      body { margin: 0; display: flex; align-items: center; justify-content: center; min-height: 100vh; background: #fff; font-family: sans-serif; }
      img { max-width: 92vw; max-height: 92vh; height: auto; }
      @media print { @page { margin: 10mm; } body { min-height: auto; } img { width: 100mm; } }
    </style>
  </head>
  <body>
    <img src="${dataUrl}" alt="${table.label} QR Code" onload="window.focus(); window.print();" />
  </body>
</html>`);
    popup.document.close();
  };

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
            <QrCode className="h-5 w-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-zinc-900">Tables &amp; Customer Order QR Codes</h2>
              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-700 tabular-nums">
                {state.tables.length} {state.tables.length === 1 ? 'table' : 'tables'}
              </span>
            </div>
            <p className="text-xs text-stone-500">
              Add or delete tables. Every table gets a live QR code linking customers directly to order from that table.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setShowCustomForm((prev) => !prev);
              setFormError('');
            }}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 text-xs font-bold text-zinc-800 transition hover:bg-stone-50"
          >
            Custom Table
          </button>
          <button
            type="button"
            onClick={handleQuickAddTable}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#C2410C] px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412]"
          >
            <Plus className="h-4 w-4" />
            Add Table {nextAvailableNumber}
          </button>
        </div>
      </div>

      {/* Optional Custom Table Form */}
      {showCustomForm && (
        <form
          onSubmit={handleCustomAddTable}
          className="mb-4 rounded-2xl border border-orange-200 bg-orange-50/40 p-4"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <h3 className="text-xs font-extrabold tracking-wider text-[#C2410C] uppercase">
              Add Custom Table &amp; Generate QR
            </h3>
            <button
              type="button"
              onClick={() => setShowCustomForm(false)}
              className="text-stone-400 hover:text-zinc-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            <div className="sm:col-span-3">
              <label className="mb-1 block text-xs font-semibold text-stone-600">
                Table Number *
              </label>
              <input
                type="number"
                min="1"
                max="999"
                step="1"
                value={customNumber}
                onChange={(e) => {
                  setCustomNumber(e.target.value);
                  setFormError('');
                }}
                placeholder={String(nextAvailableNumber)}
                className="h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm font-bold tabular-nums outline-none focus:border-[#C2410C]"
              />
            </div>
            <div className="sm:col-span-6">
              <label className="mb-1 block text-xs font-semibold text-stone-600">
                Display Label (optional)
              </label>
              <input
                type="text"
                maxLength={30}
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                placeholder={`e.g. Table ${customNumber || nextAvailableNumber}, Patio 1, VIP Booth`}
                className="h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm font-semibold text-zinc-900 outline-none focus:border-[#C2410C]"
              />
            </div>
            <div className="flex items-end sm:col-span-3">
              <button
                type="submit"
                className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-[#C2410C] px-4 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412]"
              >
                <QrCode className="h-4 w-4" />
                Add &amp; Get QR
              </button>
            </div>
          </div>
          {formError && <p className="mt-2 text-xs font-semibold text-red-600">{formError}</p>}
        </form>
      )}

      {/* Tables + QR Grid */}
      {state.tables.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50/70 px-4 py-8 text-center text-xs text-stone-500">
          No tables configured yet. Click &ldquo;Add Table {nextAvailableNumber}&rdquo; above to create a table and generate its QR code.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {state.tables.map((table) => {
            const qrSrc = qrMap[table.id];
            const orderUrl = getTableOrderUrl({ outletId, ownerId }, table.number);
            const isBusy = busyTableNumbers.has(table.number);
            const isConfirming = confirmDeleteId === table.id;

            return (
              <div
                key={table.id}
                className="flex flex-col justify-between rounded-2xl border border-stone-200 bg-stone-50/40 p-3.5 transition hover:border-stone-300 hover:bg-white"
              >
                {/* Card Header */}
                <div className="mb-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex h-6 min-w-[28px] items-center justify-center rounded-lg bg-[#C2410C] px-1.5 text-xs font-extrabold text-white tabular-nums">
                        T{table.number}
                      </span>
                      <span className="truncate text-sm font-bold text-zinc-900">
                        {table.label}
                      </span>
                    </div>
                    {isBusy && (
                      <span className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
                        Occupied
                      </span>
                    )}
                  </div>

                  {isConfirming ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleDeleteTable(table)}
                        className="rounded-md bg-red-600 px-2 py-1 text-[10px] font-bold text-white"
                      >
                        Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-md p-1 text-stone-400 hover:bg-stone-100"
                        aria-label="Cancel delete"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleDeleteTable(table)}
                      title={`Delete ${table.label}`}
                      aria-label={`Delete ${table.label}`}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-stone-200 bg-white text-stone-400 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Live Scannable QR Thumbnail */}
                <button
                  type="button"
                  onClick={() => setActiveQrTable(table)}
                  title="Click to enlarge or print QR code"
                  className="mx-auto mb-2.5 flex h-36 w-36 items-center justify-center overflow-hidden rounded-xl border border-stone-200 bg-white p-2 shadow-2xs transition hover:border-[#C2410C]"
                >
                  {qrSrc ? (
                    <img
                      src={qrSrc}
                      alt={`QR code for ${table.label}`}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <QrCode className="h-10 w-10 text-stone-300" />
                  )}
                </button>

                {/* Link preview */}
                <p
                  className="mb-2.5 truncate rounded-lg bg-white px-2 py-1 text-center font-mono-receipt text-[10px] text-stone-500 ring-1 ring-stone-200/70"
                  title={orderUrl}
                >
                  /guest?table={table.number}
                </p>

                {/* Quick Actions */}
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setActiveQrTable(table)}
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-zinc-900 px-2 text-[11px] font-bold text-white transition hover:bg-[#C2410C]"
                  >
                    <QrCode className="h-3 w-3" />
                    View
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadQrCard(table)}
                    title="Download printable QR PNG"
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-stone-200 bg-white px-2 text-[11px] font-semibold text-zinc-700 transition hover:bg-stone-50"
                  >
                    <Download className="h-3 w-3" />
                    PNG
                  </button>
                  <a
                    href={orderUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`Open customer menu for ${table.label}`}
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-orange-200 bg-orange-50 px-2 text-[11px] font-bold text-[#C2410C] transition hover:bg-[#C2410C] hover:text-white"
                  >
                    <ExternalLink className="h-3 w-3" />
                    Order
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Full-Size QR Standee Modal */}
      {activeQrTable && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 p-4 backdrop-blur-xs"
          onClick={() => setActiveQrTable(null)}
        >
          <div
            className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-extrabold text-zinc-900">
                  {activeQrTable.label} — Customer Order QR
                </h3>
                <p className="text-[11px] text-stone-500">
                  Scan with any phone camera to order from {activeQrTable.label}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveQrTable(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 hover:bg-stone-100 hover:text-zinc-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 text-center">
              <div className="mx-auto rounded-2xl border-2 border-stone-200 bg-white p-4 shadow-xs">
                <p className="text-xs font-extrabold tracking-wide text-zinc-900 uppercase">
                  {state.restaurant.name}
                </p>
                <span className="mt-1.5 inline-block rounded-lg bg-orange-50 px-3 py-1 text-xs font-extrabold text-[#C2410C] ring-1 ring-orange-200">
                  {activeQrTable.label}
                </span>

                <div className="mx-auto my-3 flex h-56 w-56 items-center justify-center">
                  {qrMap[activeQrTable.id] ? (
                    <img
                      src={qrMap[activeQrTable.id]}
                      alt={`QR Code for ${activeQrTable.label}`}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <QrCode className="h-16 w-16 text-stone-300" />
                  )}
                </div>

                <p className="text-xs font-bold text-zinc-800">Scan to View Menu &amp; Order</p>
              </div>

              {/* Ordering URL + Copy */}
              <div className="mt-3 flex items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-left">
                <span className="min-w-0 flex-1 truncate font-mono-receipt text-[11px] text-stone-600">
                  {getTableOrderUrl({ outletId, ownerId }, activeQrTable.number)}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyLink(activeQrTable)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-bold text-zinc-700 ring-1 ring-stone-200 hover:bg-stone-100"
                >
                  {copiedId === activeQrTable.id ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy
                    </>
                  )}
                </button>
              </div>

              {/* Modal Actions */}
              <div className="mt-4 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownloadQrCard(activeQrTable)}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#C2410C] px-3 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412]"
                >
                  <Download className="h-4 w-4" />
                  Download PNG
                </button>
                <button
                  type="button"
                  onClick={() => void handlePrintQrCard(activeQrTable)}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-zinc-900 px-3 text-xs font-bold text-white shadow-xs transition hover:bg-zinc-800"
                >
                  <Printer className="h-4 w-4" />
                  Print Standee
                </button>
              </div>

              <a
                href={getTableOrderUrl({ outletId, ownerId }, activeQrTable.number)}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 text-xs font-bold text-zinc-700 transition hover:border-[#C2410C] hover:text-[#C2410C]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open Customer Ordering Page ({activeQrTable.label})
              </a>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
