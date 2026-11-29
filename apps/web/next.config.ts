import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: [
    '@clientsphere/shared-types',
    '@clientsphere/validation',
    '@clientsphere/api-contracts',
  ],
};

export default nextConfig;
