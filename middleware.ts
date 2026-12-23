import { auth } from '@/auth';
import { NextResponse } from 'next/server';

export default auth((req) => {
  const { nextUrl, auth: session } = req;
  const isLoggedIn = !!session;

  // Vercel-scheduled cron routes bypass user session auth but require CRON_SECRET.
  const isVercelCron =
    nextUrl.pathname.startsWith('/api/cron/') ||
    nextUrl.pathname.startsWith('/api/cron-jobs/');

  if (isVercelCron) {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) {
      return NextResponse.json({ error: 'Cron not configured' }, { status: 503 });
    }
    const authHeader = req.headers.get('authorization') ?? '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    if (token !== cronSecret) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.next();
  }

  // Stripe webhook: authenticated by its signature inside the route handler.
  if (nextUrl.pathname === '/api/billing/webhook') {
    return NextResponse.next();
  }

  // Meta's Threads uninstall / data-deletion callbacks: authenticated by the
  // HMAC-signed request inside the route handler.
  if (nextUrl.pathname === '/api/content/threads/uninstall' || nextUrl.pathname === '/api/content/threads/delete') {
    return NextResponse.next();
  }

  // Usage-analytics ingest: session-optional so logged-out landing-page
  // visits count. The route validates and caps its own input; authenticated
  // identity still comes from the session cookie, never the payload.
  if (nextUrl.pathname === '/api/analytics/track') {
    return NextResponse.next();
  }

  // Agent API: token-authenticated (AGENT_SECRET) so headless Claude agents can
  // report proposals / work handed-off Collaborative goals without a user session.
  if (
    nextUrl.pathname.startsWith('/api/goals/agent') ||
    nextUrl.pathname.startsWith('/api/confluence/agent')
  ) {
    const agentSecret = process.env.AGENT_SECRET;
    if (!agentSecret) {
      return NextResponse.json({ error: 'Agent API not configured' }, { status: 503 });
    }
    const authHeader = req.headers.get('authorization') ?? '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    if (token !== agentSecret) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.next();
  }

  const publicPaths = ['/', '/login', '/signup', '/terms', '/privacy', '/forgot-password', '/reset-password', '/verify-email'];
  const authPages = ['/login', '/signup']; // redirect away from these when already logged in

  if (!isLoggedIn && !publicPaths.includes(nextUrl.pathname)) {
    const loginUrl = new URL('/login', nextUrl.origin);
    loginUrl.searchParams.set('callbackUrl', nextUrl.pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (isLoggedIn && authPages.includes(nextUrl.pathname)) {
    return NextResponse.redirect(new URL('/', nextUrl.origin));
  }

  return NextResponse.next();
});

export const config = {
  matcher: [
    // Excludes:
    //   api/auth — NextAuth endpoints
    //   _next/static, _next/image — build assets
    //   favicon — favicon.ico and related
    //   opengraph-image, twitter-image, icon, apple-icon — Next.js metadata
    //     routes. These MUST be reachable by unauthenticated social-card
    //     crawlers (Facebook, Twitter, iMessage, Slack, Discord) — auth-gating
    //     them sends the crawler to the login page and the share preview
    //     shows "no image found".
    //   robots.txt, sitemap.xml — public crawler conventions
    //   static image assets (svg/png/jpg/…) — must load without auth, e.g. the
    //     broker logos in /public/brokers on the public landing page
    '/((?!api/auth|_next/static|_next/image|favicon|opengraph-image|twitter-image|icon|apple-icon|robots\\.txt|sitemap\\.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
