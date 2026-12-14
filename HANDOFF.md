# Lycius: project handoff

Read this before working on the project. It covers what the game is, how the code is laid out, the rules that keep it working and where things stand. How to work on it (workflow, rules, style, Git) is in [AGENTS.md](AGENTS.md).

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
- **Open source:** the game is licensed under the AGPL-3.0 or later ([LICENSE](LICENSE)). The official version is hosted on lycius.io, and anyone may run their own copy of the game and, later, of the multiplayer server.
  - The name and logo are reserved ([TRADEMARKS.md](TRADEMARKS.md)).
  - Contributions come in under the same license, with nothing to sign ([CONTRIBUTING.md](CONTRIBUTING.md)).
  - Donations (Patreon, Buy Me a Coffee or similar) may come later to cover the domain and server.
- **Originality:** the game uses RoN's mechanics but must have its own name, nations, art and interface. Never copy RoN's assets, names or rosters.

## Commands

```bash
npm install          # once
npm run dev          # dev server (Vite) at http://localhost:5174
npm test             # all Vitest tests, including the AI duels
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
| `peace=10` | No attacks for the first 10 minutes |

Example: `http://localhost:5174/?age=6&army=2&reveal=1&size=small`.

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
src/worker.ts runs the World at 10 Hz, posts snapshots (entities packed 12 numbers each) and events
src/protocol.ts  worker ↔ main thread messages; snapshot layout (SNAP_STRIDE 12)
src/main.ts   app glue: menu, game start, input, command buttons, events → effects and sounds, HUD
src/render/   Three.js: scene.ts (GameScene), terrain, entities (instanced models), effects (pooled),
              fog, borders, roads, animals, health bars, camera, climate looks, backdrop.ts (menu film)
src/ui/       hud.ts, menu.ts (home and skirmish lobby), mappreview(.worker).ts, minimap, icons (SVG), theme.css
src/audio/    sound.ts (Web Audio sound effects, menu music track)
src/net/      commandQueue (local and lockstep queues), client.ts (WebSocket to the multiplayer server),
              protocol.ts (copy of the server's messages), saves (IndexedDB)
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
- **Attrition** (`World.attritionSystem`): units moving or fighting in enemy land lose 2 HP every 6 seconds, doubling at the land owner's Civic levels 2, 4 and 6 (up to 16), +25% per age the owner is ahead, +50% each for Tauria and the Great Wall. Siege takes half; units standing completely still take none, and neither do units within 8 tiles of their own **supply wagon** (Siege works; drawn as a truck from the Industrial age). The computer brings wagons with its attacks.
- **Computer attacks**: when no enemy city is known, the army searches unexplored land instead of waiting at an old start position. Only enemy soldiers (not citizens) hold off a capture, and a wave turns back below 20% of its strength.
- **Computer economy**: when one resource has far fewer workers than its share (all farmers killed in a raid, say) and nobody is idle, two workers move over from the resource furthest above its share. While it wants the next age but cannot pay, soldiers, wagons and other research leave the savings for it alone. Before this, classic games (normal starting resources) froze in the Ancient Age.
- **Difficulty caps** (`DifficultyProfile.armyCap`, `waveCap` in `src/ai/ai.ts`): Easy keeps at most 45 soldiers and attacks with up to 25, Moderate 100 and 50; the wave cap grows by its own size every ten minutes so later waves can still break a defended city. Hard and Tough are uncapped. Before this, a Moderate computer in Deathmatch attacked at minute 8 with 150-170 units.
- **Computer naval invasions** (`naval()`, `launchInvasion()`, `invasionPoint()` in `src/ai/ai.ts`): the computer keeps one landing beach until a wave is lost before getting ashore. The beach is 14–48 tiles from the nearest rival city overseas, outside enemy borders if possible and away from known enemy buildings and troops. It builds an escort (at least 3 warships, one per 8 soldiers of a wave, 2 more than the enemy ships it has seen) and up to 8 transports. On Hard and Tough, warships muster near the transports and depart when loading finishes. On Easy and Moderate, warships sail ahead. A supply wagon rides along, each boatload attack-moves as it lands, the empty boats go home, and ashore the army takes the enemy city nearest to it. Troops on other islands ship out as the next wave once there are enough of them. An army that has stopped growing for 3 minutes attacks at two-thirds of a wave. In 40-minute AI-vs-AI games on cyclades, twin-isles, distant-shores and two-continents (moderate and hard, 6 seeds each), 22 of 48 games ended with a winner and 213 cities changed hands (before: 4 and 37). Twin-isles (about 8 cities a side) still rarely ends within 40 minutes.
- **Cities and capitals** (`cityHp`, `cityGunPct`, `World.maxHp`, `World.capitals` in `src/sim/world.ts`): a city's health grows gently with its owner's age (`CITY_HP_TENTHS`) and its guns too; each player's starting city is its capital, with 2.5 times the health and double the guns, gone for good once lost. 50 soldiers need about 30 seconds for an undefended city and about a minute for a capital, in every age. Maximum health travels in the snapshot (field 9).
- **Elimination** (`GameSetup.elimination`, lobby "Elimination": Capital / Sudden death / All cities; `World.capitalLost`, `fallNation`): with *Capital* (the default) a nation whose capital is captured has 3:00 (`CAPITAL_RETAKE_TICKS`) to retake it, which its original owner may do even while the city assimilates; otherwise it falls and its other cities pass to the captor, assimilating. *Sudden death* makes it fall at once; *All cities* (and older saves without the setting) keeps the old rule. Capitals cannot be razed under the first two. The computer targets known enemy capitals first and sends its whole army to retake its own. In the 30-game batch, 21 games ended within 50 minutes (most 1v1s in 14–26).
- **Assimilation** (`World.assimilating`, `ASSIMILATE_TICKS` = 2:13, as in the genre's classic): a captured city projects no border, does not fire or train and cannot be captured back until it joins its new nation (siege can still raze it). This ended cities changing hands dozens of times in four-player island games. Snapshot field 10 carries the time left.
- **Market trading** (`src/data/market.ts`, command `trade`): food, timber, metal and oil are bought and sold for wealth in lots of 100 at prices shared by everyone; each purchase raises the price by 4, each sale lowers it, sales pay 70%, and prices drift back to 100. Needs a market of your own; blocked under a nuclear embargo; oil from the Industrial age. The computer buys what it is saving for or running short of and sells big surpluses.
- **Computer savings**: below its city limit with land to settle, the computer holds back a city's price (then the next age's); other buildings, docks and soldiers leave the savings alone, and its first market may use them. Computers now hold 8–11 cities each in most games, so conquest takes longer; cross-sea invasions capture fewer cities than before tougher cities (0–4 in 50-minute island games).
- **No attacks** (`GameSetup.peaceMinutes`, lobby: off, 5, 10 or 20 minutes): until it runs out, units don't pick enemy targets, attack orders on enemies are refused and missiles can't be launched (`World.peaceTicksLeft`). Attrition in enemy land still applies. The computer builds up and doesn't attack. The top bar counts it down.
- **Teams panel** (`src/ui/teams.ts`): opened by clicking the score in the top bar. It lists your team first, then each rival team, with colours, nations and scores.
- **Continue** offers the newest save only if no game has ended since (`markGameEnded` in `src/net/saves.ts`, called on defeat, victory and the end of the world). Ending a game also deletes its autosave; manual saves stay in "Load game".
- **Menu film** (`render/backdrop.ts`). Eight wide shots open on a 128-unit winter battle, then tour the capital, coastal fleet, desert, industry, air battle and island skyline. Each shot runs for eight beats at 85 bpm. The theme starts at 46.35 seconds on the first permitted gesture, just before the orchestral entrance. It's drawn by the real renderer from scripted snapshots on one shared WebGL renderer. `public/intro-poster.webp` is its first frame, shown while assets load. Recapture it whenever the opening shot changes.
- **Lobby map preview** (`ui/mappreview.ts`): generates the real map in a worker and draws terrain only. The owner asked for no start positions or resource markers on it.

### Landscape rendering

- `src/render/surfaces.ts` shares one generated 256-square detail texture between terrain, roads and animated water. The water stays below fishing and ford markers. Its depth texture follows ground vertex heights, including changes when construction levels a footprint.
- `woodland.ts` generates three broadleaf and two conifer shapes, with climate-specific colours and wind. Each timber tile has a tree. Trees share a 256×128 foliage texture and use instancing in 22-tile blocks. Beyond 64 tiles, each batch swaps to simpler geometry and switches back inside 56 tiles. Lightweight crowns cast shadows.
- `outcrops.ts` builds layered ridges, mineral deposits, beach stones and ford markers. Ground cover blends at forest edges and rock faces. Wet banks and moving foam follow the shoreline. The depth fades at the map boundary to hide the seabed edge in the menu film.
- `oil.ts` draws land seeps and offshore slicks in one instanced pass using the landscape texture and clock. Each three-tile patch follows the ground vertices or sea level. Shale and offshore buoys each use one additional batch when present. All three appear together from the Industrial age. In the development viewer, open `/landscape.html?oil=land#lycian-coast` and use Oil seep or Offshore oil to cycle through deposits.
- `terrain.ts` tracks trees, contact shadows, grass and beach stones separately for each scene so construction can clear them together. Curved borders follow territory snapshots. Placement and movement still use the simulation grid.
- Open `/landscape.html` on the development server to compare all five climates in the game renderer or start a match on the selected map. The viewer stays out of the production build.

### Daylight and movement effects

- `src/render/daylight.ts` sets the sunlight, bounced light, sky colour, distant haze and cloud strength for each climate. The 2048-square shadow map follows the focus in whole texels and covers a smaller area at close zoom. Menu scenes keep their scripted light and sky.
- `fog.ts` uses the alpha channel of the existing landscape texture for moving cloud shadows on lit surfaces. The fog of war is applied last. Turning shadows off disables the cloud shading too.
- `surfaces.ts` uses screen derivatives of the sampled textures for relief on soil, rock, water and building finishes. `masonry.ts` bakes contact shading from a temporary height field when each building mesh is created. Glass reflects a sky gradient. Snow settles on upward-facing surfaces above the foundations and leaves team markings visible.
- `trails.ts` shares one instanced draw between dust, snow powder and ship wakes. Movement effects fade with distance and disappear when the unit leaves vision. The unit viewer includes ships and the architecture viewer has a climate selector.

### Building architecture

- Open `/architecture.html` on the development server to compare a building across its playable ages. The viewer uses the game models and links to the same town at each age. Like the brand sheet, it stays out of the production build.
- `src/render/architecture.ts` batches each building kind by the owner's age. Scenes share the geometry and a generated 128×128 texture. A vertex mask gives flags and trim their player colour in the same draw. Static buildings only upload changed instance buffers.
- `city.ts` defines eight city centres. `districts.ts` defines the outlying buildings. Both use `halls.ts` and `masonry.ts` with finishes from `src/data/architecture.ts`. The eight wonders in `landmarks.ts` keep their original age. Oil facilities, air defences and silos combine new service courts with the machinery in `entities.ts`. Roads use four surface styles and stop under the square city plinth.
- The viewer includes alternate plots, capital standards, scaffolding, damage and wonders. In matches, plot variants are stable for each building. Three scaffold stages follow construction progress. A damaged variant appears below 43% health. Distant batches omit fine trim and most shadows. Cloth, mill sails and crops move in the vertex shader. A single pooled point cloud draws chimney smoke.
- The renderer skips ground models outside the camera with a margin for shadows and selection rings. Interpolation and visibility still run for every entity so the minimap stays current.

### Settlement activity and wildlife

- Open `/settlement.html` on the development server to inspect a scripted town, fields, industry and coast. Toggle Work to compare active and idle sites. The viewer stays out of production.
- `roads.ts` rebuilds on plot and road-era changes. Farm tracks join the existing network. Clear stretches guide roadside planting. Reserve independently moving human figures for actual units so players can recognize their citizens. Keep roads and market stalls free of decorative pedestrians.
- `activity.ts` batches tools, production props, verge planting, birds and windblown debris with shared geometry from `sceneDetails.ts`. The renderer limits birds to 10 and loose particles to 320. It checks distance, camera bounds and visibility before drawing ambient activity.
- A worker’s task determines which tool follows the sampled hand. Farmers step clear of the barn and woodcutters face nearby trunks. Staffed farms, mines and wood camps show work. Only the local player's queues are available for factory shipments. Animals blend grazing, alert pauses and walking in `animals.ts`. All of this is visual. Worker slots, task targets and production rates are unchanged.

### Land units and motion

- Open `/units.html` on the development server to compare citizens, foot soldiers, cavalry and vehicles. Choose a motion, camera angle and team. For people and cavalry, use Walking, Running or Start and stop to inspect gait changes. This page uses the match renderer with a flat test map and stays out of the production build.
- `src/render/characters.ts` samples the existing Quaternius skeletons once. `uniforms.ts` fits ten clothing patterns to the upper spine, from hides and bronze to field jackets and packs. Riders lean with the gallop and their reins follow the horse and hands.
- `gait.ts` advances strides by distance travelled. Smoothed speed and separate thresholds switch between walking and running or galloping. These changes affect the renderer only.
- `poses.ts` stores positions in half-float textures. Body, gear, rider and shadows share a phase and blend from the outgoing pose. Each batch shares geometry across all poses. Beyond 31 tiles, units use simpler shading, omit small trim and cast no dynamic shadows.
- `vehicles.ts` builds the wagon, supply truck, motor scout and armoured car. Each type uses two instanced meshes. The wheels turn inside the body draw using distance travelled. Steering, suspension, clothing variation and the scout and wagon model changes at Industrial age are visual only.

### Ships and aircraft

- Open `/units.html` and choose Ships, Sail, Steam, Fighters, Bombers or Helicopters. Aircraft have Moving, Parked and Crash modes. Helicopters also have Hover and Over water. Choose Airfields and Flight cycle to see the three aviation ages together.
- `src/render/ships.ts` builds nine hulls and `aircraft.ts` builds eight airframes. `craft.ts` shares geometry between scenes and creates one instanced batch per type on first use. The colour and shadow passes animate sails, flags, oars, propellers and rotors together. Finishes reuse the landscape detail texture.
- Aircraft use 874–1,814 triangles per model with framed glazing, canvas or alloy panels, engine housings and wheel or skid detail. The biplane keeps fixed wheels. Other planes retract the gear in both colour and depth passes.
- `arrangeAprons` packs parked aircraft into stable bays behind the runway. `flight.ts` blends takeoff, climb, approach, touchdown and taxiing with the live flight path. It also handles turning, hover, rotor speed and small visual offsets between nearby wingmates. The runway sequence is compressed to fit the existing flight timing. There is no runway queue. Selection follows the displayed aircraft. Simulation coordinates, commands and fuel rules are unchanged.
- `trails.ts` shares the wake and dust draw with altitude shadows, rotor wash, exhaust and short contrails. Heat shimmer distorts the exhaust texture locally. Smoke and impacts use the existing particle pools. Only a visible airborne death starts a falling wreck. The model remains in its original instanced batch until impact, outside the selectable unit list.

### Battlefield effects

- Open `/battle.html` on the development server to replay a coastal skirmish. The scripted snapshots exercise the match renderer, with pause and quarter-speed controls. This viewer stays out of the production build.
- `src/render/particles.ts` reuses the landscape texture on instanced quads for smoke, fire, sparks, spray and ground marks. `effects.ts` recycles projectiles and fragments. A land explosion needs at most five draws for its effects, shared across simultaneous impacts. Particle limits bound the workload during large battles.
- `entities.ts` keeps the last visible model for the current snapshot's death events. Up to 48 collapsing buildings and sinking hulls can finish their animation in the original batches after leaving selection and the minimap. Aircraft effects follow the displayed position. These animations have no simulation state.

### Command interface

- The home menu keeps the animated backdrop. Skirmish and online rooms share a responsive setup layout with players, match settings and map preview. Changing teams rechecks the skirmish start condition immediately.
- `refreshCommands()` in `src/main.ts` updates selection, production and rally feedback on snapshots and input. Idle citizens and population also update on snapshots. With no selection the lower panel collapses to the minimap and the playable view expands. The minimap paints up to 24 times per second, independently of click and drag handling.
- `src/ui/hud.ts` shows hotkeys, resource shortfalls, named library research, current levels, queued progress and clickable unit-type totals. Selecting a type narrows the current group. `src/ui/portraits.ts` draws team-coloured SVG illustrations and insignia. Simulation rules, costs and commands are unchanged.

- Citizen construction uses three rows. Q–Y cover production of resources, trade and research. A–H train units. Z, X, C, V and B cover City, Wonders, air defence, missile silo and Stop or Back. Wonders are ordered by minimum age. Production panels put the next tier below each unit with double chevrons. Market trades pair Buy above Sell. Disabled placeholders for unimplemented unit orders are omitted.
- Resource and command icons in `src/ui/icons.ts` share the 24-pixel grid and use filled silhouettes with cutouts. Short captions wrap on narrow screens. Tooltips keep the full command and cost.

### Unit orders and feedback

- Ctrl+1–9 assigns a group, Shift+1–9 adds to it and the number or its HUD button recalls it. Recall twice to centre. Buttons show surviving members. Esc or the order hint cancels targeting. Shift+right-click also queues moves on the minimap. J centres on the last reported attack, marked briefly on the minimap.
- Land moves and explicit formations reserve open positions before relocating blocked slots. Loose attack moves still converge around cities. Large formations with clear lanes can march straight to their slots. Each queued leg faces along its route and applies its own formation pace when it starts.
- AI reinforcements no longer restart the search timer. After two minutes without reaching a search point, the AI skips that point when choosing its next destination. It uses the same visibility and difficulty settings.
- Movement and AI fixes can change old replay outcomes. Lockstep hashes include queued destinations, pace and active AI searches. Use matching builds for multiplayer. Command formats, unit stats and costs are unchanged.

### Computer opponents

- At each decision the computer reserves work and hunting slots as it assigns citizens. Hard and Tough can use another available job on the same island, redirect workers toward shortages and protect the opening library budget. They count queued units when choosing what to train and adapt to the forces they can see. Difficulty limits and vision rules are unchanged.
- Hard and Tough dispatch local defenders for small raids, concentrate attacks on vulnerable targets and regroup after heavy losses. They let a pending Industrial refit finish before marching. Aircraft use their own orders and stay out of transport groups. Returning planes can finish refuelling.
- These decisions use ordinary commands and no additional saved state. Matches with computer players, including old saves replayed on this build, may develop differently. Use matching builds in multiplayer.
- In a local comparison against the previous computer, both sides played Hard as Aurelia on small maps, swapping starts for each seed. The new computer won 7/8 on the first seeds and 7/8 on fresh seeds. Four wins came on score at 25 minutes. Both losses were from the first starting position on Anatolian Plateau. This covers a limited set of matchups.

| Map | Starting age index | Resources | First seed | Fresh seed |
| --- | --- | --- | --- | --- |
| Anatolian Plateau | 0 | Normal | 42 | 73 |
| Continental | 0 | Deathmatch | 3 | 11 |
| Two Continents | 5 | Normal | 1 | 9 |
| Cappadocia | 6 | Deathmatch | 7 | 37 |

### Performance

#### Local release checks

- The production build is 9.89 MB across 128 files before HTTP compression. The largest JS chunk is 434 kB. The first successful offline installation stores 76 files (6.01 MB uncompressed). The browser can reuse cached engine chunks across updates.
- The build ships 27 referenced GLBs and keeps the source packs available to artists in development. Add new models to `src/render/models.json`, `SKINNED` in `src/render/modelFiles.ts` or the wildlife table. Missing models fail the build. Licences and palette textures are included.
- Rerun `node scripts/wildlife.mjs` then `node scripts/compress-models.mjs` to rebuild the boar, sheep and zebra. Three's FBX importer reports extra weights during conversion. The shipped rigs use the same four weights as the old runtime loader. The browser only loads GLBs. The three animals were visually checked on Syrian Desert seed 1 and Taurus Range seed 4. All ten source clips were compared at four times each. Peak sampled vertex error was below 0.05% of the largest distance from the model origin.
- The menu skips player input handlers and wildlife loading. Camera listeners detach on disposal. Wild horses reuse the cavalry asset. Wildlife outside the camera and a three-tile margin skips animation and drawing. The first snapshot determines which animals the renderer decodes.
- The eight-shot menu opens on a winter battle and averaged 59 fps in one local 1920×1080 browser check. The music was checked from the first click through subsequent clicks. The 1920×1080 still is about 335 kB. Five consecutive development starts of the large Hard match took 1.14–1.35 s to the first populated scene (median 1.18 s). These local iframe timings include setup and are sensitive to caching. Earlier isolated samples around one second do not establish a startup speedup.
- At fixed 1600×900 with the starting camera the Hard match below ran with 939–992 units. After five seconds of warmup, 24 readings 2.5 seconds apart gave 18 at 60 fps, three at 58, two at 56 and one at 52. Simulation time was 2.80–4.78 ms. Wildlife culling reduced draw calls from 330–336 to 173–193 in the same setup. All five standard battle readings were 60 fps. The heavy case still dips below target.
- Local production checks included a menu skirmish, cache upgrade, offline launch of a new desert map, a farm order, save, quit, replay and an offline mountain map reload on the final bundle. The automated suite includes determinism, replay, online commands, camera cut cleanup and production offline caching.
- Earlier checks covered all eight ages, desktop Chrome, Firefox and Safari, and two local multiplayer clients on a local relay. Both clients showed matching hashes before disconnect and again at ticks 246 and 286 after rejoin. Repeat cross-browser checks on target hardware and use matching builds for multiplayer. The public relay and live site were outside the local release review. Earlier formation and AI changes can affect replays from older builds.

#### Benchmark history

Earlier measurements before the winter film and wildlife conversion follow.

- In the local development browser the first menu shot requested 20 models (2.46 MB), previously 31 (5.32 MB). The first rendered shot took 720 ms versus 897 ms in one comparison. Direct start of the large match took 1,061 ms versus 978 ms. These are individual observations with uncontrolled caches. The network savings are clearer than the timing change.
- With the starting camera, unique instance attributes in the scene totalled 11.56–11.57 MB, previously 24.43–24.44 MB. The first menu shot went from 22.11 MB to 9.24 MB. This counts the typed arrays of instanced meshes once per attribute, excluding texture memory, the rest of the heap and driver allocations.
- At 1600×900 with shadows on and automatic resolution off, the Hard match below gave 20 samples at 60 fps, three at 58 and one at 56. The run used a five-second warmup and 24 readings 2.5 seconds apart. It had 939–992 units, 330–336 draw calls, 97 textures, 81–89 geometries and 1.48–2.92 ms simulation time. The tests were also running during part of this sample. The standard battle and the active engagement below each gave five readings at 60 fps. Sustained performance on other devices is unverified.

With three Hard opponents at 1600×900, five local browser samples showed 60 fps, 1.96–2.30 ms simulation time and 332–335 draw calls for 988–992 units. This short opening check used `?players=4&army=6&age=5&brawl=1&seed=42&units=200&reveal=1&town=1&ai=hard`.

These are the targets and the latest measurements:
- **Scale:** 4 players and about 1,000 units at 60 fps on the owner's Mac.
- **Frame cost:** about 8–10 ms of frame work and about 600 draw calls; the sim takes 4–9 ms per tick.
- **Draw calls:** models are instanced, and material groups are merged (one zebra model once caused 3,700 draw calls).
- **Local battle benchmark** at 1600×900 with `players=4&army=6&age=5&brawl=1&ai=0&seed=42` reported 60 fps, 129–193 draw calls and 0.65–0.69 million triangles. Adding `units=200&reveal=1&town=1` gave 990–992 units, 60 fps, 329–334 calls, 0.91–0.96 million triangles and 3.04–3.46 ms simulation time.
- **Unit orders benchmark** repeated both local battle runs at 1600×900. All five samples in each run reported 60 fps. The standard run had 190–192 units and 0.99–1.47 ms simulation time. The town run had 990–992 units, 329–334 calls and 3.01–3.44 ms simulation time. Both used the starting camera.
- **Oil deposit benchmark** repeated both local battle runs at 1600×900 with ten land deposits. All five samples in each run reported 60 fps. The town run had 990–992 units, 329–335 calls, 0.92–0.97 million triangles and 1.88–3.28 ms simulation time. Offshore visuals were checked separately on the Lycian Coast.
- **Interface benchmark** repeated the town test above in a local browser with rendering fixed at 1600×900. The previous revision recorded five samples at 60 fps. The updated interface recorded 60, 60, 60, 60 and 34 fps, then 50, 56, 54, 52 and 58 fps in a repeat. Across the two updated runs there were 984–992 units, 323–336 calls and 2.03–3.15 ms per simulation tick. Adaptive runs also varied on both revisions. Sustained 60 fps remains unverified. Profile in a clean browser before release.
- **Aviation benchmark** used the same town setup with `age=7`. Six local jets received a move order 3.5 seconds after startup. Following the first at camera distance 16 gave 1,008–1,016 units including 72 aircraft, 60 fps, 233–242 calls, 0.60–0.61 million triangles and 2.60–4.24 ms simulation time. Speed briefly increased after sampling to check the return flight. All six jets returned to their bays.
- **Forest benchmark** used the same town setup with `map=pontic-forests&seed=5` and the camera over the map centre at distance 95. It reported 992 units, 60 fps, 519–526 calls, 2.00 million triangles and 2.59–3.01 ms simulation time.
- **Active engagement** with the town setup and the camera over the map centre at distance 26 reported 977–991 units, 60 fps, 282–288 calls, 0.83–0.91 million triangles and 2.02–3.35 ms simulation time.
- **Medieval cavalry** used the town setup with `army=15&age=2&units=150` and camera distance 28 over the map centre. After 18.5 seconds of warmup it reported 785–844 units, 60 fps, 294–295 calls, 1.23–1.50 million triangles and 2.12–3.26 ms simulation time.
- **Earlier island benchmark** at 1600×900 with `map=cyclades&seed=5&army=6&town=1&age=7&ai=0&reveal=1` and the camera focused on the first local ship at distance 12 reported 60 fps, 188 calls and 418,674 triangles. The match had 36 aircraft and 12 ships among 120 units.
- Measurements use five samples from `window.__game.stats()` and Three.js renderer info at 2.5-second intervals. The starting camera, forest and island runs use five seconds of warmup. The active engagement run allows 13.5 seconds for the armies to approach. Counts include off-camera units, and frame rates vary by machine and view.
- **Effects** are pooled.
- **Adaptive resolution** lowers the render resolution when the frame rate drops.
- **Models** are compressed with meshopt: run `node scripts/compress-models.mjs`, and keep `GLTFLoader.setMeshoptDecoder`.
- **Loading:** there's a loading bar in the menu.
- **Offline support:** the service worker (`public/sw.js`) caches the game.
  - The page loads fresh when online, so updates show on the first visit, and from the cache when offline.
  - Vite generates a revision and file list in the production worker. Installation caches both workers, scripts, styles, WOFF2 fonts, all wildlife and other models, palettes, poster and menu assets together. Activation removes older Lycius caches. The streamed menu theme needs a connection or a browser media cache hit.
  - When an update to the offline support takes over, the menu reloads once (never during a game).

## Visual and gameplay roadmap

Keep this sequence across sessions. The completed local work covers environment foundations, age-specific architecture and its living settlements follow-up, land units and motion, daylight, ships and aircraft, then battlefield effects. These commits are stacked on feature branches. Check the working branch and status before continuing. Each new feature needs maintainer approval, its own branch, local checks and a commit. Only the maintainer approves publication.

- **Terrain and vegetation (complete locally).** See Landscape rendering and the local battle and forest benchmarks above.
- **Living world (complete locally).** See Settlement activity and wildlife above.
- **Ground units and animation (complete locally).** See Land units and motion and the medieval cavalry benchmark above.
- **Dedicated aviation follow-up (complete locally).** See Ships and aircraft and the aviation benchmark above. Get separate approval for changes to actual flight, fuel, movement or combat rules.
- **Interface and player experience (implemented locally).** See Command interface and the interface benchmark above. Two clients and a computer have been checked on the local relay.
- **Gameplay and responsiveness (implemented locally).** See Unit orders and feedback and the unit orders benchmark above. Get explicit approval for balance and rules changes.
- **Computer opponents (implemented locally).** See Computer opponents above for behaviour, comparison games and replay compatibility.
- **Optimization and release preparation (implemented locally).** See Local release checks above. Maintainer review is next. No merge or deployment is authorized.

### Further local work

- Production HTML preloads three character assets during engine startup. Ground picking reuses its raycaster. A stationary camera reuses the minimap outline while dots continue updating. The local standard battle ran at 60 fps. A shadow reuse experiment gave the same 52–60 fps range in the heavy battle and was discarded. Sustained 60 fps on large battles and faster startup are still unproven.
- These changes are for local review. Publishing and merging still require maintainer action. Use matching builds for live games. The existing relay passes room settings and orders through, so it cannot enforce client build compatibility.

- Computer strategies now use national preferences on Moderate and above. Hard and Tough prioritize recovery from food or timber shortages, spread aircraft across visible targets and let a convoy sail after 25 seconds if at least four fifths of surviving passengers are aboard. These decisions change replays, with no new commands or persistent state.

- Six mirrored Hard games at high resources split Kutaria versus Tauria, with Lydora winning twice against Hattora and Ankyria twice against Gordia on time. This is too small a sample to justify price changes. The game score now layers age-dependent rhythm over the pad and responds to nearby audible combat. The effects bus plays short unit acknowledgements and sampled camera ambience. No new audio downloads.

- National roof materials, proportions, gate monuments, woven standards and uniform trim vary by nation. The development architecture gallery has a Nation selector. Regional geometry is batched by tradition for the city, market, barracks, library and wonders. Other structures keep their shared meshes.

- **Trade and objectives.** The score opens bilateral market offers and allied gifts. A mutual pact between operating markets adds 15 wealth/min per side before caps, suspends during an embargo and leaves teams and combat unchanged. Computer players accept allies or agree while building up. Optional victory by majority of rare deposits or two finished wonders requires 120 consecutive one-second samples per team. Conquest and time limits still apply. Wedge (B) leads with the centre. Use matching client builds online.

- **Guided match and reports.** A solo Ancient start against an easy rival has ten minutes of peace and eight dismissible lessons. Unit tips use damage overrides and the counter table. Reports show score, population and kills from the first available snapshot (after loading a save, from that point onward), starting at 15-second intervals and thinning after 480 samples.

- **Rooms and spectators.** Choose the host role before starting. An observer occupies one of four relay seats and needs two active nations on opposing teams. The relay still needs two human connections. The observer has a full map and no nation. Live turns and reconnection history both exclude orders from this seat. The host can cycle the camera through starting cities. Room chat uses the existing relay, with a 40-message local buffer. During play, active players can open chat with Enter.
- **History and playback.** Player profile keeps 30 local results. Load game offers read-only playback of any save and a separate latest completed match. Only active participants save completed games. Online recordings omit chat and replace player names with numbered labels. Playback consumes commands at their original ticks, checks the final hash and allows F10 speed control. AI and rules changes can alter older games. A replay is never the target of Continue.
- **Local verification.** Type checking, 192 tests and production build passed. Two production clients on a local relay exercised room and match chat, the host spectator, a player reload and rejoin, agreements, surrender and playback. Replays of the 24-second reconnect match and the 12-second pact match matched their final hashes. No external server or deployment was used.
- **Load checks.** At 1600×900, seed 42, auto resolution off, the standard four-player battle gave five samples at 60 fps. Adding Hard opponents, 200 extra citizens per player, towns and full visibility started at 992 units and gave 16 of 24 samples at 60 fps, 58.8 fps mean, 52 minimum. Simulation cost ranged from 2.8 to 5.1 ms per tick. Renderer counts settled at 81–82 geometries and 21–22 textures. This short run does not establish long-term heap behaviour. A MutationObserver error appeared in the temporary iframe harness. It did not reproduce on either standalone production battle.

## Where things stand

- **Checks:** GitHub Actions typechecks, tests and builds every push and pull request (`.github/workflows/checks.yml`), in both public repositories.
- **Branches:** one per feature, named for it (for example `online-multiplayer`), committed at the end of the work. Plan numbers and internal names stay out of branch names, commit messages and files. **Only the maintainer merges into `main`.**
- **`main`** contains:
  - The core game: units and movement, economy and borders, combat and capture, ages and research, the computer opponent, the Modern and Information ages, navy, air, and the endgame (nations, wonders, nukes, score).
  - Polish:
    - 17 map styles with RoN-like resources, colonizing, and AI growth and colonizing by sea.
    - Formations.
    - Performance and loading work, and a 4-player, 1,000-unit stress mode.
    - City names, health bars, sounds.
    - Menu music, the cinematic menu film, and the map preview.
    - Air-strike fixes, missiles and air defence as in RoN, the nuclear rule.
    - AI metal economy (more mines).
- **Online multiplayer (live since 2026-12-06):**
  - **The server** is in its own repository, [fazilaltinel/lycius-server](https://github.com/fazilaltinel/lycius-server), also AGPL. It's a thin lockstep relay: rooms by 5-letter code, the host's settings and computer players, ready and start, 10 turns a second with the same commands for everyone, hash comparison for desyncs, and surrender for players who leave. Its `src/protocol.ts` documents every message.
  - **The game side:**
    - The Multiplayer screen (`src/ui/mplobby.ts`): connect, create or join by code, then the room.
    - The server address and player name are in Settings, defaulting to `wss://play.lycius.io/ws` (or `ws://localhost:8787/ws` when running locally).
    - `NetClient` (`src/net/client.ts`) holds the connection.
    - The worker's `LockstepQueue` steps only on turns from the server and reports a hash every second.
    - `World.safeApply` ignores malformed commands identically on every machine.
    - Online, `LOCAL` indexes the participating nations after skipping the observing host, if present. A viewer can change which nation is in focus. Online play has no pause, speed controls or mid-game saves.
  - **The official server** runs at `wss://play.lycius.io/ws` (health check: `https://play.lycius.io/health`). It's deployed by the maintainer; the public server repository documents how anyone can host their own.
  - When the server can't take players or can't be reached, the Multiplayer screen says online play is not available at the moment. A support link appears there once `SUPPORT_URL` is set in `src/data/project.ts`.
  - **Checked on lycius.io:** two browsers played the same game, with identical hashes at the same ticks and a clean win when one player left.
  - **Rejoining:** a player whose connection drops has a minute to come back. The game reconnects by itself, or offers "Rejoin the game" on the Multiplayer screen after a reload (seat token in `src/net/seat.ts`). The worker catches up from the server's turns.
  - **Open games:** a list on the Multiplayer screen; hosts can switch theirs to invite only.
  - **Desyncs:** the first one is repaired by everyone rebuilding from the turn history; a second one shows a warning.
  - **Not done yet:** chat in the interface (the server supports it).
- **Deploying:** the local production build is a static site of 128 files totalling 9.89 MB. The largest file is the 3.29 MB music track.
  - The code is public at `github.com/fazilaltinel/lycius` (the address the in-game Credits link to, set in `src/data/project.ts`).
  - It's connected to Cloudflare as a Worker that only serves static files (`wrangler.jsonc`): Cloudflare runs `npm run build`, then `npx wrangler deploy` uploads `dist/`. Every push to `main` deploys. The first deploy went live on 2026-12-06. The site is served only at **https://lycius.io** and `www.lycius.io`; the workers.dev and preview addresses are turned off in `wrangler.jsonc`.
  - The custom domain will be lycius.io.
  - Commits use the GitHub no-reply email.

### Known issues and loose ends

- **Service worker** registers only on production builds. Use a localhost production preview and wait for installation before testing offline navigation. Some embedded browser environments disable service workers.
- **AI duel test** (`tests/ai.test.ts`): it allows 60 minutes for two hard computers to finish a game. The result depends on the AI's metal economy and on nukes, so re-run it after any AI or balance change. A trace script that prints the state every few minutes was the quickest way to debug it.
- **Live preview:** saving `src/main.ts` while the dev server runs reloads the page and restarts any game in progress.

## Working on the project

See [AGENTS.md](AGENTS.md): the workflow, the rules, code and visual style, assets and licences, and Git. In short:
- Keep the simulation deterministic.
- Check visual changes in the browser.
- Report honestly what was and wasn't checked.
- Let the maintainer merge and deploy.
