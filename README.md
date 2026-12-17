# นกเหลือง คลังอะไหล่ (nokluang-parts)

EN spare-parts inventory for WAG / QW. Source of truth: `PRD-nokluang-parts.md`.

## Versions
- **Deployed (Phase 3):** Vercel + Neon Postgres, real login. Entry: `index.html` (loads `js/remote.js`).
- **Offline demo (Phase 1):** `nokluang-parts.html` — single file, localStorage only, demo role picker.

## Layout
- `js/enums.js` enums + Thai labels · `js/data.js` local store + rules · `js/remote.js` API store · `js/app.js` UI
- `api/index.js` Vercel Function router · `server/service.js` business rules on Postgres · `server/auth.js` login/sessions
- `db/schema.sql` schema · `db/grants.sql` app role grants

## Environment (Vercel)
- `DATABASE_URL` — Neon connection string for role `nk_app` (pooled host). Never commit it.

## Develop / test
```
npm install
node --test tests/rules.test.js                                   # local-store rules
DATABASE_URL=postgres://... NK_USE_PG=1 node --test tests/server.test.js   # server rules (throwaway DB!)
DATABASE_URL=postgres://... NK_USE_PG=1 node scripts/dev-server.js 8787    # local app + API
```
`tests/server.test.js` drops and recreates the schema — never point it at production.

## First run
Open the deployed URL → "ตั้งค่าครั้งแรก" creates the first EN supervisor (only while no users exist). Then add staff under เพิ่มเติม → ผู้ใช้งาน.
