import assert from 'node:assert/strict';
import {
  calculateOrderBill,
  DEFAULT_PRICING_SETTINGS,
  formatPaiseAscii,
} from '../src/lib/pricing-tax-engine.ts';
import {
  decomposeOrderIntoStationKots,
  formatInvoiceNumber,
} from '../src/lib/kot-router.ts';
import { deriveOrderStatus } from '../src/lib/kot-state-derivation.ts';
import { buildEscPosBytes, renderStructuredJobToAscii } from '../src/lib/escpos.ts';

// 1. Standard 5% GST (2.5% CGST + 2.5% SGST) with priced modifiers, integer paise
const bill1 = calculateOrderBill(
  [
    {
      menuItemId: 'bev-flat-white',
      name: 'Single-Origin Flat White',
      quantity: 2,
      unitPricePaise: 21000,
      station: 'beverage',
      modifiers: [{ name: 'Oat Milk', pricePaise: 6000 }],
    },
    {
      menuItemId: 'food-avo-toast',
      name: 'Avocado Sourdough Toast',
      quantity: 1,
      unitPricePaise: 32000,
      station: 'food',
    },
  ],
  DEFAULT_PRICING_SETTINGS
);

// 2 * (21000 + 6000) + 32000 = 54000 + 32000 = 86000 paise (Rs. 860.00)
assert.equal(bill1.subtotalPaise, 86000);
assert.equal(bill1.serviceChargePaise, 0);
assert.equal(bill1.taxableBasePaise, 86000);
// 2.5% of 86000 = 2150 paise each
assert.equal(bill1.cgstPaise, 2150);
assert.equal(bill1.sgstPaise, 2150);
assert.equal(bill1.totalGstPaise, 4300);
assert.equal(bill1.totalGrossPaise, 90300);

// 2. Half-up rounding check on odd paise amount + 10% discount + 5% service charge
const bill2 = calculateOrderBill(
  [
    {
      menuItemId: 'des-croissant',
      name: 'Almond Butter Croissant',
      quantity: 1,
      unitPricePaise: 18500,
      station: 'dessert',
    },
  ],
  { foodGstPercent: 5.0, serviceChargePercent: 5.0, serviceChargeEnabled: true },
  { type: 'percent', value: 10, reason: 'Regular guest' }
);
// Subtotal 18500 - 10% (1850) = 16650
// Service charge 5% of 16650 = 832.5 -> Math.round = 833
// Taxable base = 16650 + 833 = 17483
// CGST 2.5% of 17483 = 437.075 -> 437; SGST = 437; Total GST = 874
// Total gross = 17483 + 874 = 18357
assert.equal(bill2.discountPaise, 1850);
assert.equal(bill2.serviceChargePaise, 833);
assert.equal(bill2.taxableBasePaise, 17483);
assert.equal(bill2.cgstPaise, 437);
assert.equal(bill2.sgstPaise, 437);
assert.equal(bill2.totalGrossPaise, 18357);
assert.equal(Number.isInteger(bill2.totalGrossPaise), true);

// 3. Invoice number <= 16 chars (Indian GST Rule 46 compliance)
const inv = formatInvoiceNumber(42, new Date('2026-12-03T10:00:00Z'));
assert.ok(inv.length <= 16, `Invoice ${inv} exceeds 16 chars`);
assert.equal(inv, 'INV-261203-0042');

// 4. Multi-station KOT split + state derivation
const seqs = { food: 0, beverage: 0, dessert: 0 };
const kots = decomposeOrderIntoStationKots(
  {
    orderId: 'ord_1',
    orderNumber: 'ORD-001',
    invoiceNumber: inv,
    tableLabel: 'Table 3',
    items: [
      { menuItemId: 'f1', name: 'Toast', quantity: 1, unitPricePaise: 32000, station: 'food' },
      { menuItemId: 'b1', name: 'Latte', quantity: 1, unitPricePaise: 21000, station: 'beverage' },
      { menuItemId: 'd1', name: 'Brownie', quantity: 1, unitPricePaise: 22000, station: 'dessert' },
    ],
  },
  (st) => ++seqs[st]
);
assert.equal(kots.length, 3);
assert.equal(deriveOrderStatus('paid', kots).orderStatus, 'paid');
kots[0].status = 'preparing';
assert.equal(deriveOrderStatus('paid', kots).orderStatus, 'preparing');
kots.forEach((k) => (k.status = 'served'));
assert.equal(deriveOrderStatus('paid', kots).orderStatus, 'served');

// 5. Receipt ASCII-only check (no ₹ or non-ASCII characters)
const receiptAscii = renderStructuredJobToAscii({
  restaurantName: 'Café Saffron ₹',
  orderNumber: 'ORD-001',
  invoiceNumber: inv,
  tableNumber: 'Table 3',
  type: 'customer_receipt',
  createdAt: new Date().toISOString(),
  gstin: '29AABCS1429B1Z5',
  items: [{ name: 'Flat White', quantity: 2, unitPricePaise: 27000 }],
  subtotalPaise: 54000,
  cgstPaise: 1350,
  sgstPaise: 1350,
  totalGrossPaise: 56700,
  paymentMode: 'upi',
});
assert.equal(/[^\x20-\x7E\n\r]/.test(receiptAscii), false, 'Receipt contains non-ASCII characters');
assert.ok(receiptAscii.includes('Rs.567.00'));
assert.equal(formatPaiseAscii(38000), 'Rs. 380.00');

// 6. ESC/POS binary byte encoder check (starts with ESC @ [0x1B, 0x40] and ends with partial cut [0x1D, 0x56, 0x42, 0x00])
const escBytes = buildEscPosBytes(
  {
    restaurantName: 'Saffron & Bean Bistro',
    orderNumber: 'ORD-001',
    tableNumber: 'Table 3',
    kotNumber: 'KOT-20261203-F-0001',
    station: 'food',
    type: 'kot_ticket',
    createdAt: new Date().toISOString(),
    items: [{ name: 'Avocado Toast', quantity: 1 }],
  },
  32,
  { cut: true, buzzer: true }
);
assert.equal(escBytes[0], 0x1b);
assert.equal(escBytes[1], 0x40);
assert.equal(escBytes[escBytes.length - 4], 0x1d);
assert.equal(escBytes[escBytes.length - 3], 0x56);
assert.equal(escBytes[escBytes.length - 2], 0x42);
assert.equal(escBytes[escBytes.length - 1], 0x00);

console.log('✓ All tax math, GST invoice length, KOT split/derivation, ASCII receipt, and ESC/POS binary checks passed!');
