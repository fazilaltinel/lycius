# Contributing to Lycius

Thank you for helping! Bug reports, ideas, balance feedback and code are all welcome.

## Licensing of contributions

Lycius is licensed under the GNU AGPL-3.0 or later. **By sending a contribution, you agree that it is licensed under the same license.** You keep the copyright to your work, and there is nothing to sign.

Only contribute work you have the right to share. For art, sound or music made by someone else, use only work under a license compatible with the AGPL (CC0, CC-BY or CC-BY-SA, for example). Add its credit to [CREDITS.md](CREDITS.md) and to the in-game Credits screen (`src/ui/credits.ts`).

## Reporting a bug

Open an issue with:
- what happened and what you expected;
- your browser and system;
- the steps to see it again. For a map problem, include the map style, size and number of players.

## Sending a change

1. Open an issue first for anything bigger than a small fix, so we can agree on the approach.
2. Fork the repository and make a branch.
3. Run the game (`npm run dev`) and check your change in the browser.
4. Run `npm run typecheck` and `npm test`. Both must pass. GitHub runs them again, with a build, on every push and pull request (`.github/workflows/checks.yml`).
5. Open a pull request that explains what changed and why. Add a screenshot for anything visible.

## The rules the code depends on

Read [AGENTS.md](AGENTS.md). It describes how the project is built and the rules every change must keep, the most important being that **the simulation must stay deterministic**. It's written for AI coding agents, but it's just as useful for people.

## Name and logo

Forks are welcome, but must use their own name and logo. See [TRADEMARKS.md](TRADEMARKS.md).
