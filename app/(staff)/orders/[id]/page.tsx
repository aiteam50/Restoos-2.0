import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { formatMoney } from '@/lib/billing';
import { dateTimeOf, timeOf } from '@/lib/time';
import { orderItems } from '@/lib/orders';
import { discountAction, orderAction, payAction } from '../../../actions';
import { StatusBadge, TypeBadge } from '@/components/Badges';
import { Flash } from '@/components/Flash';
import { PrintButton } from '@/components/PrintButton';

export default async function OrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  await requireAccess('orders');
  const { id } = await params;
  const o = db().prepare('SELECT o.*, r.name rider FROM orders o LEFT JOIN riders r ON r.id = o.rider_id WHERE o.id = ?').get(Number(id)) as any;
  if (!o) notFound();
  const c = getConfig();
  const tz = c.restaurant.timezone;
  const cur = c.restaurant.currency;
  const items = orderItems(db(), o.id);
  const back = `/orders/${o.id}`;
  const closed = ['rejected', 'cancelled'].includes(o.status);
  const timeline = [
    ['Placed', o.created_at], ['Accepted', o.accepted_at], ['Ready', o.ready_at], ['Picked up', o.picked_at],
    ['Delivered', o.delivered_at], ['Completed', o.completed_at], ['Rejected', o.rejected_at], ['Paid', o.paid_at],
  ].filter(([, t]) => t) as [string, string][];

  return (
    <div>
      <div className="no-print flex items-center justify-between mb-4">
        <Link href="/orders" className="text-sm text-stone-600 hover:underline">← Orders</Link>
        <div className="flex gap-2"><PrintButton /></div>
      </div>
      <Flash sp={await searchParams} />
      <div className="grid lg:grid-cols-[1fr_340px] gap-5">
        <div className="card p-6 print-area max-w-2xl">
          <div className="text-center border-b border-dashed border-stone-300 pb-4">
            <p className="font-bold text-lg">{c.restaurant.name}</p>
            <p className="text-xs text-stone-500">{c.restaurant.address} · {c.restaurant.phone}</p>
            <p className="text-xs text-stone-500 mt-2">Bill for order #{o.id} · {dateTimeOf(o.created_at, tz)}</p>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm py-3 border-b border-dashed border-stone-300">
            <span><TypeBadge type={o.type} /></span>
            {o.customer_name && <span>{o.customer_name}</span>}
            {o.phone && <span>{o.phone}</span>}
            {o.table_no && <span>Table {o.table_no}</span>}
            {o.type === 'delivery' && <span className="w-full text-stone-600">{o.address}</span>}
          </div>
          <table className="w-full text-sm mt-3">
            <thead><tr className="text-xs text-stone-500"><th className="text-left font-medium pb-1">Item</th><th className="text-right font-medium">Qty</th><th className="text-right font-medium">Rate</th><th className="text-right font-medium">Amount</th></tr></thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.id} className="align-top">
                  <td className="py-1">{it.name}{it.addons.length > 0 && <span className="block text-xs text-stone-500">+ {it.addons.map((a: { name: string; price: number }) => a.price ? `${a.name} (${formatMoney(a.price, cur)})` : a.name).join(', ')}</span>}</td>
                  <td className="text-right">{it.qty}</td><td className="text-right">{formatMoney(it.unit_price + it.addons_total, cur)}</td><td className="text-right">{formatMoney(it.line_total, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="border-t border-dashed border-stone-300 mt-3 pt-3 text-sm space-y-1">
            <Row k="Subtotal" v={formatMoney(o.subtotal, cur)} />
            {o.discount > 0 && <Row k="Discount" v={`− ${formatMoney(o.discount, cur)}`} />}
            <Row k={`GST (${c.billing.tax_percent}%)`} v={formatMoney(o.tax, cur)} />
            {o.packaging > 0 && <Row k="Packaging" v={formatMoney(o.packaging, cur)} />}
            <div className="flex justify-between font-bold text-base pt-1 border-t border-stone-200"><span>Total</span><span>{formatMoney(o.total, cur)}</span></div>
            <p className="text-xs text-stone-500 pt-1">{o.paid ? `Paid by ${o.payment_method.toUpperCase()} · ${timeOf(o.paid_at, tz)}` : 'Not paid yet'}</p>
          </div>
          {o.notes && <p className="text-xs mt-3 text-stone-600">Note: {o.notes}</p>}
          <p className="text-center text-xs text-stone-400 mt-5">Thank you! Visit again.</p>
        </div>

        <div className="no-print space-y-4">
          <div className="card p-4">
            <div className="flex items-center justify-between"><h2>Status</h2><StatusBadge status={o.status} /></div>
            {o.reject_reason && <p className="text-sm text-stone-600 mt-1">Reason: {o.reject_reason}</p>}
            {o.rider && <p className="text-sm mt-1">Rider: {o.rider}</p>}
            <ul className="text-xs text-stone-600 mt-3 space-y-0.5">{timeline.map(([k, t]) => <li key={k} className="flex justify-between"><span>{k}</span><span>{timeOf(t, tz)}</span></li>)}</ul>
            <div className="flex flex-wrap gap-2 mt-3">
              {o.status === 'new' && <ActionBtn id={o.id} back={back} action="accept" label="Accept" cls="btn-green" />}
              {o.status === 'ready' && o.type !== 'delivery' && <ActionBtn id={o.id} back={back} action="complete" label={o.type === 'dine_in' ? 'Mark served' : 'Mark handed over'} cls="btn-green" />}
              {['accepted', 'preparing', 'ready'].includes(o.status) && <ActionBtn id={o.id} back={back} action="cancel" label="Cancel order" cls="btn-danger" />}
              {o.type === 'delivery' && ['accepted', 'preparing', 'ready', 'out_for_delivery'].includes(o.status) && <Link href="/delivery" className="btn">Delivery screen</Link>}
            </div>
          </div>
          {!o.paid && !closed && (
            <div className="card p-4 space-y-4">
              <h2>Payment</h2>
              <form action={discountAction} className="flex items-end gap-2">
                <input type="hidden" name="id" value={o.id} />
                <div className="flex-1"><label className="label">Discount ({cur}, flat)</label><input name="discount" type="number" min="0" step="1" defaultValue={o.discount} className="input" /></div>
                <button className="btn">Apply</button>
              </form>
              <form action={payAction} className="space-y-2">
                <input type="hidden" name="id" value={o.id} />
                <label className="label">Payment method</label>
                <div className="grid grid-cols-3 gap-2">
                  {['cash', 'upi', 'card'].map((m, i) => (
                    <label key={m} className="flex items-center justify-center gap-1 border border-stone-300 rounded-lg py-2 text-sm cursor-pointer has-[:checked]:border-brand has-[:checked]:bg-brand-light">
                      <input type="radio" name="method" value={m} defaultChecked={i === 0} className="accent-brand" />{m.toUpperCase()}
                    </label>
                  ))}
                </div>
                <button className="btn-primary w-full py-2">Mark paid · {formatMoney(o.total, cur)}</button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between"><span className="text-stone-600">{k}</span><span>{v}</span></div>;
}
function ActionBtn({ id, back, action, label, cls }: { id: number; back: string; action: string; label: string; cls: string }) {
  return (
    <form action={orderAction}>
      <input type="hidden" name="id" value={id} /><input type="hidden" name="action" value={action} /><input type="hidden" name="back" value={back} />
      <button className={cls}>{label}</button>
    </form>
  );
}
