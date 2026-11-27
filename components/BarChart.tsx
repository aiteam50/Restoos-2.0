'use client';
import { useState } from 'react';

export type Bar = { label: string; value: number | null; tip: string; muted?: boolean };

/**
 * Single-series bar chart: one hue (dataviz series-1 blue), 4px rounded tops on the baseline,
 * 2px gaps, recessive grid, hover tooltip, direct label on the latest bar only. Optional reference line.
 */
export function BarChart({ bars, height = 180, unit = 'num', currency = '₹', refLine, refLabel, ariaLabel }: {
  bars: Bar[]; height?: number; unit?: 'num' | 'money' | 'pct' | 'min'; currency?: string; refLine?: number; refLabel?: string; ariaLabel: string;
}) {
  const format = (v: number) => unit === 'money' ? `${currency}${Math.round(v).toLocaleString('en-IN')}` : unit === 'pct' ? `${Math.round(v)}%` : unit === 'min' ? `${v.toFixed(1)}m` : String(v);
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = height, padL = 36, padB = 22, padT = 14;
  const vals = bars.map((b) => b.value ?? 0);
  const max = Math.max(...vals, refLine ?? 0, 1) * 1.1;
  const nice = Math.pow(10, Math.floor(Math.log10(max)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * nice).find((s) => max / s <= 4) ?? nice * 10;
  const ticks = Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step);
  const y = (v: number) => H - padB - (v / max) * (H - padB - padT);
  const bw = (W - padL) / bars.length;
  const gap = Math.max(2, bw * 0.25);
  const lastIdx = bars.map((b) => b.value != null).lastIndexOf(true);
  const fmtTick = (t: number) => (t >= 1000 ? `${Math.round(t / 100) / 10}k` : String(Math.round(t * 10) / 10));
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={ariaLabel}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="#e7e5e4" strokeWidth={1} />
            <text x={padL - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill="#78716c">{fmtTick(t)}</text>
          </g>
        ))}
        {refLine != null && (
          <g>
            <line x1={padL} x2={W} y1={y(refLine)} y2={y(refLine)} stroke="#57534e" strokeDasharray="4 3" strokeWidth={1.5} />
            {refLabel && <text x={W - 2} y={y(refLine) - 4} textAnchor="end" fontSize={10} fill="#44403c">{refLabel}</text>}
          </g>
        )}
        {bars.map((b, i) => {
          const x = padL + i * bw + gap / 2;
          const w = bw - gap;
          if (b.value == null) return null;
          const top = y(b.value), base = y(0), h = Math.max(0, base - top), r = Math.min(4, w / 2, h);
          const path = `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${base} Z`;
          return <path key={i} d={path} fill={b.muted ? '#9dc8f7' : '#257de0'} opacity={hover == null || hover === i ? 1 : 0.55} />;
        })}
        {lastIdx >= 0 && bars[lastIdx].value != null && (
          <text x={padL + lastIdx * bw + bw / 2} y={y(bars[lastIdx].value!) - 4} textAnchor="middle" fontSize={10} fontWeight={600} fill="#1c1917">{format(bars[lastIdx].value!)}</text>
        )}
        {bars.map((b, i) => (i % Math.ceil(bars.length / 14) === 0 || i === bars.length - 1) && (
          <text key={`l${i}`} x={padL + i * bw + bw / 2} y={H - 6} textAnchor="middle" fontSize={10} fill="#78716c">{b.label}</text>
        ))}
        {bars.map((b, i) => (
          <rect key={`h${i}`} x={padL + i * bw} y={0} width={bw} height={H - padB} fill="transparent" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />
        ))}
      </svg>
      {hover != null && (
        <div className="pointer-events-none absolute -top-2 rounded-md bg-stone-900 text-white text-xs px-2 py-1 shadow" style={{ left: `${((padL + hover * bw + bw / 2) / W) * 100}%`, transform: 'translate(-50%, -100%)' }}>
          {bars[hover].tip}
        </div>
      )}
    </div>
  );
}
