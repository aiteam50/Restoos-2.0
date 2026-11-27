import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { dailyConsumptionReport, today } from '@/lib/reports';
import { addDaysKey } from '@/lib/time';

export default async function ConsumptionReport({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requireAccess('inventory');
  const sp = await searchParams;
  const c = getConfig();
  const tz = c.restaurant.timezone;
  const t = today(tz);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? '') && sp.date! <= t ? sp.date! : t;
  const rows = dailyConsumptionReport(db(), day, tz);
  const label = new Date(day + 'T12:00:00Z').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const counted = rows.filter((r) => r.correction !== 0);
  const maxVar = c.validation.max_stock_variance ?? 0.05;
  const fmt = (n: number) => (n === 0 ? '—' : n);
  return (
    <div>
      <Link href="/inventory" className="text-sm text-stone-600 hover:underline no-print">← Inventory</Link>
      <div className="flex flex-wrap items-end justify-between gap-3 mt-1 mb-4">
        <div><h1>Daily consumption report</h1><p className="text-sm text-stone-500">{label}{day === t ? ' (so far today)' : ''} · built from the stock log, no manual audit needed</p></div>
        <form className="flex gap-2 items-center no-print">
          <Link href={`/inventory/report?date=${addDaysKey(day, -1)}`} className="btn">←</Link>
          <input type="date" name="date" defaultValue={day} max={t} className="input !w-auto" />
          <button className="btn">Go</button>
          {day < t && <Link href={`/inventory/report?date=${addDaysKey(day, 1)}`} className="btn">→</Link>}
        </form>
      </div>
      <div className="card overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Ingredient</th><th className="text-right">Opening</th><th className="text-right">+ Purchased</th><th className="text-right">− Used in orders</th><th className="text-right">− Wasted</th><th className="text-right">− Staff meals</th><th className="text-right">± Count correction</th><th className="text-right">Closing</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="font-medium">{r.name} <span className="text-xs text-stone-400">{r.unit}</span></td>
                <td className="text-right">{r.opening}</td>
                <td className="text-right text-emerald-700">{fmt(r.purchased)}</td>
                <td className="text-right">{fmt(r.consumed)}</td>
                <td className="text-right text-red-700">{fmt(r.wasted)}</td>
                <td className="text-right">{fmt(r.staff)}</td>
                <td className={`text-right ${r.variancePct != null && r.variancePct > maxVar ? 'text-red-700 font-semibold' : ''}`}>{fmt(r.correction)}{r.variancePct != null && <span className="block text-[11px] text-stone-500">{(r.variancePct * 100).toFixed(1)}% vs system</span>}</td>
                <td className="text-right font-semibold">{r.closing}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-stone-500 mt-2">
        {counted.length ? `${counted.length} ingredients were physically counted this day. ` : 'No physical count recorded this day. Use “Count correction” on the Inventory page to record one. '}
        A count that differs from the system by more than {maxVar * 100}% is shown in red (PRD section 8).
      </p>
    </div>
  );
}
