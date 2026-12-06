# Guide for AI agents

This file tells AI coding agents (and human contributors) how to work on Lycius. Read it fully before changing anything. For the architecture, the systems and the current status, read [HANDOFF.md](HANDOFF.md).

## The project in one paragraph

Lycius is an open-source real-time strategy game for the browser, inspired by Rise of Nations: 8 ages, cities and borders, research, land, sea and air warfare, missiles. It is built with TypeScript, Vite and Three.js, with no UI framework. The simulation is deterministic and runs in a Web Worker; the main thread renders snapshots of it. The game is original: it uses the genre's mechanics, but its own name, nations, art and interface. It is licensed under the AGPL-3.0 or later.

## Setup and checks

```bash
npm install
npm run dev          # http://localhost:5174
npm run typecheck    # must pass
npm test             # must pass (about 20 s)
npm run build        # production build into dist/
```

To start a game straight away, skipping the menu, add parameters to the dev URL. For example, `?age=6&army=2&reveal=1&size=small` starts in the Modern age with two of every unit and no fog. All the parameters are listed in [HANDOFF.md](HANDOFF.md#commands).

## How to work on a feature

1. **Understand first.**
   - Read the code you'll touch and the tests that cover it.
   - Find the data table the feature belongs in (`src/data/`).
   - If the request says "like Rise of Nations", look up how RoN does it first. The RoN Fandom wiki often blocks automated fetching but reads fine in a real browser. Then build the closest version that is still original.
2. **Plan the change.**
   - Keep it as small as the feature allows.
   - If it changes how the game plays, say so in the pull request.
3. **Implement it.** Follow the rules below.
4. **Test it.**
   - Add or update Vitest tests in `tests/` for any change to the simulation or the AI.
   - Run `npm run typecheck` and `npm test`.
5. **Look at it.** Run the game and check the change in a browser at a realistic window size, for example 1600×900. Tests don't catch a broken layout, a missing model or a bad camera angle.
6. **Report honestly.** Say what you checked and what you didn't. Never claim something works without having seen it work.

## Rules that must not be broken

1. **The simulation is deterministic.** In `src/sim/` and `src/ai/`:
   - No `Math.random()`. Use the seeded `Rng` or `hash2` (`src/sim/rng.ts`).
   - No floating-point maths whose result decides anything: no `Math.sin`, `Math.cos`, `Math.hypot`, `Math.sqrt` or float division feeding game state. Use integers, fixed point (`FP = 256` per tile, `src/sim/fixed.ts`) and `isqrt`. Compare squared distances.
   - No `Date`, `performance.now()` or anything else that depends on the machine.
   - Iterate in a fixed order. Sort ids before acting on a set of units.
   - Every new piece of simulation state must be mixed into `World.hash()`.
   - `tests/determinism.test.ts` must keep passing. Online play depends on every machine computing exactly the same game.
2. **Every action is a `Command`** (`src/sim/commands.ts`), applied in `World.apply`. The interface and the AI never change the simulation directly. The AI uses the same commands as a player and must not cheat, except where a difficulty level says so.
3. **Data lives in `src/data/`.** Units, buildings, research, map styles, nations and missiles are tables. Balance changes go there, not into systems.
4. **The renderer only reads.** `src/render/` and `src/ui/` show snapshots and events; they never change the simulation.
5. **Saves are replays** (setup plus commands). If you change simulation rules, old saves may play out differently. That's accepted, but mention it in your pull request.

## Code style

- **TypeScript, strict.** No `any` unless there's no other way, and then explain why in a comment.
- **Match the code around you.** Short functions, plain names, early returns.
- **Comments explain why,** not what. Every exported item and every system gets a one- or two-line doc comment.
- **No new dependencies** without a clear reason. The game ships to browsers, and every kilobyte counts.
- **Keep changes focused.** Don't reformat or rename code you aren't changing.

## Performance

The target is 60 fps with 4 players and about 1,000 units, plus a fast first load.

- Draw units and repeated objects with instancing. Don't add a draw call per entity.
- Pool short-lived effects (`src/render/effects.ts`). Don't create materials or geometry each frame.
- Avoid allocating objects in per-frame or per-tick loops.
- Compress new 3D models with `node scripts/compress-models.mjs`, and keep textures small.
- After a change that could affect speed, run a stress game (`?players=4&army=6&age=5&brawl=1&ai=0`) and read `window.__game.stats()`.

## Visual style

- **3D:** grounded and detailed like Rise of Nations, not cartoonish.
- **Interface:** follow [BRAND.md](BRAND.md), the brand guide with the logo rules, colours, type and interface style. The Lycius palette is bronze `#C8A36A`, limestone `#E4D3B2`, teal `#246A68` and obsidian `#141917`, with tokens in `src/ui/theme.css` and `src/data/palette.ts`. Use the tokens; don't write hex values again.
- **No generic "AI app" look:** no purple gradients, glow, glassmorphism, emoji, big rounded cards or coloured side stripes on cards and notices. Use flat fills, 1 px hairlines and 2–4 px corner radii.
- **Icons** come from the custom SVG set in `src/ui/icons.ts`, drawn on a 24 px grid.
- **Fonts:** Cinzel for titles, Barlow Condensed for labels and numbers, Inter for text.
- **Text in the game:** short, plain sentences. Tooltips say what something does and what it costs.

## Assets and licences

- Use only assets whose licence allows sharing with the AGPL: CC0 preferred, CC-BY and CC-BY-SA are fine. Never use assets from Rise of Nations or other commercial games.
- Every non-CC0 asset needs a credit in `CREDITS.md` and in `src/ui/credits.ts`, in the form its licence asks for.
- Keep raw source files out of the build (`models-src/` is gitignored).

## Git and pull requests

- **Branches:** work on a branch named for the feature, for example `online-multiplayer`. Keep plan numbers and internal names out of branch names, commit messages and files. Never commit directly to `main`.
- **Maintainer approval:** the maintainer reviews and merges into `main`. Don't merge, push to `main`, deploy, publish or create releases unless the maintainer asks you to.
- **Commit messages:** plain, descriptive and in the present tense. Say what changed and why.
- **Never commit:** secrets, API keys, `.env` files, personal email addresses or machine-specific paths.
- **Docs:** when you change architecture, rules or status, update [HANDOFF.md](HANDOFF.md). When you change how agents should work, update this file.

## Name and logo

Forks are welcome but must use their own name and logo. See [TRADEMARKS.md](TRADEMARKS.md).
