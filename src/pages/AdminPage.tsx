import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import {
  AlertTriangle,
  Banknote,
  Building2,
  Check,
  CreditCard,
  ImagePlus,
  MessageCircle,
  Percent,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Settings,
  Smartphone,
  Sparkles,
  Split,
  Trash2,
} from 'lucide-react';
import {
  ALL_BASE_PAYMENT_MODES,
  normalizeAcceptedPaymentModes,
  type PaymentMode,
} from '../data/seed';
import { useAuth } from '../store/authStore';
import { usePosStore } from '../store/posStore';
import { calculateOrderBill, formatPaiseInr } from '../lib/pricing-tax-engine';
import { PrinterManagerPanel } from '../components/PrinterManagerPanel';
import { processBillImageUpload } from '../lib/billImageUtils';
import { WHATSAPP_RENEW_URL } from '../lib/subscriptionService';
import { AdminMenuManager } from '../components/AdminMenuManager';
import { AdminInventoryManager } from '../components/AdminInventoryManager';
import { AdminTableManager } from '../components/AdminTableManager';
import { AdminOutletManager } from '../components/AdminOutletManager';
import { AdminStaffManager } from '../components/AdminStaffManager';

const GST_PRESETS = [0, 5, 12, 18] as const;
const SC_PRESETS = [0, 5, 10] as const;

export const AdminPage: React.FC = () => {
  const {
    user,
    activeOrg,
    activeOutlet,
    isDemoEngine,
    rolePermissions,
    subscriptionCache,
    subscriptionAccess,
    subscriptionChecking,
    refreshSubscription,
  } = useAuth();
  const {
    state,
    multiPrinterState,
    updateRestaurantProfile,
    updatePricingSettings,
    updatePrinterSettings,
    resetDemoData,
    demoResetting,
  } = usePosStore();
  const [billAssetError, setBillAssetError] = useState<string | null>(null);

  // Restaurant profile draft fields
  const [name, setName] = useState(state.restaurant.name);
  const [address, setAddress] = useState(state.restaurant.address);
  const [gstin, setGstin] = useState(state.restaurant.gstin);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  // Sync local inputs if edited from header or another tab
  useEffect(() => {
    setName(state.restaurant.name);
    setAddress(state.restaurant.address);
    setGstin(state.restaurant.gstin);
  }, [state.restaurant]);

  const showToast = (msg: string) => {
    setSavedToast(msg);
    setTimeout(() => setSavedToast(null), 2400);
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    updateRestaurantProfile({ name, address, gstin });
    showToast('Restaurant profile saved & synced across all tabs');
  };

  const handleBillLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBillAssetError(null);
    try {
      const processed = await processBillImageUpload(file, {
        maxWidth: 128,
        maxHeight: 52,
        label: 'Bill Logo',
      });
      updatePrinterSettings({
        billLogoDataUrl: processed.dataUrl,
        billLogoEscPos: processed.raster,
      });
      showToast(`Bill logo saved (${processed.width}×${processed.height}px)`);
    } catch (err: unknown) {
      setBillAssetError(err instanceof Error ? err.message : 'Failed to process bill logo.');
    }
  };

  const handlePaymentQrUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBillAssetError(null);
    try {
      const processed = await processBillImageUpload(file, {
        maxWidth: 112,
        maxHeight: 112,
        label: 'Payment QR',
      });
      updatePrinterSettings({
        paymentQrDataUrl: processed.dataUrl,
        paymentQrEscPos: processed.raster,
      });
      showToast(`Payment QR saved (${processed.width}×${processed.height}px)`);
    } catch (err: unknown) {
      setBillAssetError(err instanceof Error ? err.message : 'Failed to process payment QR.');
    }
  };

  // Live ₹1,000 sample bill calculation preview
  const samplePreview = calculateOrderBill(
    [
      {
        menuItemId: 'sample',
        name: 'Sample ₹1,000 Order',
        quantity: 1,
        unitPricePaise: 100000,
        station: 'food',
      },
    ],
    state.pricing
  );

  if (!rolePermissions.canAccessAdmin) {
    return <Navigate to={rolePermissions.homeRoute} replace />;
  }

  return (
    <div className="mx-auto max-w-[1160px] space-y-5 px-3 py-5 sm:px-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Settings className="h-5 w-5 text-[#C2410C]" />
            <h1 className="text-lg font-extrabold tracking-tight text-zinc-900">
              Admin Setup &amp; Configuration
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-stone-500">
            Configure restaurant details, GST rate, service charge, and thermal printers. Changes sync live to POS, Kitchen, Guest, and Reports.
          </p>
        </div>

        {savedToast && (
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200">
            <Check className="h-4 w-4" />
            {savedToast}
          </span>
        )}
      </div>

      {!isDemoEngine && rolePermissions.canManageSubscription && (
        <section className="rounded-2xl border border-stone-200 bg-white px-5 py-4 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <CreditCard className="h-4.5 w-4.5" />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-zinc-900">
                    Subscription &amp; Account Status
                  </h2>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize ${
                      subscriptionAccess.allowed
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-red-50 text-red-700'
                    }`}
                  >
                    {subscriptionCache?.status || subscriptionAccess.status}
                  </span>
                </div>
                <p className="mt-1 text-xs text-stone-600">
                  {user?.email ? (
                    <>
                      Account: <strong className="text-zinc-900">{user.email}</strong> ·{' '}
                    </>
                  ) : null}
                  Plan:{' '}
                  <strong className="text-zinc-900">
                    {subscriptionCache?.plan_name ||
                      (subscriptionCache?.status === 'trial' ? 'Free Trial' : 'Standard')}
                  </strong>
                  {' · '}
                  Expires:{' '}
                  <strong className="text-zinc-900">
                    {subscriptionCache?.expires_at
                      ? new Date(subscriptionCache.expires_at).toLocaleDateString(undefined, {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })
                      : 'No expiry'}
                  </strong>
                  {subscriptionAccess.daysRemaining !== null && (
                    <>
                      {' · '}
                      <strong
                        className={
                          subscriptionAccess.daysRemaining <= 7
                            ? 'text-amber-700'
                            : 'text-zinc-900'
                        }
                      >
                        {subscriptionAccess.daysRemaining === 0
                          ? 'Expires today'
                          : `${subscriptionAccess.daysRemaining} day${
                              subscriptionAccess.daysRemaining === 1 ? '' : 's'
                            } remaining`}
                      </strong>
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href={WHATSAPP_RENEW_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-[#16A34A] px-3.5 py-1.5 text-xs font-bold text-white shadow-2xs transition hover:bg-[#15803D]"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                <span>Renew / Upgrade</span>
              </a>
              <button
                type="button"
                disabled={subscriptionChecking}
                onClick={() => void refreshSubscription()}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-1.5 text-xs font-semibold text-zinc-800 transition hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${subscriptionChecking ? 'animate-spin' : ''}`} />
                <span>{subscriptionChecking ? 'Checking...' : 'Refresh Status'}</span>
              </button>
            </div>
          </div>

          {subscriptionAccess.daysRemaining !== null && subscriptionAccess.daysRemaining <= 7 && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Your subscription is expiring soon (
                  <strong>
                    {subscriptionAccess.daysRemaining === 0
                      ? 'today'
                      : `in ${subscriptionAccess.daysRemaining} day${
                          subscriptionAccess.daysRemaining === 1 ? '' : 's'
                        }`}
                  </strong>
                  ). Renew via WhatsApp to prevent billing interruption.
                </span>
              </div>
              <a
                href={WHATSAPP_RENEW_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-amber-900 underline hover:text-amber-950"
              >
                Renew on WhatsApp
              </a>
            </div>
          )}
        </section>
      )}

      {isDemoEngine && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-indigo-200 bg-indigo-50/70 px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
              <Sparkles className="h-4.5 w-4.5" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-extrabold text-indigo-950">
                  Qubill Demo Engine Active
                </h2>
                <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                  Complimentary · Isolated RLS
                </span>
              </div>
              <p className="mt-0.5 text-xs text-indigo-900/80">
                Scoped strictly to{' '}
                <strong>{activeOrg?.name || 'Qubill Demo Engine'}</strong>
                {activeOutlet?.name ? ` · ${activeOutlet.name}` : ''}. No real customer data is
                accessible here. Restore sample menu items, tables, stock spend, and completed
                orders anytime before a walkthrough.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={demoResetting}
            onClick={async () => {
              await resetDemoData();
              showToast('Sample demo menu, tables, stock & orders restored');
            }}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${demoResetting ? 'animate-spin' : ''}`} />
            <span>
              {demoResetting ? 'Seeding Sample Data...' : 'Reset / Seed Sample Demo Data'}
            </span>
          </button>
        </section>
      )}

      {rolePermissions.canEditOrgSettings && (
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* 1. Restaurant Identity & GSTIN */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
              <Building2 className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-zinc-900">Restaurant Details</h2>
              <p className="text-xs text-stone-500">
                Appears in the header, guest menu, invoices, and KOT slips
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveProfile} className="space-y-3.5">
            <div>
              <label
                htmlFor="admin-rest-name"
                className="mb-1 block text-xs font-semibold text-stone-600"
              >
                Restaurant Name
              </label>
              <input
                id="admin-rest-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={40}
                required
                className="h-11 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3.5 text-sm font-semibold text-zinc-900 outline-none transition focus:border-[#C2410C] focus:bg-white"
              />
            </div>

            <div>
              <label
                htmlFor="admin-rest-address"
                className="mb-1 block text-xs font-semibold text-stone-600"
              >
                Branch Address (Printed on Receipt)
              </label>
              <input
                id="admin-rest-address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                maxLength={60}
                className="h-11 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3.5 text-sm text-zinc-900 outline-none transition focus:border-[#C2410C] focus:bg-white"
              />
            </div>

            <div>
              <label
                htmlFor="admin-rest-gstin"
                className="mb-1 block text-xs font-semibold text-stone-600"
              >
                Restaurant GSTIN (15-character)
              </label>
              <input
                id="admin-rest-gstin"
                type="text"
                value={gstin}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
                maxLength={15}
                placeholder="29AABCS1429B1Z5"
                className="h-11 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3.5 font-mono-receipt text-sm font-semibold tracking-wider text-zinc-900 uppercase outline-none transition focus:border-[#C2410C] focus:bg-white"
              />
            </div>

            <button
              type="submit"
              className="mt-1 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#C2410C] px-4 text-sm font-bold text-white shadow-xs transition hover:bg-[#9A3412]"
            >
              <Check className="h-4 w-4" />
              Save Restaurant Details
            </button>
          </form>

          {/* Bill Logo & Payment QR Uploads */}
          <div className="mt-5 border-t border-stone-200 pt-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-stone-600">
              Bill Header Logo &amp; Footer Payment QR
            </h3>
            <p className="mt-0.5 text-[11px] text-stone-500">
              Auto-resized to keep thermal bills compact (max 2 MB upload).
            </p>

            {billAssetError && (
              <div className="mt-2.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {billAssetError}
              </div>
            )}

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* Small Logo (Top of Bill) */}
              <div className="rounded-xl border border-stone-200 bg-stone-50/60 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-900">
                    <ImagePlus className="h-3.5 w-3.5 text-[#C2410C]" />
                    Bill Logo (Top)
                  </span>
                  {state.printer.billLogoDataUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        updatePrinterSettings({
                          billLogoDataUrl: undefined,
                          billLogoEscPos: undefined,
                        });
                        showToast('Bill logo removed');
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 hover:text-red-700"
                    >
                      <Trash2 className="h-3 w-3" />
                      Remove
                    </button>
                  )}
                </div>
                <p className="mt-0.5 text-[10px] text-stone-500">
                  Compressed to max 128×52 px (&lt;15 KB) · Top of bill
                </p>
                {state.printer.billLogoDataUrl && (
                  <div className="mt-2 flex h-16 items-center justify-center rounded-lg border border-stone-200 bg-white p-1.5">
                    <img
                      src={state.printer.billLogoDataUrl}
                      alt="Uploaded Bill Logo"
                      className="max-h-12 max-w-[140px] object-contain"
                    />
                  </div>
                )}
                <label className="mt-2.5 flex min-h-[36px] cursor-pointer items-center justify-center rounded-lg border border-stone-300 bg-white px-3 text-xs font-bold text-zinc-800 transition hover:border-[#C2410C] hover:text-[#C2410C]">
                  {state.printer.billLogoDataUrl ? 'Replace Logo' : 'Upload Small Logo'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={(e) => void handleBillLogoUpload(e)}
                    className="hidden"
                  />
                </label>
              </div>

              {/* Payment QR (Bottom of Bill) */}
              <div className="rounded-xl border border-stone-200 bg-stone-50/60 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-900">
                    <QrCode className="h-3.5 w-3.5 text-[#C2410C]" />
                    Payment QR (Bottom)
                  </span>
                  {state.printer.paymentQrDataUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        updatePrinterSettings({
                          paymentQrDataUrl: undefined,
                          paymentQrEscPos: undefined,
                        });
                        showToast('Payment QR removed');
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 hover:text-red-700"
                    >
                      <Trash2 className="h-3 w-3" />
                      Remove
                    </button>
                  )}
                </div>
                <p className="mt-0.5 text-[10px] text-stone-500">
                  Compressed to max 112×112 px (&lt;15 KB) · Bottom of bill
                </p>
                {state.printer.paymentQrDataUrl && (
                  <div className="mt-2 flex h-16 items-center justify-center rounded-lg border border-stone-200 bg-white p-1.5">
                    <img
                      src={state.printer.paymentQrDataUrl}
                      alt="Uploaded Payment QR"
                      className="h-12 w-12 object-contain"
                    />
                  </div>
                )}
                <label className="mt-2.5 flex min-h-[36px] cursor-pointer items-center justify-center rounded-lg border border-stone-300 bg-white px-3 text-xs font-bold text-zinc-800 transition hover:border-[#C2410C] hover:text-[#C2410C]">
                  {state.printer.paymentQrDataUrl ? 'Replace QR' : 'Upload Payment QR'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={(e) => void handlePaymentQrUpload(e)}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          </div>
        </section>

        {/* 2. GST & Service Charge Rules */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
              <Percent className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-zinc-900">GST &amp; Service Charge Rules</h2>
              <p className="text-xs text-stone-500">
                Applies immediately across POS, Open Bills, Guest Orders &amp; Receipts
              </p>
            </div>
          </div>

          <div className="space-y-4">
            {/* GST Rate */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="admin-gst-rate"
                  className="text-xs font-semibold text-stone-600"
                >
                  GST Rate (%) — split equally into CGST + SGST
                </label>
                <span className="text-xs font-bold text-[#C2410C] tabular-nums">
                  {(state.pricing.foodGstPercent / 2).toFixed(1)}% +{' '}
                  {(state.pricing.foodGstPercent / 2).toFixed(1)}%
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {GST_PRESETS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => {
                      updatePricingSettings({ foodGstPercent: pct });
                      showToast(`GST updated to ${pct}%`);
                    }}
                    className={`min-h-[40px] rounded-xl px-3.5 text-sm font-bold transition tabular-nums ${
                      state.pricing.foodGstPercent === pct
                        ? 'bg-[#C2410C] text-white shadow-xs'
                        : 'border border-stone-200 bg-stone-50 text-stone-700 hover:border-stone-300'
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
                <div className="relative w-28">
                  <input
                    id="admin-gst-rate"
                    type="number"
                    min="0"
                    max="28"
                    step="0.5"
                    value={state.pricing.foodGstPercent}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      updatePricingSettings({
                        foodGstPercent: Number.isFinite(val) ? val : 0,
                      });
                    }}
                    className="h-10 w-full rounded-xl border border-stone-200 px-3 pr-7 text-sm font-bold tabular-nums outline-none focus:border-[#C2410C]"
                  />
                  <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs font-bold text-stone-400">
                    %
                  </span>
                </div>
              </div>
            </div>

            {/* Service Charge Toggle + % */}
            <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-zinc-900">Service Charge</p>
                  <p className="text-xs text-stone-500">
                    Optional charge added before GST (off by default)
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={state.pricing.serviceChargeEnabled}
                  aria-label="Enable service charge"
                  onClick={() => {
                    const next = !state.pricing.serviceChargeEnabled;
                    updatePricingSettings({ serviceChargeEnabled: next });
                    showToast(next ? 'Service charge enabled' : 'Service charge disabled');
                  }}
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                    state.pricing.serviceChargeEnabled ? 'bg-[#C2410C]' : 'bg-stone-300'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                      state.pricing.serviceChargeEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {SC_PRESETS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => {
                      updatePricingSettings({
                        serviceChargePercent: pct,
                        serviceChargeEnabled: pct > 0,
                      });
                      showToast(
                        pct > 0
                          ? `Service charge set to ${pct}%`
                          : 'Service charge set to 0%'
                      );
                    }}
                    className={`min-h-[38px] rounded-xl px-3 text-xs font-bold transition tabular-nums ${
                      state.pricing.serviceChargePercent === pct &&
                      (pct === 0 || state.pricing.serviceChargeEnabled)
                        ? 'bg-zinc-900 text-white'
                        : 'border border-stone-200 bg-white text-stone-700 hover:border-stone-300'
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
                <div className="relative w-24">
                  <input
                    id="admin-sc-rate"
                    type="number"
                    min="0"
                    max="25"
                    step="0.5"
                    value={state.pricing.serviceChargePercent}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      updatePricingSettings({
                        serviceChargePercent: Number.isFinite(val) ? val : 0,
                      });
                    }}
                    aria-label="Service charge percent"
                    className="h-9 w-full rounded-xl border border-stone-200 bg-white px-2.5 pr-6 text-sm font-bold tabular-nums outline-none focus:border-[#C2410C]"
                  />
                  <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs font-bold text-stone-400">
                    %
                  </span>
                </div>
              </div>
            </div>

            {/* Live Math Sanity Preview */}
            <div className="rounded-xl border border-orange-200/80 bg-orange-50/50 p-3.5 text-xs tabular-nums">
              <div className="mb-1.5 flex items-center gap-1.5 font-bold text-[#C2410C]">
                <Sparkles className="h-3.5 w-3.5" />
                Live Calculation Preview on a ₹1,000.00 Bill
              </div>
              <div className="space-y-1 text-stone-600">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="font-semibold text-zinc-800">
                    {formatPaiseInr(samplePreview.subtotalPaise)}
                  </span>
                </div>
                {samplePreview.serviceChargePaise > 0 && (
                  <div className="flex justify-between">
                    <span>Service Charge ({state.pricing.serviceChargePercent}%)</span>
                    <span className="font-semibold text-zinc-800">
                      {formatPaiseInr(samplePreview.serviceChargePaise)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>
                    GST ({state.pricing.foodGstPercent}% ={' '}
                    {(state.pricing.foodGstPercent / 2).toFixed(1)}% CGST +{' '}
                    {(state.pricing.foodGstPercent / 2).toFixed(1)}% SGST)
                  </span>
                  <span className="font-semibold text-zinc-800">
                    {formatPaiseInr(samplePreview.totalGstPaise)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-orange-200 pt-1.5 text-sm font-extrabold text-zinc-900">
                  <span>Final Customer Total</span>
                  <span>{formatPaiseInr(samplePreview.totalGrossPaise)}</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Accepted Payment Modes (POS & Guest QR) */}
        <section className="lg:col-span-2 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
              <CreditCard className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-zinc-900">
                Accepted Payment Modes
              </h2>
              <p className="text-xs text-stone-500">
                Only enabled modes are shown on the POS register and Guest QR ordering
              </p>
            </div>
          </div>

          {(() => {
            const accepted = normalizeAcceptedPaymentModes(
              state.restaurant.acceptedPaymentModes
            );
            const enabledBaseCount = ALL_BASE_PAYMENT_MODES.filter((m) =>
              accepted.includes(m)
            ).length;
            const modeCards: {
              id: PaymentMode;
              label: string;
              hint: string;
              icon: React.ComponentType<{ className?: string }>;
            }[] = [
              { id: 'upi', label: 'UPI', hint: 'POS & Guest QR', icon: Smartphone },
              { id: 'card', label: 'Card', hint: 'POS & Guest QR', icon: CreditCard },
              { id: 'cash', label: 'Cash', hint: 'POS & Guest QR', icon: Banknote },
              {
                id: 'split',
                label: 'Split Payment',
                hint: enabledBaseCount >= 2 ? 'POS register only' : 'Needs 2+ base modes',
                icon: Split,
              },
            ];

            const toggleMode = (modeId: PaymentMode) => {
              const isEnabled = accepted.includes(modeId);
              if (modeId !== 'split' && isEnabled && enabledBaseCount <= 1) {
                showToast('At least one payment mode (UPI, Card, or Cash) must stay enabled');
                return;
              }
              if (modeId === 'split' && !isEnabled && enabledBaseCount < 2) {
                showToast('Enable at least 2 payment modes to use Split Payment');
                return;
              }
              const nextRaw = isEnabled
                ? accepted.filter((m) => m !== modeId)
                : [...accepted, modeId];
              const nextNormalized = normalizeAcceptedPaymentModes(nextRaw);
              updateRestaurantProfile({ acceptedPaymentModes: nextNormalized });
              showToast(
                `${modeId.toUpperCase()} ${isEnabled ? 'disabled' : 'enabled'} for POS & Guest QR`
              );
            };

            return (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {modeCards.map((mc) => {
                  const Icon = mc.icon;
                  const active = accepted.includes(mc.id);
                  const disabled = mc.id === 'split' && enabledBaseCount < 2;
                  return (
                    <button
                      key={mc.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => toggleMode(mc.id)}
                      className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition ${
                        disabled
                          ? 'cursor-not-allowed border-stone-200 bg-stone-50 opacity-55'
                          : active
                          ? 'border-[#C2410C] bg-orange-50/70'
                          : 'border-stone-200 bg-white hover:border-stone-300'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`flex h-9 w-9 items-center justify-center rounded-lg ${
                            active
                              ? 'bg-[#C2410C] text-white'
                              : 'bg-stone-100 text-stone-500'
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <div>
                          <p className="text-sm font-bold text-zinc-900">{mc.label}</p>
                          <p className="text-[11px] text-stone-500">{mc.hint}</p>
                        </div>
                      </div>
                      <span
                        className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full px-0.5 transition-colors ${
                          active ? 'bg-[#C2410C]' : 'bg-stone-300'
                        }`}
                      >
                        <span
                          className={`h-4 w-4 rounded-full bg-white shadow-2xs transition-transform ${
                            active ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })()}
        </section>
      </div>
      )}

      {/* Outlets & Branches (Owner/Admin only) */}
      {rolePermissions.canManageOutlets && <AdminOutletManager onNotify={showToast} />}

      {/* Staff & Roles Management (Owner/Admin only) */}
      {rolePermissions.canManageStaff && <AdminStaffManager onNotify={showToast} />}

      {/* 3. Tables & Customer QR Codes */}
      {rolePermissions.canManageMenuAndInventory && <AdminTableManager onNotify={showToast} />}

      {/* 4. Stock Spend Variables */}
      {rolePermissions.canManageMenuAndInventory && <AdminInventoryManager onNotify={showToast} />}

      {/* 5. Menu Management (Add, Delete, Clear All, CSV / Bulk Load) */}
      {rolePermissions.canManageMenuAndInventory && <AdminMenuManager onNotify={showToast} />}

      {/* 5. Printers & Counter Routing */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
        <div className="mb-4 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
            <Printer className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-zinc-900">
              Printers &amp; Counter Routing
            </h2>
            <p className="text-xs text-stone-500">
              {multiPrinterState.anyConnected
                ? `${multiPrinterState.profiles.filter((p) => p.connected).length} connected · ${multiPrinterState.profiles.length} configured`
                : multiPrinterState.anySaved
                ? `${multiPrinterState.profiles.length} saved printer(s) · auto-connects on print`
                : 'Connect one or more USB / Bluetooth thermal printers and assign counters'}
            </p>
          </div>
        </div>

        <PrinterManagerPanel onNotify={showToast} />
      </section>
    </div>
  );
};
