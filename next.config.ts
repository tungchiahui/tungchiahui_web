import type { NextConfig } from 'next'
import createNextIntlPlugin from 'next-intl/plugin'

import { browserSecurityHeaders } from './src/observability/security'

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')

const nextConfig: NextConfig = {
  allowedDevOrigins: ['127.0.0.1'],
  // Keep the dev badge out of the mobile player's hit area in the Playwright stack.
  devIndicators: process.env.SITE_RUNTIME_MODE === 'test' ? false : { position: 'bottom-right' },
  // Keep a single authoritative head when navigating between a resume and its
  // projects; streamed metadata can retain the previous canonical in Next 16.
  htmlLimitedBots: /.*/,
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  async redirects() {
    return [
      { source: '/weight-loss', destination: '/health', permanent: true },
      {
        source: '/:locale(zh-cn|zh-hk|zh-tw|en-us)/weight-loss',
        destination: '/:locale/health',
        permanent: true,
      },
    ]
  },
  async rewrites() {
    // The hermetic web development port proxies browser operations to the same
    // independent service. Production routing belongs exclusively to OpenResty.
    return process.env.SITE_RUNTIME_MODE === 'local' || process.env.SITE_RUNTIME_MODE === 'test'
      ? [{ source: '/api/ops/:path*', destination: 'http://control-api:8080/api/ops/:path*' }]
      : []
  },
  async headers() {
    return [
      {
        headers: Object.entries(browserSecurityHeaders).map(([key, value]) => ({ key, value })),
        source: '/:path*',
      },
      ...[':file*', 'graphviz.mjs'].map((file) => ({
        source: `/markdown-workers/${file}`,
        headers: [
          {
            key: 'Content-Security-Policy',
            value:
              "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'self'" +
              (file === 'graphviz.mjs' ? " 'wasm-unsafe-eval'" : ''),
          },
        ],
      })),
    ]
  },
}

export default withNextIntl(nextConfig)
