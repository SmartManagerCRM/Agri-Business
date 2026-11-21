"use server";
import { z } from "zod";
import { defineAction } from "@/lib/action";
import { ask } from "@/services/assistant";
import { audit } from "@/services/common";

export type AssistantReply = { answer: string; used: string[]; mode: "ai" | "rules" };
export const askAction = async (question: string): Promise<AssistantReply | { error: string }> => {
  const h = defineAction(z.object({ q: z.string().min(2).max(600) }), { perm: "assistant.view", feature: "ai_assistant" }, async (i, tx, ctx) => {
    const r = await ask(tx, ctx, i.q, true); await audit(tx, ctx, "ask", "assistant", null, null, { q: i.q.slice(0, 200), mode: r.mode, tools: r.used });
    return { message: JSON.stringify(r) };
  });
  const fd = new FormData(); fd.set("q", question);
  const res = await h(null, fd);
  if (res?.error) return { error: res.error };
  return JSON.parse(res!.message!) as AssistantReply;
};
