import Link from 'next/link';
import { getConfig } from '@/lib/config';

export const dynamic = 'force-dynamic';

export default function Home() {
  const c = getConfig();
  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div className="card max-w-md w-full p-8 text-center">
        <p className="text-xs tracking-[0.25em] uppercase text-brand font-semibold">RestroOS</p>
        <h1 className="mt-2">{c.restaurant.name}</h1>
        <p className="text-stone-500 text-sm mt-1">{c.restaurant.address}</p>
        <div className="mt-8 grid gap-3">
          <Link href="/order" className="btn-primary py-3 text-base">Order food online</Link>
          <Link href="/login" className="btn py-3 text-base">Staff login</Link>
        </div>
      </div>
    </main>
  );
}
