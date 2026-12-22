/* The checker's cases on bids #68 (Dec 22, 2026), each built the way the checker built it: the real
 * scripts/poll.mjs run against a server on this machine.
 *
 *   A  a board never asked (its host said 429 earlier in the pass) is not a refusal and never moves toward off
 *   B  the hold is the answer's own Retry-After, and the unasked boards get no stamp of their own
 *   C  a 401, 403 or 429 in the browser lane is a refusal: counted, held, and a 429 holds the host
 *   D  a board not asked (held, turned off, paced, not reached) keeps its last row, labelled, never "skipped"
 *   E  refusals never turn a pass red; only our code breaking does
 *
 *   node --test test/honest-readers-e2e.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, symlinkSync, copyFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { findBrowser } from "../lib/cdp.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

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
const indexOf = (T) => JSON.parse(readFileSync(join(T, "data/index.json"), "utf8"));
const rowOf = (T, id) => indexOf(T).sources.find((x) => x.id === id);
/* every hold of the last pass runs out, as it would by the next slot */
function unholdAll(T) {
  const idx = indexOf(T);
  for (const r of idx.sources) if (r.holdUntil) r.holdUntil = new Date(Date.now() - 60_000).toISOString();
  writeFileSync(join(T, "data/index.json"), JSON.stringify(idx));
}
/* on every address of this machine , so 127.0.0.2 and localhost are other hosts to the reader */
const listen = (srv) => new Promise((r) => srv.listen(0, "0.0.0.0", () => r(srv.address().port)));
const adell = () => {
  const m = JSON.parse(readFileSync(join(ROOT, "sources/adellcoop-adell.json"), "utf8"));
  delete m.altUrls;
  return m;
};

test("A and B: boards never asked because their host said 429 are not refusals, get no stamp, and are never turned off",
  { timeout: 600000 }, async () => {
  const asked = new Map();
  const srv = createServer((req, res) => {
    asked.set(req.url, (asked.get(req.url) ?? 0) + 1);
    res.writeHead(429, { "content-type": "text/html", "retry-after": "120" });
    res.end("<html><body>Too many requests</body></html>");
  });
  const port = await listen(srv);
  const base = adell();
  const boards = ["a", "b", "c", "d"].map((k) => ({ ...base, id: `adellcoop-${k}`, url: `http://127.0.0.1:${port}/board-${k}` }));
  const T = scratch(boards, "host-429");
  try {
    for (let pass = 1; pass <= 3; pass++) {
      const before = Date.now();
      const p = await runPoll(T);
      assert.equal([...asked.values()].reduce((a, b) => a + b, 0), pass, `one ask a pass on a host that says 429: ${p.out.slice(-1200)}`);
      for (const b of boards) {
        const r = rowOf(T, b.id);
        const n = asked.get(`/board-${b.id.slice(-1)}`) ?? 0;
        assert.ok(r, `${b.id} is in the index`);
        /* A: the count is the asks that got a 429, nothing more */
        assert.equal(r.refusedRuns ?? 0, n, `${b.id}: asked ${n} time(s), counted ${r.refusedRuns ?? 0} (pass ${pass})`);
        if (n === 0) {
          assert.equal(r.offSince, undefined, `${b.id} was turned off having never been asked`);
          assert.equal(r.holdUntil, undefined, `${b.id} was never asked and carries a hold stamp`);
          assert.equal(r.holdHost, undefined);
        }
      }
      /* B: the board that was asked this pass is held for its answer's Retry-After (120s, floored at the
         10 minutes a pass takes), not for the 3-hour default */
      const askedNow = boards.find((b) => rowOf(T, b.id).attemptedAt && Date.parse(rowOf(T, b.id).attemptedAt) >= before - 1000);
      assert.ok(askedNow, "one board was asked this pass");
      const held = Date.parse(rowOf(T, askedNow.id).holdUntil) - Date.now();
      assert.ok(held > 8 * 60_000 && held < 11 * 60_000, `held ${Math.round(held / 60_000)} min, Retry-After said 2`);
      assert.equal(rowOf(T, askedNow.id).holdHost, "127.0.0.1");
      unholdAll(T);
    }
    /* off only where three asks in a row really were refused */
    for (const b of boards)
      if (rowOf(T, b.id).offSince) assert.equal(asked.get(`/board-${b.id.slice(-1)}`), 3, `${b.id} is off`);
  } finally { srv.close(); }
});

test("D: a board that is not asked keeps its last row, price and read time, labelled; it is never painted skipped",
  { timeout: 300000 }, async () => {
  const asked = [];
  const srv = createServer((req, res) => { asked.push(req.url); res.writeHead(500); res.end("down"); });
  const port = await listen(srv);
  const base = adell();
  const held = { ...base, id: "adellcoop-held", url: `http://127.0.0.1:${port}/held` };
  const off = { ...base, id: "adellcoop-off", url: `http://127.0.0.1:${port}/off` };
  const T = scratch([held, off], "carry");
  const read = new Date(Date.now() - 3600_000).toISOString();
  const live = (m) => ({ id: m.id, operator: m.operator, location: m.location, platform: m.platform, url: m.url,
                         health: "live", status: "ok", fails: 0, rows: 4, attemptedAt: read, checkedAt: read, pricedAt: read });
  writeFileSync(join(T, "data/index.json"), JSON.stringify({ sources: [
    { ...live(held), holdUntil: new Date(Date.now() + 3600_000).toISOString() },
    { ...live(off), refusedRuns: 3, offSince: "2026-12-20", offWhy: "turned off 2026-12-20: it refused us 3 runs in a row (HTTP 403)." },
  ] }));
  try {
    const p = await runPoll(T);
    assert.deepEqual(asked, [], "neither board was asked");
    for (const [m, why] of [[held, "held"], [off, "turned off"]]) {
      const r = rowOf(T, m.id);
      assert.equal(r.status, "ok", `${m.id}: ${p.out.slice(-1200)}`);
      assert.equal(r.health, "live");
      assert.equal(r.notAsked, why);
      assert.equal(r.checkedAt, read, "labelled with the read time it really had");
      assert.equal(r.pricedAt, read);
      assert.equal(r.rows, 4);
    }
    assert.equal(rowOf(T, off.id).offSince, "2026-12-20", "the off note rides on the carried row");
    assert.equal(indexOf(T).counts.skipped ?? 0, 0, "nothing painted skipped");
    /* a refusal-free pass with nothing asked is a warning, never red */
    assert.equal(p.code, 0);
  } finally { srv.close(); }
});

test("E: five boards that all refuse (403 and 429) is a warning and exit 0; refusals never turn a pass red",
  { timeout: 300000 }, async () => {
  let n = 0;
  const srv = createServer((req, res) => {
    const s = n++ % 2 ? 403 : 401;
    res.writeHead(s, { "content-type": "text/html" }); res.end("<html><body>No</body></html>");
  });
  const port = await listen(srv);
  const base = adell();
  /* five hosts (127.0.0.x), so no 429 hold keeps any of them from being asked */
  const five = [1, 2, 3, 4, 5].map((k) => ({ ...base, id: `adellcoop-no${k}`, url: `http://127.0.0.${k}:${port}/board` }));
  try {
    const p = await runPoll(scratch(five, "all-refuse"));
    assert.equal(n, 5, `all five asked: ${p.out.slice(-1200)}`);
    assert.equal(p.code, 0, p.out.slice(-1500));
    assert.doesNotMatch(p.out, /FAILED:/);
    assert.match(p.out, /::warning title=no board read this pass::.*5 scheduled board\(s\) asked, 5 of them refused us/);
  } finally { srv.close(); }
});

let browser = null;
try { browser = findBrowser(); } catch { browser = null; }

test("C: a browser read that gets 403 on the page, or 429 on the board, is a refusal: counted, held, and the 429 holds the host",
  { skip: browser ? false : "no browser on this machine", timeout: 300000 }, async () => {
  const seen = [];
  const srv = createServer((req, res) => {
    seen.push(req.url);
    if (req.url.startsWith("/page-403")) { res.writeHead(403, { "content-type": "text/html" }); return res.end("<html><body>Forbidden</body></html>"); }
    if (req.url.startsWith("/page-ok")) {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(`<!doctype html><html><body><script>fetch("/api/bids").catch(() => {});</script></body></html>`);
    }
    if (req.url.startsWith("/api/bids")) { res.writeHead(429, { "content-type": "application/json", "retry-after": "1800" }); return res.end("{}"); }
    res.writeHead(404); res.end();
  });
  const port = await listen(srv);
  const bushel = JSON.parse(readFileSync(join(ROOT, "sources/chsdakotaplainsag-clairecity.json"), "utf8"));
  /* the page's own document refuses (on localhost, so the second board's 429 hold is another host) */
  const a = { ...bushel, id: "bushel-page403", browserPage: `http://localhost:${port}/page-403`, url: `http://localhost:${port}/api/other` };
  /* the page loads, and the board it asks for answers 429 with a Retry-After */
  const b = { ...bushel, id: "bushel-api429", browserPage: `http://127.0.0.1:${port}/page-ok`, url: `http://127.0.0.1:${port}/api/bids` };
  const T = scratch([a, b], "browser-refusal");
  try {
    const p = await runPoll(T);
    const ra = rowOf(T, a.id), rb = rowOf(T, b.id);
    assert.ok(ra && rb, p.out.slice(-1500));
    assert.match(ra.error, /HTTP 403/, p.out.slice(-1500));
    assert.equal(ra.refusedRuns, 1, "a 403 on the page is a refusal");
    assert.ok(Date.parse(ra.holdUntil) - Date.now() > 2.5 * 3600_000, `held: ${ra.holdUntil}`);
    assert.equal(ra.holdHost, undefined, "a 403 holds the page, not the host");
    assert.match(rb.error, /HTTP 429/, p.out.slice(-1500));
    assert.equal(rb.refusedRuns, 1, "a 429 on the board is a refusal");
    const h = Date.parse(rb.holdUntil) - Date.now();
    assert.ok(h > 25 * 60_000 && h < 31 * 60_000, `held for its Retry-After (30 min): ${Math.round(h / 60_000)} min`);
    assert.equal(rb.holdHost, "127.0.0.1", "a 429 holds the host");
    assert.equal(p.code, 0, "refusals are not red");

    /* a browser outcome that brought no board back does not clear the count */
    const idx = indexOf(T);
    for (const r of idx.sources) delete r.holdUntil, delete r.holdHost;
    writeFileSync(join(T, "data/index.json"), JSON.stringify(idx));
    const c = { ...a, browserPage: `http://localhost:${port}/nothing-here` };   /* 404 page: not a refusal, not a board */
    writeFileSync(join(T, "sources", `${a.id}.json`), JSON.stringify(c, null, 2));
    await runPoll(T);
    assert.equal(rowOf(T, a.id).refusedRuns, 1, "a failed read that is not a refusal carries the count, it does not clear it");
  } finally { srv.close(); }
});

test("C: captureRendered and captureFetched end on a 401, 403 or 429 with the status and Retry-After, not a timeout",
  { skip: browser ? false : "no browser on this machine", timeout: 180000 }, async () => {
  const { captureRendered, captureFetched, HttpRefusal } = await import("../lib/cdp.mjs");
  const srv = createServer((req, res) => {
    if (req.url.startsWith("/rendered-401")) { res.writeHead(401, { "content-type": "text/html" }); return res.end("<html><body>Sign in</body></html>"); }
    if (req.url.startsWith("/fetched-page")) {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(`<!doctype html><html><body><script>fetch("/api/v1/bids").catch(() => {});</script></body></html>`);
    }
    if (req.url.startsWith("/api/v1/")) { res.writeHead(429, { "content-type": "application/json", "retry-after": "600" }); return res.end("{}"); }
    res.writeHead(404); res.end();
  });
  const port = await listen(srv);
  try {
    const t0 = Date.now();
    await assert.rejects(captureRendered({ pageUrl: `http://127.0.0.1:${port}/rendered-401`, target: `http://127.0.0.1:${port}/component/bids`,
      browser, timeoutMs: 30000 }), (e) => e instanceof HttpRefusal && e.status === 401);
    const t1 = Date.now();
    await assert.rejects(captureFetched({ pageUrl: `http://127.0.0.1:${port}/fetched-page`, target: `http://127.0.0.1:${port}/api/v1/bids`,
      browser, timeoutMs: 30000 }), (e) => e instanceof HttpRefusal && e.status === 429 && e.retryAfter === "600");
    assert.ok(t1 - t0 < 20000 && Date.now() - t1 < 20000, "a refusal ends the read; it does not wait out the clock");
  } finally { srv.close(); }
});

/* ---- the checker's second round (Dec 22): iframes, redirects ---- */

test("1: a 403 in an iframe (same host or another) is not the site saying no: capture and captureFetched still read the board",
  { skip: browser ? false : "no browser on this machine", timeout: 180000 }, async () => {
  const { capture, captureFetched } = await import("../lib/cdp.mjs");
  const srv = createServer((req, res) => {
    if (req.url.startsWith("/ad")) { res.writeHead(403, { "content-type": "text/html" }); return res.end("<html><body>Forbidden</body></html>"); }
    if (req.url.startsWith("/api/v1/bids")) { res.writeHead(200, { "content-type": "application/json" }); return res.end('{"bids":[1,2,3]}'); }
    if (req.url.startsWith("/page")) {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(`<!doctype html><html><body>
        <iframe src="/ad/same-host"></iframe><iframe src="http://localhost:${port}/ad/other-host"></iframe>
        <script>setTimeout(() => fetch("/api/v1/bids").catch(() => {}), 300);</script></body></html>`);
    }
    res.writeHead(404); res.end();
  });
  const port = await listen(srv);
  try {
    const got = await capture({ pageUrl: `http://127.0.0.1:${port}/page`, target: `http://127.0.0.1:${port}/api/v1/bids`, browser, timeoutMs: 30000 });
    assert.equal(got.body, '{"bids":[1,2,3]}');
    const f = await captureFetched({ pageUrl: `http://127.0.0.1:${port}/page`, target: `http://127.0.0.1:${port}/api/v1/bids`, browser, timeoutMs: 30000 });
    assert.equal(f.body, '{"bids":[1,2,3]}');
  } finally { srv.close(); }
});

test("1: poll.mjs: a board page with a 403 iframe gets no refusal count", { skip: browser ? false : "no browser on this machine", timeout: 300000 },
  async () => {
  const srv = createServer((req, res) => {
    if (req.url.startsWith("/ad")) { res.writeHead(403, { "content-type": "text/html" }); return res.end("<html><body>Forbidden</body></html>"); }
    if (req.url.startsWith("/api/bids")) { res.writeHead(200, { "content-type": "application/json" }); return res.end('{"not":"a board"}'); }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html><html><body><iframe src="/ad/x"></iframe><iframe src="http://localhost:${port}/ad/y"></iframe>
      <script>setTimeout(() => fetch("/api/bids").catch(() => {}), 300);</script></body></html>`);
  });
  const port = await listen(srv);
  const bushel = JSON.parse(readFileSync(join(ROOT, "sources/chsdakotaplainsag-clairecity.json"), "utf8"));
  const m = { ...bushel, id: "bushel-iframe", browserPage: `http://127.0.0.1:${port}/page`, url: `http://127.0.0.1:${port}/api/bids` };
  const T = scratch([m], "iframe-403");
  try {
    const p = await runPoll(T);
    const r = rowOf(T, m.id);
    assert.ok(r, p.out.slice(-1500));
    assert.doesNotMatch(r.error ?? "", /HTTP 403|refused: /, p.out.slice(-1500));
    assert.equal(r.refusedRuns, undefined, "an iframe's 403 counted as the board refusing");
    assert.equal(r.holdUntil, undefined);
  } finally { srv.close(); }
});

test("2: a redirect to another host that is refused there is a refusal for that board, and a 429 holds the final host (browser and fetch)",
  { skip: browser ? false : "no browser on this machine", timeout: 300000 }, async () => {
  const srv = createServer((req, res) => {
    if (req.url.startsWith("/go-403")) { res.writeHead(302, { location: `http://localhost:${port}/page-403` }); return res.end(); }
    if (req.url.startsWith("/go-429")) { res.writeHead(302, { location: `http://localhost:${port}/board-429` }); return res.end(); }
    if (req.url.startsWith("/page-403")) { res.writeHead(403, { "content-type": "text/html" }); return res.end("<html><body>Forbidden</body></html>"); }
    if (req.url.startsWith("/board-429")) { res.writeHead(429, { "content-type": "text/html", "retry-after": "1200" }); return res.end("<html><body>Slow down</body></html>"); }
    res.writeHead(404); res.end();
  });
  const port = await listen(srv);
  const bushel = JSON.parse(readFileSync(join(ROOT, "sources/chsdakotaplainsag-clairecity.json"), "utf8"));
  const b = { ...bushel, id: "bushel-redirect403", browserPage: `http://127.0.0.1:${port}/go-403`, url: `http://127.0.0.1:${port}/api/x` };
  const f = { ...adell(), id: "adellcoop-redirect429", url: `http://127.0.0.1:${port}/go-429` };
  const T = scratch([b, f], "redirect");
  try {
    const t0 = Date.now();
    const p = await runPoll(T);
    assert.ok(Date.now() - t0 < 40000, `the refusal ended the read; it did not wait out the clock: ${Math.round((Date.now() - t0) / 1000)}s`);
    const rb = rowOf(T, b.id), rf = rowOf(T, f.id);
    assert.match(rb.error, /localhost:\d+ answered HTTP 403/, p.out.slice(-1500));
    assert.equal(rb.refusedRuns, 1);
    assert.ok(Date.parse(rb.holdUntil) > Date.now(), "held");
    assert.match(rf.error, /redirected to http:\/\/localhost:\d+\/board-429\) -> HTTP 429/, p.out.slice(-1500));
    assert.equal(rf.refusedRuns, 1);
    assert.equal(rf.holdHost, "localhost", "the host that said 429 is the one held");
    const h = Date.parse(rf.holdUntil) - Date.now();
    assert.ok(h > 18 * 60_000 && h < 21 * 60_000, `held for its Retry-After (20 min): ${Math.round(h / 60_000)} min`);
  } finally { srv.close(); }
});
