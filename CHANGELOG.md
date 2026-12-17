# Changelog — nokluang-parts

## v2.0.0 — 2026-12-17 (Phase 3: Neon + Vercel, approved by พี/เนย)

### Added
- Postgres schema `db/schema.sql` on Neon (Singapore): enums, tables per PRD 11, `stock_balance` view, append-only trigger on `stock_movements` (BR-10 enforced in DB).
- Least-privilege DB role `nk_app` (`db/grants.sql`): no DELETE on parts/requests, INSERT-only on movements.
- Vercel Function `api/index.js` + `server/service.js`: all business rules BR-01..BR-11 run server-side in transactions with row locks (no overselling across devices, no double approval).
- Real login (username + password, scrypt hashes, HttpOnly/Secure/SameSite session cookie, 7-day sessions, lockout after 5 failed attempts / 15 min). First-run setup page creates the first supervisor, then closes.
- Supervisor user management: add user, reset password (logs the user out everywhere), deactivate/reactivate.
- `js/remote.js`: API-backed store with the same read surface as `js/data.js`; UI auto-refreshes every 30 s.
- Security headers (CSP, HSTS, X-Frame-Options, nosniff) in `vercel.json`; CSRF header check on all mutations.
- 14 server tests against real Postgres (`tests/server.test.js`), incl. concurrency tests.

### Data model changes (PRD section 11)
- `user`: added `username` (unique, a-z0-9._-), `password_hash`, `is_active`, `created_at`. Still no phone/ID numbers (NFR-03).
- New auth tables `sessions`, `login_attempts` (not business entities).
- Plan said `auth_user_id` via Neon Auth; implemented self-managed username login in the same DB instead (no email needed, no extra service).

### Changed
- In the deployed (remote) version, JSON full-restore and "reset demo" are removed; parts CSV import and all exports remain.
- `nokluang-parts.html` single file stays the offline local demo (Phase 1 behaviour).

## v1.0.1 — 2026-12-17
- Added single-file build `nokluang-parts.html` (CSS, JS and Prompt font inlined) that opens directly from disk. No logic or data model change.

## v1.0.0 — 2026-12-17 (P0: M1–M3, Phase 1 static)

### Added
- M1: part registry (add / edit / deactivate), search by name or code, derived `on_hand` / `reserved` / `available`.
- M2: technician withdrawal request → supervisor approve / reject (reason required) → ISSUE movement; owner cancel. Reservation on submit.
- M3: receive (RECEIVE) and adjust (ADJUST, reason required, cannot go below `reserved`).
- AC read-only balances table + all-requests view.
- Export JSON (all entities) and CSV (parts, stock_movements, withdrawal_requests); import JSON (full restore) and parts CSV (upsert by `part_code`).
- Demo role picker with sample users (2 technicians, 1 supervisor, 1 AC) and sample WAG/QW branches and parts.
- Business rules BR-01..BR-11 enforced in `js/data.js`; 30 automated tests in `tests/rules.test.js`.
- Prompt font bundled locally (Thai + Latin subsets); no external calls at runtime.

### Data model notes (PRD section 11)
- No fields added, removed or renamed.
- `stock_movement.qty` semantics: positive for RECEIVE and ISSUE (ISSUE subtracts); for ADJUST it is the **signed delta** (`new_on_hand − old_on_hand`), so balances stay derivable from movements.
- `stock_location.type` value used: `CENTRAL` (only one location in v1).
- Cancel (BR-05) stores the cancelling user and time in `decided_by` / `decided_at`.
- localStorage key `nokluang_parts_v1`; snapshot carries `schema_version: 1`.
