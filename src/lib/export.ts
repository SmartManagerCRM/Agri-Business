import { zipSync, strToU8 } from "fflate";
import type { Report } from "./reports";

const cell = (v: unknown) => (v === null || v === undefined ? "" : v);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function toCsv(r: Report): string {
  const q = (v: unknown) => { let s = String(cell(v)); if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = "'" + s; return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [r.columns.map((c) => q(c.label)).join(",")];
  for (const row of r.rows) lines.push(r.columns.map((c) => q(row[c.key])).join(","));
  if (r.totals) lines.push(r.columns.map((c, i) => (i === 0 ? "TOTAL" : q(r.totals![c.key] ?? ""))).join(","));
  return "﻿" + lines.join("\r\n");
}

const colName = (i: number) => String.fromCharCode(65 + (i % 26));
export function toXlsx(r: Report): Uint8Array {
  const rows: string[] = [];
  const mk = (vals: unknown[], bold = false) => `<row>${vals.map((v, i) => {
    const ref = `${colName(i)}${rows.length + 1}`;
    if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"${bold ? ' s="1"' : ""}><v>${v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${bold ? ' s="1"' : ""}><is><t>${esc(String(cell(v)))}</t></is></c>`;
  }).join("")}</row>`;
  rows.push(mk([r.title], true));
  rows.push(mk([]));
  rows.push(mk(r.columns.map((c) => c.label), true));
  for (const row of r.rows) rows.push(mk(r.columns.map((c) => row[c.key])));
  if (r.totals) rows.push(mk(r.columns.map((c, i) => (i === 0 ? "TOTAL" : r.totals![c.key] ?? "")), true));
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.join("")}</sheetData></worksheet>`;
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Report" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    "xl/styles.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  };
  return zipSync(files);
}

/** Minimal text-table PDF (A4 landscape, Helvetica, Latin-1). For Arabic or rich layout use the browser's Print → Save as PDF on the report page. */
export function toPdf(r: Report): Uint8Array {
  const W = 842, H = 595, M = 30, LH = 12;
  const latin = (s: string) => s.replace(/[^\x20-\x7E -ÿ]/g, "?").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const fmt = (v: unknown, t: string) => (typeof v === "number" ? (t === "pct" ? `${v.toFixed(1)}%` : t === "number" ? String(Math.round(v * 1000) / 1000) : v.toLocaleString("en-US", { maximumFractionDigits: t === "money" ? 3 : 1 })) : String(cell(v)));
  const usable = W - 2 * M, cw = usable / r.columns.length;
  const maxCh = Math.max(4, Math.floor(cw / 4.6));
  const trunc = (s: string) => (s.length > maxCh ? s.slice(0, maxCh - 1) + "…" : s).replace("…", ".");
  const lines: { y: number; x: number; t: string; b?: boolean }[][] = [[]];
  let y = H - M, page = 0;
  const push = (cells: string[], bold = false) => { if (y < M + LH) { lines.push([]); page++; y = H - M; } cells.forEach((c, i) => lines[page].push({ y, x: M + i * cw, t: trunc(c), b: bold })); y -= LH; };
  lines[0].push({ y, x: M, t: r.title, b: true }); y -= LH * 1.6;
  if (r.subtitle) { lines[0].push({ y, x: M, t: r.subtitle.slice(0, 160) }); y -= LH * 1.4; }
  push(r.columns.map((c) => c.label), true);
  for (const row of r.rows) push(r.columns.map((c) => fmt(row[c.key], c.type)));
  if (r.totals) push(r.columns.map((c, i) => (i === 0 ? "TOTAL" : r.totals![c.key] !== undefined ? fmt(r.totals![c.key], c.type) : "")), true);
  const objs: string[] = []; const add = (s: string) => { objs.push(s); return objs.length; };
  const catalog = add("<< /Type /Catalog /Pages 2 0 R >>"); void catalog;
  add(""); // pages placeholder (index 2)
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const pageIds: number[] = [];
  for (const pg of lines) {
    const content = pg.map((l) => `BT /${l.b ? "F2" : "F1"} ${l.b ? 8 : 8} Tf ${l.x.toFixed(1)} ${l.y.toFixed(1)} Td (${latin(l.t)}) Tj ET`).join("\n");
    const cid = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${cid} 0 R >>`));
  }
  objs[1] = `<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  let out = "%PDF-1.4\n"; const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const bytes = new Uint8Array(out.length); for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}
