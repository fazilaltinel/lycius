# Lycius: project handoff

Read this before working on the project. It covers what the game is, how the code is laid out, the rules that keep it working, where things stand and how the owner likes to work.

## What it is

**Lycius** (lycius.io) is an original real-time strategy game for the browser, inspired by Rise of Nations and Age of Empires 2. It was first called "Ages of Dominion" and was renamed because that name was taken.

- **Style:** 3D seen from a fixed, tilted camera. The look aims at Rise of Nations: grounded and detailed, **not cartoonish**.
- **Mode:** deathmatch focus, with a rich start and a race through all 8 ages (Ancient, Classical, Medieval, Gunpowder, Enlightenment, Industrial, Modern, Information). The lobby also offers Normal and High starting resources.
- **Players:** up to 4 in free-for-all or teams. You play against 1–3 computer opponents (Easy, Moderate, Hard, Tough).
- **Nations:** 6 original nations named after ancient Anatolia: Tauria, Ankyria, Kutaria, Lydora, Hattora and Gordia. Each has a bonus and its own colour and flag.
- **Mechanics kept from RoN:**
  - Cities and borders, with attrition in enemy land.
  - Endless resources with gather caps.
  - Library research in 4 lines (military, civic, commerce, science) and age-ups.
  - Wonders, land, sea and air warfare, missiles and nukes with the Armageddon clock.
- **Victory:** conquest, or the highest score when the time limit runs out.
- **Business plan:** solo play is free in the browser. Paid online multiplayer comes later and runs on the owner's VPS.
- **Originality:** the game uses RoN's mechanics but must have its own name, nations, art and interface. Never copy RoN's assets, names or rosters.

## Commands

```bash
npm install          # once
npm run dev          # dev server (Vite), usually http://localhost:5173
npm test             # all Vitest tests (about 80, about 20 s)
npm run typecheck    # tsc --noEmit
npm run build        # typecheck + production build into dist/ (about 19 MB, all static)
```

**Dev URL shortcuts** skip the menu and start a game straight away. They're handled in `src/main.ts`:

| Parameter | Effect |
|---|---|
| `seed=N` | Map seed |
| `map=<style id>` | Map style |
| `size=small\|medium\|large` | Map size |
| `age=0..7` | Starting age |
| `army=N` | N units of each unit line per player |
| `units=N` | Extra citizens |
| `town=1` | One of every building |
| `players=2..4` | Number of players |
| `ai=0` | Computer players stay idle |
| `reveal=1` | No fog of war |
| `brawl=1` | Every army marches to the map centre (stress test) |

Example: `http://localhost:5173/?age=6&army=2&reveal=1&size=small`.

The dev-only handle `window.__game` offers `scene()`, `backdrop()`, `send(msg)`, `me()`, `queues()` and `stats()` (fps and sim milliseconds).

**Headless AI tuning:**
- `npx vite-node scripts/aimatch.ts [seed] [minutes] [difficulty]`
- `npx vite-node scripts/balance.ts`

## Architecture

TypeScript, Vite and Three.js, with no UI framework. The UI is plain HTML and CSS over the canvas.

```
src/sim/      deterministic simulation (runs in a Web Worker)
  world.ts      the World: entities in typed arrays, every system, commands, events, hash()
  mapgen.ts     seeded map generator for the 17 map styles (layouts, climates, rivers, resources)
  commands.ts   Command type: every player or AI action enters the sim as one
  fixed.ts      fixed point (FP = 256 per tile), isqrt
  rng.ts        seeded Rng, hash2
  grid.ts, pathfind.ts, territory.ts, visibility.ts, placement.ts, wildlife.ts
src/data/     data tables (balance happens here)
  entities.ts   every unit and building (EntityKind enum, ENTITY_DEFS, upgrade tiers, wonders, air defence)
  tech.ts       ages, library lines, unit upgrades, Missile Shield (research ids ≥ 1000)
  missiles.ts   rockets, nukes, cost ramps, Armageddon allowance, embargo, nuclear rule
  maps.ts       the 17 map styles (RoN-like recipes); legacy ids map to new ones
  nations.ts, bonuses.ts, ages.ts, terrain.ts, resources.ts, cities.ts, animals.ts, palette.ts, players.ts
src/ai/ai.ts  computer player: economy, build order, expansion and colonizing by sea, army waves, navy, air, missiles
src/worker.ts runs the World at 10 Hz, posts snapshots (entities packed 9 numbers each) and events
src/protocol.ts  worker ↔ main thread messages; snapshot layout (SNAP_STRIDE 9)
src/main.ts   app glue: menu, game start, input, command buttons, events → effects and sounds, HUD
src/render/   Three.js: scene.ts (GameScene), terrain, entities (instanced models), effects (pooled),
              fog, borders, roads, animals, health bars, camera, climate looks, backdrop.ts (menu film)
src/ui/       hud.ts, menu.ts (home and skirmish lobby), mappreview(.worker).ts, minimap, icons (SVG), theme.css
src/audio/    sound.ts (Web Audio sound effects, menu music track)
src/net/      commandQueue (local now, lockstep later), saves (IndexedDB)
tests/        Vitest: determinism, economy, combat, AI duels, navy, air, endgame and missiles, formations...
scripts/      asset pipelines (Kenney, Quaternius, model compression), brand generator, AI match tools
public/       models (compressed GLB), audio, brand files, sw.js (service worker), manifest
models-src/   raw model sources (gitignored, not shipped)
```

### Rules that must not be broken

1. **The simulation is deterministic.** In `src/sim` and `src/ai`:
   - No `Math.random`.
   - No `Math.sin`, `Math.cos`, `Math.hypot` or other floating-point maths whose result decides anything. Use integers and fixed point (`FP`), `isqrt` and the seeded `Rng` or `hash2`. Map generation uses a rounded cosine/sine table.
   - Same seed plus same commands must give the same `World.hash()`, which `tests/determinism.test.ts` checks. Multiplayer lockstep depends on this.
2. **Every action is a `Command`** (`src/sim/commands.ts`), applied in `World.apply`. The AI uses the same commands and doesn't cheat, except that harder levels may see more.
3. **Saves are replay logs:** setup plus the list of commands (`src/net/saves.ts`). Any change to sim rules changes how old replays play out. The game reports a mismatch rather than crashing.
4. **Rendering never changes the sim.** The renderer only reads snapshots and events.
5. **Content lives in `src/data`.** Change numbers there rather than in systems.

### Some systems worth knowing

- **Map styles** (`data/maps.ts` and `sim/mapgen.ts`): 17 RoN-like recipes. Each sets a layout (continent, islands, lakes, straits and so on), weighted climates (temperate, forest, arid, steppe, snow), resource amounts and where the riches sit. Maps also have rivers with fords, fish and whales, ruins, offshore oil and rare resources.
- **Formations:** line, box, column, or loose. The army moves at its slowest unit's pace.
- **Air:**
  - Planes use fuel and park at airbases.
  - Planes parked on an airfield can't be hit. An attack on one goes to the airbase instead, and destroying the airbase destroys the planes parked on it.
  - Bombers can't hit aircraft.
  - Fixed air defence buildings shoot only aircraft and upgrade by age: Air defense gun → Radar air defense → SAM installation.
- **Missiles:**
  - The silo comes in the Modern age and needs Military 6. It builds rockets, which become cruise missiles at Military 7, and nuclear missiles, which become ICBMs at Military 7.
  - Costs rise with each missile held or queued, and with each nuke fired.
  - Armageddon allowance = 4 + nations + 2 per team + 2 per Missile Shield.
  - Each nuclear launch puts the launcher's team under a 2-minute market embargo per launch. The Space Program wonder exempts you.
  - The Missile Shield blocks enemy missiles over your land.
  - The lobby's "Nuclear weapons" rule (`GameSetup.nukesAfter`) holds nukes back for 20 minutes by default, or 40 minutes, or anytime, or off.
- **Menu film** (`render/backdrop.ts`): 8 shots, one per age, filmed in 4 places of different map styles. It's drawn by the real renderer from scripted snapshots on one shared WebGL renderer. `public/intro-poster.webp` is its first frame, shown while assets load. Recapture it whenever shot 0 changes.
- **Lobby map preview** (`ui/mappreview.ts`): generates the real map in a worker and draws terrain only. The owner asked for no start positions or resource markers on it.

### Performance

These are the targets and the latest measurements:
- **Scale:** 4 players and about 1,000 units at 60 fps on the owner's Mac.
- **Frame cost:** about 8–10 ms of frame work and about 600 draw calls; the sim takes 4–9 ms per tick.
- **Draw calls:** models are instanced, and material groups are merged (one zebra model once caused 3,700 draw calls).
- **Effects** are pooled.
- **Adaptive resolution** lowers the render resolution when the frame rate drops.
- **Models** are compressed with meshopt: run `node scripts/compress-models.mjs`, and keep `GLTFLoader.setMeshoptDecoder`.
- **Loading:** there's a loading bar in the menu, and the service worker caches assets but skips `/audio/` and range requests.

## Where things stand

- **Branches:** one per milestone (`milestone-N-name`), committed at the end of the work. **Only the owner approves merges into `main`.**
- **`main`** contains milestones 1–10: foundation, units, economy, combat, ages, AI, the Modern and Information ages, navy, air, and the endgame (nations, wonders, nukes, score).
- **`milestone-11-polish` is not merged yet; it's waiting for the owner's approval.** It contains:
  - 17 map styles with RoN-like resources, colonizing, and AI growth and colonizing by sea.
  - Formations.
  - Performance and loading work, and a 4-player, 1,000-unit stress mode.
  - City names, health bars, sounds.
  - Menu music, the cinematic menu film, and the map preview.
  - Air-strike fixes, missiles and air defence as in RoN, the nuclear rule.
  - AI metal economy (more mines).
- **Next milestone, 12:** online multiplayer, with a lockstep command relay and a payment check before joining. It will run on the owner's VPS (or Cloudflare Workers) and needs a server. Everything else is static.
- **Deploying:** the build is a static site. It fits Cloudflare Pages' free plan: about 19 MB, 272 files, no file over 5 MB. Commands: `npm run build`, then `npx wrangler pages deploy dist --project-name lycius`. Nothing has been deployed yet, and the repository has no git remote.

### Known issues and loose ends

- **Service worker:** it doesn't register inside the Claude app's Browser pane. It's served correctly, so this looks like a limitation of the pane; check in a normal browser.
- **Map edge:** the menu film's first shot shows the map's straight sea edge on very wide screens. It's mostly hidden under the dark menu shading.
- **AI duel test** (`tests/ai.test.ts`): it allows 60 minutes for two hard computers to finish a game. The result depends on the AI's metal economy and on nukes, so re-run it after any AI or balance change. A trace script that prints the state every few minutes was the quickest way to debug it.
- **Live preview:** saving `src/main.ts` while the dev server runs reloads the page and restarts any game in progress.

## How the owner likes to work

- **Ask before merging into `main`, or doing anything outward-facing** (deploying, pushing, publishing).
- **Visual style:** Rise of Nations-like visuals, not cartoonish. Copy no assets from RoN.
- **Interface:** the Lycius brand palette, with tokens in `src/ui/theme.css` and `src/data/palette.ts`:
  - Bronze `#C8A36A`
  - Limestone `#E4D3B2`
  - Teal `#246A68`
  - Obsidian `#141917`
- **No "AI look":** no purple gradients, glow, glassmorphism, emoji or big rounded cards. Use flat fills, 1 px hairlines, 2–4 px radii and the custom SVG icon set.
- **Fonts:** Cinzel (titles), Barlow Condensed (labels and numbers), Inter (body).
- **Assets:** CC0 assets are preferred. CC-BY is fine with credit in `CREDITS.md` and the in-game Credits screen. The menu music, "Song Of The Forge" by Scott Buckley (CC-BY 4.0), must keep its credit.
- **Copying RoN:** when the owner says "as in RoN", check how Rise of Nations does it first. The RoN Fandom wiki blocks automated fetches but reads fine in the browser pane. Then build the closest version that is still original.
- **Testing:**
  - Check visual and UI changes in the browser yourself, at a realistic size, not only with tests.
  - Keep performance in mind at every stage, from first load to late-game battles.
- **Commit messages:** plain and descriptive.
- **The owner reads the results:** say clearly what was checked and what wasn't.
