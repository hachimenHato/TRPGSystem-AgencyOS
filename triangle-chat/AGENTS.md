# Triangle Chat Maintenance Guide

Read `../AGENTS.md`, `../docs/TRIANGLE_CHAT.md`, `../docs/DATA_MODEL.md`, and `../docs/UI_SYSTEM.md` before changing this application.

## Ownership

- `index.html`: semantic application shell only.
- `styles.css`: all Triangle Chat visual rules and responsive behavior.
- `app.js`: browser state, rendering, REST calls, Socket.IO events, desktop notifications.
- `../lib/chat/triangle-chat-service.js`: authenticated routes, image validation, realtime presence and rate limits.
- `../lib/chat/mysql-chat-repository.js`: schema, SQL, serialization and authorization-sensitive persistence.
- `../lib/chat/markdown.js`: the only Markdown rendering boundary.

## Invariants

- Reuse the root AgencyOS session, Socket.IO server and MySQL pool. Never add a chat login or second listener.
- MySQL is authoritative. Client events never manufacture final message IDs, reactions or recall state.
- Keep `clientNonce` idempotency for message retries.
- Never render raw user HTML. Keep Markdown HTML disabled and sanitized.
- Images and emoji binaries remain behind authenticated `/api/chat/*` routes.
- Custom emoji input is capped at 8 MB; static emoji normalize to at most 512px and animated GIF to at most 640px. Keep the bootstrap limit, client validation, raw-body limit, and documentation synchronized.
- Players cannot manage channels or use everyone mentions. Enforce this on the server.
- Public channels are institution-wide; direct channels contain exactly two members. Enforce channel membership on message, attachment, search, read-state, reaction, recall, typing, join, nudge, log, and broadcast paths. A GM has no implicit access to unrelated direct channels.
- Private message events must target member user rooms rather than institution-wide channel broadcasts.
- Typing is transient. Do not persist it or add it to audit logs.
- Preserve author snapshots when users are deleted.
- New schema fields need comments, idempotent migration handling and `docs/DATA_MODEL.md` updates.

## UI

- Match the AgencyOS silver, burgundy, dark teal, white-well and deep-blue selection system.
- Keep controls square and use raised/inset borders; do not introduce rounded chat bubbles or glass panels.
- Messages use a continuous log layout, not floating cards.
- The three-pane layout must remain usable at 900x600; mobile uses overlay channel and roster panes.
- All mutable lists need internal scrolling and all logs/history need pagination or cursors.

## Verification

Run `npm run check`, `npm run check:live`, and `npm run verify`. Browser-test GM and player contexts together. Test data must use a distinctive marker and be removed afterward.
