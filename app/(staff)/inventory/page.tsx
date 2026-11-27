import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { formatMoney } from '@/lib/billing';
import { dateTimeOf } from '@/lib/time';
import { MOVEMENT_LABEL, MOVEMENT_DISPLAY } from '@/lib/inventory';
import { evaluateReorders } from '@/lib/purchasing';
import { Live } from '@/components/Live';
import { saveIngredientAction, saveVendorAction, stockMovementAction } from '../../actions';
import { Flash } from '@/components/Flash';

const UNITS = ['kg', 'g', 'L', 'ml', 'pcs'];

export default async function Inventory({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const u = await requireAccess('inventory');
  const sp = await searchParams;
  const canEdit = u.role === 'owner' || u.role === 'manager';
  const c = getConfig();
  const cur = c.restaurant.currency;
  const filter = sp.filter === 'low' ? 'low' : 'all';
  const all = db().prepare('SELECT i.*, v.name vendor_name FROM ingredients i LEFT JOIN vendors v ON v.id = i.vendor_id ORDER BY i.name').all() as any[];
  const list = filter === 'low' ? all.filter((i) => i.stock <= i.reorder_level) : all;
  const lowCount = all.filter((i) => i.stock <= i.reorder_level).length;
  const value = all.reduce((t, i) => t + i.stock * i.cost_per_unit, 0);
  const vendors = db().prepare('SELECT * FROM vendors ORDER BY name').all() as any[];
  const moves = db().prepare(`SELECT m.*, i.name, i.unit, u.name user FROM stock_movements m JOIN ingredients i ON i.id = m.ingredient_id LEFT JOIN users u ON u.id = m.user_id ORDER BY m.created_at DESC, m.id DESC LIMIT 25`).all() as any[];
  const evals = new Map(evaluateReorders(db(), c).map((e) => [e.id, e]));
  const editing = sp.edit ? all.find((i) => i.id === Number(sp.edit)) : null;
  const back = filter === 'low' ? '/inventory?filter=low' : '/inventory';

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3"><h1>Inventory</h1><Live topics={['stock', 'purchasing']} /></div>
        <div className="flex items-center gap-2">
        <Link href="/inventory/report" className="btn">Daily consumption report</Link>
        <div className="flex rounded-lg border border-stone-300 overflow-hidden text-sm">
          <Link href="/inventory" className={`px-3 py-1 ${filter === 'all' ? 'bg-stone-900 text-white' : 'bg-white'}`}>All ({all.length})</Link>
          <Link href="/inventory?filter=low" className={`px-3 py-1 ${filter === 'low' ? 'bg-stone-900 text-white' : 'bg-white'}`}>Low stock ({lowCount})</Link>
        </div>
        </div>
      </div>
      <Flash sp={sp} />
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
        <div className="card p-4"><p className="text-xs uppercase tracking-wide text-stone-500">Ingredients</p><p className="text-2xl font-bold">{all.length}</p></div>
        <div className="card p-4"><p className="text-xs uppercase tracking-wide text-stone-500">At or below reorder level</p><p className={`text-2xl font-bold ${lowCount ? 'text-red-700' : ''}`}>{lowCount}</p></div>
        <div className="card p-4"><p className="text-xs uppercase tracking-wide text-stone-500">Stock value</p><p className="text-2xl font-bold">{formatMoney(Math.round(value), cur)}</p></div>
      </div>

      <div className="card overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Ingredient</th><th className="text-right">In stock</th><th className="text-right">Reserved</th><th className="text-right">Use / day</th><th className="text-right">Reorder at</th><th>Vendor</th><th>Record stock movement</th></tr></thead>
          <tbody>
            {list.map((i) => {
              const low = i.stock <= i.reorder_level;
              return (
                <tr key={i.id} id={`ing-${i.id}`} className={low ? 'bg-red-50/60' : ''}>
                  <td className="font-medium">{i.name}{low && <span className="pill bg-red-100 text-red-800 ml-2">Low</span>}
                    {canEdit && <Link href={`/inventory?edit=${i.id}#edit`} className="block text-xs text-stone-500 underline font-normal">Edit</Link>}</td>
                  <td className={`text-right whitespace-nowrap ${low ? 'text-red-700 font-semibold' : ''}`}>{i.stock} {i.unit}</td>
                  <td className="text-right whitespace-nowrap text-stone-500">{evals.get(i.id)?.reserved ? `${evals.get(i.id)!.reserved} ${i.unit}` : '—'}</td>
                  <td className="text-right whitespace-nowrap text-stone-500">{evals.get(i.id)?.avg7 != null ? <>{evals.get(i.id)!.avg7}<span className="block text-[11px]">{evals.get(i.id)!.daysLeft != null ? `~${evals.get(i.id)!.daysLeft} days left` : ''}</span></> : '—'}</td>
                  <td className="text-right whitespace-nowrap text-stone-600">{i.reorder_level} {i.unit}</td>
                  <td className="text-stone-600">{i.vendor_name ?? '—'}</td>
                  <td>
                    <form action={stockMovementAction} className="flex flex-wrap gap-1">
                      <input type="hidden" name="ingredient_id" value={i.id} /><input type="hidden" name="back" value={`${back}#ing-${i.id}`} />
                      <select name="type" className="input !w-40 !py-1 !text-xs" defaultValue="stock_in">
                        {Object.entries(MOVEMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                      <input name="qty" type="number" step="0.01" min="0" placeholder={i.unit} className="input !w-20 !py-1 !text-xs" required />
                      <input name="reason" placeholder="Reason / note" className="input !w-36 !py-1 !text-xs" />
                      <button className="btn btn-sm">Save</button>
                    </form>
                  </td>
                </tr>
              );
            })}
            {list.length === 0 && <tr><td colSpan={7} className="text-stone-500">Nothing is low on stock.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-stone-500 mt-2">Stock goes down automatically when the kitchen marks a dish Ready (from its recipe). “Reserved” is what accepted orders still need. Record purchases, wastage and staff meals here; “Count correction” sets stock to what you physically counted. Wastage, spoilage and corrections need a reason.</p>

      <div className="grid lg:grid-cols-2 gap-5 mt-6">
        {canEdit && (
          <div className="card p-4" id="edit">
            <h2 className="mb-3">{editing ? `Edit ${editing.name}` : 'Add ingredient'}</h2>
            <form action={saveIngredientAction} className="grid grid-cols-2 gap-3" key={editing?.id ?? 'new'}>
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <div className="col-span-2"><label className="label">Name *</label><input name="name" defaultValue={editing?.name} className="input" required /></div>
              <div><label className="label">Unit</label><select name="unit" defaultValue={editing?.unit ?? 'kg'} className="input">{UNITS.map((x) => <option key={x}>{x}</option>)}</select></div>
              {!editing && <div><label className="label">Opening stock</label><input name="stock" type="number" step="0.01" min="0" defaultValue={0} className="input" /></div>}
              <div><label className="label">Reorder level</label><input name="reorder_level" type="number" step="0.01" min="0" defaultValue={editing?.reorder_level ?? 0} className="input" /></div>
              <div><label className="label">Cost per unit ({cur})</label><input name="cost_per_unit" type="number" step="0.01" min="0" defaultValue={editing?.cost_per_unit ?? 0} className="input" /></div>
              <div className={editing ? '' : 'col-span-2'}><label className="label">Vendor</label>
                <select name="vendor_id" defaultValue={editing?.vendor_id ?? ''} className="input"><option value="">—</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></div>
              <div className="col-span-2 flex gap-2"><button className="btn-primary">{editing ? 'Save changes' : 'Add ingredient'}</button>{editing && <Link href="/inventory" className="btn">Cancel</Link>}</div>
            </form>
          </div>
        )}
        <div className="card p-4" id="vendors">
          <h2 className="mb-3">Vendors</h2>
          <ul className="text-sm divide-y divide-stone-100">
            {vendors.map((v) => <li key={v.id} className="py-1.5 flex justify-between gap-2"><span className="font-medium">{v.name}</span><span className="text-stone-500 text-xs text-right">{v.phone}{v.email && <> · {v.email}</>}<span className="block">delivers in {v.lead_time_days} day{v.lead_time_days === 1 ? '' : 's'}</span></span></li>)}
          </ul>
          {canEdit && (
            <form action={saveVendorAction} className="grid grid-cols-4 gap-1 mt-3">
              <input name="name" placeholder="Vendor name" className="input" /><input name="phone" placeholder="WhatsApp no." className="input" /><input name="email" placeholder="Email" className="input" />
              <input name="lead_time_days" type="number" min="0" max="30" defaultValue={1} title="Lead time (days)" className="input" />
              <button className="btn-primary btn-sm col-span-4">Add vendor</button>
            </form>
          )}
        </div>
      </div>

      <div className="card mt-6 overflow-x-auto">
        <h2 className="px-4 pt-4 pb-2">Recent stock movements</h2>
        <table className="tbl">
          <thead><tr><th>When</th><th>Ingredient</th><th>Type</th><th className="text-right">Change</th><th>Reason</th><th>By</th></tr></thead>
          <tbody>
            {moves.map((m) => (
              <tr key={m.id}><td className="whitespace-nowrap">{dateTimeOf(m.created_at, c.restaurant.timezone)}</td><td>{m.name}</td><td>{MOVEMENT_DISPLAY[m.type] ?? m.type}</td>
                <td className={`text-right whitespace-nowrap ${m.qty < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{m.qty > 0 ? '+' : ''}{m.qty} {m.unit}</td><td className="text-stone-600">{m.reason}</td><td className="text-stone-600">{m.user ?? (m.type === 'consumption' ? 'Kitchen' : '—')}</td></tr>
            ))}
            {moves.length === 0 && <tr><td colSpan={6} className="text-stone-500">No movements recorded yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
