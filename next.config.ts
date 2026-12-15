import { resolve } from 'node:path';
import type { NextConfig } from 'next';

// The backend URL and publishable key are safe in browser code (they only grant the
// anon role or the signed-in user's role; row policies protect the data). Amplify sets
// both for every deployment of an app with a backend. Anything that bypasses row
// policies (service_role, GitHub App secrets) is never inlined here.
const backendUrl = process.env.AMPLIFY_BACKEND_URL ?? '';
// Only the origin goes into the policy, and a malformed address is left out rather than breaking the build.
const backendOrigin = (() => {
  try {
    return backendUrl ? new URL(backendUrl).origin : '';
  } catch {
    return '';
  }
})();

const isProd = process.env.NODE_ENV === 'production';

const csp = [
  "default-src 'self'",
  // Next.js emits inline bootstrap scripts; a nonce would force every page to render per request.
  `script-src 'self' 'unsafe-inline'${isProd ? '' : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self' http://127.0.0.1:43187${backendOrigin ? ` ${backendOrigin}` : ''}${isProd ? '' : ' ws: http://localhost:*'}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://github.com",
  "frame-ancestors 'none'",
].join('; ');

// The emulated-backend end-to-end build (npm run build:e2e-live) swaps the SDK client for the test stand-in in
// tests/fakes. It is off unless RELAY_E2E_FAKE_BACKEND is set, which no deployment sets, and it writes to its own
// output folder so it can never overwrite or be mistaken for the normal build.
const fakeBackend = process.env.RELAY_E2E_FAKE_BACKEND === '1';

if (fakeBackend && process.env.RELAY_DIST_DIR !== '.next-live') {
  throw new Error('The test backend may only be used in the isolated browser test build.');
}

const config: NextConfig = {
  distDir: process.env.RELAY_DIST_DIR || (process.env.NODE_ENV === 'development' ? '.next-dev' : '.next'),
  reactStrictMode: true,
  poweredByHeader: false,
  env: {
    AMPLIFY_BACKEND_URL: process.env.AMPLIFY_BACKEND_URL,
    AMPLIFY_BACKEND_PUBLISHABLE_KEY: process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY,
  },
  webpack(webpackConfig: { resolve: { alias?: Record<string, string> } }) {
    if (fakeBackend) {
      webpackConfig.resolve.alias = { ...webpackConfig.resolve.alias, '@aws-amplifygen3/backend-client-js$': resolve('tests/fakes/backendClient.ts') };
    }
    return webpackConfig;
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
        ],
      },
      {
        // Workspace and API responses carry private data: never cache them in shared caches.
        source: '/(app|api)/:path*',
        headers: [{ key: 'Cache-Control', value: 'private, no-store' }],
      },
    ];
  },
};

export default config;
