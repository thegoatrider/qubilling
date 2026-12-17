/**
 * Restaurant Printer Hardware Profiles & Auto-Detection
 * Covers 80mm thermal (cable & Bluetooth), 2-inch compact thermal (handheld BT & small counter),
 * and 76mm dot-matrix impact kitchen printers.
 */

export type PrinterPaperSize = '2inch' | '76mm' | '80mm';
export type PrinterColumns = 32 | 40 | 48;
export type PrinterDpi = 160 | 180 | 203;
export type PrinterTechnology = 'thermal' | 'dot_matrix';
export type PrinterConnectionHint = 'cable' | 'bluetooth' | 'both';

export interface PrinterHardwareSpec {
  id: string;
  brand: string;
  model: string;
  categoryLabel: string;
  paperSize: PrinterPaperSize;
  paperLabel: string;
  columns: PrinterColumns;
  dpi: PrinterDpi;
  dotsWidth: 384 | 400 | 512 | 576;
  technology: PrinterTechnology;
  connection: PrinterConnectionHint;
  supportsAutoCut: boolean;
  supportsBuzzer: boolean;
  supportsCashDrawer: boolean;
  supportsTwoColorRibbon?: boolean;
  feedLinesAfterPrint: number;
  /** CSS width for browser @media print & preview scaling */
  cssWidthMm: number;
  /** Base font size (px) tuned for this paper size & DPI */
  printFontSizePx: number;
  printLineHeight: number;
  /** Substrings matched case-insensitively against USB productName / BT deviceName */
  matchTokens: string[];
  /** Optional USB Vendor IDs */
  usbVendorIds?: number[];
}

export const SUPPORTED_PRINTER_CATALOG: ReadonlyArray<PrinterHardwareSpec> = [
  // --- 80mm (3-inch) Cable Thermal Printers ---
  {
    id: 'epson_tm_t82x',
    brand: 'Epson',
    model: 'TM-T82X',
    categoryLabel: '80mm (3-inch) · Cable',
    paperSize: '80mm',
    paperLabel: '80mm (3-inch)',
    columns: 48,
    dpi: 203,
    dotsWidth: 576,
    technology: 'thermal',
    connection: 'cable',
    supportsAutoCut: true,
    supportsBuzzer: true,
    supportsCashDrawer: true,
    feedLinesAfterPrint: 4,
    cssWidthMm: 80,
    printFontSizePx: 10.5,
    printLineHeight: 1.34,
    matchTokens: ['tm-t82', 'tmt82', 'tm-t8', 'epson tm-t'],
    usbVendorIds: [0x04b8],
  },
  {
    id: 'tvs_rp_3160_gold',
    brand: 'TVS',
    model: 'RP 3160 Gold',
    categoryLabel: '80mm (3-inch) · Cable',
    paperSize: '80mm',
    paperLabel: '80mm (3-inch)',
    columns: 48,
    dpi: 203,
    dotsWidth: 576,
    technology: 'thermal',
    connection: 'cable',
    supportsAutoCut: true,
    supportsBuzzer: true,
    supportsCashDrawer: true,
    feedLinesAfterPrint: 4,
    cssWidthMm: 80,
    printFontSizePx: 10.5,
    printLineHeight: 1.34,
    matchTokens: ['3160', 'rp 3160', 'rp3160'],
  },
  {
    id: 'rugtek_rp80',
    brand: 'Rugtek',
    model: 'RP80',
    categoryLabel: '80mm (3-inch) · Cable',
    paperSize: '80mm',
    paperLabel: '80mm (3-inch)',
    columns: 48,
    dpi: 203,
    dotsWidth: 576,
    technology: 'thermal',
    connection: 'cable',
    supportsAutoCut: true,
    supportsBuzzer: true,
    supportsCashDrawer: true,
    feedLinesAfterPrint: 4,
    cssWidthMm: 80,
    printFontSizePx: 10.5,
    printLineHeight: 1.34,
    matchTokens: ['rp80', 'rp-80'],
  },
  {
    id: 'retsol_rtp_82',
    brand: 'Retsol',
    model: 'RTP 82',
    categoryLabel: '80mm (3-inch) · Cable',
    paperSize: '80mm',
    paperLabel: '80mm (3-inch)',
    columns: 48,
    dpi: 203,
    dotsWidth: 576,
    technology: 'thermal',
    connection: 'cable',
    supportsAutoCut: true,
    supportsBuzzer: true,
    supportsCashDrawer: true,
    feedLinesAfterPrint: 4,
    cssWidthMm: 80,
    printFontSizePx: 10.5,
    printLineHeight: 1.34,
    matchTokens: ['rtp 82', 'rtp82', 'rtp-82', 'retsol'],
  },
  {
    id: 'posiflex_pp_8800',
    brand: 'Posiflex',
    model: 'PP-8800',
    categoryLabel: '80mm (3-inch) · Cable',
    paperSize: '80mm',
    paperLabel: '80mm (3-inch)',
    columns: 48,
    dpi: 203,
    dotsWidth: 576,
    technology: 'thermal',
    connection: 'cable',
    supportsAutoCut: true,
    supportsBuzzer: true,
    supportsCashDrawer: true,
    feedLinesAfterPrint: 4,
    cssWidthMm: 80,
    printFontSizePx: 10.5,
    printLineHeight: 1.34,
    matchTokens: ['pp-8800', 'pp8800', 'posiflex'],
    usbVendorIds: [0x0d3a],
  },
  {
    id: 'everycom_ec_901',
    brand: 'Everycom',
    model: 'EC-901',
    categoryLabel: '80mm (3-inch) · Cable',
    paperSize: '80mm',
    paperLabel: '80mm (3-inch)',
    columns: 48,
    dpi: 203,
    dotsWidth: 576,
    technology: 'thermal',
    connection: 'cable',
    supportsAutoCut: true,
    supportsBuzzer: true,
    supportsCashDrawer: true,
    feedLinesAfterPrint: 4,
    cssWidthMm: 80,
    printFontSizePx: 10.5,
    printLineHeight: 1.34,
    matchTokens: ['ec-901', 'ec901'],
  },

  // --- 80mm (3-inch) Bluetooth Thermal Printers ---
  {
    id: 'rugtek_rp80_bt',
    brand: 'Rugtek',
    model: 'RP80 BT',
    categoryLabel: '80mm (3-inch) · Bluetooth',
    paperSize: '80mm',
    paperLabel: '80mm (3-inch)',
    columns: 48,
    dpi: 203,
    dotsWidth: 576,
    technology: 'thermal',
    connection: 'bluetooth',
    supportsAutoCut: true,
    supportsBuzzer: false,
    supportsCashDrawer: false,
    feedLinesAfterPrint: 4,
    cssWidthMm: 80,
    printFontSizePx: 10.5,
    printLineHeight: 1.34,
    matchTokens: ['rp80 bt', 'rp80bt', 'rp80-bt'],
  },
  {
    id: 'everycom_ec_901_bt',
    brand: 'Everycom',
    model: 'EC-901 BT',
    categoryLabel: '80mm (3-inch) · Bluetooth',
    paperSize: '80mm',
    paperLabel: '80mm (3-inch)',
    columns: 48,
    dpi: 203,
    dotsWidth: 576,
    technology: 'thermal',
    connection: 'bluetooth',
    supportsAutoCut: true,
    supportsBuzzer: false,
    supportsCashDrawer: false,
    feedLinesAfterPrint: 4,
    cssWidthMm: 80,
    printFontSizePx: 10.5,
    printLineHeight: 1.34,
    matchTokens: ['ec-901 bt', 'ec901 bt', 'ec-901bt', 'ec901bt'],
  },
  {
    id: 'tvs_rp_3230_bt',
    brand: 'TVS',
    model: 'RP 3230 BT',
    categoryLabel: '80mm (3-inch) · Bluetooth',
    paperSize: '80mm',
    paperLabel: '80mm (3-inch)',
    columns: 48,
    dpi: 203,
    dotsWidth: 576,
    technology: 'thermal',
    connection: 'bluetooth',
    supportsAutoCut: true,
    supportsBuzzer: false,
    supportsCashDrawer: false,
    feedLinesAfterPrint: 4,
    cssWidthMm: 80,
    printFontSizePx: 10.5,
    printLineHeight: 1.34,
    matchTokens: ['3230', 'rp 3230', 'rp3230'],
  },

  // --- 2-inch Compact Thermal Printers (Handheld Bluetooth & Small Counter Cable) ---
  {
    id: 'milestone_mpt_ii',
    brand: 'Milestone',
    model: 'MPT-II',
    categoryLabel: '2-inch Compact · Bluetooth Handheld',
    paperSize: '2inch',
    paperLabel: '2-inch Roll',
    columns: 32,
    dpi: 203,
    dotsWidth: 384,
    technology: 'thermal',
    connection: 'bluetooth',
    supportsAutoCut: false,
    supportsBuzzer: false,
    supportsCashDrawer: false,
    feedLinesAfterPrint: 3,
    cssWidthMm: 48,
    printFontSizePx: 9.5,
    printLineHeight: 1.32,
    matchTokens: ['mpt-ii', 'mpt-2', 'mpt2', 'milestone'],
  },
  {
    id: 'hoin_hl_58',
    brand: 'Hoin',
    model: 'HL-58',
    categoryLabel: '2-inch Compact · Bluetooth Handheld',
    paperSize: '2inch',
    paperLabel: '2-inch Roll',
    columns: 32,
    dpi: 203,
    dotsWidth: 384,
    technology: 'thermal',
    connection: 'bluetooth',
    supportsAutoCut: false,
    supportsBuzzer: false,
    supportsCashDrawer: false,
    feedLinesAfterPrint: 3,
    cssWidthMm: 48,
    printFontSizePx: 9.5,
    printLineHeight: 1.32,
    matchTokens: ['hl-58', 'hl58', 'hoin'],
  },
  {
    id: 'rugtek_bp02',
    brand: 'Rugtek',
    model: 'BP02',
    categoryLabel: '2-inch Compact · Bluetooth Handheld',
    paperSize: '2inch',
    paperLabel: '2-inch Roll',
    columns: 32,
    dpi: 203,
    dotsWidth: 384,
    technology: 'thermal',
    connection: 'bluetooth',
    supportsAutoCut: false,
    supportsBuzzer: false,
    supportsCashDrawer: false,
    feedLinesAfterPrint: 3,
    cssWidthMm: 48,
    printFontSizePx: 9.5,
    printLineHeight: 1.32,
    matchTokens: ['bp02', 'bp-02'],
  },
  {
    id: 'tvs_rp_3200_lite',
    brand: 'TVS',
    model: 'RP 3200 Lite',
    categoryLabel: '2-inch Compact · Bluetooth / Cable',
    paperSize: '2inch',
    paperLabel: '2-inch Roll',
    columns: 32,
    dpi: 203,
    dotsWidth: 384,
    technology: 'thermal',
    connection: 'both',
    supportsAutoCut: false,
    supportsBuzzer: false,
    supportsCashDrawer: false,
    feedLinesAfterPrint: 3,
    cssWidthMm: 48,
    printFontSizePx: 9.5,
    printLineHeight: 1.32,
    matchTokens: ['3200', 'rp 3200', 'rp3200'],
  },
  {
    id: 'everycom_ec_58',
    brand: 'Everycom',
    model: 'EC-58',
    categoryLabel: '2-inch Compact · Bluetooth / Cable',
    paperSize: '2inch',
    paperLabel: '2-inch Roll',
    columns: 32,
    dpi: 203,
    dotsWidth: 384,
    technology: 'thermal',
    connection: 'both',
    supportsAutoCut: false,
    supportsBuzzer: false,
    supportsCashDrawer: true,
    feedLinesAfterPrint: 3,
    cssWidthMm: 48,
    printFontSizePx: 9.5,
    printLineHeight: 1.32,
    matchTokens: ['ec-58', 'ec58'],
  },
  {
    id: 'rugtek_rp58',
    brand: 'Rugtek',
    model: 'RP58',
    categoryLabel: '2-inch Compact · Cable',
    paperSize: '2inch',
    paperLabel: '2-inch Roll',
    columns: 32,
    dpi: 203,
    dotsWidth: 384,
    technology: 'thermal',
    connection: 'cable',
    supportsAutoCut: false,
    supportsBuzzer: false,
    supportsCashDrawer: true,
    feedLinesAfterPrint: 3,
    cssWidthMm: 48,
    printFontSizePx: 9.5,
    printLineHeight: 1.32,
    matchTokens: ['rp58', 'rp-58'],
  },

  // --- 76mm Dot-Matrix Impact Kitchen Printer ---
  {
    id: 'epson_tm_u220',
    brand: 'Epson',
    model: 'TM-U220',
    categoryLabel: '76mm · Dot-Matrix Kitchen',
    paperSize: '76mm',
    paperLabel: '76mm Dot-Matrix',
    columns: 40,
    dpi: 160,
    dotsWidth: 400,
    technology: 'dot_matrix',
    connection: 'cable',
    supportsAutoCut: true,
    supportsBuzzer: true,
    supportsCashDrawer: true,
    supportsTwoColorRibbon: true,
    feedLinesAfterPrint: 6,
    cssWidthMm: 76,
    printFontSizePx: 10,
    printLineHeight: 1.38,
    matchTokens: ['tm-u220', 'tmu220', 'u220'],
    usbVendorIds: [0x04b8],
  },
];

// Generic fallback presets by paper size
export const GENERIC_2INCH_SPEC: PrinterHardwareSpec = {
  id: 'generic_2inch',
  brand: 'Generic',
  model: '2-inch Thermal',
  categoryLabel: '2-inch Compact · Thermal',
  paperSize: '2inch',
  paperLabel: '2-inch Roll',
  columns: 32,
  dpi: 203,
  dotsWidth: 384,
  technology: 'thermal',
  connection: 'both',
  supportsAutoCut: false,
  supportsBuzzer: false,
  supportsCashDrawer: false,
  feedLinesAfterPrint: 3,
  cssWidthMm: 48,
  printFontSizePx: 9.5,
  printLineHeight: 1.32,
  matchTokens: [],
};

export const GENERIC_76MM_SPEC: PrinterHardwareSpec = {
  id: 'generic_76mm',
  brand: 'Generic',
  model: '76mm Dot-Matrix',
  categoryLabel: '76mm · Dot-Matrix Kitchen',
  paperSize: '76mm',
  paperLabel: '76mm Dot-Matrix',
  columns: 40,
  dpi: 160,
  dotsWidth: 400,
  technology: 'dot_matrix',
  connection: 'cable',
  supportsAutoCut: true,
  supportsBuzzer: true,
  supportsCashDrawer: true,
  supportsTwoColorRibbon: true,
  feedLinesAfterPrint: 6,
  cssWidthMm: 76,
  printFontSizePx: 10,
  printLineHeight: 1.38,
  matchTokens: [],
};

export const GENERIC_80MM_SPEC: PrinterHardwareSpec = {
  id: 'generic_80mm',
  brand: 'Generic',
  model: '80mm Thermal',
  categoryLabel: '80mm (3-inch) · Thermal',
  paperSize: '80mm',
  paperLabel: '80mm (3-inch)',
  columns: 48,
  dpi: 203,
  dotsWidth: 576,
  technology: 'thermal',
  connection: 'both',
  supportsAutoCut: true,
  supportsBuzzer: true,
  supportsCashDrawer: true,
  feedLinesAfterPrint: 4,
  cssWidthMm: 80,
  printFontSizePx: 10.5,
  printLineHeight: 1.34,
  matchTokens: [],
};

export function getPrinterSpecById(id?: string | null): PrinterHardwareSpec | null {
  if (!id) return null;
  if (id === GENERIC_2INCH_SPEC.id) return GENERIC_2INCH_SPEC;
  if (id === GENERIC_76MM_SPEC.id) return GENERIC_76MM_SPEC;
  if (id === GENERIC_80MM_SPEC.id) return GENERIC_80MM_SPEC;
  return SUPPORTED_PRINTER_CATALOG.find((p) => p.id === id) ?? null;
}

export function getDefaultSpecForColumns(
  columns: PrinterColumns,
  technology?: PrinterTechnology
): PrinterHardwareSpec {
  if (columns === 40 || technology === 'dot_matrix') return GENERIC_76MM_SPEC;
  if (columns === 48) return GENERIC_80MM_SPEC;
  return GENERIC_2INCH_SPEC;
}

/**
 * Auto-detects a printer hardware profile from device name, transport, and optional USB Vendor ID.
 * Falls back to transport/name heuristics so unknown 80mm/2-inch/76mm printers still get sensible defaults.
 */
export function detectPrinterSpec(params: {
  deviceName?: string | null;
  transport?: 'usb' | 'bluetooth' | 'ble' | 'classic' | 'serial' | null;
  usbVendorId?: number;
}): PrinterHardwareSpec {
  const nameLower = (params.deviceName || '').toLowerCase();
  const isBt =
    params.transport === 'bluetooth' ||
    params.transport === 'ble' ||
    params.transport === 'classic';

  // 1. Exact token match (prefer BT-specific variant when connected over Bluetooth)
  const tokenMatches = SUPPORTED_PRINTER_CATALOG.filter((spec) =>
    spec.matchTokens.some((token) => nameLower.includes(token))
  );
  if (tokenMatches.length > 0) {
    if (isBt) {
      const btMatch = tokenMatches.find(
        (m) => m.connection === 'bluetooth' || m.connection === 'both'
      );
      if (btMatch) return btMatch;
    } else {
      const cableMatch = tokenMatches.find(
        (m) => m.connection === 'cable' || m.connection === 'both'
      );
      if (cableMatch) return cableMatch;
    }
    return tokenMatches[0];
  }

  // 2. Heuristic keywords in device name
  if (nameLower.includes('u220') || nameLower.includes('dot') || nameLower.includes('76mm')) {
    return GENERIC_76MM_SPEC;
  }
  if (
    nameLower.includes('80') ||
    nameLower.includes('3inch') ||
    nameLower.includes('3 inch') ||
    nameLower.includes('pos-80') ||
    nameLower.includes('pos80')
  ) {
    return isBt
      ? { ...GENERIC_80MM_SPEC, supportsBuzzer: false, supportsCashDrawer: false }
      : GENERIC_80MM_SPEC;
  }
  if (
    nameLower.includes('2inch') ||
    nameLower.includes('2 inch') ||
    nameLower.includes('mpt') ||
    nameLower.includes('hl-') ||
    nameLower.includes('bp02') ||
    nameLower.includes('58')
  ) {
    return GENERIC_2INCH_SPEC;
  }

  // 3. USB Vendor ID fallback (Epson / Posiflex default to 80mm thermal)
  if (params.usbVendorId === 0x04b8) {
    return SUPPORTED_PRINTER_CATALOG.find((p) => p.id === 'epson_tm_t82x')!;
  }
  if (params.usbVendorId === 0x0d3a) {
    return SUPPORTED_PRINTER_CATALOG.find((p) => p.id === 'posiflex_pp_8800')!;
  }

  // 4. Transport default: desktop USB/Serial printers are most commonly 80mm; handheld BT defaults to 2-inch
  if (isBt) {
    return GENERIC_2INCH_SPEC;
  }
  return GENERIC_80MM_SPEC;
}

/**
 * Formats a human-readable size + resolution badge.
 */
export function formatPrinterSizeAndResolution(spec: {
  paperLabel?: string;
  columns: PrinterColumns;
  dpi: PrinterDpi;
  technology: PrinterTechnology;
}): string {
  const sizeLabel =
    spec.paperLabel ||
    (spec.columns === 48
      ? '80mm (3-inch)'
      : spec.columns === 40
      ? '76mm Dot-Matrix'
      : '2-inch Roll');
  const techLabel = spec.technology === 'dot_matrix' ? 'Impact' : 'Thermal';
  return `${sizeLabel} · ${spec.columns} cols · ${spec.dpi} DPI ${techLabel}`;
}

export function resolveActiveFallbackSpec(settings: {
  paperWidth: PrinterColumns;
  printerDpi?: PrinterDpi;
  printerTechnology?: PrinterTechnology;
  printerModelId?: string;
}): PrinterHardwareSpec {
  const byId = getPrinterSpecById(settings.printerModelId);
  const base =
    byId ?? getDefaultSpecForColumns(settings.paperWidth, settings.printerTechnology);
  const columns = settings.paperWidth;
  const technology = settings.printerTechnology ?? base.technology;
  const dpi = settings.printerDpi ?? base.dpi;
  const sizeFallback = getDefaultSpecForColumns(columns, technology);
  return {
    ...base,
    columns,
    paperSize: sizeFallback.paperSize,
    paperLabel: sizeFallback.paperLabel,
    dotsWidth: sizeFallback.dotsWidth,
    cssWidthMm: sizeFallback.cssWidthMm,
    printFontSizePx: sizeFallback.printFontSizePx,
    printLineHeight: sizeFallback.printLineHeight,
    dpi,
    technology,
  };
}

/**
 * Sets CSS custom properties on document.documentElement so @media print
 * adapts page width, font size, and line height to the active printer's size and resolution.
 */
export function applyPrintPageCssVars(spec: {
  cssWidthMm: number;
  printFontSizePx: number;
  printLineHeight: number;
}): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--print-page-width', `${spec.cssWidthMm}mm`);
  root.style.setProperty('--print-font-size', `${spec.printFontSizePx}px`);
  root.style.setProperty('--print-line-height', String(spec.printLineHeight));
}
