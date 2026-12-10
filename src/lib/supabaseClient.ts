import { Capacitor } from '@capacitor/core';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawSupabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const supabaseKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim();
const forceDirect = (import.meta.env.VITE_SUPABASE_DIRECT as string | undefined)?.trim() === 'true';

function isNativeCapacitor(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function resolveSupabaseConfig(rawUrl?: string): {
  url: string | undefined;
  proxied: boolean;
  storageKey?: string;
} {
  if (!rawUrl) {
    return { url: undefined, proxied: false };
  }

  let storageKey: string | undefined;
  try {
    const parsed = new URL(rawUrl);
    const projectRef = parsed.hostname.split('.')[0];
    if (projectRef) {
      storageKey = `sb-${projectRef}-auth-token`;
    }
  } catch {
    // Relative path (e.g. "/api/sb") — fall back to stable default storage key
    storageKey = 'sb-qubilling-auth-token';
  }

  if (typeof window !== 'undefined' && window.location?.origin) {
    if (rawUrl.startsWith('/')) {
      return {
        url: `${window.location.origin}${rawUrl.replace(/\/+$/, '')}`,
        proxied: true,
        storageKey,
      };
    }

    // Route *.supabase.co traffic through the same-origin /api/sb proxy (Vercel rewrite / Vite dev proxy)
    // so users on ISPs that block supabase.co DNS can authenticate and sync without DNS changes.
    // Skip proxy on native Capacitor (Android/iOS), where origin is https://localhost with no /api/sb rewrite.
    if (!forceDirect && !isNativeCapacitor() && /\.supabase\.co(?:\/|$)/i.test(rawUrl)) {
      return {
        url: `${window.location.origin}/api/sb`,
        proxied: true,
        storageKey,
      };
    }
  }

  return {
    url: rawUrl.replace(/\/+$/, ''),
    proxied: false,
    storageKey,
  };
}

const resolved = resolveSupabaseConfig(rawSupabaseUrl);

export const isSupabaseConfigured = Boolean(resolved.url && supabaseKey);
export const isSupabaseProxied = resolved.proxied;

export const supabase: SupabaseClient | null =
  resolved.url && supabaseKey
    ? createClient(resolved.url, supabaseKey, {
        auth: {
          storageKey: resolved.storageKey,
          storage: typeof window !== 'undefined' ? window.localStorage : undefined,
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
        realtime: {
          params: {
            eventsPerSecond: 10,
          },
        },
      })
    : null;
