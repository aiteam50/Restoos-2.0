import { EventEmitter } from 'events';

/**
 * In-process event bus for live screens (Server-Sent Events).
 * Topics: orders, kitchen, delivery, tracking, stock, purchasing, menu.
 * Stored on globalThis so route handlers and server actions share one bus.
 */
export type LiveEvent = { topics: string[]; sound?: 'new_order' | 'new_kot'; at: string };

const g = globalThis as unknown as { __restroosBus?: EventEmitter };
function bus() {
  if (!g.__restroosBus) {
    g.__restroosBus = new EventEmitter();
    g.__restroosBus.setMaxListeners(500);
  }
  return g.__restroosBus;
}

export function emit(topics: string[], sound?: LiveEvent['sound']) {
  bus().emit('event', { topics, sound, at: new Date().toISOString() } satisfies LiveEvent);
}

export function subscribe(fn: (e: LiveEvent) => void) {
  bus().on('event', fn);
  return () => bus().off('event', fn);
}
