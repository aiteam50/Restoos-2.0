import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { saveUserAction, toggleUserAction } from '../../actions';
import { Flash } from '@/components/Flash';

export default async function Staff({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const me = await requireAccess('staff');
  const users = db().prepare('SELECT * FROM users ORDER BY active DESC, id').all() as any[];
  return (
    <div className="max-w-3xl">
      <h1 className="mb-4">Staff</h1>
      <Flash sp={await searchParams} />
      <div className="card overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Name</th><th>Role</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className={u.active ? '' : 'text-stone-400'}>
                <td>{u.name}</td><td className="capitalize">{u.role}</td><td>{u.active ? 'Active' : 'Inactive'}</td>
                <td className="text-right">{u.id !== me.id && <form action={toggleUserAction}><input type="hidden" name="id" value={u.id} /><button className="text-xs underline">{u.active ? 'Deactivate' : 'Reactivate'}</button></form>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form action={saveUserAction} className="card p-4 mt-5 grid sm:grid-cols-5 gap-2 items-end">
        <div className="sm:col-span-2"><label className="label">Name</label><input name="name" className="input" required /></div>
        <div><label className="label">Role</label><select name="role" className="input">{['cashier', 'chef', 'rider', 'manager', 'owner'].map((r) => <option key={r} value={r} className="capitalize">{r}</option>)}</select></div>
        <div><label className="label">PIN (4–6 digits)</label><input name="pin" inputMode="numeric" className="input" required /></div>
        <div><label className="label">Phone (riders)</label><input name="phone" className="input" /></div>
        <button className="btn-primary sm:col-span-5">Add staff member</button>
      </form>
    </div>
  );
}
