import { defineConfig } from 'vite';

export default defineConfig({
  base: '/portfolio/slitherlink/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
