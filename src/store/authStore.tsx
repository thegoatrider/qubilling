import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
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
import {
  ensureOrganizationAndOutlet,
  fetchMyMembershipOverride,
  fetchSupabaseFallbackOrgs,
  type MembershipOverride,
} from '../lib/staffService';
import {
  clearCachedSubscription,
  evaluateSubscriptionAccess,
  fetchSubscriptionMe,
  loadCachedSubscription,
  SUBSCRIPTION_CHECK_INTERVAL_MS,
  type CachedSubscriptionState,
  type SubscriptionAccessResult,
} from '../lib/subscriptionService';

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
  isStaffDeactivated: boolean;
  isPlatformAdmin: boolean;
  isDemoEngine: boolean;
  canBill: boolean;
  licensingPublicKey: LicensingPublicKeyResponse | null;
  subscriptionCache: CachedSubscriptionState | null;
  subscriptionAccess: SubscriptionAccessResult;
  subscriptionChecking: boolean;
  selectOutlet: (orgId: string, outletId: string) => void;
  refreshBootstrap: () => Promise<void>;
  refreshSubscription: () => Promise<void>;
  initializeOrganization: (restaurantName?: string) => Promise<void>;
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
  const [subscriptionCache, setSubscriptionCache] = useState<CachedSubscriptionState | null>(null);
  const [subscriptionChecking, setSubscriptionChecking] = useState<boolean>(false);
  const [verifiedOnlineThisSession, setVerifiedOnlineThisSession] = useState<boolean>(false);
  const [subscriptionTick, setSubscriptionTick] = useState<number>(0);
  const [membershipOverride, setMembershipOverride] = useState<MembershipOverride | null>(null);
  const [fallbackOrgs, setFallbackOrgs] = useState<QubillOrganization[]>([]);
  const manualSignOutRef = useRef<boolean>(false);
  const accessTokenRef = useRef<string | null>(null);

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

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      // Never log the user out on transient offline refresh failures or non-manual null states
      if (!nextSession && event !== 'SIGNED_OUT') {
        return;
      }
      if (event === 'SIGNED_OUT' && !manualSignOutRef.current) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          return;
        }
      }
      if (event === 'SIGNED_OUT') {
        manualSignOutRef.current = false;
      }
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
  accessTokenRef.current = accessToken;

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

  const refreshSubscription = useCallback(async () => {
    if (!userId || !accessToken) return;
    setSubscriptionTick((t) => t + 1);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }

    setSubscriptionChecking(true);
    try {
      const [subResult, bootResult] = await Promise.allSettled([
        fetchSubscriptionMe(userId, accessToken),
        fetchQubillBootstrap(accessToken),
      ]);

      if (subResult.status === 'fulfilled') {
        setSubscriptionCache(subResult.value);
        setVerifiedOnlineThisSession(true);
      }
      if (bootResult.status === 'fulfilled') {
        saveCachedBootstrap(userId, bootResult.value);
        setBootstrap(bootResult.value);
        setBootstrapError(null);
      }
    } finally {
      setSubscriptionChecking(false);
      setSubscriptionTick((t) => t + 1);
    }
  }, [userId, accessToken]);

  // Hydrate cached bootstrap & subscription immediately and refresh live on launch/login
  useEffect(() => {
    const token = accessTokenRef.current;
    if (!userId || !token) {
      if (!userId) {
        setBootstrap(null);
        setBootstrapError(null);
        setBootstrapLoading(false);
        setProfilePlatformAdmin(false);
        setSelectedIds(null);
        setSubscriptionCache(null);
        setSubscriptionChecking(false);
        setVerifiedOnlineThisSession(false);
        setMembershipOverride(null);
        setFallbackOrgs([]);
      }
      return;
    }

    let cancelled = false;
    const cached = loadCachedBootstrap(userId);
    const cachedSub = loadCachedSubscription(userId);
    setSelectedIds(loadSavedOutletSelection(userId));
    if (cached) {
      setBootstrap(cached);
    }
    setSubscriptionCache(cachedSub);
    setVerifiedOnlineThisSession(false);

    setBootstrapLoading(true);
    setBootstrapError(null);
    setSubscriptionChecking(true);

    void Promise.allSettled([
      fetchQubillBootstrap(token),
      fetchSubscriptionMe(userId, token),
    ])
      .then(([bootRes, subRes]) => {
        if (cancelled) return;
        if (bootRes.status === 'fulfilled') {
          saveCachedBootstrap(userId, bootRes.value);
          setBootstrap(bootRes.value);
          setBootstrapError(null);
          if (bootRes.value.organizations.length === 0) {
            void fetchSupabaseFallbackOrgs(userId).then((orgs) => {
              if (!cancelled && orgs.length > 0) setFallbackOrgs(orgs);
            });
          }
        } else {
          const err = bootRes.reason;
          const msg = err instanceof Error ? err.message : 'Unable to reach Qubill account service';
          setBootstrapError(msg);
          void fetchSupabaseFallbackOrgs(userId).then((orgs) => {
            if (!cancelled && orgs.length > 0) setFallbackOrgs(orgs);
          });
        }

        if (subRes.status === 'fulfilled') {
          setSubscriptionCache(subRes.value);
          setVerifiedOnlineThisSession(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setBootstrapLoading(false);
          setSubscriptionChecking(false);
          setSubscriptionTick((t) => t + 1);
        }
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
  }, [userId]);

  // Re-verify subscription & refresh profile on resume from background, online restore, and every 30 minutes
  useEffect(() => {
    if (!userId) return;

    const handleResumeOrOnline = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (supabase) {
        void supabase.auth.startAutoRefresh();
      }
      void refreshSubscription();
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleResumeOrOnline);
      document.addEventListener('resume', handleResumeOrOnline);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleResumeOrOnline);
      window.addEventListener('focus', handleResumeOrOnline);
    }

    const intervalId = setInterval(() => {
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        void refreshSubscription();
      } else {
        setSubscriptionTick((t) => t + 1);
      }
    }, SUBSCRIPTION_CHECK_INTERVAL_MS);

    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleResumeOrOnline);
        document.removeEventListener('resume', handleResumeOrOnline);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleResumeOrOnline);
        window.removeEventListener('focus', handleResumeOrOnline);
      }
      clearInterval(intervalId);
    };
  }, [userId, accessToken, refreshSubscription]);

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

  const organizations = useMemo(() => {
    const bootOrgs = bootstrap?.organizations ?? [];
    const rawOrgs = bootOrgs.length > 0 ? bootOrgs : fallbackOrgs;
    if (!membershipOverride?.outlet_id) return rawOrgs;
    return rawOrgs.map((org) => {
      const assigned = org.outlets.filter((o) => o.id === membershipOverride.outlet_id);
      return assigned.length > 0 ? { ...org, outlets: assigned } : org;
    });
  }, [bootstrap, fallbackOrgs, membershipOverride?.outlet_id]);

  const initializeOrganization = useCallback(
    async (restaurantName?: string) => {
      if (!userId) return;
      const created = await ensureOrganizationAndOutlet(
        userId,
        user?.email || '',
        restaurantName
      );
      setFallbackOrgs([created]);
      await refreshBootstrap();
    },
    [userId, user?.email, refreshBootstrap]
  );

  const { org: activeOrg, outlet: activeOutlet } = useMemo(
    () => resolveDefaultSelection(organizations, selectedIds),
    [organizations, selectedIds]
  );

  // Sync live role, active status, and outlet assignment from organization_members
  useEffect(() => {
    if (!userId || !activeOrg?.id) {
      setMembershipOverride(null);
      return;
    }
    let cancelled = false;
    void fetchMyMembershipOverride(activeOrg.id, userId).then((res) => {
      if (!cancelled && res) {
        setMembershipOverride(res);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [userId, activeOrg?.id]);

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

  const isOrgOwner = Boolean(activeOrg?.owner_id && userId && activeOrg.owner_id === userId);
  const activeRole: QubillOrgRole | null = isOrgOwner
    ? 'owner'
    : membershipOverride?.role ?? activeOrg?.role ?? organizations[0]?.role ?? 'owner';
  const isStaffDeactivated = Boolean(
    !isDemoEngine && !isOrgOwner && membershipOverride && membershipOverride.is_active === false
  );
  const rolePermissions = useMemo(
    () => getRolePermissions(activeRole, isDemoEngine),
    [activeRole, isDemoEngine]
  );

  const effectiveSubscriptionCache = useMemo<CachedSubscriptionState | null>(() => {
    // If /api/subscription/me returned active/trial for this user, use it directly
    if (
      subscriptionCache &&
      (subscriptionCache.status === 'active' || subscriptionCache.status === 'trial')
    ) {
      return subscriptionCache;
    }

    // For staff members of an organization, inherit the organization's active subscription/license
    if (!isOrgOwner && activeOrg) {
      const orgSub = activeOrg.subscription;
      const orgLic = activeOrg.license;
      const subStatus = (orgSub?.status || '').toLowerCase();
      const licStatus = (orgLic?.effective_status || '').toLowerCase();

      if (
        subStatus === 'active' ||
        subStatus === 'trial' ||
        subStatus === 'trialing' ||
        subStatus === 'complimentary'
      ) {
        const normalizedStatus = subStatus === 'trialing' ? 'trial' : 'active';
        const expiresAt =
          normalizedStatus === 'trial'
            ? orgSub?.trial_ends_at || orgSub?.current_period_end || orgLic?.expires_at || null
            : orgSub?.current_period_end || orgLic?.expires_at || null;
        return {
          status: normalizedStatus,
          plan_name: orgSub?.plan_slug
            ? orgSub.plan_slug.charAt(0).toUpperCase() + orgSub.plan_slug.slice(1)
            : subscriptionCache?.plan_name || 'Organization Plan',
          expires_at: expiresAt,
          server_time: subscriptionCache?.server_time || new Date().toISOString(),
          last_verified_at: subscriptionCache?.last_verified_at || new Date().toISOString(),
          user: subscriptionCache?.user,
          restaurant: subscriptionCache?.restaurant,
        };
      }

      if (orgLic && orgLic.can_bill !== false && (licStatus === 'active' || licStatus === 'grace')) {
        return {
          status: orgLic.entitlement_type === 'trial' ? 'trial' : 'active',
          plan_name: subscriptionCache?.plan_name || 'Organization Plan',
          expires_at: orgLic.expires_at || null,
          server_time: subscriptionCache?.server_time || new Date().toISOString(),
          last_verified_at: subscriptionCache?.last_verified_at || new Date().toISOString(),
          user: subscriptionCache?.user,
          restaurant: subscriptionCache?.restaurant,
        };
      }
    }

    return subscriptionCache;
  }, [subscriptionCache, isOrgOwner, activeOrg]);

  const subscriptionAccess = useMemo(
    () =>
      evaluateSubscriptionAccess(effectiveSubscriptionCache, {
        verifiedOnlineThisSession,
      }),
    [effectiveSubscriptionCache, verifiedOnlineThisSession, subscriptionTick]
  );

  const canBill = useMemo(() => {
    if (isDemoEngine) return true;
    if (!subscriptionAccess.allowed) return false;
    if (effectiveSubscriptionCache) return true;
    if (!activeOrg?.license) return true;
    return activeOrg.license.can_bill !== false;
  }, [isDemoEngine, subscriptionAccess.allowed, effectiveSubscriptionCache, activeOrg]);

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
    manualSignOutRef.current = true;
    if (userId) {
      clearCachedBootstrap(userId);
      clearCachedSubscription(userId);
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
        isStaffDeactivated,
        isPlatformAdmin,
        isDemoEngine,
        canBill,
        licensingPublicKey,
        subscriptionCache,
        subscriptionAccess,
        subscriptionChecking,
        selectOutlet,
        refreshBootstrap,
        refreshSubscription,
        initializeOrganization,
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
