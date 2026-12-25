import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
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
  claimPendingMemberships,
  ensureOrganizationAndOutlet,
  fetchMyMembershipOverride,
  fetchSupabaseFallbackOrgs,
  type MembershipOverride,
} from '../lib/staffService';
import { syncOrgSubscriptionToSupabase } from '../lib/supabaseSync';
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
const PERSISTED_AUTH_STORAGE_KEY = 'qubilling_persisted_auth_v1';

interface PersistedAuthSnapshot {
  session: Session;
  user: User;
  savedAt: string;
}

function loadPersistedAuth(): PersistedAuthSnapshot | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PERSISTED_AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedAuthSnapshot>;
    if (parsed?.session && parsed?.user?.id) {
      return {
        session: parsed.session,
        user: parsed.user,
        savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function savePersistedAuth(session: Session, user: User): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const payload: PersistedAuthSnapshot = {
      session,
      user,
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(PERSISTED_AUTH_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function clearPersistedAuth(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(PERSISTED_AUTH_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function detectInitialRecoveryState(): { isRecovery: boolean; urlError: string | null } {
  if (typeof window === 'undefined') return { isRecovery: false, urlError: null };
  try {
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const searchParams = new URLSearchParams(window.location.search);
    const type = hashParams.get('type') || searchParams.get('type');
    const errDesc =
      hashParams.get('error_description') ||
      searchParams.get('error_description') ||
      hashParams.get('error') ||
      searchParams.get('error');
    const isRecovery =
      type === 'recovery' || window.location.pathname === '/reset-password';
    return {
      isRecovery,
      urlError: errDesc ? errDesc.replace(/\+/g, ' ') : null,
    };
  } catch {
    return { isRecovery: false, urlError: null };
  }
}

function clearAuthParamsFromUrl(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    const hasAuthHash =
      url.hash.includes('access_token=') ||
      url.hash.includes('type=recovery') ||
      url.hash.includes('error=');
    const hasAuthQuery =
      url.searchParams.has('code') ||
      url.searchParams.has('type') ||
      url.searchParams.has('token_hash') ||
      url.searchParams.has('error') ||
      url.searchParams.has('error_description');
    if (hasAuthHash || hasAuthQuery || url.pathname === '/reset-password') {
      window.history.replaceState({}, document.title, '/');
    }
  } catch {
    // Ignore URL cleanup errors
  }
}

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
  updatePassword: (newPassword: string) => Promise<{ error?: string }>;
  isPasswordRecovery: boolean;
  authUrlError: string | null;
  clearAuthUrlError: () => void;
  cancelPasswordRecovery: () => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialAuth = useMemo(() => loadPersistedAuth(), []);
  const initialRecovery = useMemo(() => detectInitialRecoveryState(), []);
  const [session, setSession] = useState<Session | null>(() => initialAuth?.session ?? null);
  const [user, setUser] = useState<User | null>(() => initialAuth?.user ?? null);
  const [loading, setLoading] = useState<boolean>(
    isSupabaseConfigured && !initialAuth
  );
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(
    initialRecovery.isRecovery
  );
  const [authUrlError, setAuthUrlError] = useState<string | null>(initialRecovery.urlError);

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
    if (initialRecovery.urlError) {
      clearAuthParamsFromUrl();
    }
  }, [initialRecovery.urlError]);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let mounted = true;
    const client = supabase;

    void client.auth
      .getSession()
      .then(async ({ data }) => {
        if (!mounted) return;
        if (data.session) {
          savePersistedAuth(data.session, data.session.user);
          setSession(data.session);
          setUser(data.session.user);
          return;
        }
        // If Supabase storage was cleared or expired while offline/idle, keep persisted login
        // and silently try to rehydrate the Supabase client when online.
        const persisted = loadPersistedAuth();
        if (persisted?.session?.refresh_token && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          try {
            const { data: restored } = await client.auth.setSession({
              access_token: persisted.session.access_token,
              refresh_token: persisted.session.refresh_token,
            });
            if (mounted && restored.session) {
              savePersistedAuth(restored.session, restored.session.user);
              setSession(restored.session);
              setUser(restored.session.user);
            }
          } catch {
            // Keep persisted user logged in even if token refresh fails
          }
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    const { data: listener } = client.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;

      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
        if (nextSession) {
          setSession(nextSession);
          setUser(nextSession.user ?? null);
        }
        setLoading(false);
        return;
      }

      if (event === 'SIGNED_OUT') {
        // Never log the user out unless they purposefully clicked Sign Out
        if (!manualSignOutRef.current) {
          return;
        }
        manualSignOutRef.current = false;
        clearPersistedAuth();
        setSession(null);
        setUser(null);
        setIsPasswordRecovery(false);
        setLoading(false);
        return;
      }

      // Never log the user out on transient null states
      if (!nextSession) {
        return;
      }

      savePersistedAuth(nextSession, nextSession.user);
      setSession(nextSession);
      setUser(nextSession.user);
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
      await claimPendingMemberships();
      const data = await fetchQubillBootstrap(accessToken);
      saveCachedBootstrap(userId, data);
      setBootstrap(data);
      const needsFallback =
        data.organizations.length === 0 ||
        data.organizations.some((org) => !org.subscription && !org.license);
      if (needsFallback) {
        const orgs = await fetchSupabaseFallbackOrgs(userId);
        if (orgs.length > 0) setFallbackOrgs(orgs);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to reach Qubill account service';
      setBootstrapError(msg);
      const orgs = await fetchSupabaseFallbackOrgs(userId).catch(() => []);
      if (orgs.length > 0) setFallbackOrgs(orgs);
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
      await claimPendingMemberships();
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
        const needsFallback =
          bootResult.value.organizations.length === 0 ||
          bootResult.value.organizations.some((org) => !org.subscription && !org.license);
        if (needsFallback) {
          void fetchSupabaseFallbackOrgs(userId).then((orgs) => {
            if (orgs.length > 0) setFallbackOrgs(orgs);
          });
        }
      } else {
        void fetchSupabaseFallbackOrgs(userId).then((orgs) => {
          if (orgs.length > 0) setFallbackOrgs(orgs);
        });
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

    void claimPendingMemberships()
      .then(() =>
        Promise.allSettled([
          fetchQubillBootstrap(token),
          fetchSubscriptionMe(userId, token),
        ])
      )
      .then(async ([bootRes, subRes]) => {
        if (cancelled) return;
        if (subRes.status === 'fulfilled') {
          setSubscriptionCache(subRes.value);
          setVerifiedOnlineThisSession(true);
        }

        if (bootRes.status === 'fulfilled') {
          saveCachedBootstrap(userId, bootRes.value);
          setBootstrap(bootRes.value);
          setBootstrapError(null);
          const needsFallback =
            bootRes.value.organizations.length === 0 ||
            bootRes.value.organizations.some((org) => !org.subscription && !org.license);
          if (needsFallback) {
            const orgs = await fetchSupabaseFallbackOrgs(userId).catch(() => []);
            if (!cancelled && orgs.length > 0) setFallbackOrgs(orgs);
          }
        } else {
          const err = bootRes.reason;
          const msg = err instanceof Error ? err.message : 'Unable to reach Qubill account service';
          setBootstrapError(msg);
          const orgs = await fetchSupabaseFallbackOrgs(userId).catch(() => []);
          if (!cancelled && orgs.length > 0) setFallbackOrgs(orgs);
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
    const fallbackById = new Map(fallbackOrgs.map((org) => [org.id, org]));
    const rawOrgs =
      bootOrgs.length > 0
        ? bootOrgs.map((org) => {
            if (org.subscription || org.license) return org;
            const fb = fallbackById.get(org.id);
            if (!fb) return org;
            return {
              ...org,
              subscription: org.subscription ?? fb.subscription,
              license: org.license ?? fb.license,
            };
          })
        : fallbackOrgs;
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

      // If the organization is active and neither subscription nor license metadata is readable
      // by the staff member (e.g. RLS on subscriptions/licenses before owner syncs snapshot),
      // allow the staff member to operate under their organization role instead of locking them out.
      const personalStatus = (subscriptionCache?.status || 'none').toLowerCase();
      if (!orgSub && !orgLic && activeOrg.status === 'active' && personalStatus === 'none') {
        return {
          status: 'active',
          plan_name: subscriptionCache?.plan_name || 'Organization Plan',
          expires_at: null,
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

  const lastSyncedOrgSubKeyRef = useRef<string>('');
  useEffect(() => {
    if (isDemoEngine || !activeOrg?.id) return;
    const isAuthoritative =
      isOrgOwner ||
      activeRole === 'admin' ||
      subscriptionCache?.status === 'active' ||
      subscriptionCache?.status === 'trial';
    if (!isAuthoritative) return;
    if (
      !effectiveSubscriptionCache ||
      (effectiveSubscriptionCache.status !== 'active' &&
        effectiveSubscriptionCache.status !== 'trial')
    ) {
      return;
    }

    const syncKey = `${activeOrg.id}:${effectiveSubscriptionCache.status}:${effectiveSubscriptionCache.expires_at || ''}`;
    if (lastSyncedOrgSubKeyRef.current === syncKey) return;

    void syncOrgSubscriptionToSupabase(
      activeOrg.id,
      {
        status: effectiveSubscriptionCache.status,
        plan_name: effectiveSubscriptionCache.plan_name,
        expires_at: effectiveSubscriptionCache.expires_at,
        server_time: effectiveSubscriptionCache.server_time,
        updated_at: new Date().toISOString(),
        subscription: activeOrg.subscription
          ? (activeOrg.subscription as unknown as Record<string, unknown>)
          : null,
        license: activeOrg.license
          ? (activeOrg.license as unknown as Record<string, unknown>)
          : null,
      },
      activeOrg.owner_id
    ).then((ok) => {
      if (ok) {
        lastSyncedOrgSubKeyRef.current = syncKey;
      }
    });
  }, [
    isDemoEngine,
    activeOrg,
    isOrgOwner,
    activeRole,
    subscriptionCache?.status,
    effectiveSubscriptionCache,
  ]);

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
    let isNative = false;
    try {
      isNative = Capacitor.isNativePlatform();
    } catch {
      isNative = false;
    }
    const publicAppUrl = (import.meta.env.VITE_PUBLIC_APP_URL as string | undefined)?.trim();
    const redirectTo = isNative
      ? publicAppUrl || undefined
      : typeof window !== 'undefined'
        ? `${window.location.origin}/`
        : undefined;

    const { error } = await supabase.auth.resetPasswordForEmail(
      cleaned,
      redirectTo ? { redirectTo } : undefined
    );
    if (error) {
      return { error: error.message };
    }
    return {};
  }, []);

  const updatePassword = useCallback(async (newPassword: string) => {
    if (!supabase) {
      return { error: 'Authentication backend is not configured.' };
    }
    if (newPassword.length < 6) {
      return { error: 'Password must be at least 6 characters.' };
    }
    const { data, error } = await supabase.auth.updateUser({
      password: newPassword,
    });
    if (error) {
      return { error: error.message };
    }
    setIsPasswordRecovery(false);
    clearAuthParamsFromUrl();
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData.session) {
      savePersistedAuth(sessionData.session, sessionData.session.user);
      setSession(sessionData.session);
      setUser(sessionData.session.user);
    } else if (data.user && session) {
      savePersistedAuth(session, data.user);
      setUser(data.user);
    }
    return {};
  }, [session]);

  const clearAuthUrlError = useCallback(() => {
    setAuthUrlError(null);
  }, []);

  const cancelPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
    clearAuthParamsFromUrl();
  }, []);

  const signOut = useCallback(async () => {
    manualSignOutRef.current = true;
    clearPersistedAuth();
    if (userId) {
      clearCachedBootstrap(userId);
      clearCachedSubscription(userId);
    }
    setSession(null);
    setUser(null);
    setIsPasswordRecovery(false);
    if (!supabase) return;
    try {
      await supabase.auth.signOut();
    } catch {
      // Local session is already cleared; ignore network errors during sign out
    }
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
        updatePassword,
        isPasswordRecovery,
        authUrlError,
        clearAuthUrlError,
        cancelPasswordRecovery,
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
