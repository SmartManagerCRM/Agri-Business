export const CURRENCIES = ["TND", "EUR", "USD", "SAR", "GBP"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const r3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;
export const r4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;
export const num = (v: unknown, d = 0): number => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "")); return Number.isFinite(n) ? n : d; };

const DEC: Record<string, number> = { TND: 3 };
export function fmtMoney(n: number | null | undefined, currency = "TND"): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const d = DEC[currency] ?? 2;
  return `${new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }).format(n)} ${currency}`;
}
export function fmtKg(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(n)} kg`;
}
export function fmtTons(kg: number): string { return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(kg / 1000)} t`; }
export function fmtNum(n: number | null | undefined, max = 2): string {
  if (n === null || n === undefined) return "—";
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: max }).format(n);
}
export function fmtDate(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const x = typeof d === "string" ? new Date(d.length === 10 ? d + "T00:00:00Z" : d) : d;
  return x.toISOString().slice(0, 10);
}
export function fmtDateTime(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const x = typeof d === "string" ? new Date(d) : d;
  return x.toISOString().slice(0, 16).replace("T", " ");
}
export const today = () => new Date().toISOString().slice(0, 10);
export const daysBetween = (from: Date | string, to: Date | string = new Date()) => {
  const a = new Date(from).getTime(), b = new Date(to).getTime();
  return Math.floor((b - a) / 86400000);
};
