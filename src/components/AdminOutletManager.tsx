import React, { useState } from 'react';
import {
  AlertCircle,
  Check,
  MapPin,
  Pencil,
  Plus,
  Store,
  X,
} from 'lucide-react';
import { useAuth } from '../store/authStore';
import type { QubillOutlet } from '../lib/qubillApi';
import { createOutlet, updateOutlet } from '../lib/staffService';

interface AdminOutletManagerProps {
  onNotify: (msg: string) => void;
}

export const AdminOutletManager: React.FC<AdminOutletManagerProps> = ({ onNotify }) => {
  const {
    activeOrg,
    activeOutlet,
    rolePermissions,
    selectOutlet,
    refreshBootstrap,
    initializeOrganization,
    bootstrapError,
  } = useAuth();

  const [showForm, setShowForm] = useState(false);
  const [editingOutlet, setEditingOutlet] = useState<QubillOutlet | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [gstin, setGstin] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive'>('active');
  const [saving, setSaving] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!rolePermissions.canManageOutlets) {
    return null;
  }

  if (!activeOrg) {
    return (
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
              <Store className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-zinc-900">Outlets &amp; Branches</h2>
              <p className="text-xs text-stone-500">
                Initialize your organization workspace to add and manage outlets.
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
                onNotify('Organization & primary outlet initialized');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Unable to initialize organization');
              } finally {
                setInitializing(false);
              }
            }}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#C2410C] px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412] disabled:opacity-60"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{initializing ? 'Setting up...' : 'Set Up Organization'}</span>
          </button>
        </div>
        {(error || bootstrapError) && (
          <p className="mt-2.5 text-xs font-medium text-amber-800">
            {error || bootstrapError}
          </p>
        )}
      </section>
    );
  }

  const outlets = activeOrg.outlets || [];

  const openCreateModal = () => {
    setEditingOutlet(null);
    setName('');
    setCode(`OUT-${String(outlets.length + 1).padStart(3, '0')}`);
    setCity('');
    setAddress('');
    setPhone('');
    setGstin(activeOrg.gstin || '');
    setStatus('active');
    setError(null);
    setShowForm(true);
  };

  const openEditModal = (outlet: QubillOutlet) => {
    setEditingOutlet(outlet);
    setName(outlet.name);
    setCode(outlet.code || '');
    setCity(outlet.city || '');
    setAddress(outlet.address || '');
    setPhone(outlet.phone || '');
    setGstin(outlet.gstin || '');
    setStatus(outlet.status || 'active');
    setError(null);
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !code.trim()) {
      setError('Outlet name and code are required.');
      return;
    }

    setSaving(true);
    try {
      if (editingOutlet) {
        await updateOutlet(editingOutlet.id, {
          name,
          code,
          city,
          address,
          phone,
          gstin,
          status,
        });
        onNotify('Outlet updated');
      } else {
        await createOutlet(activeOrg.id, {
          name,
          code,
          city,
          address,
          phone,
          gstin,
          status,
        });
        onNotify('New outlet created');
      }
      setShowForm(false);
      await refreshBootstrap();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save outlet');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
            <Store className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-zinc-900">Outlets &amp; Branches</h2>
            <p className="text-xs text-stone-500">
              Manage your organization&apos;s branches ({outlets.length} / {activeOrg.max_outlets || 1} configured)
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#C2410C] px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412]"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add Outlet</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {outlets.map((outlet) => {
          const isCurrent = activeOutlet?.id === outlet.id;
          return (
            <div
              key={outlet.id}
              className={`flex flex-col justify-between gap-3 rounded-xl border p-4 transition ${
                isCurrent
                  ? 'border-[#C2410C] bg-orange-50/40'
                  : 'border-stone-200 bg-stone-50/40'
              }`}
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-zinc-900">{outlet.name}</span>
                    {outlet.code && (
                      <span className="rounded-md bg-stone-200/70 px-1.5 py-0.5 font-mono text-[10px] font-bold text-stone-700">
                        {outlet.code}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {outlet.is_primary && (
                      <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-[#C2410C]">
                        Primary
                      </span>
                    )}
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold capitalize ${
                        outlet.status === 'active'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-stone-200 text-stone-600'
                      }`}
                    >
                      {outlet.status}
                    </span>
                  </div>
                </div>

                {(outlet.address || outlet.city || outlet.gstin) && (
                  <p className="mt-1.5 flex items-start gap-1 text-xs text-stone-500">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
                    <span>
                      {[outlet.address, outlet.city].filter(Boolean).join(', ') || 'No address'}
                      {outlet.gstin ? ` · GSTIN ${outlet.gstin}` : ''}
                    </span>
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-stone-200/70 pt-2.5">
                {isCurrent ? (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#C2410C]">
                    <Check className="h-3.5 w-3.5" />
                    Active Outlet
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      selectOutlet(activeOrg.id, outlet.id);
                      onNotify(`Switched to ${outlet.name}`);
                    }}
                    className="text-xs font-bold text-zinc-700 hover:text-[#C2410C]"
                  >
                    Switch to this outlet
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => openEditModal(outlet)}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 text-xs font-semibold text-zinc-700 hover:bg-stone-50"
                >
                  <Pencil className="h-3 w-3" />
                  <span>Edit</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/45 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-zinc-900">
                {editingOutlet ? 'Edit Outlet' : 'Add New Outlet'}
              </h3>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-zinc-700"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {error && (
              <div className="mb-3 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-stone-600">
                    Outlet Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Indiranagar Branch"
                    className="h-10 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 text-sm font-medium text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-stone-600">
                    Code
                  </label>
                  <input
                    type="text"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="OUT-002"
                    className="h-10 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 font-mono text-xs font-bold uppercase text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-stone-600">City</label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Bengaluru"
                    className="h-10 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 text-sm text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-stone-600">Phone</label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="h-10 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 text-sm text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-stone-600">Address</label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="100 Feet Road, Indiranagar"
                  className="h-10 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 text-sm text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-stone-600">GSTIN</label>
                  <input
                    type="text"
                    maxLength={15}
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    placeholder="29AABCS1429B1Z5"
                    className="h-10 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 font-mono text-xs font-bold uppercase text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-stone-600">Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as 'active' | 'inactive')}
                    className="h-10 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 text-xs font-bold text-zinc-900 outline-none focus:border-[#C2410C] focus:bg-white"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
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
                  <span>{saving ? 'Saving...' : editingOutlet ? 'Save Changes' : 'Create Outlet'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
