import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  outputFileTracingIncludes: {
    "/api/**": ["./supabase/prod-ca-2021.crt", "./shared/**"],
  },
};

export default nextConfig;
