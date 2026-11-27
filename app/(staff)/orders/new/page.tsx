import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { getMenu } from '@/lib/menu';
import { placeStaffOrder } from '../../../actions';
import { OrderBuilder } from '@/components/OrderBuilder';

export default async function NewOrderPage() {
  await requireAccess('orders');
  const c = getConfig();
  return (
    <div>
      <Link href="/orders" className="text-sm text-stone-600 hover:underline">← Orders</Link>
      <h1 className="mt-1 mb-4">New order (counter / phone)</h1>
      <OrderBuilder menu={getMenu(db())} mode="staff" currency={c.restaurant.currency} taxPercent={c.billing.tax_percent} packagingCharge={c.billing.packaging_charge} submit={placeStaffOrder} />
    </div>
  );
}
