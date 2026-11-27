import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { formatMoney } from '@/lib/billing';
import { timeOf } from '@/lib/time';
import { orderAction } from '../../actions';
import { StatusBadge } from '@/components/Badges';
import { Live } from '@/components/Live';
import { Flash } from '@/components/Flash';
import { LocationSharer } from '@/components/LocationSharer';

export default async function RiderPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const u = await requireAccess('rider');
  const c = getConfig();
  const tz = c.restaurant.timezone;
  const rider = db().prepare('SELECT * FROM riders WHERE user_id = ?').get(u.id) as any;
  const orders = rider
    ? (db().prepare(`SELECT * FROM orders WHERE rider_id = ? AND status IN ('accepted','preparing','ready','out_for_delivery') ORDER BY id`).all(rider.id) as any[])
    : [];
  return (
    <div className="max-w-lg">
      <div className="flex items-center justify-between mb-4"><h1>My deliveries</h1><Live topics={['delivery', 'orders']} sounds={['new_order']} /></div>
      <Flash sp={await searchParams} />
      {rider && <div className="mb-4"><LocationSharer active={orders.some((o) => o.status === 'out_for_delivery')} pingSeconds={c.delivery.rider_poll_seconds} origin={{ lat: c.restaurant.lat, lng: c.restaurant.lng }} /></div>}
      {!rider && <p className="card p-4 text-sm">Your login is not linked to a rider profile. Ask the manager.</p>}
      {rider && orders.length === 0 && <div className="card p-8 text-center text-stone-500">No deliveries assigned. You&apos;re {rider.status}.</div>}
      <div className="space-y-4">
        {orders.map((o) => (
          <div key={o.id} className="card p-4">
            <div className="flex justify-between items-center"><span className="text-lg font-bold">#{o.id}</span><StatusBadge status={o.status} /></div>
            <p className="mt-2 font-medium">{o.customer_name}</p>
            <a href={`tel:${o.phone}`} className="text-brand underline text-sm">📞 {o.phone}</a>
            <p className="text-sm mt-2">{o.address}</p>
            <a className="btn btn-sm mt-2" target="_blank" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(o.address)}`}>Open in Maps ↗</a>
            <p className="mt-3 text-sm">{o.paid ? <span className="text-emerald-700">Already paid</span> : <span className="font-semibold text-amber-700">Collect {formatMoney(o.total, c.restaurant.currency)}</span>}</p>
            {o.notes && <p className="text-xs mt-1 text-stone-600">Note: {o.notes}</p>}
            <div className="mt-4">
              {o.status === 'out_for_delivery' ? (
                <form action={orderAction}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="action" value="deliver" /><input type="hidden" name="back" value="/rider" /><button className="btn-green w-full py-3 text-base">Delivered</button></form>
              ) : o.status === 'ready' ? (
                <form action={orderAction}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="action" value="pickup" /><input type="hidden" name="back" value="/rider" /><button className="btn-primary w-full py-3 text-base">Picked up — start delivery</button></form>
              ) : (
                <p className="text-sm text-stone-500 text-center py-2">Food is being prepared (accepted {timeOf(o.accepted_at, tz)}). Wait at the counter.</p>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
