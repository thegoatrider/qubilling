import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Plus,
  Search,
  Trash2,
  Upload,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { usePosStore } from '../store/posStore';
import { formatPaiseInr, type Station } from '../lib/pricing-tax-engine';
import type { MenuItem } from '../data/seed';

interface AdminMenuManagerProps {
  onNotify: (msg: string) => void;
}

interface DraftModifier {
  name: string;
  priceRupees: string;
}

const DEMO_MENU_CSV = [
  'Name,Price,Station,Diet,Description,HalfPrice',
  'Smoked Paneer Tikka,320,food,veg,"Char-grilled malai paneer with mint chutney",190',
  'Chicken Biryani,360,food,non-veg,"Slow-cooked dum biryani with raita",220',
  'Cold Coffee,180,beverage,veg,"Blended espresso with chilled milk",',
  'Warm Brownie,210,dessert,veg,"Belgian dark chocolate brownie",',
].join('\n');

function splitCsvRow(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function parseCsvLines(raw: string): Array<Omit<MenuItem, 'id'>> {
  const cleaned = raw.replace(/^\uFEFF/, '');
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const items: Array<Omit<MenuItem, 'id'>> = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const parts = splitCsvRow(lines[idx]);
    if (parts.length < 2) continue;

    const name = parts[0];
    const priceStr = parts[1].replace(/[^0-9.]/g, '');
    const priceNum = priceStr ? parseFloat(priceStr) : NaN;

    // Skip header row (e.g. "Name,Price,..." or "Item Name,Price,...")
    if (
      idx === 0 &&
      (/^(item\s*)?name$/i.test(name) || !Number.isFinite(priceNum))
    ) {
      continue;
    }

    if (!name || !Number.isFinite(priceNum) || priceNum < 0) continue;

    const rawStation = (parts[2] || 'food').toLowerCase();
    const station: Station =
      rawStation.startsWith('bev') || rawStation === 'drink' || rawStation === 'drinks'
        ? 'beverage'
        : rawStation.startsWith('des') || rawStation === 'sweet'
        ? 'dessert'
        : 'food';

    const rawVeg = (parts[3] || 'veg').toLowerCase();
    const isVeg = !(
      rawVeg === 'non-veg' ||
      rawVeg === 'nonveg' ||
      rawVeg === 'non veg' ||
      rawVeg === 'false' ||
      rawVeg === 'nv'
    );

    const description = (parts[4] || '').trim();
    const rawHalf = (parts[5] || '').replace(/[^0-9.]/g, '');
    const halfNum = rawHalf ? parseFloat(rawHalf) : NaN;
    const hasHalf = Number.isFinite(halfNum) && halfNum >= 0;

    items.push({
      name,
      description: description || `${station.charAt(0).toUpperCase() + station.slice(1)} item`,
      pricePaise: Math.round(priceNum * 100),
      hasHalf,
      halfPricePaise: hasHalf ? Math.round(halfNum * 100) : undefined,
      station,
      isVeg,
    });
  }

  return items;
}

export const AdminMenuManager: React.FC<AdminMenuManagerProps> = ({ onNotify }) => {
  const {
    state,
    addMenuItem,
    setMenuItemGuestAvailability,
    deleteMenuItem,
    clearMenu,
    loadMenuItems,
  } = usePosStore();

  const [panel, setPanel] = useState<'none' | 'add' | 'bulk'>('none');
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  // Filter state
  const [stationFilter, setStationFilter] = useState<'all' | Station>('all');
  const [search, setSearch] = useState('');

  // Add item form state
  const [itemName, setItemName] = useState('');
  const [itemPriceRupees, setItemPriceRupees] = useState('');
  const [itemHasHalf, setItemHasHalf] = useState(false);
  const [itemHalfPriceRupees, setItemHalfPriceRupees] = useState('');
  const [itemStation, setItemStation] = useState<Station>('food');
  const [itemIsVeg, setItemIsVeg] = useState(true);
  const [itemDesc, setItemDesc] = useState('');
  const [draftMods, setDraftMods] = useState<DraftModifier[]>([]);

  // Bulk import state
  const [csvText, setCsvText] = useState('');
  const [bulkError, setBulkError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filteredMenu = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.menu.filter((item) => {
      if (stationFilter !== 'all' && item.station !== stationFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [state.menu, stationFilter, search]);

  const handleAddSingleItem = (e: React.FormEvent) => {
    e.preventDefault();
    const priceNum = parseFloat(itemPriceRupees);
    if (!itemName.trim() || !Number.isFinite(priceNum) || priceNum < 0) return;

    const halfPriceNum = parseFloat(itemHalfPriceRupees);
    if (itemHasHalf && (!Number.isFinite(halfPriceNum) || halfPriceNum < 0)) return;

    const validMods = draftMods
      .filter((m) => m.name.trim().length > 0)
      .map((m, idx) => ({
        id: `mod_${Date.now()}_${idx}`,
        name: m.name.trim(),
        pricePaise: Math.round((parseFloat(m.priceRupees) || 0) * 100),
      }));

    addMenuItem({
      name: itemName.trim(),
      description: itemDesc.trim() || `${itemStation} item`,
      pricePaise: Math.round(priceNum * 100),
      hasHalf: itemHasHalf,
      halfPricePaise: itemHasHalf ? Math.round(halfPriceNum * 100) : undefined,
      station: itemStation,
      isVeg: itemIsVeg,
      modifiers: validMods.length > 0 ? validMods : undefined,
    });

    onNotify(`Added "${itemName.trim()}" to live menu`);
    setItemName('');
    setItemPriceRupees('');
    setItemHasHalf(false);
    setItemHalfPriceRupees('');
    setItemDesc('');
    setDraftMods([]);
  };

  const handleBulkImport = (mode: 'append' | 'replace') => {
    const parsed = parseCsvLines(csvText);
    if (parsed.length === 0) {
      setBulkError(
        'No valid items found. Use format: Name, Price, Station (food/beverage/dessert), veg/non-veg'
      );
      return;
    }
    setBulkError('');
    const count = loadMenuItems(parsed, mode);
    onNotify(
      mode === 'replace'
        ? `Replaced menu with ${count} imported items`
        : `Added ${count} imported items to menu`
    );
    setPanel('none');
  };

  const parsedCsvPreview = useMemo(() => parseCsvLines(csvText), [csvText]);

  const handleCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      setCsvText(content);
      setBulkError('');
      const count = parseCsvLines(content).length;
      if (count > 0) {
        onNotify(`Loaded ${count} items from "${file.name}" — choose Append or Replace`);
      } else {
        setBulkError(
          `Could not find valid menu items in "${file.name}". Expected columns: Name, Price, Station, Diet, Description, HalfPrice`
        );
      }
    };
    reader.onerror = () => {
      setBulkError(`Failed to read "${file.name}". Please try pasting the CSV text instead.`);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([DEMO_MENU_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'menu-template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify('Downloaded menu-template.csv');
  };

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
      {/* Header & Top Actions */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
            <UtensilsCrossed className="h-5 w-5" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-zinc-900">Menu Management</h2>
              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-700 tabular-nums">
                {state.menu.length} items live
              </span>
            </div>
            <p className="text-xs text-stone-500">
              Add new items, upload/paste CSV menus, delete items, or clear the entire menu
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPanel((p) => (p === 'add' ? 'none' : 'add'))}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition ${
              panel === 'add'
                ? 'bg-[#C2410C] text-white shadow-xs'
                : 'bg-[#C2410C] text-white hover:bg-[#9A3412]'
            }`}
          >
            <Plus className="h-4 w-4" />
            Add Item
          </button>

          <button
            type="button"
            onClick={() => setPanel((p) => (p === 'bulk' ? 'none' : 'bulk'))}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition ${
              panel === 'bulk'
                ? 'border-zinc-900 bg-zinc-900 text-white'
                : 'border-stone-200 bg-white text-zinc-800 hover:border-stone-300 hover:bg-stone-50'
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            Load / Paste CSV
          </button>

          {confirmClearAll ? (
            <div className="flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 p-1">
              <button
                type="button"
                onClick={() => {
                  clearMenu();
                  setConfirmClearAll(false);
                  onNotify('Cleared all menu items');
                }}
                className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-red-700"
              >
                Confirm Delete All
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="rounded-lg p-1 text-red-700 hover:bg-red-100"
                aria-label="Cancel clear menu"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={state.menu.length === 0}
              onClick={() => setConfirmClearAll(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-red-200 bg-red-50/70 px-3 text-xs font-semibold text-red-700 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete All Menu
            </button>
          )}
        </div>
      </div>

      {/* PANEL A: Add Single Menu Item + Modifiers */}
      {panel === 'add' && (
        <form
          onSubmit={handleAddSingleItem}
          className="mb-5 space-y-3.5 rounded-2xl border border-orange-200 bg-orange-50/40 p-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold tracking-wider text-[#C2410C] uppercase">
              Add New Menu Item
            </h3>
            <button
              type="button"
              onClick={() => setPanel('none')}
              className="text-stone-400 hover:text-zinc-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="sm:col-span-5">
              <label className="mb-1 block text-xs font-semibold text-stone-600">
                Item Name *
              </label>
              <input
                type="text"
                required
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                placeholder="e.g. Artisanal Paneer Tikka"
                className="h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm font-semibold text-zinc-900 outline-none focus:border-[#C2410C]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-stone-600">
                Price (₹) *
              </label>
              <input
                type="number"
                required
                min="0"
                step="1"
                value={itemPriceRupees}
                onChange={(e) => setItemPriceRupees(e.target.value)}
                placeholder="280"
                className="h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm font-bold tabular-nums outline-none focus:border-[#C2410C]"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="mb-1 block text-xs font-semibold text-stone-600">
                Station
              </label>
              <select
                value={itemStation}
                onChange={(e) => setItemStation(e.target.value as Station)}
                className="h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm font-semibold text-zinc-900 outline-none focus:border-[#C2410C]"
              >
                <option value="food">Food</option>
                <option value="beverage">Beverage</option>
                <option value="dessert">Dessert</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-stone-600">
                Diet
              </label>
              <div className="grid h-10 grid-cols-2 rounded-xl border border-stone-200 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => setItemIsVeg(true)}
                  className={`rounded-lg text-xs font-bold transition ${
                    itemIsVeg ? 'bg-emerald-600 text-white' : 'text-stone-500'
                  }`}
                >
                  Veg
                </button>
                <button
                  type="button"
                  onClick={() => setItemIsVeg(false)}
                  className={`rounded-lg text-xs font-bold transition ${
                    !itemIsVeg ? 'bg-red-600 text-white' : 'text-stone-500'
                  }`}
                >
                  Non-V
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 rounded-xl border border-stone-200 bg-white px-3.5 py-2.5">
            <label className="flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-zinc-800">
              <input
                type="checkbox"
                checked={itemHasHalf}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setItemHasHalf(checked);
                  if (checked && !itemHalfPriceRupees && itemPriceRupees) {
                    const full = parseFloat(itemPriceRupees);
                    if (Number.isFinite(full) && full > 0) {
                      setItemHalfPriceRupees(String(Math.round(full * 0.6)));
                    }
                  }
                }}
                className="h-4 w-4 rounded border-stone-300 text-[#C2410C] accent-[#C2410C]"
              />
              Available in Half portion
            </label>

            {itemHasHalf && (
              <div className="flex items-center gap-2">
                <label className="text-xs font-semibold text-stone-600">
                  Half Price (₹) *
                </label>
                <input
                  type="number"
                  required={itemHasHalf}
                  min="0"
                  step="1"
                  value={itemHalfPriceRupees}
                  onChange={(e) => setItemHalfPriceRupees(e.target.value)}
                  placeholder="160"
                  className="h-9 w-28 rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 text-sm font-bold tabular-nums outline-none focus:border-[#C2410C] focus:bg-white"
                />
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-600">
              Short Description (Optional)
            </label>
            <input
              type="text"
              value={itemDesc}
              onChange={(e) => setItemDesc(e.target.value)}
              placeholder="e.g. Char-grilled cottage cheese with house mint dip"
              className="h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm text-zinc-900 outline-none focus:border-[#C2410C]"
            />
          </div>

          {/* Optional Priced Modifiers */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-stone-600">
                Priced Add-ons / Modifiers (Optional)
              </span>
              <button
                type="button"
                onClick={() =>
                  setDraftMods((prev) => [...prev, { name: '', priceRupees: '40' }])
                }
                className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-[#C2410C] ring-1 ring-orange-200 hover:bg-orange-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Modifier
              </button>
            </div>

            {draftMods.length > 0 && (
              <div className="space-y-2">
                {draftMods.map((mod, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={mod.name}
                      onChange={(e) =>
                        setDraftMods((prev) =>
                          prev.map((m, i) =>
                            i === idx ? { ...m, name: e.target.value } : m
                          )
                        )
                      }
                      placeholder="e.g. Extra Cheese"
                      className="h-9 flex-1 rounded-lg border border-stone-200 bg-white px-3 text-xs font-semibold outline-none focus:border-[#C2410C]"
                    />
                    <div className="relative w-24">
                      <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs font-bold text-stone-400">
                        +₹
                      </span>
                      <input
                        type="number"
                        min="0"
                        value={mod.priceRupees}
                        onChange={(e) =>
                          setDraftMods((prev) =>
                            prev.map((m, i) =>
                              i === idx ? { ...m, priceRupees: e.target.value } : m
                            )
                          )
                        }
                        className="h-9 w-full rounded-lg border border-stone-200 bg-white pr-2 pl-7 text-xs font-bold tabular-nums outline-none focus:border-[#C2410C]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftMods((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-stone-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setPanel('none')}
              className="min-h-[40px] rounded-xl border border-stone-200 bg-white px-4 text-xs font-semibold text-stone-600 hover:bg-stone-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#C2410C] px-5 text-xs font-bold text-white shadow-xs hover:bg-[#9A3412]"
            >
              <Check className="h-4 w-4" />
              Save Item to Menu
            </button>
          </div>
        </form>
      )}

      {/* PANEL B: Bulk Load / Upload CSV */}
      {panel === 'bulk' && (
        <div className="mb-5 space-y-3 rounded-2xl border border-stone-200 bg-stone-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-extrabold tracking-wider text-zinc-800 uppercase">
                Bulk Menu Loader (CSV Upload or Paste)
              </h3>
              <p className="mt-0.5 text-xs text-stone-500">
                Format per line:{' '}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono-receipt text-[11px]">
                  Name, Price(₹), Station(food|beverage|dessert), veg|non-veg, Description, HalfPrice(optional)
                </code>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 text-xs font-semibold text-stone-700 hover:bg-stone-100"
              >
                <Download className="h-3.5 w-3.5" />
                Template
              </button>
              <button
                type="button"
                onClick={() => {
                  setCsvText(DEMO_MENU_CSV);
                  setBulkError('');
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 text-xs font-semibold text-stone-700 hover:bg-stone-100"
              >
                Fill Demo CSV
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.txt,text/csv,text/plain,application/csv,application/vnd.ms-excel"
                onChange={handleCsvFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-zinc-900 px-3 text-xs font-bold text-white hover:bg-zinc-800"
              >
                <Upload className="h-3.5 w-3.5" />
                Choose CSV File
              </button>
            </div>
          </div>

          <textarea
            rows={5}
            value={csvText}
            onChange={(e) => {
              setCsvText(e.target.value);
              setBulkError('');
            }}
            className="w-full rounded-xl border border-stone-200 bg-white p-3 font-mono-receipt text-xs text-zinc-900 outline-none focus:border-[#C2410C]"
            placeholder="Paneer Tikka, 320, food, veg, Char-grilled cottage cheese, 190"
          />

          {csvText.trim().length > 0 && !bulkError && (
            <p
              className={`text-xs font-semibold ${
                parsedCsvPreview.length > 0 ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {parsedCsvPreview.length > 0
                ? `${parsedCsvPreview.length} valid menu item${parsedCsvPreview.length === 1 ? '' : 's'} detected — ready to import`
                : 'No valid items detected yet. Check format: Name, Price, Station, Diet'}
            </p>
          )}

          {bulkError && <p className="text-xs font-semibold text-red-600">{bulkError}</p>}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setPanel('none')}
              className="min-h-[38px] rounded-xl border border-stone-200 bg-white px-3.5 text-xs font-semibold text-stone-600 hover:bg-stone-100"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => handleBulkImport('append')}
              className="min-h-[38px] rounded-xl border border-zinc-900 bg-white px-4 text-xs font-bold text-zinc-900 hover:bg-stone-100"
            >
              Append to Current Menu
            </button>
            <button
              type="button"
              onClick={() => handleBulkImport('replace')}
              className="min-h-[38px] rounded-xl bg-[#C2410C] px-4 text-xs font-bold text-white shadow-xs hover:bg-[#9A3412]"
            >
              Replace Entire Menu
            </button>
          </div>
        </div>
      )}

      {/* Filter Bar for Current Menu */}
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {(['all', 'food', 'beverage', 'dessert'] as const).map((st) => {
            const count =
              st === 'all'
                ? state.menu.length
                : state.menu.filter((i) => i.station === st).length;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStationFilter(st)}
                className={`min-h-[34px] shrink-0 rounded-lg px-3 text-xs font-bold capitalize transition ${
                  stationFilter === st
                    ? 'bg-zinc-900 text-white'
                    : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                }`}
              >
                {st} ({count})
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-56">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter menu items..."
            className="h-9 w-full rounded-lg border border-stone-200 bg-stone-50/50 pr-3 pl-8 text-xs outline-none focus:border-[#C2410C] focus:bg-white"
          />
        </div>
      </div>

      {/* Live Menu Items List */}
      {filteredMenu.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50/70 px-4 py-10 text-center">
          <p className="text-sm font-bold text-stone-600">
            {state.menu.length === 0 ? 'Menu is currently empty' : 'No matching items'}
          </p>
          <p className="mt-1 text-xs text-stone-500">
            {state.menu.length === 0
              ? 'Click "Add Item", "Load / Paste CSV", or "Default 20" above to populate the POS & Guest menu.'
              : 'Try a different filter or search term.'}
          </p>
        </div>
      ) : (
        <div className="thin-scroll max-h-[420px] divide-y divide-stone-100 overflow-y-auto rounded-xl border border-stone-200">
          {filteredMenu.map((item) => (
            <div
              key={item.id}
              className="flex flex-col gap-2.5 bg-white px-3.5 py-3 transition hover:bg-stone-50/80 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:py-2.5"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <span
                  className={`mt-1 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-xs border ${
                    item.isVeg ? 'border-emerald-600' : 'border-red-600'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      item.isVeg ? 'bg-emerald-600' : 'bg-red-600'
                    }`}
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <span className="text-sm font-bold leading-snug text-zinc-900 sm:truncate">
                      {item.name}
                    </span>
                    <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-bold text-stone-600 capitalize">
                      {item.station}
                    </span>
                    {item.modifiers && item.modifiers.length > 0 && (
                      <span className="rounded bg-orange-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#C2410C]">
                        {item.modifiers.length} add-on{item.modifiers.length > 1 ? 's' : ''}
                      </span>
                    )}
                    {item.guestAvailable === false && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                        Hidden from Guest QR
                      </span>
                    )}
                  </div>
                  {item.description && (
                    <p className="mt-0.5 line-clamp-2 text-xs text-stone-500 sm:truncate">
                      {item.description}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 sm:shrink-0 sm:justify-end sm:gap-2.5">
                <label
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-bold transition select-none ${
                    item.guestAvailable === false
                      ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                  }`}
                  title="Toggle visibility on Guest QR menu only (always visible on POS & Kitchen)"
                >
                  <input
                    type="checkbox"
                    checked={item.guestAvailable === false}
                    onChange={(e) => {
                      const makeUnavailable = e.target.checked;
                      setMenuItemGuestAvailability(item.id, !makeUnavailable);
                      onNotify(
                        makeUnavailable
                          ? `"${item.name}" marked unavailable on Guest QR menu`
                          : `"${item.name}" is now available on Guest QR menu`
                      );
                    }}
                    className="h-3.5 w-3.5 accent-amber-600"
                  />
                  <span>{item.guestAvailable === false ? 'QR Unavailable' : 'Mark Unavailable'}</span>
                </label>

                <div className="flex items-center gap-2.5">
                  <div className="text-right tabular-nums">
                    <span className="text-sm font-extrabold text-zinc-900">
                      {formatPaiseInr(item.pricePaise, true)}
                    </span>
                    {item.hasHalf && item.halfPricePaise != null && (
                      <p className="text-[11px] font-semibold text-[#C2410C]">
                        Half {formatPaiseInr(item.halfPricePaise, true)}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      deleteMenuItem(item.id);
                      onNotify(`Deleted "${item.name}"`);
                    }}
                    title={`Delete ${item.name}`}
                    aria-label={`Delete ${item.name}`}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-stone-200 text-stone-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
