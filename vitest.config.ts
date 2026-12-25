import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'webview-ui/src/**/*.test.ts'],
    testTimeout: 30000,
  },
});
