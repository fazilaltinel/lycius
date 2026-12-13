/// <reference types="vitest/config" />
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { MODELS, SKINNED } from './src/render/modelFiles.ts';
import { ANIMALS } from './src/data/animals.ts';
import { defineConfig } from 'vite';
import { configDefaults } from 'vitest/config';

// brand.html (the logo sheet) is a development page only: `npm run dev` serves it
// at /brand.html, but it is not part of the production build.
export default defineConfig({
  worker: { format: 'es' },
  // Keep the source packs available to artists in development. Ship only the
  // models the game uses, along with licences, palettes and other public files.
  build: {
    copyPublicDir: false,
    // A gameplay update can reuse the cached engine. Keep optional loaders
    // out of these groups so they are fetched only when a map needs them.
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { name: 'three-models', test: /[/\\]three[/\\]examples[/\\].*(GLTFLoader|meshopt_decoder|BufferGeometryUtils|SkeletonUtils)\./ },
            { name: 'three-core', test: /[/\\]three[/\\]build[/\\]three\.core\.js$/ },
            { name: 'three-renderer', test: /[/\\]three[/\\]build[/\\]three\.module\.js$/ },
          ],
        },
      },
    },
  },
  plugins: [{
    name: 'lycius-public-files',
    apply: 'build',
    generateBundle() {
      const models = new Set(Object.values(ANIMALS).map(a => `models/q/animals/${a.model}`));
      for (const pack of [MODELS, SKINNED]) {
        for (const [folder, names] of Object.entries(pack)) {
          for (const name of names) models.add(`models/${folder}/${name}.glb`);
        }
      }
      for (const path of readdirSync('public', { recursive: true, withFileTypes: true })) {
        if (!path.isFile() || path.name.startsWith('.')) continue;
        const fileName = relative('public', join(path.parentPath, path.name)).split(sep).join('/');
        if (fileName.startsWith('models/') && /\.(glb|fbx)$/i.test(fileName) && !models.delete(fileName)) continue;
        this.emitFile({ type: 'asset', fileName, source: readFileSync(join(path.parentPath, path.name)) });
      }
      if (models.size) this.error(`Missing game models: ${[...models].join(', ')}`);
    },
  }],
  server: { port: 5174 },
  // Whole-game simulations take seconds; give them room on slower machines (GitHub's included).
  // Agents' worktrees live under .claude/; their copies of the tests are not this checkout's.
  test: { testTimeout: 30_000, exclude: [...configDefaults.exclude, '.claude/**'] },
});
