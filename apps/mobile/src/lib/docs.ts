import type { TFunction } from 'i18next';
import { escapeHtml as e } from './print';
import { fmtDate, fmtKg, fmtMoney } from './format';
import type { Lang } from '../i18n';

export type DocKind = 'quotation' | 'order' | 'delivery' | 'invoice' | 'receipt';
/** Printable sales documents, generated on demand from live data — nothing is stored on any server. */
export function docHtml(kind: DocKind, o: any, t: TFunction, lang: Lang, pick?: { deliveryId?: string; paymentId?: string }): string {
  const M = (n: number) => e(fmtMoney(n, lang)), cur = o.business?.base_currency ?? 'TND';
  const delivery = kind === 'delivery' ? o.deliveries.find((d: any) => d.id === pick?.deliveryId) ?? o.deliveries[o.deliveries.length - 1] : null;
  const pay = kind === 'receipt' ? o.payments.find((p: any) => p.id === pick?.paymentId) ?? o.payments[o.payments.length - 1] : null;
  const number = kind === 'delivery' ? delivery?.delivery_no : kind === 'invoice' ? o.invoice_no : kind === 'receipt' ? `${o.order_no}-R${o.payments.indexOf(pay) + 1}` : o.order_no;
  const date = kind === 'delivery' ? delivery?.delivered_at : kind === 'receipt' ? pay?.paid_at : o.created_at;
  const head = `<div class="brand"><div><h1>${e(o.business?.name ?? '')}</h1><div class="muted">SmartManager Agri-Business</div></div><div style="text-align:end"><h1>${e(t(`doc.${kind}`))}</h1><div>${e(number ?? '')}</div><div class="muted">${e(fmtDate(date, lang))}</div></div></div>`;
  const c = o.customer ?? {};
  const cust = `<div style="margin-bottom:8px"><b>${e(c.name ?? '')}</b>${c.company ? ` · ${e(c.company)}` : ''}<div class="muted">${[c.address, c.country, c.phone, c.tax_id && `${t('f.taxId')}: ${c.tax_id}`].filter(Boolean).map((x) => e(x)).join(' · ')}</div></div>`;
  const fmtLine = (l: any) => `${e(l.product_name)} <span class="muted">${e(t('f.grade'))} ${e(l.grade)}${l.pack_format !== 'bulk' ? ` · ${parseInt(l.pack_format) / 1000} ${e(t('common.kg'))}` : ''}</span>`;
  let body = '';
  if (kind === 'delivery' && delivery) {
    body = `<table><thead><tr><th>${e(t('f.product'))}</th><th>${e(t('f.lot'))}</th><th class="n">${e(t('f.qtyKg'))}</th></tr></thead><tbody>${delivery.legs.map((g: any) => { const l = o.lines.find((x: any) => x.id === g.line_id); return `<tr><td>${l ? fmtLine(l) : ''}</td><td>${e(g.lot_number)}</td><td class="n">${e(fmtKg(g.qty_g, lang))}</td></tr>`; }).join('')}</tbody></table>
      <p class="muted">${e(t('doc.orderRef'))}: ${e(o.order_no)}</p><div style="display:flex;justify-content:space-between;margin-top:48px"><div>${e(t('doc.deliveredBy'))}: ________</div><div>${e(t('doc.receivedBy'))}: ________</div></div>`;
  } else if (kind === 'receipt' && pay) {
    body = `<p style="font-size:16px">${e(t('doc.receivedFrom'))} <b>${e(c.name ?? '')}</b></p><p class="tot">${M(pay.amount_millimes)}${pay.currency !== cur ? ` <span class="muted">(${e(fmtMoney(pay.orig_amount_millimes, lang, pay.currency))} × ${pay.fx_rate})</span>` : ''}</p>
      <p>${e(t('doc.forOrder'))} ${e(o.order_no)} · ${e(t(`f.m_${pay.method}`, { defaultValue: pay.method }))}</p><p class="muted">${e(t('doc.balanceAfter'))}: ${M(o.total_millimes - o.payments.filter((p: any) => p.paid_at <= pay.paid_at).reduce((s: number, p: any) => s + p.amount_millimes, 0))}</p><div style="margin-top:48px;text-align:end">${e(t('doc.signature'))}: ________</div>`;
  } else {
    const rows = o.lines.map((l: any) => `<tr><td>${fmtLine(l)}</td><td class="n">${e(fmtKg(l.qty_g, lang))}</td><td class="n">${M(l.unit_price_millimes)}</td><td class="n">${M(Math.round((l.qty_g * l.unit_price_millimes) / 1000))}</td></tr>`).join('');
    body = `<table><thead><tr><th>${e(t('f.product'))}</th><th class="n">${e(t('f.qtyKg'))}</th><th class="n">${e(t('doc.unitPrice'))}</th><th class="n">${e(t('doc.amount'))}</th></tr></thead><tbody>${rows}</tbody></table>
      <table style="margin-top:8px;width:55%;margin-inline-start:auto"><tr><td>${e(t('doc.subtotal'))}</td><td class="n">${M(o.goods_millimes)}</td></tr>${o.discount_millimes ? `<tr><td>${e(t('f.discount'))}</td><td class="n">−${M(o.discount_millimes)}</td></tr>` : ''}${o.transport_millimes ? `<tr><td>${e(t('f.transportCharge'))}</td><td class="n">${M(o.transport_millimes)}</td></tr>` : ''}${o.other_millimes ? `<tr><td>${e(t('f.otherCharge'))}</td><td class="n">${M(o.other_millimes)}</td></tr>` : ''}<tr class="tot"><td>${e(t('doc.total'))} (${e(cur)})</td><td class="n">${M(o.total_millimes)}</td></tr>${kind === 'invoice' ? `<tr><td>${e(t('f.paid'))}</td><td class="n">${M(o.paid_millimes)}</td></tr><tr class="tot"><td>${e(t('f.outstanding'))}</td><td class="n">${M(o.outstanding_millimes)}</td></tr>` : ''}</table>
      ${o.currency !== cur ? `<p class="muted">${e(t('doc.currencyNote', { cur: o.currency, rate: o.fx_rate }))}</p>` : ''}${kind === 'quotation' ? `<p class="muted">${e(t('doc.quoteNote'))}</p>` : ''}${o.notes ? `<p class="muted">${e(o.notes)}</p>` : ''}`;
  }
  return `${head}${cust}${body}`;
}
