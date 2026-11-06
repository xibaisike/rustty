// Root vitest config: covers the repo-level generator tests only. Packages
// keep their own vitest configs and scripts.
export default {
  test: {
    environment: "node",
    include: ["scripts/__tests__/**/*.test.mjs"],
    testTimeout: 30_000,
  },
};
