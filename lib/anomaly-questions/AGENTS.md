# Anomaly Question Domain Maintenance Guide

Read `../../AGENTS.md`, `../../docs/ANOMALY_QUESTIONS.md`, `../../docs/DATA_MODEL.md`, and `../../docs/UI_SYSTEM.md` before changing this domain.

## Ownership

- `question-templates.js`: validates and loads the ignored private
  `data/anomaly-question-templates.json` seed. Rulebook wording must never be
  compiled into this module.
- `mysql-anomaly-question-repository.js`: schema, frozen recipients, votes, tie handling, actual-agent progress, draft synchronization, and unlock notices.
- `agency-anomaly-question-service.js`: authenticated routes and per-user Socket.IO delivery.
- `../../gm-editor/public/`: GM launch and editable confirmation dialog.
- `../../assets/js/desktop-anomaly-questions.js`: mandatory answer queue and unlock acknowledgement.

## Invariants

- Only a GM may read launch templates or create a poll; authorization is server-side.
- Recipients are frozen at launch and exclude every account currently bound to the target agent.
- Recipients never receive high-wall tags in launch or resolution payloads. Only GM launch APIs and the bound target's persisted unlock notice expose the resolved tag.
- One recipient has at most one immutable answer per poll.
- Resolve only after every frozen recipient answers. On an all-vote tie, remove all GM votes; a remaining tie resolves as `tied` with no progress.
- Advance exactly one `wellKnown.a` or `wellKnown.b` box, capped at three.
- The third box adds the matching tag to canonical `unlockedHighWallTags` only once.
- Update `app_documents.statuses`, `agency_agents`, and any pending draft in the same transaction.
- Offline recipients and unlock targets must recover pending UI from MySQL after login.
- Normal recipients must not close the answer dialog without a successful submission.
- Recipient UI identifies only the target agent in the question prompt and must not display the anomaly, ability, or initiating user.

## Verification

Test all 27 template matches, including aliases; player rejection from GM routes; target-user exclusion; online and reconnect delivery; duplicate submissions; majority, GM-excluded tie-break and unresolved tie; one-box advancement; third-box unlock; notice acknowledgement; and rollback/cleanup without leaving polls or edited agent data.
