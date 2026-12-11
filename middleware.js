// Vercel Routing Middleware: every page, script and data file needs a valid session cookie.
// Only the login page, the login/logout endpoints, fonts and the favicon are public.
import { next } from '@vercel/functions';
import { roleOf, safeEqual } from './lib/auth.js';

// what the warehouse password opens: the warehouse page, its data and the shared styles
const WAREHOUSE_PATHS = /^\/(?:warehouse(?:\.html)?|warehouse\.js|api\/warehouse|styles\.css|vendor\/xlsx\.full\.min\.js)$/;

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
  const url = new URL(request.url);
  const role = await roleOf(request);
  if (role === 'sales') return next();
  if (role === 'warehouse') {
    if (WAREHOUSE_PATHS.test(url.pathname)) return next();
    // the warehouse password opens nothing of the sales room
    if (url.pathname.startsWith('/data/') || url.pathname.startsWith('/api/')) return new Response('Unauthorized', { status: 401, headers: { 'cache-control': 'no-store' } });
    return new Response(null, { status: 302, headers: { Location: '/warehouse', 'cache-control': 'no-store' } });
  }

  // The daily Vercel cron (price check) has no session; it carries CRON_SECRET instead.
  const cron = process.env.CRON_SECRET;
  if (cron && (url.pathname === '/api/prices' || url.pathname === '/api/pricewatch' || url.pathname === '/api/warehouse') && safeEqual(request.headers.get('authorization') || '', `Bearer ${cron}`)) return next();
  if (url.pathname.startsWith('/data/') || url.pathname.startsWith('/api/')) {
    return new Response('Unauthorized', { status: 401, headers: { 'cache-control': 'no-store' } });
  }
  const to = new URL('/login', url);
  if (url.pathname !== '/' && url.pathname !== '/index.html') to.searchParams.set('next', url.pathname + url.search);
  return new Response(null, { status: 302, headers: { Location: to.pathname + to.search, 'cache-control': 'no-store' } });
}
