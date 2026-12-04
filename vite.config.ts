import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  worker: { format: 'es' },
  server: { port: 5174 },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        brand: resolve(__dirname, 'brand.html'),
      },
    },
  },
});
