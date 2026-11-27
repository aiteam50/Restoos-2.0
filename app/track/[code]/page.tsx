import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { formatMoney } from '@/lib/billing';
import { timeOf } from '@/lib/time';
import { orderItems } from '@/lib/orders';
import { Live } from '@/components/Live';
import { LiveMap } from '@/components/LiveMap';

export const dynamic = 'force-dynamic';

export default async function Track({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const o = db().prepare('SELECT o.*, r.name rider, r.phone rider_phone, r.lat rider_lat, r.lng rider_lng, r.loc_at rider_loc_at FROM orders o LEFT JOIN riders r ON r.id = o.rider_id WHERE code = ?').get(code) as any;
  if (!o) notFound();
  const c = getConfig();
  const tz = c.restaurant.timezone;
  const items = orderItems(db(), o.id);
  const steps = o.type === 'delivery'
    ? [['Order placed', o.created_at], ['Accepted by restaurant', o.accepted_at], ['Food ready', o.ready_at], ['Out for delivery', o.picked_at], ['Delivered', o.delivered_at]]
    : [['Order placed', o.created_at], ['Accepted by restaurant', o.accepted_at], ['Ready for pickup', o.ready_at], ['Picked up', o.completed_at]];
  const preparing = o.status === 'preparing';
  return (
    <main className="min-h-screen p-4 flex justify-center">
      <div className="w-full max-w-md space-y-4">
        <div className="card p-5">
          <p className="text-xs text-stone-500">{c.restaurant.name}</p>
          <h1>Order #{o.id}</h1>
          {o.status === 'rejected' ? (
            <p className="mt-3 text-red-700 bg-red-50 rounded-lg px-3 py-2 text-sm">Sorry, the restaurant could not take this order: {o.reject_reason}. Please call {c.restaurant.phone}.</p>
          ) : o.status === 'cancelled' ? (
            <p className="mt-3 text-red-700 bg-red-50 rounded-lg px-3 py-2 text-sm">This order was cancelled. Please call {c.restaurant.phone}.</p>
          ) : (
            <ol className="mt-4 space-y-3">
              {steps.map(([label, t], i) => {
                const done = !!t;
                const current = !done && (i === 0 || !!steps[i - 1][1]);
                return (
                  <li key={label as string} className="flex items-center gap-3">
                    <span className={`h-6 w-6 rounded-full flex items-center justify-center text-xs font-bold ${done ? 'bg-emerald-600 text-white' : current ? 'bg-amber-400 text-white animate-pulse' : 'bg-stone-200 text-stone-500'}`}>{done ? '✓' : i + 1}</span>
                    <span className={`flex-1 text-sm ${done ? '' : 'text-stone-500'}`}>{label}{current && preparing && i === 2 ? ' — being cooked' : ''}</span>
                    <span className="text-xs text-stone-500">{timeOf(t as string, tz)}</span>
                  </li>
                );
              })}
            </ol>
          )}
          {o.rider && o.status === 'out_for_delivery' && <p className="mt-4 text-sm bg-sky-50 rounded-lg px-3 py-2">🛵 {o.rider} is on the way{o.rider_phone && <> · <a className="underline" href={`tel:${o.rider_phone}`}>{o.rider_phone}</a></>}</p>}
          {o.status === 'out_for_delivery' && o.rider_lat != null && o.rider_loc_at >= o.picked_at && (
            <div className="mt-3">
              <LiveMap height={240} points={[
                { lat: c.restaurant.lat, lng: c.restaurant.lng, label: c.restaurant.name, kind: 'restaurant' },
                { lat: o.rider_lat, lng: o.rider_lng, label: o.rider, kind: 'rider', stale: (Date.now() - new Date(o.rider_loc_at).getTime()) / 1000 > c.delivery.stale_location_seconds },
              ]} />
              <p className="text-xs text-stone-500 mt-1">Rider location updated {timeOf(o.rider_loc_at, tz)}. The map moves as the rider does.</p>
            </div>
          )}
          <div className="mt-4"><Live topics={['tracking', 'orders']} /></div>
        </div>
        <div className="card p-5 text-sm">
          <ul className="space-y-1">{items.map((it) => <li key={it.id} className="flex justify-between"><span>{it.qty} × {it.name}</span><span>{formatMoney(it.line_total, c.restaurant.currency)}</span></li>)}</ul>
          <div className="flex justify-between font-semibold border-t border-stone-200 mt-2 pt-2"><span>Total (incl. GST{o.packaging ? ' & packaging' : ''})</span><span>{formatMoney(o.total, c.restaurant.currency)}</span></div>
          <p className="text-xs text-stone-500 mt-1">{o.paid ? 'Paid' : 'Pay on delivery / pickup'}</p>
        </div>
        <p className="text-center text-sm"><Link className="text-brand underline" href="/order">Order something else</Link></p>
      </div>
    </main>
  );
}
