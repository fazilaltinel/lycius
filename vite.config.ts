/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

// brand.html (the logo sheet) is a development page only: `npm run dev` serves it
// at /brand.html, but it is not part of the production build.
export default defineConfig({
  worker: { format: 'es' },
  server: { port: 5174 },
  // Whole-game simulations take seconds; give them room on slower machines (GitHub's included).
  test: { testTimeout: 30_000 },
});
