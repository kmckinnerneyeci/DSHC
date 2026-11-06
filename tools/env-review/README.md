# Environment Review generators

Builds the engineering-focused Environment Review (dynamic HTML and Word) from an export folder plus a hand-authored findings file.

```
npm install
node build-html.js <exportFolder> <outFolder> [data/<customer>.js]
node build-docx.js <outFolder> [data/<customer>.js]   # needs _model.json from build-html
node check.js <outFolder>/<Customer>-Purview-Review.html
```

- The findings file exports `refs`, `meta` (including `customer`, `overview`, `overviewShort`), `findings`, `strengths` and `domains`. Default path: `data/review.js`.
- `data/` is git-ignored because it names customer policies. Keep delivered reports under `docs/deliverables/`.
- Output file names use `meta.customer`.
