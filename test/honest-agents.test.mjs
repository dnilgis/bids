/* Every reader names itself AGSIST/1.0 (B16), and none passes for a person's browser.
 *
 * Owner, Dec 21, 2026 (agsist #1162, copied here for bids): no browser user agent anywhere, and a refusal is a no.
 * Reads every code file the jobs run: lib/, scripts/, .github/ (workflows and actions), worker-scheduler/src and the
 * root modules. Tests and fixtures are left out (they hold old strings on purpose, as evidence).
 *
 *   node --test test/honest-agents.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { UA } from "../lib/ua.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CODE = /\.(py|sh|mjs|js|cjs|ts|yml|yaml)$/;
// a browser's own product tokens, as a user agent string writes them
const BROWSER = /Mozilla\/\d|AppleWebKit\/\d|(?<![A-Za-z])Chrome\/\d|Safari\/\d|Gecko\/\d|Firefox\/\d|Edg\/\d|Trident\/\d|HeadlessChrome\/\d/;
const OURS = "AGSIST/1.0";

function walk(dir, out) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (["node_modules", "fixtures", "__pycache__", "test"].includes(e.name)) continue;
      walk(p, out);
    } else if (CODE.test(e.name) && !/\.test\.(mjs|py|js)$/.test(e.name)) out.push(p);
  }
  return out;
}

const FILES = [
  ...["lib", "scripts", ".github", "worker-scheduler/src"].flatMap((d) => walk(path.join(ROOT, d), [])),
  ...fs.readdirSync(ROOT).filter((n) => /\.mjs$/.test(n) && !/\.test\.mjs$/.test(n)).map((n) => path.join(ROOT, n)),
];

/* Every literal label a file sends, by the three ways this repository writes one: a user-agent header with a
   literal value, a UA constant, and a browser's --user-agent flag. Returns the problems, one line each. */
export function labelProblems(text, where = "") {
  const out = [];
  const lines = String(text).split("\n");
  lines.forEach((l, i) => {
    const at = `${where}:${i + 1}: ${l.trim().slice(0, 120)}`;
    if (BROWSER.test(l)) out.push(`browser label ${at}`);
    for (const m of l.matchAll(/["']?user-agent["']?\s*[:=,]\s*(["'`])((?:(?!\1).)*)\1/gi))
      if (!m[2].includes(OURS) && !/^\$\{UA\}$/.test(m[2])) out.push(`label without ${OURS} ${at}`);
    for (const m of l.matchAll(/(?:^|[\s(])(?:export\s+)?(?:const\s+|let\s+)?(?:[A-Z_]*_)?UA\s*=\s*\(?\s*(["'`])((?:(?!\1).)*)\1/g))
      if (!m[2].startsWith(OURS)) out.push(`UA constant without ${OURS} ${at}`);
    for (const m of l.matchAll(/["']ua["']\s*:\s*(["'])((?:(?!\1).)*)\1/g))
      if (!m[2].startsWith(OURS)) out.push(`per-source label without ${OURS} ${at}`);
    for (const m of l.matchAll(/--user-agent=([^`"'\s]+)/g))
      if (m[1] !== "${UA}") out.push(`browser flag with a literal label ${at}`);
  });
  return out;
}

test("the code files are there to read", () => {
  const rel = FILES.map((f) => path.relative(ROOT, f));
  assert.ok(rel.includes("lib/cdp.mjs") && rel.includes("scripts/poll.mjs") && rel.includes("scripts/discover.mjs"));
  assert.ok(rel.some((f) => f.startsWith(".github/workflows/")), ".github/workflows/ read");
  assert.ok(rel.some((f) => f.endsWith(".py")), "the Python readers are read too");
  assert.ok(rel.length > 100, "more than 100 code files read: " + rel.length);
});

test("the one shared label starts AGSIST/1.0 and is nothing like a browser's", () => {
  assert.match(UA, /^AGSIST\/1\.0 /);
  assert.doesNotMatch(UA, BROWSER);
  assert.doesNotMatch(UA, /Headless|Mozilla|Chrome|Safari|Gecko/i);
});

test("no reader, workflow or worker sends a browser label or one without AGSIST/1.0 (B16; owner, Dec 21, 2026)", () => {
  const hits = FILES.flatMap((f) => labelProblems(fs.readFileSync(f, "utf8"), path.relative(ROOT, f)));
  assert.deepEqual(hits, [], "dishonest or unnamed labels:\n" + hits.join("\n"));
});

test("the browser lane passes the shared label, and no reader imports a label of its own", () => {
  const cdp = fs.readFileSync(path.join(ROOT, "lib/cdp.mjs"), "utf8");
  assert.match(cdp, /`--user-agent=\$\{UA\}`/);
  assert.match(cdp, /import \{ UA \} from "\.\/ua\.mjs";/);
  for (const f of ["scripts/poll.mjs", "scripts/discover.mjs", "scripts/agricharts-probe.mjs", "scripts/dtn-probe.mjs",
                   "scripts/stonehedge-probe.mjs", "scripts/probe.mjs", "scripts/board-sweep.mjs"]) {
    const s = fs.readFileSync(path.join(ROOT, f), "utf8");
    assert.ok(/from "\.\.\/lib\/(ua|cdp)\.mjs"/.test(s), `${f} does not take the shared label`);
  }
  /* The probe that replayed a browser's headers and session token is a stub that asks nothing. It stays
     tracked so the engine's older copy is never overlaid in its place. */
  const mp = fs.readFileSync(path.join(ROOT, "scripts/marketplace-probe.mjs"), "utf8");
  assert.match(mp, /RETIRED 2026-12-22/);
  assert.doesNotMatch(mp, /fetch\(|https?:\/\//, "the retired probe asks something again");
  assert.equal(fs.existsSync(path.join(ROOT, ".github/workflows/marketplace-probe.yml")), false);
});

test("the guard itself catches the strings it is for (planted cases)", () => {
  const planted = [
    'export const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";',
    'const UA = "agsist-bidreader/1.0 (+https://agsist.com; posted bid)";',
    '  headers: { "user-agent": "agsist-bids-probe" },',
    '  "User-Agent": "Mozilla/5.0 (compatible; AGSIST)",',
    'BROWSER_UA = ("Chrome/124.0 Safari/537.36 agsist-bidreader")',
    '    "--user-agent=Mozilla/5.0 AGSIST/1.0",',
    '     "route": "xlsx", "ua": "curl/8.0",',
    'UA = "agsist-bidreader (+https://agsist.com)"',
  ];
  for (const s of planted) assert.ok(labelProblems(s, "planted").length > 0, `not caught: ${s}`);
  for (const s of [
    'export const UA = "AGSIST/1.0 agsist-bidreader (+https://agsist.com; posted bid)";',
    '  headers: { "user-agent": UA, accept: "text/html" },',
    '    `--user-agent=${UA}`,',
    '     "route": "xlsx", "ua": "AGSIST/1.0 (+https://agsist.com)",',
    'UA = "AGSIST/1.0 agsist-bidreader (+https://agsist.com)"',
    "/* the default carried HeadlessChrome and the label changed on Dec 22 */",
  ]) assert.deepEqual(labelProblems(s, "ok"), [], s);
});
