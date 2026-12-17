import { defineMiddleware } from 'astro:middleware';
import { isDashboardSession } from './lib/family-link';

// Every path needs the dashboard login, except the public ones listed here.
// A new page is therefore private until it is added to this list on purpose.
//
// Each entry matches the exact path and anything under it ('/order' matches '/order' and '/order/…').
// Public pages that show order data must do their own access check:
//   /order, /receipt  → the signed customer link (src/lib/order-access.ts)
//   /family           → the family link key (src/lib/family-link.ts)
//   /api              → each route checks the dashboard cookie, link signature or CRON_SECRET itself
const PUBLIC_PATHS = [
  // Pages
  '/login',
  '/order',
  '/receipt',
  '/privacy',
  '/family',
  '/api',
  // Build output and files in public/
  '/_astro',
  '/assets',
  '/icons',
  '/logo.jpg',          // also shown in customer emails
  '/og-image.png',      // link preview image
  '/favicon.ico',
  '/favicon.svg',
  '/family-sw.js',
  '/robots.txt',
];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(p => pathname === p || pathname.startsWith(p + '/'));
}

export const onRequest = defineMiddleware(({ request, cookies, redirect }, next) => {
  const url = new URL(request.url);

  // Allow CORS preflight and similar
  if (request.method === 'OPTIONS') return next();

  if (isPublicPath(url.pathname)) return next();

  // Not logged in: send to the login page and come back here afterwards
  if (!isDashboardSession(cookies.get('dashboard_token')?.value)) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('next', url.pathname + url.search);
    return redirect(loginUrl.toString());
  }

  return next();
});
