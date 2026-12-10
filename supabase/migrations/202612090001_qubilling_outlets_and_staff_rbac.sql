-- QUBilling In-App Outlet & Staff RBAC Management Migration
-- Run once in Supabase Dashboard -> SQL Editor for project ndqaaabjomsouvjmwbjr.
--
-- What this migration does:
--   1. Ensures public.organization_members supports outlet_id scoping, email/name/phone metadata,
--      and is_active soft-deactivation.
--   2. Grants owner/admin RLS policies on public.outlets and public.organization_members
--      so all outlet & staff management works directly inside QUBilling.
--   3. Adds SECURITY DEFINER RPCs for safe staff creation, role assignment,
--      outlet assignment, and deactivation.

BEGIN;

-- 1. Extend public.organization_members safely (idempotent)
ALTER TABLE public.organization_members
  ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS outlet_id uuid REFERENCES public.outlets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS full_name text,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.organization_members SET id = gen_random_uuid() WHERE id IS NULL;

-- Allow pending invites before user_id is claimed if user_id was NOT NULL
DO $$
BEGIN
  ALTER TABLE public.organization_members ALTER COLUMN user_id DROP NOT NULL;
EXCEPTION
  WHEN others THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_org_members_org_email
  ON public.organization_members (organization_id, lower(email));

CREATE INDEX IF NOT EXISTS idx_org_members_user_id
  ON public.organization_members (user_id);

-- 2. Non-recursive SECURITY DEFINER helper for Owner/Admin checks
CREATE OR REPLACE FUNCTION public.qubilling_is_org_admin(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organizations org
    WHERE org.id = p_org_id AND org.owner_id = auth.uid()
  ) OR EXISTS (
    SELECT 1 FROM public.organization_members m
    WHERE m.organization_id = p_org_id
      AND m.user_id = auth.uid()
      AND coalesce(m.is_active, true) = true
      AND m.role IN ('owner', 'admin')
  );
$$;

-- 3. RLS policies for public.organizations & public.outlets (Owner/Admin can manage)
DROP POLICY IF EXISTS "qubilling_orgs_owner_insert" ON public.organizations;
CREATE POLICY "qubilling_orgs_owner_insert"
  ON public.organizations
  FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = (select auth.uid()));

ALTER TABLE public.outlets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "qubilling_outlets_select" ON public.outlets;
CREATE POLICY "qubilling_outlets_select"
  ON public.outlets
  FOR SELECT
  TO authenticated
  USING (
    private.is_org_member(organization_id)
    OR public.qubilling_is_org_admin(organization_id)
  );

DROP POLICY IF EXISTS "qubilling_outlets_manage" ON public.outlets;
CREATE POLICY "qubilling_outlets_manage"
  ON public.outlets
  FOR ALL
  TO authenticated
  USING (public.qubilling_is_org_admin(organization_id))
  WITH CHECK (public.qubilling_is_org_admin(organization_id));

-- 4. Non-recursive RLS policies for public.organization_members
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "qubilling_org_members_select" ON public.organization_members;
CREATE POLICY "qubilling_org_members_select"
  ON public.organization_members
  FOR SELECT
  TO authenticated
  USING (
    user_id = (select auth.uid())
    OR public.qubilling_is_org_admin(organization_id)
  );

DROP POLICY IF EXISTS "qubilling_org_members_manage" ON public.organization_members;
CREATE POLICY "qubilling_org_members_manage"
  ON public.organization_members
  FOR ALL
  TO authenticated
  USING (public.qubilling_is_org_admin(organization_id))
  WITH CHECK (public.qubilling_is_org_admin(organization_id));

-- 5. RPC: List staff members for an organization (bypasses RLS recursion)
CREATE OR REPLACE FUNCTION public.qubilling_list_staff_members(p_organization_id uuid)
RETURNS SETOF public.organization_members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF NOT public.qubilling_is_org_admin(p_organization_id) THEN
    RAISE EXCEPTION 'Only organization owners or admins can list staff';
  END IF;
  RETURN QUERY
  SELECT * FROM public.organization_members
  WHERE organization_id = p_organization_id;
END;
$$;

-- 4. RPC: Create or update a staff member in an organization/outlet
CREATE OR REPLACE FUNCTION public.qubilling_upsert_staff_member(
  p_organization_id uuid,
  p_member_id uuid DEFAULT NULL,
  p_email text DEFAULT NULL,
  p_full_name text DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_role text DEFAULT 'staff',
  p_outlet_id uuid DEFAULT NULL,
  p_is_active boolean DEFAULT true
)
RETURNS public.organization_members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_is_allowed boolean := false;
  v_normalized_role text := lower(trim(coalesce(p_role, 'staff')));
  v_clean_email text := NULLIF(lower(trim(coalesce(p_email, ''))), '');
  v_matched_user_id uuid;
  v_result public.organization_members;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF v_normalized_role NOT IN ('owner', 'admin', 'manager', 'cashier', 'kitchen', 'staff') THEN
    RAISE EXCEPTION 'Invalid role: %', p_role;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.organizations org
    WHERE org.id = p_organization_id AND org.owner_id = v_caller_id
  ) OR EXISTS (
    SELECT 1 FROM public.organization_members m
    WHERE m.organization_id = p_organization_id
      AND m.user_id = v_caller_id
      AND m.is_active = true
      AND m.role IN ('owner', 'admin')
  ) INTO v_is_allowed;

  IF NOT v_is_allowed THEN
    RAISE EXCEPTION 'Only organization owners or admins can manage staff';
  END IF;

  IF p_outlet_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.outlets o
    WHERE o.id = p_outlet_id AND o.organization_id = p_organization_id
  ) THEN
    RAISE EXCEPTION 'Outlet does not belong to this organization';
  END IF;

  IF v_clean_email IS NOT NULL THEN
    -- Auto-confirm staff accounts created in-app by an Owner/Admin so they can sign in immediately
    BEGIN
      UPDATE auth.users
      SET email_confirmed_at = COALESCE(email_confirmed_at, now())
      WHERE lower(email) = v_clean_email
        AND email_confirmed_at IS NULL;
    EXCEPTION
      WHEN others THEN NULL;
    END;

    SELECT u.id INTO v_matched_user_id
    FROM auth.users u
    WHERE lower(u.email) = v_clean_email
    LIMIT 1;
  END IF;

  IF p_member_id IS NOT NULL THEN
    UPDATE public.organization_members
    SET
      full_name = COALESCE(NULLIF(trim(p_full_name), ''), full_name),
      phone = COALESCE(NULLIF(trim(p_phone), ''), phone),
      email = COALESCE(v_clean_email, email),
      user_id = COALESCE(user_id, v_matched_user_id),
      role = v_normalized_role,
      outlet_id = p_outlet_id,
      is_active = COALESCE(p_is_active, is_active),
      updated_at = now()
    WHERE id = p_member_id
      AND organization_id = p_organization_id
    RETURNING * INTO v_result;

    IF v_result.id IS NULL THEN
      RAISE EXCEPTION 'Staff member not found';
    END IF;
    RETURN v_result;
  END IF;

  IF v_clean_email IS NULL THEN
    RAISE EXCEPTION 'Email is required for new staff members';
  END IF;

  -- Upsert by (organization_id, lower(email)) or (organization_id, user_id)
  SELECT * INTO v_result
  FROM public.organization_members
  WHERE organization_id = p_organization_id
    AND (
      lower(email) = v_clean_email
      OR (v_matched_user_id IS NOT NULL AND user_id = v_matched_user_id)
    )
  LIMIT 1;

  IF v_result.id IS NOT NULL THEN
    UPDATE public.organization_members
    SET
      full_name = COALESCE(NULLIF(trim(p_full_name), ''), full_name),
      phone = COALESCE(NULLIF(trim(p_phone), ''), phone),
      user_id = COALESCE(user_id, v_matched_user_id),
      role = v_normalized_role,
      outlet_id = p_outlet_id,
      is_active = COALESCE(p_is_active, true),
      updated_at = now()
    WHERE id = v_result.id
    RETURNING * INTO v_result;
    RETURN v_result;
  END IF;

  INSERT INTO public.organization_members (
    organization_id,
    user_id,
    email,
    full_name,
    phone,
    role,
    outlet_id,
    is_active,
    updated_at
  )
  VALUES (
    p_organization_id,
    v_matched_user_id,
    v_clean_email,
    NULLIF(trim(coalesce(p_full_name, '')), ''),
    NULLIF(trim(coalesce(p_phone, '')), ''),
    v_normalized_role,
    p_outlet_id,
    COALESCE(p_is_active, true),
    now()
  )
  RETURNING * INTO v_result;

  RETURN v_result;
END;
$$;

-- 5. RPC: Claim pending organization_members rows on login by matching email
CREATE OR REPLACE FUNCTION public.qubilling_claim_pending_memberships()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;
  SELECT lower(u.email) INTO v_email FROM auth.users u WHERE u.id = v_uid;
  IF v_email IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.organization_members
  SET user_id = v_uid, updated_at = now()
  WHERE user_id IS NULL
    AND lower(email) = v_email;
END;
$$;

-- 6. One-time backfill: confirm any existing staff logins already added to organization_members
DO $$
BEGIN
  UPDATE auth.users u
  SET email_confirmed_at = COALESCE(u.email_confirmed_at, now())
  FROM public.organization_members m
  WHERE lower(u.email) = lower(m.email)
    AND u.email_confirmed_at IS NULL;
EXCEPTION
  WHEN others THEN NULL;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';
