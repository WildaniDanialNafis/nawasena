import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Allow ngrok free/reserved domains to load Next.js development assets from HTTPS tunnels.
  allowedDevOrigins: ["*.ngrok-free.app", "*.ngrok-free.dev", "*.ngrok.app", "*.ngrok.dev", "*.ngrok.io"],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
