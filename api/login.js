import { COOKIE, WH_COOKIE, MAX_AGE, safeEqual, safeNext, sessionToken, warehouseToken } from '../lib/auth.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function POST(request) {
  const password = process.env.DASHBOARD_PASSWORD;
  if (!password) return new Response('DASHBOARD_PASSWORD is not set.', { status: 503 });

  let given = '';
  let nextPath = '/';
  try {
    const form = await request.formData();
    given = String(form.get('password') || '');
    nextPath = safeNext(form.get('next'));
  } catch {
    // malformed body: treat as a wrong password
  }

  // the warehouse password opens only the warehouse
  const wh = process.env.WAREHOUSE_PASSWORD;
  if (wh && !safeEqual(given, password) && safeEqual(given, wh)) {
    const token = await warehouseToken(wh);
    return new Response(null, {
      status: 303,
      headers: {
        Location: '/warehouse',
        'Set-Cookie': `${WH_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${MAX_AGE}`,
        'cache-control': 'no-store',
      },
    });
  }

  if (!safeEqual(given, password)) {
    await wait(800); // slows down guessing
    const qs = new URLSearchParams({ error: '1' });
    if (nextPath !== '/') qs.set('next', nextPath);
    return new Response(null, { status: 303, headers: { Location: `/login?${qs}`, 'cache-control': 'no-store' } });
  }

  const token = await sessionToken(password);
  return new Response(null, {
    status: 303,
    headers: {
      Location: nextPath,
      'Set-Cookie': `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${MAX_AGE}`,
      'cache-control': 'no-store',
    },
  });
}

export function GET() {
  return new Response(null, { status: 303, headers: { Location: '/login' } });
}
