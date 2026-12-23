/* AGRICHARTS FROM THE MOBILE BOARD ONLY, AND ROBOTS.TXT FIRST (owner, 2026-12-23).
 *
 * Every AgriCharts (Barchart white-label) board is read from its mobile page,
 * /cash/prices.php, never from the desktop cashgrid under /markets/, which
 * robots.txt disallows on most AgriCharts sites. robots.txt governs every
 * AgriCharts read, kept a day (lib/robots-book.mjs). A location whose mobile
 * page does not carry its bids stays listed with no price.
 *
 *   node --test test/agricharts-mobile.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, mkdirSync, symlinkSync, copyFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RobotsBook, ROBOTS_KEEP_H, ROBOTS_BOOK_FILE } from "../lib/robots-book.mjs";
import { isAgriChartsSource, isAgriChartsMarketsPath, mobileUrlsFor, boardLocations, stripContacts,
         AGRICHARTS_PLATFORMS } from "../lib/agricharts-mobile.mjs";
import { changeCents, fitToContracts, extract, AgriChartsRefused, MAX_FIT_CENTS } from "../lib/adapters/agricharts.mjs";
import { urlsFor } from "../lib/sources.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const fx = (f) => readFileSync(join(ROOT, "fixtures", f), "utf8");
const SOURCES = readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8")));

/* ---------- the sources ---------- */

test("no enabled source reads an AgriCharts /markets/ page, under any address it carries", () => {
  const bad = [];
  for (const s of SOURCES) {
    if (s.enabled === false || !isAgriChartsSource(s)) continue;
    for (const u of [s.url, s.browserPage, ...(s.altUrls ?? []), ...urlsFor(s)])
      if (u && isAgriChartsMarketsPath(u)) bad.push(`${s.id}: ${u}`);
  }
  assert.deepEqual(bad, []);
});

test("no enabled source on an agricharts.com host reads a /markets/ path, whatever its platform", () => {
  const bad = SOURCES.filter((s) => s.enabled !== false)
    .flatMap((s) => [s.url, s.browserPage, ...(s.altUrls ?? [])].filter(Boolean).map((u) => [s.id, u]))
    .filter(([, u]) => { try { const x = new URL(u); return /(^|\.)agricharts\.com$/i.test(x.hostname) && /^\/markets\//i.test(x.pathname); } catch { return false; } });
  assert.deepEqual(bad, []);
});

test("every enabled AgriCharts source is the mobile board, fetched, and keeps its location id", () => {
  for (const s of SOURCES) {
    if (s.enabled === false || !isAgriChartsSource(s)) continue;
    assert.equal(s.platform, "agricharts", s.id);
    assert.equal(new URL(s.url).pathname, "/cash/prices.php", s.id);
    assert.equal(s.browserPage, undefined, `${s.id}: a mobile board is fetched, not loaded in a browser`);
    assert.match(String(s.locationId), /^\d+$/, s.id);
    assert.equal(s.identityAlternative, "agricharts:board-agrees+quotes-agree", s.id);
  }
});

test("the desktop cashgrid platforms carry no enabled source", () => {
  for (const p of ["agricharts-cashgrid", "agricharts-cashgrid-browser"])
    assert.deepEqual(SOURCES.filter((s) => s.enabled !== false && s.platform === p).map((s) => s.id), [], p);
});

test("mobileUrlsFor: a mobile url is its own, a cashgrid url maps to the mobile hosts, never /markets/", () => {
  assert.deepEqual(mobileUrlsFor("https://mobile.balkgrain.com/cash/prices.php"), ["https://mobile.balkgrain.com/cash/prices.php"]);
  assert.deepEqual(mobileUrlsFor("https://ceagrain.agricharts.com/markets/cashgrid.php"),
    ["https://ceagrain.mobile.agricharts.com/cash/prices.php"]);
  assert.deepEqual(mobileUrlsFor("https://www.farmerswin.com/markets/cashgrid.php"),
    ["https://mobile.farmerswin.com/cash/prices.php", "https://farmerswin.mobile.agricharts.com/cash/prices.php"]);
  for (const s of SOURCES.filter((x) => AGRICHARTS_PLATFORMS.includes(x.platform)))
    for (const u of mobileUrlsFor(s.url)) assert.equal(isAgriChartsMarketsPath(u), false, u);
});

/* ---------- robots.txt ---------- */

const TXT = { ok: true, status: 200 };
const fakeNet = (bodies) => {
  const asked = [];
  const f = async (u) => { asked.push(u); const b = bodies[u]; return b == null ? { ok: false, status: 404, text: async () => "" }
    : typeof b === "number" ? { ok: false, status: b, text: async () => "" } : { ...TXT, text: async () => b }; };
  f.asked = asked;
  return f;
};

test("robots.txt: a disallowed path is not read, an allowed one is, and the host is asked once", async () => {
  const net = fakeNet({ "https://x.mobile.agricharts.com/robots.txt": "User-agent: *\nDisallow: /markets/\n" });
  const book = new RobotsBook({ fetchImpl: net });
  assert.equal((await book.verdict("https://x.mobile.agricharts.com/cash/prices.php")).ok, true);
  const no = await book.verdict("https://x.mobile.agricharts.com/markets/cashgrid.php");
  assert.equal(no.ok, false);
  assert.match(no.why, /robots\.txt disallows \/markets\/cashgrid\.php/);
  assert.deepEqual(net.asked, ["https://x.mobile.agricharts.com/robots.txt"]);
  assert.equal(book.asked, 1);
});

test("robots.txt: our own group wins, and Disallow: / for us shuts the mobile board too", async () => {
  const net = fakeNet({ "https://y.mobile.agricharts.com/robots.txt": "User-agent: *\nAllow: /\n\nUser-agent: agsist-bidreader\nDisallow: /\n" });
  const v = await new RobotsBook({ fetchImpl: net }).verdict("https://y.mobile.agricharts.com/cash/prices.php");
  assert.equal(v.ok, false);
});

test("robots.txt: a 5xx or no answer shuts the host for the pass and is not kept; a 404 allows and is kept", async () => {
  const net = fakeNet({ "https://a.example/robots.txt": 503 });
  const book = new RobotsBook({ fetchImpl: net });
  assert.equal((await book.verdict("https://a.example/cash/prices.php")).ok, false);
  assert.equal(book.hosts.size, 0, "an unreadable robots.txt is never kept");
  const b2 = new RobotsBook({ fetchImpl: fakeNet({}) });
  assert.equal((await b2.verdict("https://b.example/cash/prices.php")).ok, true);
  assert.equal(b2.hosts.size, 1);
});

test("robots.txt is kept a day between passes, then asked again", async () => {
  let now = Date.parse("2026-12-23T15:00:00Z");
  const body = "User-agent: *\nDisallow: /markets/\nDisallow: /cash/\n";
  const net = fakeNet({ "https://z.mobile.agricharts.com/robots.txt": body });
  const first = new RobotsBook({ fetchImpl: net, now: () => now });
  assert.equal((await first.verdict("https://z.mobile.agricharts.com/cash/prices.php")).ok, false);
  const saved = JSON.parse(JSON.stringify(first));
  assert.deepEqual(saved.hosts["https://z.mobile.agricharts.com"].rules,
    [{ allow: false, value: "/markets/" }, { allow: false, value: "/cash/" }]);
  /* next pass, 23 hours on: the kept answer is used, nothing is asked */
  now += 23 * 3600_000;
  const second = new RobotsBook({ saved, fetchImpl: net, now: () => now });
  assert.equal((await second.verdict("https://z.mobile.agricharts.com/cash/prices.php")).ok, false);
  assert.equal(net.asked.length, 1);
  /* a day and more: asked again */
  now += 2 * 3600_000;
  const third = new RobotsBook({ saved, fetchImpl: net, now: () => now });
  await third.verdict("https://z.mobile.agricharts.com/cash/prices.php");
  assert.equal(net.asked.length, 2);
  assert.equal(ROBOTS_KEEP_H, 24);
});

/* ---------- the futures change on the board ---------- */

test("changeCents reads the board's eighths and nothing else", () => {
  assert.equal(changeCents("-2-0"), -2);
  assert.equal(changeCents("-0-6"), -0.75);
  assert.equal(changeCents("+1-4"), 1.5);
  assert.equal(changeCents("3-2"), 3.25);
  for (const x of ["", null, "unch", "-2.0", "1-8", "abc"]) assert.equal(changeCents(x), null, String(x));
});

/* A board read an hour after agsist's hourly snapshot: the snapshot is 8c off
   the market the board priced on, the settlement plus the board's own change
   is not. */
const ZC = (lastCents, settle) => ({ symbol: "ZCZ26", root: "ZC", grain: "Corn", priced: true, lastCents,
                                      settlements: { "2026-12-21": settle }, source: "agsist" });
const row = (implied, chg) => ({ commodity: "Corn", impliedFuturesCents: implied, futuresChange: chg, location: "X" });

test("the fit: a stale snapshot misses, settlement plus the printed change fits", () => {
  const r = row(450, "+2-0");                        // 448 settle, +2 on the day
  const stale = [ZC(442, 448)];                      // the snapshot an hour back
  assert.equal(fitToContracts([r], stale).misses.length, 1, "without the change the old check misses");
  const f = fitToContracts([r], stale, MAX_FIT_CENTS, { changeOf: (x) => changeCents(x.futuresChange) });
  assert.equal(f.ok, true);
  assert.equal(f.misses.length, 0);
});

test("the fit: a misread still misses on both routes", () => {
  const f = (r) => fitToContracts([r], [ZC(450, 448)], MAX_FIT_CENTS, { changeOf: (x) => changeCents(x.futuresChange) });
  /* basis read in dollars as cents: about ten cents out */
  assert.equal(f(row(462, "+2-0")).misses.length, 1);
  /* no printed change: only the snapshot counts */
  assert.equal(f(row(440, null)).misses.length, 1);
  assert.equal(f(row(449, null)).misses.length, 0);
});

/* ---------- the saved mobile pages ---------- */

test("stripContacts drops e-mail addresses, phone numbers, mailto and tel links, and scripts", () => {
  const h = `<p>Call Jo at (555) 123-4567 or 555.987.6543, <a href="mailto:jo@coop.example">Jo</a>,
    <a href="tel:+15551234567">call</a> jo@coop.example</p><script>var x=1</script><table class="cashprices"></table>`;
  const out = stripContacts(h);
  assert.doesNotMatch(out, /@|555|mailto|tel:|<script/);
  assert.match(out, /<table class="cashprices">/);
});

test("boardLocations names the locations a mobile page carries bids for", () => {
  const r = boardLocations(fx("agricharts-cornerstone-ag.html"));
  assert.equal(r.ok, true);
  assert.ok(r.locations.size >= 1);
  for (const [id, l] of r.locations) { assert.match(id, /^\d+$/); assert.ok(l.rows > 0); }
  assert.equal(boardLocations("<html>500</html>").ok, false);
});

/* ---------- the poller, run ---------- */

function runPoll(T, env = {}) {
  return new Promise((res) => {
    const c = spawn(process.execPath, ["scripts/poll.mjs"], { cwd: T, env: { ...process.env, READ_ALL: "1", ...env } });
    let out = "";
    c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { out += d; });
    const t = setTimeout(() => c.kill("SIGKILL"), 150000);
    c.on("close", (code) => { clearTimeout(t); res({ code, out }); });
  });
}
function scratch(manifests, name) {
  const T = mkdtempSync(join(tmpdir(), `${name}-`));
  for (const d of ["scripts", "sources", "data"]) mkdirSync(join(T, d));
  copyFileSync(join(ROOT, "scripts/poll.mjs"), join(T, "scripts/poll.mjs"));
  symlinkSync(join(ROOT, "lib"), join(T, "lib"));
  if (existsSync(join(ROOT, "package.json"))) copyFileSync(join(ROOT, "package.json"), join(T, "package.json"));
  for (const m of manifests) writeFileSync(join(T, "sources", `${m.id}.json`), JSON.stringify(m, null, 2));
  return T;
}
const listen = (srv) => new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));

test("the poller asks robots.txt before an AgriCharts board, skips a disallowed one, and keeps the answer a day",
  { timeout: 600000 }, async () => {
  const asked = [];
  let robots = "User-agent: *\nDisallow: /cash/\n";
  const srv = createServer((req, res) => {
    asked.push(req.url);
    if (req.url === "/robots.txt") { res.writeHead(200, { "content-type": "text/plain" }); res.end(robots); return; }
    res.writeHead(200, { "content-type": "text/html" }); res.end(fx("agricharts-cornerstone-ag.html"));
  });
  const port = await listen(srv);
  const base = JSON.parse(readFileSync(join(ROOT, "sources", readdirSync(join(ROOT, "sources"))
    .find((f) => JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8")).platform === "agricharts"
              && JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8")).enabled !== false)), "utf8"));
  const m = { ...base, id: "robotstest-one", url: `http://127.0.0.1:${port}/cash/prices.php` };
  delete m.altUrls;
  const T = scratch([m], "robots-agri");
  try {
    const p1 = await runPoll(T);
    assert.deepEqual(asked, ["/robots.txt"], `robots.txt said no, so the board was not asked: ${p1.out.slice(-800)}`);
    const row = JSON.parse(readFileSync(join(T, "data/index.json"), "utf8")).sources.find((x) => x.id === m.id);
    assert.match(JSON.stringify(row), /robots\.txt disallows \/cash\/prices\.php/);
    const kept = JSON.parse(readFileSync(join(T, ROBOTS_BOOK_FILE), "utf8"));
    assert.deepEqual(kept.hosts[`http://127.0.0.1:${port}`].rules, [{ allow: false, value: "/cash/" }]);
    /* the next pass uses the kept answer: robots.txt is not asked again within the day */
    robots = "User-agent: *\nAllow: /\n";
    await runPoll(T);
    assert.deepEqual(asked, ["/robots.txt"], "kept for a day: neither robots.txt nor the board was asked");
    /* a day on (the kept answer aged), robots.txt now allows, and the board is asked */
    const aged = JSON.parse(readFileSync(join(T, ROBOTS_BOOK_FILE), "utf8"));
    for (const e of Object.values(aged.hosts)) e.at = new Date(Date.now() - 25 * 3600_000).toISOString();
    writeFileSync(join(T, ROBOTS_BOOK_FILE), JSON.stringify(aged));
    await runPoll(T);
    assert.deepEqual(asked, ["/robots.txt", "/robots.txt", "/cash/prices.php"]);
  } finally { srv.close(); }
});

test("the poller never asks a /markets/ page of an AgriCharts source, whatever its manifest says",
  { timeout: 600000 }, async () => {
  const asked = [];
  const srv = createServer((req, res) => { asked.push(req.url); res.writeHead(200); res.end(fx("agricharts-cashgrid-tettensgrain.html")); });
  const port = await listen(srv);
  const base = JSON.parse(readFileSync(join(ROOT, "sources/acoop2-assumptionfacility.json"), "utf8"));
  const m = { ...base, id: "marketstest-one", platform: "agricharts-cashgrid", enabled: true,
              url: `http://127.0.0.1:${port}/markets/cashgrid.php` };
  for (const k of ["keepListed", "altUrls", "browserPage"]) delete m[k];
  const T = scratch([m], "markets-agri");
  try {
    const p = await runPoll(T);
    assert.deepEqual(asked, [], p.out.slice(-800));
  } finally { srv.close(); }
});
