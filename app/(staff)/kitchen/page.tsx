import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { minutesSince, timeOf } from '@/lib/time';
import { fireNowAction, kitchenItemAction } from '../../actions';
import { Live, Countdown } from '@/components/Live';
import { Flash } from '@/components/Flash';
import { TypeBadge } from '@/components/Badges';

export default async function Kitchen({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requireAccess('kitchen');
  const sp = await searchParams;
  const station = sp.station ?? 'all';
  const c = getConfig();
  const tz = c.restaurant.timezone;
  const nowMs = Date.now();
  const orders = db().prepare(`SELECT * FROM orders WHERE status IN ('accepted','preparing') ORDER BY accepted_at, id`).all() as any[];
  const items = db().prepare(`SELECT oi.*, m.prep_time_min stated FROM order_items oi JOIN menu_items m ON m.id = oi.item_id
    WHERE oi.order_id IN (SELECT id FROM orders WHERE status IN ('accepted','preparing')) ORDER BY COALESCE(oi.fire_at, ''), oi.id`).all() as any[];
  const stations = [...new Set((db().prepare('SELECT DISTINCT station FROM menu_items WHERE active = 1').all() as any[]).map((r) => r.station))].sort();
  const recent = db().prepare(`SELECT id, type, customer_name, table_no, ready_at FROM orders WHERE status = 'ready' ORDER BY ready_at DESC LIMIT 8`).all() as any[];
  const back = station === 'all' ? '/kitchen' : `/kitchen?station=${encodeURIComponent(station)}`;
  const held = (i: any) => i.kitchen_status === 'queued' && i.fire_at && new Date(i.fire_at).getTime() > nowMs;
  const wakeAt = items.filter(held).map((i) => i.fire_at as string);

  const tickets = orders
    .map((o) => ({ o, lines: items.filter((i) => i.order_id === o.id && (station === 'all' || i.station === station)) }))
    .filter((t) => t.lines.length > 0);
  const toCook = items.filter((i) => i.kitchen_status !== 'ready' && !held(i) && (station === 'all' || i.station === station));
  const totals = new Map<string, number>();
  for (const i of toCook) totals.set(i.name, (totals.get(i.name) ?? 0) + i.qty);
  const load = new Map<string, number>();
  for (const i of items.filter((x) => x.kitchen_status !== 'ready')) load.set(i.station, (load.get(i.station) ?? 0) + 1);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h1>Kitchen display</h1>
          <p className="text-xs text-stone-500">
            Synchronised firing is <b>{c.kitchen.sync_firing ? 'on' : 'off'}</b>: long dishes go first and short ones are held, so a whole order is ready together.
          </p>
        </div>
        <Live topics={['kitchen']} sounds={['new_kot']} fallbackSeconds={c.kitchen.kds_poll_seconds} wakeAt={wakeAt} />
      </div>
      <div className="flex flex-wrap gap-2 mb-4">
        {['all', ...stations].map((s) => (
          <Link key={s} href={s === 'all' ? '/kitchen' : `/kitchen?station=${s}`} className={`rounded-full px-3 py-1 text-sm border capitalize ${station === s ? 'bg-stone-900 text-white border-stone-900' : 'bg-white border-stone-300'}`}>
            {s === 'all' ? 'All stations' : s}{s !== 'all' && load.get(s) ? <span className={`ml-1 text-xs ${(load.get(s) ?? 0) > c.kitchen.station_queue_limit ? 'text-red-500 font-bold' : 'opacity-60'}`}>{load.get(s)}</span> : null}
          </Link>
        ))}
      </div>
      <Flash sp={sp} />
      {totals.size > 0 && (
        <div className="card px-4 py-2 mb-4 text-sm flex flex-wrap gap-x-4 gap-y-1">
          <span className="text-stone-500">Cook now:</span>
          {[...totals.entries()].map(([n, q]) => <span key={n}><b>{q}</b> × {n}</span>)}
        </div>
      )}
      {tickets.length === 0 ? (
        <div className="card p-10 text-center text-stone-500">No KOTs in the queue. New tickets appear here the moment an order is accepted.</div>
      ) : (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {tickets.map(({ o, lines }) => {
            const all = items.filter((i) => i.order_id === o.id);
            const planned = Math.max(...all.map((i) => i.planned_prep_min ?? i.prep_time_min));
            const target = new Date(new Date(o.accepted_at).getTime() + planned * 60000).toISOString();
            const age = minutesSince(o.accepted_at);
            const late = Date.now() > new Date(target).getTime();
            return (
              <div key={o.id} className={`card overflow-hidden ${late ? 'border-red-400' : ''}`}>
                <div className={`px-4 py-2 flex items-center justify-between ${late ? 'bg-red-600 text-white' : 'bg-stone-900 text-white'}`}>
                  <span className="font-bold text-lg">KOT #{o.id}</span>
                  <span className="text-sm text-right leading-tight">{age} min in<span className="block text-[11px] opacity-80">target ready {timeOf(target, tz)}</span></span>
                </div>
                <div className="px-4 py-2 text-xs text-stone-600 flex flex-wrap gap-2 items-center border-b border-stone-100">
                  <TypeBadge type={o.type} />{o.table_no && <span>Table {o.table_no}</span>}<span>{o.customer_name}</span>
                  {o.sync_firing ? <span className="pill bg-violet-100 text-violet-800">⏱ Synced</span> : o.sync_override ? <span className="pill bg-amber-100 text-amber-800" title={o.sync_override}>All fired at once</span> : null}
                  <span className="ml-auto">{timeOf(o.accepted_at, tz)}</span>
                </div>
                {o.sync_override && <p className="mx-4 mt-2 text-[11px] text-amber-800">{o.sync_override}</p>}
                {o.notes && <p className="mx-4 mt-2 text-sm bg-amber-100 text-amber-900 rounded px-2 py-1 font-medium">⚠ {o.notes}</p>}
                <ul className="divide-y divide-stone-100">
                  {lines.map((it) => {
                    const addons = JSON.parse(it.addons_json) as { name: string }[];
                    const isHeld = held(it);
                    const learned = it.planned_prep_min != null && Math.abs(it.planned_prep_min - it.stated) > 0.05;
                    return (
                      <li key={it.id} className={`px-4 py-2.5 flex items-center gap-3 ${it.kitchen_status === 'ready' ? 'opacity-50' : ''} ${isHeld ? 'bg-violet-50/60' : ''}`}>
                        <span className={`text-xl font-bold w-8 ${isHeld ? 'text-stone-400' : ''}`}>{it.qty}×</span>
                        <div className="flex-1 min-w-0">
                          <p className={`font-medium ${it.kitchen_status === 'ready' ? 'line-through' : ''} ${isHeld ? 'text-stone-500' : ''}`}>{it.name}</p>
                          {addons.length > 0 && <p className="text-xs text-stone-600">{addons.map((a) => a.name).join(', ')}</p>}
                          <p className="text-[11px] text-stone-400"><span className="capitalize">{it.station}</span> · {it.planned_prep_min ?? it.prep_time_min} min{learned && <span title={`Menu says ${it.stated} min; learned from real cooks`}> (learned)</span>}</p>
                        </div>
                        {isHeld ? (
                          <div className="flex flex-col items-end gap-1">
                            <span className="pill bg-violet-100 text-violet-800">Fires in <Countdown to={it.fire_at} /></span>
                            <form action={fireNowAction}><input type="hidden" name="item_id" value={it.id} /><input type="hidden" name="back" value={back} /><button className="text-xs underline text-stone-600">Fire now</button></form>
                          </div>
                        ) : (
                          <>
                            {it.kitchen_status === 'queued' && (
                              <form action={kitchenItemAction}><input type="hidden" name="item_id" value={it.id} /><input type="hidden" name="status" value="preparing" /><input type="hidden" name="back" value={back} /><button className="btn btn-sm">Start</button></form>
                            )}
                            {it.kitchen_status === 'preparing' && <span className="pill bg-orange-100 text-orange-800">Cooking</span>}
                            {it.kitchen_status !== 'ready' && (
                              <form action={kitchenItemAction}><input type="hidden" name="item_id" value={it.id} /><input type="hidden" name="status" value="ready" /><input type="hidden" name="back" value={back} /><button className="btn-green btn-sm">Ready</button></form>
                            )}
                            {it.kitchen_status === 'ready' && <span className="text-xs text-emerald-700 font-medium">Ready</span>}
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}
      {recent.length > 0 && (
        <div className="mt-6">
          <h2 className="text-sm uppercase tracking-wide text-stone-500 mb-2">Ready for pickup / service</h2>
          <div className="flex flex-wrap gap-2">
            {recent.map((o) => <span key={o.id} className="pill bg-emerald-100 text-emerald-800 text-sm px-3 py-1">#{o.id} · {o.table_no ? `Table ${o.table_no}` : o.customer_name} · {timeOf(o.ready_at, tz)}</span>)}
          </div>
        </div>
      )}
    </div>
  );
}
