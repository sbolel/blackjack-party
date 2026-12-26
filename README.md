# Blackjack Party

Blackjack Party is a browser game for two to four players, with local hot-seat play, online rooms, and end-of-round analytics.

[Run locally](#local-development) | [Architecture](./docs/architecture.md) | [Contributing](./CONTRIBUTING.md) | [Security](./SECURITY.md)

![Blackjack Party gameplay showing a dark casino table, dealer cards, two player seats, an active player glow, and Hit and Stand controls.](./docs/assets/readme/blackjack-party-hero.png)

## Why Play

- **Cinematic table feel:** green felt, card animations, dealer space, player seats, and a focused action panel.
- **Local hot-seat rounds:** sit two to four players around one browser and play through betting, hitting, standing, dealer resolution, and resets.
- **Online rooms** let players on the same server join with a room code and resume their seat after refreshing the same tab.
- **Built-in analytics:** open the analytics panel to inspect game stats and betting history.
- **Casual only:** no real-money gambling, wagering, payouts, or gambling-service integrations.

## Local Development

Use Node 24, matching [`.nvmrc`](./.nvmrc):

```sh
nvm use
```

Install dependencies:

```sh
npm install
```

For a clean CI-like install, use `npm ci` instead of `npm install`.

Start the app and room service on the local machine.

```sh
npm run dev
```

Build and serve the production bundle with the room service on the same origin.

```sh
npm run build
npm start
```

Run the release validation gate:

```sh
npm run validate
```

Run the browser tests against the locally built app and room service. Use `npm run qa:local` for the hot-seat cases alone.

```sh
npm run qa
```

The production server and browser tests use `http://127.0.0.1:3000` by default. `HOST` and `PORT` control the bind address. Playwright also accepts `PLAYWRIGHT_BASE_URL` and `PLAYWRIGHT_CHANNEL`.

## Project Shape

The React app and Node room service use the same table transitions in `src/lib/table.ts`. The Node process owns online room state, and local games stay in the browser.

For implementation notes, see [docs/architecture.md](./docs/architecture.md). For release tracking, see [docs/release-readiness.md](./docs/release-readiness.md).

## Known Limitations

- Online rooms live in one server process and expire when the host disconnects for two minutes. A server restart closes all rooms.
- Room codes let guests claim open seats. Use HTTPS with the Node server for shared hosting.
- The deferred shoe-based engine in `src/lib/engine.ts` has its own unit tests. Playable local and online games use the same table reducer.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) for setup, validation, branch, commit, issue, and pull request guidance.

Please also review [SECURITY.md](./SECURITY.md) before reporting vulnerabilities or security concerns.

## License

MIT. See [LICENSE](./LICENSE).
