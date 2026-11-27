import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentUser, ROLE_ACCESS } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { db } from '@/lib/db';
import { logoutAction } from '../actions';
import { NavLink } from '@/components/NavLink';
import { NavBadges } from '@/components/NavBadges';

export const dynamic = 'force-dynamic';

const NAV = [
  { area: 'dashboard', href: '/dashboard', label: 'Dashboard' },
  { area: 'analytics', href: '/analytics', label: 'Analytics' },
  { area: 'orders', href: '/orders', label: 'Orders & Billing' },
  { area: 'kitchen', href: '/kitchen', label: 'Kitchen (KDS)' },
  { area: 'menu', href: '/menu', label: 'Menu' },
  { area: 'inventory', href: '/inventory', label: 'Inventory' },
  { area: 'purchasing', href: '/purchasing', label: 'Purchasing' },
  { area: 'delivery', href: '/delivery', label: 'Delivery' },
  { area: 'rider', href: '/rider', label: 'My deliveries' },
  { area: 'staff', href: '/staff', label: 'Staff' },
];

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const u = await currentUser();
  if (!u) redirect('/login');
  const c = getConfig();
  const allowed = NAV.filter((n) => ROLE_ACCESS[u.role].includes(n.area));
  const counts = db().prepare(`SELECT
      (SELECT COUNT(*) FROM orders WHERE status = 'new') AS new_orders,
      (SELECT COUNT(*) FROM ingredients WHERE stock <= reorder_level) AS low_stock,
      (SELECT COUNT(*) FROM purchase_orders WHERE status = 'draft') AS drafts`).get() as any;
  const badge: Record<string, number> = { orders: counts.new_orders, inventory: counts.low_stock, purchasing: counts.drafts };
  return (
    <div className="min-h-screen md:flex">
      <aside className="no-print md:w-56 md:min-h-screen bg-stone-900 text-stone-100 flex md:flex-col">
        <div className="px-4 py-4 hidden md:block">
          <p className="text-[10px] tracking-[0.25em] uppercase text-red-400 font-semibold">RestroOS</p>
          <p className="font-semibold leading-tight mt-0.5">{c.restaurant.name}</p>
        </div>
        <NavBadges />
        <nav className="flex md:flex-col gap-0.5 px-2 py-2 overflow-x-auto flex-1">
          {allowed.map((n) => <NavLink key={n.href} href={n.href} label={n.label} count={badge[n.area]} />)}
        </nav>
        <div className="px-4 py-3 text-xs text-stone-400 hidden md:block border-t border-stone-800">
          <p className="text-stone-200">{u.name}</p>
          <p className="capitalize">{u.role}</p>
          <form action={logoutAction}><button className="mt-2 underline hover:text-white">Sign out</button></form>
        </div>
        <form action={logoutAction} className="md:hidden px-2 py-2"><button className="text-xs underline text-stone-300 whitespace-nowrap py-2">Sign out</button></form>
      </aside>
      <main className="flex-1 p-4 md:p-7 max-w-[1400px]">{children}</main>
    </div>
  );
}
