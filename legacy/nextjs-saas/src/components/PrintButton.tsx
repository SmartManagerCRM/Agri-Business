"use client";
import { useT } from "./I18nProvider";
export function PrintButton({ label = "Print / PDF" }: { label?: string }) {
  const t = useT();
  return <button type="button" onClick={() => window.print()} className="btn-ghost no-print">🖨 {t(label)}</button>;
}
