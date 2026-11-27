import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { formatMoney } from '@/lib/billing';
import { isToday, minutesSince, timeOf } from '@/lib/time';
import { orderAction } from '../../actions';
import { StatusBadge, TypeBadge } from '@/components/Badges';
import { Live } from '@/components/Live';
import { Flash } from '@/components/Flash';

const REJECT_REASONS = ['Item unavailable', 'Kitchen too busy', 'Outside delivery area', 'Closing soon', 'Suspected fake order'];

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requireAccess('orders');
  const sp = await searchParams;
  const view = sp.view === 'all' ? 'all' : 'active';
  const c = getConfig();
  const tz = c.restaurant.timezone;
  const cur = c.restaurant.currency;
  const rows = (view === 'active'
    ? db().prepare(`SELECT o.*, r.name rider FROM orders o LEFT JOIN riders r ON r.id=o.rider_id WHERE o.status IN ('new','accepted','preparing','ready','out_for_delivery') OR (o.paid = 0 AND o.status IN ('delivered','completed')) ORDER BY o.id`).all()
    : db().prepare(`SELECT o.*, r.name rider FROM orders o LEFT JOIN riders r ON r.id=o.rider_id WHERE o.created_at >= datetime('now','-2 days') ORDER BY o.id DESC`).all()) as any[];
  const orders = view === 'all' ? rows.filter((o) => isToday(o.created_at, tz)) : rows;
  const items = db().prepare('SELECT order_id, name, qty, kitchen_status FROM order_items WHERE order_id IN (SELECT value FROM json_each(?))').all(JSON.stringify(orders.map((o) => o.id))) as any[];
  const itemsBy = new Map<number, any[]>();
  for (const it of items) itemsBy.set(it.order_id, [...(itemsBy.get(it.order_id) ?? []), it]);

  const cols: { key: string; title: string; match: (o: any) => boolean }[] = [
    { key: 'new', title: 'New', match: (o) => o.status === 'new' },
    { key: 'kitchen', title: 'In the kitchen', match: (o) => ['accepted', 'preparing'].includes(o.status) },
    { key: 'ready', title: 'Ready', match: (o) => o.status === 'ready' },
    { key: 'out', title: 'Out for delivery / unpaid', match: (o) => ['out_for_delivery', 'delivered', 'completed'].includes(o.status) },
  ];
  const back = `/orders${view === 'all' ? '?view=all' : ''}`;

  const Card = ({ o }: { o: any }) => {
    const age = minutesSince(o.created_at);
    const late = o.status === 'new' && age >= c.orders.new_order_alert_min;
    return (
      <div className={`card p-3 ${late ? 'border-red-400 ring-2 ring-red-200' : ''}`}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <Link href={`/orders/${o.id}`} className="font-semibold hover:underline">#{o.id}</Link>{' '}
            <TypeBadge type={o.type} />{' '}
            {o.source === 'online' && <span className="pill bg-violet-100 text-violet-800">Online</span>}{' '}
            {o.auto_accepted ? <span className="pill bg-sky-100 text-sky-800" title="Accepted automatically (config.yaml → automation)">⚡ Auto</span> : null}
          </div>
          <span className={`text-xs ${late ? 'text-red-700 font-semibold' : 'text-stone-500'}`}>{timeOf(o.created_at, tz)} · {age}m</span>
        </div>
        <p className="text-sm mt-1">{o.customer_name || (o.table_no ? `Table ${o.table_no}` : 'Walk-in')}{o.table_no && o.customer_name !== `Table ${o.table_no}` ? ` · Table ${o.table_no}` : ''}</p>
        {o.type === 'delivery' && <p className="text-xs text-stone-500">{o.address}</p>}
        <ul className="text-xs text-stone-700 mt-2 space-y-0.5">
          {(itemsBy.get(o.id) ?? []).map((it, i) => (
            <li key={i} className="flex justify-between"><span>{it.qty} × {it.name}</span>{['accepted', 'preparing'].includes(o.status) && <span className="text-stone-400">{it.kitchen_status}</span>}</li>
          ))}
        </ul>
        {o.notes && <p className="text-xs mt-1 bg-amber-50 text-amber-900 rounded px-2 py-1">Note: {o.notes}</p>}
        <div className="flex items-center justify-between mt-2">
          <span className="text-sm font-semibold">{formatMoney(o.total, cur)}</span>
          <span className="flex gap-1 items-center">{o.rider && <span className="text-xs text-stone-500">🛵 {o.rider}</span>}<StatusBadge status={o.status} />{o.paid ? <span className="pill bg-emerald-100 text-emerald-800">Paid</span> : <span className="pill bg-stone-100 text-stone-600">Unpaid</span>}</span>
        </div>
        <div className="flex flex-wrap gap-1.5 mt-3">
          {o.status === 'new' && (
            <>
              <form action={orderAction}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="action" value="accept" /><input type="hidden" name="back" value={back} /><button className="btn-green btn-sm">Accept</button></form>
              <form action={orderAction} className="flex gap-1">
                <input type="hidden" name="id" value={o.id} /><input type="hidden" name="action" value="reject" /><input type="hidden" name="back" value={back} />
                <select name="reason" className="input !py-0.5 !text-xs !w-36" defaultValue="">
                  <option value="" disabled>Reject reason…</option>
                  {REJECT_REASONS.map((r) => <option key={r}>{r}</option>)}
                </select>
                <button className="btn-danger btn-sm">Reject</button>
              </form>
            </>
          )}
          {o.status === 'ready' && o.type !== 'delivery' && (
            <form action={orderAction}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="action" value="complete" /><input type="hidden" name="back" value={back} /><button className="btn-green btn-sm">{o.type === 'dine_in' ? 'Served' : 'Handed over'}</button></form>
          )}
          {o.type === 'delivery' && !o.rider && ['accepted', 'preparing', 'ready'].includes(o.status) && <Link href="/delivery" className="btn btn-sm">Assign rider</Link>}
          <Link href={`/orders/${o.id}`} className="btn btn-sm">{o.paid ? 'View bill' : 'Bill / pay'}</Link>
        </div>
      </div>
    );
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3">
          <h1>Orders</h1>
          <div className="flex rounded-lg border border-stone-300 overflow-hidden text-sm">
            <Link href="/orders" className={`px-3 py-1 ${view === 'active' ? 'bg-stone-900 text-white' : 'bg-white'}`}>Active</Link>
            <Link href="/orders?view=all" className={`px-3 py-1 ${view === 'all' ? 'bg-stone-900 text-white' : 'bg-white'}`}>All today</Link>
          </div>
        </div>
        <div className="flex items-center gap-3"><Live topics={['orders', 'kitchen']} sounds={['new_order']} /><Link href="/orders/new" className="btn-primary">+ New order</Link></div>
      </div>
      <Flash sp={sp} />
      {view === 'active' ? (
        <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-4">
          {cols.map((col) => {
            const list = orders.filter(col.match);
            return (
              <section key={col.key}>
                <h2 className="text-sm uppercase tracking-wide text-stone-500 mb-2">{col.title} <span className="text-stone-400">({list.length})</span></h2>
                <div className="space-y-3">{list.length ? list.map((o) => <Card key={o.id} o={o} />) : <p className="text-sm text-stone-400">Nothing here.</p>}</div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>#</th><th>Time</th><th>Type</th><th>Customer</th><th>Status</th><th className="text-right">Total</th><th>Payment</th></tr></thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td><Link href={`/orders/${o.id}`} className="underline">#{o.id}</Link></td><td>{timeOf(o.created_at, tz)}</td><td><TypeBadge type={o.type} /></td>
                  <td>{o.customer_name || '—'}</td><td><StatusBadge status={o.status} />{o.reject_reason && <span className="block text-xs text-stone-500">{o.reject_reason}</span>}</td>
                  <td className="text-right">{formatMoney(o.total, cur)}</td><td>{o.paid ? o.payment_method.toUpperCase() : '—'}</td>
                </tr>
              ))}
              {orders.length === 0 && <tr><td colSpan={7} className="text-stone-500">No orders today.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
