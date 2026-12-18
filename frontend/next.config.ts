import type { NextConfig } from "next";

const config: NextConfig = {
  agentRules: false,
  devIndicators: false,
  async rewrites() {
    const backend = process.env.TOUCHLINE_BACKEND_URL ?? "http://127.0.0.1:8001";
    return [
      // Reports share a static page. The browser loads the requested run.
      { source: "/analysis/:runId", destination: "/analysis" },
      { source: "/football-api/:path*", destination: `${backend}/:path*` },
    ];
  },
};

export default config;
