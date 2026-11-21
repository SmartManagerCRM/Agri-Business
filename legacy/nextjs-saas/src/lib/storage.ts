import "server-only";
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import { AwsClient } from "aws4fetch";

/** Pluggable file storage: local disk (dev / VPS) or any S3-compatible service (Cloudflare R2, MinIO, Backblaze, AWS S3...). */
const driver = () => process.env.STORAGE_DRIVER ?? "local";
const localDir = () => path.resolve(process.env.STORAGE_LOCAL_DIR ?? "./storage");

function s3() {
  const { S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_REGION } = process.env;
  if (!S3_ENDPOINT || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) throw new Error("S3 storage is not configured");
  const client = new AwsClient({ accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY, region: S3_REGION ?? "auto", service: "s3" });
  return { client, base: `${S3_ENDPOINT.replace(/\/$/, "")}/${S3_BUCKET}` };
}

const safeKey = (k: string) => { if (!/^[a-zA-Z0-9/_\-.]+$/.test(k) || k.includes("..")) throw new Error("Invalid storage key"); return k; };

export async function putFile(key: string, data: Uint8Array, contentType: string) {
  safeKey(key);
  if (driver() === "s3") {
    const { client, base } = s3();
    const r = await client.fetch(`${base}/${key}`, { method: "PUT", body: data as BodyInit, headers: { "content-type": contentType } });
    if (!r.ok) throw new Error(`Storage upload failed (${r.status})`);
    return;
  }
  const p = path.join(localDir(), key);
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, data);
}

export async function getFile(key: string): Promise<Uint8Array | null> {
  safeKey(key);
  if (driver() === "s3") {
    const { client, base } = s3();
    const r = await client.fetch(`${base}/${key}`);
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  }
  try { return new Uint8Array(await readFile(path.join(localDir(), key))); } catch { return null; }
}

export async function deleteFile(key: string) {
  safeKey(key);
  if (driver() === "s3") { const { client, base } = s3(); await client.fetch(`${base}/${key}`, { method: "DELETE" }); return; }
  try { await unlink(path.join(localDir(), key)); } catch { /* already gone */ }
}

export const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp", "application/pdf", "text/plain", "text/csv", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"];
export const MAX_FILE = 10 * 1024 * 1024;
