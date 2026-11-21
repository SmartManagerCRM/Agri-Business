"use client";
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart, Area, AreaChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useT } from "./I18nProvider";

export const PALETTE = ["#2b7436", "#f97d16", "#0e7490", "#8b5cf6", "#c2410c", "#65a30d", "#be185d", "#475569"];
type Row = Record<string, string | number | null>;
type Series = { key: string; label: string; color?: string; type?: "bar" | "line" | "area" };

const fmt = (v: unknown) => (typeof v === "number" ? new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(v) : String(v));

export function MultiChart({ data, x, series, height = 260, stacked, kind = "bar" }: { data: Row[]; x: string; series: Series[]; height?: number; stacked?: boolean; kind?: "bar" | "line" | "area" | "composed" }) {
  const t = useT();
  if (!data.length) return <p className="py-10 text-center text-sm text-slate-500">{t("No data for this selection.")}</p>;
  const common = (
    <>
      <CartesianGrid strokeDasharray="3 3" stroke="#e5ebe6" vertical={false} />
      <XAxis dataKey={x} tick={{ fontSize: 11 }} tickLine={false} axisLine={{ stroke: "#cbd5d0" }} />
      <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={48} tickFormatter={(v) => new Intl.NumberFormat("en-US", { notation: "compact" }).format(v)} />
      <Tooltip formatter={(v: unknown, n: unknown) => [fmt(v), t(String(n))]} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
      <Legend wrapperStyle={{ fontSize: 12 }} formatter={(v) => t(String(v))} />
    </>
  );
  const colors = (s: Series, i: number) => s.color ?? PALETTE[i % PALETTE.length];
  return (
    <div dir="ltr" style={{ width: "100%", height }}>
      <ResponsiveContainer>
        {kind === "line" ? (
          <LineChart data={data}>{common}{series.map((s, i) => <Line key={s.key} dataKey={s.key} name={s.label} stroke={colors(s, i)} strokeWidth={2} dot={{ r: 2 }} type="monotone" connectNulls />)}</LineChart>
        ) : kind === "area" ? (
          <AreaChart data={data}>{common}{series.map((s, i) => <Area key={s.key} dataKey={s.key} name={s.label} stroke={colors(s, i)} fill={colors(s, i)} fillOpacity={0.2} type="monotone" stackId={stacked ? "a" : undefined} />)}</AreaChart>
        ) : kind === "composed" ? (
          <ComposedChart data={data}>{common}{series.map((s, i) => s.type === "line" ? <Line key={s.key} dataKey={s.key} name={s.label} stroke={colors(s, i)} strokeWidth={2} type="monotone" /> : <Bar key={s.key} dataKey={s.key} name={s.label} fill={colors(s, i)} radius={[3, 3, 0, 0]} />)}</ComposedChart>
        ) : (
          <BarChart data={data}>{common}{series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={colors(s, i)} stackId={stacked ? "a" : undefined} radius={stacked ? 0 : [3, 3, 0, 0]} />)}</BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

export function DonutChart({ data, height = 240 }: { data: { name: string; value: number }[]; height?: number }) {
  const t = useT();
  const d = data.filter((x) => x.value > 0);
  if (!d.length) return <p className="py-10 text-center text-sm text-slate-500">{t("No data for this selection.")}</p>;
  return (
    <div dir="ltr" style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <PieChart>
          <Pie data={d} dataKey="value" nameKey="name" innerRadius="55%" outerRadius="85%" paddingAngle={2}>{d.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}</Pie>
          <Tooltip formatter={(v: unknown) => fmt(v)} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

export function HBarChart({ data, height = 260, unit }: { data: { name: string; value: number }[]; height?: number; unit?: string }) {
  const t = useT();
  if (!data.length) return <p className="py-10 text-center text-sm text-slate-500">{t("No data for this selection.")}</p>;
  return (
    <div dir="ltr" style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ left: 10 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5ebe6" horizontal={false} />
          <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={(v) => new Intl.NumberFormat("en-US", { notation: "compact" }).format(v)} />
          <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={90} />
          <Tooltip formatter={(v: unknown) => `${fmt(v)}${unit ? " " + unit : ""}`} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
          <Bar dataKey="value" radius={[0, 3, 3, 0]}>{data.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}</Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
