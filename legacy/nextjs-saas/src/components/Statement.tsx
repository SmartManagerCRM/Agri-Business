import { DataTable } from "./ui";
import { fmtDate, fmtMoney } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export type StatementRow = { id: string; date: string; ref: string; desc: string; debit: number; credit: number };
export async function Statement({ rows, currency, debitLabel, creditLabel }: { rows: StatementRow[]; currency: string; debitLabel: string; creditLabel: string }) {
  const t = await getT();
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
  let bal = 0;
  const withBal = sorted.map((r) => { bal += r.debit - r.credit; return { ...r, bal }; });
  return (<>
    <DataTable rows={withBal} empty="No transactions." cols={[{ key: "d", label: "Date", render: (r) => fmtDate(r.date) }, { key: "r", label: "Reference", render: (r) => r.ref }, { key: "x", label: "Description", render: (r) => r.desc },
      { key: "db", label: debitLabel, align: "end", render: (r) => (r.debit ? fmtMoney(r.debit, currency) : "") }, { key: "cr", label: creditLabel, align: "end", render: (r) => (r.credit ? fmtMoney(r.credit, currency) : "") }, { key: "b", label: "Balance", align: "end", render: (r) => <b>{fmtMoney(r.bal, currency)}</b> }]} />
    <div className="border-t border-[var(--line)] p-3 text-end text-sm">{t("Closing balance")}: <b>{fmtMoney(bal, currency)}</b></div>
  </>);
}
