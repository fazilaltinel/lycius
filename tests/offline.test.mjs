import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { runInNewContext } from 'node:vm';
import { build } from 'vite';
import { beforeAll, expect, it, vi } from 'vitest';

let output;
let paths;

beforeAll(async () => {
  // Files copied from public/ can bypass the bundle entirely. Inspect the actual directory too.
  const outDir = mkdtempSync(join(tmpdir(), 'lycius-build-'));
  try {
    ({ output } = await build({ build: { outDir, emptyOutDir: false }, logLevel: 'silent' }));
    paths = readdirSync(outDir, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => relative(outDir, join(entry.parentPath, entry.name)).split(sep).join('/'));
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

it('ships only the game page and its release assets', () => {
  expect(paths.sort()).toEqual(output.map(file => file.fileName).sort());
  expect(paths.filter(path => path.endsWith('.html'))).toEqual(['index.html']);
  expect(paths.filter(path => !path.includes('/')).sort()).toEqual([
    'index.html', 'intro-poster.webp', 'manifest.webmanifest', 'robots.txt', 'sitemap.xml', 'sw.js',
  ]);
  const manifest = JSON.parse(output.find(f => f.fileName === 'manifest.webmanifest').source.toString());
  const icons = manifest.icons.map(icon => icon.src.slice(1));
  const brand = new Set([...icons, 'brand/apple-touch-icon.png', 'brand/lycius-favicon.svg',
    'brand/lycius-horizontal.svg', 'brand/lycius-social.jpg']);
  expect(new Set(paths.filter(path => path.startsWith('brand/')))).toEqual(brand);
  for (const path of paths.filter(path => path.includes('/') && !brand.has(path))) {
    expect(path).toMatch(/^(assets\/.+\.(js|css|woff2?)|models\/.+\/(.+\.glb|License\.txt)|audio\/song-of-the-forge\.mp3)$/);
  }
  // We ship self-contained GLBs. Reject any future model that needs a loose palette.
  for (const file of output.filter(f => f.fileName.endsWith('.glb'))) {
    const bytes = Buffer.from(file.source);
    const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
    for (const image of gltf.images ?? []) expect(image.uri ?? '', file.fileName).toMatch(/^(data:|$)/);
  }
});

// Exercise the production manifest, including Vite's dynamically named workers.
it('installs the complete playable build and serves a new offline map', async () => {
  const worker = output.find(f => f.fileName === 'sw.js');
  const origin = 'https://game.test';
  const events = {};
  const urls = new Set();
  const cache = {
    async addAll(requests) {
      for (const request of requests) urls.add(new URL(request.url).pathname);
    },
    async match(path, options) {
      // Module requests can differ from the install fetch under Vary: Origin.
      if (path.endsWith('.js') && !options?.ignoreVary) return undefined;
      return urls.has(path) ? path : undefined;
    },
  };
  const self = {
    location: { origin },
    addEventListener(name, handler) { events[name] = handler; },
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn() },
  };
  const caches = {
    open: async () => cache,
    keys: async () => ['lycius-v2', 'another-app'],
    delete: vi.fn(),
  };
  runInNewContext(worker.source.toString(), {
    self, caches, URL, AbortController, setTimeout, clearTimeout,
    Request: class extends Request {
      constructor(path, init) { super(new URL(path, origin), init); }
    },
    fetch: async () => { throw new Error('Offline'); },
  });
  function fire(name) {
    let pending;
    events[name]({ waitUntil: promise => { pending = promise; } });
    return pending;
  }
  await fire('install');
  expect(self.skipWaiting).toHaveBeenCalledOnce();
  await fire('activate');
  expect(caches.delete.mock.calls).toEqual([['lycius-v2']]);
  function fetchPath(path, mode) {
    let pending;
    events.fetch({
      request: { url: origin + path, method: 'GET', mode, headers: new Headers() },
      respondWith: promise => { pending = promise; },
    });
    return pending;
  }
  expect(await fetchPath('/?map=syrian-desert', 'navigate')).toBe('/index.html');
  for (const { fileName } of output) {
    if (fileName === 'sw.js' || !/\.(js|css|glb|webp|woff2)$/.test(fileName)) continue;
    expect(await fetchPath('/' + fileName, 'cors')).toBe('/' + fileName);
  }
  expect([...urls].some(path => path.includes('/Zebra.glb'))).toBe(true);
  expect([...urls].some(path => path.includes('/audio/'))).toBe(false);
  const built = new Set(output.map(f => '/' + f.fileName));
  for (const path of urls) expect(built.has(path), path).toBe(true);

  cache.addAll = async () => { throw new Error('Interrupted download'); };
  await expect(fire('install')).rejects.toThrow('Interrupted download');
  expect(self.skipWaiting).toHaveBeenCalledOnce();
});
