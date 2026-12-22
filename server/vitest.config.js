import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // DB integration tests share the seeded "demo" match, so run test files sequentially
    // to guarantee deterministic seq assertions.
    fileParallelism: false,
  },
});
