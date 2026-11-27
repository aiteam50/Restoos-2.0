import { currentUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { emit } from '@/lib/events';

export const dynamic = 'force-dynamic';

/** Rider phone posts its GPS position here while a delivery is active (PRD F-14). */
export async function POST(req: Request) {
  const u = await currentUser();
  if (!u || u.role !== 'rider') return Response.json({ error: 'Riders only' }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { lat?: number; lng?: number };
  const lat = Number(body.lat), lng = Number(body.lng);
  if (!(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) {
    return Response.json({ error: 'Invalid position' }, { status: 400 });
  }
  const r = db().prepare('UPDATE riders SET lat = ?, lng = ?, loc_at = ? WHERE user_id = ?').run(lat, lng, new Date().toISOString(), u.id);
  if (!r.changes) return Response.json({ error: 'No rider profile' }, { status: 404 });
  emit(['tracking', 'delivery']);
  return Response.json({ ok: true });
}
