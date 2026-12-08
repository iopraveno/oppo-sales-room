// Storage for the runrates dataset.
// On Vercel it uses a private Vercel Blob store (connect one to the project; the SDK picks up its
// credentials from the environment). Locally, without Blob credentials, it writes to ./.data instead.
import { put, get, del } from '@vercel/blob';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';

const hasBlob = Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const LOCAL = path.resolve(process.cwd(), '.data');

// On Vercel we refuse to run without a Blob store (files written to the function's disk would vanish).
export const storeReady = () => hasBlob || !process.env.VERCEL;

export async function readBytes(name) {
  if (!hasBlob) {
    try { return await readFile(path.join(LOCAL, name)); } catch { return null; }
  }
  const r = await get(name, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200 || !r.stream) return null;
  return Buffer.from(await new Response(r.stream).arrayBuffer());
}

export async function writeBytes(name, buf, contentType) {
  if (!hasBlob) {
    const f = path.join(LOCAL, name);
    await mkdir(path.dirname(f), { recursive: true });
    await writeFile(f, buf);
    return;
  }
  await put(name, buf, { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType });
}

export async function removeBytes(name) {
  if (!hasBlob) { await rm(path.join(LOCAL, name), { force: true }); return; }
  await del(name);
}
