export default function Loading() {
  return (
    <div className="min-h-screen flex items-center justify-center gap-3 text-stone-500">
      <span className="h-5 w-5 rounded-full border-2 border-stone-300 border-t-brand animate-spin" />
      Loading…
    </div>
  );
}
