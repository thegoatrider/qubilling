import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../store/authStore';
import type { QubillOrgRole } from '../lib/qubillApi';
import {
  listStaffMembers,
  setStaffMemberActive,
  upsertStaffMember,
  type StaffMember,
} from '../lib/staffService';

interface AdminStaffManagerProps {
  onNotify: (msg: string) => void;
}

const ROLE_OPTIONS: {
  value: QubillOrgRole;
  label: string;
  summary: string;
  badgeClass: string;
}[] = [
  {
    value: 'owner',
    label: 'Owner',
    summary: 'Full access (POS, KDS, Menu, Reports, Outlets, Staff, Subscription)',
    badgeClass: 'bg-purple-50 text-purple-700 border-purple-200',
  },
  {
    value: 'admin',
    label: 'Admin',
    summary: 'Full access (POS, KDS, Menu, Reports, Outlets, Staff, Subscription)',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  {
    value: 'manager',
    label: 'Manager',
    summary: 'POS, Orders, KDS, Menu/Inventory, Daily Reports (no Billing or Staff)',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  {
    value: 'cashier',
    label: 'Cashier',
    summary: 'POS Billing, Bills/Orders, Thermal & WhatsApp Receipts only',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  {
    value: 'kitchen',
    label: 'Kitchen',
    summary: 'Kitchen Display System (KDS) / KOT queue ONLY',
    badgeClass: 'bg-orange-50 text-[#C2410C] border-orange-200',
  },
  {
    value: 'staff',
    label: 'Staff',
    summary: 'Order taking / counter & KDS view only (no Reports, Admin, or Settlement)',
    badgeClass: 'bg-stone-100 text-stone-700 border-stone-200',
  },
];

export const AdminStaffManager: React.FC<AdminStaffManagerProps> = ({ onNotify }) => {
  const { user, activeOrg, activeRole, rolePermissions, initializeOrganization } = useAuth();
  const [initializing, setInitializing] = useState(false);
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');

  // Form modal state
  const [showForm, setShowForm] = useState(false);
  const [editingMember, setEditingMember] = useState<StaffMember | null>(null);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<QubillOrgRole>('cashier');
  const [outletId, setOutletId] = useState<string>('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const orgId = activeOrg?.id || '';
  const outlets = activeOrg?.outlets || [];

  const loadMembers = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    setError(null);
    try {
      const rows = await listStaffMembers(orgId);
      setMembers(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load staff list');
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    if (rolePermissions.canManageStaff && orgId) {
      void loadMembers();
    }
  }, [rolePermissions.canManageStaff, orgId, loadMembers]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      if (roleFilter !== 'all' && m.role !== roleFilter) return false;
      if (!q) return true;
      return (
        m.full_name.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        m.phone.toLowerCase().includes(q)
      );
    });
  }, [members, search, roleFilter]);

  if (!rolePermissions.canManageStaff) {
    return null;
  }

  if (!activeOrg) {
    return (
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
              <Users className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-zinc-900">Staff &amp; Roles</h2>
              <p className="text-xs text-stone-500">
                Set up your organization above first, then add staff and assign roles here.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={initializing}
            onClick={async () => {
              setInitializing(true);
              setError(null);
              try {
                await initializeOrganization();
                onNotify('Organization initialized');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Unable to initialize organization');
              } finally {
                setInitializing(false);
              }
            }}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#C2410C] px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412] disabled:opacity-60"
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span>{initializing ? 'Setting up...' : 'Set Up Organization'}</span>
          </button>
        </div>
        {error && <p className="mt-2.5 text-xs font-medium text-red-700">{error}</p>}
      </section>
    );
  }

  const openCreateModal = () => {
    setEditingMember(null);
    setFullName('');
    setEmail('');
    setPhone('');
    setRole('cashier');
    setOutletId('');
    setPassword('');
    setFormError(null);
    setShowForm(true);
  };

  const openEditModal = (member: StaffMember) => {
    setEditingMember(member);
    setFullName(member.full_name);
    setEmail(member.email);
    setPhone(member.phone);
    setRole(member.role);
    setOutletId(member.outlet_id || '');
    setPassword('');
    setFormError(null);
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!fullName.trim()) {
      setFormError('Full name is required.');
      return;
    }
    if (!editingMember && !email.trim()) {
      setFormError('Email address is required.');
      return;
    }
    if (!editingMember && password.trim() && password.trim().length < 6) {
      setFormError('Password must be at least 6 characters.');
      return;
    }

    setSaving(true);
    try {
      const res = await upsertStaffMember({
        organizationId: orgId,
        memberId: editingMember?.id,
        email: email.trim(),
        fullName: fullName.trim(),
        phone: phone.trim(),
        role,
        outletId: outletId || null,
        isActive: editingMember ? editingMember.is_active : true,
        password: password.trim() || undefined,
      });

      setShowForm(false);
      await loadMembers();
      if (res.warning) {
        onNotify(`Staff saved (${res.warning})`);
      } else {
        onNotify(editingMember ? 'Staff member updated' : 'Staff member added');
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save staff member');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (member: StaffMember) => {
    if (member.user_id && member.user_id === user?.id) {
      setError('You cannot deactivate your own account.');
      return;
    }
    if (member.user_id && member.user_id === activeOrg.owner_id) {
      setError('The organization owner account cannot be deactivated.');
      return;
    }

    setError(null);
    try {
      await setStaffMemberActive(orgId, member.id, !member.is_active);
      await loadMembers();
      onNotify(member.is_active ? 'Staff member deactivated' : 'Staff member reactivated');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update staff status');
    }
  };

  const getOutletLabel = (id: string | null) => {
    if (!id) return 'All Outlets';
    const found = outlets.find((o) => o.id === id);
    return found ? `${found.code ? `${found.code} · ` : ''}${found.name}` : 'Assigned Outlet';
  };

  const availableRoleOptions =
    activeRole === 'owner'
      ? ROLE_OPTIONS
      : ROLE_OPTIONS.filter((opt) => opt.value !== 'owner');

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
            <Users className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-zinc-900">Staff &amp; Roles</h2>
            <p className="text-xs text-stone-500">
              Create staff logins, assign strict roles, and scope access to outlets
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadMembers()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3 text-xs font-semibold text-zinc-800 transition hover:bg-stone-100 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#C2410C] px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412]"
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span>Add Staff</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Search & Role Filter */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search staff by name, email, or phone..."
          className="h-9 min-w-[220px] flex-1 rounded-xl border border-stone-200 bg-stone-50/50 px-3 text-xs font-medium text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white"
        />
        <select
          aria-label="Filter by role"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="h-9 rounded-xl border border-stone-200 bg-stone-50 px-3 text-xs font-semibold text-zinc-800 outline-none focus:border-[#C2410C]"
        >
          <option value="all">All Roles ({members.length})</option>
          {ROLE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {/* Staff List */}
      {loading && members.length === 0 ? (
        <p className="py-6 text-center text-xs text-stone-500">Loading staff members...</p>
      ) : filteredMembers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-200 bg-stone-50/50 px-4 py-6 text-center">
          <p className="text-xs font-semibold text-stone-600">
            {members.length === 0
              ? 'No additional staff members added yet.'
              : 'No staff members match your filter.'}
          </p>
          <p className="mt-1 text-[11px] text-stone-500">
            Add cashiers, kitchen staff, or managers to enforce role-based access control.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-stone-100 rounded-xl border border-stone-200">
          {filteredMembers.map((member) => {
            const roleMeta =
              ROLE_OPTIONS.find((r) => r.value === member.role) || ROLE_OPTIONS[5];
            const isSelf = Boolean(member.user_id && member.user_id === user?.id);
            const isOrgOwner = Boolean(
              member.user_id && member.user_id === activeOrg.owner_id
            );

            return (
              <div
                key={member.id}
                className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${
                  !member.is_active ? 'bg-stone-50/70 opacity-75' : ''
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-bold text-zinc-900">
                      {member.full_name || member.email || 'Unnamed Staff'}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${roleMeta.badgeClass}`}
                    >
                      <Shield className="h-2.5 w-2.5" />
                      {roleMeta.label}
                    </span>
                    {!member.is_active && (
                      <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700 ring-1 ring-red-200">
                        Deactivated
                      </span>
                    )}
                    {isSelf && (
                      <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-semibold text-stone-600">
                        You
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-stone-500">
                    {member.email || 'No email'}
                    {member.phone ? ` · ${member.phone}` : ''}
                    {' · '}
                    <span className="font-medium text-stone-700">
                      {getOutletLabel(member.outlet_id)}
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEditModal(member)}
                    disabled={isOrgOwner && activeRole !== 'owner'}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 text-xs font-semibold text-zinc-700 transition hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Edit</span>
                  </button>

                  {!isSelf && !isOrgOwner && (
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(member)}
                      className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition ${
                        member.is_active
                          ? 'border-red-200 bg-white text-red-600 hover:bg-red-50'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      }`}
                    >
                      {member.is_active ? (
                        <>
                          <UserX className="h-3.5 w-3.5" />
                          <span>Deactivate</span>
                        </>
                      ) : (
                        <>
                          <UserCheck className="h-3.5 w-3.5" />
                          <span>Activate</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/45 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Plus className="h-4.5 w-4.5 text-[#C2410C]" />
                <h3 className="text-sm font-extrabold text-zinc-900">
                  {editingMember ? 'Edit Staff Member' : 'Add Staff Member'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-zinc-700"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError && (
              <div className="mb-3 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-stone-600">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Rahul Sharma"
                  className="h-10 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 text-sm font-medium text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-stone-600">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  disabled={Boolean(editingMember)}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="cashier@restaurant.com"
                  className="h-10 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 text-sm font-medium text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white disabled:cursor-not-allowed disabled:opacity-60"
                />
              </div>

              {!editingMember && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-stone-600">
                    Login Password (optional, min 6 chars)
                  </label>
                  <input
                    type="password"
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Set password to create login immediately"
                    className="h-10 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 text-sm font-medium text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-stone-600">
                    Phone (optional)
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="h-10 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 text-sm font-medium text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-stone-600">
                    Assigned Outlet
                  </label>
                  <select
                    value={outletId}
                    onChange={(e) => setOutletId(e.target.value)}
                    className="h-10 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 text-xs font-semibold text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white"
                  >
                    <option value="">All Outlets</option>
                    {outlets.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.code ? `${o.code} · ` : ''}
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-stone-600">
                  Role &amp; Access Level
                </label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as QubillOrgRole)}
                  className="h-10 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 text-xs font-bold text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white"
                >
                  {availableRoleOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label} — {opt.summary}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-stone-500">
                  {ROLE_OPTIONS.find((r) => r.value === role)?.summary}
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="min-h-[40px] rounded-xl border border-stone-200 px-4 text-xs font-semibold text-stone-600 hover:bg-stone-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#C2410C] px-4 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412] disabled:opacity-60"
                >
                  <Check className="h-4 w-4" />
                  <span>{saving ? 'Saving...' : editingMember ? 'Save Changes' : 'Create Staff'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
