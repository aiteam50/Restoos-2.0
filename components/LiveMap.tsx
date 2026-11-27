'use client';
import { useEffect, useRef } from 'react';
import 'leaflet/dist/leaflet.css';

export type MapPoint = { lat: number; lng: number; label: string; kind: 'restaurant' | 'rider'; stale?: boolean };

/** OpenStreetMap map (Leaflet). No API key needed. Markers update in place when props change. */
export function LiveMap({ points, height = 280 }: { points: MapPoint[]; height?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const layer = useRef<any>(null);
  const fitted = useRef(false);
  const key = JSON.stringify(points);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import('leaflet')).default;
      if (cancelled || !el.current) return;
      if (!map.current) {
        map.current = L.map(el.current, { zoomControl: true, attributionControl: true }).setView([points[0]?.lat ?? 12.97, points[0]?.lng ?? 77.6], 14);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map.current);
        layer.current = L.layerGroup().addTo(map.current);
      }
      layer.current.clearLayers();
      for (const p of points) {
        const color = p.kind === 'restaurant' ? '#d42a2a' : p.stale ? '#a8a29e' : '#2563eb';
        const icon = L.divIcon({
          className: '',
          html: `<div style="display:flex;align-items:center;gap:4px;width:max-content;transform:translate(-9px,-9px)"><span style="display:block;flex:none;width:18px;height:18px;border-radius:9999px;background:${color};border:3px solid white;box-shadow:0 1px 4px rgba(0,0,0,.4)"></span><span style="background:white;padding:1px 5px;border-radius:6px;font:600 11px system-ui;box-shadow:0 1px 3px rgba(0,0,0,.25);white-space:nowrap">${p.kind === 'restaurant' ? '🍽 ' : '🛵 '}${p.label.replace(/</g, '&lt;')}</span></div>`,
        });
        L.marker([p.lat, p.lng], { icon }).addTo(layer.current);
      }
      if (points.length && !fitted.current) {
        if (points.length === 1) map.current.setView([points[0].lat, points[0].lng], 15);
        else map.current.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng])).pad(0.35));
        fitted.current = true;
      } else if (points.length > 1) {
        const b = L.latLngBounds(points.map((p) => [p.lat, p.lng]));
        if (!map.current.getBounds().contains(b)) map.current.fitBounds(b.pad(0.35));
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => () => { map.current?.remove(); map.current = null; }, []);
  return <div ref={el} style={{ height }} className="w-full rounded-lg overflow-hidden border border-stone-200 z-0" />;
}
