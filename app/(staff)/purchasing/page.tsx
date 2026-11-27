import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { formatMoney } from '@/lib/billing';
import { dateTimeOf } from '@/lib/time';
import { evaluateReorders, type ReorderEval } from '@/lib/purchasing';
import { whatsappLink, mailtoLink } from '@/lib/links';
import { addToPoAction, aiRewriteAction, approvePoAction, receivePoAction, skipPoAction } from '../../actions';
import { Flash } from '@/components/Flash';
import { Live } from '@/components/Live';

function Signals({ s }: { s: { level: any; trend: any; weekday: any } }) {
  const chip = (label: string, x: { fired: boolean; value: number | null; note: string }) => (
    <span title={x.note} className={`pill cursor-help ${x.value == null && label !== 'Level' ? 'bg-stone-100 text-stone-400' : x.fired ? 'bg-red-100 text-red-800' : 'bg-emerald-50 text-emerald-700'}`}>
      {x.fired ? '▲' : '·'} {label}
    </span>
  );
  return <span className="inline-flex flex-wrap gap-1">{chip('Level', s.level)}{chip('7-day', s.trend)}{chip('Weekday', s.weekday)}</span>;
}

const dayLabel = (k: string) => new Date(k + 'T12:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

export default async function Purchasing({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requireAccess('purchasing');
  const c = getConfig();
  const tz = c.restaurant.timezone;
  const cur = c.restaurant.currency;
  const aiOn = !!process.env[c.ai.api_key_env];
  const evals = evaluateReorders(db(), c);
  const byId = new Map(evals.map((e) => [e.id, e]));
  const pos = db().prepare(`SELECT p.*, v.name vendor, v.phone, v.email, u.name approver FROM purchase_orders p JOIN vendors v ON v.id = p.vendor_id LEFT JOIN users u ON u.id = p.approved_by
    WHERE p.status IN ('draft','sent') ORDER BY p.status, p.id`).all() as any[];
  const items = db().prepare(`SELECT pi.*, i.name, i.unit, i.cost_per_unit FROM po_items pi JOIN ingredients i ON i.id = pi.ingredient_id
    WHERE pi.po_id IN (SELECT id FROM purchase_orders WHERE status IN ('draft','sent')) ORDER BY i.name`).all() as any[];
  const history = db().prepare(`SELECT p.*, v.name vendor, (SELECT COUNT(*) FROM po_items WHERE po_id = p.id) n FROM purchase_orders p JOIN vendors v ON v.id = p.vendor_id
    WHERE p.status IN ('received','skipped') ORDER BY COALESCE(p.received_at, p.skipped_at) DESC LIMIT 12`).all() as any[];
  const onPo = new Set(items.map((i) => i.ingredient_id));
  const watch = evals.filter((e) => e.decision !== 'ok' && !onPo.has(e.id));
  const drafts = pos.filter((p) => p.status === 'draft');
  const sent = pos.filter((p) => p.status === 'sent');

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <div>
          <h1>Purchasing</h1>
          <p className="text-sm text-stone-500 max-w-3xl">
            When an ingredient runs low, RestroOS drafts an order to its vendor. It checks three signals: stock vs reorder level, the last 7 days of use,
            and use on the same weekday. It drafts only when at least {c.decisions.min_agreeing} agree. Nothing goes to a vendor until a manager approves it.
          </p>
        </div>
        <div className="text-right space-y-1">
          <Live topics={['purchasing', 'stock']} />
          <p className={`text-xs ${aiOn ? 'text-emerald-700' : 'text-stone-500'}`}>{aiOn ? `✨ AI writes vendor messages (${c.ai.model})` : `AI messages off: set ${c.ai.api_key_env} to enable. Template is used.`}</p>
        </div>
      </div>
      <Flash sp={await searchParams} />

      <h2 className="mb-2">Waiting for approval <span className="text-stone-400 font-normal">({drafts.length})</span></h2>
      {drafts.length === 0 && <p className="card p-4 text-sm text-stone-500 mb-6">No drafts. New ones appear here automatically when stock runs low.</p>}
      <div className="grid xl:grid-cols-2 gap-4 mb-8">
        {drafts.map((p) => {
          const lines = items.filter((i) => i.po_id === p.id);
          const est = lines.reduce((t, l) => t + l.qty * l.cost_per_unit, 0);
          return (
            <form key={p.id} id={`po-${p.id}`} action={approvePoAction} className="card p-4 border-amber-300">
              <input type="hidden" name="id" value={p.id} />
              <div className="flex justify-between items-start gap-2">
                <div><p className="font-semibold">PO #{p.id} · {p.vendor}</p><p className="text-xs text-stone-500">Needed by {dayLabel(p.required_by)} · drafted {dateTimeOf(p.created_at, tz)}</p></div>
                <span className="text-sm text-stone-600 whitespace-nowrap">≈ {formatMoney(Math.round(est), cur)}</span>
              </div>
              <table className="tbl mt-3">
                <thead><tr><th>Item</th><th>Why</th><th className="text-right">Suggested</th><th className="text-right w-28">Order</th></tr></thead>
                <tbody>
                  {lines.map((l) => {
                    const e = byId.get(l.ingredient_id) as ReorderEval | undefined;
                    return (
                      <tr key={l.id}>
                        <td className="font-medium">{l.name}<span className="block text-xs text-stone-500 font-normal">{e ? `${e.effective} ${l.unit} free${e.daysLeft != null ? ` · ~${e.daysLeft} days left` : ''}` : ''}</span></td>
                        <td>{e && <Signals s={e.signals} />}</td>
                        <td className="text-right whitespace-nowrap text-stone-500">{l.suggested_qty} {l.unit}</td>
                        <td className="text-right"><span className="inline-flex items-center gap-1"><input name={`qty_${l.id}`} type="number" step="any" min="0" defaultValue={l.qty} className="input !w-20 !py-1 text-right" />{l.unit}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {lines.some((l) => byId.get(l.ingredient_id)?.decision === 'ok') && (
                <p className="text-xs text-amber-800 bg-amber-50 rounded px-2 py-1 mt-1">Stock has recovered for {lines.filter((l) => byId.get(l.ingredient_id)?.decision === 'ok').map((l) => l.name).join(', ')} since this was drafted (for example, a manual stock-in). Consider setting it to 0 or skipping.</p>
              )}
              <p className="text-[11px] text-stone-500 mt-1">Set a quantity to 0 to drop that item. Hover a signal to see its numbers.</p>
              <label className="label mt-3">Message to vendor <span className="font-normal text-stone-400">({p.message_source === 'ai' ? 'written by AI' : p.message_source === 'edited' ? 'edited' : 'template'})</span></label>
              <textarea name="message" defaultValue={p.message} rows={7} className="input font-mono text-xs" />
              <div className="flex flex-wrap gap-2 mt-3">
                <button className="btn-primary">Approve</button>
                <button formAction={aiRewriteAction} className="btn" title={aiOn ? 'Ask Claude to word the message' : `Set ${c.ai.api_key_env} to enable`}>✨ Rewrite with AI</button>
                <button formAction={skipPoAction} className="btn-danger">Skip</button>
              </div>
            </form>
          );
        })}
      </div>

      <h2 className="mb-2">Approved, awaiting delivery <span className="text-stone-400 font-normal">({sent.length})</span></h2>
      {sent.length === 0 && <p className="card p-4 text-sm text-stone-500 mb-6">Nothing on order.</p>}
      <div className="grid xl:grid-cols-2 gap-4 mb-8">
        {sent.map((p) => {
          const lines = items.filter((i) => i.po_id === p.id);
          return (
            <form key={p.id} id={`po-${p.id}`} action={receivePoAction} className="card p-4 border-sky-300">
              <input type="hidden" name="id" value={p.id} />
              <div className="flex justify-between items-start gap-2">
                <div><p className="font-semibold">PO #{p.id} · {p.vendor}</p><p className="text-xs text-stone-500">Needed by {dayLabel(p.required_by)} · approved by {p.approver} {dateTimeOf(p.approved_at, tz)}{p.edited ? ' · quantities edited' : ''}</p></div>
              </div>
              <div className="flex flex-wrap gap-2 mt-3">
                {p.phone && <a target="_blank" rel="noreferrer" href={whatsappLink(p.phone, p.message)} className="btn bg-emerald-50 border-emerald-300 text-emerald-800">Send on WhatsApp ↗</a>}
                {p.email && <a href={mailtoLink(p.email, `Purchase order #${p.id} from ${c.restaurant.name}`, p.message)} className="btn">Send by email ↗</a>}
              </div>
              <details className="mt-2"><summary className="text-xs text-stone-500 cursor-pointer">Message</summary><pre className="text-xs whitespace-pre-wrap bg-stone-50 rounded p-2 mt-1">{p.message}</pre></details>
              <table className="tbl mt-3">
                <thead><tr><th>Item</th><th className="text-right">Ordered</th><th className="text-right w-32">Received</th></tr></thead>
                <tbody>{lines.map((l) => (
                  <tr key={l.id}><td>{l.name}</td><td className="text-right">{l.qty} {l.unit}</td>
                    <td className="text-right"><span className="inline-flex items-center gap-1"><input name={`qty_${l.id}`} type="number" step="any" min="0" defaultValue={l.qty} className="input !w-20 !py-1 text-right" />{l.unit}</span></td></tr>
                ))}</tbody>
              </table>
              <button className="btn-green mt-3">Goods received: add to stock</button>
            </form>
          );
        })}
      </div>

      <div className="grid xl:grid-cols-[1fr_380px] gap-5">
        <div className="card overflow-x-auto">
          <div className="px-4 pt-4"><h2>Watch list</h2><p className="text-xs text-stone-500">Low on at least one signal, but not enough agreement to draft automatically. You can add an item to a draft yourself.</p></div>
          <table className="tbl mt-2">
            <thead><tr><th>Ingredient</th><th className="text-right">Free stock</th><th>Signals</th><th>Vendor</th><th></th></tr></thead>
            <tbody>
              {watch.map((e) => (
                <tr key={e.id}>
                  <td className="font-medium">{e.name}<span className="block text-xs text-stone-500 font-normal">{e.avg7 != null ? `uses ~${e.avg7} ${e.unit}/day` : 'no usage history yet'}</span></td>
                  <td className="text-right whitespace-nowrap">{e.effective} {e.unit}<span className="block text-xs text-stone-500">reorder at {e.reorder_level}</span></td>
                  <td><Signals s={e.signals} /></td>
                  <td className="text-stone-600">{e.vendor_name ?? <Link href="/inventory" className="text-red-700 underline">set vendor</Link>}</td>
                  <td className="text-right">{e.vendor_id && <form action={addToPoAction}><input type="hidden" name="ingredient_id" value={e.id} /><button className="btn btn-sm whitespace-nowrap">Add to PO</button></form>}</td>
                </tr>
              ))}
              {watch.length === 0 && <tr><td colSpan={5} className="text-stone-500">Nothing to watch.</td></tr>}
            </tbody>
          </table>
          <details className="px-4 pb-4">
            <summary className="text-sm text-stone-600 cursor-pointer mt-3">All ingredients: signal readings</summary>
            <table className="tbl mt-2 text-xs">
              <thead><tr><th>Ingredient</th><th className="text-right">Free</th><th className="text-right">7-day avg/day</th><th className="text-right">Weekday avg</th><th className="text-right">Days left</th><th>Decision</th></tr></thead>
              <tbody>{evals.map((e) => (
                <tr key={e.id}><td>{e.name}</td><td className="text-right">{e.effective} {e.unit}</td><td className="text-right">{e.avg7 ?? '—'}</td><td className="text-right">{e.weekday ?? '—'}</td><td className="text-right">{e.daysLeft ?? '—'}</td>
                  <td><span className={`pill ${e.decision === 'reorder' ? 'bg-red-100 text-red-800' : e.decision === 'watch' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-50 text-emerald-700'}`}>{e.decision} ({e.agree}/3)</span></td></tr>
              ))}</tbody>
            </table>
          </details>
        </div>
        <div className="card p-4">
          <h2 className="mb-2">Recent</h2>
          <ul className="text-sm divide-y divide-stone-100">
            {history.map((p) => (
              <li key={p.id} className="py-1.5 flex justify-between gap-2">
                <span>#{p.id} · {p.vendor}<span className="block text-xs text-stone-500">{p.n} items{p.edited ? ' · edited' : ''}{p.is_demo ? ' · demo' : ''}</span></span>
                <span className={`text-xs ${p.status === 'received' ? 'text-emerald-700' : 'text-stone-500'}`}>{p.status} {dateTimeOf(p.received_at ?? p.skipped_at, tz)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
