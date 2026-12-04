-- QUBilling + Qubill Shared Database Integration Migration
-- Run once in Supabase Dashboard -> SQL Editor for project ndqaaabjomsouvjmwbjr.
--
-- What this migration does:
--   1. Adds organization_id (uuid -> public.organizations) and outlet_id (uuid -> public.outlets)
--      to all 5 POS tables: restaurant_settings, menu_items, inventory_items, orders, kots.
--   2. Backfills organization_id and primary outlet_id for any existing rows from Qubill's tables.
--   3. Replaces the single-restaurant owner_id uniqueness on restaurant_settings with per-outlet uniqueness.
--   4. Adds foreign-key and composite outlet indexes for fast RLS evaluation and queries.
--   5. Updates authenticated RLS policies to reuse Qubill's private.is_org_member(organization_id)
--      helper (with owner_id fallback when organization_id IS NULL), plus multi-outlet Guest QR support.

BEGIN;

-- 1. Add organization_id and outlet_id columns to all 5 POS tables
ALTER TABLE public.restaurant_settings
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS outlet_id uuid REFERENCES public.outlets(id) ON DELETE CASCADE;

ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS outlet_id uuid REFERENCES public.outlets(id) ON DELETE CASCADE;

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS outlet_id uuid REFERENCES public.outlets(id) ON DELETE CASCADE;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS outlet_id uuid REFERENCES public.outlets(id) ON DELETE CASCADE;

ALTER TABLE public.kots
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS outlet_id uuid REFERENCES public.outlets(id) ON DELETE CASCADE;

-- 2. Backfill existing rows with each owner's Qubill organization and primary outlet
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['restaurant_settings', 'menu_items', 'inventory_items', 'orders', 'kots']
  LOOP
    EXECUTE format(
      $sql$
      UPDATE public.%1$I AS t
      SET
        organization_id = COALESCE(t.organization_id, matched.org_id),
        outlet_id = COALESCE(t.outlet_id, matched.primary_outlet_id)
      FROM (
        SELECT
          org.owner_id,
          org.id AS org_id,
          (
            SELECT o.id
            FROM public.outlets o
            WHERE o.organization_id = org.id
            ORDER BY o.is_primary DESC, o.created_at ASC
            LIMIT 1
          ) AS primary_outlet_id
        FROM public.organizations org
      ) AS matched
      WHERE t.owner_id = matched.owner_id
        AND (t.organization_id IS NULL OR t.outlet_id IS NULL)
      $sql$,
      tbl
    );
  END LOOP;
END $$;

-- 3. Allow multiple outlets per owner in restaurant_settings (1 row per outlet_id)
ALTER TABLE public.restaurant_settings
  DROP CONSTRAINT IF EXISTS restaurant_settings_owner_id_unique;

CREATE UNIQUE INDEX IF NOT EXISTS idx_restaurant_settings_outlet_unique
  ON public.restaurant_settings (outlet_id)
  WHERE outlet_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_restaurant_settings_owner_legacy_unique
  ON public.restaurant_settings (owner_id)
  WHERE outlet_id IS NULL;

-- Align backfilled restaurant_settings primary keys with outlet_id text convention
UPDATE public.restaurant_settings rs
SET id = rs.outlet_id::text
WHERE rs.outlet_id IS NOT NULL
  AND rs.id <> rs.outlet_id::text
  AND NOT EXISTS (
    SELECT 1
    FROM public.restaurant_settings existing
    WHERE existing.id = rs.outlet_id::text
  );

-- 4. Add FK and outlet-scoped composite indexes across all 5 tables
CREATE INDEX IF NOT EXISTS idx_restaurant_settings_org_id
  ON public.restaurant_settings (organization_id);

CREATE INDEX IF NOT EXISTS idx_menu_items_org_id
  ON public.menu_items (organization_id);
CREATE INDEX IF NOT EXISTS idx_menu_items_outlet_sort
  ON public.menu_items (outlet_id, sort_order, created_at);

CREATE INDEX IF NOT EXISTS idx_inventory_items_org_id
  ON public.inventory_items (organization_id);
CREATE INDEX IF NOT EXISTS idx_inventory_items_outlet_updated
  ON public.inventory_items (outlet_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_org_id
  ON public.orders (organization_id);
CREATE INDEX IF NOT EXISTS idx_orders_outlet_created
  ON public.orders (outlet_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_outlet_status
  ON public.orders (outlet_id, base_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_kots_org_id
  ON public.kots (organization_id);
CREATE INDEX IF NOT EXISTS idx_kots_outlet_created
  ON public.kots (outlet_id, created_at ASC);

-- 5. Replace authenticated RLS policies using Qubill's private.is_org_member(organization_id)
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['restaurant_settings', 'menu_items', 'inventory_items', 'orders', 'kots']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "owner_select" ON public.%I', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "owner_insert" ON public.%I', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "owner_update" ON public.%I', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "owner_delete" ON public.%I', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "org_member_select" ON public.%I', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "org_member_insert" ON public.%I', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "org_member_update" ON public.%I', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "org_member_delete" ON public.%I', tbl);

    EXECUTE format(
      $pol$
      CREATE POLICY "org_member_select"
        ON public.%1$I
        FOR SELECT
        TO authenticated
        USING (
          (organization_id IS NOT NULL AND private.is_org_member(organization_id))
          OR (organization_id IS NULL AND (select auth.uid()) = owner_id)
        )
      $pol$,
      tbl
    );

    EXECUTE format(
      $pol$
      CREATE POLICY "org_member_insert"
        ON public.%1$I
        FOR INSERT
        TO authenticated
        WITH CHECK (
          (
            organization_id IS NOT NULL
            AND private.is_org_member(organization_id)
            AND (
              outlet_id IS NULL
              OR EXISTS (
                SELECT 1
                FROM public.outlets o
                WHERE o.id = %1$I.outlet_id
                  AND o.organization_id = %1$I.organization_id
              )
            )
          )
          OR (organization_id IS NULL AND (select auth.uid()) = owner_id)
        )
      $pol$,
      tbl
    );

    EXECUTE format(
      $pol$
      CREATE POLICY "org_member_update"
        ON public.%1$I
        FOR UPDATE
        TO authenticated
        USING (
          (organization_id IS NOT NULL AND private.is_org_member(organization_id))
          OR (organization_id IS NULL AND (select auth.uid()) = owner_id)
        )
        WITH CHECK (
          (
            organization_id IS NOT NULL
            AND private.is_org_member(organization_id)
            AND (
              outlet_id IS NULL
              OR EXISTS (
                SELECT 1
                FROM public.outlets o
                WHERE o.id = %1$I.outlet_id
                  AND o.organization_id = %1$I.organization_id
              )
            )
          )
          OR (organization_id IS NULL AND (select auth.uid()) = owner_id)
        )
      $pol$,
      tbl
    );

    EXECUTE format(
      $pol$
      CREATE POLICY "org_member_delete"
        ON public.%1$I
        FOR DELETE
        TO authenticated
        USING (
          (organization_id IS NOT NULL AND private.is_org_member(organization_id))
          OR (organization_id IS NULL AND (select auth.uid()) = owner_id)
        )
      $pol$,
      tbl
    );
  END LOOP;
END $$;

-- 6. Update Guest QR insert policy to support both /guest?outlet=<outlet_id> and /guest?r=<owner_id>
DROP POLICY IF EXISTS "guest_insert_orders" ON public.orders;

CREATE POLICY "guest_insert_orders"
  ON public.orders
  FOR INSERT
  TO anon
  WITH CHECK (
    source = 'guest'
    AND base_status = 'payment_pending'
    AND (
      (
        orders.outlet_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.restaurant_settings rs
          WHERE rs.outlet_id = orders.outlet_id
            AND rs.owner_id = orders.owner_id
            AND (orders.organization_id IS NULL OR rs.organization_id = orders.organization_id)
        )
      )
      OR (
        orders.outlet_id IS NULL
        AND EXISTS (
          SELECT 1
          FROM public.restaurant_settings rs
          WHERE rs.owner_id = orders.owner_id
        )
      )
    )
  );

COMMIT;

-- Reload PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
