import { Capacitor } from '@capacitor/core';

export type CsvDownloadResult = 'downloaded' | 'shared';

/**
 * Triggers a reliable CSV file download across desktop browsers, mobile Safari/Chrome,
 * and Capacitor native WebViews (using Web Share API when native/supported, with
 * delayed ObjectURL revocation so WebKit never aborts the download prematurely).
 */
export async function downloadCsvFile(
  filename: string,
  csvContent: string
): Promise<CsvDownloadResult> {
  const bomContent = csvContent.startsWith('\uFEFF') ? csvContent : `\uFEFF${csvContent}`;

  const isNative = (() => {
    try {
      return Capacitor.isNativePlatform();
    } catch {
      return false;
    }
  })();

  if (isNative && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([bomContent], filename, { type: 'text/csv;charset=utf-8' });
      const canShareFiles =
        typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] });
      if (canShareFiles) {
        await navigator.share({
          files: [file],
          title: filename,
        });
        return 'shared';
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'shared';
      }
      // Fall through to anchor download fallback
    }
  }

  const blob = new Blob([bomContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Delay revocation so Safari / mobile WebViews finish reading the blob
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return 'downloaded';
}
