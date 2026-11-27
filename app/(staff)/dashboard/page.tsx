import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { formatMoney } from '@/lib/billing';
import { isToday, minutesBetween, timeOf } from '@/lib/time';
import { lowStock } from '@/lib/inventory';
import { StatusBadge } from '@/components/Badges';
import { Live } from '@/components/Live';
import { Flash } from '@/components/Flash';

export default async function Dashboard({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requireAccess('dashboard');
  const c = getConfig();
  const tz = c.restaurant.timezone;
  const cur = c.restaurant.currency;
  const recent = db().prepare(`SELECT * FROM orders WHERE created_at >= datetime('now','-2 days') ORDER BY id DESC`).all() as any[];
  const today = recent.filter((o) => isToday(o.created_at, tz));
  const valid = today.filter((o) => !['rejected', 'cancelled'].includes(o.status));
  const paid = today.filter((o) => o.paid);
  const revenue = paid.reduce((t, o) => t + o.total, 0);
  const unpaid = valid.filter((o) => !o.paid).reduce((t, o) => t + o.total, 0);
  const split: Record<string, number> = { cash: 0, upi: 0, card: 0 };
  for (const o of paid) split[o.payment_method] = (split[o.payment_method] ?? 0) + o.total;
  const byStatus: Record<string, number> = {};
  for (const o of today) byStatus[o.status] = (byStatus[o.status] ?? 0) + 1;
  const prepTimes = valid.map((o) => minutesBetween(o.accepted_at, o.ready_at)).filter((x): x is number => x != null);
  const avgPrep = prepTimes.length ? prepTimes.reduce((a, b) => a + b, 0) / prepTimes.length : null;
  const delTimes = valid.map((o) => minutesBetween(o.picked_at, o.delivered_at)).filter((x): x is number => x != null);
  const avgDel = delTimes.length ? delTimes.reduce((a, b) => a + b, 0) / delTimes.length : null;

  const ids = valid.map((o) => o.id);
  const top = ids.length
    ? (db().prepare(`SELECT name, SUM(qty) qty, SUM(line_total) amt FROM order_items WHERE order_id IN (${ids.map(() => '?').join(',')}) GROUP BY name ORDER BY qty DESC LIMIT 5`).all(...ids) as any[])
    : [];
  const low = lowStock(db());
  const activeDel = db().prepare(`SELECT o.*, r.name rider FROM orders o LEFT JOIN riders r ON r.id = o.rider_id WHERE o.type='delivery' AND o.status IN ('accepted','preparing','ready','out_for_delivery') ORDER BY o.id`).all() as any[];

  const Stat = ({ label, value, sub, href }: { label: string; value: string; sub?: string; href?: string }) => {
    const body = (
      <div className="card p-4 h-full">
        <p className="text-xs uppercase tracking-wide text-stone-500">{label}</p>
        <p className="text-2xl font-bold mt-1">{value}</p>
        {sub && <p className="text-xs text-stone-500 mt-1">{sub}</p>}
      </div>
    );
    return href ? <Link href={href} className="block hover:opacity-90">{body}</Link> : body;
  };

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-2 mb-5">
        <div><h1>Today at a glance</h1><p className="text-sm text-stone-500">{new Date().toLocaleDateString('en-IN', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' })}</p></div>
        <Live topics={['orders', 'stock', 'purchasing', 'delivery']} sounds={['new_order']} />
      </div>
      <Flash sp={await searchParams} />
      {(() => {
        const drafts = db().prepare(`SELECT p.id, v.name vendor, (SELECT group_concat(i.name, ', ') FROM po_items pi JOIN ingredients i ON i.id = pi.ingredient_id WHERE pi.po_id = p.id) items FROM purchase_orders p JOIN vendors v ON v.id = p.vendor_id WHERE p.status = 'draft'`).all() as any[];
        return drafts.length ? (
          <Link href="/purchasing" className="block mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm hover:bg-amber-100">
            <b>🛒 {drafts.length} purchase order{drafts.length > 1 ? 's' : ''} waiting for your approval</b>
            <span className="block text-amber-900">{drafts.map((d) => `${d.vendor}: ${d.items}`).join(' · ')}</span>
          </Link>
        ) : null;
      })()}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Revenue collected" value={formatMoney(revenue, cur)} sub={`${paid.length} paid orders · ${formatMoney(unpaid, cur)} unpaid`} />
        <Stat label="Orders today" value={String(valid.length)} sub={`${byStatus.rejected ?? 0} rejected · ${byStatus.cancelled ?? 0} cancelled`} href="/orders?view=all" />
        <Stat label="New, waiting to accept" value={String(byStatus.new ?? 0)} sub="Accept them from Orders" href="/orders" />
        <Stat label="Avg prep / delivery time" value={avgPrep != null ? `${avgPrep.toFixed(0)} min` : '—'} sub={avgDel != null ? `Delivery ${avgDel.toFixed(0)} min on the road` : 'No deliveries yet today'} />
      </div>

      <div className="grid lg:grid-cols-3 gap-4 mt-4">
        <div className="card p-4">
          <h2 className="mb-3">Orders by status</h2>
          <ul className="space-y-1.5 text-sm">
            {['new', 'accepted', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'completed'].map((s) => (
              <li key={s} className="flex justify-between"><StatusBadge status={s} /><span className="font-medium">{byStatus[s] ?? 0}</span></li>
            ))}
          </ul>
          <h2 className="mt-5 mb-2">Payments</h2>
          <ul className="text-sm space-y-1">
            {Object.entries(split).map(([k, v]) => <li key={k} className="flex justify-between"><span className="uppercase text-stone-600">{k}</span><span>{formatMoney(v, cur)}</span></li>)}
          </ul>
        </div>
        <div className="card p-4">
          <h2 className="mb-3">Top items today</h2>
          {top.length === 0 ? <p className="text-sm text-stone-500">No orders yet.</p> : (
            <table className="tbl"><thead><tr><th>Item</th><th className="text-right">Qty</th><th className="text-right">Sales</th></tr></thead>
              <tbody>{top.map((t) => <tr key={t.name}><td>{t.name}</td><td className="text-right">{t.qty}</td><td className="text-right">{formatMoney(t.amt, cur)}</td></tr>)}</tbody></table>
          )}
        </div>
        <div className="card p-4">
          <div className="flex justify-between items-center mb-3"><h2>Low stock</h2><Link href="/inventory" className="text-xs text-brand underline">Inventory</Link></div>
          {low.length === 0 ? <p className="text-sm text-stone-500">Everything is above its reorder level.</p> : (
            <ul className="text-sm divide-y divide-stone-100">
              {low.map((i) => (
                <li key={i.id} className="py-1.5 flex justify-between gap-2">
                  <span>{i.name}<span className="block text-xs text-stone-500">{i.vendor_name ?? 'No vendor'}</span></span>
                  <span className="text-right text-red-700 font-medium whitespace-nowrap">{i.stock} {i.unit}<span className="block text-xs text-stone-500 font-normal">reorder at {i.reorder_level}</span></span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="card p-4 mt-4">
        <div className="flex justify-between items-center mb-2"><h2>Active deliveries</h2><Link href="/delivery" className="text-xs text-brand underline">Delivery</Link></div>
        {activeDel.length === 0 ? <p className="text-sm text-stone-500">No active deliveries.</p> : (
          <table className="tbl"><thead><tr><th>#</th><th>Customer</th><th>Status</th><th>Rider</th><th>Placed</th></tr></thead>
            <tbody>{activeDel.map((o) => (
              <tr key={o.id}><td><Link className="underline" href={`/orders/${o.id}`}>#{o.id}</Link></td><td>{o.customer_name}<span className="block text-xs text-stone-500">{o.address}</span></td>
                <td><StatusBadge status={o.status} /></td><td>{o.rider ?? <span className="text-red-700">Unassigned</span>}</td><td>{timeOf(o.created_at, tz)}</td></tr>
            ))}</tbody></table>
        )}
      </div>
    </div>
  );
}
