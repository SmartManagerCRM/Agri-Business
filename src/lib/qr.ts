import "server-only";
import QRCode from "qrcode";
import { headers } from "next/headers";

export async function appOrigin() {
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  const h = await headers();
  const proto = h.get("x-forwarded-proto") ?? "http";
  return `${proto}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}
export const crateQrPayload = (origin: string, token: string) => `${origin}/app/crates/scan?t=${token}`;
export const qrSvg = (text: string) => QRCode.toString(text, { type: "svg", margin: 0, errorCorrectionLevel: "M" });
