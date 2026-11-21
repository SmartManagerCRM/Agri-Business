"use server";
import { z } from "zod";
import { defineAction } from "@/lib/action";
import { importStarterCatalog } from "@/services/tenants";

export const importStarterAction = defineAction(z.object({}), { perm: "products.manage" }, async (_i, tx, ctx) => { const n = await importStarterCatalog(tx, ctx.tenantId); return { message: `${n} products added`, redirect: "/app/data/products" }; });
