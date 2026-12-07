import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CloudDownload,
  CloudOff,
  CloudUpload,
  Download,
  FileText,
  HardDrive,
  Loader2,
  Receipt,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  RECEIPT_ACCEPT,
  RECEIPTS_CHANGED_EVENT,
  deleteReceipt,
  formatBytes,
  getStorageEstimate,
  listReceipts,
  markReceiptBackedUp,
  putReceipt,
  saveReceiptFile,
  type StoredReceipt,
} from '../lib/receiptStore';
import {
  DRIVE_STATUS_EVENT,
  DriveAuthError,
  connectDrive,
  disconnectDrive,
  downloadDriveFile,
  getCachedToken,
  isDriveConfigured,
  isDriveLinked,
  listDriveReceipts,
  preloadGoogleSignIn,
  trashDriveFile,
  uploadReceiptToDrive,
  type DriveReceiptFile,
} from '../lib/googleDrive';

interface ReceiptGalleryModalProps {
  workspaceKey: string;
  variableId: string;
  variableName: string;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const ReceiptGalleryModal: React.FC<ReceiptGalleryModalProps> = ({
  workspaceKey,
  variableId,
  variableName,
  onClose,
  onNotify,
}) => {
  const [receipts, setReceipts] = useState<StoredReceipt[]>([]);
  const [remoteOnly, setRemoteOnly] = useState<DriveReceiptFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<StoredReceipt | null>(null);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const [driveToken, setDriveToken] = useState<string | null>(() => getCachedToken());
  const [driveLinked, setDriveLinked] = useState(() => isDriveLinked());

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const driveConfigured = isDriveConfigured();

  /* ---------------- object URLs for thumbnails / viewer ---------------- */
  const objectUrls = useMemo(() => {
    const map: Record<string, string> = {};
    for (const r of receipts) map[r.id] = URL.createObjectURL(r.blob);
    return map;
  }, [receipts]);
  useEffect(() => () => Object.values(objectUrls).forEach((u) => URL.revokeObjectURL(u)), [objectUrls]);

  /* ---------------- loading ---------------- */
  const refreshLocal = useCallback(async () => {
    const rows = await listReceipts(workspaceKey, variableId);
    setReceipts(rows);
    setStorage(await getStorageEstimate());
    return rows;
  }, [workspaceKey, variableId]);

  const handleDriveError = useCallback((err: unknown) => {
    if (err instanceof DriveAuthError) {
      setDriveToken(null);
      setError('Google Drive session expired — tap "Reconnect Drive" to continue syncing.');
    } else {
      setError(err instanceof Error ? err.message : 'Google Drive request failed.');
    }
  }, []);

  /** Upload any receipts on this device that aren't on Drive yet. */
  const backupPending = useCallback(
    async (token: string, rows: StoredReceipt[]) => {
      const pending = rows.filter((r) => !r.driveFileId);
      if (pending.length === 0) return 0;
      let done = 0;
      for (const r of pending) {
        setBusy(`Backing up to Drive (${done + 1}/${pending.length})…`);
        const fileId = await uploadReceiptToDrive(token, r);
        await markReceiptBackedUp(r.id, fileId);
        done++;
      }
      return done;
    },
    []
  );

  /** Find receipts that exist on Drive (e.g. uploaded from another device) but not here. */
  const refreshRemote = useCallback(
    async (token: string, rows: StoredReceipt[]) => {
      const files = await listDriveReceipts(token, workspaceKey, variableId);
      const localIds = new Set(rows.map((r) => r.id));
      const localDriveIds = new Set(rows.map((r) => r.driveFileId).filter(Boolean));
      setRemoteOnly(files.filter((f) => !localIds.has(f.receiptId) && !localDriveIds.has(f.id)));
    },
    [workspaceKey, variableId]
  );

  const syncWithDrive = useCallback(
    async (token: string) => {
      try {
        const rows = await refreshLocal();
        const uploaded = await backupPending(token, rows);
        const latest = uploaded > 0 ? await refreshLocal() : rows;
        setBusy('Checking Google Drive…');
        await refreshRemote(token, latest);
        if (uploaded > 0) onNotify(`Backed up ${uploaded} receipt${uploaded === 1 ? '' : 's'} to Google Drive`);
      } catch (err) {
        handleDriveError(err);
      } finally {
        setBusy(null);
      }
    },
    [refreshLocal, backupPending, refreshRemote, onNotify, handleDriveError]
  );

  useEffect(() => {
    let cancelled = false;
    preloadGoogleSignIn();
    (async () => {
      try {
        const rows = await refreshLocal();
        if (cancelled) return;
        const token = getCachedToken();
        if (token) await syncWithDrive(token);
        else if (rows.length === 0) setRemoteOnly([]);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load receipts.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceKey, variableId]);

  // Keep in sync if another component/tab changes receipts or Drive status
  useEffect(() => {
    const onReceipts = () => void refreshLocal();
    const onDrive = () => {
      setDriveToken(getCachedToken());
      setDriveLinked(isDriveLinked());
    };
    window.addEventListener(RECEIPTS_CHANGED_EVENT, onReceipts);
    window.addEventListener(DRIVE_STATUS_EVENT, onDrive);
    return () => {
      window.removeEventListener(RECEIPTS_CHANGED_EVENT, onReceipts);
      window.removeEventListener(DRIVE_STATUS_EVENT, onDrive);
    };
  }, [refreshLocal]);

  // Esc closes viewer first, then the modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (viewing) setViewing(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewing, onClose]);

  /* ---------------- actions ---------------- */
  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);
    const saved: StoredReceipt[] = [];
    const list = Array.from(files);
    try {
      for (let i = 0; i < list.length; i++) {
        setBusy(`Saving to this device (${i + 1}/${list.length})…`);
        try {
          saved.push(
            await saveReceiptFile({ workspaceKey, variableId, variableName, file: list[i] })
          );
        } catch (err) {
          setError(err instanceof Error ? err.message : `Could not save "${list[i].name}".`);
        }
      }
      if (saved.length > 0) {
        onNotify(`Saved ${saved.length} receipt${saved.length === 1 ? '' : 's'} to this device`);
      }
      const token = getCachedToken();
      if (token && saved.length > 0) {
        try {
          await backupPending(token, saved);
        } catch (err) {
          handleDriveError(err);
        }
      }
      await refreshLocal();
    } finally {
      setBusy(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  };

  const handleConnectDrive = async () => {
    setError(null);
    try {
      // Must run straight from the click so the popup isn't blocked
      const token = await connectDrive();
      setDriveToken(token);
      setDriveLinked(true);
      onNotify('Google Drive connected');
      await syncWithDrive(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect Google Drive.');
    }
  };

  const handleDisconnectDrive = async () => {
    if (!window.confirm('Disconnect Google Drive on this device? Receipts already in Drive stay there.')) return;
    await disconnectDrive();
    setDriveToken(null);
    setDriveLinked(false);
    setRemoteOnly([]);
    onNotify('Google Drive disconnected');
  };

  const fetchFromDrive = async (files: DriveReceiptFile[]): Promise<StoredReceipt[]> => {
    const token = getCachedToken();
    if (!token) {
      setDriveToken(null);
      setError('Reconnect Google Drive to download these receipts.');
      return [];
    }
    const pulled: StoredReceipt[] = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        setBusy(`Downloading from Drive (${i + 1}/${files.length})…`);
        const blob = await downloadDriveFile(token, f.id);
        const record: StoredReceipt = {
          id: f.receiptId,
          workspaceKey,
          variableId,
          variableName: f.variableName || variableName,
          fileName: f.name.split(' - ').slice(2).join(' - ') || f.name,
          mimeType: f.mimeType || blob.type,
          sizeBytes: blob.size,
          createdAt: f.createdAt,
          blob,
          driveFileId: f.id,
        };
        await putReceipt(record);
        pulled.push(record);
      }
      const pulledIds = new Set(files.map((f) => f.id));
      setRemoteOnly((prev) => prev.filter((f) => !pulledIds.has(f.id)));
      await refreshLocal();
    } catch (err) {
      handleDriveError(err);
    } finally {
      setBusy(null);
    }
    return pulled;
  };

  const handleOpenRemote = async (file: DriveReceiptFile) => {
    const [record] = await fetchFromDrive([file]);
    if (record) setViewing(record);
  };

  const handleDelete = async (r: StoredReceipt) => {
    const canTrashDrive = Boolean(r.driveFileId && driveToken);
    const msg = canTrashDrive
      ? 'Delete this receipt from this device and move the Google Drive copy to Drive trash?'
      : r.driveFileId
        ? 'Delete this receipt from this device? The Google Drive backup copy will be kept.'
        : 'Delete this receipt? It is only saved on this device and cannot be recovered.';
    if (!window.confirm(msg)) return;
    try {
      if (canTrashDrive && r.driveFileId && driveToken) {
        try {
          await trashDriveFile(driveToken, r.driveFileId);
        } catch (err) {
          handleDriveError(err);
        }
      }
      await deleteReceipt(r.id, workspaceKey);
      if (viewing?.id === r.id) setViewing(null);
      await refreshLocal();
      onNotify('Receipt deleted');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete receipt.');
    }
  };

  const pendingCount = receipts.filter((r) => !r.driveFileId).length;
  const totalBytes = receipts.reduce((s, r) => s + r.sizeBytes, 0);
  const viewingUrl = viewing ? objectUrls[viewing.id] : undefined;

  /* ---------------- render ---------------- */
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Receipts for ${variableName}`}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-stone-100 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
              <Receipt className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-zinc-900">Receipts · {variableName}</h2>
              <p className="text-xs text-stone-500">
                {receipts.length} on this device · {formatBytes(totalBytes)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-100 hover:text-zinc-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {/* Storage / Drive status */}
          <div className="mb-3 flex flex-col gap-2 rounded-xl border border-stone-200 bg-stone-50/70 p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2 text-stone-600">
              <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-stone-500" />
              <span>
                Receipts are stored <b>only on this device</b> — never on our servers.
                {driveLinked && driveToken
                  ? ' Also backed up to your Google Drive.'
                  : ' Clearing browser data will remove them.'}
                {storage && storage.quota > 0 && (
                  <span className="text-stone-400">
                    {' '}
                    ({formatBytes(storage.usage)} of {formatBytes(storage.quota)} used)
                  </span>
                )}
              </span>
            </div>
            {driveConfigured && (
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {driveLinked && driveToken ? (
                  <>
                    {pendingCount > 0 && (
                      <button
                        type="button"
                        disabled={!!busy}
                        onClick={() => void syncWithDrive(driveToken)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-zinc-900 px-2.5 font-bold text-white transition hover:bg-[#C2410C] disabled:opacity-50"
                      >
                        <CloudUpload className="h-3.5 w-3.5" />
                        Back up {pendingCount}
                      </button>
                    )}
                    <span className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-50 px-2.5 font-bold text-emerald-700">
                      <CloudUpload className="h-3.5 w-3.5" />
                      Drive connected
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDisconnectDrive()}
                      className="h-8 rounded-lg px-2 font-semibold text-stone-500 transition hover:bg-stone-200 hover:text-zinc-900"
                    >
                      Disconnect
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => void handleConnectDrive()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-2.5 font-bold text-zinc-900 transition hover:border-[#C2410C] hover:text-[#C2410C] disabled:opacity-50"
                  >
                    <CloudUpload className="h-3.5 w-3.5" />
                    {driveLinked ? 'Reconnect Drive' : 'Back up to Google Drive'}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Upload buttons */}
          <div className="mb-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!!busy}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#C2410C] px-4 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412] disabled:opacity-60"
            >
              <Upload className="h-4 w-4" />
              Upload receipt / invoice
            </button>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => cameraInputRef.current?.click()}
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white px-4 text-xs font-bold text-zinc-900 transition hover:border-[#C2410C] hover:text-[#C2410C] disabled:opacity-60"
            >
              <Camera className="h-4 w-4" />
              Take photo
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept={RECEIPT_ACCEPT}
              multiple
              hidden
              onChange={(e) => void handleFiles(e.target.files)}
            />
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              onChange={(e) => void handleFiles(e.target.files)}
            />
          </div>

          {busy && (
            <div className="mb-3 flex items-center gap-2 rounded-lg bg-orange-50 px-3 py-2 text-xs font-semibold text-[#9A3412]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {busy}
            </div>
          )}
          {error && (
            <div className="mb-3 flex items-start justify-between gap-2 rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)} aria-label="Dismiss">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Remote-only (on Drive, not on this device) */}
          {remoteOnly.length > 0 && (
            <div className="mb-4 rounded-xl border border-sky-200 bg-sky-50/60 p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-sky-900">
                  {remoteOnly.length} receipt{remoteOnly.length === 1 ? '' : 's'} in your Google
                  Drive not on this device
                </p>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => void fetchFromDrive(remoteOnly)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-sky-700 px-2.5 text-xs font-bold text-white transition hover:bg-sky-800 disabled:opacity-50"
                >
                  <CloudDownload className="h-3.5 w-3.5" />
                  Download all
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {remoteOnly.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    disabled={!!busy}
                    onClick={() => void handleOpenRemote(f)}
                    className="inline-flex max-w-full items-center gap-1 rounded-lg border border-sky-200 bg-white px-2 py-1 text-[11px] font-semibold text-sky-900 transition hover:border-sky-400 disabled:opacity-50"
                    title="Download & view"
                  >
                    <CloudDownload className="h-3 w-3 shrink-0" />
                    <span className="truncate">{formatDate(f.createdAt)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Gallery */}
          {loading ? (
            <div className="flex items-center justify-center py-10 text-stone-400">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : receipts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50/70 px-4 py-10 text-center text-xs text-stone-500">
              No receipts yet. Upload a photo or PDF of the bill/invoice for {variableName}.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
              {receipts.map((r) => {
                const isImage = r.mimeType.startsWith('image/');
                return (
                  <div
                    key={r.id}
                    className="group relative overflow-hidden rounded-xl border border-stone-200 bg-white"
                  >
                    <button
                      type="button"
                      onClick={() => setViewing(r)}
                      className="block aspect-[3/4] w-full bg-stone-100"
                      title={`View ${r.fileName}`}
                    >
                      {isImage ? (
                        <img
                          src={objectUrls[r.id]}
                          alt={r.fileName}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-stone-500">
                          <FileText className="h-8 w-8" />
                          <span className="text-[10px] font-bold uppercase">PDF</span>
                        </span>
                      )}
                    </button>
                    <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                      <div className="min-w-0">
                        <p className="truncate text-[11px] font-semibold text-zinc-800">
                          {new Date(r.createdAt).toLocaleDateString('en-IN', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })}
                        </p>
                        <p className="flex items-center gap-1 text-[10px] text-stone-400">
                          {r.driveFileId ? (
                            <CloudUpload className="h-3 w-3 text-emerald-600" aria-label="Backed up to Drive" />
                          ) : (
                            <CloudOff className="h-3 w-3" aria-label="Only on this device" />
                          )}
                          {formatBytes(r.sizeBytes)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDelete(r)}
                        aria-label="Delete receipt"
                        className="rounded p-1 text-stone-400 transition hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Full-screen viewer */}
      {viewing && viewingUrl && (
        <div
          className="fixed inset-0 z-[60] flex flex-col bg-zinc-950/90"
          onClick={(e) => {
            e.stopPropagation();
            setViewing(null);
          }}
        >
          <div
            className="flex items-center justify-between gap-2 px-4 py-3 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-bold">{viewing.fileName}</p>
              <p className="text-[11px] text-white/60">
                {formatDate(viewing.createdAt)} · {formatBytes(viewing.sizeBytes)}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <a
                href={viewingUrl}
                download={viewing.fileName}
                className="inline-flex h-9 items-center gap-1 rounded-lg bg-white/10 px-3 text-xs font-bold transition hover:bg-white/20"
              >
                <Download className="h-4 w-4" />
                Save
              </a>
              <button
                type="button"
                onClick={() => void handleDelete(viewing)}
                aria-label="Delete receipt"
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 transition hover:bg-red-600"
              >
                <Trash2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewing(null)}
                aria-label="Close viewer"
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 transition hover:bg-white/20"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
          <div
            className="flex flex-1 items-center justify-center overflow-auto p-3"
            onClick={(e) => e.stopPropagation()}
          >
            {viewing.mimeType.startsWith('image/') ? (
              <img
                src={viewingUrl}
                alt={viewing.fileName}
                className="max-h-full max-w-full rounded-lg object-contain"
              />
            ) : (
              <iframe
                src={viewingUrl}
                title={viewing.fileName}
                className="h-full w-full max-w-4xl rounded-lg bg-white"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
