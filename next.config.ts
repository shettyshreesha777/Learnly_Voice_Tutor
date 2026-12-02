import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/api/knowledge/jobs/consumer": ["./scripts/parse-textbook.py", "./scripts/requirements-mineru.txt"],
  },
};
export default nextConfig;
