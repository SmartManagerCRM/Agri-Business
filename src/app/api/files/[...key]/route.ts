import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getFile } from "@/lib/storage";

/** Tenant-scoped file download: the first path segment of every key is the tenant id. */
export async function GET(_req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const s = await getSession();
  if (!s) return new NextResponse("Unauthorized", { status: 401 });
  const { key } = await params;
  const k = key.join("/");
  if (!s.user.isSuperAdmin && key[0] !== s.ctx.tenantId) return new NextResponse("Forbidden", { status: 403 });
  const data = await getFile(k);
  if (!data) return new NextResponse("Not found", { status: 404 });
  const ext = k.split(".").pop()?.toLowerCase() ?? "";
  const type = ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", pdf: "application/pdf", txt: "text/plain", csv: "text/csv" } as Record<string, string>)[ext] ?? "application/octet-stream";
  return new NextResponse(data as BodyInit, { headers: { "content-type": type, "x-content-type-options": "nosniff", "content-disposition": type.startsWith("image/") || type === "application/pdf" ? "inline" : "attachment", "cache-control": "private, max-age=300" } });
}
