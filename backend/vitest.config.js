import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Test files share one MongoDB, so they run one after another.
  test: { fileParallelism: false, testTimeout: 30_000, hookTimeout: 60_000 },
});
