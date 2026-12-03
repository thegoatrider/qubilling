# Restaurant POS & Kitchen Display — Client Sales Demo

A standalone, offline-first Progressive Web App (PWA) demonstrating our restaurant billing, GST invoicing, multi-station KOT routing, kitchen display system (KDS), guest self-ordering, and daily reporting — with zero backend, zero login, and live cross-tab sync on the same device.

- **Live Demo URL:** https://restro-pos-demo.vercel.app
- **Kitchen Display (open in 2nd tab):** https://restro-pos-demo.vercel.app/kitchen
- **Guest Self-Order (Table 3):** https://restro-pos-demo.vercel.app/guest?table=3
- **Daily Report:** https://restro-pos-demo.vercel.app/reports
- **Admin Setup:** https://restro-pos-demo.vercel.app/admin

---

## 3-Minute Client Demo Script

> **Setup before walking in (15 sec):** Open `/` (POS) on a tablet (landscape) or laptop, and click **Split Tab** in the header (or open `/kitchen` in a second window/tab side-by-side). Tap **Reset demo** once if needed.

### 0:00 – 0:30 · Personalize on the Spot
1. Tap the restaurant name (**Saffron & Bean Bistro**) in the top-left header and type the **prospect's restaurant name**. Press Enter.
2. Point out that the header, receipts, kitchen tickets, guest menu, and reports update instantaneously across all tabs.

### 0:30 – 1:20 · Fast POS Billing, Save Bill (KOT) & Complete Order (58mm GST Bill)
1. Select **Table 4** (or **Takeaway**).
2. Tap `+` on **Avocado Sourdough Toast** — the `+` immediately becomes an inline **`- 1 +`** stepper right on the menu card so staff can adjust quantities without touching the bill summary.
3. Tap **Single-Origin Flat White** -> pick **Oat Milk (+₹60)** and **Extra Espresso Shot (+₹50)** -> **Add Item**.
4. Tap **Save Bill**: saves Table 4 as an **Open Bill** (locking Table 4 so no duplicate order can be started until closed), sends station KOTs to `/kitchen`, and opens the **58mm KOT preview** to print for the kitchen.
5. Switch to another table, then return to **Table 4** (or tap it in the **Open Bills** strip) — the running bill reloads automatically. Tap `+` on **Classic Espresso Tiramisu** and tap **Save Bill** again to fire **only** the incremental Dessert KOT.
6. Expand **Add Discount with Reason**, apply **10%** with reason **Regular guest**, flip **Service Chg 5%** optionally, select **Cash** (or **UPI / Card**), and tap **Complete Order**: closes Table 4 as **one single consolidated GST invoice** (`INV-YYMMDD-XXXX`, 15 chars ≤ 16-char GST rule) and opens the **58mm GST Bill** directly (no KOT printed), with strictly ASCII `"Rs."` formatting and `@media print` 58mm output.

### 1:20 – 2:00 · Multi-Station Kitchen Display (Live Sync)
1. Switch to (or glance at) the `/kitchen` tab.
2. Show how that single bill automatically split into **3 separate station tickets** across **Food Kitchen**, **Beverage Bar**, and **Dessert Pass**, each with a live ticking timer and 58mm KOT print preview button.
3. Tap **Accept -> Start Preparing -> Mark Ready -> Mark Served** on the tickets.

### 2:00 – 2:35 · Guest QR Self-Ordering (`/guest?table=3`)
1. Open **Guest T3** (`/guest?table=3`) in another tab (or phone).
2. Add 1–2 items and tap **Review Order -> Place Order**.
3. Switch back to **POS**: the order immediately appears in the amber **Guest Orders — Pending Payment** queue (no KOTs fired yet to prevent unpaid kitchen waste).
4. Tap **Paid -> Mark Paid & Fire KOTs**: invoice is generated, KOTs fire instantly to `/kitchen`, and the Guest page's live progress bar updates from *Pending Payment* to *Sent to Kitchen*.

### 2:35 – 3:00 · Daily Report + Airplane Mode Proof
1. Open **Reports** (`/reports`) to show live Gross Sales, Taxable Net Sales, CGST/SGST totals, Payment Mode split (UPI/Card/Cash), Top Selling Items, and clickable 58mm invoice reprints.
2. Turn on **Airplane Mode** (or DevTools Offline), reload the page, ring up another bill, and advance it in `/kitchen` — proving 100% offline resilience via Service Worker precaching + local persistence.
3. Tap **Reset demo** in the header before the next pitch.

---

## Defaults Chosen

- **Sample Restaurant:** `Saffron & Bean Bistro`, `100 Ft Rd, Indiranagar, Bengaluru`, sample GSTIN `29AABCS1429B1Z5` (editable name in header).
- **Menu & Tables:** 20 pre-seeded café/bistro items across `food` (9), `beverage` (7), and `dessert` (4) with priced modifiers and veg/non-veg indicators; Tables `1–8` + `Takeaway`.
- **Pre-seeded Day Ledger:** 3 already-served sample bills from earlier today (UPI, Card, Cash) so the Daily Report is populated immediately, while the Kitchen Display starts clean with 0 active tickets.
- **Tax & Service Charge:** Default `5%` GST (`2.5% CGST + 2.5% SGST`), integer paise arithmetic with `Math.round()` half-up rounding, discounts applied pre-tax, optional `5%` service charge toggle **off by default**.
- **Invoice Numbering:** Sequential daily `INV-YYMMDD-XXXX` (15 characters, compliant with Indian GST ≤ 16-character rule).
- **KOT Numbering:** Sequential daily per station `KOT-YYYYMMDD-[F/B/D]-XXXX`.
- **Storage & Sync:** `localStorage` (`restro_pos_demo_state_v1`) + `BroadcastChannel` (`restro_pos_demo_sync_v1`) with `storage` event fallback for instant same-device cross-tab sync.
- **Pure Logic Reused:** Only pure functions were copied from `/reference-logic` (`pricing-tax-engine.ts`, `kot-router.ts`, `kot-state-derivation.ts`, `escpos.ts`); all Supabase, Postgres, auth, and network code was excluded.

---

## Local Development & Tax Verification

```bash
npm install
npm run dev          # Local dev server
npm run check:tax    # Verify integer paise math, CGST/SGST split, <=16-char invoice, KOT derivation & ASCII receipt
npm run build        # Type-check + production Vite + PWA Service Worker build
npm run preview      # Test production PWA & offline mode locally
```

---

## Explicitly Skipped (Out of Demo Scope)

- Authentication, roles, and staff PIN logins
- Backend server, database, and multi-device cloud sync (cross-tab same-device sync via `BroadcastChannel` only)
- Inventory, recipes, and stock deduction
- Aggregator integrations (Swiggy / Zomato)
- Online payment gateways (Razorpay / UPI intent callbacks)
- Direct USB/Bluetooth ESC/POS binary hardware printing (browser `@media print` 58mm preview + ASCII copy used instead)
- Full automated unit/E2E test suite (replaced with `npm run check:tax` verification script)
