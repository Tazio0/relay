import { resolve } from 'node:path';
import type { NextConfig } from 'next';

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
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
        ],
      },
      {
        source: '/api/:path*',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store' },
          { key: 'Content-Security-Policy', value: "default-src 'none'; base-uri 'none'; frame-ancestors 'none'" },
        ],
      },
    ];
  },
};

export default config;
