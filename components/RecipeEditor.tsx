import { saveRecipeAction } from '@/app/actions';

type Row = { ingredient_id: number; qty: number };
type Ing = { id: number; name: string; unit: string; stock: number };

/** Recipe per portion. Saved rows plus a few blank rows; leave a row blank to remove it. */
export function RecipeEditor({ kind, id, rows, ingredients, portions }: { kind: 'item' | 'addon'; id: number; rows: Row[]; ingredients: Ing[]; portions?: number | null }) {
  const blanks = Math.max(3, 6 - rows.length);
  const all = [...rows, ...Array.from({ length: blanks }, () => ({ ingredient_id: 0, qty: 0 }))];
  return (
    <form action={saveRecipeAction} className="card p-5 space-y-3" id="recipe">
      <input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={id} />
      <div className="flex justify-between items-baseline">
        <h2>Recipe (per portion)</h2>
        {portions != null && <span className="text-xs text-stone-500">Current stock can make <b>{portions === Infinity ? '∞' : portions}</b> more</span>}
      </div>
      <p className="text-xs text-stone-500">Stock is deducted by these amounts each time the dish is marked Ready. When any ingredient can&apos;t cover one more portion, the dish is switched to sold out automatically.</p>
      <div className="space-y-2">
        {all.map((r, i) => (
          <div key={i} className="flex gap-2 items-center">
            <select name={`ing_${i}`} defaultValue={r.ingredient_id || ''} className="input">
              <option value="">—</option>
              {ingredients.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.unit})</option>)}
            </select>
            <input name={`qty_${i}`} type="number" step="any" min="0" defaultValue={r.qty || ''} placeholder="qty" className="input !w-28" />
          </div>
        ))}
      </div>
      <button className="btn-primary">Save recipe</button>
    </form>
  );
}
