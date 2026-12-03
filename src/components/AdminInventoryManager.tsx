import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Minus,
  Package,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { usePosStore } from '../store/posStore';
import type { InventoryCategory, InventoryUnit } from '../data/seed';
import { formatPaiseInr } from '../lib/pricing-tax-engine';

interface AdminInventoryManagerProps {
  onNotify: (msg: string) => void;
}

const CATEGORIES: InventoryCategory[] = [
  'Ingredients',
  'Dairy',
  'Bakery',
  'Beverages',
  'Packaging',
];

const UNITS: InventoryUnit[] = ['kg', 'g', 'L', 'ml', 'pcs', 'packs'];

export const AdminInventoryManager: React.FC<AdminInventoryManagerProps> = ({
  onNotify,
}) => {
  const { state, addInventoryItem, adjustInventoryQty, deleteInventoryItem } =
    usePosStore();

  const [showAddForm, setShowAddForm] = useState(false);
  const [filter, setFilter] = useState<'all' | 'low' | InventoryCategory>('all');
  const [search, setSearch] = useState('');

  // Add inventory form fields
  const [name, setName] = useState('');
  const [category, setCategory] = useState<InventoryCategory>('Ingredients');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState<InventoryUnit>('kg');
  const [reorderLevel, setReorderLevel] = useState('5');
  const [unitCostRupees, setUnitCostRupees] = useState('');

  const lowStockCount = useMemo(
    () => state.inventory.filter((i) => i.quantity <= i.reorderLevel).length,
    [state.inventory]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.inventory.filter((item) => {
      if (filter === 'low' && item.quantity > item.reorderLevel) return false;
      if (filter !== 'all' && filter !== 'low' && item.category !== filter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [state.inventory, filter, search]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const qtyNum = parseFloat(quantity);
    if (!name.trim() || !Number.isFinite(qtyNum) || qtyNum < 0) return;
    const reorderNum = parseFloat(reorderLevel);
    const costNum = parseFloat(unitCostRupees);

    addInventoryItem({
      name: name.trim(),
      category,
      quantity: qtyNum,
      unit,
      reorderLevel: Number.isFinite(reorderNum) && reorderNum >= 0 ? reorderNum : 0,
      unitCostPaise: Number.isFinite(costNum) && costNum > 0 ? Math.round(costNum * 100) : 0,
    });

    onNotify(`Added "${name.trim()}" to inventory`);
    setName('');
    setQuantity('');
    setReorderLevel('5');
    setUnitCostRupees('');
    setShowAddForm(false);
  };

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
            <Package className="h-5 w-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-zinc-900">Inventory &amp; Stock</h2>
              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-700 tabular-nums">
                {state.inventory.length} items
              </span>
              {lowStockCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900 tabular-nums">
                  <AlertTriangle className="h-3 w-3" />
                  {lowStockCount} low stock
                </span>
              )}
            </div>
            <p className="text-xs text-stone-500">
              Track raw ingredients, dairy, bakery, and packaging stock levels
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowAddForm((s) => !s)}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#C2410C] px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#9A3412]"
        >
          <Plus className="h-4 w-4" />
          Add Inventory
        </button>
      </div>

      {/* Add Inventory Item Form */}
      {showAddForm && (
        <form
          onSubmit={handleAdd}
          className="mb-4 space-y-3 rounded-2xl border border-orange-200 bg-orange-50/40 p-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold tracking-wider text-[#C2410C] uppercase">
              Add Stock Item
            </h3>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-stone-400 hover:text-zinc-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="sm:col-span-4">
              <label className="mb-1 block text-xs font-semibold text-stone-600">
                Item Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Mozzarella Cheese"
                className="h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm font-semibold text-zinc-900 outline-none focus:border-[#C2410C]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-stone-600">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as InventoryCategory)}
                className="h-10 w-full rounded-xl border border-stone-200 bg-white px-2.5 text-xs font-semibold text-zinc-900 outline-none focus:border-[#C2410C]"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-stone-600">
                Opening Qty *
              </label>
              <input
                type="number"
                required
                min="0"
                step="0.5"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="10"
                className="h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm font-bold tabular-nums outline-none focus:border-[#C2410C]"
              />
            </div>

            <div className="sm:col-span-1">
              <label className="mb-1 block text-xs font-semibold text-stone-600">Unit</label>
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value as InventoryUnit)}
                className="h-10 w-full rounded-xl border border-stone-200 bg-white px-2 text-xs font-bold text-zinc-900 outline-none focus:border-[#C2410C]"
              >
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-1">
              <label className="mb-1 block text-xs font-semibold text-stone-600">
                Low Alert
              </label>
              <input
                type="number"
                min="0"
                step="0.5"
                value={reorderLevel}
                onChange={(e) => setReorderLevel(e.target.value)}
                className="h-10 w-full rounded-xl border border-stone-200 bg-white px-2.5 text-sm font-bold tabular-nums outline-none focus:border-[#C2410C]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-stone-600">
                Unit Cost (₹)
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={unitCostRupees}
                onChange={(e) => setUnitCostRupees(e.target.value)}
                placeholder="350"
                className="h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm font-bold tabular-nums outline-none focus:border-[#C2410C]"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="min-h-[38px] rounded-xl border border-stone-200 bg-white px-4 text-xs font-semibold text-stone-600 hover:bg-stone-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#C2410C] px-4 text-xs font-bold text-white hover:bg-[#9A3412]"
            >
              <Check className="h-4 w-4" />
              Save Stock Item
            </button>
          </div>
        </form>
      )}

      {/* Filter & Search Row */}
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`min-h-[34px] shrink-0 rounded-lg px-3 text-xs font-bold transition ${
              filter === 'all'
                ? 'bg-zinc-900 text-white'
                : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
            }`}
          >
            All ({state.inventory.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('low')}
            className={`min-h-[34px] shrink-0 rounded-lg px-3 text-xs font-bold transition ${
              filter === 'low'
                ? 'bg-amber-600 text-white'
                : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
            }`}
          >
            Low Stock ({lowStockCount})
          </button>
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilter(cat)}
              className={`min-h-[34px] shrink-0 rounded-lg px-3 text-xs font-bold transition ${
                filter === cat
                  ? 'bg-zinc-900 text-white'
                  : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-52">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search stock..."
            className="h-9 w-full rounded-lg border border-stone-200 bg-stone-50/50 pr-3 pl-8 text-xs outline-none focus:border-[#C2410C] focus:bg-white"
          />
        </div>
      </div>

      {/* Inventory Table */}
      {filteredItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50/70 px-4 py-8 text-center text-xs text-stone-500">
          No inventory items found. Click &ldquo;Add Inventory&rdquo; above to add stock.
        </div>
      ) : (
        <div className="thin-scroll max-h-[360px] divide-y divide-stone-100 overflow-y-auto rounded-xl border border-stone-200">
          {filteredItems.map((item) => {
            const isLow = item.quantity <= item.reorderLevel;
            return (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 bg-white px-3.5 py-2.5 hover:bg-stone-50/70"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-zinc-900">{item.name}</span>
                    <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-bold text-stone-600">
                      {item.category}
                    </span>
                    {isLow && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                        Low (par {item.reorderLevel} {item.unit})
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-stone-500 tabular-nums">
                    {item.unitCostPaise > 0
                      ? `${formatPaiseInr(item.unitCostPaise, true)} / ${item.unit}`
                      : `Reorder below ${item.reorderLevel} ${item.unit}`}
                  </p>
                </div>

                <div className="flex items-center gap-2.5">
                  {/* Inline stock +/- adjustment */}
                  <div className="inline-flex items-center rounded-xl border border-stone-200 bg-stone-50 p-0.5">
                    <button
                      type="button"
                      onClick={() => adjustInventoryQty(item.id, -1)}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-700 hover:bg-white"
                      aria-label={`Decrease stock of ${item.name}`}
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span
                      className={`min-w-[64px] px-1.5 text-center text-xs font-extrabold tabular-nums ${
                        isLow ? 'text-amber-700' : 'text-zinc-900'
                      }`}
                    >
                      {item.quantity} {item.unit}
                    </span>
                    <button
                      type="button"
                      onClick={() => adjustInventoryQty(item.id, 1)}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-700 hover:bg-white"
                      aria-label={`Increase stock of ${item.name}`}
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      deleteInventoryItem(item.id);
                      onNotify(`Removed "${item.name}" from inventory`);
                    }}
                    title={`Delete ${item.name}`}
                    aria-label={`Delete ${item.name}`}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-stone-200 text-stone-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
