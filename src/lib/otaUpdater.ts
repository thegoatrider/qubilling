import { Capacitor, registerPlugin } from '@capacitor/core';

interface OtaUpdatePluginInterface {
  getCurrentBundle(): Promise<{ bundleId: string | null }>;
  downloadAndSetBundle(options: { url: string; bundleId: string }): Promise<{ bundleId: string }>;
  reload(): Promise<void>;
  ready(): Promise<void>;
}

const OtaUpdate = registerPlugin<OtaUpdatePluginInterface>('OtaUpdate');

const OTA_BASE_URL = (
  (import.meta.env.VITE_QUBILLING_PUBLIC_URL as string | undefined)?.trim() ||
  'https://qubilling.aadityapandey295.workers.dev'
).replace(/\/+$/, '');
const OTA_MANIFEST_URL = `${OTA_BASE_URL}/ota/manifest.json`;
const CHECK_COOLDOWN_MS = 2 * 60 * 1000;

interface OtaManifest {
  version: string;
  url: string;
}

let lastCheckedAt = 0;
let checkInFlight = false;

export async function markOtaBundleReady(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await OtaUpdate.ready();
  } catch {
    // Ignore on non-native
  }
}

export async function checkForOtaUpdate(
  onUpdateReady?: (version: string) => void
): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;

  const now = Date.now();
  if (checkInFlight || now - lastCheckedAt < CHECK_COOLDOWN_MS) {
    return false;
  }

  checkInFlight = true;
  lastCheckedAt = now;

  try {
    const res = await fetch(`${OTA_MANIFEST_URL}?t=${now}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return false;

    const manifest = (await res.json()) as Partial<OtaManifest>;
    if (!manifest.version || !manifest.url) return false;

    const { bundleId } = await OtaUpdate.getCurrentBundle();
    const currentVersion = bundleId || __QUBILLING_OTA_VERSION__;
    if (manifest.version === currentVersion) {
      return false;
    }

    await OtaUpdate.downloadAndSetBundle({
      url: manifest.url,
      bundleId: manifest.version,
    });
    onUpdateReady?.(manifest.version);
    return true;
  } catch {
    // Never interrupt POS operation on OTA check/download failure
    return false;
  } finally {
    checkInFlight = false;
  }
}

export async function applyOtaUpdateNow(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await OtaUpdate.reload();
}
