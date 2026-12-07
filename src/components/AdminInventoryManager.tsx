import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  IndianRupee,
  Plus,
  Receipt,
  Search,
  Trash2,
  Wallet,
} from 'lucide-react';
import { usePosStore } from '../store/posStore';
import { formatPaiseInr } from '../lib/pricing-tax-engine';
import {
  RECEIPTS_CHANGED_EVENT,
  countReceiptsByVariable,
  deleteReceiptsForVariable,
} from '../lib/receiptStore';
import { ReceiptGalleryModal } from './ReceiptGalleryModal';

interface AdminInventoryManagerProps {
  onNotify: (msg: string) => void;
}

export const AdminInventoryManager: React.FC<AdminInventoryManagerProps> = ({
  onNotify,
}) => {
  const {
    state,
    ownerId,
    outletId,
    addStockVariable,
    addStockSpend,
    deleteStockSpendEntry,
    deleteStockVariable,
  } = usePosStore();

  // Add new variable form
  const [newVarName, setNewVarName] = useState('');
  const [newVarSpendRupees, setNewVarSpendRupees] = useState('');
  const [search, setSearch] = useState('');

  // Per-variable inline spend input drafts
  const [spendDrafts, setSpendDrafts] = useState<Record<string, string>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  // On-device receipts (IndexedDB) — keyed the same way as the POS local state
  const workspaceKey = outletId || ownerId;
  const [receiptCounts, setReceiptCounts] = useState<Record<string, number>>({});
  const [receiptsFor, setReceiptsFor] = useState<{ id: string; name: string } | null>(null);

  const refreshReceiptCounts = useCallback(() => {
    countReceiptsByVariable(workspaceKey)
      .then(setReceiptCounts)
      .catch(() => setReceiptCounts({}));
  }, [workspaceKey]);

  useEffect(() => {
    refreshReceiptCounts();
    window.addEventListener(RECEIPTS_CHANGED_EVENT, refreshReceiptCounts);
    return () => window.removeEventListener(RECEIPTS_CHANGED_EVENT, refreshReceiptCounts);
  }, [refreshReceiptCounts]);

  const totalSpentPaise = useMemo(
    () => state.stockVariables.reduce((sum, v) => sum + v.totalSpentPaise, 0),
    [state.stockVariables]
  );

  const filteredVariables = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return state.stockVariables;
    return state.stockVariables.filter((v) => v.name.toLowerCase().includes(q));
  }, [state.stockVariables, search]);

  const handleCreateVariable = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newVarName.trim();
    if (!cleaned) return;
    const spendNum = parseFloat(newVarSpendRupees);
    const spendPaise =
      Number.isFinite(spendNum) && spendNum > 0 ? Math.round(spendNum * 100) : 0;

    addStockVariable(cleaned, spendPaise);
    onNotify(
      spendPaise > 0
        ? `Added "${cleaned}" with ${formatPaiseInr(spendPaise)} spent`
        : `Added stock variable "${cleaned}"`
    );
    setNewVarName('');
    setNewVarSpendRupees('');
  };

  const handleLogSpend = (e: React.FormEvent, variableId: string, variableName: string) => {
    e.preventDefault();
    const raw = spendDrafts[variableId] || '';
    const amountNum = parseFloat(raw);
    if (!Number.isFinite(amountNum) || amountNum <= 0) return;

    const amountPaise = Math.round(amountNum * 100);
    const note = (noteDrafts[variableId] || '').trim();
    addStockSpend(variableId, amountPaise, note || undefined);
    onNotify(`Added ${formatPaiseInr(amountPaise)} spend to "${variableName}"`);

    setSpendDrafts((prev) => ({ ...prev, [variableId]: '' }));
    setNoteDrafts((prev) => ({ ...prev, [variableId]: '' }));
  };

  const toggleHistory = (variableId: string) => {
    setExpandedIds((prev) => ({ ...prev, [variableId]: !prev[variableId] }));
  };

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
            <Wallet className="h-5 w-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-zinc-900">Stock Spend Variables</h2>
              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-700 tabular-nums">
                {state.stockVariables.length}{' '}
                {state.stockVariables.length === 1 ? 'variable' : 'variables'}
              </span>
            </div>
            <p className="text-xs text-stone-500">
              Add your expense/stock variables and record how much you spent on each
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-orange-200 bg-orange-50/70 px-3.5 py-2 text-right">
          <p className="text-[10px] font-bold tracking-wider text-stone-500 uppercase">
            Total Stock Spend
          </p>
          <p className="text-base font-extrabold text-[#C2410C] tabular-nums">
            {formatPaiseInr(totalSpentPaise)}
          </p>
        </div>
      </div>

      {/* Add Variable Inline Form */}
      <form
        onSubmit={handleCreateVariable}
        className="mb-4 rounded-2xl border border-stone-200 bg-stone-50/70 p-3.5"
      >
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
          <div className="sm:col-span-6">
            <label
              htmlFor="new-stock-var-name"
              className="mb-1 block text-xs font-semibold text-stone-600"
            >
              Variable Name *
            </label>
            <input
              id="new-stock-var-name"
              type="text"
              required
              value={newVarName}
              onChange={(e) => setNewVarName(e.target.value)}
              placeholder="e.g. Vegetables, Dairy & Milk, Gas Cylinders, Spices..."
              maxLength={60}
              className="h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm font-semibold text-zinc-900 outline-none transition focus:border-[#C2410C]"
            />
          </div>

          <div className="sm:col-span-3">
            <label
              htmlFor="new-stock-var-spend"
              className="mb-1 block text-xs font-semibold text-stone-600"
            >
              Initial Spend (₹, optional)
            </label>
            <div className="relative">
              <IndianRupee className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
              <input
                id="new-stock-var-spend"
                type="number"
                min="0"
                step="any"
                value={newVarSpendRupees}
                onChange={(e) => setNewVarSpendRupees(e.target.value)}
                placeholder="0"
                className="h-10 w-full rounded-xl border border-stone-200 bg-white pr-3 pl-8 text-sm font-bold tabular-nums outline-none transition focus:border-[#C2410C]"
              />
            </div>
          </div>

          <div className="flex items-end sm:col-span-3">
            <button
              type="submit"
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-[#C2410C] px-4 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412]"
            >
              <Plus className="h-4 w-4" />
              Add Variable
            </button>
          </div>
        </div>
      </form>

      {/* Search (shown when 4+ variables exist) */}
      {state.stockVariables.length >= 4 && (
        <div className="mb-3 flex justify-end">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search variables..."
              className="h-9 w-full rounded-lg border border-stone-200 bg-stone-50/50 pr-3 pl-8 text-xs outline-none focus:border-[#C2410C] focus:bg-white"
            />
          </div>
        </div>
      )}

      {/* Variables List */}
      {filteredVariables.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50/70 px-4 py-8 text-center text-xs text-stone-500">
          {state.stockVariables.length === 0
            ? 'No stock variables yet. Add a variable above (e.g. Vegetables, Milk, Packaging) and log what you spend.'
            : 'No matching variables found.'}
        </div>
      ) : (
        <div className="divide-y divide-stone-100 rounded-xl border border-stone-200">
          {filteredVariables.map((variable) => {
            const isExpanded = Boolean(expandedIds[variable.id]);
            const entryCount = variable.entries.length;
            return (
              <div key={variable.id} className="bg-white">
                <div className="flex flex-col gap-3 px-4 py-3.5 lg:flex-row lg:items-center lg:justify-between">
                  {/* Variable Name & Total */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-zinc-900">{variable.name}</span>
                      {entryCount > 0 && (
                        <button
                          type="button"
                          onClick={() => toggleHistory(variable.id)}
                          className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-semibold text-stone-600 transition hover:bg-stone-200"
                        >
                          <span>
                            {entryCount} {entryCount === 1 ? 'entry' : 'entries'}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </button>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-stone-500 tabular-nums">
                      Total spent:{' '}
                      <span className="font-extrabold text-zinc-900">
                        {formatPaiseInr(variable.totalSpentPaise)}
                      </span>
                      {variable.entries[0] && (
                        <span className="text-stone-400">
                          {' '}
                          · Last logged{' '}
                          {new Date(variable.entries[0].spentAt).toLocaleDateString('en-IN', {
                            day: 'numeric',
                            month: 'short',
                          })}
                        </span>
                      )}
                    </p>
                  </div>

                  {/* Quick Add Spend Form + Delete */}
                  <div className="flex flex-wrap items-center gap-2">
                    <form
                      onSubmit={(e) => handleLogSpend(e, variable.id, variable.name)}
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      <div className="relative w-32">
                        <IndianRupee className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          value={spendDrafts[variable.id] || ''}
                          onChange={(e) =>
                            setSpendDrafts((prev) => ({
                              ...prev,
                              [variable.id]: e.target.value,
                            }))
                          }
                          placeholder="Amount"
                          aria-label={`Spend amount for ${variable.name}`}
                          className="h-9 w-full rounded-lg border border-stone-200 bg-stone-50/50 pr-2.5 pl-7 text-xs font-bold tabular-nums outline-none focus:border-[#C2410C] focus:bg-white"
                        />
                      </div>
                      <input
                        type="text"
                        value={noteDrafts[variable.id] || ''}
                        onChange={(e) =>
                          setNoteDrafts((prev) => ({
                            ...prev,
                            [variable.id]: e.target.value,
                          }))
                        }
                        placeholder="Note (optional)"
                        maxLength={40}
                        aria-label={`Spend note for ${variable.name}`}
                        className="h-9 w-32 rounded-lg border border-stone-200 bg-stone-50/50 px-2.5 text-xs text-zinc-800 outline-none focus:border-[#C2410C] focus:bg-white sm:w-36"
                      />
                      <button
                        type="submit"
                        disabled={!spendDrafts[variable.id] || parseFloat(spendDrafts[variable.id]) <= 0}
                        className="inline-flex h-9 items-center gap-1 rounded-lg bg-zinc-900 px-3 text-xs font-bold text-white transition hover:bg-[#C2410C] disabled:cursor-not-allowed disabled:bg-stone-200 disabled:text-stone-400"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Spend
                      </button>
                    </form>

                    <button
                      type="button"
                      onClick={() => setReceiptsFor({ id: variable.id, name: variable.name })}
                      title={`Receipts for ${variable.name}`}
                      aria-label={`Receipts for ${variable.name}`}
                      className="relative inline-flex h-9 items-center gap-1 rounded-lg border border-stone-200 px-2.5 text-xs font-bold text-stone-600 transition hover:border-[#C2410C] hover:text-[#C2410C]"
                    >
                      <Receipt className="h-3.5 w-3.5" />
                      Receipts
                      {(receiptCounts[variable.id] || 0) > 0 && (
                        <span className="rounded-full bg-orange-100 px-1.5 text-[10px] font-extrabold text-[#C2410C] tabular-nums">
                          {receiptCounts[variable.id]}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const count = receiptCounts[variable.id] || 0;
                        if (
                          count > 0 &&
                          !window.confirm(
                            `"${variable.name}" has ${count} receipt${count === 1 ? '' : 's'} saved on this device. Delete the variable and its on-device receipts? (Google Drive copies are kept.)`
                          )
                        ) {
                          return;
                        }
                        deleteStockVariable(variable.id);
                        void deleteReceiptsForVariable(workspaceKey, variable.id).catch(() => undefined);
                        onNotify(`Deleted variable "${variable.name}"`);
                      }}
                      title={`Delete ${variable.name}`}
                      aria-label={`Delete ${variable.name}`}
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-stone-200 text-stone-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Expandable Spend History */}
                {isExpanded && variable.entries.length > 0 && (
                  <div className="border-t border-stone-100 bg-stone-50/60 px-4 py-2.5">
                    <p className="mb-1.5 text-[10px] font-bold tracking-wider text-stone-400 uppercase">
                      Spend History for {variable.name}
                    </p>
                    <div className="space-y-1.5">
                      {variable.entries.map((entry) => (
                        <div
                          key={entry.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-stone-200/70 bg-white px-3 py-1.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-zinc-900 tabular-nums">
                              {formatPaiseInr(entry.amountPaise)}
                            </span>
                            {entry.note && (
                              <span className="text-stone-600">· {entry.note}</span>
                            )}
                            <span className="text-[11px] text-stone-400 tabular-nums">
                              {new Date(entry.spentAt).toLocaleString('en-IN', {
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              deleteStockSpendEntry(variable.id, entry.id);
                              onNotify(`Removed spend entry from "${variable.name}"`);
                            }}
                            title="Remove entry"
                            aria-label="Remove spend entry"
                            className="rounded p-1 text-stone-400 transition hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {receiptsFor && (
        <ReceiptGalleryModal
          workspaceKey={workspaceKey}
          variableId={receiptsFor.id}
          variableName={receiptsFor.name}
          onClose={() => setReceiptsFor(null)}
          onNotify={onNotify}
        />
      )}
    </section>
  );
};
