/**
 * Optional Google Drive backup for receipts.
 *
 * Uses Google Identity Services (token model) in the browser — no backend.
 * Scope `drive.file` only lets the app see files IT created in the owner's
 * Drive (not their other files), and is a non-sensitive scope.
 *
 * Setup: create an OAuth 2.0 "Web application" Client ID in Google Cloud
 * Console, enable the Google Drive API, add your app origins as
 * "Authorized JavaScript origins", and set VITE_GOOGLE_CLIENT_ID.
 */

import type { StoredReceipt } from './receiptStore';

const CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || '';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS_SRC = 'https://accounts.google.com/gsi/client';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const ROOT_FOLDER_NAME = 'QUBilling Receipts';

const TOKEN_KEY = 'qubilling_drive_token_v1';
const LINKED_KEY = 'qubilling_drive_linked_v1';
const FOLDER_KEY = 'qubilling_drive_folder_v1';
export const DRIVE_STATUS_EVENT = 'qubilling:drive-status';

export class DriveAuthError extends Error {
  constructor(message = 'Google Drive session expired. Please reconnect.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export interface DriveReceiptFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  createdTime: string;
  receiptId: string;
  variableId: string;
  variableName: string;
  createdAt: string;
}

/* ------------------------------------------------------------------ */
/* Minimal typings for Google Identity Services                        */
/* ------------------------------------------------------------------ */
interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}
interface GisTokenClient {
  requestAccessToken: (overrides?: { prompt?: string }) => void;
}
interface GisOAuth2 {
  initTokenClient: (cfg: {
    client_id: string;
    scope: string;
    callback: (resp: GisTokenResponse) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }) => GisTokenClient;
  revoke: (token: string, done?: () => void) => void;
}
declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GisOAuth2 } };
  }
}

/* ------------------------------------------------------------------ */
/* Status helpers                                                      */
/* ------------------------------------------------------------------ */
export function isDriveConfigured(): boolean {
  return CLIENT_ID.length > 0;
}

/** Owner has connected Drive at least once on this device. */
export function isDriveLinked(): boolean {
  try {
    return localStorage.getItem(LINKED_KEY) === '1';
  } catch {
    return false;
  }
}

/** A non-expired access token is available (no popup needed). */
export function getCachedToken(): string | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    if (!raw) return null;
    const { token, expiresAt } = JSON.parse(raw) as { token: string; expiresAt: number };
    if (!token || Date.now() > expiresAt - 60_000) return null;
    return token;
  } catch {
    return null;
  }
}

function emitStatus() {
  try {
    window.dispatchEvent(new CustomEvent(DRIVE_STATUS_EVENT));
  } catch {
    // ignore
  }
}

function clearToken() {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
  emitStatus();
}

/* ------------------------------------------------------------------ */
/* Auth                                                                */
/* ------------------------------------------------------------------ */
let gisPromise: Promise<GisOAuth2> | null = null;

function loadGis(): Promise<GisOAuth2> {
  if (window.google?.accounts?.oauth2) return Promise.resolve(window.google.accounts.oauth2);
  if (gisPromise) return gisPromise;
  gisPromise = new Promise<GisOAuth2>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      const oauth2 = window.google?.accounts?.oauth2;
      if (oauth2) resolve(oauth2);
      else reject(new Error('Google sign-in failed to initialise.'));
    };
    script.onerror = () => {
      gisPromise = null;
      reject(new Error('Could not load Google sign-in. Check your internet connection.'));
    };
    document.head.appendChild(script);
  });
  return gisPromise;
}

/** Preload the GIS script so the popup opens instantly on click. */
export function preloadGoogleSignIn(): void {
  if (isDriveConfigured()) void loadGis().catch(() => undefined);
}

/**
 * Opens the Google consent / account popup. MUST be called directly from a
 * user click (browsers block popups otherwise).
 */
export async function connectDrive(): Promise<string> {
  if (!isDriveConfigured()) {
    throw new Error('Google Drive is not configured (missing VITE_GOOGLE_CLIENT_ID).');
  }
  const oauth2 = await loadGis();
  return new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Google sign-in was cancelled.'));
          return;
        }
        const expiresIn = Number(resp.expires_in) || 3600;
        try {
          localStorage.setItem(
            TOKEN_KEY,
            JSON.stringify({ token: resp.access_token, expiresAt: Date.now() + expiresIn * 1000 })
          );
          localStorage.setItem(LINKED_KEY, '1');
        } catch {
          // ignore
        }
        emitStatus();
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        reject(
          new Error(
            err?.type === 'popup_closed'
              ? 'Google sign-in window was closed.'
              : err?.type === 'popup_failed_to_open'
                ? 'Popup was blocked. Allow popups for this site and try again.'
                : err?.message || 'Google sign-in failed.'
          )
        );
      },
    });
    client.requestAccessToken({ prompt: isDriveLinked() ? '' : 'consent' });
  });
}

export async function disconnectDrive(): Promise<void> {
  const token = getCachedToken();
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(LINKED_KEY);
    localStorage.removeItem(FOLDER_KEY);
  } catch {
    // ignore
  }
  if (token && window.google?.accounts?.oauth2) {
    window.google.accounts.oauth2.revoke(token);
  }
  emitStatus();
}

/* ------------------------------------------------------------------ */
/* Drive REST helpers                                                  */
/* ------------------------------------------------------------------ */
async function driveFetch(token: string, url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    clearToken();
    throw new DriveAuthError();
  }
  if (!res.ok) {
    let detail = '';
    try {
      const body = await res.json();
      detail = body?.error?.message || '';
    } catch {
      // ignore
    }
    throw new Error(`Google Drive error (${res.status})${detail ? `: ${detail}` : ''}`);
  }
  return res;
}

function q(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/** appProperties values are limited to ~124 bytes (key + value). */
function clip(value: string, max = 90): string {
  return value.length > max ? value.slice(0, max) : value;
}

async function ensureRootFolder(token: string): Promise<string> {
  try {
    const cached = localStorage.getItem(FOLDER_KEY);
    if (cached) return cached;
  } catch {
    // ignore
  }

  const query =
    `mimeType='application/vnd.google-apps.folder' and trashed=false and ` +
    `appProperties has { key='qubillingRoot' and value='1' }`;
  const listRes = await driveFetch(
    token,
    `${API}/files?q=${encodeURIComponent(query)}&fields=files(id)&pageSize=1`
  );
  const list = (await listRes.json()) as { files?: { id: string }[] };
  let folderId = list.files?.[0]?.id;

  if (!folderId) {
    const createRes = await driveFetch(token, `${API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: ROOT_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
        appProperties: { qubillingRoot: '1' },
      }),
    });
    folderId = ((await createRes.json()) as { id: string }).id;
  }

  try {
    localStorage.setItem(FOLDER_KEY, folderId);
  } catch {
    // ignore
  }
  return folderId;
}

export async function uploadReceiptToDrive(
  token: string,
  receipt: StoredReceipt
): Promise<string> {
  const folderId = await ensureRootFolder(token);
  const datePart = receipt.createdAt.slice(0, 10);
  const metadata = {
    name: `${receipt.variableName} - ${datePart} - ${receipt.fileName}`,
    mimeType: receipt.mimeType,
    parents: [folderId],
    appProperties: {
      qubillingReceiptId: receipt.id,
      workspaceKey: clip(receipt.workspaceKey),
      variableId: clip(receipt.variableId),
      variableName: clip(receipt.variableName, 80),
      createdAt: receipt.createdAt,
    },
  };

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', receipt.blob, receipt.fileName);

  const res = await driveFetch(token, `${UPLOAD_API}/files?uploadType=multipart&fields=id`, {
    method: 'POST',
    body: form,
  });
  return ((await res.json()) as { id: string }).id;
}

export async function listDriveReceipts(
  token: string,
  workspaceKey: string,
  variableId: string
): Promise<DriveReceiptFile[]> {
  const query =
    `trashed=false and ` +
    `appProperties has { key='workspaceKey' and value='${q(clip(workspaceKey))}' } and ` +
    `appProperties has { key='variableId' and value='${q(clip(variableId))}' }`;
  const fields = 'nextPageToken,files(id,name,mimeType,size,createdTime,appProperties)';
  const out: DriveReceiptFile[] = [];
  let pageToken: string | undefined;

  do {
    const url =
      `${API}/files?q=${encodeURIComponent(query)}&fields=${encodeURIComponent(fields)}` +
      `&pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await driveFetch(token, url);
    const body = (await res.json()) as {
      nextPageToken?: string;
      files?: {
        id: string;
        name: string;
        mimeType: string;
        size?: string;
        createdTime: string;
        appProperties?: Record<string, string>;
      }[];
    };
    for (const f of body.files || []) {
      const p = f.appProperties || {};
      out.push({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        size: Number(f.size) || 0,
        createdTime: f.createdTime,
        receiptId: p.qubillingReceiptId || f.id,
        variableId: p.variableId || variableId,
        variableName: p.variableName || '',
        createdAt: p.createdAt || f.createdTime,
      });
    }
    pageToken = body.nextPageToken;
  } while (pageToken);

  return out;
}

export async function downloadDriveFile(token: string, fileId: string): Promise<Blob> {
  const res = await driveFetch(token, `${API}/files/${encodeURIComponent(fileId)}?alt=media`);
  return res.blob();
}

/** Moves the file to the owner's Drive trash (recoverable for 30 days). */
export async function trashDriveFile(token: string, fileId: string): Promise<void> {
  await driveFetch(token, `${API}/files/${encodeURIComponent(fileId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true }),
  });
}
