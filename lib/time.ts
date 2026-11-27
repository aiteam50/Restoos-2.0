/** Calendar day (YYYY-MM-DD) of an ISO timestamp in the restaurant's time zone. */
export function dayKey(iso: string | Date, timeZone: string): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function isToday(iso: string, timeZone: string, ref: Date = new Date()) {
  return dayKey(iso, timeZone) === dayKey(ref, timeZone);
}

export function timeOf(iso: string | null | undefined, timeZone: string) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone, hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(iso));
}

export function dateTimeOf(iso: string | null | undefined, timeZone: string) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(iso));
}

export function minutesSince(iso: string | null | undefined, ref: Date = new Date()) {
  if (!iso) return 0;
  return Math.max(0, Math.floor((ref.getTime() - new Date(iso).getTime()) / 60000));
}

export function minutesBetween(a?: string | null, b?: string | null) {
  if (!a || !b) return null;
  return (new Date(b).getTime() - new Date(a).getTime()) / 60000;
}

/** Minutes the time zone is ahead of UTC at a given moment (e.g. 330 for Asia/Kolkata). */
export function tzOffsetMinutes(timeZone: string, at: Date = new Date()) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const m = name.match(/GMT([+-])(\d{2}):?(\d{2})?/);
  if (!m) return 0;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/** ISO timestamp for a wall-clock time on a calendar day in the restaurant's time zone. */
export function localToIso(dateKey: string, hour: number, minute: number, timeZone: string) {
  const guess = new Date(`${dateKey}T${String(hour).padStart(2, '0')}:${String(Math.floor(minute)).padStart(2, '0')}:00Z`);
  const off = tzOffsetMinutes(timeZone, guess);
  return new Date(guess.getTime() - off * 60000 + (minute % 1) * 60000).toISOString();
}

export function addDaysKey(dateKey: string, n: number) {
  const d = new Date(dateKey + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
