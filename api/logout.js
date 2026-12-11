import { COOKIE, WH_COOKIE } from '../lib/auth.js';

export function GET() {
  const h = new Headers({ Location: '/login?out=1', 'cache-control': 'no-store' });
  h.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  h.append('Set-Cookie', `${WH_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  return new Response(null, { status: 303, headers: h });
}
