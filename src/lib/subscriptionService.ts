const rawApiBaseUrl =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() ||
  (import.meta.env.VITE_QUBILL_WEBSITE_URL as string | undefined)?.trim() ||
  'https://billing-platform-gamma.vercel.app';

export const API_BASE_URL = rawApiBaseUrl.replace(/\/+$/, '');
export const WHATSAPP_RENEW_URL = 'https://wa.me/918458976511';

export const SUBSCRIPTION_CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
const OFFLINE_GRACE_MS = 5 * 24 * 60 * 60 * 1000; // 5 days
const CLOCK_SKEW_TOLERANCE_MS = 60 * 1000; // 1 minute tolerance for minor NTP drift

const SUBSCRIPTION_CACHE_PREFIX = 'qubilling_subscription_cache_v1_';
const LATEST_SERVER_TIME_KEY = 'qubilling_latest_server_time_v1';

const ACTIVE_STATUSES = new Set(['active', 'trial']);

export interface SubscriptionUserSnapshot {
  id?: string;
  email?: string;
  full_name?: string;
  phone?: string;
}

export interface SubscriptionRestaurantSnapshot {
  name?: string;
  address?: string;
  gstin?: string;
  phone?: string;
}

export interface CachedSubscriptionState {
  status: string;
  plan_name: string | null;
  expires_at: string | null;
  server_time: string;
  last_verified_at: string;
  user?: SubscriptionUserSnapshot;
  restaurant?: SubscriptionRestaurantSnapshot;
}

export type SubscriptionLockReason =
  | 'active'
  | 'expired'
  | 'none'
  | 'offline_limit_exceeded'
  | 'clock_tamper'
  | 'unverified';

export interface SubscriptionAccessResult {
  allowed: boolean;
  reason: SubscriptionLockReason;
  status: string;
  planName: string | null;
  daysRemaining: number | null;
  expiresAt: string | null;
  serverTime: string | null;
  showExpiryBanner: boolean;
  requiresOnlineCheck: boolean;
}

function toIsoStringOrNull(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value.trim());
    if (!Number.isNaN(ms)) {
      return new Date(ms).toISOString();
    }
  }
  return null;
}

export function loadLatestServerTimeMs(): number | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LATEST_SERVER_TIME_KEY);
    if (!raw) return null;
    const ms = Number(raw);
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  } catch {
    return null;
  }
}

function updateLatestServerTimeMs(serverTimeIso: string): void {
  if (typeof localStorage === 'undefined') return;
  const ms = Date.parse(serverTimeIso);
  if (Number.isNaN(ms) || ms <= 0) return;
  try {
    const prev = loadLatestServerTimeMs();
    if (prev === null || ms > prev) {
      localStorage.setItem(LATEST_SERVER_TIME_KEY, String(ms));
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadCachedSubscription(userId: string): CachedSubscriptionState | null {
  if (typeof localStorage === 'undefined' || !userId) return null;
  try {
    const raw = localStorage.getItem(`${SUBSCRIPTION_CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedSubscriptionState>;
    if (
      parsed &&
      typeof parsed.status === 'string' &&
      typeof parsed.server_time === 'string' &&
      typeof parsed.last_verified_at === 'string'
    ) {
      return {
        status: parsed.status.toLowerCase(),
        plan_name: typeof parsed.plan_name === 'string' && parsed.plan_name.trim() ? parsed.plan_name.trim() : null,
        expires_at: parsed.expires_at ?? null,
        server_time: parsed.server_time,
        last_verified_at: parsed.last_verified_at,
        user: parsed.user,
        restaurant: parsed.restaurant,
      };
    }
  } catch {
    // Ignore malformed cache
  }
  return null;
}

export function saveCachedSubscription(userId: string, data: CachedSubscriptionState): void {
  if (typeof localStorage === 'undefined' || !userId) return;
  try {
    localStorage.setItem(`${SUBSCRIPTION_CACHE_PREFIX}${userId}`, JSON.stringify(data));
    updateLatestServerTimeMs(data.server_time);
  } catch {
    // Ignore storage quota errors
  }
}

export function clearCachedSubscription(userId: string): void {
  if (typeof localStorage === 'undefined' || !userId) return;
  try {
    localStorage.removeItem(`${SUBSCRIPTION_CACHE_PREFIX}${userId}`);
  } catch {
    // Ignore storage errors
  }
}

interface RawSubscriptionMeResponse {
  status?: string;
  plan_name?: string | null;
  planName?: string | null;
  expires_at?: string | number | null;
  expiresAt?: string | number | null;
  server_time?: string | number;
  serverTime?: string | number;
  subscription?: {
    status?: string;
    plan_name?: string | null;
    expires_at?: string | number | null;
    current_period_end?: string | number | null;
    trial_ends_at?: string | number | null;
  } | null;
  user?: SubscriptionUserSnapshot | null;
  restaurant?: SubscriptionRestaurantSnapshot | null;
  profile?: SubscriptionRestaurantSnapshot | null;
  outlet?: SubscriptionRestaurantSnapshot | null;
  organization?: SubscriptionRestaurantSnapshot | null;
}

/**
 * Calls GET /api/subscription/me with Bearer token auth (no cookies)
 * and caches the result with last_verified_at and server_time.
 */
export async function fetchSubscriptionMe(
  userId: string,
  accessToken: string
): Promise<CachedSubscriptionState> {
  const res = await fetch(`${API_BASE_URL}/api/subscription/me`, {
    method: 'GET',
    credentials: 'omit',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (!res.ok) {
    let message = `Subscription check failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      if (body.error || body.message) {
        message = body.error || body.message || message;
      }
    } catch {
      // Ignore non-JSON error bodies
    }
    throw new Error(message);
  }

  const raw = (await res.json()) as RawSubscriptionMeResponse;
  const rawStatus = raw.status ?? raw.subscription?.status ?? 'none';
  const status = String(rawStatus || 'none').trim().toLowerCase();
  const rawPlanName = raw.plan_name ?? raw.planName ?? raw.subscription?.plan_name ?? null;
  const planName =
    typeof rawPlanName === 'string' && rawPlanName.trim() ? rawPlanName.trim() : null;

  const expiresAt = toIsoStringOrNull(
    raw.expires_at ??
      raw.expiresAt ??
      raw.subscription?.expires_at ??
      raw.subscription?.current_period_end ??
      raw.subscription?.trial_ends_at ??
      null
  );

  const serverTime =
    toIsoStringOrNull(raw.server_time ?? raw.serverTime ?? res.headers.get('date')) ??
    new Date().toISOString();

  const restSrc = raw.restaurant ?? raw.profile ?? raw.outlet ?? raw.organization ?? undefined;
  const restaurant: SubscriptionRestaurantSnapshot | undefined = restSrc
    ? {
        name: typeof restSrc.name === 'string' ? restSrc.name : undefined,
        address: typeof restSrc.address === 'string' ? restSrc.address : undefined,
        gstin: typeof restSrc.gstin === 'string' ? restSrc.gstin : undefined,
        phone: typeof restSrc.phone === 'string' ? restSrc.phone : undefined,
      }
    : undefined;

  const user: SubscriptionUserSnapshot | undefined = raw.user
    ? {
        id: raw.user.id,
        email: raw.user.email,
        full_name: raw.user.full_name,
        phone: raw.user.phone,
      }
    : undefined;

  const cached: CachedSubscriptionState = {
    status,
    plan_name: planName,
    expires_at: expiresAt,
    server_time: serverTime,
    last_verified_at: new Date().toISOString(),
    user,
    restaurant,
  };

  saveCachedSubscription(userId, cached);
  return cached;
}

/**
 * Evaluates subscription access using cached status, 5-day offline grace,
 * and clock tamper protection against the latest seen server_time.
 */
export function evaluateSubscriptionAccess(
  cached: CachedSubscriptionState | null,
  options?: { nowMs?: number; verifiedOnlineThisSession?: boolean }
): SubscriptionAccessResult {
  const nowMs = options?.nowMs ?? Date.now();
  const verifiedOnline = options?.verifiedOnlineThisSession ?? false;
  const latestServerMs = loadLatestServerTimeMs();

  if (latestServerMs !== null && nowMs + CLOCK_SKEW_TOLERANCE_MS < latestServerMs && !verifiedOnline) {
    return {
      allowed: false,
      reason: 'clock_tamper',
      status: cached?.status ?? 'unverified',
      planName: cached?.plan_name ?? null,
      daysRemaining: null,
      expiresAt: cached?.expires_at ?? null,
      serverTime: cached?.server_time ?? null,
      showExpiryBanner: false,
      requiresOnlineCheck: true,
    };
  }

  if (!cached) {
    return {
      allowed: false,
      reason: 'unverified',
      status: 'unverified',
      planName: null,
      daysRemaining: null,
      expiresAt: null,
      serverTime: null,
      showExpiryBanner: false,
      requiresOnlineCheck: true,
    };
  }

  if (cached.status === 'none') {
    return {
      allowed: false,
      reason: 'none',
      status: 'none',
      planName: cached.plan_name,
      daysRemaining: 0,
      expiresAt: cached.expires_at,
      serverTime: cached.server_time,
      showExpiryBanner: false,
      requiresOnlineCheck: false,
    };
  }

  if (!ACTIVE_STATUSES.has(cached.status)) {
    return {
      allowed: false,
      reason: 'expired',
      status: cached.status,
      planName: cached.plan_name,
      daysRemaining: 0,
      expiresAt: cached.expires_at,
      serverTime: cached.server_time,
      showExpiryBanner: false,
      requiresOnlineCheck: false,
    };
  }

  const serverTimeMs = Date.parse(cached.server_time);
  const refNowMs = Number.isNaN(serverTimeMs) ? nowMs : Math.max(nowMs, serverTimeMs);
  const expiresAtMs = cached.expires_at ? Date.parse(cached.expires_at) : null;

  if (expiresAtMs !== null && (Number.isNaN(expiresAtMs) || expiresAtMs <= refNowMs)) {
    return {
      allowed: false,
      reason: 'expired',
      status: 'expired',
      planName: cached.plan_name,
      daysRemaining: 0,
      expiresAt: cached.expires_at,
      serverTime: cached.server_time,
      showExpiryBanner: false,
      requiresOnlineCheck: false,
    };
  }

  const lastVerifiedMs = Date.parse(cached.last_verified_at);
  if (
    !verifiedOnline &&
    (Number.isNaN(lastVerifiedMs) || nowMs - lastVerifiedMs > OFFLINE_GRACE_MS)
  ) {
    return {
      allowed: false,
      reason: 'offline_limit_exceeded',
      status: cached.status,
      planName: cached.plan_name,
      daysRemaining: null,
      expiresAt: cached.expires_at,
      serverTime: cached.server_time,
      showExpiryBanner: false,
      requiresOnlineCheck: true,
    };
  }

  const daysRemaining =
    expiresAtMs !== null
      ? Math.max(0, Math.ceil((expiresAtMs - refNowMs) / (24 * 60 * 60 * 1000)))
      : null;
  return {
    allowed: true,
    reason: 'active',
    status: cached.status,
    planName: cached.plan_name,
    daysRemaining,
    expiresAt: cached.expires_at,
    serverTime: cached.server_time,
    showExpiryBanner: daysRemaining !== null && daysRemaining <= 7,
    requiresOnlineCheck: false,
  };
}
