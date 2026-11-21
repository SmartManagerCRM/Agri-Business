export const formatLotNumber = (year: number, seq: number) =>
  `LOT-${year}-${String(seq).padStart(6, '0')}`;
export const formatCrateCode = (seq: number) => `CRATE-${String(seq).padStart(6, '0')}`;
export const formatReference = (prefix: string, year: number, seq: number) =>
  `${prefix}-${year}-${String(seq).padStart(6, '0')}`;
const LOT_RE = /^LOT-(\d{4})-(\d{6})$/;
export const parseLotNumber = (s: string) => {
  const m = LOT_RE.exec(s);
  return m ? { year: +m[1], seq: +m[2] } : null;
};
