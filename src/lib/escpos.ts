/**
 * Pure ASCII-Safe ESC/POS Receipt & KOT Ticket Formatter
 * Supports 32-column (2-inch), 40-column (76mm dot-matrix), and 48-column (80mm)
 * ASCII-only formatting ("Rs." instead of ₹) with resolution & technology awareness.
 */

import type { Station } from './pricing-tax-engine';
import type { PrinterColumns, PrinterDpi, PrinterTechnology } from './printerProfiles';
import { formatDateDDMMYYYY, formatTimeHHMM } from './dateTimeFormat';
import { base64ToBytes, type EscPosRasterData } from './billImageUtils';

export interface StructuredPrintJobData {
  restaurantName?: string;
  restaurantAddress?: string;
  orderNumber: string;
  tableNumber: string;
  kotNumber?: string;
  station?: Station;
  type: 'kot_ticket' | 'cancelled_slip' | 'customer_receipt' | 'test_slip';
  createdAt: string;
  printerName?: string;
  items: Array<{
    name: string;
    quantity: number;
    unitPricePaise?: number;
    specialInstructions?: string;
    modifiers?: string[];
  }>;
  subtotalPaise?: number;
  discountPaise?: number;
  discountReason?: string;
  serviceChargePaise?: number;
  serviceChargePercent?: number;
  cgstPaise?: number;
  sgstPaise?: number;
  gstPercent?: number;
  tipPaise?: number;
  totalGrossPaise?: number;
  invoiceNumber?: string;
  gstin?: string;
  paymentMode?: 'cash' | 'card' | 'upi' | 'split';
  splitPayments?: Array<{ method: 'cash' | 'card' | 'upi'; amountPaise: number }>;
  cashTenderedPaise?: number;
  changeDuePaise?: number;
  reprintCount?: number;
  specialInstructions?: string;
  billLogoEscPos?: EscPosRasterData;
  paymentQrEscPos?: EscPosRasterData;
}

export const ESC_POS_COMMANDS = {
  INIT: '\x1b\x40',                     // ESC @ (Initialize printer)
  ALIGN_LEFT: '\x1b\x61\x00',           // ESC a 0
  ALIGN_CENTER: '\x1b\x61\x01',         // ESC a 1
  FONT_A: '\x1b\x4d\x00',               // ESC M 0 (Standard Font A)
  LINE_SPACE_DEFAULT: '\x1b\x32',       // ESC 2 (Default 1/6-inch line spacing)
  COLOR_BLACK: '\x1b\x72\x00',          // ESC r 0 (Black ribbon on two-color impact)
  COLOR_RED: '\x1b\x72\x01',            // ESC r 1 (Red ribbon on two-color impact)
  KICK_DRAWER: '\x1b\x70\x00\x19\xfa',  // ESC p 0 25 250 (Cash drawer kick pulse)
  BUZZER_BEEP: '\x1b\x42\x02\x02',      // ESC B 2 2 (2 short kitchen beeps)
  CUT_FULL: '\x1d\x56\x00',             // GS V 0 (Full cut)
  CUT_PARTIAL: '\x1d\x56\x42\x00',      // GS V 'B' 0 (Feed + partial cut)
} as const;

export interface EscPosRenderMeta {
  dpi?: PrinterDpi;
  technology?: PrinterTechnology;
}

function encodeRasterCommand(raster: EscPosRasterData): Uint8Array {
  const bitmap = base64ToBytes(raster.dataBase64);
  const xL = raster.widthBytes & 0xff;
  const xH = (raster.widthBytes >> 8) & 0xff;
  const yL = raster.height & 0xff;
  const yH = (raster.height >> 8) & 0xff;
  const header = new Uint8Array([0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH]);
  const out = new Uint8Array(header.length + bitmap.length);
  out.set(header, 0);
  out.set(bitmap, header.length);
  return out;
}

function asciiToBytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    bytes[i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

/**
 * Encodes a structured print job into raw ASCII-safe ESC/POS bytes ready for
 * WebUSB / WebBluetooth / WebSerial printers (zero non-ASCII UTF-8 bytes).
 */
export function buildEscPosBytes(
  job: StructuredPrintJobData,
  width: PrinterColumns = 32,
  options?: {
    cut?: boolean;
    buzzer?: boolean;
    kickDrawer?: boolean;
    dpi?: PrinterDpi;
    technology?: PrinterTechnology;
    twoColorRibbon?: boolean;
    feedLines?: number;
  }
): Uint8Array {
  const isDotMatrix = options?.technology === 'dot_matrix';
  const asciiBody = renderStructuredJobToAscii(job, width, {
    dpi: options?.dpi,
    technology: options?.technology,
  });

  // For two-color dot-matrix kitchen printers (e.g. Epson TM-U220), highlight KOT alerts in red
  let formattedBody = asciiBody;
  if (isDotMatrix && options?.twoColorRibbon && job.type === 'kot_ticket') {
    formattedBody = asciiBody
      .split('\n')
      .map((line) => {
        if (
          line.includes('REPRINT #') ||
          line.startsWith('NOTE:') ||
          line.trim().startsWith('* ')
        ) {
          return `${ESC_POS_COMMANDS.COLOR_RED}${line}${ESC_POS_COMMANDS.COLOR_BLACK}`;
        }
        return line;
      })
      .join('\n');
  }

  const feedCount = options?.feedLines ?? (isDotMatrix ? 6 : width === 48 ? 4 : 3);
  const feedStr = '\n'.repeat(Math.max(2, feedCount));

  const chunks: Uint8Array[] = [];
  const initStr =
    ESC_POS_COMMANDS.INIT +
    ESC_POS_COMMANDS.FONT_A +
    ESC_POS_COMMANDS.LINE_SPACE_DEFAULT +
    (isDotMatrix && options?.twoColorRibbon ? ESC_POS_COMMANDS.COLOR_BLACK : '');
  chunks.push(asciiToBytes(initStr));

  // Top bill logo (receipts only, thermal printers)
  if (!isDotMatrix && job.type === 'customer_receipt' && job.billLogoEscPos) {
    chunks.push(asciiToBytes(ESC_POS_COMMANDS.ALIGN_CENTER));
    chunks.push(encodeRasterCommand(job.billLogoEscPos));
    chunks.push(asciiToBytes('\n' + ESC_POS_COMMANDS.ALIGN_LEFT));
  }

  chunks.push(asciiToBytes(formattedBody));

  // Bottom payment QR code (receipts only, thermal printers)
  if (!isDotMatrix && job.type === 'customer_receipt' && job.paymentQrEscPos) {
    chunks.push(asciiToBytes('\n' + ESC_POS_COMMANDS.ALIGN_CENTER));
    chunks.push(encodeRasterCommand(job.paymentQrEscPos));
    chunks.push(asciiToBytes('\nScan to Pay\n' + ESC_POS_COMMANDS.ALIGN_LEFT));
  }

  let tail = feedStr;
  if (options?.buzzer && job.type === 'kot_ticket') {
    tail += ESC_POS_COMMANDS.BUZZER_BEEP;
  }
  const hasCashPayment =
    job.paymentMode === 'cash' ||
    (job.paymentMode === 'split' &&
      Boolean(job.splitPayments?.some((s) => s.method === 'cash' && s.amountPaise > 0)));
  if (options?.kickDrawer && job.type === 'customer_receipt' && hasCashPayment) {
    tail += ESC_POS_COMMANDS.KICK_DRAWER;
  }
  if (options?.cut !== false) {
    tail += ESC_POS_COMMANDS.CUT_PARTIAL;
  }
  chunks.push(asciiToBytes(tail));

  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const bytes = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  return bytes;
}

/**
 * Strips diacritics and replaces non-ASCII characters (including ₹ -> Rs.).
 */
export function sanitizeAscii(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[^\x20-\x7E\n\r]/g, '');
}

function centerLine(text: string, width = 32): string {
  const clean = sanitizeAscii(text).slice(0, width);
  const pad = Math.max(0, Math.floor((width - clean.length) / 2));
  return ' '.repeat(pad) + clean;
}

function twoColumnLine(left: string, right: string, width = 32): string {
  const cleanLeft = sanitizeAscii(left);
  const cleanRight = sanitizeAscii(right);
  if (cleanLeft.length + cleanRight.length + 1 > width) {
    const maxLeft = Math.max(4, width - cleanRight.length - 1);
    const trimmed = cleanLeft.slice(0, maxLeft);
    const gap = Math.max(1, width - trimmed.length - cleanRight.length);
    return trimmed + ' '.repeat(gap) + cleanRight;
  }
  const spacing = Math.max(1, width - cleanLeft.length - cleanRight.length);
  return cleanLeft + ' '.repeat(spacing) + cleanRight;
}

function formatRs(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  return `${sign}Rs.${(Math.abs(paise) / 100).toFixed(2)}`;
}

/**
 * Renders structured print job data into strictly ASCII-safe 32-col (2-inch),
 * 40-col (76mm dot-matrix), or 48-col (80mm) plain text.
 */
export function renderStructuredJobToAscii(
  job: StructuredPrintJobData,
  width: PrinterColumns = 32,
  meta?: EscPosRenderMeta
): string {
  const separator = '-'.repeat(width);
  const doubleSeparator = '='.repeat(width);
  const lines: string[] = [];
  const restName = (job.restaurantName || 'SAFFRON & BEAN BISTRO').toUpperCase();
  const restAddr = job.restaurantAddress || 'Indiranagar, Bengaluru';
  const dateStr = formatDateDDMMYYYY(job.createdAt);
  const timeStr = formatTimeHHMM(job.createdAt);
  const sizeLabel = width === 48 ? '80mm' : width === 40 ? '76mm' : '2-inch';
  const dpiLabel = meta?.dpi ?? (width === 40 ? 160 : 203);
  const techLabel =
    (meta?.technology ?? (width === 40 ? 'dot_matrix' : 'thermal')) === 'dot_matrix'
      ? 'Impact'
      : 'Thermal';

  if (job.type === 'test_slip') {
    lines.push(doubleSeparator);
    lines.push(centerLine('*** PRINTER TEST SLIP ***', width));
    lines.push(centerLine(restName, width));
    lines.push(separator);
    lines.push(twoColumnLine('Printer:', (job.printerName || 'OS Default').slice(0, width - 9), width));
    lines.push(twoColumnLine('Size:', `${width} Cols (${sizeLabel})`, width));
    lines.push(twoColumnLine('Res:', `${dpiLabel} DPI ${techLabel}`, width));
    lines.push(twoColumnLine('Status:', 'ONLINE & READY', width));
    lines.push(twoColumnLine('Tested:', `${dateStr} ${timeStr}`, width));
    lines.push(separator);
    lines.push(centerLine('0123456789 ABCDEFGHIJKLMNOP', width));
    lines.push(centerLine('ASCII Rs. 1,234.50 OK', width));
    lines.push(doubleSeparator);
    lines.push(centerLine('[PRINTER TEST PASSED]', width));
    return lines.join('\n');
  }

  if (job.type === 'kot_ticket') {
    lines.push(centerLine(restName, width));
    if (job.reprintCount && job.reprintCount > 0) {
      lines.push(doubleSeparator);
      lines.push(centerLine(`*** REPRINT #${job.reprintCount} ***`, width));
      lines.push(doubleSeparator);
    } else {
      lines.push(centerLine('*** KITCHEN ORDER TICKET ***', width));
    }
    lines.push(centerLine(`STATION: ${(job.station || 'MAIN').toUpperCase()}`, width));
    lines.push(separator);
    lines.push(twoColumnLine(job.tableNumber, timeStr, width));
    lines.push(twoColumnLine('KOT:', job.kotNumber || 'N/A', width));
    lines.push(twoColumnLine('Order:', job.orderNumber, width));
    if (job.specialInstructions) {
      lines.push(separator);
      lines.push(`NOTE: ${sanitizeAscii(job.specialInstructions).toUpperCase()}`);
    }
    lines.push(separator);
    lines.push(twoColumnLine('QTY  ITEM', '', width));
    lines.push(separator);

    for (const item of job.items) {
      lines.push(`${String(item.quantity).padStart(2, ' ')}x ${sanitizeAscii(item.name)}`);
      if (item.modifiers && item.modifiers.length > 0) {
        lines.push(`    + ${sanitizeAscii(item.modifiers.join(', '))}`);
      }
      if (item.specialInstructions) {
        lines.push(`    * ${sanitizeAscii(item.specialInstructions).toUpperCase()}`);
      }
    }

    lines.push(separator);
    lines.push(centerLine('[END OF KOT]', width));
    return lines.join('\n');
  }

  // Customer Tax Invoice / Receipt
  lines.push(centerLine(restName, width));
  lines.push(centerLine(restAddr, width));
  if (job.gstin) {
    lines.push(centerLine(`GSTIN: ${job.gstin}`, width));
  }
  lines.push(centerLine('TAX INVOICE', width));
  lines.push(separator);
  lines.push(twoColumnLine('Inv:', job.invoiceNumber || job.orderNumber, width));
  lines.push(twoColumnLine(job.tableNumber, `${dateStr} ${timeStr}`, width));
  lines.push(separator);
  lines.push(twoColumnLine('QTY ITEM', 'AMT (Rs.)', width));
  lines.push(separator);

  for (const item of job.items) {
    const lineAmt =
      item.unitPricePaise !== undefined
        ? formatRs(item.unitPricePaise * item.quantity)
        : '';
    lines.push(twoColumnLine(`${item.quantity}x ${item.name}`, lineAmt, width));
    if (item.modifiers && item.modifiers.length > 0) {
      lines.push(`   + ${sanitizeAscii(item.modifiers.join(', '))}`.slice(0, width));
    }
    if (item.specialInstructions) {
      lines.push(`   * ${sanitizeAscii(item.specialInstructions)}`.slice(0, width));
    }
  }

  lines.push(separator);
  if (job.subtotalPaise !== undefined) {
    lines.push(twoColumnLine('Subtotal:', formatRs(job.subtotalPaise), width));
  }
  if (job.discountPaise && job.discountPaise > 0) {
    lines.push(twoColumnLine('Discount:', `-${formatRs(job.discountPaise)}`, width));
    if (job.discountReason) {
      lines.push(`  (${sanitizeAscii(job.discountReason)})`.slice(0, width));
    }
  }
  if (job.serviceChargePaise && job.serviceChargePaise > 0) {
    const scLabel = job.serviceChargePercent
      ? `Service Chg (${job.serviceChargePercent}%):`
      : 'Service Charge:';
    lines.push(twoColumnLine(scLabel, formatRs(job.serviceChargePaise), width));
  }
  const gstPct = job.gstPercent ?? 5;
  const halfRate = (gstPct / 2).toFixed(1);
  if (gstPct === 0) {
    lines.push(twoColumnLine('GST (0%):', formatRs(0), width));
  } else {
    if (job.cgstPaise !== undefined) {
      lines.push(twoColumnLine(`CGST (${halfRate}%):`, formatRs(job.cgstPaise), width));
    }
    if (job.sgstPaise !== undefined) {
      lines.push(twoColumnLine(`SGST (${halfRate}%):`, formatRs(job.sgstPaise), width));
    }
  }
  if (job.tipPaise && job.tipPaise > 0) {
    lines.push(twoColumnLine('Tip:', formatRs(job.tipPaise), width));
  }
  lines.push(doubleSeparator);
  if (job.totalGrossPaise !== undefined) {
    lines.push(twoColumnLine('GRAND TOTAL:', formatRs(job.totalGrossPaise), width));
  }
  if (job.paymentMode) {
    lines.push(twoColumnLine('Paid Via:', job.paymentMode.toUpperCase(), width));
    if (job.paymentMode === 'split' && job.splitPayments && job.splitPayments.length > 0) {
      for (const leg of job.splitPayments) {
        lines.push(twoColumnLine(`  ${leg.method.toUpperCase()}:`, formatRs(leg.amountPaise), width));
      }
    }
  }
  if (job.cashTenderedPaise && job.cashTenderedPaise > 0) {
    lines.push(twoColumnLine('Cash Tendered:', formatRs(job.cashTenderedPaise), width));
  }
  if (job.changeDuePaise && job.changeDuePaise > 0) {
    lines.push(twoColumnLine('Change Due:', formatRs(job.changeDuePaise), width));
  }
  lines.push(doubleSeparator);
  lines.push(centerLine('Thank You! Visit Again.', width));

  return lines.join('\n');
}
