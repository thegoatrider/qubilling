/**
 * Pure Multi-Station KOT Decomposition & Sequencing Helpers
 * Extracted from reference-logic/kot-router.ts (pure functions only, no DB/Supabase/network).
 */

import type { LineItemInput, Station } from './pricing-tax-engine';
import type { KotStatus } from './kot-state-derivation';

export interface LocalKotTicket {
  id: string;
  orderId: string;
  orderNumber: string;
  invoiceNumber?: string;
  tableLabel: string;
  kotNumber: string;
  station: Station;
  status: KotStatus;
  items: LineItemInput[];
  specialInstructions?: string;
  createdAt: string;
  acceptedAt?: string;
  preparingAt?: string;
  readyAt?: string;
  servedAt?: string;
  reprintCount: number;
}

export interface OrderDecompositionInput {
  orderId: string;
  orderNumber: string;
  invoiceNumber?: string;
  tableLabel: string;
  items: LineItemInput[];
  specialInstructions?: string;
  createdAt?: string;
}

const STATION_ORDER: Station[] = ['food', 'beverage', 'dessert'];

/**
 * Formats an operational date string YYYYMMDD in local time.
 */
export function getLocalDateStamp(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

/**
 * Formats a sequential GST-compliant invoice number (<= 16 characters).
 * Format: INV-YYMMDD-XXXX (15 characters).
 */
export function formatInvoiceNumber(seq: number, date = new Date()): string {
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const num = String(seq).padStart(4, '0');
  return `INV-${yy}${mm}${dd}-${num}`;
}

/**
 * Formats a sequential daily KOT number matching the bill/invoice main number:
 * KOT-YYMMDD-XXXX (or KOT-YYMMDD-XXXX-N when multiple KOTs exist for the same order).
 */
export function formatKotNumber(
  seq: number,
  date = new Date(),
  subIndex?: number
): string {
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const num = String(seq).padStart(4, '0');
  const base = `KOT-${yy}${mm}${dd}-${num}`;
  return subIndex && subIndex > 0 ? `${base}-${subIndex}` : base;
}

export interface DailyCounters {
  dateStamp: string;
  orderSeq: number;
  invoiceSeq: number;
  kotSeq: Record<Station, number>;
}

/**
 * Parses a sequential POS order number (ORD-XXX). Ignores QR-* guest suffixes.
 */
export function parseDailyOrderSeq(orderNumber?: string): number | null {
  if (!orderNumber) return null;
  const match = orderNumber.trim().match(/^ORD-(\d+)$/i);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Parses a daily invoice sequence number matching INV-YYMMDD-XXXX for the given YYYYMMDD stamp.
 */
export function parseDailyInvoiceSeq(
  invoiceNumber: string | undefined,
  dateStamp: string
): number | null {
  if (!invoiceNumber || dateStamp.length !== 8) return null;
  const yyMmDd = dateStamp.slice(2);
  const match = invoiceNumber.trim().match(new RegExp(`^INV-${yyMmDd}-(\\d+)$`, 'i'));
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Parses a daily KOT sequence number matching either the unified format
 * (KOT-YYMMDD-XXXX or KOT-YYMMDD-XXXX-N) or legacy format (KOT-YYYYMMDD-[F|B|D]-XXXX).
 */
export function parseDailyKotSeq(
  kotNumber: string | undefined,
  dateStamp: string,
  fallbackStation: Station = 'food'
): { station: Station; seq: number } | null {
  if (!kotNumber || dateStamp.length !== 8) return null;
  const trimmed = kotNumber.trim();
  const yyMmDd = dateStamp.slice(2);

  const unifiedMatch = trimmed.match(new RegExp(`^KOT-${yyMmDd}-(\\d+)(?:-\\d+)?$`, 'i'));
  if (unifiedMatch) {
    const seq = Number(unifiedMatch[1]);
    return Number.isFinite(seq) && seq > 0 ? { station: fallbackStation, seq } : null;
  }

  const legacyMatch = trimmed.match(new RegExp(`^KOT-${dateStamp}-(F|B|D)-(\\d+)$`, 'i'));
  if (!legacyMatch) return null;
  const code = legacyMatch[1].toUpperCase();
  const station: Station = code === 'F' ? 'food' : code === 'B' ? 'beverage' : 'dessert';
  const seq = Number(legacyMatch[2]);
  return Number.isFinite(seq) && seq > 0 ? { station, seq } : null;
}

/**
 * Derives the highest order, invoice, and per-station KOT sequence numbers
 * observed in orders and KOTs for the given local YYYYMMDD dateStamp.
 */
export function deriveDailyCountersFromRecords(
  orders: ReadonlyArray<{ orderNumber?: string; invoiceNumber?: string; createdAt?: string }>,
  kots: ReadonlyArray<{ kotNumber?: string; station?: Station; createdAt?: string }>,
  dateStamp: string
): DailyCounters {
  let orderSeq = 0;
  let invoiceSeq = 0;
  const kotSeq: Record<Station, number> = { food: 0, beverage: 0, dessert: 0 };

  for (const order of orders) {
    const invSeq = parseDailyInvoiceSeq(order.invoiceNumber, dateStamp);
    if (invSeq !== null) {
      if (invSeq > invoiceSeq) invoiceSeq = invSeq;
      if (invSeq > orderSeq) orderSeq = invSeq;
    }

    if (order.createdAt) {
      const createdDate = new Date(order.createdAt);
      if (!Number.isNaN(createdDate.getTime()) && getLocalDateStamp(createdDate) === dateStamp) {
        const ordSeq = parseDailyOrderSeq(order.orderNumber);
        if (ordSeq !== null && ordSeq > orderSeq) {
          orderSeq = ordSeq;
        }
      }
    }
  }

  for (const kot of kots) {
    const parsed = parseDailyKotSeq(kot.kotNumber, dateStamp, kot.station || 'food');
    if (parsed) {
      if (parsed.seq > kotSeq[parsed.station]) {
        kotSeq[parsed.station] = parsed.seq;
      }
      if (parsed.seq > orderSeq) {
        orderSeq = parsed.seq;
      }
    }
  }

  return { dateStamp, orderSeq, invoiceSeq, kotSeq };
}

/**
 * Merges multiple DailyCounters snapshots for `dateStamp`, taking the maximum
 * sequence for each counter and ignoring snapshots from other days.
 */
export function mergeDailyCounters(
  dateStamp: string,
  ...sources: Array<Partial<DailyCounters> | null | undefined>
): DailyCounters {
  let orderSeq = 0;
  let invoiceSeq = 0;
  const kotSeq: Record<Station, number> = { food: 0, beverage: 0, dessert: 0 };

  for (const src of sources) {
    if (!src || src.dateStamp !== dateStamp) continue;
    orderSeq = Math.max(orderSeq, Number(src.orderSeq || 0));
    invoiceSeq = Math.max(invoiceSeq, Number(src.invoiceSeq || 0));
    if (src.kotSeq) {
      kotSeq.food = Math.max(kotSeq.food, Number(src.kotSeq.food || 0));
      kotSeq.beverage = Math.max(kotSeq.beverage, Number(src.kotSeq.beverage || 0));
      kotSeq.dessert = Math.max(kotSeq.dessert, Number(src.kotSeq.dessert || 0));
    }
  }

  return { dateStamp, orderSeq, invoiceSeq, kotSeq };
}

/**
 * Allocates a collision-free daily invoice sequence number for `date`.
 * Prefers `preferredSeq` (e.g. matching a held order's daily ORD-XXX number)
 * when that invoice number has not already been issued to another order;
 * otherwise advances past both `currentInvoiceSeq` / `currentOrderSeq` and any
 * existing invoice numbers in `orders` for that date.
 */
export function allocateNextInvoiceSeq(
  orders: ReadonlyArray<{ id?: string; invoiceNumber?: string }>,
  currentInvoiceSeq: number,
  currentOrderSeq: number,
  preferredSeq?: number | null,
  date = new Date(),
  excludeOrderId?: string
): number {
  const usedNumbers = new Set<string>();
  for (const order of orders) {
    if (!order.invoiceNumber) continue;
    if (excludeOrderId && order.id === excludeOrderId) continue;
    usedNumbers.add(order.invoiceNumber.trim().toUpperCase());
  }

  if (
    preferredSeq != null &&
    Number.isFinite(preferredSeq) &&
    preferredSeq > 0 &&
    !usedNumbers.has(formatInvoiceNumber(preferredSeq, date).toUpperCase())
  ) {
    return preferredSeq;
  }

  let candidate = Math.max(currentInvoiceSeq, currentOrderSeq) + 1;
  while (usedNumbers.has(formatInvoiceNumber(candidate, date).toUpperCase())) {
    candidate += 1;
  }
  return candidate;
}

/**
 * Pure decomposition of an order into station-grouped KOT tickets.
 */
export function decomposeOrderIntoStationKots(
  input: OrderDecompositionInput,
  allocateStationSeq: (station: Station) => number,
  now = new Date(),
  existingKotCount = 0
): LocalKotTicket[] {
  const grouped: Record<Station, LineItemInput[]> = {
    food: [],
    beverage: [],
    dessert: [],
  };

  for (const item of input.items) {
    const st: Station = item.station || 'food';
    grouped[st].push(item);
  }

  const activeStations = STATION_ORDER.filter((st) => grouped[st].length > 0);
  const needsSubIndex = existingKotCount > 0 || activeStations.length > 1;
  const createdAt = input.createdAt || now.toISOString();
  const tickets: LocalKotTicket[] = [];

  activeStations.forEach((station, idx) => {
    const stationItems = grouped[station];
    const seq = allocateStationSeq(station);
    const subIndex = needsSubIndex ? existingKotCount + idx + 1 : undefined;
    const kotNumber = formatKotNumber(seq, now, subIndex);

    tickets.push({
      id: `kot_${station}_${now.getTime()}_${seq}${subIndex ? `_${subIndex}` : ''}`,
      orderId: input.orderId,
      orderNumber: input.orderNumber,
      invoiceNumber: input.invoiceNumber,
      tableLabel: input.tableLabel,
      kotNumber,
      station,
      status: 'pending',
      items: stationItems,
      specialInstructions: input.specialInstructions,
      createdAt,
      reprintCount: 0,
    });
  });

  return tickets;
}

/**
 * Pure helper to return the next valid workflow status for a KOT ticket.
 * Simplified 2-step KDS workflow: pending -> accepted -> ready.
 */
export function getNextKotStatus(current: KotStatus): KotStatus | null {
  switch (current) {
    case 'pending':
      return 'accepted';
    case 'accepted':
      return 'ready';
    default:
      return null;
  }
}
