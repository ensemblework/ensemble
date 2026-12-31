import type { NextConfig } from "next";
import { environmentProblems } from "./lib/environment";
import { frameAncestors } from "./lib/embed";

// The production website talks only to production Ensemble, the testing website only to testing.
const problems = environmentProblems(process.env);
if (problems.length) throw new Error(`Ensemble Node build settings:\n- ${problems.join("\n- ")}`);

const nextConfig: NextConfig = {
  transpilePackages: ["@ensemble/ide-theme", "@ensemble-node/document-viewers", "@ensemble/brand"],
  webpack(config) {
    config.resolve.extensionAlias = { ...config.resolve.extensionAlias, ".js": [".ts", ".tsx", ".js"] };
    return config;
  },
  // The commit this build is published from (set by .github/actions/vercel-deploy); /health reports it.
  env: { ENSEMBLE_NODE_COMMIT: process.env.ENSEMBLE_NODE_COMMIT ?? "" },
  devIndicators: false,
  poweredByHeader: false,
  // Every question waits in the chat that asked it now; old links to the Needs me page go home.
  async redirects() {
    return [{ source: "/needs-me", destination: "/", permanent: false }];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Only Node itself and its own Ensemble (the Hub's Nodes tab) may show Node in a frame.
          { key: "Content-Security-Policy", value: frameAncestors(process.env.NEXT_PUBLIC_ENSEMBLE_APP, { development: process.env.NODE_ENV === "development" }) },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
