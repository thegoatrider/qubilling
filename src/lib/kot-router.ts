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
 * Formats a sequential daily KOT number per station: KOT-YYYYMMDD-[F/B/D]-XXXX
 */
export function formatKotNumber(station: Station, seq: number, date = new Date()): string {
  const stamp = getLocalDateStamp(date);
  const code = station === 'food' ? 'F' : station === 'beverage' ? 'B' : 'D';
  return `KOT-${stamp}-${code}-${String(seq).padStart(4, '0')}`;
}

/**
 * Pure decomposition of an order into station-grouped KOT tickets.
 */
export function decomposeOrderIntoStationKots(
  input: OrderDecompositionInput,
  allocateStationSeq: (station: Station) => number,
  now = new Date()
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

  const createdAt = input.createdAt || now.toISOString();
  const tickets: LocalKotTicket[] = [];

  for (const station of STATION_ORDER) {
    const stationItems = grouped[station];
    if (stationItems.length === 0) continue;

    const seq = allocateStationSeq(station);
    const kotNumber = formatKotNumber(station, seq, now);

    tickets.push({
      id: `kot_${station}_${now.getTime()}_${seq}`,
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
  }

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
