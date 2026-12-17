# นกเหลือง คลังอะไหล่ (nokluang-parts) — Phase 1

Static HTML/CSS/JS. No build step, no backend, no external calls. Data lives in this browser's localStorage only.

## Run
```
cd nokluang-parts
python3 -m http.server 8765
# open http://localhost:8765
```
(Opening `index.html` directly also works in most browsers.)

## Test business rules
```
node --test tests/rules.test.js
```

## Files
- `js/enums.js` — all enums + Thai labels (single source)
- `js/seed.js` — sample demo data (not real DRT data, see OQ-05)
- `js/data.js` — data-access module + BR-01..BR-11 + export/import (swap for an API later)
- `js/app.js` — UI only
- `styles.css` — brand tokens `--drt-blue`, `--drt-yellow`, `--drt-dark`, `--drt-gray`
- `PRD-nokluang-parts.md` — source of truth
