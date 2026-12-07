import React, { useState } from 'react';
import { Check, Minus, Plus, X } from 'lucide-react';
import type { MenuItem } from '../data/seed';
import { formatPaiseInr, type ModifierOption } from '../lib/pricing-tax-engine';

interface ModifierModalProps {
  item: MenuItem;
  onClose: () => void;
  onConfirm: (payload: {
    item: MenuItem;
    portion?: 'full' | 'half';
    unitPricePaise: number;
    quantity: number;
    modifiers: Array<{ name: string; pricePaise: number }>;
    specialInstructions?: string;
  }) => void;
}

export const ModifierModal: React.FC<ModifierModalProps> = ({
  item,
  onClose,
  onConfirm,
}) => {
  const hasHalfOption = Boolean(item.hasHalf && item.halfPricePaise != null);
  const [portion, setPortion] = useState<'full' | 'half'>('full');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [quantity, setQuantity] = useState<number>(1);
  const [notes, setNotes] = useState<string>('');

  const toggleModifier = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const chosenMods: ModifierOption[] = (item.modifiers || []).filter((m) =>
    selectedIds.includes(m.id)
  );
  const modSum = chosenMods.reduce((s, m) => s + m.pricePaise, 0);
  const baseUnitPricePaise =
    portion === 'half' && hasHalfOption && item.halfPricePaise != null
      ? item.halfPricePaise
      : item.pricePaise;
  const lineTotal = (baseUnitPricePaise + modSum) * quantity;

  const handleSubmit = () => {
    onConfirm({
      item,
      portion: hasHalfOption ? portion : undefined,
      unitPricePaise: baseUnitPricePaise,
      quantity,
      modifiers: chosenMods.map((m) => ({ name: m.name, pricePaise: m.pricePaise })),
      specialInstructions: notes.trim() || undefined,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/50 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-stone-200 px-5 py-4">
          <div className="pr-4">
            <div className="mb-1 flex items-center gap-2">
              <span
                className={`inline-flex h-4 w-4 items-center justify-center rounded-xs border ${
                  item.isVeg ? 'border-emerald-600' : 'border-red-600'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    item.isVeg ? 'bg-emerald-600' : 'bg-red-600'
                  }`}
                />
              </span>
              <span className="text-[11px] font-semibold tracking-wider text-stone-500 uppercase">
                {item.station}
              </span>
            </div>
            <h3 className="text-lg font-bold text-zinc-900">{item.name}</h3>
            <p className="mt-0.5 text-xs text-stone-500">{item.description}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100"
            aria-label="Close customize modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[60vh] space-y-4 overflow-y-auto px-5 py-4">
          {hasHalfOption && item.halfPricePaise != null && (
            <div>
              <p className="mb-2 text-xs font-semibold tracking-wider text-stone-500 uppercase">
                Portion Size
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                {(['full', 'half'] as const).map((p) => {
                  const active = portion === p;
                  const price = p === 'half' ? item.halfPricePaise! : item.pricePaise;
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPortion(p)}
                      className={`flex min-h-[52px] items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition ${
                        active
                          ? 'border-[#C2410C] bg-orange-50/70 ring-1 ring-[#C2410C]'
                          : 'border-stone-200 bg-white hover:border-stone-300'
                      }`}
                    >
                      <span className="text-sm font-bold text-zinc-900 capitalize">
                        {p}
                      </span>
                      <span className="text-sm font-extrabold text-[#C2410C] tabular-nums">
                        {formatPaiseInr(price, true)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {item.modifiers && item.modifiers.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold tracking-wider text-stone-500 uppercase">
                Add-ons &amp; Modifiers
              </p>
              <div className="space-y-2">
                {item.modifiers.map((mod) => {
                  const checked = selectedIds.includes(mod.id);
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => toggleModifier(mod.id)}
                      className={`flex min-h-[48px] w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition ${
                        checked
                          ? 'border-[#C2410C] bg-orange-50/70'
                          : 'border-stone-200 bg-white hover:border-stone-300'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <span
                          className={`flex h-5 w-5 items-center justify-center rounded-md border transition ${
                            checked
                              ? 'border-[#C2410C] bg-[#C2410C] text-white'
                              : 'border-stone-300 bg-white'
                          }`}
                        >
                          {checked && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                        </span>
                        <span className="text-sm font-medium text-zinc-900">{mod.name}</span>
                      </div>
                      <span className="text-sm font-semibold text-stone-600 tabular-nums">
                        +{formatPaiseInr(mod.pricePaise, true)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="item-notes"
              className="mb-1.5 block text-xs font-semibold tracking-wider text-stone-500 uppercase"
            >
              Kitchen Note (Optional)
            </label>
            <input
              id="item-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Extra hot, less ice, no onion"
              maxLength={60}
              className="h-11 w-full rounded-xl border border-stone-200 bg-stone-50/60 px-3.5 text-sm text-zinc-900 outline-none transition focus:border-[#C2410C] focus:bg-white"
            />
          </div>
        </div>

        <div className="flex items-center gap-3 border-t border-stone-200 bg-stone-50/60 px-5 py-4">
          <div className="flex items-center rounded-xl border border-stone-200 bg-white p-1">
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-stone-700 hover:bg-stone-100"
              aria-label="Decrease quantity"
            >
              <Minus className="h-4 w-4" />
            </button>
            <span className="w-8 text-center text-sm font-bold tabular-nums">{quantity}</span>
            <button
              type="button"
              onClick={() => setQuantity((q) => q + 1)}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-stone-700 hover:bg-stone-100"
              aria-label="Increase quantity"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleSubmit}
            className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#C2410C] px-4 text-sm font-bold text-white shadow-sm transition hover:bg-[#9A3412] active:scale-[0.99] tabular-nums"
          >
            Add Item · {formatPaiseInr(lineTotal)}
          </button>
        </div>
      </div>
    </div>
  );
};
