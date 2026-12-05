/// <reference lib="webworker" />
import { generateMap, MapOptions } from '../sim/mapgen';

/** Builds a map for the lobby preview off the main thread (the same generator the game uses). */
self.onmessage = (ev: MessageEvent<{ id: number; opts: MapOptions }>) => {
  const { id, opts } = ev.data;
  const m = generateMap(opts);
  (self as unknown as Worker).postMessage(
    { id, map: { size: m.size, climate: m.climate, height: m.height, terrain: m.terrain, forest: m.forest } },
    [m.height.buffer, m.terrain.buffer, m.forest.buffer],
  );
};
