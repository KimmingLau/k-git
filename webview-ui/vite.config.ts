import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

// Build separate entry points for each webview app
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: '../dist/webview',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        sidebar: resolve(__dirname, 'src/sidebar/index.html'),
        main: resolve(__dirname, 'src/main/index.html'),
        gitlog: resolve(__dirname, 'src/gitlog/index.html'),
        commit: resolve(__dirname, 'src/commit/index.html'),
        branches: resolve(__dirname, 'src/branches/index.html'),
        merge: resolve(__dirname, 'src/merge/index.html'),
        diff: resolve(__dirname, 'src/diff/index.html'),
      },
    },
  },
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
    },
  },
  // Ensure HTML files are placed in subdirectories
  experimental: {
    renderBuiltUrl(filename, { hostType }) {
      return { relative: true };
    },
  },
});
