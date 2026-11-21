"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useT } from "./I18nProvider";

/** Mobile QR scanning with the device camera (html5-qrcode). Falls back to manual code entry. */
export function QrScanner() {
  const t = useT();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [active, setActive] = useState(false);
  const [manual, setManual] = useState("");
  const scanner = useRef<{ stop: () => Promise<void>; clear: () => void } | null>(null);

  const handle = (text: string) => {
    const code = text.match(/CRATE-\d+/i)?.[0];
    const token = text.match(/[?&]t=([a-f0-9]{16,})/i)?.[1] ?? (/^[a-f0-9]{32}$/i.test(text.trim()) ? text.trim() : null);
    router.push(`/app/crates/scan?${token ? `t=${token}` : `code=${encodeURIComponent(code ?? text.trim())}`}`);
  };

  async function start() {
    setErr(null);
    try {
      const { Html5Qrcode } = await import("html5-qrcode");
      const s = new Html5Qrcode("qr-reader");
      scanner.current = s as never;
      setActive(true);
      await s.start({ facingMode: "environment" }, { fps: 10, qrbox: { width: 240, height: 240 } }, (text) => { s.stop().catch(() => {}); setActive(false); handle(text); }, () => {});
    } catch (e) { setActive(false); setErr(t("Camera unavailable. Allow camera access (HTTPS required) or type the crate code below.") + ` (${(e as Error).message ?? e})`); }
  }
  useEffect(() => () => { scanner.current?.stop().catch(() => {}); }, []);
  return (
    <div className="mx-auto max-w-md space-y-4">
      <div id="qr-reader" className="overflow-hidden rounded-xl bg-slate-900" style={{ minHeight: active ? 280 : 0 }} />
      {!active && <button onClick={start} className="btn-primary w-full !py-4 text-base">📷 {t("Start camera scan")}</button>}
      {err && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{err}</p>}
      <form onSubmit={(e) => { e.preventDefault(); if (manual.trim()) handle(manual); }} className="flex gap-2">
        <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="CRATE-000145" className="input" autoCapitalize="characters" />
        <button className="btn-ghost">{t("Open")}</button>
      </form>
    </div>
  );
}
