import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { formatMoney } from '@/lib/billing';
import { dailyStats, ordersByHour, prepTable, syncComparison, topItems } from '@/lib/analytics';
import { runValidation } from '@/lib/validation';
import { BarChart } from '@/components/BarChart';
import { Live } from '@/components/Live';

const dayShort = (k: string) => new Date(k + 'T12:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export default async function Analytics({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requireAccess('analytics');
  const sp = await searchParams;
  const range = sp.range === '28' ? 28 : 14;
  const c = getConfig();
  const cur = c.restaurant.currency;
  const days = dailyStats(db(), c, range);
  const hours = ordersByHour(db(), c, 7);
  const top = topItems(db(), 7);
  const cmp = syncComparison(db(), c, range);
  const prep = prepTable(db(), c);
  const checks = runValidation(db(), c, 7);
  const demo = (db().prepare('SELECT COUNT(*) c FROM orders WHERE is_demo = 1').get() as any).c;
  const rev = days.reduce((t, d) => t + d.revenue, 0);
  const ord = days.reduce((t, d) => t + d.orders, 0);
  const onl = days.reduce((t, d) => t + d.online, 0);
  const pct = (x: number | null) => (x == null ? '—' : `${Math.round(x * 100)}%`);
  const maxTop = Math.max(...top.map((t) => t.qty), 1);
  const openHours = hours.filter((h) => h.hour >= 11 && h.hour <= 23);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <div><h1>Analytics</h1><p className="text-sm text-stone-500">Last {range} days, by the restaurant&apos;s calendar</p></div>
        <div className="flex items-center gap-3">
          <Live topics={['orders']} fallbackSeconds={120} />
          <div className="flex rounded-lg border border-stone-300 overflow-hidden text-sm">
            {[14, 28].map((r) => <Link key={r} href={`/analytics?range=${r}`} className={`px-3 py-1 ${range === r ? 'bg-stone-900 text-white' : 'bg-white'}`}>{r} days</Link>)}
          </div>
        </div>
      </div>
      {demo > 0 && <p className="text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2 mb-4">Includes {demo} <b>simulated demo orders</b> created by <code>npm run reset</code>, with synchronised firing off for the older half and on for the recent half. They are demo data, not real results. Run a real service and these numbers will reflect it.</p>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <div className="card p-4"><p className="text-xs uppercase tracking-wide text-stone-500">Revenue</p><p className="text-2xl font-bold">{formatMoney(rev, cur)}</p><p className="text-xs text-stone-500">{formatMoney(Math.round(rev / range), cur)} / day</p></div>
        <div className="card p-4"><p className="text-xs uppercase tracking-wide text-stone-500">Orders</p><p className="text-2xl font-bold">{ord}</p><p className="text-xs text-stone-500">avg bill {formatMoney(ord ? Math.round(rev / ord) : 0, cur)}</p></div>
        <div className="card p-4"><p className="text-xs uppercase tracking-wide text-stone-500">Direct online orders</p><p className="text-2xl font-bold">{pct(ord ? onl / ord : null)}</p><p className="text-xs text-stone-500">{onl} orders with no aggregator commission</p></div>
        <div className="card p-4"><p className="text-xs uppercase tracking-wide text-stone-500">Whole order ready within {cmp.limit} min</p><p className="text-2xl font-bold">{pct(cmp.synced.share)}</p><p className="text-xs text-stone-500">with sync ({cmp.synced.n}) vs {pct(cmp.notSynced.share)} without ({cmp.notSynced.n})</p></div>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <div className="card p-4"><h2 className="mb-2">Revenue per day</h2>
          <BarChart ariaLabel="Revenue per day" unit="money" currency={cur} bars={days.map((d) => ({ label: dayShort(d.day), value: d.revenue, tip: `${dayShort(d.day)}: ${formatMoney(d.revenue, cur)} · ${d.orders} orders` }))} />
        </div>
        <div className="card p-4"><h2 className="mb-2">Orders by hour <span className="text-sm font-normal text-stone-500">(avg per day, last 7 days)</span></h2>
          <BarChart ariaLabel="Average orders per hour" bars={openHours.map((h) => ({ label: `${h.hour % 12 || 12}${h.hour < 12 ? 'a' : 'p'}`, value: h.avg, tip: `${h.hour}:00–${h.hour + 1}:00 · ${h.avg} orders/day` }))} />
        </div>
        <div className="card p-4">
          <h2 className="mb-1">Orders ready together</h2>
          <p className="text-xs text-stone-500 mb-2">Share of multi-item orders whose items were all ready within {cmp.limit} min of each other. Target {pct(c.validation.stability_min_share ?? 0.8)}. Light bars = days with sync firing off.</p>
          <BarChart ariaLabel="Share of orders ready together per day" unit="pct" refLine={(c.validation.stability_min_share ?? 0.8) * 100} refLabel="target"
            bars={days.map((d) => ({ label: dayShort(d.day), value: d.multi ? (d.withinSpread / d.multi) * 100 : null, muted: d.synced < d.multi / 2, tip: `${dayShort(d.day)}: ${d.withinSpread}/${d.multi} orders together · ${d.synced} synced` }))} />
        </div>
        <div className="card p-4"><h2 className="mb-1">Average kitchen time</h2>
          <p className="text-xs text-stone-500 mb-2">Minutes from accepted to whole order ready</p>
          <BarChart ariaLabel="Average kitchen time per day" unit="min" bars={days.map((d) => ({ label: dayShort(d.day), value: d.avgPrep == null ? null : Math.round(d.avgPrep * 10) / 10, tip: `${dayShort(d.day)}: ${d.avgPrep?.toFixed(1) ?? '—'} min kitchen · ${d.avgDelivery?.toFixed(0) ?? '—'} min on the road` }))} />
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-4 mt-4">
        <div className="card p-4">
          <h2 className="mb-3">Top 10 dishes <span className="text-sm font-normal text-stone-500">(last 7 days)</span></h2>
          <ul className="space-y-1.5">
            {top.map((t) => (
              <li key={t.name} className="text-sm">
                <div className="flex justify-between"><span>{t.name}</span><span className="text-stone-600">{t.qty} · {formatMoney(Math.round(t.sales), cur)}</span></div>
                <div className="h-1.5 bg-stone-100 rounded-full mt-0.5"><div className="h-1.5 rounded-full" style={{ width: `${(t.qty / maxTop) * 100}%`, background: '#257de0' }} /></div>
              </li>
            ))}
          </ul>
        </div>
        <div className="card p-4 overflow-x-auto">
          <h2 className="mb-1">Prep times the kitchen has learned</h2>
          <p className="text-xs text-stone-500 mb-2">Used to time KOTs. Learned from real Start→Ready taps once there are {c.kitchen.learn_prep_time_min_samples}+ clean samples within {c.kitchen.learned_vs_stated_max_diff * 100}% of the menu time.</p>
          <table className="tbl text-xs">
            <thead><tr><th>Dish</th><th className="text-right">Menu</th><th className="text-right">Learned</th><th className="text-right">Samples</th><th>Used</th></tr></thead>
            <tbody>{prep.map((p) => (
              <tr key={p.id}><td>{p.name}</td><td className="text-right">{p.prep_time_min}m</td><td className="text-right">{p.learned.median != null ? `${p.learned.median.toFixed(1)}m` : '—'}</td><td className="text-right">{p.learned.samples}</td>
                <td title={p.learned.reason}>{p.learned.source === 'learned' ? <span className="text-emerald-700">learned</span> : <span className="text-stone-500">menu</span>}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </div>

      <div className="card p-4 mt-4 overflow-x-auto" id="validation">
        <h2 className="mb-1">Validation report <span className="text-sm font-normal text-stone-500">(PRD sections 7 &amp; 8, last 7 days)</span></h2>
        <p className="text-xs text-stone-500 mb-2">Each check uses the threshold written into config.yaml before any results were seen.</p>
        <table className="tbl">
          <thead><tr><th>Check</th><th>Result</th><th>Threshold</th><th>Status</th></tr></thead>
          <tbody>{checks.map((k) => (
            <tr key={k.name}>
              <td><span className="font-medium">{k.name}</span> <span className="text-xs text-stone-400">§{k.section}</span><span className="block text-xs text-stone-500">{k.question}</span>{k.detail && <span className="block text-[11px] text-stone-400">{k.detail}</span>}</td>
              <td className="whitespace-nowrap">{k.value}</td>
              <td className="whitespace-nowrap text-stone-600">{k.threshold}</td>
              <td className="whitespace-nowrap">{k.pass == null ? <span className="pill bg-stone-100 text-stone-600">◌ Not enough data</span> : k.pass ? <span className="pill bg-emerald-100 text-emerald-800">✓ Pass</span> : <span className="pill bg-red-100 text-red-800">✕ Fail</span>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}
