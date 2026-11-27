'use client';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { computeBill, formatMoney, type OrderType } from '@/lib/billing';
import type { MenuCategory, MenuItem } from '@/lib/menu';
import { VegDot } from './Badges';

type Line = { key: string; item: MenuItem; qty: number; addonIds: number[] };
type Input = {
  type: OrderType; source: 'online' | 'pos' | 'phone'; customer_name: string; phone: string; address?: string; table_no?: string; notes?: string;
  items: { item_id: number; qty: number; addon_ids?: number[] }[];
};
type Props = {
  menu: MenuCategory[];
  mode: 'customer' | 'staff';
  currency: string;
  taxPercent: number;
  packagingCharge: number;
  submit: (input: Input) => Promise<{ code?: string; id?: number; error?: string }>;
};

export function OrderBuilder({ menu, mode, currency, taxPercent, packagingCharge, submit }: Props) {
  const router = useRouter();
  const [cat, setCat] = useState(menu[0]?.id);
  const [search, setSearch] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [picker, setPicker] = useState<{ item: MenuItem; chosen: number[] } | null>(null);
  const [type, setType] = useState<OrderType>(mode === 'customer' ? 'delivery' : 'dine_in');
  const [source, setSource] = useState<'pos' | 'phone'>('pos');
  const [form, setForm] = useState({ customer_name: '', phone: '', address: '', table_no: '', notes: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showCart, setShowCart] = useState(false);

  const allAddons = useMemo(() => {
    const m = new Map<number, { name: string; price: number }>();
    for (const c of menu) for (const i of c.items) for (const g of i.groups) for (const a of g.addons) m.set(a.id, a);
    return m;
  }, [menu]);
  const lineTotal = (l: Line) => (l.item.price + l.addonIds.reduce((t, a) => t + (allAddons.get(a)?.price ?? 0), 0)) * l.qty;
  const bill = computeBill({ lineTotals: lines.map(lineTotal), orderType: type, taxPercent, packagingCharge });
  const count = lines.reduce((t, l) => t + l.qty, 0);

  const addLine = (item: MenuItem, addonIds: number[]) => {
    const key = `${item.id}:${[...addonIds].sort((a, b) => a - b).join(',')}`;
    setLines((ls) => ls.some((l) => l.key === key) ? ls.map((l) => (l.key === key ? { ...l, qty: l.qty + 1 } : l)) : [...ls, { key, item, qty: 1, addonIds }]);
  };
  const changeQty = (key: string, d: number) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, qty: l.qty + d } : l)).filter((l) => l.qty > 0));
  const onAdd = (item: MenuItem) => (item.groups.length ? setPicker({ item, chosen: [] }) : addLine(item, []));

  const visible = search.trim()
    ? menu.flatMap((c) => c.items).filter((i) => i.name.toLowerCase().includes(search.trim().toLowerCase()))
    : menu.find((c) => c.id === cat)?.items ?? [];

  async function place() {
    setError(null);
    if (!lines.length) return setError('Add at least one item.');
    setBusy(true);
    const res = await submit({
      type, source: mode === 'customer' ? 'online' : source, ...form,
      items: lines.map((l) => ({ item_id: l.item.id, qty: l.qty, addon_ids: l.addonIds })),
    });
    setBusy(false);
    if (res.error) return setError(res.error);
    if (res.code) router.push(`/track/${res.code}`);
    else if (res.id) router.push(`/orders/${res.id}?ok=${encodeURIComponent('Order created and sent to the kitchen.')}`);
  }

  const types: OrderType[] = mode === 'customer' ? ['delivery', 'takeaway'] : ['dine_in', 'takeaway', 'delivery'];
  const typeLabel: Record<OrderType, string> = { dine_in: 'Dine-in', takeaway: 'Takeaway', delivery: 'Delivery' };
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  const cart = (
    <div className="card p-4 lg:sticky lg:top-4">
      <h2 className="mb-3">Your order {count > 0 && <span className="text-stone-500 font-normal">({count})</span>}</h2>
      {lines.length === 0 ? <p className="text-sm text-stone-500">Nothing added yet.</p> : (
        <ul className="divide-y divide-stone-100 text-sm">
          {lines.map((l) => (
            <li key={l.key} className="py-2 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium">{l.item.name}</p>
                {l.addonIds.length > 0 && <p className="text-xs text-stone-500">+ {l.addonIds.map((a) => allAddons.get(a)?.name).join(', ')}</p>}
                <p className="text-xs text-stone-500">{formatMoney(lineTotal(l), currency)}</p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button type="button" aria-label="Decrease" className="btn btn-sm w-7" onClick={() => changeQty(l.key, -1)}>−</button>
                <span className="w-6 text-center">{l.qty}</span>
                <button type="button" aria-label="Increase" className="btn btn-sm w-7" onClick={() => changeQty(l.key, 1)}>+</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 space-y-3">
        <div className="grid grid-cols-3 gap-1">
          {types.map((t) => (
            <button key={t} type="button" onClick={() => setType(t)} className={`rounded-lg border py-1.5 text-sm ${type === t ? 'bg-stone-900 text-white border-stone-900' : 'border-stone-300 bg-white'}`}>{typeLabel[t]}</button>
          ))}
        </div>
        {mode === 'staff' && (
          <div className="flex gap-3 text-sm">
            {(['pos', 'phone'] as const).map((s) => (
              <label key={s} className="flex items-center gap-1"><input type="radio" className="accent-brand" checked={source === s} onChange={() => setSource(s)} />{s === 'pos' ? 'Walk-in / counter' : 'Phone order'}</label>
            ))}
          </div>
        )}
        {mode === 'staff' && type === 'dine_in' && <div><label className="label">Table no.</label><input className="input" value={form.table_no} onChange={set('table_no')} /></div>}
        <div className="grid grid-cols-2 gap-2">
          <div><label className="label">Name{mode === 'customer' && ' *'}</label><input className="input" value={form.customer_name} onChange={set('customer_name')} /></div>
          <div><label className="label">Phone{type === 'delivery' && ' *'}</label><input className="input" inputMode="tel" value={form.phone} onChange={set('phone')} /></div>
        </div>
        {type === 'delivery' && <div><label className="label">Delivery address *</label><textarea className="input" rows={2} value={form.address} onChange={set('address')} /></div>}
        <div><label className="label">Notes for the kitchen</label><input className="input" placeholder="e.g. less spicy" value={form.notes} onChange={set('notes')} /></div>
      </div>
      <div className="mt-4 text-sm space-y-1 border-t border-stone-200 pt-3">
        <div className="flex justify-between"><span className="text-stone-600">Subtotal</span><span>{formatMoney(bill.subtotal, currency)}</span></div>
        <div className="flex justify-between"><span className="text-stone-600">GST ({taxPercent}%)</span><span>{formatMoney(bill.tax, currency)}</span></div>
        {bill.packaging > 0 && <div className="flex justify-between"><span className="text-stone-600">Packaging</span><span>{formatMoney(bill.packaging, currency)}</span></div>}
        <div className="flex justify-between font-bold text-base"><span>Total</span><span>{formatMoney(bill.total, currency)}</span></div>
      </div>
      {error && <p className="mt-3 text-sm text-red-700 bg-red-50 rounded px-2 py-1">{error}</p>}
      <button type="button" disabled={busy || !lines.length} onClick={place} className="btn-primary w-full py-2.5 mt-3">
        {busy ? 'Placing…' : mode === 'customer' ? 'Place order' : 'Create order & send to kitchen'}
      </button>
      {mode === 'customer' && <p className="text-xs text-stone-500 mt-2 text-center">Pay on delivery or at pickup (cash / UPI / card).</p>}
    </div>
  );

  return (
    <div className="grid lg:grid-cols-[1fr_360px] gap-5">
      <div>
        <input className="input mb-3" placeholder="Search dishes…" value={search} onChange={(e) => setSearch(e.target.value)} />
        {!search && (
          <div className="flex gap-2 overflow-x-auto pb-2 mb-2">
            {menu.map((c) => (
              <button key={c.id} type="button" onClick={() => setCat(c.id)} className={`whitespace-nowrap rounded-full px-3 py-1 text-sm border ${cat === c.id ? 'bg-brand text-white border-brand' : 'bg-white border-stone-300'}`}>{c.name}</button>
            ))}
          </div>
        )}
        <div className="grid sm:grid-cols-2 gap-3">
          {visible.map((i) => (
            <div key={i.id} className={`card p-3 flex justify-between gap-3 ${!i.available ? 'opacity-50' : ''}`}>
              <div className="min-w-0">
                <p className="font-medium flex items-center gap-1.5"><VegDot veg={i.is_veg} />{i.name}</p>
                <p className="text-xs text-stone-500 mt-0.5">{i.description}</p>
                <p className="text-sm font-semibold mt-1">{formatMoney(i.price, currency)}{i.groups.length > 0 && <span className="text-xs font-normal text-stone-500"> · customisable</span>}</p>
              </div>
              <div className="shrink-0 self-center">
                {i.available ? <button type="button" className="btn-primary btn-sm px-3" onClick={() => onAdd(i)}>Add</button> : <span className="text-xs text-stone-500">Sold out</span>}
              </div>
            </div>
          ))}
          {visible.length === 0 && <p className="text-sm text-stone-500">No dishes found.</p>}
        </div>
      </div>
      <div className="hidden lg:block">{cart}</div>
      {/* Mobile cart */}
      <div className="lg:hidden">
        {showCart ? cart : null}
        {count > 0 && !showCart && (
          <button type="button" onClick={() => setShowCart(true)} className="fixed bottom-4 left-4 right-4 btn-primary py-3 text-base shadow-lg">View order · {count} items · {formatMoney(bill.total, currency)}</button>
        )}
      </div>

      {picker && (
        <div className="fixed inset-0 bg-black/40 flex items-end sm:items-center justify-center z-50 p-3" onClick={() => setPicker(null)}>
          <div className="card w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
            <h2>{picker.item.name}</h2>
            <p className="text-sm text-stone-500">{formatMoney(picker.item.price, currency)}</p>
            {picker.item.groups.map((g) => {
              const chosenHere = picker.chosen.filter((a) => g.addons.some((x) => x.id === a));
              return (
                <fieldset key={g.id} className="mt-4">
                  <legend className="text-sm font-medium">{g.name} <span className="text-xs text-stone-500">(choose up to {g.max_select})</span></legend>
                  <div className="mt-1 space-y-1">
                    {g.addons.map((a) => {
                      const on = picker.chosen.includes(a.id);
                      const blocked = !on && chosenHere.length >= g.max_select && g.max_select > 1;
                      return (
                        <label key={a.id} className={`flex justify-between items-center text-sm border rounded-lg px-3 py-1.5 ${on ? 'border-brand bg-brand-light' : 'border-stone-200'} ${blocked ? 'opacity-50' : 'cursor-pointer'}`}>
                          <span className="flex items-center gap-2">
                            <input type={g.max_select === 1 ? 'radio' : 'checkbox'} className="accent-brand" checked={on} disabled={blocked}
                              onChange={() => setPicker((p) => {
                                if (!p) return p;
                                let next = p.chosen.filter((x) => x !== a.id);
                                if (!on) next = g.max_select === 1 ? [...next.filter((x) => !g.addons.some((y) => y.id === x)), a.id] : [...next, a.id];
                                return { ...p, chosen: next };
                              })} />
                            {a.name}
                          </span>
                          <span className="text-stone-500">{a.price ? `+${formatMoney(a.price, currency)}` : 'Free'}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              );
            })}
            <div className="flex gap-2 mt-5">
              <button type="button" className="btn flex-1" onClick={() => setPicker(null)}>Cancel</button>
              <button type="button" className="btn-primary flex-1" onClick={() => { addLine(picker.item, picker.chosen); setPicker(null); }}>
                Add · {formatMoney(picker.item.price + picker.chosen.reduce((t, a) => t + (allAddons.get(a)?.price ?? 0), 0), currency)}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
