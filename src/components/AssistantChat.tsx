"use client";
import { useRef, useState } from "react";
import { askAction } from "@/app/actions/assistant";
import { useT } from "./I18nProvider";

type Msg = { role: "user" | "bot"; text: string; meta?: string };
export function AssistantChat({ examples }: { examples: string[] }) {
  const t = useT();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  async function send(text: string) {
    if (!text.trim() || busy) return;
    setMsgs((m) => [...m, { role: "user", text }]); setQ(""); setBusy(true);
    const r = await askAction(text);
    setMsgs((m) => [...m, "error" in r ? { role: "bot", text: t(r.error) } : { role: "bot", text: r.answer, meta: `${r.mode === "ai" ? "AI" : t("rule-based")} · ${t("data used")}: ${r.used.join(", ") || "—"}` }]);
    setBusy(false); setTimeout(() => end.current?.scrollIntoView({ behavior: "smooth" }), 50);
  }
  return (
    <div className="card flex h-[70vh] flex-col">
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {msgs.length === 0 && <div><p className="mb-2 text-sm text-slate-500">{t("Ask about your stock, costs, margins and risks. The assistant reads your real data and never changes it.")}</p><div className="flex flex-wrap gap-2">{examples.map((e) => <button key={e} onClick={() => send(e)} className="btn-ghost btn-sm text-start">{e}</button>)}</div></div>}
        {msgs.map((m, i) => (
          <div key={i} className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-sm ${m.role === "user" ? "ms-auto bg-brand-700 text-white" : "bg-slate-100"}`}>{m.text}{m.meta && <div className="mt-1 text-[10px] opacity-60">{m.meta}</div>}</div>))}
        {busy && <div className="text-sm text-slate-400">…</div>}<div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); send(q); }} className="flex gap-2 border-t p-3"><input value={q} onChange={(e) => setQ(e.target.value)} maxLength={600} placeholder={t("Type your question…")} className="input" /><button disabled={busy} className="btn-primary">{t("Ask")}</button></form>
    </div>
  );
}
