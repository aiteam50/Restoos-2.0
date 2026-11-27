'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { subscribeLive } from './liveHub';

/** Keeps the sidebar counters (new orders, low stock, draft POs) live on every staff screen. */
export function NavBadges() {
  const router = useRouter();
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const unsub = subscribeLive((e) => {
      if (e.topics?.some((x) => ['orders', 'stock', 'purchasing'].includes(x))) {
        if (t) clearTimeout(t);
        t = setTimeout(() => router.refresh(), 600);
      }
    });
    return () => { unsub(); if (t) clearTimeout(t); };
  }, [router]);
  return null;
}
