/* THE QUOTE PAGES AND THE PASTE GET THE FETCH FLOOR TOO, AND A BOARD THE CLOCK RAN OUT ON SAYS SO -- 2026-12-29.
 *
 * Follow-up to the fetch floor (lib/deadline.mjs FETCH_FLOOR_MS, test/fetch-floor.test.mjs). The real case is the
 * pass stamped 2026-12-28T19:50:39Z in data/index.json: the pass budget was spent (both lanes idle at +359s), boards
 * were asked with 1 to 188ms left and recorded broken. The shared quote pages (sharedFor in scripts/poll.mjs) and
 * the paste fetch were asked on the same clock with no floor at all, so a quote page cut short late in a pass left
 * the boards that need it refusing (or, on the cashgrid adapter, broken) for a quote nobody had time to read.
 *
 * A board the pass budget ran out on before it was reached (skippedForTime) stays carried WITHOUT a notAsked
 * mark: agsist cron health (bid_boards.py reading()) reads a notAsked row as carried, not stale, until the
 * withdrawal line, and a pass that runs out of time is to stay loud there (stale after one missed slot).
 *
 * End to end here: the real poll against a local host that answers slowly. Every page is synthetic or a committed
 * fixture; no outside host is asked (the quote pages are under the floor by construction, see below).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, symlinkSync, copyFileSync, existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { FETCH_FLOOR_MS } from "../lib/deadline.mjs";
import { quoteCutForTime } from "../lib/quotes.mjs";
import { SHARED_PAGES } from "../lib/adapters/index.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function runPoll(T, env) {
  return new Promise((res) => {
    const c = spawn(process.execPath, ["scripts/poll.mjs"], { cwd: T, env: { ...process.env, READ_ALL: "1", ...env } });
    let out = "";
    c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { out += d; });
    const t = setTimeout(() => c.kill("SIGKILL"), 100000);
    c.on("close", (code) => { clearTimeout(t); res({ code, out }); });
  });
}

function tree(prefix) {
  const T = mkdtempSync(join(tmpdir(), prefix));
  for (const d of ["scripts", "sources", "data"]) mkdirSync(join(T, d));
  copyFileSync(join(ROOT, "scripts/poll.mjs"), join(T, "scripts/poll.mjs"));
  symlinkSync(join(ROOT, "lib"), join(T, "lib"));
  if (existsSync(join(ROOT, "package.json"))) copyFileSync(join(ROOT, "package.json"), join(T, "package.json"));
  return T;
}

/* Read fine two hours ago with one failure on its streak: the fields a carry must leave alone. */
const was = () => new Date(Date.now() - 2 * 3600_000).toISOString();   /* relative, never a pinned day */
const prevRow = (id, platform, url, at) => ({ id, platform, url, status: "ok", health: "live",
  checkedAt: at, pricedAt: at, attemptedAt: at, fails: 1, rows: 4 });

test("quoteCutForTime: a first-provider page not asked for time is a cut; a later provider's, or a real failure, is not", () => {
  const spec = SHARED_PAGES.agricharts;
  const [first, second] = spec.providers.map((p) => p.source);
  const marker = "not asked this pass";
  const cut = `${first}: https://example.invalid/q -> not asked this pass: 23ms of the pass budget were left, under the ${FETCH_FLOOR_MS}ms floor a fetch is given`;
  assert.equal(quoteCutForTime(spec, [cut], marker), true);
  /* The 19:50:39Z failure shape, a page asked and timed out: a real failure, never a reason to carry. */
  assert.equal(quoteCutForTime(spec, [`${first}: https://example.invalid/q -> no answer within 23ms`], marker), false);
  assert.equal(quoteCutForTime(spec, [`${second}: https://example.invalid/p -> not asked this pass: 5ms`], marker), false,
    "the boards publish on the first provider alone when only a later one was cut");
  assert.equal(quoteCutForTime(spec, [], marker), false);
  assert.equal(quoteCutForTime({ urls: ["u"] }, [`u -> not asked this pass: 0ms`], marker), true, "a spec with no providers");
});

test("poll.mjs: the quote pages and the paste are not asked under the fetch floor", () => {
  const src = readFileSync(join(ROOT, "scripts/poll.mjs"), "utf8");
  const shared = src.slice(src.indexOf("function sharedFor("), src.indexOf("function getPaste("));
  assert.match(shared, /budgetLeftMs\(\) < FETCH_FLOOR_MS/, "sharedFor checks the floor before asking");
  assert.match(shared, /attemptMark\(fetchDeadline\(\), 1\)/, "and again on the mark");
  assert.match(shared, /hostGate\.run\(\[u\], \(\) => fetchWithin\(u, [^;]*quoteMark\(\)\)/, "taken inside the host gate, after its wait");
  const paste = src.slice(src.indexOf("function getPaste("), src.indexOf("/* ---------- read each source"));
  assert.match(paste, /budgetLeftMs\(\) < FETCH_FLOOR_MS/, "getPaste checks the floor before asking");
  assert.doesNotMatch(paste, /fetchWithin\([^)]*fetchDeadline\(\)\)/, "the paste is asked on the floored mark, not the raw deadline");
});

test("poll.mjs end to end: a board whose quote pages were not asked for time is carried as not reached, not broken",
  { timeout: 150000 }, async () => {
  const seen = [];
  const page = readFileSync(join(ROOT, "fixtures/agricharts-cashgrid-agmarkllc.html"), "utf8");
  /* Answers after 2.5 seconds on a five-second pass. The board is asked with at least the floor left (startup
     takes well under two seconds), and when it answers under 2.5 seconds are left, so the quote pages, asked
     after the board, are under the three-second floor whatever the startup cost: no outside host is asked. */
  const srv = http.createServer((req, res) => {
    seen.push(req.url);
    setTimeout(() => { res.writeHead(200, { "content-type": "text/html" }); res.end(page); }, 2_500).unref();
  });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  const T = tree("quote-floor-");
  try {
    const base = JSON.parse(readFileSync(join(ROOT, "sources/agmarkllc-claycenter.json"), "utf8"));
    const id = "quotefloor-cashgrid";
    const url = `http://127.0.0.1:${port}/markets/cashgrid.php`;
    const { retired: _r, ...live } = base;
    writeFileSync(join(T, "sources", `${id}.json`), JSON.stringify({ ...live, id, url, enabled: true, inMerge: true }, null, 2));
    const at = was();
    writeFileSync(join(T, "data/index.json"), JSON.stringify({ sources: [prevRow(id, base.platform, url, at)], hosts: {} }));
    const p = await runPoll(T, { PASS_BUDGET_MS: "5000", FETCH_CONCURRENCY: "1", READ_CONCURRENCY: "1" });
    const log = p.out.slice(-3000);
    assert.equal(seen.length, 1, `the board itself was asked once\n${log}`);
    const r = JSON.parse(readFileSync(join(T, "data/index.json"), "utf8")).sources.find((x) => x.id === id);
    assert.ok(r, `the board stays listed\n${log}`);
    assert.equal(r.notAsked, "not reached", `carried as not reached\n${log}`);
    assert.equal(r.status, "ok", "its status is carried, not broken or refused");
    assert.equal(r.fails, 1, "its streak does not move");
    assert.equal(r.attemptedAt, at, "its attempt stamp is the last one");
    assert.equal(r.checkedAt, at, "and it was not checked");
    assert.equal(r.error, undefined, "no error is recorded against the operator");
    assert.ok(!existsSync(join(T, "data", `${id}.json`)), "nothing was published unchecked");
    assert.match(p.out, /quote pages not asked/, log);
    assert.match(p.out, new RegExp(`under the ${FETCH_FLOOR_MS}ms floor a fetch is given`), log);
    assert.doesNotMatch(p.out, /no answer within \d+ms/, `no quote page was asked on the clock\n${log}`);
  } finally {
    srv.close();
    rmSync(T, { recursive: true, force: true });
  }
});

test("poll.mjs end to end: a board the pass budget ran out on is carried unmarked (no notAsked), so health reads it stale",
  { timeout: 150000 }, async () => {
  const seen = [];
  const srv = http.createServer((req, res) => { seen.push(req.url); res.writeHead(500); res.end(); });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  const T = tree("budget-spent-");
  try {
    const base = JSON.parse(readFileSync(join(ROOT, "sources/adellcoop-adell.json"), "utf8"));
    const ids = ["spentlike-a", "spentlike-b"];
    const at = was();
    for (const id of ids)
      writeFileSync(join(T, "sources", `${id}.json`), JSON.stringify({ ...base, id, url: `http://127.0.0.1:${port}/${id}/` }, null, 2));
    writeFileSync(join(T, "data/index.json"), JSON.stringify({ sources: ids.map((id) =>
      prevRow(id, base.platform, `http://127.0.0.1:${port}/${id}/`, at)), hosts: {} }));
    /* A one-millisecond pass: the budget is spent before the first board is reached (skippedForTime). */
    const p = await runPoll(T, { PASS_BUDGET_MS: "1", FETCH_CONCURRENCY: "1", READ_CONCURRENCY: "1" });
    const log = p.out.slice(-3000);
    assert.equal(seen.length, 0, `nothing was asked\n${log}`);
    assert.match(p.out, /pass budget spent/, log);
    const idx = JSON.parse(readFileSync(join(T, "data/index.json"), "utf8"));
    for (const id of ids) {
      const r = idx.sources.find((x) => x.id === id);
      assert.ok(r, `${id} stays listed\n${log}`);
      assert.equal(r.carried, true, id);
      assert.equal(r.notAsked, undefined, `${id}: no notAsked mark, so cron health counts it stale after a missed slot\n${log}`);
      assert.equal(r.status, "ok", `${id}: status kept`);
      assert.equal(r.health, "live", `${id}: health kept`);
      assert.equal(r.fails, 1, `${id}: streak kept`);
      assert.equal(r.attemptedAt, at, `${id}: attemptedAt kept`);
      assert.equal(r.checkedAt, at, `${id}: checkedAt kept`);
    }
  } finally {
    srv.close();
    rmSync(T, { recursive: true, force: true });
  }
});
