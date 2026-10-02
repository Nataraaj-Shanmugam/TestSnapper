# Vendored libraries

Third-party code the extension ships. Extension pages may only run their own scripts
(`script-src 'self'`) and TestSnapper loads no remote code, so these live here and are loaded
with `chrome.runtime.getURL()`.

| File | Library | Version | Used for | Licence notice |
|---|---|---|---|---|
| `docx.min.js` | [docx](https://github.com/dolanmiu/docx) | 7.8.2 | Word export | `docx.min.js.LICENSE.txt` |
| `jspdf.umd.min.js` | [jsPDF](https://github.com/parallax/jsPDF) | 4.2.1 | PDF export | `jspdf.umd.min.js.LICENSE.txt` (also in the file header) |

Both are MIT licensed.

## Getting them

```bash
npm run setup-libs
```

`scripts/download-libs.js` downloads each file from its CDN and checks it against a pinned SHA-384.
A mismatch — on download or for a file already here — stops the setup. The pins were cross-checked
as identical across cdnjs / jsDelivr / unpkg and the npm package.

## Rules

- Don't edit these files. `.gitattributes` marks them `-text` so line endings are never rewritten,
  and the build copies them without minifying, so the shipped bytes are the verified bytes.
- To upgrade: change the URL and `knownSha384` in `scripts/download-libs.js`, delete the old file,
  run `npm run setup-libs`, update the licence file and this table, and regression-test the export.
- This README is not packaged (excluded in `webpack.config.js`).
