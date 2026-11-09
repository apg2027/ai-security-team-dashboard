const { normalizeBasePath } = require('./lib/base-path');

const rawBasePath = process.env.NEXT_PUBLIC_BASE_PATH || process.env.BASE_PATH;
const basePath = normalizeBasePath(rawBasePath);

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  trailingSlash: true,
  reactStrictMode: true,
  turbopack: {
    root: __dirname,
  },
  images: {
    unoptimized: true,
  },
  ...(basePath ? { basePath } : {}),
  env: {
    ...(basePath ? { NEXT_PUBLIC_BASE_PATH: basePath } : {}),
  },
};

module.exports = nextConfig;
