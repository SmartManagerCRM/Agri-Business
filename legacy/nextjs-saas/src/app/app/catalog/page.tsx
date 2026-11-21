import Link from "next/link";
import { requireModule, can } from "@/lib/auth";
import { PageHeader, Grid } from "@/components/ui";
import { getT } from "@/lib/i18n/server";

export default async function CatalogSettings() {
  const s = await requireModule("products"); const t = await getT();
  const items = [["products", "Products", "Catalog with storage recommendations"], ["categories", "Categories", "Group products"], ["varieties", "Varieties", "Varieties per product"], ["grades", "Quality grades", "Grade A/B/C and custom grades"], ["packaging-formats", "Packaging formats", "1 kg … 20 kg cartons and custom formats"], ["crate-types", "Crate types", "Reusable plastic crate sizes"], ["packaging-materials", "Packaging materials", "Cartons, bags, labels"], ["exchange-rates", "Exchange rates", "TND, EUR, USD, SAR, GBP"]];
  return (<><PageHeader title="Catalog settings" /><Grid cols={4}>{items.filter(() => can(s, "products.view")).map(([k, n, d]) => <Link key={k} href={`/app/data/${k}`} className="card block p-4 hover:border-brand-400"><div className="font-semibold text-brand-800">{t(n)}</div><p className="mt-1 text-xs text-slate-500">{t(d)}</p></Link>)}</Grid></>);
}
