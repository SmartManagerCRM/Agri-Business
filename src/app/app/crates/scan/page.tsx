import { redirect } from "next/navigation";
import { requireModule, tenantRun } from "@/lib/auth";
import { findCrateByToken } from "@/services/crates";
import { PageHeader, Alert } from "@/components/ui";
import { QrScanner } from "@/components/QrScanner";
import { getT } from "@/lib/i18n/server";

export default async function ScanPage({ searchParams }: { searchParams: Promise<{ t?: string; code?: string }> }) {
  const s = await requireModule("crates"); const t = await getT(); const sp = await searchParams;
  let error: string | null = null;
  const q = sp.t ?? sp.code;
  if (q) {
    try {
      const c = await tenantRun(s, (tx, ctx) => findCrateByToken(tx, ctx, q));
      redirect(`/app/crates/${c.id}`);
    } catch (e) { if ((e as { digest?: string }).digest?.startsWith("NEXT_REDIRECT")) throw e; error = (e as Error).message; }
  }
  return (<><PageHeader title="Scan a crate" subtitle={t("Scan the QR label with your phone to see the crate instantly.")} />{error && <div className="mb-4"><Alert tone="error">{t(error)}</Alert></div>}<QrScanner /></>);
}
