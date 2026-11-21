import { NextResponse } from "next/server";
import { getSession, tenantRun, can } from "@/lib/auth";
import { REPORTS, buildReport } from "@/lib/reports";
import { toCsv, toPdf, toXlsx } from "@/lib/export";

export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const s = await getSession();
  if (!s || s.user.isSuperAdmin || s.access !== "ok") return new NextResponse("Unauthorized", { status: 401 });
  const { key } = await params;
  const def = REPORTS.find((r) => r.key === key);
  if (!def || !can(s, `${def.module}.view`) || !can(s, "reports.view")) return new NextResponse("Forbidden", { status: 403 });
  const url = new URL(req.url); const f = Object.fromEntries(url.searchParams.entries());
  const rep = await tenantRun(s, (tx, ctx) => buildReport(tx, ctx, key, f));
  if (!rep) return new NextResponse("Not found", { status: 404 });
  const name = `${key}-${new Date().toISOString().slice(0, 10)}`;
  const fmt = url.searchParams.get("format");
  if (fmt === "xlsx") return new NextResponse(toXlsx(rep) as BodyInit, { headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="${name}.xlsx"` } });
  if (fmt === "pdf") return new NextResponse(toPdf(rep) as BodyInit, { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${name}.pdf"` } });
  return new NextResponse(toCsv(rep), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}.csv"` } });
}
