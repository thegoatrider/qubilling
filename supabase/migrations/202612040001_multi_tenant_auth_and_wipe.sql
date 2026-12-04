-- QUBilling Multi-Tenant Auth Isolation & Clean Slate Migration
-- Run this once in Supabase Dashboard -> SQL Editor for project ndqaaabjomsouvjmwbjr.
--
-- What this migration does:
--   1. Wipes all existing demo/app rows from all 5 POS tables.
--   2. Adds owner_id (uuid -> auth.users.id) to every table for strict per-restaurant isolation.
--   3. Adds proper foreign-key & tenant composite indexes.
--   4. Replaces open policies with strict RLS using (select auth.uid()) = owner_id
--      plus tightly scoped read/insert policies for public Guest QR ordering (/guest?r=<owner_id>&table=<n>).

BEGIN;

-- 1. Wipe all existing data so every account starts completely blank
TRUNCATE TABLE
  public.kots,
  public.orders,
  public.menu_items,
  public.inventory_items,
  public.restaurant_settings
CASCADE;

-- 2. Add owner_id column to all 5 tables
ALTER TABLE public.restaurant_settings
  ALTER COLUMN id DROP DEFAULT,
  ADD COLUMN IF NOT EXISTS owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'restaurant_settings_owner_id_unique'
  ) THEN
    ALTER TABLE public.restaurant_settings
      ADD CONSTRAINT restaurant_settings_owner_id_unique UNIQUE (owner_id);
  END IF;
END $$;

ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.kots
  ADD COLUMN IF NOT EXISTS owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE;

-- 3. Add tenant-scoped & FK indexes for fast RLS evaluation
CREATE INDEX IF NOT EXISTS idx_menu_items_owner_sort
  ON public.menu_items (owner_id, sort_order, created_at);

CREATE INDEX IF NOT EXISTS idx_inventory_items_owner_updated
  ON public.inventory_items (owner_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_owner_created
  ON public.orders (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_owner_status
  ON public.orders (owner_id, base_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_kots_owner_created
  ON public.kots (owner_id, created_at ASC);

-- 4. Ensure RLS is enabled on every exposed table
ALTER TABLE public.restaurant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kots ENABLE ROW LEVEL SECURITY;

-- 5. Drop legacy wide-open policies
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
    EXECUTE format('DROP POLICY IF EXISTS "owner_select" ON public.%I', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "owner_insert" ON public.%I', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "owner_update" ON public.%I', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "owner_delete" ON public.%I', tbl);
  END LOOP;
END $$;

-- Drop any prior guest policies before re-creating cleanly
DROP POLICY IF EXISTS "guest_select_restaurant_settings" ON public.restaurant_settings;
DROP POLICY IF EXISTS "guest_select_menu_items" ON public.menu_items;
DROP POLICY IF EXISTS "guest_select_orders" ON public.orders;
DROP POLICY IF EXISTS "guest_insert_orders" ON public.orders;
DROP POLICY IF EXISTS "guest_select_kots" ON public.kots;

-- 6. Authenticated staff policies: strict per-user isolation on all 5 tables
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['restaurant_settings', 'menu_items', 'inventory_items', 'orders', 'kots']
  LOOP
    EXECUTE format(
      'CREATE POLICY "owner_select" ON public.%I FOR SELECT TO authenticated USING ((select auth.uid()) = owner_id)',
      tbl
    );
    EXECUTE format(
      'CREATE POLICY "owner_insert" ON public.%I FOR INSERT TO authenticated WITH CHECK ((select auth.uid()) = owner_id)',
      tbl
    );
    EXECUTE format(
      'CREATE POLICY "owner_update" ON public.%I FOR UPDATE TO authenticated USING ((select auth.uid()) = owner_id) WITH CHECK ((select auth.uid()) = owner_id)',
      tbl
    );
    EXECUTE format(
      'CREATE POLICY "owner_delete" ON public.%I FOR DELETE TO authenticated USING ((select auth.uid()) = owner_id)',
      tbl
    );
  END LOOP;
END $$;

-- 7. Minimal public (anon) policies strictly for dine-in Guest QR ordering (/guest?r=<owner_id>&table=<n>)
-- Note: inventory_items (stock spend) has ZERO anon access.
-- Guests can read storefront settings & menu, place payment_pending guest orders, and track guest order/KOT status.
CREATE POLICY "guest_select_restaurant_settings"
  ON public.restaurant_settings
  FOR SELECT
  TO anon
  USING (true);

CREATE POLICY "guest_select_menu_items"
  ON public.menu_items
  FOR SELECT
  TO anon
  USING (true);

CREATE POLICY "guest_select_orders"
  ON public.orders
  FOR SELECT
  TO anon
  USING (source = 'guest');

CREATE POLICY "guest_insert_orders"
  ON public.orders
  FOR INSERT
  TO anon
  WITH CHECK (
    source = 'guest'
    AND base_status = 'payment_pending'
    AND EXISTS (
      SELECT 1
      FROM public.restaurant_settings rs
      WHERE rs.owner_id = orders.owner_id
    )
  );

CREATE POLICY "guest_select_kots"
  ON public.kots
  FOR SELECT
  TO anon
  USING (
    EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = kots.order_id
        AND o.source = 'guest'
    )
  );

-- 8. Tighten anon grants so anon cannot mutate settings, menu, inventory, or KOTs even at privilege level
REVOKE INSERT, UPDATE, DELETE ON TABLE
  public.restaurant_settings,
  public.menu_items,
  public.kots
FROM anon;

REVOKE ALL ON TABLE public.inventory_items FROM anon;

REVOKE UPDATE, DELETE ON TABLE public.orders FROM anon;
GRANT SELECT, INSERT ON TABLE public.orders TO anon;
GRANT SELECT ON TABLE public.restaurant_settings, public.menu_items, public.kots TO anon;

-- Authenticated role keeps full CRUD (enforced by owner_id RLS)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.restaurant_settings,
  public.menu_items,
  public.inventory_items,
  public.orders,
  public.kots
TO authenticated;

COMMIT;

-- Reload PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
