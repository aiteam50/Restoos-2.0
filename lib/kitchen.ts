import type { DB } from './sqlite';
import type { AppConfig } from './config';

type KitchenCfg = AppConfig['kitchen'];

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const minutes = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 60000;

/** True when a cook was recorded implausibly fast: the chef tapped late or tapped several items at once. */
export function isBatchTap(cookMin: number, expectedMin: number, ratio: number) {
  return cookMin < expectedMin * ratio;
}

export type LearnedPrep = { minutes: number; source: 'learned' | 'stated'; samples: number; median: number | null; reason: string };

/**
 * PRD section 6: use the learned prep time only with enough real samples that also agree with
 * the menu's stated time; otherwise fall back to the stated time.
 */
export function learnedPrep(d: DB, itemId: number, stated: number, cfg: KitchenCfg): LearnedPrep {
  const rows = d.prepare(`SELECT started_at, ready_at, COALESCE(planned_prep_min, prep_time_min) expected FROM order_items
    WHERE item_id = ? AND started_at IS NOT NULL AND ready_at IS NOT NULL ORDER BY ready_at DESC LIMIT ?`).all(itemId, cfg.learn_window) as any[];
  const cooks = rows
    .map((r) => ({ cook: minutes(r.started_at, r.ready_at), expected: r.expected as number }))
    .filter((r) => r.cook > 0 && !isBatchTap(r.cook, r.expected, cfg.batch_tap_ratio))
    .map((r) => r.cook);
  if (cooks.length < cfg.learn_prep_time_min_samples) {
    return { minutes: stated, source: 'stated', samples: cooks.length, median: cooks.length ? median(cooks) : null, reason: `only ${cooks.length} clean samples (need ${cfg.learn_prep_time_min_samples})` };
  }
  const m = median(cooks);
  if (Math.abs(m - stated) / stated > cfg.learned_vs_stated_max_diff) {
    return { minutes: stated, source: 'stated', samples: cooks.length, median: m, reason: `learned ${m.toFixed(1)} min is more than ${cfg.learned_vs_stated_max_diff * 100}% away from stated ${stated} min — check the menu` };
  }
  return { minutes: Math.round(m * 10) / 10, source: 'learned', samples: cooks.length, median: m, reason: `median of last ${cooks.length} cooks` };
}

export type FiringPlan = { fireAt: Map<number, Date>; targetReadyAt: Date; synced: boolean; override: string };

/**
 * Pure planner (PRD F-10). The longest item fires now; each shorter item fires later so it finishes
 * `bufferMin` before the longest one. Overloaded stations or sync switched off → everything fires now.
 */
export function planFiring(
  lines: { id: number; prep: number; station: string }[],
  opts: { now: Date; bufferMin: number; sync: boolean; stationLoad: Map<string, number>; stationLimit: number },
): FiringPlan {
  const maxPrep = Math.max(...lines.map((l) => l.prep));
  const target = new Date(opts.now.getTime() + maxPrep * 60000);
  const allNow = (override: string): FiringPlan => ({ fireAt: new Map(lines.map((l) => [l.id, opts.now])), targetReadyAt: target, synced: false, override });
  if (!opts.sync) return allNow('sync firing is switched off');
  if (lines.length < 2) return allNow('');
  const newPerStation = new Map<string, number>();
  for (const l of lines) newPerStation.set(l.station, (newPerStation.get(l.station) ?? 0) + 1);
  for (const [st, n] of newPerStation) {
    const load = (opts.stationLoad.get(st) ?? 0) + n;
    if (load > opts.stationLimit) return allNow(`${st} station has ${load} open items (limit ${opts.stationLimit}) — fired everything at once`);
  }
  const fireAt = new Map<number, Date>();
  for (const l of lines) {
    const delay = Math.max(0, maxPrep - l.prep - opts.bufferMin);
    fireAt.set(l.id, new Date(opts.now.getTime() + delay * 60000));
  }
  return { fireAt, targetReadyAt: target, synced: true, override: '' };
}

/** Plans and stores fire times for an order that has just been accepted. */
export function fireOrder(d: DB, orderId: number, cfg: KitchenCfg, now = new Date()) {
  const lines = d.prepare(`SELECT oi.id, oi.item_id, oi.station, m.prep_time_min stated FROM order_items oi JOIN menu_items m ON m.id = oi.item_id WHERE oi.order_id = ?`).all(orderId) as any[];
  if (!lines.length) return null;
  const load = new Map<string, number>();
  for (const r of d.prepare(`SELECT oi.station, COUNT(*) n FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.status IN ('accepted','preparing') AND oi.kitchen_status != 'ready' AND o.id != ? GROUP BY oi.station`).all(orderId) as any[]) load.set(r.station, r.n);
  const preps = lines.map((l) => ({ id: l.id as number, station: l.station as string, prep: learnedPrep(d, l.item_id, l.stated, cfg).minutes }));
  const plan = planFiring(preps, { now, bufferMin: cfg.kot_buffer_min, sync: cfg.sync_firing, stationLoad: load, stationLimit: cfg.station_queue_limit });
  const upd = d.prepare('UPDATE order_items SET fire_at = ?, planned_prep_min = ? WHERE id = ?');
  for (const p of preps) upd.run(plan.fireAt.get(p.id)!.toISOString(), p.prep, p.id);
  d.prepare('UPDATE orders SET sync_firing = ?, sync_override = ? WHERE id = ?').run(plan.synced ? 1 : 0, plan.override, orderId);
  return plan;
}

/** Chef override: send a held item to the kitchen now. */
export function fireNow(d: DB, orderItemId: number) {
  d.prepare(`UPDATE order_items SET fire_at = ? WHERE id = ? AND kitchen_status = 'queued'`).run(new Date().toISOString(), orderItemId);
}
