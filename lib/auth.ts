import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import crypto from 'crypto';
import { db } from './db';

export type Role = 'owner' | 'manager' | 'cashier' | 'chef' | 'rider';
export type User = { id: number; name: string; role: Role };

const COOKIE = 'restroos_session';

/** Which screens each role may open. Owner and manager see everything. */
export const ROLE_ACCESS: Record<Role, string[]> = {
  owner: ['dashboard', 'analytics', 'orders', 'kitchen', 'menu', 'inventory', 'purchasing', 'delivery', 'staff'],
  manager: ['dashboard', 'analytics', 'orders', 'kitchen', 'menu', 'inventory', 'purchasing', 'delivery', 'staff'],
  cashier: ['dashboard', 'orders', 'delivery'],
  chef: ['kitchen', 'inventory'],
  rider: ['rider'],
};

export function homeFor(role: Role) {
  return { owner: '/dashboard', manager: '/dashboard', cashier: '/orders', chef: '/kitchen', rider: '/rider' }[role];
}

export function login(userId: number, pin: string): User | null {
  const u = db().prepare('SELECT id, name, role, pin FROM users WHERE id = ? AND active = 1').get(userId) as any;
  if (!u || u.pin !== pin) return null;
  return { id: u.id, name: u.name, role: u.role };
}

export async function startSession(userId: number) {
  const token = crypto.randomBytes(24).toString('hex');
  db().prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?,?,?)').run(token, userId, new Date().toISOString());
  (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 14 });
}

export async function endSession() {
  const jar = await cookies();
  const t = jar.get(COOKIE)?.value;
  if (t) db().prepare('DELETE FROM sessions WHERE token = ?').run(t);
  jar.delete(COOKIE);
}

export async function currentUser(): Promise<User | null> {
  const t = (await cookies()).get(COOKIE)?.value;
  if (!t) return null;
  const u = db().prepare(
    'SELECT u.id, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND u.active = 1',
  ).get(t) as User | undefined;
  return u ?? null;
}

/** Use at the top of every staff page and action. Redirects if not signed in or not allowed. */
export async function requireAccess(area: string): Promise<User> {
  const u = await currentUser();
  if (!u) redirect('/login');
  if (!ROLE_ACCESS[u.role].includes(area)) redirect(homeFor(u.role) + '?error=' + encodeURIComponent('You do not have access to that screen.'));
  return u;
}
