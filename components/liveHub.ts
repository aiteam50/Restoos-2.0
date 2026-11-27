'use client';
/**
 * One live connection per browser, shared by every RestroOS tab.
 *
 * Browsers allow only ~6 open connections to one site. If each tab kept its own
 * Server-Sent Events stream, a few open tabs would use them all up and every click
 * would hang. So one tab (the "leader", chosen with navigator.locks) holds the single
 * EventSource and relays events to the other tabs over a BroadcastChannel. When the
 * leader tab closes, another tab takes over automatically.
 */
export type LiveState = 'connecting' | 'live' | 'offline';
export type LiveMsg = { topics: string[]; sound?: string };

const listeners = new Set<(e: LiveMsg) => void>();
const stateListeners = new Set<(s: LiveState) => void>();
let state: LiveState = 'connecting';
let started = false;
let lastBeat = 0;

function setState(s: LiveState) {
  state = s;
  stateListeners.forEach((f) => f(s));
}
function dispatch(e: LiveMsg) {
  listeners.forEach((f) => f(e));
}

function start() {
  if (started || typeof window === 'undefined') return;
  started = true;
  const bc = 'BroadcastChannel' in window ? new BroadcastChannel('restroos-live') : null;
  const locks = (navigator as any).locks;

  const lead = () => {
    const es = new EventSource('/api/events');
    const announce = (s: LiveState) => { setState(s); bc?.postMessage({ kind: 'state', state: s }); };
    es.onopen = () => announce('live');
    es.onerror = () => announce('offline');
    es.onmessage = (m) => {
      try {
        const e = JSON.parse(m.data);
        if (e.hello) return announce('live');
        dispatch(e);
        bc?.postMessage({ kind: 'event', e });
      } catch {}
    };
    setInterval(() => bc?.postMessage({ kind: 'state', state }), 5000);
    bc?.addEventListener('message', (ev) => { if (ev.data?.kind === 'hello') bc.postMessage({ kind: 'state', state }); });
  };

  if (bc && locks?.request) {
    bc.addEventListener('message', (ev) => {
      const d = ev.data;
      if (d?.kind === 'event') dispatch(d.e);
      if (d?.kind === 'state') { lastBeat = Date.now(); setState(d.state); }
    });
    bc.postMessage({ kind: 'hello' });
    // Followers notice a missing leader (e.g. it was frozen) and fall back to polling.
    setInterval(() => { if (lastBeat && Date.now() - lastBeat > 20000 && state === 'live') setState('offline'); }, 5000);
    // Held until this tab closes; the next waiting tab then becomes the leader.
    locks.request('restroos-live-leader', () => new Promise<void>(() => lead()));
  } else {
    lead();
  }
}

export function subscribeLive(fn: (e: LiveMsg) => void) {
  start();
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export function subscribeLiveState(fn: (s: LiveState) => void) {
  start();
  stateListeners.add(fn);
  fn(state);
  return () => { stateListeners.delete(fn); };
}
