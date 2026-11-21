"use client";
import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useT } from "./I18nProvider";
import type { ActionState } from "@/lib/action";

type Action = (prev: ActionState, fd: FormData) => Promise<ActionState>;

export function ActionForm({ action, children, submit = "Save", className, resetOnSuccess = false, footer, confirm, compact, danger }: {
  action: Action; children?: ReactNode; submit?: string; className?: string; resetOnSuccess?: boolean; footer?: ReactNode; confirm?: string; compact?: boolean; danger?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [state, formAction, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const f = ref.current;
    if (!f) return;
    f.querySelectorAll(".field-error").forEach((n) => n.remove());
    f.querySelectorAll("[aria-invalid]").forEach((n) => n.removeAttribute("aria-invalid"));
    if (state?.fieldErrors) {
      for (const [k, msg] of Object.entries(state.fieldErrors)) {
        const el = f.elements.namedItem(k) as HTMLElement | null;
        if (!el || el instanceof RadioNodeList) continue;
        el.setAttribute("aria-invalid", "true");
        const p = document.createElement("p"); p.className = "field-error"; p.textContent = t(msg);
        el.parentElement?.appendChild(p);
      }
    }
    if (state?.ok) {
      if (state.redirect) router.push(state.redirect);
      else { router.refresh(); if (resetOnSuccess) f.reset(); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <form ref={ref} action={formAction} className={className} onSubmit={(e) => { if (confirm && !window.confirm(t(confirm))) e.preventDefault(); }}>
      {children}
      {state?.error && <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{t(state.error)}</div>}
      {state?.ok && state.message && <div className="mt-3 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm text-brand-900">{t(state.message)}</div>}
      <div className={compact ? "contents" : "mt-4 flex items-center gap-2"}>
        <button type="submit" disabled={pending} className={danger ? "btn-danger btn-sm" : compact ? "btn-ghost btn-sm" : "btn-primary"}>{pending ? "…" : t(submit)}</button>
        {footer}
      </div>
    </form>
  );
}
