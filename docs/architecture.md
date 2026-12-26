# Architecture Notes

## Game state

The browser uses React and Vite. The table reducer in `src/lib/table.ts` applies the same gameplay transitions for local and online play. Each round starts with a fresh deck. An exhausted deck in a restored game voids the round and returns every placed wager. The separate shoe-based engine in `src/lib/engine.ts` has unit coverage and remains deferred.

Local tables and per-seat wager drafts live in tab session storage. Setup preferences and local history live in browser storage. A phase timer belongs to one room and round and is cancelled when that local table changes.

## Online rooms

The Node service owns the deck, roles, turns, chip balances, and room versions. Creating or joining issues a random credential for one seat. The browser keeps that credential in tab session storage and polls the same-origin API with one request in flight. The server accepts only commands permitted by the credential, version, and current phase. Snapshots omit the deck, unrevealed dealer card, room credentials, and other seats’ histories.

Rooms run in one process with in-memory state. Two minutes without host activity closes the room. The server skips a due guest after one minute without activity, and a guest can resume with the same tab credential. Leaving explicitly frees a lobby seat or sits the guest out for the rest of an active game. A voluntary host departure closes the room immediately. Restarting the process closes all rooms.

`npm run dev` and `npm run preview` provide the room API through Vite middleware. `npm start` serves the built app and room API together. Shared hosting needs HTTPS with the original Host header and requests routed to the same room process.

## Validation

- `npm run validate` runs ESLint, deterministic rule and room tests, typechecking, and the production build.
- `npm run qa:local` checks local setup, exact settlement, wagering, session timer cleanup, and a narrow layout.
- `npm run qa` also checks real room creation, the host and guest flow, and guest refresh in two browser contexts.
