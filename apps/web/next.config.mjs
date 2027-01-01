import bundleAnalyzer from "@next/bundle-analyzer";

const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  // Every <Image> in the web app is already unoptimized; disabling Next's image
  // optimizer ensures next-server never loads sharp/libvips, whose prebuilt
  // Linux x64 binaries require x86-64-v2 (SSE4.2) and trap with SIGILL on older CPUs.
  images: {
    unoptimized: true,
  },
  // tiktoken loads its WASM file relative to its own directory.
  serverExternalPackages: ["tiktoken"],
  turbopack: {
    rules: {
      "*.svg": {
        loaders: ["@svgr/webpack"],
        as: "*.js",
      },
    },
  },
  webpack: (config) => {
    config.module.rules.push({
      test: /\.svg$/,
      use: ["@svgr/webpack"],
    });
    return config;
  },
  async headers() {
    return [
      {
        // Routes this applies to
        source: "/api/(.*)",
        // Headers
        headers: [
          // Allow for specific domains to have access or * for all
          {
            key: "Access-Control-Allow-Origin",
            value: "*",
          },
          // Allows for specific methods accepted
          {
            key: "Access-Control-Allow-Methods",
            value: "GET, POST, PUT, PATCH, DELETE, OPTIONS",
          },
          // Allows for specific headers accepted (These are a few standard ones)
          {
            key: "Access-Control-Allow-Headers",
            value: "Content-Type, Authorization",
          },
          {
            key: "Access-Control-Allow-Credentials",
            value: "true",
          },
        ],
      },
      {
        source: "/mcp/server-card",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET" },
          {
            key: "Access-Control-Allow-Headers",
            value: "Content-Type, If-None-Match",
          },
        ],
      },
      // Point agents that are given the server's address to its API and to how
      // they get access. "/" redirects to the sign-in page when signed out.
      ...["/", "/signin"].map((source) => ({
        source,
        headers: [
          {
            key: "Link",
            value:
              '</.well-known/api-catalog>; rel="api-catalog", </auth.md>; rel="describedby"; type="text/markdown"',
          },
        ],
      })),
    ];
  },

  // transpilePackages: ["@karakeep/shared", "@karakeep/db", "@karakeep/trpc"],

  /** We already do linting and typechecking as separate tasks in CI */
  typescript: { ignoreBuildErrors: true },

  allowedDevOrigins: process.env.ALLOWED_DEV_ORIGINS?.split(","),

  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // Load route modules on first request instead of eagerly loading every
    // page and API handler (e.g. /mcp, /admin/*, /settings/*) at boot.
    preloadEntriesOnStart: false,
  },
};

export default withBundleAnalyzer(nextConfig);
