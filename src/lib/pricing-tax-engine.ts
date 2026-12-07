/**
 * Pure Pricing, Tax & Currency Engine
 * Extracted from reference-logic/pricing-tax-engine.ts (pure functions only).
 * All calculations execute in integer paise (1 INR = 100 paise) with half-up rounding.
 */

export type Station = 'food' | 'beverage' | 'dessert';

export interface ModifierOption {
  id: string;
  name: string;
  pricePaise: number;
}

export interface LineItemInput {
  menuItemId: string;
  name: string;
  portion?: 'full' | 'half';
  quantity: number;
  unitPricePaise: number;
  station: Station;
  specialInstructions?: string;
  modifiers?: Array<{
    name: string;
    pricePaise: number;
  }>;
}

export interface PricingSettings {
  foodGstPercent: number;          // Default 5.0 (2.5% CGST + 2.5% SGST)
  serviceChargePercent: number;    // Default 5.0 when enabled
  serviceChargeEnabled: boolean;   // Default false
}

export interface DiscountInput {
  type: 'none' | 'percent' | 'flat';
  /** Percent (0-100) if type === 'percent', or integer paise if type === 'flat' */
  value: number;
  reason: string;
}

export interface CalculatedBill {
  subtotalPaise: number;
  discountPaise: number;
  discountReason?: string;
  discountedSubtotalPaise: number;
  serviceChargePaise: number;
  taxableBasePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  totalGstPaise: number;
  tipPaise: number;
  totalGrossPaise: number;
  lineItems: Array<
    LineItemInput & {
      effectiveUnitPricePaise: number;
      lineSubtotalPaise: number;
    }
  >;
}

export const DEFAULT_PRICING_SETTINGS: PricingSettings = {
  foodGstPercent: 5.0,
  serviceChargePercent: 5.0,
  serviceChargeEnabled: false,
};

/**
 * Calculates itemized line totals, pre-tax discounts, service charge, CGST/SGST split,
 * and grand total strictly in integer paise using Math.round() half-up rounding.
 */
export function calculateOrderBill(
  items: LineItemInput[],
  settings: PricingSettings = DEFAULT_PRICING_SETTINGS,
  discount?: DiscountInput,
  tipPaiseInput = 0
): CalculatedBill {
  let subtotalPaise = 0;

  const processedItems = items.map((item) => {
    const modifierTotal = (item.modifiers || []).reduce(
      (sum, m) => sum + Math.round(m.pricePaise),
      0
    );
    const effectiveUnitPricePaise = Math.round(item.unitPricePaise) + modifierTotal;
    const lineSubtotalPaise = item.quantity * effectiveUnitPricePaise;
    subtotalPaise += lineSubtotalPaise;

    return {
      ...item,
      effectiveUnitPricePaise,
      lineSubtotalPaise,
    };
  });

  let discountPaise = 0;
  let discountReason: string | undefined;
  if (discount && discount.type !== 'none' && discount.value > 0 && subtotalPaise > 0) {
    if (discount.type === 'percent') {
      const clampedPct = Math.min(100, Math.max(0, discount.value));
      discountPaise = Math.round((subtotalPaise * clampedPct) / 100);
    } else if (discount.type === 'flat') {
      discountPaise = Math.min(subtotalPaise, Math.max(0, Math.round(discount.value)));
    }
    discountReason = discount.reason.trim() || undefined;
  }

  const discountedSubtotalPaise = Math.max(0, subtotalPaise - discountPaise);

  const serviceChargePaise =
    settings.serviceChargeEnabled && settings.serviceChargePercent > 0
      ? Math.round((discountedSubtotalPaise * settings.serviceChargePercent) / 100)
      : 0;

  const taxableBasePaise = discountedSubtotalPaise + serviceChargePaise;

  // Equal CGST and SGST split with half-up rounding
  const halfGstRate = settings.foodGstPercent / 2;
  const cgstPaise = Math.round((taxableBasePaise * halfGstRate) / 100);
  const sgstPaise = Math.round((taxableBasePaise * halfGstRate) / 100);
  const totalGstPaise = cgstPaise + sgstPaise;
  const tipPaise = Math.max(0, Math.round(tipPaiseInput || 0));

  const totalGrossPaise = taxableBasePaise + totalGstPaise + tipPaise;

  return {
    subtotalPaise,
    discountPaise,
    discountReason,
    discountedSubtotalPaise,
    serviceChargePaise,
    taxableBasePaise,
    cgstPaise,
    sgstPaise,
    totalGstPaise,
    tipPaise,
    totalGrossPaise,
    lineItems: processedItems,
  };
}

/**
 * Formats integer paise to ASCII-only INR string for printed receipts & KOTs.
 * E.g. 38000 -> "Rs. 380.00"
 */
export function formatPaiseAscii(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  return `${sign}Rs. ${(abs / 100).toFixed(2)}`;
}

/**
 * Formats integer paise to on-screen INR string with Rupee symbol.
 * E.g. 38000 -> "₹380.00" (or "₹380" when compact=true and whole rupees)
 */
export function formatPaiseInr(paise: number, compact = false): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const rupees = abs / 100;
  if (compact && abs % 100 === 0) {
    return `${sign}₹${Math.round(rupees).toLocaleString('en-IN')}`;
  }
  return `${sign}₹${rupees.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
