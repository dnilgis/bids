/* A REAL BROWSER NEVER ASKS gradable.com -- 2026-12-22.
 *
 * Every browser reader (captureAll, capture, captureRendered, captureFetched) is
 * run against pages that reach for poet.gradable.com and adm.gradable.com every
 * way a page can: as the page itself, through a 302, a meta refresh, an iframe,
 * an iframe inside another site's iframe, and a worker's fetch. Every host name is
 * answered on 127.0.0.1 by one server that logs the Host of every request it
 * gets, so a request that got through would be logged. The count of requests
 * for a gradable host must be zero.
 *
 * How the hosts reach 127.0.0.1: the browser is started through a small wrapper
 * that APPENDS "MAP * 127.0.0.1" to the reader's own --host-resolver-rules (so
 * the reader's "MAP *.gradable.com ~NOTFOUND" still comes first and wins), and
 * refuses to start if the reader passed none. It also gives each browser its own
 * profile and no proxy. A second pass strips the reader's resolver rules, the
 * way a proxy would bypass them, to show that the request-layer block holds for
 * the page's own loads on its own.
 *
 * In CI this must run: a missing browser there is a failure, not a skip. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request as httpRequest } from "node:http";
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureAll, capture, captureRendered, captureFetched, findBrowser, HOST_RESOLVER_RULES } from "../lib/cdp.mjs";
import { stoppedHostOf } from "../lib/stopped-hosts.mjs";

let real = null;
try { real = findBrowser(); } catch { real = null; }
const inCI = !!process.env.CI;
const skip = real || inCI ? false : "no browser on this machine (in CI this fails instead)";

const log = [];
let P = 0;
const html = (res, body) => { res.writeHead(200, { "content-type": "text/html" }); res.end(`<!doctype html><html><body>${body}</body></html>`); };
const G = (sub, path) => `http://${sub}.gradable.com:${P}${path}`;
const srv = createServer((req, res) => {
  const host = String(req.headers.host || "").replace(/:\d+$/, "");
  log.push({ host, path: req.url });
  if (stoppedHostOf(`http://${host}/`)) { res.writeHead(200, { "content-type": "application/json" }); return res.end('{"board":"must never be read"}'); }
  switch (req.url) {
    case "/r302": res.writeHead(302, { location: G("poet", "/board.json") }); return res.end();
    case "/meta": return html(res, `<meta http-equiv="refresh" content="0;url=${G("adm", "/m")}">refreshing`);
    case "/iframe": return html(res, `<iframe src="${G("adm", "/frame")}"></iframe><script>fetch("${G("poet", "/xhr.json")}").catch(()=>{})</script>`);
    case "/nested": return html(res, `<iframe src="http://mid.example:${P}/inner"></iframe>`);
    case "/inner": return html(res, `<iframe src="${G("poet", "/deep")}"></iframe>`);
    case "/worker": return html(res, `<script>new Worker("/w.js")</script>worker`);
    case "/w.js": res.writeHead(200, { "content-type": "text/javascript" });
      return res.end(`fetch("${G("poet", "/fromworker.json")}").catch(()=>{}); importScripts("${G("adm", "/imported.js")}");`);
    case "/api.json": res.writeHead(200, { "content-type": "application/json" }); return res.end('{"ok":true}');
    default: return html(res, "start");
  }
});

const dirs = [];
function wrapper({ stripRules }) {
  const dir = mkdtempSync(join(tmpdir(), "stopped-browser-"));
  dirs.push(dir);
  const sh = join(dir, "browser.sh");
  writeFileSync(sh, `#!/bin/bash
args=(); seen=0
for a in "$@"; do
  case "$a" in
    --host-resolver-rules=*) seen=1; ${stripRules ? `args+=("--host-resolver-rules=MAP * 127.0.0.1")` : `args+=("$a, MAP * 127.0.0.1")`} ;;
    *) args+=("$a") ;;
  esac
done
[ "$seen" = 1 ] || { echo "the reader passed no --host-resolver-rules" >&2; exit 64; }
exec ${JSON.stringify(real)} --no-proxy-server --user-data-dir=${JSON.stringify(join(dir, "profile"))} "\${args[@]}"
`);
  chmodSync(sh, 0o755);
  return sh;
}

const CASES = ["direct", "r302", "meta", "iframe", "nested", "worker"];
const start = (c) => (c === "direct" ? G("poet", "/direct") : `http://start.example:${P}/${c}`);
const READERS = {
  captureAll: (pageUrl, browser) => captureAll({ pageUrl, browser, timeoutMs: 12000, quietMs: 1500, rescueBudgetMs: 0 }),
  capture: (pageUrl, browser) => capture({ pageUrl, browser, target: `http://start.example:${P}/never.json`, timeoutMs: 6000 }),
  captureRendered: (pageUrl, browser) => captureRendered({ pageUrl, browser, target: `http://start.example:${P}/never`, timeoutMs: 6000, settleMs: 800 }),
  captureFetched: (pageUrl, browser) => captureFetched({ pageUrl, browser, target: new URL("/api.json", pageUrl).href, timeoutMs: 6000 }),
};

async function runAll(browser) {
  const out = [];
  for (const [name, read] of Object.entries(READERS)) {
    for (const c of CASES) {
      let r = null, err = null;
      try { r = await read(start(c), browser); } catch (e) { err = e; }
      out.push({ name, c, r, err });
    }
  }
  return out;
}

test("no browser reader asks a gradable host, by any route a page has", { skip, timeout: 600000 }, async () => {
  assert.ok(real, "CI has no browser, so this proof did not run");
  assert.match(HOST_RESOLVER_RULES, /^--host-resolver-rules=MAP gradable\.com ~NOTFOUND, MAP \*\.gradable\.com ~NOTFOUND$/);
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  P = srv.address().port;
  try {
    /* The control: a gradable Host that does reach this server is logged and counted. */
    await new Promise((resolve, reject) => {
      const req = httpRequest({ host: "127.0.0.1", port: P, path: "/control", headers: { host: `poet.gradable.com:${P}` } },
        (res) => { res.resume(); res.on("end", resolve); });
      req.on("error", reject); req.end();
    });
    assert.equal(log.filter((l) => stoppedHostOf(`http://${l.host}/`)).length, 1, "the server does not count a gradable Host");
    log.length = 0;
   for (const stripRules of [false, true]) {
    log.length = 0;
    const results = await runAll(wrapper({ stripRules }));
    const asked = log.filter((l) => stoppedHostOf(`http://${l.host}/`));
    assert.deepEqual(asked, [], `${stripRules ? "with the resolver rules bypassed, " : ""}requests reached a gradable host: ${JSON.stringify(asked)}`);
    /* And the pages around them really ran, so zero is a measurement. */
    const paths = new Set(log.map((l) => `${l.host}${l.path}`));
    for (const p of ["start.example/r302", "start.example/meta", "start.example/iframe", "mid.example/inner", "start.example/w.js"])
      assert.ok(paths.has(p), `${p} was never asked, so the case did not run (asked: ${[...paths].join(", ")})`);
    for (const { name, c, r } of results) {
      const urls = [r?.url, ...(r?.responses ?? []).map((x) => x.url), ...(r?.kept ?? []).map((x) => x.url)].filter(Boolean);
      assert.ok(!urls.some((u) => /gradable\.com/i.test(u)), `${name} ${c} handed back a gradable response: ${urls.join(", ")}`);
      assert.ok(!/must never be read/.test(JSON.stringify(r ?? {})), `${name} ${c} handed back a gradable body`);
    }
   }
  } finally { srv.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); }
});
