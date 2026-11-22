import { useTranslation } from 'react-i18next';

const PAL = ['#267A50', '#D7A94B', '#65A96B', '#164B35', '#8A6A1F', '#9bc9a0'];
/** Horizontal bars; works with any unit via `fmt`. */
export function BarList({ items, fmt }: { items: { label: string; value: number; sub?: string }[]; fmt: (n: number) => string }) {
  const max = Math.max(1, ...items.map((i) => Math.abs(i.value)));
  return <ul className="space-y-3">{items.map((i, k) => (
    <li key={k}><div className="mb-1 flex justify-between gap-2 text-sm"><span className="truncate">{i.label}</span><span className="tabular-nums text-muted">{fmt(i.value)}</span></div>
      <div className="h-2.5 rounded-full bg-mint" role="img" aria-label={`${i.label} ${fmt(i.value)}`}><div className={`h-full rounded-full ${i.value < 0 ? 'bg-danger' : 'bg-leaf'}`} style={{ width: `${(Math.abs(i.value) / max) * 100}%` }} /></div>
      {i.sub && <div className="mt-0.5 text-xs text-muted">{i.sub}</div>}</li>))}</ul>;
}
/** Grouped columns for up to 3 series, supports negative values, direction-neutral. */
export function Columns({ data, series, fmt }: { data: { label: string; v: number[] }[]; series: { name: string; color?: number }[]; fmt: (n: number) => string }) {
  const { i18n } = useTranslation(); const rtl = i18n.language === 'ar';
  const all = data.flatMap((d) => d.v); const max = Math.max(1, ...all), min = Math.min(0, ...all); const H = 140, W = Math.max(280, data.length * 54), span = max - min || 1;
  const y = (v: number) => 8 + ((max - v) / span) * (H - 16), zero = y(0), bw = Math.min(16, 44 / series.length);
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-3 text-xs">{series.map((s, i) => <span key={s.name} className="flex items-center gap-1.5"><i className="inline-block size-2.5 rounded-sm" style={{ background: PAL[s.color ?? i] }} />{s.name}</span>)}</div>
      <div className="overflow-x-auto" dir="ltr"><svg viewBox={`0 0 ${W} ${H + 18}`} width="100%" style={{ minWidth: W, maxHeight: 220 }} role="img" aria-label={series.map((s) => s.name).join(', ')}>
        <line x1="0" x2={W} y1={zero} y2={zero} stroke="#c9d8cc" />
        {(rtl ? [...data].reverse() : data).map((d, i) => { const cx = 27 + i * 54; return (
          <g key={d.label}>{d.v.map((v, k) => <rect key={k} x={cx - (series.length * bw) / 2 + k * bw} width={bw - 2} y={Math.min(y(v), zero)} height={Math.max(1, Math.abs(y(v) - zero))} rx="2" fill={v < 0 ? '#B3402F' : PAL[series[k].color ?? k]}><title>{`${d.label} · ${series[k].name}: ${fmt(v)}`}</title></rect>)}
            <text x={cx} y={H + 12} textAnchor="middle" fontSize="10" fill="#5F7266">{d.label.slice(2)}</text></g>); })}
      </svg></div>
    </div>
  );
}
export function Donut({ items, fmt }: { items: { label: string; value: number }[]; fmt: (n: number) => string }) {
  const total = items.reduce((s, i) => s + i.value, 0) || 1; let acc = 0; const R = 40, C = 2 * Math.PI * R;
  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 100 100" className="size-28 shrink-0 -rotate-90" role="img" aria-label={items.map((i) => `${i.label} ${fmt(i.value)}`).join(', ')}>
        <circle cx="50" cy="50" r={R} fill="none" stroke="#EAF5EC" strokeWidth="16" />
        {items.map((i, k) => { const len = (i.value / total) * C; const el = <circle key={k} cx="50" cy="50" r={R} fill="none" stroke={PAL[k % PAL.length]} strokeWidth="16" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-acc}><title>{`${i.label}: ${fmt(i.value)}`}</title></circle>; acc += len; return el; })}
      </svg>
      <ul className="min-w-0 flex-1 space-y-1 text-sm">{items.map((i, k) => <li key={k} className="flex items-center gap-2"><i className="size-2.5 shrink-0 rounded-sm" style={{ background: PAL[k % PAL.length] }} /><span className="truncate">{i.label}</span><span className="ms-auto tabular-nums text-muted">{Math.round((i.value / total) * 100)}%</span></li>)}</ul>
    </div>
  );
}
export function LineChart({ points, fmt, label }: { points: { x: string; y: number }[]; fmt: (n: number) => string; label: string }) {
  if (points.length < 2) return null; const W = 300, H = 110; const ys = points.map((p) => p.y); const mx = Math.max(...ys), mn = Math.min(...ys), sp = mx - mn || 1;
  const xy = points.map((p, i) => [8 + (i / (points.length - 1)) * (W - 16), 8 + ((mx - p.y) / sp) * (H - 16)]);
  return <div dir="ltr"><svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${label}: ${fmt(ys[0])} → ${fmt(ys[ys.length - 1])}`}><polyline fill="none" stroke="#267A50" strokeWidth="2.5" strokeLinejoin="round" points={xy.map((p) => p.join(',')).join(' ')} />{xy.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="3" fill="#D7A94B"><title>{`${points[i].x}: ${fmt(points[i].y)}`}</title></circle>)}</svg></div>;
}
