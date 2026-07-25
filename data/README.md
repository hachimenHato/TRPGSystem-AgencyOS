# Local Data Provisioning

Files named `*.json` in this directory are optional first-run migration seeds.
They may contain campaign records, user credentials, or licensed rulebook text,
so live copies are intentionally ignored by Git.

To prepare a new local deployment, copy only the example files you need and
remove `.example` from each copied filename. Prefer the
`AGENCY_BOOTSTRAP_GM_*` environment variables for the first manager account
instead of committing `users.seed.json`.

Once a document has been imported into MySQL, the JSON file is no longer the
runtime source of truth.

`career-reference.json` contains licensed onboarding and qualification
questions used by Career. `anomaly-question-templates.json` contains licensed
anomaly poll wording and high-wall mappings. Both are imported into MySQL on
first initialization and must never be replaced by compiled source constants.
