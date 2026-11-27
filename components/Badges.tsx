import { STATUS_LABEL, type OrderStatus } from '@/lib/status';

const COLORS: Record<string, string> = {
  new: 'bg-red-100 text-red-800', accepted: 'bg-amber-100 text-amber-800', preparing: 'bg-orange-100 text-orange-800',
  ready: 'bg-emerald-100 text-emerald-800', out_for_delivery: 'bg-sky-100 text-sky-800', delivered: 'bg-stone-200 text-stone-700',
  completed: 'bg-stone-200 text-stone-700', rejected: 'bg-stone-100 text-stone-500 line-through', cancelled: 'bg-stone-100 text-stone-500 line-through',
  queued: 'bg-stone-100 text-stone-700', free: 'bg-emerald-100 text-emerald-800', busy: 'bg-sky-100 text-sky-800', off: 'bg-stone-200 text-stone-500',
};
export function StatusBadge({ status }: { status: string }) {
  const label = (STATUS_LABEL as Record<string, string>)[status] ?? status.charAt(0).toUpperCase() + status.slice(1);
  return <span className={`pill ${COLORS[status] ?? 'bg-stone-100'}`}>{label}</span>;
}
export function TypeBadge({ type }: { type: string }) {
  const m: Record<string, string> = { dine_in: 'Dine-in', takeaway: 'Takeaway', delivery: 'Delivery' };
  return <span className="pill bg-stone-100 text-stone-700">{m[type] ?? type}</span>;
}
export function VegDot({ veg }: { veg: boolean | number }) {
  return (
    <span title={veg ? 'Veg' : 'Non-veg'} className={`inline-flex h-3.5 w-3.5 items-center justify-center border ${veg ? 'border-emerald-600' : 'border-red-700'}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${veg ? 'bg-emerald-600' : 'bg-red-700'}`} />
    </span>
  );
}
export type { OrderStatus };
