export function Flash({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const err = typeof sp.error === 'string' ? sp.error : null;
  const ok = typeof sp.ok === 'string' ? sp.ok : null;
  if (!err && !ok) return null;
  return (
    <div className={`no-print mb-4 rounded-lg px-4 py-2 text-sm border ${err ? 'bg-red-50 border-red-200 text-red-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
      {err ?? ok}
    </div>
  );
}
