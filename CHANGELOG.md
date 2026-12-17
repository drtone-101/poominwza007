# Changelog — nokluang-parts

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
