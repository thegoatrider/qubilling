import React, { useMemo } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AlertTriangle, ExternalLink } from 'lucide-react';
import { AuthProvider, useAuth } from './store/authStore';
import { PosStoreProvider } from './store/posStore';
import { QUBILL_BILLING_URL } from './lib/qubillApi';
import { AppHeader } from './components/AppHeader';
import { PosPage } from './pages/PosPage';
import { KitchenPage } from './pages/KitchenPage';
import { GuestPage } from './pages/GuestPage';
import { ReportsPage } from './pages/ReportsPage';
import { AdminPage } from './pages/AdminPage';
import { LoginPage } from './pages/LoginPage';

const ProtectedStaffApp: React.FC = () => {
  const {
    user,
    loading,
    bootstrap,
    bootstrapLoading,
    activeOrg,
    activeOutlet,
    isDemoEngine,
    canBill,
  } = useAuth();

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

    return {
      name: activeOutlet?.name?.trim() || activeOrg?.name?.trim() || metaName,
      address: outletAddress || undefined,
      gstin: activeOutlet?.gstin?.trim() || activeOrg?.gstin?.trim() || undefined,
    };
  }, [user?.user_metadata, activeOrg, activeOutlet]);

  if (loading || (user && bootstrapLoading && !bootstrap)) {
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

  if (!user) {
    return <LoginPage />;
  }

  const license = activeOrg?.license ?? null;
  const subscription = activeOrg?.subscription ?? null;
  const showGraceBanner =
    !isDemoEngine &&
    canBill &&
    (license?.effective_status === 'grace' || subscription?.status === 'past_due');
  const showBlockedBanner = !isDemoEngine && !canBill;

  return (
    <PosStoreProvider
      key={`${effectiveOwnerId}:${outletId || 'default'}`}
      ownerId={effectiveOwnerId}
      organizationId={organizationId}
      outletId={outletId}
      isDemoEngine={isDemoEngine}
      defaultProfile={defaultProfile}
    >
      <div className="min-h-screen bg-[#F7F6F3] text-zinc-900">
        <AppHeader />
        {showBlockedBanner && (
          <div className="border-b border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-900">
            <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
                <span>
                  Billing is paused because your Qubill license is{' '}
                  <strong>{license?.effective_status || 'inactive'}</strong>. Reports and data
                  export remain accessible.
                </span>
              </div>
              <a
                href={QUBILL_BILLING_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white transition hover:bg-red-700"
              >
                <span>Renew on Qubill</span>
                <ExternalLink className="h-3 w-3" />
              </a>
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
                href={QUBILL_BILLING_URL}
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
          <Routes>
            <Route path="/" element={<PosPage />} />
            <Route path="/kitchen" element={<KitchenPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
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
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppShell />
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
