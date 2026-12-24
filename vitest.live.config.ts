import { defineConfig } from "vitest/config";

// Live tests against the real gateways. Run with `npm run test:live`.
export default defineConfig({
  test: {
    include: ["test/live.test.ts"],
    environment: "node",
  },
});
