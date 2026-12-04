import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './store/authStore';
import { PosStoreProvider } from './store/posStore';
import { AppHeader } from './components/AppHeader';
import { PosPage } from './pages/PosPage';
import { KitchenPage } from './pages/KitchenPage';
import { GuestPage } from './pages/GuestPage';
import { ReportsPage } from './pages/ReportsPage';
import { AdminPage } from './pages/AdminPage';
import { LoginPage } from './pages/LoginPage';

const ProtectedStaffApp: React.FC = () => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F6F3]">
        <div className="text-center">
          <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-3 border-stone-200 border-t-[#C2410C]" />
          <p className="text-xs font-semibold text-stone-500">Checking session...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const defaultRestaurantName =
    (typeof meta.restaurant_name === 'string' && meta.restaurant_name.trim()) ||
    (typeof meta.business_name === 'string' && meta.business_name.trim()) ||
    (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
    undefined;

  return (
    <PosStoreProvider
      key={user.id}
      ownerId={user.id}
      defaultRestaurantName={defaultRestaurantName}
    >
      <div className="min-h-screen bg-[#F7F6F3] text-zinc-900">
        <AppHeader />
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
