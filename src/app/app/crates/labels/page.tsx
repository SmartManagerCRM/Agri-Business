import { and, asc, eq } from "drizzle-orm";
import { requireModule, tenantRun } from "@/lib/auth";
import { PageHeader, Card } from "@/components/ui";
import { Barcode } from "@/components/QrBarcode";
import { PrintButton } from "@/components/PrintButton";
import { crates } from "@/db/schema";
import { appOrigin, crateQrPayload, qrSvg } from "@/lib/qr";
import { getT } from "@/lib/i18n/server";
import { FilterBar } from "@/components/FilterBar";

export default async function Labels({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams; const s = await requireModule("crates"); const t = await getT(); const origin = await appOrigin();
  const from = Number(sp.from ?? 0), to = Number(sp.to ?? 999999);
  const rows = await tenantRun(s, async (tx, ctx) => {
    const conds = [eq(crates.tenantId, ctx.tenantId)]; if (sp.status) conds.push(eq(crates.status, sp.status as "empty"));
    return (await tx.select().from(crates).where(and(...conds)).orderBy(asc(crates.code)).limit(300)).filter((c) => { const n = Number(c.code.replace(/\D/g, "")); return n >= from && n <= to; });
  });
  const labels = await Promise.all(rows.map(async (c) => ({ c, svg: await qrSvg(crateQrPayload(origin, c.qrToken)) })));
  return (
    <>
      <PageHeader title="Crate QR labels" subtitle={t("Print on adhesive labels (62 × 40 mm). Use your browser's print dialog.")} actions={<PrintButton label="Print labels" />} back={{ href: "/app/crates", label: "Plastic crates" }} />
      <FilterBar values={sp} filters={[{ name: "from", label: "From crate no.", type: "text" }, { name: "to", label: "To crate no.", type: "text" }, { name: "status", label: "Status", options: ["empty", "occupied", "reserved"] }]} />
      <Card pad><div className="flex flex-wrap gap-2">
        {labels.map(({ c, svg }) => (
          <div key={c.id} className="crate-label flex items-center gap-2 rounded border border-dashed border-slate-300 p-2">
            <div className="h-[30mm] w-[30mm] shrink-0" dangerouslySetInnerHTML={{ __html: svg }} />
            <div className="min-w-0 flex-1"><div className="text-sm font-black">{c.code}</div><div className="text-[9px] text-slate-500">SmartManager</div><div className="mt-1"><Barcode value={c.code} height={22} /></div></div>
          </div>))}
        {!labels.length && <p className="text-sm text-slate-500">{t("No crates match.")}</p>}
      </div></Card>
    </>
  );
}
