// Renders docs/SUMMARY.md to docs/SUMMARY.pdf (A4) with Playwright's Chromium, then checks the
// PDF is exactly one page. Usage: npm run docs:summary
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'docs/SUMMARY.md');
const out = path.join(root, 'docs/SUMMARY.pdf');
// Fonts are inlined as data URIs so the page needs no file or network access.
const font = (file) =>
  `data:font/woff2;base64,${readFileSync(path.join(root, 'src/app/fonts', file)).toString('base64')}`;

const css = `
@font-face { font-family: Plex; font-weight: 400; src: url(${font('ibm-plex-sans-latin-400-normal.woff2')}); }
@font-face { font-family: Plex; font-weight: 600; src: url(${font('ibm-plex-sans-latin-600-normal.woff2')}); }
@font-face { font-family: PlexMono; font-weight: 400; src: url(${font('ibm-plex-mono-latin-400-normal.woff2')}); }
@page { size: A4; margin: 12mm; }
body { font-family: Plex, system-ui, sans-serif; font-size: 10pt; line-height: 1.38; color: #1a1d21; margin: 0; }
h1 { font-size: 15pt; font-weight: 600; margin: 0 0 5pt; padding-bottom: 4pt; border-bottom: 1.5pt solid #1f4fd1; }
h2 { font-size: 10.5pt; font-weight: 600; color: #1f4fd1; margin: 8pt 0 3pt; }
p { margin: 0 0 3pt; }
strong { font-weight: 600; }
code { font-family: PlexMono, ui-monospace, monospace; font-size: 8.6pt; }
table { border-collapse: collapse; width: 100%; font-size: 9pt; }
th, td { text-align: left; vertical-align: top; padding: 2pt 5pt; border-bottom: 0.5pt solid #cfd4da; }
th { font-weight: 600; background: #eef2fb; }
td:first-child { white-space: nowrap; font-weight: 600; }
ol, ul { margin: 0; padding-left: 15pt; }
li { margin: 0 0 1.5pt; }
`;

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${css}</style></head>
<body>${marked.parse(readFileSync(src, 'utf8'))}</body></html>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  // Page size and margins come from the CSS @page rule only (one source of truth).
  await page.pdf({ path: out, preferCSSPageSize: true, printBackground: true });
} finally {
  await browser.close();
}

// Counts page objects ("/Type /Page", not "/Type /Pages") in the raw file. This relies on
// Chromium writing page dictionaries uncompressed, outside object streams; if that ever changes
// the count reads 0 and the check fails loudly rather than passing.
const pages = (readFileSync(out, 'latin1').match(/\/Type\s*\/Page(?!s)/g) ?? []).length;
console.log(`Wrote ${path.relative(root, out)} (${pages} page${pages === 1 ? '' : 's'})`);
if (pages !== 1) {
  console.error('SUMMARY.pdf must be exactly one page: tighten docs/SUMMARY.md.');
  process.exitCode = 1;
}
