import { type Lang } from '../i18n';
const loc = (l: Lang) => (l === 'ar' ? 'ar-TN-u-nu-latn' : l === 'fr' ? 'fr-TN' : 'en-GB'); // Latin digits, as used in Tunisia
export const fmtKg = (grams: number, l: Lang) => new Intl.NumberFormat(loc(l), { maximumFractionDigits: 1 }).format(grams / 1000);
export const fmtTons = (grams: number, l: Lang) => new Intl.NumberFormat(loc(l), { maximumFractionDigits: 2 }).format(grams / 1_000_000);
export const fmtMoney = (millimes: number, l: Lang, cur = 'TND') =>
  new Intl.NumberFormat(loc(l), { style: 'currency', currency: cur, minimumFractionDigits: 3 }).format(millimes / 1000);
export const fmtDate = (ms: number | null | undefined, l: Lang) => (ms === null || ms === undefined ? '—' : new Intl.DateTimeFormat(loc(l), { year: 'numeric', month: 'short', day: '2-digit' }).format(new Date(ms)));
export const fmtInt = (n: number, l: Lang) => new Intl.NumberFormat(loc(l)).format(n);
export const fmtPct = (n: number | null | undefined, l: Lang) => (n === null || n === undefined ? '—' : `${new Intl.NumberFormat(loc(l), { maximumFractionDigits: 1 }).format(n)}%`);
export const fmtKgU = (g: number, l: Lang, unit = 'kg') => `${fmtKg(g, l)} ${unit}`;
