import type { NextConfig } from 'next'
import createNextIntlPlugin from 'next-intl/plugin'

import { browserSecurityHeaders } from './src/observability/security'

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')

const nextConfig: NextConfig = {
  allowedDevOrigins: ['127.0.0.1'],
  devIndicators: { position: 'bottom-right' },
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
      {
        headers: [{ key: 'Cache-Control', value: 'private, no-store' }],
        source: '/:locale(zh-cn|zh-hk|zh-tw|en-us)?/:section(blog|wiki)/:path+',
      },
    ]
  },
}

export default withNextIntl(nextConfig)
