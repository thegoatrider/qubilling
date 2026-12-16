/**
 * Shared Date & Time Formatting Helpers
 * Enforces consistent `dd/mm/yyyy hh:mm` formatting across receipts, POS, KDS, and reports.
 */

function parseDate(input: Date | string | number): Date | null {
  const dt = input instanceof Date ? input : new Date(input);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export function formatDateDDMMYYYY(input: Date | string | number): string {
  const dt = parseDate(input);
  if (!dt) return '--/--/----';
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatTimeHHMM(input: Date | string | number): string {
  const dt = parseDate(input);
  if (!dt) return '--:--';
  const hh = String(dt.getHours()).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return `${hh}:${min}`;
}

export function formatDateTimeDDMMYYYY(input: Date | string | number): string {
  const dt = parseDate(input);
  if (!dt) return '--/--/---- --:--';
  return `${formatDateDDMMYYYY(dt)} ${formatTimeHHMM(dt)}`;
}
