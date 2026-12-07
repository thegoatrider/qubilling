import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../lib/supabaseClient';
import {
  clearCachedBootstrap,
  detectClientPlatform,
  fetchLicensingPublicKey,
  fetchQubillBootstrap,
  loadCachedBootstrap,
  loadCachedLicensingPublicKey,
  QUBILLING_APP_VERSION,
  saveCachedBootstrap,
  trackQubillDownloadEvent,
  type BootstrapResponse,
  type LicensingPublicKeyResponse,
  type QubillOrgRole,
  type QubillOrganization,
  type QubillOutlet,
} from '../lib/qubillApi';
import { getRolePermissions, type RolePermissions } from '../lib/roleAccess';

const ACTIVE_OUTLET_STORAGE_PREFIX = 'qubilling_active_outlet_v1_';
const PENDING_PWA_INSTALL_KEY = 'qubilling_pending_pwa_install_v1';

interface SavedOutletSelection {
  orgId: string;
  outletId: string;
}

function loadSavedOutletSelection(userId: string): SavedOutletSelection | null {
  try {
    const raw = localStorage.getItem(`${ACTIVE_OUTLET_STORAGE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedOutletSelection>;
    if (parsed?.orgId && parsed?.outletId) {
      return { orgId: parsed.orgId, outletId: parsed.outletId };
    }
    return null;
  } catch {
    return null;
  }
}

function saveOutletSelection(userId: string, selection: SavedOutletSelection): void {
  try {
    localStorage.setItem(`${ACTIVE_OUTLET_STORAGE_PREFIX}${userId}`, JSON.stringify(selection));
  } catch {
    // Ignore storage quota errors
  }
}

function resolveDefaultSelection(
  orgs: QubillOrganization[],
  saved: SavedOutletSelection | null
): { org: QubillOrganization | null; outlet: QubillOutlet | null } {
  if (orgs.length === 0) return { org: null, outlet: null };

  if (saved) {
    const matchedOrg = orgs.find((o) => o.id === saved.orgId);
    const matchedOutlet = matchedOrg?.outlets.find((out) => out.id === saved.outletId);
    if (matchedOrg && matchedOutlet) {
      return { org: matchedOrg, outlet: matchedOutlet };
    }
  }

  const org = orgs.find((o) => o.status === 'active') || orgs[0];
  const outlet =
    org.outlets.find((o) => o.is_primary && o.status === 'active') ||
    org.outlets.find((o) => o.is_primary) ||
    org.outlets.find((o) => o.status === 'active') ||
    org.outlets[0] ||
    null;

  return { org, outlet };
}

export interface AuthContextValue {
  user: User | null;
  session: Session | null;
  loading: boolean;
  bootstrap: BootstrapResponse | null;
  bootstrapLoading: boolean;
  bootstrapError: string | null;
  organizations: QubillOrganization[];
  activeOrg: QubillOrganization | null;
  activeOutlet: QubillOutlet | null;
  activeRole: QubillOrgRole | null;
  rolePermissions: RolePermissions;
  isPlatformAdmin: boolean;
  isDemoEngine: boolean;
  canBill: boolean;
  licensingPublicKey: LicensingPublicKeyResponse | null;
  selectOutlet: (orgId: string, outletId: string) => void;
  refreshBootstrap: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  sendPasswordReset: (email: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);

  const [bootstrap, setBootstrap] = useState<BootstrapResponse | null>(null);
  const [bootstrapLoading, setBootstrapLoading] = useState<boolean>(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [profilePlatformAdmin, setProfilePlatformAdmin] = useState<boolean>(false);
  const [selectedIds, setSelectedIds] = useState<SavedOutletSelection | null>(null);
  const [licensingPublicKey, setLicensingPublicKey] = useState<LicensingPublicKeyResponse | null>(
    () => loadCachedLicensingPublicKey()
  );

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let mounted = true;

    void supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!mounted) return;
        setSession(data.session ?? null);
        setUser(data.session?.user ?? null);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession ?? null);
      setUser(nextSession?.user ?? null);
      setLoading(false);
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const userId = user?.id ?? null;
  const accessToken = session?.access_token ?? null;

  const refreshBootstrap = useCallback(async () => {
    if (!userId || !accessToken) return;
    setBootstrapLoading(true);
    setBootstrapError(null);
    try {
      const data = await fetchQubillBootstrap(accessToken);
      saveCachedBootstrap(userId, data);
      setBootstrap(data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to reach Qubill account service';
      setBootstrapError(msg);
    } finally {
      setBootstrapLoading(false);
    }
  }, [userId, accessToken]);

  // Hydrate cached bootstrap immediately and refresh live from Qubill API on sign-in
  useEffect(() => {
    if (!userId || !accessToken) {
      setBootstrap(null);
      setBootstrapError(null);
      setBootstrapLoading(false);
      setProfilePlatformAdmin(false);
      setSelectedIds(null);
      return;
    }

    let cancelled = false;
    const cached = loadCachedBootstrap(userId);
    setSelectedIds(loadSavedOutletSelection(userId));
    if (cached) {
      setBootstrap(cached);
    }

    setBootstrapLoading(true);
    setBootstrapError(null);

    void fetchQubillBootstrap(accessToken)
      .then((data) => {
        if (cancelled) return;
        saveCachedBootstrap(userId, data);
        setBootstrap(data);
        setBootstrapError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Unable to reach Qubill account service';
        setBootstrapError(msg);
      })
      .finally(() => {
        if (!cancelled) setBootstrapLoading(false);
      });

    // Fallback check against public.profiles.is_platform_admin in case bootstrap is offline/stale
    if (supabase) {
      void supabase
        .from('profiles')
        .select('is_platform_admin')
        .eq('id', userId)
        .maybeSingle()
        .then(({ data, error }) => {
          if (cancelled || error) return;
          setProfilePlatformAdmin(Boolean((data as { is_platform_admin?: boolean } | null)?.is_platform_admin));
        });
    }

    // Warm-cache Ed25519 licensing public key in background for offline verification
    void fetchLicensingPublicKey().then((pk) => {
      if (!cancelled && pk) setLicensingPublicKey(pk);
    });

    return () => {
      cancelled = true;
    };
  }, [userId, accessToken]);

  // Track PWA installs via window `appinstalled` event and report to Qubill Admin Reports
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const sendInstallEvent = async (token: string, platform?: string, appVersion?: string) => {
      const ok = await trackQubillDownloadEvent(token, {
        eventType: 'pwa_install',
        platform: platform || detectClientPlatform(),
        appVersion: appVersion || QUBILLING_APP_VERSION,
        sourcePage: 'qubilling',
      });
      if (ok) {
        try {
          localStorage.removeItem(PENDING_PWA_INSTALL_KEY);
        } catch {
          // Ignore storage errors
        }
      }
    };

    // Flush any PWA install that happened before the user finished signing in
    if (accessToken) {
      try {
        const rawPending = localStorage.getItem(PENDING_PWA_INSTALL_KEY);
        if (rawPending) {
          const parsed = JSON.parse(rawPending) as { platform?: string; appVersion?: string };
          void sendInstallEvent(accessToken, parsed.platform, parsed.appVersion);
        }
      } catch {
        // Ignore malformed pending payload
      }
    }

    const handleAppInstalled = () => {
      const platform = detectClientPlatform();
      const appVersion = QUBILLING_APP_VERSION;
      if (accessToken) {
        void sendInstallEvent(accessToken, platform, appVersion);
      } else {
        try {
          localStorage.setItem(
            PENDING_PWA_INSTALL_KEY,
            JSON.stringify({ platform, appVersion, installedAt: new Date().toISOString() })
          );
        } catch {
          // Ignore storage errors
        }
      }
    };

    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [accessToken]);

  const organizations = useMemo(() => bootstrap?.organizations ?? [], [bootstrap]);

  const { org: activeOrg, outlet: activeOutlet } = useMemo(
    () => resolveDefaultSelection(organizations, selectedIds),
    [organizations, selectedIds]
  );

  const selectOutlet = useCallback(
    (orgId: string, outletId: string) => {
      const next = { orgId, outletId };
      setSelectedIds(next);
      if (userId) {
        saveOutletSelection(userId, next);
      }
    },
    [userId]
  );

  const isPlatformAdmin = useMemo(
    () => Boolean(bootstrap?.user?.is_platform_admin || profilePlatformAdmin),
    [bootstrap?.user?.is_platform_admin, profilePlatformAdmin]
  );

  const isDemoEngine = useMemo(
    () => Boolean(bootstrap?.user?.is_demo_engine || isPlatformAdmin),
    [bootstrap?.user?.is_demo_engine, isPlatformAdmin]
  );

  const activeRole = activeOrg?.role ?? organizations[0]?.role ?? null;
  const rolePermissions = useMemo(
    () => getRolePermissions(activeRole, isDemoEngine),
    [activeRole, isDemoEngine]
  );

  const canBill = useMemo(() => {
    if (isDemoEngine) return true;
    if (!activeOrg?.license) return true;
    return activeOrg.license.can_bill !== false;
  }, [isDemoEngine, activeOrg]);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) {
      return { error: 'Authentication backend is not configured.' };
    }
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) {
      return { error: error.message };
    }
    return {};
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    if (!supabase) {
      return { error: 'Authentication backend is not configured.' };
    }
    const cleaned = email.trim();
    if (!cleaned) {
      return { error: 'Enter your email address first.' };
    }
    const { error } = await supabase.auth.resetPasswordForEmail(cleaned, {
      redirectTo: `${window.location.origin}/`,
    });
    if (error) {
      return { error: error.message };
    }
    return {};
  }, []);

  const signOut = useCallback(async () => {
    if (userId) {
      clearCachedBootstrap(userId);
    }
    if (!supabase) return;
    await supabase.auth.signOut();
  }, [userId]);

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        loading,
        bootstrap,
        bootstrapLoading,
        bootstrapError,
        organizations,
        activeOrg,
        activeOutlet,
        activeRole,
        rolePermissions,
        isPlatformAdmin,
        isDemoEngine,
        canBill,
        licensingPublicKey,
        selectOutlet,
        refreshBootstrap,
        signIn,
        sendPasswordReset,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
