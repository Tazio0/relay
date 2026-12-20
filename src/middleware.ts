import { NextResponse, type NextRequest } from 'next/server';
import { backendOrigin } from './live/config.ts';

// Next reads the policy on the request to apply the nonce to its own bootstrap scripts.
export function middleware(request: NextRequest) {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const backend = backendOrigin(process.env.AMPLIFY_BACKEND_URL);
  const dev = process.env.NODE_ENV === 'development';
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' http://127.0.0.1:43187${backend ? ' ' + backend : ''}${dev ? ' ws: http://localhost:*' : ''}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  const headers = new Headers(request.headers);
  headers.set('x-relay-nonce', nonce);
  headers.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

// Static assets don't need a new policy. API responses get a deny-all policy in next.config.ts.
export const config = {
  matcher: ['/((?!api/|_next/|icon.svg|favicon.ico).*)'],
};
