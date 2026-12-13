import { runInNewContext } from 'node:vm';
import { build } from 'vite';
import { expect, it, vi } from 'vitest';

// Exercise the production manifest, including Vite's dynamically named workers.
it('installs the complete playable build and serves a new offline map', async () => {
  const { output } = await build({ build: { write: false }, logLevel: 'silent' });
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
