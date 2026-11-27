import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAccess } from '@/lib/auth';
import { db } from '@/lib/db';
import { Flash } from '@/components/Flash';
import { RecipeEditor } from '@/components/RecipeEditor';

export default async function AddonRecipe({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  await requireAccess('menu');
  const { id } = await params;
  const a = db().prepare('SELECT a.*, g.name group_name FROM addons a JOIN addon_groups g ON g.id = a.group_id WHERE a.id = ?').get(Number(id)) as any;
  if (!a) notFound();
  return (
    <div className="max-w-xl">
      <Link href="/menu#addons" className="text-sm text-stone-600 hover:underline">← Menu</Link>
      <h1 className="mt-1 mb-4">Add-on: {a.name} <span className="text-base font-normal text-stone-500">({a.group_name})</span></h1>
      <Flash sp={await searchParams} />
      <RecipeEditor kind="addon" id={a.id}
        rows={db().prepare('SELECT ingredient_id, qty FROM addon_recipes WHERE addon_id = ? ORDER BY rowid').all(a.id) as any[]}
        ingredients={db().prepare('SELECT id, name, unit, stock FROM ingredients ORDER BY name').all() as any[]} />
    </div>
  );
}
