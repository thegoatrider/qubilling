import React, { useEffect, useMemo, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AlertTriangle, Download, ExternalLink, LogOut, ShieldAlert, X } from 'lucide-react';
import { AuthProvider, useAuth } from './store/authStore';
import { PosStoreProvider } from './store/posStore';
import { QUBILL_BILLING_URL } from './lib/qubillApi';
import { AppHeader } from './components/AppHeader';
import { PaywallScreen } from './components/PaywallScreen';
import { SubscriptionLockScreen } from './components/SubscriptionLockScreen';
import { PosPage } from './pages/PosPage';
import { KitchenPage } from './pages/KitchenPage';
import { GuestPage } from './pages/GuestPage';
import { ReportsPage } from './pages/ReportsPage';
import { AdminPage } from './pages/AdminPage';
import { LoginPage } from './pages/LoginPage';
import { installGlobalClickHaptics } from './lib/haptics';
import { applyOtaUpdateNow, checkForOtaUpdate, markOtaBundleReady } from './lib/otaUpdater';

const ProtectedStaffApp: React.FC = () => {
  const {
    user,
    loading,
    bootstrap,
    bootstrapLoading,
    activeOrg,
    activeOutlet,
    rolePermissions,
    isStaffDeactivated,
    isDemoEngine,
    canBill,
    subscriptionCache,
    subscriptionAccess,
    subscriptionChecking,
    refreshSubscription,
    isPasswordRecovery,
    signOut,
  } = useAuth();

  const [expiryBannerDismissed, setExpiryBannerDismissed] = useState(false);

  const effectiveOwnerId = activeOrg?.owner_id || user?.id || '';
  const organizationId = activeOrg?.id ?? null;
  const outletId = activeOutlet?.id ?? null;

  const defaultProfile = useMemo(() => {
    const meta = (user?.user_metadata || {}) as Record<string, unknown>;
    const metaName =
      (typeof meta.restaurant_name === 'string' && meta.restaurant_name.trim()) ||
      (typeof meta.business_name === 'string' && meta.business_name.trim()) ||
      (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
      undefined;

    const outletAddress = [activeOutlet?.address, activeOutlet?.city]
      .filter((part): part is string => Boolean(part && part.trim()))
      .join(', ');

    const subRest = subscriptionCache?.restaurant;

    return {
      name:
        subRest?.name?.trim() ||
        activeOutlet?.name?.trim() ||
        activeOrg?.name?.trim() ||
        metaName,
      address: subRest?.address?.trim() || outletAddress || undefined,
      gstin:
        subRest?.gstin?.trim() ||
        activeOutlet?.gstin?.trim() ||
        activeOrg?.gstin?.trim() ||
        undefined,
    };
  }, [user?.user_metadata, activeOrg, activeOutlet, subscriptionCache]);

  if (
    loading ||
    (user && ((bootstrapLoading && !bootstrap) || (subscriptionChecking && !subscriptionCache)))
  ) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F6F3]">
        <div className="text-center">
          <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-3 border-stone-200 border-t-[#C2410C]" />
          <p className="text-xs font-semibold text-stone-500">
            {loading ? 'Checking session...' : 'Loading restaurant workspace...'}
          </p>
        </div>
      </div>
    );
  }

  if (isPasswordRecovery) {
    return <LoginPage initialMode="recovery" />;
  }

  if (!user) {
    return <LoginPage />;
  }

  if (isStaffDeactivated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F6F3] px-4 py-10">
        <div className="w-full max-w-md rounded-3xl border border-stone-200 bg-white p-7 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-600 ring-1 ring-red-200">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-extrabold tracking-tight text-zinc-900">
            Account Deactivated
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-stone-600">
            Your staff access for this organization has been deactivated by an Owner or Admin.
            Please contact your manager if you need access restored.
          </p>
          <button
            type="button"
            onClick={() => void signOut()}
            className="mt-6 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-zinc-900 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-zinc-800"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    );
  }

  const license = activeOrg?.license ?? null;
  const subscription = activeOrg?.subscription ?? null;
  const isSubscriptionLocked = !isDemoEngine && !subscriptionAccess.allowed;
  const isPaywalled = !isDemoEngine && !canBill;
  const showExpiryBanner =
    !isDemoEngine &&
    !isSubscriptionLocked &&
    subscriptionAccess.showExpiryBanner &&
    !expiryBannerDismissed;
  const formattedExpiryDate = subscriptionAccess.expiresAt
    ? new Date(subscriptionAccess.expiresAt).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : null;
  const showGraceBanner =
    !isDemoEngine &&
    canBill &&
    rolePermissions.canViewBillingLinks &&
    (license?.effective_status === 'grace' || subscription?.status === 'past_due');
  const billingUrl = license?.payment_url || QUBILL_BILLING_URL;
  const allowDataExport = license?.allow_data_export !== false;

  return (
    <PosStoreProvider
      key={`${effectiveOwnerId}:${outletId || 'default'}`}
      ownerId={effectiveOwnerId}
      organizationId={organizationId}
      outletId={outletId}
      isSingleOutlet={!activeOrg || activeOrg.outlets.length <= 1}
      isPrimaryOutlet={Boolean(activeOutlet?.is_primary)}
      isDemoEngine={isDemoEngine}
      defaultProfile={defaultProfile}
    >
      <div className="min-h-screen bg-[#F7F6F3] text-zinc-900">
        <AppHeader />
        {showExpiryBanner && formattedExpiryDate && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-900">
            <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Your subscription expires on <strong>{formattedExpiryDate}</strong>
                  {subscriptionAccess.daysRemaining !== null
                    ? ` (${subscriptionAccess.daysRemaining} day${
                        subscriptionAccess.daysRemaining === 1 ? '' : 's'
                      } remaining).`
                    : '.'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setExpiryBannerDismissed(true)}
                className="rounded-md p-1 text-amber-700 transition hover:bg-amber-100"
                aria-label="Dismiss expiry warning"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
        {showGraceBanner && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-900">
            <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Your Qubill subscription is in grace period. Renew soon to avoid billing
                  interruption.
                </span>
              </div>
              <a
                href={billingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1 text-xs font-bold text-white transition hover:bg-amber-700"
              >
                <span>Manage Billing</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        )}
        <main>
          {isSubscriptionLocked ? (
            <SubscriptionLockScreen
              reason={subscriptionAccess.reason}
              planName={subscriptionAccess.planName}
              expiresAt={subscriptionAccess.expiresAt}
              checking={subscriptionChecking}
              onRetry={() => void refreshSubscription()}
            />
          ) : (
            <Routes>
            <Route
              path="/"
              element={
                !rolePermissions.canAccessPos ? (
                  <Navigate to={rolePermissions.homeRoute} replace />
                ) : isPaywalled ? (
                  <PaywallScreen />
                ) : (
                  <PosPage />
                )
              }
            />
            <Route
              path="/kitchen"
              element={
                !rolePermissions.canAccessKds ? (
                  <Navigate to={rolePermissions.homeRoute} replace />
                ) : isPaywalled ? (
                  <PaywallScreen />
                ) : (
                  <KitchenPage />
                )
              }
            />
            <Route
              path="/reports"
              element={
                !rolePermissions.canAccessReports || (isPaywalled && !allowDataExport) ? (
                  <Navigate to={rolePermissions.homeRoute} replace />
                ) : (
                  <ReportsPage />
                )
              }
            />
            <Route
              path="/admin"
              element={
                !rolePermissions.canAccessAdmin ? (
                  <Navigate to={rolePermissions.homeRoute} replace />
                ) : isPaywalled ? (
                  <PaywallScreen />
                ) : (
                  <AdminPage />
                )
              }
            />
            <Route path="*" element={<Navigate to={rolePermissions.homeRoute} replace />} />
          </Routes>
          )}
        </main>
      </div>
    </PosStoreProvider>
  );
};

const AppShell: React.FC = () => {
  const location = useLocation();
  const isGuestRoute = location.pathname.startsWith('/guest');

  if (isGuestRoute) {
    return (
      <Routes>
        <Route path="/guest" element={<GuestPage />} />
        <Route path="/guest/*" element={<GuestPage />} />
      </Routes>
    );
  }

  return <ProtectedStaffApp />;
};

export function App() {
  const [otaUpdateVersion, setOtaUpdateVersion] = useState<string | null>(null);

  useEffect(() => {
    return installGlobalClickHaptics();
  }, []);

  useEffect(() => {
    void markOtaBundleReady();
    const runCheck = () => {
      void checkForOtaUpdate((version) => setOtaUpdateVersion(version));
    };
    runCheck();

    const handleResume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      runCheck();
    };

    document.addEventListener('visibilitychange', handleResume);
    document.addEventListener('resume', handleResume);
    window.addEventListener('online', handleResume);

    return () => {
      document.removeEventListener('visibilitychange', handleResume);
      document.removeEventListener('resume', handleResume);
      window.removeEventListener('online', handleResume);
    };
  }, []);

  return (
    <AuthProvider>
      <BrowserRouter>
        {otaUpdateVersion && (
          <div className="sticky top-0 z-50 border-b border-emerald-200 bg-emerald-600 px-4 py-2 text-xs font-semibold text-white">
            <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Download className="h-4 w-4 shrink-0" />
                <span>A new QUBilling update is ready.</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void applyOtaUpdateNow()}
                  className="rounded-lg bg-white px-3 py-1 text-xs font-bold text-emerald-700 shadow-2xs transition hover:bg-emerald-50"
                >
                  Restart Now
                </button>
                <button
                  type="button"
                  onClick={() => setOtaUpdateVersion(null)}
                  aria-label="Dismiss update banner"
                  className="rounded-md p-1 text-emerald-100 hover:bg-emerald-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}
        <AppShell />
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
