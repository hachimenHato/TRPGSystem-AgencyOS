# Action Board Maintenance Guide

This directory is the AgencyOS “行动白板” sub-application. Read the root `AGENTS.md` first.

## Invariants

- This is not a standalone service. `server.js` imports `server-dist/integrated.mjs` and owns HTTP, WebSocket upgrades, authentication, shutdown, and the shared MySQL pool.
- Never add a second login screen, query-string identity, action-board user table, JWT secret, MySQL pool, or listening port.
- Public client routes stay under `/action-board/`; REST stays under `/api/action-board/`; synchronization sockets stay under `/action-board/connect/` and `/action-board/control/`.
- `gm` and `player` are the only stored roles. Server checks remain mandatory even when GM controls are hidden.
- MySQL snapshots are authoritative. Do not add filesystem or browser-local persistence as a runtime fallback.
- Existing migrated snapshots may contain `/uploads/:id`; keep the authenticated compatibility route until those snapshots have been rewritten.
- Bookmark previews must validate every redirect, pin a DNS-resolved public address for the actual connection, and cap timeout and response size. Never replace this with an unrestricted server-side fetch.
- A campaign must keep at least one room. Deletion is GM-only, retires the live `RoomManager` entry first, and updates a replacement `active_room_id` in the same database transaction when the active room is removed.
- `agencyHidden` moves a shape to the GM layer and remembers its previous public layer. Revealing restores that layer and clears the remembered value; do not only flip the boolean.

## Source And Build

- Client: `src/client/`
- Shared schemas: `src/shared/`
- Root-service adapter: `src/server/integrated.ts`
- Repository and idempotent schema migration: `src/server/mysqlRepository.ts`
- Client output: `dist/`
- Server output: `server-dist/integrated.mjs`

After source changes run:

```bash
pnpm --dir action-board test
npm run build:board
```

Never edit generated files in `dist/` or `server-dist/` by hand.

## UI

- Preserve the complete native tldraw toolset.
- AgencyOS chrome uses silver raised/inset controls, burgundy headers, a dark teal desktop, square corners, and an upright solid red equilateral triangle.
- Do not override color swatch fills with generic text-color selectors.
- Keep the header usable inside the resizable desktop iframe and test narrow/short windows.
- The native minimap remains available at bottom left. The institution palette scrolls internally and must reserve space for it.
- The tldraw presence color is a per-browser display preference attached to the authenticated AgencyOS identity; it must feed both the editor user and sync user store.

## Data Changes

- Every table and column needs a comment.
- Changes must be idempotent against an existing database.
- Keep `db/schema.sql`, `src/server/mysqlRepository.ts`, and root `docs/DATA_MODEL.md` aligned.
- Creator user IDs reference root `users`; display-name snapshots remain after account deletion.
