import type { OrderRecord, PrinterSettings, RestaurantProfile } from '../data/seed';
import type { StructuredPrintJobData } from './escpos';
import type { LocalKotTicket } from './kot-router';

export function buildReceiptPrintJob(
  restaurant: RestaurantProfile,
  order: OrderRecord,
  printer?: PrinterSettings
): StructuredPrintJobData {
  return {
    restaurantName: restaurant.name,
    restaurantAddress: restaurant.address,
    orderNumber: order.orderNumber,
    invoiceNumber: order.invoiceNumber,
    tableNumber: order.tableLabel,
    type: 'customer_receipt',
    createdAt: order.paidAt || order.createdAt,
    gstin: restaurant.gstin,
    items: order.items.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      unitPricePaise: i.effectiveUnitPricePaise,
      modifiers: i.modifiers?.map((m) => m.name),
      specialInstructions: i.specialInstructions,
    })),
    subtotalPaise: order.subtotalPaise,
    discountPaise: order.discountPaise,
    discountReason: order.discountReason,
    serviceChargePaise: order.serviceChargePaise,
    serviceChargePercent: order.serviceChargePercent,
    cgstPaise: order.cgstPaise,
    sgstPaise: order.sgstPaise,
    gstPercent: order.gstPercent,
    tipPaise: order.tipPaise,
    totalGrossPaise: order.totalGrossPaise,
    paymentMode: order.paymentMode,
    splitPayments: order.splitPayments,
    cashTenderedPaise: order.cashTenderedPaise,
    changeDuePaise: order.changeDuePaise,
    billLogoEscPos: printer?.billLogoEscPos,
    paymentQrEscPos: printer?.paymentQrEscPos,
  };
}

export function buildKotPrintJob(
  restaurant: RestaurantProfile,
  kot: LocalKotTicket
): StructuredPrintJobData {
  return {
    restaurantName: restaurant.name,
    orderNumber: kot.orderNumber,
    tableNumber: kot.tableLabel,
    kotNumber: kot.kotNumber,
    station: kot.station,
    type: 'kot_ticket',
    createdAt: kot.createdAt,
    reprintCount: kot.reprintCount,
    specialInstructions: kot.specialInstructions,
    items: kot.items.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      modifiers: i.modifiers?.map((m) => m.name),
      specialInstructions: i.specialInstructions,
    })),
  };
}

export function buildTestSlipPrintJob(
  restaurant: RestaurantProfile,
  printerName: string
): StructuredPrintJobData {
  return {
    restaurantName: restaurant.name,
    orderNumber: 'TEST',
    tableNumber: 'COUNTER',
    type: 'test_slip',
    printerName,
    createdAt: new Date().toISOString(),
    items: [],
  };
}
