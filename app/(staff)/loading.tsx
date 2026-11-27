export default function Loading() {
  return (
    <div className="flex items-center gap-3 text-stone-500 py-10">
      <span className="h-5 w-5 rounded-full border-2 border-stone-300 border-t-brand animate-spin" />
      Loading…
    </div>
  );
}
