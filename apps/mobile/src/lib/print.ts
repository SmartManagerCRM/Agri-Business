import { Capacitor, registerPlugin } from '@capacitor/core';
import qrcode from 'qrcode-generator';
import JsBarcode from 'jsbarcode';

interface PrintPlugin { printHtml(o: { html: string; name: string }): Promise<void> }
const Native = registerPlugin<PrintPlugin>('SmartPrint');

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const BASE_CSS = `*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#23352A;margin:0;padding:16px}h1{font-size:20px;margin:0 0 4px;color:#164B35}h2{font-size:14px;margin:16px 0 6px}
table{width:100%;border-collapse:collapse;font-size:12px}th,td{border-bottom:1px solid #d5e2d8;padding:5px 4px;text-align:start}th{background:#EAF5EC;font-size:11px;text-transform:uppercase}td.n,th.n{text-align:end}
.brand{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #164B35;padding-bottom:8px;margin-bottom:12px}.muted{color:#5F7266;font-size:12px}.tot{font-weight:bold;font-size:14px}
.label{page-break-inside:avoid;border:1px dashed #164B35;border-radius:8px;padding:8px;margin:6px;width:calc(50% - 16px);display:inline-block;vertical-align:top;text-align:center}.label svg{max-width:100%}
@media print{.noprint{display:none}}`;

/** Print through the Android print system (any printer / Save as PDF). On the web it uses the browser's print dialog. */
export async function printHtml(name: string, bodyHtml: string, rtl = false): Promise<void> {
  const html = `<!doctype html><html dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(name)}</title><style>${BASE_CSS}</style></head><body>${bodyHtml}</body></html>`;
  if (Capacitor.isNativePlatform()) { await Native.printHtml({ html, name }); return; }
  const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(f);
  f.srcdoc = html; await new Promise((r) => { f.onload = () => r(null); });
  f.contentWindow?.focus(); f.contentWindow?.print(); setTimeout(() => f.remove(), 60_000);
}

export const qrSvg = (text: string, cell = 4) => { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: cell, margin: 2, scalable: true }); };
export function barcodeSvg(text: string): string {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  JsBarcode(el, text, { format: 'CODE128', height: 40, width: 1.6, fontSize: 12, margin: 2, displayValue: true }); return el.outerHTML;
}
export interface LabelCrate { code: string; type_name?: string; max_g?: number; product_name?: string | null; lot_number?: string | null; net_g?: number }
/** Printable crate labels: QR (scanned by the app) + Code 128 barcode (scanned by hardware readers), two per row. */
export function crateLabelsHtml(crates: LabelCrate[], kgFmt: (g: number) => string): string {
  return crates.map((c) => `<div class="label"><div style="font-weight:bold;font-size:15px">${esc(c.code)}</div><div style="width:120px;margin:4px auto">${qrSvg(c.code)}</div>${barcodeSvg(c.code)}<div class="muted">${esc(c.type_name ?? '')}${c.max_g ? ` · max ${esc(kgFmt(c.max_g))}` : ''}</div>${c.product_name ? `<div style="font-size:12px">${esc(c.product_name)} ${c.lot_number ? `· ${esc(c.lot_number)}` : ''}</div>` : ''}</div>`).join('');
}
export const escapeHtml = esc;

/** Hand a text file (CSV) to the user: share sheet on Android, download in a browser. */
export async function shareFile(name: string, content: string, mime = 'text/csv'): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
    const w = await Filesystem.writeFile({ path: name, data: content, directory: Directory.Cache, encoding: Encoding.UTF8 });
    await Share.share({ title: name, url: w.uri, dialogTitle: name }); return;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
