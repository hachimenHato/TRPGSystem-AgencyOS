# Security Policy

## Reporting

Please use GitHub private vulnerability reporting when it is available. Do not
open a public issue containing credentials, personal campaign data, private
messages, database exports, or a working exploit.

Include the affected version, reproduction steps, expected impact, and any
temporary mitigation. Reports concerning third-party components may also need
to be sent to the relevant upstream maintainer.

## Deployment Baseline

- Use Node.js 20.19 or newer and a supported MySQL 8 release.
- Set a unique high-entropy `JWT_SECRET`. Production startup fails when the
  development fallback is still active.
- Give the application a dedicated MySQL account with access only to its own
  database.
- Put public deployments behind HTTPS and keep
  `AGENCY_COOKIE_SECURE=true`.
- Keep `.env`, database dumps, runtime JSON seeds, uploaded media, licensed
  manuals, and extracted manual pages outside Git.
- Obtain an appropriate tldraw license key for every production deployment of
  the action board.
- Run `npm run security:scan` before every public push.

## Scope

The root Node.js service, browser applications, authentication integration,
MySQL repositories, and WebSocket behavior are in scope. Third-party SDKs,
game-rule content, and separately provisioned media remain governed by their
own maintainers and licenses.
