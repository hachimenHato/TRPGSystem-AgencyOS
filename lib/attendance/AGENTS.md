# Attendance Domain Maintenance Guide

Read `../../AGENTS.md`, `../../docs/ATTENDANCE.md`, `../../docs/DATA_MODEL.md`, and `../../docs/UI_SYSTEM.md` before changing this domain.

## Ownership

- `mysql-attendance-repository.js`: schema, transactions, daily baseline boundaries, attendance states, history and statistics.
- `agency-attendance-service.js`: authenticated REST routes, Socket.IO online presence, scheduled prompts and broadcasts.
- `../../attendance/`: protected desktop client.

## Invariants

- There is exactly one GM baseline and one player record per server-local date. The unique indexes are invariants, not only optimizations.
- The GM's first check-in fixes the earliest start. Repeated GM checkout updates the same day's latest end instead of creating another work period.
- A player may pre-check before the daily baseline. The same-day baseline adopts that record as on-time attendance.
- A player first checking in after the GM start is late. A participant with no check-in at the first GM checkout is absent; a same-day make-up changes that record to late.
- A player may check out repeatedly. The latest manual checkout is retained, while a GM checkout only fills or advances baseline-derived checkouts and never overwrites an earlier explicit manual checkout.
- Work time is derived from the player's earliest check-in through latest applicable checkout, clipped to the GM's earliest start and latest end. It remains one daily record.
- MySQL is authoritative. All mutations run through the repository and all role checks are repeated on the server.
- Automatic reminders target authenticated desktop sockets only, begin after the configured initial delay, repeat at the configured interval, and stop immediately after a successful check-in. A missing daily record is equivalent to not checked in.
- History rows preserve username, display-name and agent-name snapshots so deleted accounts or agents do not make records unreadable.

## Verification

Test daily uniqueness, pre-check adoption, late check-in, repeated GM/player checkout, manual-vs-baseline checkout preservation, automatic absence, post-close make-up, duplicate clicks, reminder configuration, missing-record reminders, reconnect scheduling, player/GM history, and month statistics. Remove all test baselines and records afterward.
