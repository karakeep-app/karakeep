/// <reference types="vitest" />

import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";

const sharedProject = {
  plugins: [tsconfigPaths({ skip: (dir) => dir === ".claude" })],
  test: {
    alias: {
      "@/*": "./*",
    },
    testTimeout: 60000,
    env: {
      NEXTAUTH_SECRET: "secret",
    },
  },
};

// https://vitejs.dev/config/
export default defineConfig({
  test: {
    globalSetup: ["./setup/startContainers.ts", "./setup/seed.ts"],
    teardownTimeout: 30000,
    projects: [
      {
        ...sharedProject,
        test: {
          ...sharedProject.test,
          name: "e2e",
          include: ["tests/**/*.test.ts"],
          exclude: ["tests/extension/**/*.test.ts"],
        },
      },
      {
        ...sharedProject,
        test: {
          ...sharedProject.test,
          name: "extension",
          include: ["tests/extension/**/*.test.ts"],
          globalSetup: ["./setup/buildExtension.ts"],
        },
      },
    ],
  },
});
