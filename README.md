# Lycius

A free, open-source real-time strategy game for the browser. Build cities, claim land, research your way through eight ages of history, and lead armies, fleets and air forces against the computer.

**Play it at [lycius.io](https://lycius.io).** No download or account needed.

![Four scenes rendered in Lycius show a Classical coastal town, a Gunpowder battle in the snow, an Industrial city in the desert and Information Age aircraft above a fleet](docs/ages.jpg)

## What's in the game

- Eight ages, from the Ancient to the Information age.
- Six nations, each with its own strengths.
- Cities and borders, research, wonders and gather caps.
- Land, sea and air warfare, with missiles and the Armageddon clock.
- 17 map styles, up to 4 players, and computer opponents from Easy to Tough.
- Online multiplayer: create a game, share its five-letter code, and play with up to three friends.

## Run it on your computer

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/fazilaltinel/lycius.git
cd lycius
npm install
npm run dev
```

Then open http://localhost:5174.

## Host your own copy

```bash
npm run build
```

Publish only the generated `dist/` folder. It contains the game and its assets. The developer previews and README artwork stay in the source tree. You can use any static host, such as Cloudflare Pages, GitHub Pages or Netlify. If you publish a changed version, use your own name and logo (see [TRADEMARKS.md](TRADEMARKS.md)).

## Help make it better

Bug reports, ideas and code are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). The colours, fonts and logo rules are in [BRAND.md](BRAND.md). If you use an AI coding agent, point it to [AGENTS.md](AGENTS.md). [HANDOFF.md](HANDOFF.md) explains how the code is organised.

## License

Lycius is free software under the [GNU AGPL-3.0 or later](LICENSE). Its 3D models, music and fonts come from their authors under free licenses; see [CREDITS.md](CREDITS.md). The name "Lycius" and its logo are reserved for the official game ([TRADEMARKS.md](TRADEMARKS.md)).

## Privacy

No accounts, ads or cookies. See [PRIVACY.md](PRIVACY.md) for what the official game and server keep (very little).
