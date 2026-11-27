/**
 * Writes the vendor message with Claude (PRD F-13). The AI only words the message:
 * item names, quantities and the date come from our own calculation and are checked
 * in the reply. Any failure (no key, network, a reply that drops an item) returns null,
 * and the caller keeps the plain template.
 */
export type PoForMessage = {
  restaurant: string; restaurantPhone: string; address: string;
  vendor: string; requiredBy: string;
  items: { name: string; qty: number; unit: string }[];
};

export function aiConfigured(apiKeyEnv: string) {
  return !!process.env[apiKeyEnv];
}

export function replyKeepsFacts(text: string, po: PoForMessage) {
  const t = text.toLowerCase();
  return po.items.every((i) => t.includes(i.name.toLowerCase().split(' (')[0]) && t.includes(String(i.qty)));
}

export async function writeVendorMessage(
  po: PoForMessage,
  opts: { model: string; apiKeyEnv: string; timeoutSeconds: number },
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const key = process.env[opts.apiKeyEnv];
  if (!key) return null;
  const list = po.items.map((i) => `- ${i.name}: ${i.qty} ${i.unit}`).join('\n');
  const prompt = `Write a short WhatsApp message from the manager of ${po.restaurant} to their supplier ${po.vendor}, placing this order.

Items (copy names and quantities exactly, one per line):
${list}

Needed by: ${po.requiredBy}
Restaurant phone: ${po.restaurantPhone}
Restaurant address: ${po.address}

Rules: polite, clear Indian business English, under 90 words, plain text only (no markdown headings, no emojis), list every item with its exact quantity and unit, ask them to confirm availability and price. Do not invent prices, discounts or extra items. Reply with the message only.`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutSeconds * 1000);
  try {
    const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: opts.model, max_tokens: 400, messages: [{ role: 'user', content: prompt }] }),
    });
    if (!res.ok) {
      console.warn(`[ai] vendor message request failed: HTTP ${res.status}`);
      return null;
    }
    const data = (await res.json()) as { content?: { type: string; text?: string }[] };
    const text = (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('').trim();
    if (!text || !replyKeepsFacts(text, po)) {
      console.warn('[ai] reply dropped an item or quantity; keeping the template');
      return null;
    }
    return text;
  } catch (e) {
    console.warn(`[ai] vendor message request failed: ${(e as Error).message}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
