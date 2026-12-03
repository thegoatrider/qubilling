import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { PosStoreProvider } from './store/posStore';
import { AppHeader } from './components/AppHeader';
import { PosPage } from './pages/PosPage';
import { KitchenPage } from './pages/KitchenPage';
import { GuestPage } from './pages/GuestPage';
import { ReportsPage } from './pages/ReportsPage';
import { AdminPage } from './pages/AdminPage';

const AppShell: React.FC = () => {
  const location = useLocation();
  const isGuestRoute = location.pathname.startsWith('/guest');

  return (
    <div className="min-h-screen bg-[#F7F6F3] text-zinc-900">
      {!isGuestRoute && <AppHeader />}
      <main>
        <Routes>
          <Route path="/" element={<PosPage />} />
          <Route path="/kitchen" element={<KitchenPage />} />
          <Route path="/guest" element={<GuestPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
};

export function App() {
  return (
    <PosStoreProvider>
      <BrowserRouter>
        <AppShell />
      </BrowserRouter>
    </PosStoreProvider>
  );
}

export default App;
