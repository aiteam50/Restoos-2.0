import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { formatMoney } from '@/lib/billing';
import {
  addAddonAction, deleteAddonAction, deleteAddonGroupAction, deleteCategoryAction, removeItemAction,
  saveAddonGroupAction, saveCategoryAction, toggleAddonAction, toggleItemAction,
} from '../../actions';
import { Flash } from '@/components/Flash';
import { VegDot } from '@/components/Badges';
import { ConfirmButton } from '@/components/ConfirmButton';
import { portionsLeft } from '@/lib/stock';

export default async function MenuAdmin({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requireAccess('menu');
  const cur = getConfig().restaurant.currency;
  const cats = db().prepare('SELECT * FROM categories ORDER BY sort, id').all() as any[];
  const items = db().prepare('SELECT * FROM menu_items WHERE active = 1 ORDER BY category_id, id').all() as any[];
  const groups = db().prepare('SELECT * FROM addon_groups ORDER BY id').all() as any[];
  const addons = db().prepare('SELECT * FROM addons ORDER BY id').all() as any[];
  const links = db().prepare('SELECT ig.item_id, g.name FROM item_addon_groups ig JOIN addon_groups g ON g.id = ig.group_id').all() as any[];
  const portions = portionsLeft(db());
  const withRecipe = new Set((db().prepare('SELECT DISTINCT item_id FROM recipes').all() as any[]).map((r) => r.item_id));
  const addonRecipe = new Set((db().prepare('SELECT DISTINCT addon_id FROM addon_recipes').all() as any[]).map((r) => r.addon_id));
  const usage = new Map<number, number>();
  for (const l of db().prepare('SELECT group_id, COUNT(*) n FROM item_addon_groups GROUP BY group_id').all() as any[]) usage.set(l.group_id, l.n);

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h1>Menu</h1>
        <div className="flex gap-2"><Link href="/order" target="_blank" className="btn">View customer menu ↗</Link><Link href="/menu/item/new" className="btn-primary">+ Add item</Link></div>
      </div>
      <Flash sp={await searchParams} />

      <div className="grid xl:grid-cols-[1fr_320px] gap-5">
        <div className="space-y-5">
          {cats.map((c) => {
            const list = items.filter((i) => i.category_id === c.id);
            return (
              <div key={c.id} className="card">
                <div className="flex items-center justify-between px-4 py-3 border-b border-stone-200">
                  <h2>{c.name} <span className="text-sm text-stone-400 font-normal">({list.length})</span></h2>
                </div>
                {list.length === 0 ? <p className="px-4 py-3 text-sm text-stone-500">No items yet.</p> : (
                  <div className="overflow-x-auto">
                    <table className="tbl">
                      <thead><tr><th>Item</th><th className="text-right">Price</th><th>Prep</th><th>Station</th><th>Add-ons</th><th className="text-right">Can make</th><th>Available</th><th></th></tr></thead>
                      <tbody>
                        {list.map((i) => (
                          <tr key={i.id} id={`item-${i.id}`} className={i.available ? '' : 'bg-stone-50'}>
                            <td><span className="flex items-center gap-1.5 font-medium"><VegDot veg={i.is_veg} />{i.name}</span><span className="text-xs text-stone-500">{i.description}</span></td>
                            <td className="text-right whitespace-nowrap">{formatMoney(i.price, cur)}</td>
                            <td className="whitespace-nowrap">{i.prep_time_min} min</td>
                            <td className="capitalize">{i.station}</td>
                            <td className="text-xs text-stone-600">{links.filter((l) => l.item_id === i.id).map((l) => l.name).join(', ') || '—'}</td>
                            <td className="text-right text-xs whitespace-nowrap">{withRecipe.has(i.id) ? <span className={(portions.get(i.id) ?? 0) <= 5 ? 'text-red-700 font-semibold' : 'text-stone-600'}>{portions.get(i.id)}</span> : <Link href={`/menu/item/${i.id}#recipe`} className="text-amber-700 underline">add recipe</Link>}</td>
                            <td>
                              <form action={toggleItemAction}>
                                <input type="hidden" name="id" value={i.id} /><input type="hidden" name="back" value={`/menu#item-${i.id}`} />
                                <button className={`pill cursor-pointer ${i.available ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-200 text-stone-600'}`} title="Click to toggle">{i.available ? 'Available' : i.auto_off ? 'Out of stock' : 'Sold out'}</button>
                              </form>
                            </td>
                            <td className="whitespace-nowrap text-right">
                              <Link href={`/menu/item/${i.id}`} className="btn btn-sm">Edit</Link>{' '}
                              <form action={removeItemAction} className="inline"><input type="hidden" name="id" value={i.id} /><ConfirmButton className="btn-danger btn-sm" message={`Remove ${i.name} from the menu?`}>Remove</ConfirmButton></form>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="space-y-5">
          <div className="card p-4">
            <h2 className="mb-3">Categories</h2>
            <ul className="space-y-2">
              {cats.map((c) => (
                <li key={c.id} className="flex gap-1">
                  <form action={saveCategoryAction} className="flex gap-1 flex-1">
                    <input type="hidden" name="id" value={c.id} />
                    <input name="sort" type="number" defaultValue={c.sort} className="input !w-14" title="Display order" />
                    <input name="name" defaultValue={c.name} className="input" />
                    <button className="btn btn-sm">Save</button>
                  </form>
                  <form action={deleteCategoryAction}><input type="hidden" name="id" value={c.id} /><ConfirmButton className="btn-danger btn-sm h-full" message={`Delete category ${c.name}?`}>✕</ConfirmButton></form>
                </li>
              ))}
            </ul>
            <form action={saveCategoryAction} className="flex gap-1 mt-3">
              <input name="name" placeholder="New category" className="input" /><button className="btn-primary btn-sm">Add</button>
            </form>
          </div>

          <div className="card p-4" id="addons">
            <h2 className="mb-1">Add-on groups</h2>
            <p className="text-xs text-stone-500 mb-3">Attach a group to items from the item&apos;s Edit page.</p>
            <div className="space-y-4">
              {groups.map((g) => (
                <div key={g.id} className="border border-stone-200 rounded-lg p-3">
                  <div className="flex items-center justify-between">
                    <p className="font-medium text-sm">{g.name} <span className="text-xs text-stone-500 font-normal">· max {g.max_select} · on {usage.get(g.id) ?? 0} items</span></p>
                    <form action={deleteAddonGroupAction}><input type="hidden" name="id" value={g.id} /><ConfirmButton className="text-xs text-red-700 underline" message={`Delete group ${g.name}?`}>Delete</ConfirmButton></form>
                  </div>
                  <ul className="mt-2 space-y-1">
                    {addons.filter((a) => a.group_id === g.id).map((a) => (
                      <li key={a.id} className="flex items-center justify-between text-sm">
                        <span className={a.available ? '' : 'line-through text-stone-400'}>{a.name} <span className="text-stone-500">{a.price ? `+${formatMoney(a.price, cur)}` : 'free'}</span> <Link href={`/menu/addon/${a.id}`} className="text-[11px] underline text-stone-500">{addonRecipe.has(a.id) ? 'recipe' : '+ recipe'}</Link></span>
                        <span className="flex gap-2">
                          <form action={toggleAddonAction}><input type="hidden" name="id" value={a.id} /><button className="text-xs underline">{a.available ? 'Sold out' : 'Available'}</button></form>
                          <form action={deleteAddonAction}><input type="hidden" name="id" value={a.id} /><button className="text-xs text-red-700 underline">✕</button></form>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <form action={addAddonAction} className="flex gap-1 mt-2">
                    <input type="hidden" name="group_id" value={g.id} />
                    <input name="name" placeholder="Add-on" className="input !py-1 !text-xs" />
                    <input name="price" type="number" min="0" step="1" placeholder={cur} className="input !py-1 !text-xs !w-16" defaultValue={0} />
                    <button className="btn btn-sm">Add</button>
                  </form>
                </div>
              ))}
            </div>
            <form action={saveAddonGroupAction} className="flex gap-1 mt-4">
              <input name="name" placeholder="New group, e.g. Toppings" className="input" />
              <input name="max_select" type="number" min="1" defaultValue={1} className="input !w-16" title="Max choices" />
              <button className="btn-primary btn-sm">Create</button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
