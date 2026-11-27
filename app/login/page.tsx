import { redirect } from 'next/navigation';
import { db } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { currentUser, homeFor } from '@/lib/auth';
import { loginAction } from '../actions';
import { Flash } from '@/components/Flash';

export const dynamic = 'force-dynamic';

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const u = await currentUser();
  if (u) redirect(homeFor(u.role));
  const users = db().prepare('SELECT id, name, role FROM users WHERE active = 1 ORDER BY id').all() as any[];
  const c = getConfig();
  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div className="card w-full max-w-sm p-7">
        <p className="text-xs tracking-[0.25em] uppercase text-brand font-semibold">RestroOS · Staff</p>
        <h1 className="mt-1 mb-5">{c.restaurant.name}</h1>
        <Flash sp={await searchParams} />
        <form action={loginAction} className="space-y-4">
          <div>
            <label className="label" htmlFor="user_id">Who are you?</label>
            <select id="user_id" name="user_id" className="input" required>
              {users.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="pin">PIN</label>
            <input id="pin" name="pin" type="password" inputMode="numeric" autoComplete="off" className="input tracking-[0.4em]" required />
          </div>
          <button className="btn-primary w-full py-2.5">Sign in</button>
        </form>
        <p className="mt-6 text-xs text-stone-500 leading-relaxed">
          Demo PINs — Owner 1111 · Manager 2222 · Cashier 3333 · Chef 4444 · Riders 5555 / 6666
        </p>
      </div>
    </main>
  );
}
