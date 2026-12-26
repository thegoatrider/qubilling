/**
 * Utilities for resizing/validating Bill Logo and Payment QR images
 * and converting them to 1-bit monochrome ESC/POS raster bitmaps (GS v 0).
 */

export interface EscPosRasterData {
  widthBytes: number;
  height: number;
  dataBase64: string;
}

export interface ProcessedBillImage {
  dataUrl: string;
  width: number;
  height: number;
  raster: EscPosRasterData;
}

const MAX_RAW_FILE_BYTES = 2 * 1024 * 1024; // 2 MB upload limit
const MAX_STORED_DATA_URL_LEN = 15_000; // ~11 KB binary cap to protect localStorage & DB
const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/svg+xml',
]);

function encodeCompactDataUrl(canvas: HTMLCanvasElement): string {
  const formats: Array<[string, number]> = [
    ['image/webp', 0.6],
    ['image/webp', 0.4],
    ['image/webp', 0.25],
    ['image/jpeg', 0.6],
    ['image/jpeg', 0.4],
    ['image/jpeg', 0.25],
  ];
  let best = canvas.toDataURL('image/png');
  for (const [mime, quality] of formats) {
    const candidate = canvas.toDataURL(mime, quality);
    if (candidate.startsWith(`data:${mime}`) && candidate.length < best.length) {
      best = candidate;
    }
    if (best.length <= MAX_STORED_DATA_URL_LEN) {
      return best;
    }
  }
  return best;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read the selected image file.'));
    };
    img.src = url;
  });
}

/**
 * Validates, resizes (preserving aspect ratio), and converts an uploaded image
 * into a compact PNG data URL + 1-bit ESC/POS monochrome raster bitmap.
 */
export async function processBillImageUpload(
  file: File,
  options: { maxWidth: number; maxHeight: number; label: string }
): Promise<ProcessedBillImage> {
  if (file.type && !ALLOWED_MIME_TYPES.has(file.type.toLowerCase())) {
    throw new Error(`${options.label} must be a PNG, JPG, WebP, or SVG image.`);
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error(`${options.label} file must be 2 MB or smaller.`);
  }

  const img = await loadImageFromFile(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) {
    throw new Error(`Invalid ${options.label.toLowerCase()} dimensions.`);
  }

  const scale = Math.min(1, options.maxWidth / srcW, options.maxHeight / srcH);
  const targetW = Math.max(8, Math.round(srcW * scale));
  const targetH = Math.max(8, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas is unavailable in this browser.');
  }

  // Fill white background so transparent PNGs print cleanly on white thermal paper
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const dataUrl = encodeCompactDataUrl(canvas);
  if (dataUrl.length > MAX_STORED_DATA_URL_LEN) {
    throw new Error(
      `${options.label} is still too large (${Math.round(dataUrl.length / 1024)} KB). Please use a simpler/smaller image.`
    );
  }

  // Convert RGBA pixels to 1-bit monochrome ESC/POS raster (MSB first per byte)
  const imgData = ctx.getImageData(0, 0, targetW, targetH).data;
  const widthBytes = Math.ceil(targetW / 8);
  const rasterBytes = new Uint8Array(widthBytes * targetH);

  for (let y = 0; y < targetH; y++) {
    for (let x = 0; x < targetW; x++) {
      const idx = (y * targetW + x) * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      const a = imgData[idx + 3];
      // Blend alpha onto white and threshold luminance
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) * (a / 255) + 255 * (1 - a / 255);
      if (lum < 165) {
        rasterBytes[y * widthBytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }

  return {
    dataUrl,
    width: targetW,
    height: targetH,
    raster: {
      widthBytes,
      height: targetH,
      dataBase64: bytesToBase64(rasterBytes),
    },
  };
}
