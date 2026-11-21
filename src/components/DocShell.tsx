import type { tenants } from "@/db/schema";

/** Printable business document with the tenant's branding. */
export function DocShell({ tenant, title, reference, date, party, extra, children }: { tenant: typeof tenants.$inferSelect; title: string; reference: string; date: string; party?: { label: string; name: string; lines: string[] }; extra?: string; children: React.ReactNode }) {
  const b = tenant.branding ?? {};
  return (
    <div className="print-doc rounded-xl border bg-white p-8 shadow-sm print:border-0 print:p-0 print:shadow-none">
      <div className="flex items-start justify-between border-b-4 pb-4" style={{ borderColor: b.primaryColor || "#1b4a25" }}>
        <div className="flex items-center gap-3">
          {b.logoUrl && /* eslint-disable-next-line @next/next/no-img-element */ <img src={b.logoUrl} alt="" className="h-14 w-14 object-contain" />}
          <div><div className="text-xl font-bold" style={{ color: b.primaryColor || "#1b4a25" }}>{b.companyName || tenant.name}</div><div className="whitespace-pre-line text-xs text-slate-600">{[b.address, b.phone, b.email, b.taxId && `Tax ID: ${b.taxId}`].filter(Boolean).join("\n")}</div></div>
        </div>
        <div className="text-end"><div className="text-2xl font-black tracking-wide">{title}</div><div className="text-sm">N° <b>{reference}</b></div><div className="text-sm">{date}</div></div>
      </div>
      {party && <div className="my-5 rounded-lg bg-slate-50 p-3 text-sm"><div className="text-xs font-semibold uppercase text-slate-500">{party.label}</div><div className="font-semibold">{party.name}</div>{party.lines.map((l, i) => <div key={i} className="text-slate-600">{l}</div>)}{extra && <div className="mt-1 text-xs text-slate-500">{extra}</div>}</div>}
      {children}
      <div className="mt-10 border-t pt-3 text-center text-xs text-slate-500">{b.footer || ""}</div>
    </div>
  );
}
