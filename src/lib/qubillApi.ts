const DEFAULT_QUBILL_WEBSITE_URL = 'https://billing-platform-gamma.vercel.app';

const rawWebsiteUrl = (import.meta.env.VITE_QUBILL_WEBSITE_URL as string | undefined)?.trim();

export const QUBILL_WEBSITE_URL = (rawWebsiteUrl || DEFAULT_QUBILL_WEBSITE_URL).replace(/\/+$/, '');
export const QUBILL_SIGNUP_URL = `${QUBILL_WEBSITE_URL}/signup`;
export const QUBILL_BILLING_URL = `${QUBILL_WEBSITE_URL}/dashboard/subscription`;

export type QubillOrgRole = 'owner' | 'admin' | 'manager' | 'cashier' | 'kitchen' | 'staff';

export interface QubillOutlet {
  id: string; // uuid
  organization_id: string; // uuid
  name: string;
  code: string; // e.g. "OUT-001"
  city: string;
  address: string;
  phone: string;
  gstin: string;
  state_code: string;
  status: 'active' | 'inactive';
  is_primary: boolean;
}

export interface QubillSubscription {
  id: string; // uuid
  organization_id: string; // uuid
  plan_slug: string; // "starter" | "growth" | "business"
  billing_cycle: 'monthly' | 'quarterly' | 'annual';
  status: 'trialing' | 'active' | 'past_due' | 'cancelled' | 'expired' | 'complimentary';
  trial_started_at: string;
  trial_ends_at: string;
  current_period_start: string;
  current_period_end: string;
  cancel_at_period_end: boolean;
  days_remaining: number;
  trial_claimed?: boolean;
}

export interface QubillLicense {
  id: string; // uuid
  organization_id: string; // uuid
  entitlement_type: 'trial' | 'paid' | 'complimentary';
  status: 'active' | 'grace' | 'expired' | 'revoked';
  effective_status: 'active' | 'grace' | 'expired' | 'revoked';
  can_bill: boolean;
  allow_data_export: boolean;
  payment_url?: string;
  max_outlets: number;
  max_devices: number;
  offline_validity_hours: number;
  grace_period_days: number;
  expires_at: string;
  key_id: string;
}

export interface QubillOrganization {
  id: string; // uuid
  owner_id: string; // uuid (auth.users.id)
  name: string;
  billing_email: string;
  phone: string;
  gstin: string;
  state_code: string;
  status: 'active' | 'suspended' | 'cancelled';
  max_outlets: number;
  max_devices: number;
  role: QubillOrgRole;
  outlets: QubillOutlet[];
  subscription: QubillSubscription | null;
  license: QubillLicense | null;
}

export interface BootstrapResponse {
  user: {
    id: string; // uuid (auth.users.id)
    email: string;
    full_name: string;
    phone: string;
    is_platform_admin?: boolean;
    is_demo_engine?: boolean;
  };
  organizations: QubillOrganization[];
}

export interface LicensingPublicKeyResponse {
  configured: boolean;
  algorithm: 'Ed25519' | string;
  keyId: string;
  publicKeyPem: string;
}

const BOOTSTRAP_CACHE_PREFIX = 'qubilling_bootstrap_v1_';
const PUBLIC_KEY_CACHE_KEY = 'qubilling_licensing_pubkey_v1';

export function loadCachedBootstrap(userId: string): BootstrapResponse | null {
  try {
    const raw = localStorage.getItem(`${BOOTSTRAP_CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: BootstrapResponse };
    if (parsed?.data && Array.isArray(parsed.data.organizations)) {
      return parsed.data;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveCachedBootstrap(userId: string, data: BootstrapResponse): void {
  try {
    localStorage.setItem(
      `${BOOTSTRAP_CACHE_PREFIX}${userId}`,
      JSON.stringify({ cachedAt: new Date().toISOString(), data })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearCachedBootstrap(userId?: string): void {
  if (!userId) return;
  try {
    localStorage.removeItem(`${BOOTSTRAP_CACHE_PREFIX}${userId}`);
  } catch {
    // Ignore
  }
}

export function loadCachedLicensingPublicKey(): LicensingPublicKeyResponse | null {
  try {
    const raw = localStorage.getItem(PUBLIC_KEY_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LicensingPublicKeyResponse;
    return parsed && typeof parsed.publicKeyPem === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Fetches the authenticated user's Qubill organizations, outlets, subscription, and license
 * using the Supabase session Bearer token.
 */
export async function fetchQubillBootstrap(accessToken: string): Promise<BootstrapResponse> {
  const res = await fetch(`${QUBILL_WEBSITE_URL}/api/billing-app/bootstrap`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (!res.ok) {
    let message = `Bootstrap failed (${res.status})`;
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

  const data = (await res.json()) as BootstrapResponse;
  if (!data || !Array.isArray(data.organizations)) {
    throw new Error('Unexpected response from Qubill bootstrap API');
  }
  return data;
}

/**
 * Fetches and caches the Ed25519 public key used for offline license verification.
 */
export async function fetchLicensingPublicKey(): Promise<LicensingPublicKeyResponse | null> {
  try {
    const res = await fetch(`${QUBILL_WEBSITE_URL}/api/licensing/public-key`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return loadCachedLicensingPublicKey();
    const data = (await res.json()) as LicensingPublicKeyResponse;
    if (data?.configured && data.publicKeyPem) {
      try {
        localStorage.setItem(PUBLIC_KEY_CACHE_KEY, JSON.stringify(data));
      } catch {
        // Ignore storage errors
      }
      return data;
    }
    return loadCachedLicensingPublicKey();
  } catch {
    return loadCachedLicensingPublicKey();
  }
}

export const QUBILLING_APP_VERSION =
  (import.meta.env.VITE_APP_VERSION as string | undefined)?.trim() || '1.0.0';

export interface QubillDownloadTrackPayload {
  eventType: 'pwa_install';
  platform: string;
  appVersion: string;
  sourcePage: 'qubilling';
}

export function detectClientPlatform(): string {
  if (typeof navigator === 'undefined') return 'web';
  const navWithUaData = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  const uaPlatform = (navWithUaData.userAgentData?.platform || '').toLowerCase();
  const ua = (navigator.userAgent || '').toLowerCase();

  if (/iphone|ipad|ipod/.test(ua) || uaPlatform === 'ios') return 'ios';
  if (/android/.test(ua) || uaPlatform === 'android') return 'android';
  if (/mac/.test(uaPlatform) || /macintosh|mac os x/.test(ua)) return 'macos';
  if (/win/.test(uaPlatform) || /windows/.test(ua)) return 'windows';
  if (/linux/.test(uaPlatform) || /linux/.test(ua)) return 'linux';
  return 'web';
}

/**
 * Reports PWA installation events to Qubill Admin Reports.
 * Best-effort telemetry; failures are ignored so POS usage is never interrupted.
 */
export async function trackQubillDownloadEvent(
  accessToken: string,
  payload: QubillDownloadTrackPayload
): Promise<boolean> {
  if (!accessToken) return false;
  try {
    const res = await fetch(`${QUBILL_WEBSITE_URL}/api/downloads/track`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}
