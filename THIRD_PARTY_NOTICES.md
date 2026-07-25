# Third-Party Notices

AgencyOS first-party code is licensed under GNU AGPL-3.0-only. This document
records known upstream projects, assets, dependencies, and historical design
references. Third-party material remains under its own license. This file is
a provenance record, not legal advice or a substitute for an upstream license.

## Included Or Adapted Material

### AgencyOS Desktop Icons

- Project:
  [shakugannosaints/AgencyOS](https://github.com/shakugannosaints/AgencyOS)
- License: GNU Affero General Public License v3.0.
- Use: visual reference and adapted Windows 98-style desktop icons in
  `assets/agencyos-icons/`.
- Local notice and license:
  `assets/agencyos-icons/NOTICE.md` and
  `assets/agencyos-icons/LICENSE`.

The root AGPL-3.0-only license preserves the copyleft requirements applicable
to these adaptations.

### Owlbear Rodeo Dice

- Project:
  [owlbear-rodeo/dice](https://github.com/owlbear-rodeo/dice)
- Revision used: `ccc32beceee0888c0a48129fbb23f4a636c710ee`.
- License: GNU General Public License v3.0.
- Use: polyhedral geometry, source iron texture, a derived numeral mask, and
  geometry ideas used by the deterministic Three.js/Rapier dice presentation.
- Local notice and license:
  `assets/dice/owlbear/NOTICE.md` and
  `assets/dice/owlbear/LICENSE`.

That material remains GPL-3.0. It is not relicensed merely because the
surrounding AgencyOS project is AGPL-3.0-only.

### tldraw

- Project: [tldraw/tldraw](https://github.com/tldraw/tldraw)
- Package version: 5.2.5.
- License: custom tldraw SDK license.
- Use: the `action-board/` collaborative canvas uses published tldraw and
  tldraw sync packages behind AgencyOS authentication and persistence.

The tldraw SDK license is separate from AgencyOS's AGPL license. Every
production deployment must obtain and configure its own valid tldraw license
key. Publishing this integration does not transfer or sublicense a key. See
the [official license documentation](https://tldraw.dev/community/license)
and `action-board/NOTICE.md`. The official documentation permits including the
SDK in an open-source project, but the SDK remains under its original license
and is not relicensed as AGPL.

### Kenney Top-down Shooter

- Source: [Kenney Top-down Shooter](https://kenney.nl/assets/top-down-shooter)
- Copyright: Kenney Vleugels.
- License: Creative Commons Zero 1.0 Universal.
- Use: built-in top-down tiles and character tokens under
  `action-board/src/client/catalog-assets/kenney-topdown-shooter/`.

### Howler.js

- Project: [goldfire/howler.js](https://github.com/goldfire/howler.js)
- License: MIT.
- Use: unmodified npm runtime dependency for the synchronized desktop player.

## Historical References With No Bundled Code

### RADcal

- Project: [radical791/RADcal](https://github.com/radical791/RADcal)
- License status: no upstream license declaration was found when this notice
  was prepared.
- Use: historical design and behavior reference only.

This repository does not include RADcal source, portraits, or artwork.

### TRIANGLE-AGENCY-OS

- Project:
  [AUVZZZ/TRIANGLE-AGENCY-OS](https://github.com/AUVZZZ/TRIANGLE-AGENCY-OS)
- License status: no upstream license declaration was found when this notice
  was prepared.
- Use: historical behavior reference only.

This repository does not include upstream source, markup, styles, assets, or
embedded rulebook catalogs from that project.

### Socket.IO Chat Example

- Project:
  [socketio/chat-example](https://github.com/socketio/chat-example)
- License: MIT.
- Use: architectural reference for basic real-time chat flow.

No upstream application bundle is vendored. Triangle Messenger uses the
published `socket.io` package and first-party AgencyOS authentication, MySQL,
moderation, presence, direct-message, Markdown, upload, and notification code.

### Evaluated Dice And Chat Projects

The following repositories were evaluated during design research, but their
application code and assets are not included in this repository:

- [3d-dice/dice-box](https://github.com/3d-dice/dice-box);
- [hack-chat/main](https://github.com/hack-chat/main);
- [alonz22/node-js-chat-app](https://github.com/alonz22/node-js-chat-app).

Listing a project here does not imply incorporation, endorsement, or a license
grant from that project.

## Separately Provisioned Content

### DearFlip

- Project:
  [dearhive/dearflip-js-flipbook](https://github.com/dearhive/dearflip-js-flipbook)
- Repository license observed during audit: Creative Commons
  Attribution-NonCommercial-NoDerivatives 4.0 International.
- Optional runtime location: `pdfbook/vendor/dearflip/`.

No DearFlip distribution is included in this repository. A
deployer must obtain and provision a version they are legally entitled to use.
The AgencyOS adapter does not grant DearFlip rights.

### Triangle Agency Rulebook Material

Triangle Agency rulebooks, extracted page images, text, bookmarks, forms, item
illustrations, and rule-derived datasets are not licensed by this repository.
They are ignored and must be supplied only by a deployer who has the necessary
rights.

AgencyOS is an unofficial fan-made tool. It is not affiliated with, endorsed
by, or sponsored by the Triangle Agency publisher or rights holders. Product,
game, and company names remain the property of their respective owners.

## Major Package Dependencies

| Component | Upstream license | Role |
| --- | --- | --- |
| React, React DOM, Express, Socket.IO, Three.js, Howler.js, mysql2, pdf-lib, markdown-it, sanitize-html, multer, bcryptjs, jsonwebtoken | MIT | UI, HTTP, realtime transport, 3D, audio, storage, PDF, and security utilities |
| `@dimforge/rapier3d-compat`, Sharp | Apache-2.0 | Dice physics and image processing |
| Lucide | ISC | Interface icons |
| dotenv | BSD-2-Clause | Environment loading |
| Kenney Top-down Shooter | CC0-1.0 | Action-board tiles and tokens |
| tldraw SDK packages | tldraw SDK license | Collaborative canvas |

Exact versions and transitive dependency metadata are preserved in npm and
pnpm lockfiles. Repeat the dependency-license audit whenever a direct
dependency or major version changes.
