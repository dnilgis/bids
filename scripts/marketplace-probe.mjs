#!/usr/bin/env node
/* RETIRED 2026-12-22. This probe asked Barchart's marketplace API with a desktop
 * Chrome label, a forged Origin and Referer, and a browser's session token. Every
 * reader says AGSIST/1.0 and nothing that passes for a person's browser (B16), and
 * a refusal is a no; this probe broke both, so it asks nothing now. Its workflow is
 * gone. The file stays only so the engine's older copy (.github/engine-paths) can
 * never be overlaid in its place while this repository tracks scripts/. */
console.error("marketplace-probe is retired (2026-12-22): it asked as a browser. Nothing was asked.");
process.exit(2);
