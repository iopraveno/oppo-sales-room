// Vercel Routing Middleware: every page, script and data file needs a valid session cookie.
// Only the login page, the login/logout endpoints, fonts and the favicon are public.
import { next } from '@vercel/functions';
import { COOKIE, readCookie, safeEqual, sessionToken } from './lib/auth.js';

export const config = {
  matcher: ['/((?!login|api/login|api/logout|fonts/|favicon\\.svg).*)'],
};

export default async function middleware(request) {
  const password = process.env.DASHBOARD_PASSWORD;
  if (!password) {
    return new Response('DASHBOARD_PASSWORD is not set in the Vercel project environment variables.', {
      status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const got = readCookie(request.headers.get('cookie'), COOKIE);
  if (got && safeEqual(got, await sessionToken(password))) return next();

  const url = new URL(request.url);
  // The daily Vercel cron (price check) has no session; it carries CRON_SECRET instead.
  const cron = process.env.CRON_SECRET;
  if (cron && (url.pathname === '/api/prices' || url.pathname === '/api/pricewatch') && safeEqual(request.headers.get('authorization') || '', `Bearer ${cron}`)) return next();
  if (url.pathname.startsWith('/data/') || url.pathname.startsWith('/api/')) {
    return new Response('Unauthorized', { status: 401, headers: { 'cache-control': 'no-store' } });
  }
  const to = new URL('/login', url);
  if (url.pathname !== '/' && url.pathname !== '/index.html') to.searchParams.set('next', url.pathname + url.search);
  return new Response(null, { status: 302, headers: { Location: to.pathname + to.search, 'cache-control': 'no-store' } });
}
