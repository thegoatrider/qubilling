import { Capacitor } from '@capacitor/core';
import { createClient } from '@supabase/supabase-js';
import { supabase } from './supabaseClient';
import type {
  QubillLicense,
  QubillOrgRole,
  QubillOrganization,
  QubillOutlet,
  QubillSubscription,
} from './qubillApi';

export interface StaffMember {
  id: string;
  has_row_id?: boolean;
  organization_id: string;
  user_id: string | null;
  outlet_id: string | null;
  email: string;
  full_name: string;
  phone: string;
  role: QubillOrgRole;
  is_active: boolean;
  created_at?: string;
}

export interface UpsertStaffInput {
  organizationId: string;
  memberId?: string;
  email: string;
  fullName: string;
  phone?: string;
  role: QubillOrgRole;
  outletId?: string | null;
  isActive?: boolean;
  password?: string;
}

export interface OutletInput {
  name: string;
  code: string;
  city?: string;
  address?: string;
  phone?: string;
  gstin?: string;
  state_code?: string;
  status: 'active' | 'inactive';
}

function isRpcMissingError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const msg = (error.message || '').toLowerCase();
  return (
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist')
  );
}

function isNetworkFetchError(error: { message?: string } | null): boolean {
  if (!error) return false;
  const msg = (error.message || '').toLowerCase();
  return msg.includes('failed to fetch') || msg.includes('networkerror') || msg.includes('load failed');
}

function normalizeRole(role?: string | null): QubillOrgRole {
  const r = (role || 'staff').toLowerCase();
  if (
    r === 'owner' ||
    r === 'admin' ||
    r === 'manager' ||
    r === 'cashier' ||
    r === 'kitchen' ||
    r === 'staff'
  ) {
    return r;
  }
  return 'staff';
}

/**
 * Creates a Supabase Auth login for a new staff member using a non-persisting
 * ephemeral client so the signed-in Owner/Admin session is never overwritten.
 */
async function createStaffAuthAccount(
  email: string,
  password: string,
  fullName: string
): Promise<{ userId?: string; warning?: string }> {
  const rawUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
  const key = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim();
  if (!rawUrl || !key) {
    return { warning: 'Supabase auth config missing; staff member saved without login password.' };
  }

  let isNative = false;
  try {
    isNative = Capacitor.isNativePlatform();
  } catch {
    isNative = false;
  }

  const resolvedUrl =
    !isNative && typeof window !== 'undefined' && /\.supabase\.co(?:\/|$)/i.test(rawUrl)
      ? `${window.location.origin}/api/sb`
      : rawUrl.replace(/\/+$/, '');

  const ephemeral = createClient(resolvedUrl, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const { data, error } = await ephemeral.auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    options: {
      data: {
        full_name: fullName.trim(),
      },
    },
  });

  if (error) {
    // User might already exist in auth.users — still allow membership creation
    return { warning: error.message };
  }
  return { userId: data.user?.id };
}

function mapStaffRow(row: Record<string, unknown>): StaffMember {
  const orgId = String(row.organization_id || '');
  const userId = row.user_id ? String(row.user_id) : null;
  const email = String(row.email || '');
  const hasRowId = Boolean(row.id);
  const id = hasRowId
    ? String(row.id)
    : `${orgId}::${userId || email || Math.random().toString(36).slice(2)}`;

  return {
    id,
    has_row_id: hasRowId,
    organization_id: orgId,
    user_id: userId,
    outlet_id: row.outlet_id ? String(row.outlet_id) : null,
    email,
    full_name: String(row.full_name || ''),
    phone: String(row.phone || ''),
    role: normalizeRole(row.role as string),
    is_active: row.is_active !== false,
    created_at: row.created_at ? String(row.created_at) : undefined,
  };
}

export async function listStaffMembers(organizationId: string): Promise<StaffMember[]> {
  if (!supabase || !organizationId) return [];

  const { data: rpcData, error: rpcError } = await supabase.rpc('qubilling_list_staff_members', {
    p_organization_id: organizationId,
  });

  if (!rpcError && Array.isArray(rpcData)) {
    return (rpcData as Record<string, unknown>[]).map(mapStaffRow);
  }

  if (rpcError && !isRpcMissingError(rpcError)) {
    throw new Error(rpcError.message || 'Failed to load staff members');
  }

  const { data, error } = await supabase
    .from('organization_members')
    .select('*')
    .eq('organization_id', organizationId);

  if (error) {
    if (error.code === '42P17' || (error.message || '').toLowerCase().includes('infinite recursion')) {
      throw new Error(
        'Database RLS setup needed: run supabase/migrations/202612090001_qubilling_outlets_and_staff_rbac.sql in Supabase SQL Editor.'
      );
    }
    throw new Error(error.message || 'Failed to load staff members');
  }

  return ((data || []) as Record<string, unknown>[]).map(mapStaffRow);
}

export async function upsertStaffMember(
  input: UpsertStaffInput
): Promise<{ member: StaffMember; warning?: string }> {
  if (!supabase) {
    throw new Error('Supabase is not configured');
  }

  let authUserId: string | undefined;
  let warning: string | undefined;
  const cleanEmail = input.email.trim().toLowerCase();

  if (!input.memberId && input.password && input.password.trim().length >= 6) {
    const authRes = await createStaffAuthAccount(cleanEmail, input.password.trim(), input.fullName);
    authUserId = authRes.userId;
    warning = authRes.warning;
  }

  const realMemberId =
    input.memberId && !input.memberId.includes('::') ? input.memberId : null;

  const rpcParams = {
    p_organization_id: input.organizationId,
    p_member_id: realMemberId,
    p_email: cleanEmail,
    p_full_name: input.fullName.trim(),
    p_phone: input.phone?.trim() || null,
    p_role: input.role,
    p_outlet_id: input.outletId || null,
    p_is_active: input.isActive ?? true,
  };

  // Prefer SECURITY DEFINER RPC when available (retry once on transient network error)
  let { data: rpcData, error: rpcError } = await supabase.rpc(
    'qubilling_upsert_staff_member',
    rpcParams
  );
  if (rpcError && isNetworkFetchError(rpcError)) {
    await new Promise((r) => setTimeout(r, 350));
    const retry = await supabase.rpc('qubilling_upsert_staff_member', rpcParams);
    rpcData = retry.data;
    rpcError = retry.error;
  }

  if (!rpcError && rpcData) {
    return {
      member: mapStaffRow(rpcData as Record<string, unknown>),
      warning,
    };
  }

  if (rpcError && !isRpcMissingError(rpcError)) {
    if (isNetworkFetchError(rpcError)) {
      throw new Error('Network error saving staff member. Check your internet connection and try again.');
    }
    throw new Error(rpcError.message || 'Failed to save staff member');
  }

  // Fallback to direct table write if RPC hasn't been deployed yet
  const payload = {
    organization_id: input.organizationId,
    email: cleanEmail,
    full_name: input.fullName.trim(),
    phone: input.phone?.trim() || null,
    role: input.role,
    outlet_id: input.outletId || null,
    is_active: input.isActive ?? true,
    ...(authUserId ? { user_id: authUserId } : {}),
  };

  if (realMemberId) {
    const { data, error } = await supabase
      .from('organization_members')
      .update(payload)
      .eq('id', realMemberId)
      .eq('organization_id', input.organizationId)
      .select()
      .single();
    if (error) throw new Error(error.message || 'Failed to update staff member');
    return {
      member: mapStaffRow(data as Record<string, unknown>),
      warning,
    };
  }

  if (input.memberId && input.memberId.includes('::')) {
    const [, compositeKey] = input.memberId.split('::');
    const query = supabase
      .from('organization_members')
      .update(payload)
      .eq('organization_id', input.organizationId);
    const { data, error } = await (
      compositeKey.includes('@')
        ? query.eq('email', compositeKey)
        : query.eq('user_id', compositeKey)
    )
      .select()
      .single();
    if (error) throw new Error(error.message || 'Failed to update staff member');
    return {
      member: mapStaffRow(data as Record<string, unknown>),
      warning,
    };
  }

  const { data, error } = await supabase
    .from('organization_members')
    .insert(payload)
    .select()
    .single();
  if (error) throw new Error(error.message || 'Failed to create staff member');

  return {
    member: mapStaffRow(data as Record<string, unknown>),
    warning,
  };
}

export async function setStaffMemberActive(
  organizationId: string,
  memberId: string,
  isActive: boolean
): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured');

  const realMemberId = !memberId.includes('::') ? memberId : null;

  if (realMemberId) {
    const { error: rpcError } = await supabase.rpc('qubilling_upsert_staff_member', {
      p_organization_id: organizationId,
      p_member_id: realMemberId,
      p_is_active: isActive,
    });

    if (!rpcError) return;
    if (!isRpcMissingError(rpcError)) {
      throw new Error(rpcError.message || 'Failed to update staff status');
    }

    const { error } = await supabase
      .from('organization_members')
      .update({ is_active: isActive })
      .eq('id', realMemberId)
      .eq('organization_id', organizationId);

    if (error) {
      throw new Error(error.message || 'Failed to update staff status');
    }
    return;
  }

  const [, compositeKey] = memberId.split('::');
  const query = supabase
    .from('organization_members')
    .update({ is_active: isActive })
    .eq('organization_id', organizationId);
  const { error } = await (
    compositeKey.includes('@')
      ? query.eq('email', compositeKey)
      : query.eq('user_id', compositeKey)
  );

  if (error) {
    throw new Error(error.message || 'Failed to update staff status');
  }
}

export interface MembershipOverride {
  role: QubillOrgRole;
  is_active: boolean;
  outlet_id: string | null;
}

/**
 * Claims any pending organization_members rows matching the signed-in user's email
 * by setting user_id = auth.uid(). Best-effort and safe to call repeatedly.
 */
export async function claimPendingMemberships(): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.rpc('qubilling_claim_pending_memberships');
  } catch {
    // Best-effort; ignore if RPC is not deployed
  }
}

/**
 * Claims any pending organization_members invites matching the signed-in user's email
 * and returns the user's current role, active flag, and optional outlet_id restriction.
 */
export async function fetchMyMembershipOverride(
  organizationId: string,
  userId: string
): Promise<MembershipOverride | null> {
  if (!supabase || !organizationId || !userId) return null;

  await claimPendingMemberships();

  const { data, error } = await supabase
    .from('organization_members')
    .select('role, is_active, outlet_id')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error || !data) return null;

  return {
    role: normalizeRole(data.role as string),
    is_active: data.is_active !== false,
    outlet_id: data.outlet_id ? String(data.outlet_id) : null,
  };
}

export async function createOutlet(
  organizationId: string,
  input: OutletInput
): Promise<QubillOutlet> {
  if (!supabase) throw new Error('Supabase is not configured');

  const { data, error } = await supabase
    .from('outlets')
    .insert({
      organization_id: organizationId,
      name: input.name.trim(),
      code: input.code.trim().toUpperCase(),
      city: input.city?.trim() || '',
      address: input.address?.trim() || '',
      phone: input.phone?.trim() || '',
      gstin: input.gstin?.trim().toUpperCase() || '',
      state_code: input.state_code?.trim() || '',
      status: input.status,
      is_primary: false,
    })
    .select()
    .single();

  if (error) throw new Error(error.message || 'Failed to create outlet');
  return data as QubillOutlet;
}

export async function updateOutlet(
  outletId: string,
  input: OutletInput
): Promise<QubillOutlet> {
  if (!supabase) throw new Error('Supabase is not configured');

  const { data, error } = await supabase
    .from('outlets')
    .update({
      name: input.name.trim(),
      code: input.code.trim().toUpperCase(),
      city: input.city?.trim() || '',
      address: input.address?.trim() || '',
      phone: input.phone?.trim() || '',
      gstin: input.gstin?.trim().toUpperCase() || '',
      state_code: input.state_code?.trim() || '',
      status: input.status,
    })
    .eq('id', outletId)
    .select()
    .single();

  if (error) throw new Error(error.message || 'Failed to update outlet');
  return data as QubillOutlet;
}

/**
 * Fallback loader when Qubill bootstrap API is unavailable or returns no orgs:
 * reads organizations, outlets, and subscription/license state directly from Supabase
 * for the signed-in user (after claiming any pending email-matched staff invites).
 */
export async function fetchSupabaseFallbackOrgs(userId: string): Promise<QubillOrganization[]> {
  if (!supabase || !userId) return [];

  await claimPendingMemberships();

  const [{ data: ownedOrgs }, { data: memberRows }] = await Promise.all([
    supabase
      .from('organizations')
      .select('id, owner_id, name, billing_email, phone, gstin, state_code, status, max_outlets, max_devices')
      .eq('owner_id', userId),
    supabase
      .from('organization_members')
      .select('organization_id, role, is_active')
      .eq('user_id', userId)
      .eq('is_active', true),
  ]);

  const memberOrgIds = (memberRows || [])
    .map((m) => String(m.organization_id))
    .filter((id) => !(ownedOrgs || []).some((o) => String(o.id) === id));

  let memberOrgs: Record<string, unknown>[] = [];
  if (memberOrgIds.length > 0) {
    const { data } = await supabase
      .from('organizations')
      .select('id, owner_id, name, billing_email, phone, gstin, state_code, status, max_outlets, max_devices')
      .in('id', memberOrgIds);
    memberOrgs = (data || []) as Record<string, unknown>[];
  }

  const allOrgs = [...((ownedOrgs || []) as Record<string, unknown>[]), ...memberOrgs];
  if (allOrgs.length === 0) return [];

  const orgIds = allOrgs.map((o) => String(o.id));
  const ownerIds = Array.from(new Set(allOrgs.map((o) => String(o.owner_id || '')).filter(Boolean)));
  const settingsFilter =
    ownerIds.length > 0
      ? `organization_id.in.(${orgIds.join(',')}),owner_id.in.(${ownerIds.join(',')})`
      : `organization_id.in.(${orgIds.join(',')})`;

  const [outletRes, subRes, licRes, settingsRes] = await Promise.all([
    supabase
      .from('outlets')
      .select('id, organization_id, name, code, city, address, phone, gstin, state_code, status, is_primary')
      .in('organization_id', orgIds)
      .order('is_primary', { ascending: false }),
    supabase
      .from('subscriptions')
      .select('*')
      .in('organization_id', orgIds),
    supabase
      .from('licenses')
      .select('*')
      .in('organization_id', orgIds),
    supabase
      .from('restaurant_settings')
      .select('organization_id, owner_id, printer_settings')
      .or(settingsFilter),
  ]);

  const outletRows = outletRes.data || [];
  const subRows = (!subRes.error && Array.isArray(subRes.data) ? subRes.data : []) as Record<string, unknown>[];
  const licRows = (!licRes.error && Array.isArray(licRes.data) ? licRes.data : []) as Record<string, unknown>[];
  const settingsRows = (!settingsRes.error && Array.isArray(settingsRes.data)
    ? settingsRes.data
    : []) as Record<string, unknown>[];

  const isActiveSubStatus = (s: unknown) => {
    const v = String(s || '').toLowerCase();
    return v === 'active' || v === 'trial' || v === 'trialing' || v === 'complimentary';
  };
  const isActiveLicStatus = (s: unknown) => {
    const v = String(s || '').toLowerCase();
    return v === 'active' || v === 'grace';
  };

  return allOrgs.map((org) => {
    const orgId = String(org.id);
    const isOwner = String(org.owner_id) === userId;
    const memberMatch = (memberRows || []).find((m) => String(m.organization_id) === orgId);
    const role: QubillOrgRole = isOwner
      ? 'owner'
      : normalizeRole(memberMatch?.role as string | undefined);
    const outlets = (outletRows as QubillOutlet[]).filter(
      (out) => String(out.organization_id) === orgId
    );

    const orgSubs = subRows.filter((s) => String(s.organization_id) === orgId);
    const matchedSub = orgSubs.find((s) => isActiveSubStatus(s.status)) || orgSubs[0] || null;

    const orgLics = licRows.filter((l) => String(l.organization_id) === orgId);
    const matchedLic =
      orgLics.find((l) => isActiveLicStatus(l.effective_status ?? l.status)) || orgLics[0] || null;

    // Fallback to synced subscription snapshot in restaurant_settings.printer_settings._org_subscription_sync
    let syncedSub: QubillSubscription | null = null;
    let syncedLic: QubillLicense | null = null;
    const orgOwnerId = String(org.owner_id || '');
    const orgSetting = settingsRows.find((r) => {
      const matchesOrg = String(r.organization_id || '') === orgId;
      const matchesOwner = orgOwnerId && String(r.owner_id || '') === orgOwnerId;
      if (!matchesOrg && !matchesOwner) return false;
      const ps = r.printer_settings as Record<string, unknown> | null | undefined;
      return Boolean(ps && typeof ps === 'object' && ps._org_subscription_sync);
    });
    if (orgSetting) {
      const ps = orgSetting.printer_settings as Record<string, unknown>;
      const syncObj = ps._org_subscription_sync as Record<string, unknown>;
      const syncStatus = String(syncObj.status || '').toLowerCase();
      if (syncObj.subscription && typeof syncObj.subscription === 'object') {
        syncedSub = syncObj.subscription as QubillSubscription;
      } else if (isActiveSubStatus(syncStatus)) {
        syncedSub = {
          id: `synced-sub-${orgId}`,
          organization_id: orgId,
          plan_slug: String(syncObj.plan_name || 'starter').toLowerCase(),
          billing_cycle: 'monthly',
          status: syncStatus === 'trial' ? 'trialing' : 'active',
          trial_started_at: String(syncObj.updated_at || new Date().toISOString()),
          trial_ends_at: String(syncObj.expires_at || ''),
          current_period_start: String(syncObj.updated_at || new Date().toISOString()),
          current_period_end: String(syncObj.expires_at || ''),
          cancel_at_period_end: false,
          days_remaining: 30,
        };
      }
      if (syncObj.license && typeof syncObj.license === 'object') {
        syncedLic = syncObj.license as QubillLicense;
      } else if (isActiveSubStatus(syncStatus)) {
        syncedLic = {
          id: `synced-lic-${orgId}`,
          organization_id: orgId,
          entitlement_type: syncStatus === 'trial' ? 'trial' : 'paid',
          status: 'active',
          effective_status: 'active',
          can_bill: true,
          allow_data_export: true,
          max_outlets: Number(org.max_outlets || 5),
          max_devices: Number(org.max_devices || 10),
          offline_validity_hours: 120,
          grace_period_days: 5,
          expires_at: String(syncObj.expires_at || ''),
          key_id: 'synced',
        };
      }
    }

    return {
      id: orgId,
      owner_id: String(org.owner_id || userId),
      name: String(org.name || 'My Restaurant'),
      billing_email: String(org.billing_email || ''),
      phone: String(org.phone || ''),
      gstin: String(org.gstin || ''),
      state_code: String(org.state_code || ''),
      status: (org.status as QubillOrganization['status']) || 'active',
      max_outlets: Number(org.max_outlets || 5),
      max_devices: Number(org.max_devices || 10),
      role,
      outlets,
      subscription: (matchedSub as unknown as QubillSubscription) || syncedSub,
      license: (matchedLic as unknown as QubillLicense) || syncedLic,
    };
  });
}

/**
 * Creates an organization and primary outlet directly in Supabase if an existing
 * account does not have one yet.
 */
export async function ensureOrganizationAndOutlet(
  userId: string,
  email: string,
  restaurantName?: string
): Promise<QubillOrganization> {
  if (!supabase) throw new Error('Supabase is not configured');

  const existing = await fetchSupabaseFallbackOrgs(userId);
  if (existing.length > 0) return existing[0];

  const cleanName = restaurantName?.trim() || 'My Restaurant';
  const { data: orgData, error: orgError } = await supabase
    .from('organizations')
    .insert({
      owner_id: userId,
      name: cleanName,
      billing_email: email,
      status: 'active',
      max_outlets: 5,
      max_devices: 10,
    })
    .select()
    .single();

  if (orgError || !orgData) {
    throw new Error(orgError?.message || 'Unable to create organization');
  }

  const orgId = String(orgData.id);
  const { data: outletData, error: outletError } = await supabase
    .from('outlets')
    .insert({
      organization_id: orgId,
      name: `${cleanName} - Main`,
      code: 'OUT-001',
      status: 'active',
      is_primary: true,
    })
    .select()
    .single();

  if (outletError) {
    throw new Error(outletError.message || 'Organization created, but failed to create primary outlet');
  }

  // Best-effort owner membership row
  await supabase.from('organization_members').insert({
    organization_id: orgId,
    user_id: userId,
    email: email.toLowerCase(),
    full_name: cleanName,
    role: 'owner',
    is_active: true,
  });

  return {
    id: orgId,
    owner_id: userId,
    name: cleanName,
    billing_email: email,
    phone: '',
    gstin: '',
    state_code: '',
    status: 'active',
    max_outlets: 5,
    max_devices: 10,
    role: 'owner',
    outlets: outletData ? [outletData as QubillOutlet] : [],
    subscription: null,
    license: null,
  };
}
