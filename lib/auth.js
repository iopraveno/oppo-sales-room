// Shared helpers for the password gate.
// The session cookie holds a SHA-256 of the password (plus a fixed prefix), never the password itself.
// Changing DASHBOARD_PASSWORD in Vercel logs everyone out.

export const COOKIE = 'ox_session';
export const MAX_AGE = 60 * 60 * 24 * 30; // 30 days

export async function sessionToken(password) {
  const data = new TextEncoder().encode(`oppo-sales-room:v1:${password}`);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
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
