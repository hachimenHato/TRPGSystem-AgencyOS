# AgencyOS Career

Career is the authenticated personal dossier application mounted at
`/career/`. It is an original AgencyOS implementation built against the root
Career APIs and MySQL documents.

## Runtime Data

The compiled application contains no ARC catalog, questionnaire, or rulebook
prose. Runtime definitions come from:

- `/api/arc-reference`
- `/api/data/career-reference`
- `/api/career/me`
- `/api/items`

Private first-run data belongs in ignored files:

- `data/arc-reference.json`
- `data/career-reference.json`

The public example files describe only the supported JSON shape.

## Writes

- Approval-controlled fields use `PUT /api/career/me/draft`.
- QA consumption/recovery and custom records use
  `PATCH /api/career/me/actual`.
- Initialization uses `POST /api/career/me/init`.
- A pending draft locks resource consumption and recovery, while QA limit and
  other approval-controlled edits remain available.

The application refreshes on focus, visibility recovery, iframe reopen, and
`agencyData:changed` messages from the parent desktop.

## Commands

```bash
npm --prefix triangle_soft ci
npm --prefix triangle_soft run typecheck
npm --prefix triangle_soft run build
```
