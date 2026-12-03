-- QUBilling / Restaurant POS - Initial Postgres Schema for Supabase
-- All currency amounts are stored as integer paise (BIGINT, 1 INR = 100 paise).

CREATE TABLE IF NOT EXISTS public.restaurant_settings (
  id text PRIMARY KEY DEFAULT 'default',
  name text NOT NULL,
  address text NOT NULL DEFAULT '',
  gstin text NOT NULL DEFAULT '',
  food_gst_percent numeric(5,2) NOT NULL DEFAULT 5.00,
  service_charge_percent numeric(5,2) NOT NULL DEFAULT 5.00,
  service_charge_enabled boolean NOT NULL DEFAULT false,
  printer_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  date_stamp text NOT NULL DEFAULT to_char(now(), 'YYYYMMDD'),
  invoice_seq integer NOT NULL DEFAULT 0,
  order_seq integer NOT NULL DEFAULT 0,
  kot_seq jsonb NOT NULL DEFAULT '{"food":0,"beverage":0,"dessert":0}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.menu_items (
  id text PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  price_paise bigint NOT NULL CHECK (price_paise >= 0),
  station text NOT NULL CHECK (station IN ('food', 'beverage', 'dessert')),
  is_veg boolean NOT NULL DEFAULT true,
  popular boolean NOT NULL DEFAULT false,
  modifiers jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_menu_items_station_sort
  ON public.menu_items (station, sort_order, created_at);

CREATE TABLE IF NOT EXISTS public.inventory_items (
  id text PRIMARY KEY,
  name text NOT NULL,
  category text NOT NULL,
  quantity numeric(12,2) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  unit text NOT NULL,
  reorder_level numeric(12,2) NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  unit_cost_paise bigint NOT NULL DEFAULT 0 CHECK (unit_cost_paise >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_inventory_items_category
  ON public.inventory_items (category);

CREATE TABLE IF NOT EXISTS public.orders (
  id text PRIMARY KEY,
  order_number text NOT NULL,
  invoice_number text,
  slot_key text,
  source text NOT NULL CHECK (source IN ('pos', 'guest')),
  order_type text NOT NULL CHECK (order_type IN ('dine_in', 'takeaway')),
  table_number integer,
  table_label text NOT NULL,
  base_status text NOT NULL CHECK (base_status IN ('payment_pending', 'held', 'paid', 'cancelled')),
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  subtotal_paise bigint NOT NULL DEFAULT 0,
  discount_paise bigint NOT NULL DEFAULT 0,
  discount_reason text,
  service_charge_paise bigint NOT NULL DEFAULT 0,
  service_charge_percent numeric(5,2) NOT NULL DEFAULT 0,
  taxable_base_paise bigint NOT NULL DEFAULT 0,
  cgst_paise bigint NOT NULL DEFAULT 0,
  sgst_paise bigint NOT NULL DEFAULT 0,
  total_gst_paise bigint NOT NULL DEFAULT 0,
  gst_percent numeric(5,2) NOT NULL DEFAULT 5.00,
  total_gross_paise bigint NOT NULL DEFAULT 0,
  payment_mode text CHECK (payment_mode IN ('cash', 'card', 'upi')),
  cash_tendered_paise bigint,
  change_due_paise bigint,
  special_instructions text,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_orders_created_at
  ON public.orders (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_base_status
  ON public.orders (base_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_open_slot
  ON public.orders (slot_key)
  WHERE base_status = 'held';

CREATE TABLE IF NOT EXISTS public.kots (
  id text PRIMARY KEY,
  order_id text NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_number text NOT NULL,
  invoice_number text,
  table_label text NOT NULL,
  kot_number text NOT NULL,
  station text NOT NULL CHECK (station IN ('food', 'beverage', 'dessert')),
  status text NOT NULL CHECK (status IN ('pending', 'accepted', 'preparing', 'ready', 'served', 'rejected')),
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  special_instructions text,
  created_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  preparing_at timestamptz,
  ready_at timestamptz,
  served_at timestamptz,
  reprint_count integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_kots_order_id
  ON public.kots (order_id);

CREATE INDEX IF NOT EXISTS idx_kots_station_status_created
  ON public.kots (station, status, created_at ASC);

-- Expose tables to Supabase Data API roles
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.restaurant_settings,
  public.menu_items,
  public.inventory_items,
  public.orders,
  public.kots
TO anon, authenticated;

-- Enable Row Level Security on every exposed table
ALTER TABLE public.restaurant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kots ENABLE ROW LEVEL SECURITY;

-- Open POS / KDS / Guest access policies (no auth login enabled yet).
-- Tighten to TO authenticated with tenant/org predicate once Supabase Auth is added.
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['restaurant_settings', 'menu_items', 'inventory_items', 'orders', 'kots']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "allow_select_all" ON public.%I', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "allow_insert_all" ON public.%I', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "allow_update_all" ON public.%I', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "allow_delete_all" ON public.%I', tbl);

    EXECUTE format('CREATE POLICY "allow_select_all" ON public.%I FOR SELECT TO anon, authenticated USING (true)', tbl);
    EXECUTE format('CREATE POLICY "allow_insert_all" ON public.%I FOR INSERT TO anon, authenticated WITH CHECK (true)', tbl);
    EXECUTE format('CREATE POLICY "allow_update_all" ON public.%I FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true)', tbl);
    EXECUTE format('CREATE POLICY "allow_delete_all" ON public.%I FOR DELETE TO anon, authenticated USING (true)', tbl);
  END LOOP;
END $$;

-- Enable Supabase Realtime Postgres Changes on all 5 tables
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['restaurant_settings', 'menu_items', 'inventory_items', 'orders', 'kots']
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;

-- Reload PostgREST schema cache so the Data API picks up all tables immediately
NOTIFY pgrst, 'reload schema';
