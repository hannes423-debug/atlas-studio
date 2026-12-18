import { defineConfig } from 'vite';

// Relative base so the build works on GitHub Pages (/<repo>/) and on any static host.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 800 },
});
