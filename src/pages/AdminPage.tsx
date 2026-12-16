import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Bluetooth,
  Building2,
  Check,
  CreditCard,
  MessageCircle,
  Percent,
  Printer,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
  Unplug,
  Usb,
} from 'lucide-react';
import { useAuth } from '../store/authStore';
import { usePosStore } from '../store/posStore';
import { calculateOrderBill, formatPaiseInr } from '../lib/pricing-tax-engine';
import { buildTestSlipPrintJob } from '../lib/printJobBuilders';
import { NativeBluetoothPickerModal, ThermalPrintModal } from '../components/ThermalPrintModal';
import { PrinterSetupModal } from '../components/PrinterSetupModal';
import { directPrinter } from '../lib/directPrinter';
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
    hardwarePrinter,
    connectUsbPrinter,
    connectBluetoothPrinter,
    disconnectHardwarePrinter,
    printJobsSilently,
    updateRestaurantProfile,
    updatePricingSettings,
    updatePrinterSettings,
    resetDemoData,
    demoResetting,
  } = usePosStore();

  // Restaurant profile draft fields
  const [name, setName] = useState(state.restaurant.name);
  const [address, setAddress] = useState(state.restaurant.address);
  const [gstin, setGstin] = useState(state.restaurant.gstin);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  // Test slip modal state
  const [testPrinterName, setTestPrinterName] = useState<string | null>(null);
  const [showBluetoothPicker, setShowBluetoothPicker] = useState(false);
  const [showPrinterSetup, setShowPrinterSetup] = useState(false);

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

  const handlePrintTestSlip = async (printerLabel: string) => {
    if (hardwarePrinter.connected || hardwarePrinter.transport !== null || hardwarePrinter.savedPrinter !== null) {
      const res = await printJobsSilently([
        buildTestSlipPrintJob(
          state.restaurant,
          hardwarePrinter.deviceName || hardwarePrinter.savedPrinter?.deviceName || printerLabel
        ),
      ]);
      if (res.printed) {
        showToast(`Test slip printed directly to ${res.deviceName || hardwarePrinter.deviceName}`);
        return;
      }
    }
    setTestPrinterName(printerLabel);
  };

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

      {/* 5. Printer Setup (Clean USB & Bluetooth Connect) */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
              <Printer className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-zinc-900">Printer Setup</h2>
              <p className="text-xs text-stone-500">
                {hardwarePrinter.connected
                  ? `Connected: ${hardwarePrinter.deviceName}`
                  : hardwarePrinter.savedPrinter
                  ? `Saved: ${hardwarePrinter.savedPrinter.deviceName} (auto-connects on print)`
                  : 'Connect a USB or Bluetooth printer'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                const ok = await connectUsbPrinter();
                if (ok) showToast('USB printer connected');
              }}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#C2410C] px-4 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412]"
            >
              <Usb className="h-4 w-4" />
              Connect USB Printer
            </button>

            <button
              type="button"
              onClick={async () => {
                if (directPrinter.isNativeAndroidBluetooth()) {
                  setShowBluetoothPicker(true);
                  return;
                }
                const ok = await connectBluetoothPrinter();
                if (ok) showToast('Bluetooth printer connected');
              }}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-zinc-900 px-4 text-xs font-bold text-white shadow-xs transition hover:bg-zinc-800"
            >
              <Bluetooth className="h-4 w-4" />
              Connect Bluetooth Printer
            </button>

            <button
              type="button"
              onClick={() => void handlePrintTestSlip(state.printer.receiptPrinterName)}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 text-xs font-bold text-zinc-800 transition hover:bg-stone-50"
            >
              <Printer className="h-4 w-4" />
              Test Print
            </button>

            <button
              type="button"
              onClick={() => setShowPrinterSetup(true)}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 text-xs font-bold text-zinc-800 transition hover:bg-stone-50"
            >
              <Settings className="h-4 w-4" />
              Printers & Counters
            </button>

            {(hardwarePrinter.connected || hardwarePrinter.savedPrinter) && (
              <button
                type="button"
                onClick={async () => {
                  await disconnectHardwarePrinter();
                  showToast('Printer disconnected');
                }}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 text-xs font-bold text-red-600 transition hover:bg-red-50"
              >
                <Unplug className="h-4 w-4" />
                Disconnect
              </button>
            )}
          </div>
        </div>

        {hardwarePrinter.lastError && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>{hardwarePrinter.lastError}</span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {/* Paper Width */}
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
                    showToast(`Paper size set to ${opt.label}`);
                  }}
                  className={`min-h-[44px] rounded-xl border px-3 text-sm font-bold transition ${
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

          {/* Simple Hardware Toggles */}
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
      </section>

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
            showToast('Bluetooth printer connected');
          }}
        />
      )}

      {showPrinterSetup && (
        <PrinterSetupModal onClose={() => setShowPrinterSetup(false)} />
      )}
    </div>
  );
};
