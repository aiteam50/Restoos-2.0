import type { DB } from './sqlite';
import type { AppConfig } from './config';
import { batchTapShare, syncComparison } from './analytics';
import { lineRequirements } from './stock';
import { minutesSince } from './time';

export type Check = { section: string; name: string; question: string; value: string; threshold: string; pass: boolean | null; detail?: string };
const pct = (x: number | null) => (x == null ? '—' : `${(x * 100).toFixed(1)}%`);

/**
 * PRD sections 7 and 8: the checks a result must pass to count, each against the threshold in config.yaml.
 * pass = null means there is not enough data yet to judge.
 */
export function runValidation(d: DB, cfg: AppConfig, days = 7, now = new Date()): Check[] {
  const v = cfg.validation;
  const since = new Date(now.getTime() - days * 86400000).toISOString();
  const checks: Check[] = [];

  // Lost orders: accepted but never touched by the kitchen for 2 hours, or with no KOT lines at all.
  const stuck = d.prepare(`SELECT o.id, o.accepted_at FROM orders o WHERE o.status IN ('accepted','preparing') AND o.accepted_at < ?
    AND NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.started_at IS NOT NULL)`).all(new Date(now.getTime() - 2 * 3600000).toISOString()) as any[];
  const noLines = d.prepare(`SELECT COUNT(*) c FROM orders o WHERE o.status != 'rejected' AND NOT EXISTS (SELECT 1 FROM order_items WHERE order_id = o.id)`).get() as any;
  const lost = stuck.length + noLines.c;
  checks.push({ section: '8', name: 'Lost orders', question: 'Did every accepted order reach the kitchen?', value: String(lost), threshold: `≤ ${v.max_lost_orders ?? 0}`, pass: lost <= (v.max_lost_orders ?? 0), detail: stuck.length ? `Orders ${stuck.map((s) => '#' + s.id).join(', ')} accepted over 2 h ago with no kitchen activity` : undefined });

  const waiting = d.prepare(`SELECT id, created_at FROM orders WHERE status = 'new'`).all() as any[];
  const late = waiting.filter((o) => minutesSince(o.created_at, now) > cfg.orders.new_order_alert_min);
  checks.push({ section: '2 (US-3)', name: 'Orders waiting in New', question: `Is any order waiting more than ${cfg.orders.new_order_alert_min} min to be accepted?`, value: String(late.length), threshold: '0', pass: late.length === 0, detail: late.length ? late.map((o) => `#${o.id}`).join(', ') : undefined });

  const cmp = syncComparison(d, cfg, days, now);
  checks.push({ section: '7 (stability)', name: 'Whole order ready together', question: `Share of synced multi-item orders whose items were ready within ${cmp.limit} min of each other`, value: `${pct(cmp.synced.share)} of ${cmp.synced.n}`, threshold: `≥ ${pct(v.stability_min_share ?? 0.8)}`, pass: cmp.synced.n < 10 ? null : (cmp.synced.share ?? 0) >= (v.stability_min_share ?? 0.8), detail: cmp.notSynced.n ? `Without sync: ${pct(cmp.notSynced.share)} of ${cmp.notSynced.n}` : undefined });

  const bt = batchTapShare(d, cfg, since);
  checks.push({ section: '8', name: 'Batch / late taps', question: 'Are kitchen timestamps trustworthy (not tapped in batches)?', value: `${pct(bt.share)} of ${bt.n} items`, threshold: `≤ ${pct(v.max_batch_tap_share ?? 0.2)}`, pass: bt.n < 20 ? null : (bt.share ?? 0) <= (v.max_batch_tap_share ?? 0.2), detail: 'Cooks recorded shorter than ' + Math.round(cfg.kitchen.batch_tap_ratio * 100) + '% of expected prep. These are left out when learning prep times.' });

  // External: physical counts vs system (count corrections)
  const corr = d.prepare(`SELECT m.qty, i.stock, m.created_at, i.name, m.ingredient_id FROM stock_movements m JOIN ingredients i ON i.id = m.ingredient_id WHERE m.type = 'correction' AND m.created_at >= ?`).all(since) as any[];
  const variances = corr.map((c) => {
    const after = d.prepare('SELECT COALESCE(SUM(qty),0) s FROM stock_movements WHERE ingredient_id = ? AND created_at > ?').get(c.ingredient_id, c.created_at) as any;
    const counted = c.stock - after.s;
    const system = counted - c.qty;
    return system > 0 ? Math.abs(c.qty) / system : 0;
  });
  const meanVar = variances.length ? variances.reduce((a, b) => a + b, 0) / variances.length : null;
  checks.push({ section: '7 (external)', name: 'Stock matches the shelf', question: 'Average difference between physical counts and system stock', value: `${pct(meanVar)} over ${variances.length} counts`, threshold: `≤ ${pct(v.max_stock_variance ?? 0.05)}`, pass: variances.length === 0 ? null : (meanVar ?? 0) <= (v.max_stock_variance ?? 0.05), detail: variances.length ? `Worst single count: ${pct(Math.max(...variances))}` : 'Record a “Count correction” on the Inventory page to run this check.' });

  // Internal: consumption = recipe × qty for every cooked line
  const lines = d.prepare(`SELECT oi.id, oi.item_id, oi.qty, oi.addons_json FROM order_items oi WHERE oi.ready_at >= ?`).all(since) as any[];
  let mismatch = 0, short = 0;
  const moves = d.prepare(`SELECT ingredient_id, -qty q, reason FROM stock_movements WHERE order_item_id = ? AND type = 'consumption'`);
  for (const l of lines) {
    const need = lineRequirements(d, l);
    const got = new Map((moves.all(l.id) as any[]).map((m) => [m.ingredient_id, m]));
    for (const [ing, q] of need) {
      const m = got.get(ing);
      if (!m) { mismatch++; continue; }
      if (Math.abs(m.q - q) > 1e-6) { if (/short by/.test(m.reason)) short++; else mismatch++; }
    }
  }
  const neg = (d.prepare('SELECT COUNT(*) c FROM ingredients WHERE stock < 0').get() as any).c;
  const order = (d.prepare(`SELECT COUNT(*) c FROM orders WHERE status = 'delivered' AND created_at >= ? AND NOT (accepted_at <= ready_at AND ready_at <= picked_at AND picked_at <= delivered_at)`).get(since) as any).c;
  const internal = mismatch + neg + order;
  checks.push({ section: '7 (internal)', name: 'Data is consistent', question: 'Consumption = recipe × qty sold; no negative stock; delivery timestamps in order', value: String(internal), threshold: `≤ ${v.internal_max_violations ?? 0}`, pass: internal <= (v.internal_max_violations ?? 0), detail: `${lines.length} cooked lines checked · ${mismatch} recipe mismatches · ${neg} negative stock · ${order} out-of-order deliveries${short ? ` · ${short} deductions short of stock (shown in variance)` : ''}. Recipes edited after cooking also show as mismatches.` });

  const pos = d.prepare(`SELECT edited FROM purchase_orders WHERE approved_at >= ?`).all(new Date(now.getTime() - 30 * 86400000).toISOString()) as any[];
  const editRate = pos.length ? pos.filter((p) => p.edited).length / pos.length : null;
  checks.push({ section: '8', name: 'AI-drafted POs needing edits', question: 'Share of approved purchase orders where the manager changed quantities (last 30 days)', value: `${pct(editRate)} of ${pos.length}`, threshold: `≤ ${pct(v.max_po_edit_rate ?? 0.3)}`, pass: pos.length < 5 ? null : (editRate ?? 0) <= (v.max_po_edit_rate ?? 0.3) });

  return checks;
}
