import { requireSession, tenantRun } from "@/lib/auth";
import { PageHeader, Card, LinkButton } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { defineAction } from "@/lib/action";
import { z } from "zod";
import { importStarterCatalog } from "@/services/tenants";
import { products } from "@/db/schema";
import { sql } from "drizzle-orm";
import { getT } from "@/lib/i18n/server";

const importAction = defineAction(z.object({}), { perm: "products.manage" }, async (_i, tx, ctx) => { const n = await importStarterCatalog(tx, ctx.tenantId); return { message: `${n} products added`, redirect: "/app/data/products" }; });

export default async function Welcome() {
  const s = await requireSession(); const t = await getT();
  const [{ n }] = await tenantRun(s, (tx) => tx.select({ n: sql<number>`count(*)::int` }).from(products));
  return (
    <>
      <PageHeader title="Welcome to SmartManager" subtitle={s.tenant?.name} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t("1. Build your catalog")}>
          <p className="mb-3 text-sm text-slate-600">{t("Add your products (dates, pomegranates, oranges…) with their recommended storage conditions. You can also load an editable starter list.")}</p>
          <div className="flex flex-wrap gap-2"><LinkButton href="/app/data/products/new">{t("Add a product")}</LinkButton>
            {n === 0 && <ActionForm action={importAction} submit="Load starter products" compact />}</div>
        </Card>
        <Card title={t("2. Set up storage")}><p className="mb-3 text-sm text-slate-600">{t("Create warehouses, cold rooms and your plastic crate types.")}</p><div className="flex gap-2"><LinkButton href="/app/warehouses" variant="ghost">{t("Warehouses")}</LinkButton><LinkButton href="/app/data/crate-types" variant="ghost">{t("Crate types")}</LinkButton></div></Card>
        <Card title={t("3. Add suppliers & customers")}><div className="flex gap-2"><LinkButton href="/app/data/suppliers/new" variant="ghost">{t("New supplier")}</LinkButton><LinkButton href="/app/data/customers/new" variant="ghost">{t("New customer")}</LinkButton></div></Card>
        <Card title={t("4. Record your first purchase")}><LinkButton href="/app/purchases/new" variant="accent">{t("New purchase")}</LinkButton></Card>
      </div>
    </>
  );
}
