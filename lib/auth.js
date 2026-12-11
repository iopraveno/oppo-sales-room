// Shared helpers for the password gate.
// The session cookie holds a SHA-256 of the password (plus a fixed prefix), never the password itself.
// Changing DASHBOARD_PASSWORD in Vercel logs everyone out.

export const COOKIE = 'ox_session';
// The warehouse has its own password (WAREHOUSE_PASSWORD) and cookie: it opens only the warehouse.
// The sales session opens the warehouse too, without that password.
export const WH_COOKIE = 'ox_wh';
export const MAX_AGE = 60 * 60 * 24 * 30; // 30 days

export async function sessionToken(password) {
  const data = new TextEncoder().encode(`oppo-sales-room:v1:${password}`);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function warehouseToken(password) {
  const data = new TextEncoder().encode(`oppo-sales-room:warehouse:v1:${password}`);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 'sales' (everything), 'warehouse' (only the warehouse) or null
export async function roleOf(request) {
  const header = request.headers.get('cookie');
  const sales = process.env.DASHBOARD_PASSWORD;
  const got = readCookie(header, COOKIE);
  if (sales && got && safeEqual(got, await sessionToken(sales))) return 'sales';
  const wh = process.env.WAREHOUSE_PASSWORD;
  const w = readCookie(header, WH_COOKIE);
  if (wh && w && safeEqual(w, await warehouseToken(wh))) return 'warehouse';
  return null;
}

export function readCookie(header, name) {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export function safeEqual(a, b) {
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export function safeNext(path) {
  const p = String(path || '/');
  if (!p.startsWith('/') || p.startsWith('//') || p.startsWith('/\\')) return '/';
  return p;
}
