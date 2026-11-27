'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { subscribeLive, subscribeLiveState } from './liveHub';

type Props = {
  topics: string[];
  /** Refresh anyway every N seconds in case the live connection drops. */
  fallbackSeconds?: number;
  /** Play a chime for these sound events (e.g. new_kot on the kitchen screen). */
  sounds?: ('new_order' | 'new_kot')[];
  /** ISO times when the page should refresh by itself (e.g. a held KOT firing). */
  wakeAt?: string[];
};

function chime() {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    [880, 1175].forEach((f, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.start(t); o.stop(t + 0.32);
    });
  } catch {}
}

/** Level 2 live updates: listens to /api/events and refreshes server data instantly. */
export function Live({ topics, fallbackSeconds = 30, sounds = [], wakeAt = [] }: Props) {
  const router = useRouter();
  const [state, setState] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [soundOn, setSoundOn] = useState(false);
  const soundRef = useRef(false);
  soundRef.current = soundOn;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const key = topics.join(',');

  useEffect(() => {
    try { setSoundOn(localStorage.getItem('restroos_sound') === '1'); } catch {}
  }, []);

  useEffect(() => {
    const refresh = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => router.refresh(), 250);
    };
    const unsubState = subscribeLiveState(setState);
    const unsub = subscribeLive((e) => {
      if (e.topics?.some((t: string) => key.split(',').includes(t))) {
        refresh();
        if (e.sound && (sounds as string[]).includes(e.sound) && soundRef.current) chime();
      }
    });
    const poll = setInterval(() => router.refresh(), fallbackSeconds * 1000);
    return () => { unsub(); unsubState(); clearInterval(poll); if (timer.current) clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, fallbackSeconds, router]);

  const wakeKey = wakeAt.join(',');
  useEffect(() => {
    const now = Date.now();
    const next = wakeAt.map((t) => new Date(t).getTime()).filter((t) => t > now).sort((a, b) => a - b)[0];
    if (!next) return;
    const t = setTimeout(() => { router.refresh(); if (soundRef.current && sounds.includes('new_kot')) chime(); }, Math.min(next - now + 500, 2 ** 31 - 1));
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wakeKey, router]);

  return (
    <span className="no-print inline-flex items-center gap-2 text-xs text-stone-500">
      <span className={`h-2 w-2 rounded-full ${state === 'live' ? 'bg-emerald-500 animate-pulse' : state === 'connecting' ? 'bg-amber-400' : 'bg-stone-400'}`} />
      {state === 'live' ? 'Live' : state === 'connecting' ? 'Connecting…' : `Reconnecting (refreshing every ${fallbackSeconds}s)`}
      {sounds.length > 0 && (
        <button type="button" className="underline" onClick={() => { const v = !soundOn; setSoundOn(v); try { localStorage.setItem('restroos_sound', v ? '1' : '0'); } catch {} if (v) chime(); }}>
          {soundOn ? '🔔 Sound on' : '🔕 Sound off'}
        </button>
      )}
    </span>
  );
}

/** Live mm:ss countdown to an ISO time. */
export function Countdown({ to }: { to: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.round((new Date(to).getTime() - now) / 1000));
  return <span className="tabular-nums">{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>;
}
