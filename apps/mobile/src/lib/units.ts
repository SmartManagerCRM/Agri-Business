/** Parse user input like "12,5" or "١٢٫٥" → number, or NaN. */
export function num(s: string | number | undefined | null): number {
  if (s === undefined || s === null || s === '') return NaN;
  const t = String(s).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[٫,]/g, '.').replace(/\s/g, '');
  return /^-?\d*\.?\d+$/.test(t) ? Number(t) : NaN;
}
export const kgToG = (s: string | number | undefined) => { const n = num(s); return Number.isFinite(n) ? Math.round(n * 1000) : NaN; };
export const moneyToM = (s: string | number | undefined) => { const n = num(s); return Number.isFinite(n) ? Math.round(n * 1000) : NaN; };
export const gToKgStr = (g: number) => String(g / 1000);
export const DAY = 86_400_000;
export const dateToMs = (iso: string) => (iso ? new Date(`${iso}T12:00:00Z`).getTime() : NaN);
export const msToDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const today = () => msToDate(Date.now());
export const uuid = () => crypto.randomUUID();
