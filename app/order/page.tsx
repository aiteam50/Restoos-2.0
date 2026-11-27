import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { getMenu } from '@/lib/menu';
import { placeOnlineOrder } from '../actions';
import { OrderBuilder } from '@/components/OrderBuilder';

export const dynamic = 'force-dynamic';

export default function CustomerMenu() {
  const c = getConfig();
  return (
    <div className="min-h-screen">
      <header className="bg-stone-900 text-white">
        <div className="max-w-6xl mx-auto px-4 py-5">
          <p className="text-[10px] tracking-[0.25em] uppercase text-red-400 font-semibold">Order direct · no app needed</p>
          <h1 className="text-white">{c.restaurant.name}</h1>
          <p className="text-sm text-stone-300">{c.restaurant.address} · {c.restaurant.phone}</p>
        </div>
      </header>
      <main className="max-w-6xl mx-auto px-4 py-5 pb-24">
        <OrderBuilder menu={getMenu(db())} mode="customer" currency={c.restaurant.currency} taxPercent={c.billing.tax_percent} packagingCharge={c.billing.packaging_charge} submit={placeOnlineOrder} />
      </main>
    </div>
  );
}
