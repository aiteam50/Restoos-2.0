'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function NavLink({ href, label, count }: { href: string; label: string; count?: number }) {
  const path = usePathname();
  const active = path === href || path.startsWith(href + '/');
  return (
    <Link href={href} className={`flex items-center justify-between whitespace-nowrap rounded-lg px-3 py-2 text-sm ${active ? 'bg-brand text-white' : 'text-stone-300 hover:bg-stone-800 hover:text-white'}`}>
      {label}
      {!!count && <span className={`ml-2 rounded-full px-1.5 text-[11px] font-semibold ${active ? 'bg-white text-brand' : 'bg-brand text-white'}`}>{count}</span>}
    </Link>
  );
}
