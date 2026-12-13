/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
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
    enforce: 'post',
    // Start the shared animation library and rigs while the engine parses.
    transformIndexHtml() {
      return ['anims', 'ranger', 'peasant'].map(name => ({
        tag: 'link',
        attrs: { rel: 'preload', as: 'fetch', href: '/models/q/chars/' + name + '.glb', crossorigin: 'anonymous' },
        injectTo: 'head' as const,
      }));
    },
    generateBundle(_, bundle) {
      // Use the actual output names, including workers and lazy chunks. A
      // change to an unversioned model must also produce a new worker.
      const revision = createHash('sha256');
      const offline: string[] = [];
      for (const fileName of Object.keys(bundle).sort()) {
        if (/\.(js|css|woff2)$/.test(fileName)) offline.push('/' + fileName);
        if (fileName === 'index.html') {
          const page = bundle[fileName];
          if (page.type === 'asset') revision.update(page.source);
        }
      }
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
        if (fileName === 'sw.js') continue;
        const source = readFileSync(join(path.parentPath, path.name));
        this.emitFile({ type: 'asset', fileName, source });
        if (fileName.startsWith('audio/') || fileName.endsWith('.txt')) continue;
        if (fileName.startsWith('models/') || fileName === 'intro-poster.webp') offline.push('/' + fileName);
        revision.update(fileName).update(source);
      }
      const template = readFileSync('public/sw.js', 'utf8');
      const files = JSON.stringify(offline.sort());
      const version = revision.update(template).update(files).digest('hex').slice(0, 16);
      const source = template.replace('__REVISION__', version).replace('/* BUILD_FILES */ []', files);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
      if (models.size) this.error(`Missing game models: ${[...models].join(', ')}`);
    },
  }],
  server: { port: 5174 },
  // Whole-game simulations take seconds; give them room on slower machines (GitHub's included).
  // Agents' worktrees live under .claude/; their copies of the tests are not this checkout's.
  test: { testTimeout: 30_000, exclude: [...configDefaults.exclude, '.claude/**'] },
});
