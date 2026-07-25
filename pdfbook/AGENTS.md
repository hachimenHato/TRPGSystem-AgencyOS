# Manual Reader Maintenance Guide

Read this file before changing AgencyOS manual pages, bookmarks, links, redaction regions, access tags, PDF delivery, or reader controls. The root [AGENTS.md](../AGENTS.md) and [system reference](../docs/SYSTEM_REFERENCE.md) also apply.

## Runtime Truth

- The manual is not a standalone service. The only browser route is `/manual/` on the root AgencyOS server.
- The source document is provisioned as `pdfbook/TriangleAgency.pdf` and intentionally ignored by Git.
- Never expose the source PDF, `reader-config.json`, `manual-metadata.json`, or `page-images/` through static middleware.
- Root APIs are `/api/manual/config`, `/api/manual/session`, and `/api/manual/document`.
- Every document/Range request is authenticated by the root Cookie or Bearer session. There is no second reader token or identity store.
- GM receives the complete source document through the authenticated document route.
- Players receive a generated document containing public pages and only the high-wall regions unlocked for their bound agent.
- `reader-config.json` is re-read when configuration mtime changes; player-document cache keys include the access policy/tags.

## Page Number Systems

Do not mix these three values:

| Name | Meaning | Used by configuration |
| --- | --- | --- |
| Physical page | One-based page index inside the PDF; cover is 1 | `initialPage`, TOC groups, metadata, high-wall regions |
| Display page | Reader selector/status number | Derived from `pageNumberStart` |
| Printed page | Number drawn inside the source artwork | Informational only; no OCR at runtime |

Current `pageNumberStart` is `-3`, so:

```text
display page = physical page - 4
physical page = display page + 4
```

The current source has 308 physical pages. The active configuration uses `gmOnlyDisplayPages: 136-197`, which maps to physical pages 140-201, and `highWallDisplayPageStart: 198`, which maps to physical page 202. These boundary fields use display-page semantics and are normalized by the root server; always check the offset before editing them.

## File Ownership

| File | Responsibility |
| --- | --- |
| `index.html` | Reader semantic structure and toolbars |
| `styles.css` | AgencyOS-compatible reader chrome and responsive layout |
| `app.js` | Config normalization, DearFlip/PDF.js setup, links, outline, controls and restricted-page interception |
| `reader-config.json` | Display, TOC, compatibility restrictions and server-only `manualAccess` policy |
| `manual-metadata.json` | Extracted physical page count, PDF links and outline |
| `page-images/page-NNN.jpg` | Protected raster inputs for high-wall region composition |
| `vendor/dearflip/` | Separately licensed DearFlip/PDF.js deployment bundle; never commit it |
| `scripts/build-manual-high-wall-sections.py` | Rebuild detected section/tag map |
| `scripts/extract-manual-metadata.py` | Rebuild links, outline and page count |

`reader-config.document` is retained for reader/config compatibility, but the integrated root service intentionally uses the fixed protected path `pdfbook/TriangleAgency.pdf` and replaces the browser document URL with `/api/manual/document`.

## Access Inputs

Player access is the union of:

1. Tags reached by marked cells in the agent's three tracks through `manualAccess.trackTagSlots`.
2. Canonical per-agent `unlockedHighWallTags`, including tags awarded by anomaly questions.
3. GM-configured extra tags stored on the same canonical agent payload.

The server normalizes, uppercases, validates and deduplicates tags. A player without a valid bound agent receives only public content.

## High-Wall Sections

`manualAccess.highWallSections` is the authoritative region map. Each record contains:

```json
{
  "tag": "E2",
  "physicalPage": 220,
  "region": { "x": 0, "y": 0, "width": 1, "height": 0.55 }
}
```

- Coordinates are normalized 0..1 from the top-left.
- A tag may have multiple records and span pages.
- `highWallTagCatalog[].sectionCount` must equal the number of region records for that tag.
- Every referenced physical page needs a locally provisioned
  `page-images/page-NNN.jpg` when personalized high-wall generation is enabled.
- `npm run check` validates bounds, catalog counts, page count and image existence.
- Generated player PDFs must include only allowed rectangular content; unauthorized regions must never be sent to the browser and covered with CSS alone.

When regenerating the map, preserve any manually corrected boundaries. Compare the generated diff tag-by-tag and visually inspect split pages before accepting it.

## Links And Bookmarks

- `manual-metadata.json` contains the source outline and 340 extracted link records for the current source.
- Player PDF generation remaps retained internal destinations to the generated physical pages.
- External links are retained only for content included in the personalized document.
- The reader uses metadata to restore clickable overlays and bookmarks after document personalization.
- Do not rebuild a player PDF by rasterizing every page; that would discard links, outline quality and searchable public content.

After link/outline changes, test an internal jump, an external URL, a nested bookmark and a destination across an omitted/replaced page boundary as both GM and player.

## Reader Invariants

1. Load authenticated config/session before creating DearFlip.
2. Keep PDF.js Range support; large document loading depends on 206 responses.
3. Keep outline initially closed (`outlineInitiallyOpen: false`).
4. Keep the configured double-page DearFlip mode unless a requirement explicitly changes it.
5. Build the full thumbnail list and lazy-render thumbnails with `IntersectionObserver`.
6. The outline overlays the book instead of shrinking it.
7. Desktop page controls remain hover/focus surfaced over the page; mobile controls reflow without clipping.
8. Do not modify vendored DearFlip code for ordinary UI fixes.
9. Do not describe this as DRM. An authorized browser receives the document bytes it is allowed to view.

## Commands

Run from the repository root:

```bash
npm run check
npm run verify
npm start
npm run check:live
```

Do not open `index.html` with `file://`; configuration, worker, Range and authentication require the root HTTP service.

## Regression

At minimum:

- GM receives all 308 source pages through `/api/manual/document`.
- A player cannot access the source PDF or server-only config by direct URL.
- A no-tag player sees public content but no high-wall content.
- A player with one track tag sees exactly that tag's configured regions.
- Extra tags merge with track tags and survive reload.
- Internal/external links and PDF outline work for personalized documents.
- TOC is hidden by default and opens without shifting the book.
- Zoom, fullscreen and more-menu controls have complete borders and correct hover states.
- Range requests return 206; unauthorized requests return 401/404 as appropriate.
- Close/reopen of the desktop window creates a fresh reader session.

See [manual integration](docs/DEVELOPMENT_AND_INTEGRATION.md), [configuration](docs/CONFIGURATION.md), and the root [testing matrix](../docs/TESTING.md).
