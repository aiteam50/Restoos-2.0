import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { saveItemAction } from '../../../../actions';
import { Flash } from '@/components/Flash';
import { RecipeEditor } from '@/components/RecipeEditor';
import { portionsLeft } from '@/lib/stock';

export default async function EditItem({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  await requireAccess('menu');
  const { id } = await params;
  const isNew = id === 'new';
  const item = isNew
    ? { id: '', name: '', description: '', price: '', is_veg: 1, prep_time_min: 10, station: 'main', available: 1, category_id: undefined }
    : (db().prepare('SELECT * FROM menu_items WHERE id = ? AND active = 1').get(Number(id)) as any);
  if (!item) notFound();
  const cats = db().prepare('SELECT * FROM categories ORDER BY sort, id').all() as any[];
  const groups = db().prepare('SELECT * FROM addon_groups ORDER BY id').all() as any[];
  const linked = new Set(isNew ? [] : (db().prepare('SELECT group_id FROM item_addon_groups WHERE item_id = ?').all(Number(id)) as any[]).map((r) => r.group_id));
  const stations = [...new Set(['main', 'tandoor', 'fryer', 'beverage', 'dessert', ...(db().prepare('SELECT DISTINCT station FROM menu_items').all() as any[]).map((r) => r.station)])];
  const cur = getConfig().restaurant.currency;

  return (
    <div className="max-w-xl">
      <Link href="/menu" className="text-sm text-stone-600 hover:underline">← Menu</Link>
      <h1 className="mt-1 mb-4">{isNew ? 'Add menu item' : `Edit ${item.name}`}</h1>
      <Flash sp={await searchParams} />
      <form action={saveItemAction} className="card p-5 space-y-4">
        <input type="hidden" name="id" value={isNew ? 'new' : item.id} />
        <div><label className="label">Name *</label><input name="name" defaultValue={item.name} className="input" required /></div>
        <div><label className="label">Description</label><input name="description" defaultValue={item.description} className="input" /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label">Category *</label>
            <select name="category_id" defaultValue={item.category_id} className="input">{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <div><label className="label">Price ({cur}) *</label><input name="price" type="number" min="1" step="0.5" defaultValue={item.price} className="input" required /></div>
          <div><label className="label">Prep time (minutes) *</label><input name="prep_time_min" type="number" min="1" max="180" defaultValue={item.prep_time_min} className="input" required />
            <p className="text-[11px] text-stone-500 mt-1">Used by the kitchen display, and later to time KOTs.</p></div>
          <div><label className="label">Kitchen station</label>
            <input name="station" list="stations" defaultValue={item.station} className="input" />
            <datalist id="stations">{stations.map((s) => <option key={s} value={s} />)}</datalist></div>
        </div>
        <div className="flex gap-6 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" name="is_veg" defaultChecked={!!item.is_veg} className="accent-emerald-600" /> Vegetarian</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="available" defaultChecked={!!item.available} className="accent-brand" /> Available to order</label>
        </div>
        <fieldset>
          <legend className="label">Add-on groups</legend>
          {groups.length === 0 ? <p className="text-sm text-stone-500">No add-on groups yet. Create one on the Menu page.</p> : (
            <div className="grid grid-cols-2 gap-1">
              {groups.map((g) => <label key={g.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="groups" value={g.id} defaultChecked={linked.has(g.id)} className="accent-brand" />{g.name}</label>)}
            </div>
          )}
        </fieldset>
        {!isNew && item.auto_off ? <p className="text-xs text-amber-800 bg-amber-50 rounded px-2 py-1">Switched off automatically: not enough stock for one portion. It comes back on by itself after a stock-in.</p> : null}
        <div className="flex gap-2 pt-2"><button className="btn-primary">Save item</button><Link href="/menu" className="btn">Cancel</Link></div>
      </form>
      {!isNew && (
        <div className="mt-5">
          <RecipeEditor kind="item" id={item.id} portions={portionsLeft(db()).get(item.id) ?? null}
            rows={db().prepare('SELECT ingredient_id, qty FROM recipes WHERE item_id = ? ORDER BY rowid').all(item.id) as any[]}
            ingredients={db().prepare('SELECT id, name, unit, stock FROM ingredients ORDER BY name').all() as any[]} />
        </div>
      )}
    </div>
  );
}
