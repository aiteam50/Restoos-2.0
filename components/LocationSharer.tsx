'use client';
import { useEffect, useRef, useState } from 'react';

/**
 * Rider phone: shares GPS every `pingSeconds` while a delivery is on the road (PRD F-14).
 * Browsers only allow location on https or localhost. If location is blocked (or on a laptop),
 * "Simulate ride" moves a demo position away from the restaurant so tracking can be shown.
 */
export function LocationSharer({ active, pingSeconds, origin }: { active: boolean; pingSeconds: number; origin: { lat: number; lng: number } }) {
  const [status, setStatus] = useState<string>('');
  const [sim, setSim] = useState(false);
  const last = useRef(0);
  const pos = useRef<{ lat: number; lng: number } | null>(null);

  const send = async (lat: number, lng: number, force = false) => {
    const now = Date.now();
    if (!force && now - last.current < pingSeconds * 1000) return;
    last.current = now;
    pos.current = { lat, lng };
    const r = await fetch('/api/rider/location', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lat, lng }) }).catch(() => null);
    setStatus(r?.ok ? `Location shared at ${new Date().toLocaleTimeString()}` : 'Could not send location. Retrying.');
  };

  useEffect(() => {
    if (!active || sim) return;
    if (!('geolocation' in navigator)) { setStatus('This browser has no GPS.'); return; }
    setStatus('Asking for location permission…');
    const id = navigator.geolocation.watchPosition(
      (p) => send(p.coords.latitude, p.coords.longitude),
      (e) => setStatus(e.code === 1 ? 'Location permission denied. Allow it in the browser, or use Simulate ride.' : 'Waiting for GPS signal…'),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, sim]);

  useEffect(() => {
    if (!active || !sim) return;
    const bearing = Math.random() * 2 * Math.PI;
    let step = 0;
    const tick = () => {
      step++;
      const km = step * 0.15; // ~150 m per update so the demo is visible
      const lat = origin.lat + (km / 111) * Math.cos(bearing);
      const lng = origin.lng + (km / (111 * Math.cos((origin.lat * Math.PI) / 180))) * Math.sin(bearing);
      send(lat, lng, true);
    };
    tick();
    const t = setInterval(tick, Math.min(pingSeconds, 5) * 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, sim]);

  if (!active) return null;
  return (
    <div className="card p-3 text-sm flex items-center justify-between gap-2 bg-sky-50 border-sky-200">
      <span>📍 {sim ? 'Demo ride: sending a simulated position' : status || 'Sharing live location…'}</span>
      <button type="button" className="text-xs underline whitespace-nowrap" onClick={() => setSim(!sim)}>{sim ? 'Use real GPS' : 'Simulate ride'}</button>
    </div>
  );
}
