# Requisition Domain Maintenance Guide

Read `../../AGENTS.md`, `../../docs/DATA_MODEL.md`, and `../../docs/REQUISITIONS.md` before changing this domain.

## Runtime Boundaries

- The root AgencyOS process owns the Express routes, Socket.IO, MySQL pool, authentication, and static application delivery.
- Never add a second login, user table, database pool, server port, or standalone requisition service.
- `requisitions/` is a protected static client. `lib/requisitions/` owns the repository and authenticated API.
- Images live in `agency_items.image_data` and are delivered only by `/api/requisitions/items/:id/image`.

## Catalog Rules

- `agency_items` is the catalog authority. Stable IDs use the `item-` ASCII prefix.
- `source_attribution` is required and is a first-class catalog filter.
- Downlisted entries (`is_available=0`) are hidden from player catalog and catalog-detail routes. Their authenticated image route remains usable by existing inventory displays, so downlisting never breaks already owned items.
- Purchase conditions are structured as `unrestricted`, `rank`, or `controlled`. Enforce them on the server; `claim_conditions` is only the generated human-readable compatibility label.
- Rank-gated entries use the canonical sequence in `requisition-model.js`. Controlled entries can never be purchased by a player.
- Catalog creation, editing, deletion, availability, image upload, and image removal are GM-only on the server.
- Keep `/api/items` readable for the GM Editor's administrative inventory assignment compatibility path. New catalog management belongs to `/api/requisitions/*`.

## Purchase Rules

- Only a current `player` account with a valid bound agent may purchase.
- A purchase is an immediate actual-data operation and does not create an approval draft.
- The server validates availability, structured claim condition, rank, D4-independent item cost, and current commendation balance; the browser is never authoritative.
- Every request requires a unique `requestToken`. Replaying the same token for the same user must return the existing purchase without another deduction or inventory entry.
- In one MySQL transaction, update `app_documents.statuses`, the matching `agency_agents` mirror, `agency_item_purchases`, and any existing `agent_change_requests` payload.
- Merge the purchased inventory entry into an existing draft and align its commendation balance so later approval cannot remove the purchase.
- Purchase history is immutable. Deleting a catalog item sets its history foreign key to null while retaining snapshots.

## Verification

- Test GM create/edit/image/delete and player 403 responses.
- Test successful purchase, insufficient balance, unavailable item, and repeated request token.
- Compare actual agent inventory and commendations in both `statuses` and `agency_agents`.
- Test with and without an existing approval draft.
- Test GM and player UI at 1366x768 and 900x600, including the desktop taskbar.
- Remove all fixture rows, images, screenshots, and temporary scripts after testing.
