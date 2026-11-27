import type { DB } from './sqlite';
import type { AppConfig } from './config';
import { addDaysKey, dayKey, localToIso, minutesBetween } from './time';
import { learnedPrep, isBatchTap } from './kitchen';

export type DayStat = {
  day: string; revenue: number; orders: number; online: number; avgPrep: number | null; avgDelivery: number | null;
  multi: number; withinSpread: number; synced: number;
};

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Ready-time spread (minutes) of each multi-item order: last item ready minus first item ready. */
export function readySpreads(d: DB, sinceIso: string) {
  const rows = d.prepare(`SELECT o.id, o.sync_firing, o.created_at, MIN(oi.ready_at) first, MAX(oi.ready_at) last, COUNT(*) n
    FROM orders o JOIN order_items oi ON oi.order_id = o.id
    WHERE o.created_at >= ? AND o.ready_at IS NOT NULL AND oi.ready_at IS NOT NULL GROUP BY o.id HAVING n >= 2`).all(sinceIso) as any[];
  return rows.map((r) => ({ id: r.id as number, synced: !!r.sync_firing, created_at: r.created_at as string, spread: minutesBetween(r.first, r.last)! }));
}

export function dailyStats(d: DB, cfg: AppConfig, days: number, now = new Date()): DayStat[] {
  const tz = cfg.restaurant.timezone;
  const today = dayKey(now, tz);
  const first = addDaysKey(today, -(days - 1));
  const since = localToIso(first, 0, 0, tz);
  const orders = d.prepare(`SELECT * FROM orders WHERE created_at >= ? AND status NOT IN ('rejected','cancelled')`).all(since) as any[];
  const spreads = readySpreads(d, since);
  const limit = cfg.validation.stability_ready_spread_min ?? 3;
  const out: DayStat[] = [];
  for (let i = 0; i < days; i++) {
    const day = addDaysKey(first, i);
    const os = orders.filter((o) => dayKey(o.created_at, tz) === day);
    const sp = spreads.filter((s) => dayKey(s.created_at, tz) === day);
    out.push({
      day,
      revenue: Math.round(os.filter((o) => o.paid).reduce((t, o) => t + o.total, 0)),
      orders: os.length,
      online: os.filter((o) => o.source === 'online').length,
      avgPrep: avg(os.map((o) => minutesBetween(o.accepted_at, o.ready_at)).filter((x): x is number => x != null)),
      avgDelivery: avg(os.map((o) => minutesBetween(o.picked_at, o.delivered_at)).filter((x): x is number => x != null)),
      multi: sp.length,
      withinSpread: sp.filter((s) => s.spread <= limit).length,
      synced: sp.filter((s) => s.synced).length,
    });
  }
  return out;
}

export function ordersByHour(d: DB, cfg: AppConfig, days: number, now = new Date()) {
  const tz = cfg.restaurant.timezone;
  const since = new Date(now.getTime() - days * 86400000).toISOString();
  const rows = d.prepare(`SELECT created_at FROM orders WHERE created_at >= ? AND status NOT IN ('rejected','cancelled')`).all(since) as any[];
  const counts = new Array(24).fill(0);
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false });
  for (const r of rows) counts[Number(fmt.format(new Date(r.created_at))) % 24]++;
  return counts.map((c, h) => ({ hour: h, avg: Math.round((c / days) * 10) / 10 }));
}

export function topItems(d: DB, days: number, now = new Date()) {
  const since = new Date(now.getTime() - days * 86400000).toISOString();
  return d.prepare(`SELECT oi.name, SUM(oi.qty) qty, SUM(oi.line_total) sales FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE o.created_at >= ? AND o.status NOT IN ('rejected','cancelled') GROUP BY oi.name ORDER BY qty DESC LIMIT 10`).all(since) as any[];
}

/** Synced vs not-synced multi-item orders: how often a whole order is ready within the spread limit. */
export function syncComparison(d: DB, cfg: AppConfig, days: number, now = new Date()) {
  const since = new Date(now.getTime() - days * 86400000).toISOString();
  const sp = readySpreads(d, since);
  const limit = cfg.validation.stability_ready_spread_min ?? 3;
  const group = (synced: boolean) => {
    const g = sp.filter((s) => s.synced === synced);
    return { n: g.length, share: g.length ? g.filter((s) => s.spread <= limit).length / g.length : null, median: median(g.map((s) => s.spread)) };
  };
  return { limit, synced: group(true), notSynced: group(false) };
}

export function prepTable(d: DB, cfg: AppConfig) {
  const items = d.prepare('SELECT id, name, prep_time_min FROM menu_items WHERE active = 1 ORDER BY name').all() as any[];
  return items.map((i) => ({ ...i, learned: learnedPrep(d, i.id, i.prep_time_min, cfg.kitchen) }));
}

export function batchTapShare(d: DB, cfg: AppConfig, sinceIso: string) {
  const rows = d.prepare(`SELECT started_at, ready_at, COALESCE(planned_prep_min, prep_time_min) expected FROM order_items WHERE ready_at >= ? AND started_at IS NOT NULL`).all(sinceIso) as any[];
  const flagged = rows.filter((r) => isBatchTap(minutesBetween(r.started_at, r.ready_at)!, r.expected, cfg.kitchen.batch_tap_ratio)).length;
  return { n: rows.length, flagged, share: rows.length ? flagged / rows.length : null };
}
