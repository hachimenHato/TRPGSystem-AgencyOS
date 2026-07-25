# Agency Music Maintenance Guide

Read `../../AGENTS.md`, `../../docs/MUSIC_PLAYER.md`, `../../docs/DATA_MODEL.md`, and `../../docs/UI_SYSTEM.md` before changing this domain.

## Ownership

- `mysql-music-repository.js`: commented schema, serialization, playlist CRUD, authoritative playback transitions, and audit persistence.
- `agency-music-service.js`: authenticated REST routes, uploads, server-directory scanning, protected Range streaming, and Socket.IO events.
- `../../assets/js/desktop-music-player.js`: persistent desktop player state, Howler integration, local player settings, and GM library controls.
- `../../assets/css/system-ui-polish.css`: player dock, expanded panel, playlist, forms, and confirmation styling.
- `../../index.html`: semantic player shell only.

## Invariants

- Reuse the root AgencyOS session, Socket.IO server, HTTP server, MySQL pool, and `users` table. Never add another login, listener, or database connection.
- `music_playback_state` is the single authoritative public state. Only a GM may mutate it.
- GM control commands use authenticated `POST /api/music/control`; Socket.IO broadcasts the committed state. Keep the socket control listener only as a compatibility path, never as a client-only authority.
- A loaded client may report decoded `duration_seconds` through the authenticated metadata route. Duration is track metadata, and stale playing state at or beyond the reported end must normalize to stopped.
- Track IDs and final commands come from the server. Browser playback clocks may correct drift but must not publish player-local volume or mute changes.
- GM volume and mute commands set `forceAudioSettings`; every client must apply them immediately. A player may then make a local adjustment until the next GM override. Player-local settings are never persisted.
- Server files stay inside `AGENCY_MUSIC_DIR`. Resolve and verify containment before streaming or deleting a path.
- Deleting a file-backed track removes the physical file. URL tracks never cause remote deletion.
- Audio files are served only through the authenticated Range route. Do not expose `storage/music` through static middleware.
- Automatic scans are idempotent by source hash. Missing auto-discovered files become inactive instead of creating duplicate rows.
- Keep table and column comments, stable English keys, existing rows, and idempotent startup initialization.

## Verification

Run `npm run check`, `npm run check:live`, and `npm run verify`. Browser-test a GM and player together: play/pause/stop, previous/next, track changes, drift correction, local player volume, GM override, reload reset, upload, URL import, Range delivery, and physical deletion. Remove test tracks, files, audit rows, playback state, and screenshots afterward.
