import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { formatMoney } from '@/lib/billing';
import { isToday, minutesBetween, minutesSince, timeOf } from '@/lib/time';
import { addRiderAction, assignRiderAction, orderAction, riderStatusAction } from '../../actions';
import { StatusBadge } from '@/components/Badges';
import { Live } from '@/components/Live';
import { Flash } from '@/components/Flash';
import { LiveMap } from '@/components/LiveMap';
import { pickRider } from '@/lib/orders';

export default async function Delivery({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requireAccess('delivery');
  const c = getConfig();
  const tz = c.restaurant.timezone;
  const cur = c.restaurant.currency;
  const active = db().prepare(`SELECT o.*, r.name rider FROM orders o LEFT JOIN riders r ON r.id = o.rider_id
    WHERE o.type = 'delivery' AND o.status IN ('accepted','preparing','ready','out_for_delivery') ORDER BY o.id`).all() as any[];
  const riders = db().prepare(`SELECT r.*, (SELECT COUNT(*) FROM orders o WHERE o.rider_id = r.id AND o.status IN ('accepted','preparing','ready','out_for_delivery')) active
    FROM riders r ORDER BY CASE r.status WHEN 'free' THEN 0 WHEN 'busy' THEN 1 ELSE 2 END, r.name`).all() as any[];
  const done = (db().prepare(`SELECT o.*, r.name rider FROM orders o LEFT JOIN riders r ON r.id = o.rider_id WHERE o.type='delivery' AND o.status='delivered' AND o.delivered_at >= datetime('now','-2 days') ORDER BY o.delivered_at DESC`).all() as any[])
    .filter((o) => isToday(o.delivered_at, tz));
  const unassigned = active.filter((o) => !o.rider_id);
  const assigned = active.filter((o) => o.rider_id && o.status !== 'out_for_delivery');
  const onRoad = active.filter((o) => o.status === 'out_for_delivery');
  const available = riders.filter((r) => r.status !== 'off');
  const suggested = pickRider(db());
  const onMap = riders.filter((r) => r.lat != null && r.loc_at && onRoad.some((o) => o.rider_id === r.id));
  const staleSec = c.delivery.stale_location_seconds;

  const OrderHead = ({ o }: { o: any }) => (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span><Link href={`/orders/${o.id}`} className="font-semibold hover:underline">#{o.id}</Link> <StatusBadge status={o.status} /></span>
        <span className="text-xs text-stone-500">{timeOf(o.created_at, tz)} · {minutesSince(o.created_at)}m ago</span>
      </div>
      <p className="text-sm mt-1">{o.customer_name} · <a className="underline" href={`tel:${o.phone}`}>{o.phone}</a></p>
      <p className="text-xs text-stone-600">{o.address} · <a className="text-brand underline" target="_blank" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.address)}`}>Map ↗</a></p>
      <p className="text-xs mt-1">{formatMoney(o.total, cur)} · {o.paid ? <span className="text-emerald-700">Paid</span> : <span className="text-amber-700 font-medium">Collect {o.payment_method ? '' : 'on delivery'}</span>}</p>
    </div>
  );
  const Assign = ({ o, label }: { o: any; label: string }) => (
    <form action={assignRiderAction} className="flex gap-1 mt-2">
      <input type="hidden" name="order_id" value={o.id} /><input type="hidden" name="back" value="/delivery" />
      <select name="rider_id" className="input !py-1 !text-xs" defaultValue={o.rider_id ?? suggested ?? available[0]?.id}>
        {available.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.status}{r.active ? `, ${r.active} active` : ''}){r.id === suggested ? ' · suggested' : ''}</option>)}
      </select>
      <button className="btn-primary btn-sm whitespace-nowrap" disabled={!available.length}>{label}</button>
    </form>
  );

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4"><h1>Delivery</h1><Live topics={['delivery', 'orders', 'tracking']} /></div>
      <Flash sp={await searchParams} />
      <p className="text-xs text-stone-500 -mt-2 mb-3">{c.delivery.auto_assign_rider ? 'Auto-assign is on: accepted delivery orders go to the free rider who has been idle longest. You can reassign any time.' : 'Auto-assign is off (config.yaml → delivery.auto_assign_rider).'}</p>
      {onRoad.length > 0 && (
        <div className="card p-3 mb-4">
          <div className="flex justify-between items-center mb-2"><h2>Live map</h2><span className="text-xs text-stone-500">Riders share GPS every {c.delivery.rider_poll_seconds}s while on a delivery</span></div>
          {onMap.length ? (
            <LiveMap height={300} points={[
              { lat: c.restaurant.lat, lng: c.restaurant.lng, label: c.restaurant.name, kind: 'restaurant' },
              ...onMap.map((r) => ({ lat: r.lat, lng: r.lng, label: `${r.name} · #${onRoad.filter((o) => o.rider_id === r.id).map((o) => o.id).join(', #')}`, kind: 'rider' as const, stale: (Date.now() - new Date(r.loc_at).getTime()) / 1000 > staleSec })),
            ]} />
          ) : <p className="text-sm text-stone-500">Waiting for the rider&apos;s phone to share its location.</p>}
        </div>
      )}
      <div className="grid xl:grid-cols-[1fr_1fr_1fr_280px] md:grid-cols-2 gap-4">
        <section>
          <h2 className="text-sm uppercase tracking-wide text-stone-500 mb-2">Needs a rider ({unassigned.length})</h2>
          <div className="space-y-3">
            {unassigned.map((o) => <div key={o.id} className="card p-3 border-amber-300"><OrderHead o={o} /><Assign o={o} label="Assign" /></div>)}
            {!unassigned.length && <p className="text-sm text-stone-400">All delivery orders have a rider.</p>}
          </div>
        </section>
        <section>
          <h2 className="text-sm uppercase tracking-wide text-stone-500 mb-2">Assigned, waiting for food ({assigned.length})</h2>
          <div className="space-y-3">
            {assigned.map((o) => (
              <div key={o.id} className="card p-3">
                <OrderHead o={o} />
                <p className="text-sm mt-2">🛵 <b>{o.rider}</b></p>
                <div className="flex gap-1 mt-2 items-start">
                  <form action={orderAction}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="action" value="pickup" /><input type="hidden" name="back" value="/delivery" />
                    <button className="btn-green btn-sm" disabled={o.status !== 'ready'} title={o.status !== 'ready' ? 'Food is not ready yet' : ''}>Picked up</button></form>
                </div>
                <details className="mt-1"><summary className="text-xs text-stone-500 cursor-pointer">Reassign</summary><Assign o={o} label="Reassign" /></details>
              </div>
            ))}
            {!assigned.length && <p className="text-sm text-stone-400">Nothing waiting.</p>}
          </div>
        </section>
        <section>
          <h2 className="text-sm uppercase tracking-wide text-stone-500 mb-2">On the road ({onRoad.length})</h2>
          <div className="space-y-3">
            {onRoad.map((o) => (
              <div key={o.id} className="card p-3 border-sky-300">
                <OrderHead o={o} />
                <p className="text-sm mt-2">🛵 <b>{o.rider}</b> · left {timeOf(o.picked_at, tz)} ({minutesSince(o.picked_at)}m)</p>
                {(() => { const r = riders.find((x) => x.id === o.rider_id); if (!r?.loc_at || r.loc_at < o.picked_at) return <p className="text-xs text-stone-400">No GPS yet</p>; const age = Math.round((Date.now() - new Date(r.loc_at).getTime()) / 1000); return <p className={`text-xs ${age > staleSec ? 'text-amber-700' : 'text-emerald-700'}`}>📍 GPS {age < 60 ? `${age}s` : `${Math.round(age / 60)}m`} ago{age > staleSec ? ' (stale)' : ''}</p>; })()}
                <form action={orderAction} className="mt-2"><input type="hidden" name="id" value={o.id} /><input type="hidden" name="action" value="deliver" /><input type="hidden" name="back" value="/delivery" /><button className="btn-green btn-sm">Mark delivered</button></form>
              </div>
            ))}
            {!onRoad.length && <p className="text-sm text-stone-400">No riders out.</p>}
          </div>
        </section>
        <section className="space-y-4">
          <div className="card p-3">
            <h2 className="mb-2">Riders</h2>
            <ul className="space-y-2">
              {riders.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 text-sm">
                  <span>{r.name}<span className="block text-xs text-stone-500">{r.phone}</span></span>
                  <span className="flex items-center gap-1">
                    <StatusBadge status={r.status} />
                    {r.status !== 'busy' && (
                      <form action={riderStatusAction}><input type="hidden" name="rider_id" value={r.id} /><input type="hidden" name="status" value={r.status === 'off' ? 'free' : 'off'} />
                        <button className="text-xs underline">{r.status === 'off' ? 'On duty' : 'Off duty'}</button></form>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <form action={addRiderAction} className="mt-3 space-y-1">
              <input name="name" placeholder="Rider name" className="input !py-1 !text-xs" /><input name="phone" placeholder="Phone" className="input !py-1 !text-xs" />
              <button className="btn btn-sm w-full">Add rider</button>
            </form>
            <p className="text-[11px] text-stone-500 mt-2">To let a rider sign in and update their own deliveries, add them on the Staff page with the Rider role.</p>
          </div>
          <div className="card p-3">
            <h2 className="mb-2">Delivered today ({done.length})</h2>
            <ul className="text-xs space-y-1">
              {done.map((o) => <li key={o.id} className="flex justify-between"><span>#{o.id} · {o.rider}</span><span className="text-stone-500">{Math.round(minutesBetween(o.created_at, o.delivered_at) ?? 0)} min total</span></li>)}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}
