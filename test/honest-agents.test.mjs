/* Every reader names itself AGSIST/1.0 (B16), and none passes for a person's browser.
 *
 * Owner, Dec 21, 2026 (agsist #1162, copied here for bids): no browser user agent anywhere, and a refusal is a no.
 * Reads every code file the jobs run: lib/, scripts/, .github/ (workflows and actions), worker-scheduler/src and the
 * root modules. Tests and fixtures are left out (they hold old strings on purpose, as evidence).
 *
 * Dec 22 (the checker on bids #68): a label split into pieces ("Moz" + "illa/5.0") is joined before it is read; the
 * .html pages (root, scripts and every code folder) and the .json files (manifests, config, the root boards) are
 * read too; and a label carries the site's address only, never a person's (no "@"). Left out: data/ and debug/,
 * which hold what other sites sent us (boards, error samples, captured registry pages), like fixtures.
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

/* Pages and data files: every .html and .json outside what other sites sent us. */
const SENT_TO_US = ["node_modules", ".git", "fixtures", "__pycache__", "test", "data", "debug"];
function walkExt(dir, ext, out) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SENT_TO_US.includes(e.name)) walkExt(p, ext, out); }
    else if (ext.test(e.name)) out.push(p);
  }
  return out;
}
const PAGES = walkExt(ROOT, /\.html?$/, []);
const JSONS = walkExt(ROOT, /\.json$/, []);

/* "Moz" + "illa/5.0", "Moz" "illa/5.0" (Python), ["Moz", "illa/5.0"].join(""), `Moz` + `illa`: the pieces of a
   string joined, so a label built from parts is read as the label it becomes. */
export function joined(text) {
  return String(text).replace(/(["'`])\s*(?:\+|,)?\s*\\?\n?\s*(?:\+|,)?\s*(["'`])/g, (m, a, b) => (a === b ? "" : m));
}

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
    /* a label names the site, never a person: no address in it */
    for (const m of l.matchAll(/(["'`])(AGSIST\/1\.0(?:(?!\1).)*)\1/g))
      if (/@/.test(m[2])) out.push(`label with an e-mail address in it ${where}:${i + 1}`);
  });
  /* a label put together from pieces */
  if (!out.some((p) => p.startsWith("browser label")) && BROWSER.test(joined(text)))
    out.push(`browser label built from pieces ${where}`);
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

test("the pages and data files carry no browser label either (.html and .json)", () => {
  const rel = (f) => path.relative(ROOT, f);
  assert.ok(PAGES.map(rel).includes("index.html"), "the root pages are read");
  assert.ok(JSONS.map(rel).some((f) => f.startsWith("sources/")), "the manifests are read");
  assert.ok(JSONS.length > 1000, "more than 1,000 .json files read: " + JSONS.length);
  const hits = [...PAGES, ...JSONS].flatMap((f) => labelProblems(fs.readFileSync(f, "utf8"), rel(f)));
  assert.deepEqual(hits, [], "browser or unnamed labels in pages or data:\n" + hits.join("\n"));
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

/* No person's mailbox in the code: a commit author, a label or a contact line names the account's noreply
   address or the site, never someone's own inbox (Dec 22: engine.sh defaulted to one). */
const PERSONAL_MAIL = /[A-Za-z0-9._%+-]+@(?:gmail|googlemail|yahoo|ymail|outlook|hotmail|live|msn|icloud|me|mac|aol|proton|protonmail|pm|gmx|mail|yandex|zoho)\.[a-z.]{2,}/i;
test("no personal mailbox in any code file (commit authors, labels, contacts)", () => {
  const hits = FILES.filter((f) => PERSONAL_MAIL.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(ROOT, f));
  assert.deepEqual(hits, [], "personal address in: " + hits.join(", "));
  const eng = fs.readFileSync(path.join(ROOT, ".github/actions/engine/engine.sh"), "utf8");
  assert.match(eng, /GIT_AUTHOR_EMAIL:-dnilgis@users\.noreply\.github\.com\}/);
  /* planted: a made-up mailbox on two webmail domains, put together here so no address sits in this file */
  for (const domain of ["gmail.com", "outlook.com"]) assert.ok(PERSONAL_MAIL.test(["planted", domain].join("@")), domain);
  assert.equal(PERSONAL_MAIL.test("dnilgis@users.noreply.github.com"), false);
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
    'const UA = "Moz" + "illa/5.0 (X11; Linux x86_64)";',
    'UA = ("Moz"\n      "illa/5.0 (compatible)")',
    'const parts = ["Moz", "illa/5.0"]; headers["user-agent"] = parts.join("");',
    'const ua = `Moz` + `illa/5.0`;',
    'const label = "Moz" + "illa/5.0 (X11)";',
    'label = ("Moz"\n      "illa/5.0 (compatible)")',
    'const label = ["Moz", "illa/5.0"].join("");',
    'x = "AGSIST/1.0 (+https://agsist.com; a@b.com)"',
    '<script>fetch(u, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0)" } })</script>',
    '{ "headers": { "user-agent": "Mozilla/5.0 (X11; Linux x86_64)" } }',
    '{ "ua": "Mozilla/5.0" }',
    'UA = "AGSIST/1.0 agsist-bidreader (+https://agsist.com; someone@example.com)"',
    'const UA = "AGSIST/1.0 agsist-bid-scheduler (+https://agsist.com; ops@example.org)";',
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
