/* A REAL BROWSER NEVER ASKS gradable.com -- 2026-12-22.
 *
 * Every browser reader (captureAll, capture, captureRendered, captureFetched) is
 * run against pages that reach for poet.gradable.com and adm.gradable.com every
 * way a page can: as the page itself, through a 302, a meta refresh, an iframe,
 * an iframe inside another site's iframe, a worker's fetch and importScripts, a
 * shared worker's fetch, and a WebSocket. Every host name is answered on
 * 127.0.0.1 by one server that logs the Host of every request and every
 * WebSocket upgrade it gets, so a request that got through would be logged. The
 * count of requests for a gradable host must be zero.
 *
 * Two layers keep the host out, and each is proven on its own:
 *   - the resolver (HOST_RESOLVER_RULES, browser-wide: the name is not found);
 *   - the request layer (guardStopped's Fetch rule and every setBlockedURLs list).
 * Four passes, each in ONE browser started with exactly the arguments a reader
 * passes, every reader and route at once in its own tab:
 *   1. both layers on;
 *   2. resolver rules stripped (as a proxy would bypass them): the request layer alone;
 *   3. request layer off (Fetch.enable and the stopped patterns dropped on the
 *      devtools socket, by this test only): the resolver alone;
 *      A WebSocket and a shared worker are out of the request layer's reach: Fetch
 *      never sees a WebSocket, setBlockedURLs (urls or urlPatterns) does not stop
 *      its handshake, and a page session cannot hold a shared worker at its start
 *      (measured on Chromium 2026-12-22). Those two routes rest on the resolver
 *      alone, which pass 3 proves, so pass 2 excuses exactly their two requests;
 *   4. both off: the CONTROL. Every route must then reach a gradable host, so the
 *      zeros above are measurements of routes that really reach out.
 *
 * How the hosts reach 127.0.0.1: the browser is started through a small wrapper
 * that APPENDS "MAP * 127.0.0.1" to the reader's own --host-resolver-rules (so
 * the reader's "MAP *.gradable.com ~NOTFOUND" still comes first and wins), and
 * refuses to start if the reader passed none. It also gives the browser its own
 * profile and no proxy.
 *
 * One browser, many readers: each reader is handed a spawnFn (all four take one)
 * that checks the reader's arguments, starts the real browser once per pass with
 * those same arguments, opens a fresh tab for this reader, and answers the
 * reader's /json calls on the reader's own port with that tab alone. The reader
 * then drives its tab with its own code, block lists and guard, as in production.
 *
 * In CI this must run: a missing browser there is a failure, not a skip. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request as httpRequest } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, chmodSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureAll, capture, captureRendered, captureFetched, findBrowser, HOST_RESOLVER_RULES } from "../lib/cdp.mjs";
import { stoppedHostOf, STOPPED_HOST_URLS } from "../lib/stopped-hosts.mjs";

let real = null;
try { real = findBrowser(); } catch { real = null; }
const inCI = !!process.env.CI;
const skip = real || inCI ? false : "no browser on this machine (in CI this fails instead)";

const log = [];
let P = 0;
const html = (res, body) => { res.writeHead(200, { "content-type": "text/html" }); res.end(`<!doctype html><html><body>${body}</body></html>`); };
const G = (sub, path) => `http://${sub}.gradable.com:${P}${path}`;
/* Every page carries its reader's name (?r=) on to every address it asks, so a
   request in the log says which reader's page made it. */
const srv = createServer((req, res) => {
  const host = String(req.headers.host || "").replace(/:\d+$/, "");
  log.push({ host, path: req.url });
  if (stoppedHostOf(`http://${host}/`)) { res.writeHead(200, { "content-type": "application/json" }); return res.end('{"board":"must never be read"}'); }
  const u = new URL(req.url, "http://x"), q = u.search;
  const g = (sub, path) => G(sub, path + q);
  switch (u.pathname) {
    case "/r302": res.writeHead(302, { location: g("poet", "/board.json") }); return res.end();
    case "/meta": return html(res, `<meta http-equiv="refresh" content="0;url=${g("adm", "/m")}">refreshing`);
    case "/iframe": return html(res, `<iframe src="${g("adm", "/frame")}"></iframe><script>fetch("${g("poet", "/xhr.json")}").catch(()=>{})</script>`);
    case "/nested": return html(res, `<iframe src="http://mid.example:${P}/inner${q}"></iframe>`);
    case "/inner": return html(res, `<iframe src="${g("poet", "/deep")}"></iframe>`);
    case "/worker": return html(res, `<script>new Worker("/w.js${q}")</script>worker`);
    case "/w.js": res.writeHead(200, { "content-type": "text/javascript" });
      return res.end(`fetch("${g("poet", "/fromworker.json")}").catch(()=>{}); importScripts("${g("adm", "/imported.js")}");`);
    case "/shared": return html(res, `<script>new SharedWorker("/sw.js${q}")</script>shared worker`);
    case "/sw.js": res.writeHead(200, { "content-type": "text/javascript" });
      return res.end(`fetch("${g("poet", "/fromshared.json")}").catch(()=>{});`);
    case "/ws": return html(res, `<script>
      new WebSocket("ws://" + location.host + "/okws${q}");
      new WebSocket("${g("poet", "/socket").replace("http:", "ws:")}");
    </script>sockets`);
    case "/api.json": res.writeHead(200, { "content-type": "application/json" }); return res.end('{"ok":true}');
    default: return html(res, "start");
  }
});

/* A WebSocket asks with an upgrade, which the request handler never sees. */
srv.on("upgrade", (req, socket) => {
  const host = String(req.headers.host || "").replace(/:\d+$/, "");
  log.push({ host, path: req.url, upgrade: true });
  socket.destroy();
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
  return { sh, profile: join(dir, "profile") };
}

const CASES = ["direct", "r302", "meta", "iframe", "nested", "worker", "shared", "ws"];
const start = (c, name) => (c === "direct" ? G("poet", `/direct?r=${name}`) : `http://start.example:${P}/${c}?r=${name}`);
/* The gradable request each route makes when nothing stops it (the control pass). */
const REACHES = {
  direct: "poet.gradable.com/direct", r302: "poet.gradable.com/board.json", meta: "adm.gradable.com/m",
  iframe: "adm.gradable.com/frame", nested: "poet.gradable.com/deep", worker: "poet.gradable.com/fromworker.json",
  shared: "poet.gradable.com/fromshared.json", ws: "poet.gradable.com/socket",
};
/* Short budgets: every page is on this machine. capture and captureRendered wait
   for a target that never comes, so their budget is the whole cost of a case. */
/* What the request layer cannot reach (see the head of this file): pass 2 excuses these. */
const RESOLVER_ONLY = new Set([REACHES.ws, REACHES.shared]);
const READERS = {
  captureAll: (pageUrl, o) => captureAll({ pageUrl, ...o, timeoutMs: 6000, quietMs: 800, rescueBudgetMs: 0 }),
  capture: (pageUrl, o) => capture({ pageUrl, ...o, target: `http://start.example:${P}/never.json`, timeoutMs: 3500 }),
  captureRendered: (pageUrl, o) => captureRendered({ pageUrl, ...o, target: `http://start.example:${P}/never`, timeoutMs: 3500, settleMs: 500 }),
  captureFetched: (pageUrl, o) => captureFetched({ pageUrl, ...o, target: new URL("/api.json", pageUrl).href, timeoutMs: 3500 }),
};

const getJson = async (url, method = "GET") => (await fetch(url, { method })).json();
/* A port nothing holds: opened, read and closed, then the reader's tab is served on it. */
const freePort = () => new Promise((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });

/* One real browser per pass, a tab per reader call (see the head of this file). */
function oneBrowser({ sh, profile }) {
  let firstArgs = null, launched = null, child = null;
  const launch = async (args) => {
    child = spawn(sh, args.map((a) => (a.startsWith("--remote-debugging-port=") ? "--remote-debugging-port=0" : a)),
      { stdio: ["ignore", "ignore", "pipe"] });
    let err = ""; child.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
    const file = join(profile, "DevToolsActivePort");
    for (let t = Date.now(); Date.now() - t < 20000; await new Promise((r) => setTimeout(r, 50))) {
      if (child.exitCode !== null) throw new Error(`the browser exited (${child.exitCode}): ${err}`);
      if (existsSync(file)) { const port = Number(readFileSync(file, "utf8").split("\n")[0]); if (port) return port; }
    }
    throw new Error(`the browser never wrote its port: ${err}`);
  };
  const spawnFn = (exe, args) => {
    if (exe !== sh) throw new Error(`the reader started ${exe}, not the browser it was given`);
    if (!args.includes(HOST_RESOLVER_RULES)) throw new Error("the reader passed no resolver rules");
    const own = args.find((a) => a.startsWith("--remote-debugging-port=")).split("=")[1];
    const same = (a) => a.filter((x) => !x.startsWith("--remote-debugging-port=")).join("\n");
    if (firstArgs && same(firstArgs) !== same(args)) throw new Error(`readers start the browser differently:\n${same(firstArgs)}\n---\n${same(args)}`);
    firstArgs ??= args;
    launched ??= launch(args);
    /* This reader's own port answers /json/version and /json/list with its tab alone. */
    let tab = null;
    const ready = launched.then(async (bp) => {
      tab = await getJson(`http://127.0.0.1:${bp}/json/new?about:blank`, "PUT");
      const version = await getJson(`http://127.0.0.1:${bp}/json/version`);
      return { bp, version };
    });
    const front = createServer(async (req, res) => {
      try {
        const { version } = await ready;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(req.url.startsWith("/json/version") ? version : [tab]));
      } catch (e) { res.writeHead(500); res.end(String(e.message)); }
    });
    front.listen(Number(own), "127.0.0.1");
    return {
      get exitCode() { return child?.exitCode ?? null; },
      stderr: null,
      kill() { front.close(); },   /* the tab stays, guarded, until the pass SIGKILLs the browser */
    };
  };
  /* SIGKILL, then wait for the exit, so its profile is not removed while it writes. */
  const close = async () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((r) => { child.once("exit", r); setTimeout(r, 5000).unref(); });
    try { child.kill("SIGKILL"); } catch { /* gone */ }
    await gone;
  };
  return { spawnFn, close };
}

/* Each reader's devtools socket, as the harness hands it over.
   - It outlives its reader. In production the reader's browser is SIGKILLed in the
     same tick its socket closes (withBrowser), so a page never runs unguarded. In
     one shared browser a closed socket, or a closed tab, would leave the page
     running a moment with no guard (Chrome drops a gone client's Fetch rule and
     lets its paused workers go; measured: a worker's fetch got out after
     captureFetched returned). So close() leaves the socket open, the reader's
     guard keeps answering on it, and the whole browser is SIGKILLed at the end of
     the pass, as production ends a read.
   - blockOff turns the request layer off, for pass 3 and the control: Fetch.enable
     (page and child sessions) is answered here and never sent, and the stopped
     patterns are taken out of every setBlockedURLs list. Counted, so a pass that
     claims the block was off can show it. */
const dropped = { fetchEnable: 0, blockLists: 0 };
const readerSocket = ({ blockOff }) => class ReaderWS extends EventTarget {
  constructor(url) {
    super();
    this.tab = String(url).split("/").pop();
    this.ws = new WebSocket(url);
    for (const type of ["open", "message", "error", "close"])
      this.ws.addEventListener(type, (ev) => this.dispatchEvent(type === "message" ? new MessageEvent("message", { data: ev.data }) : new Event(type)));
  }
  send(text) {
    const m = JSON.parse(text);
    if (blockOff && m.method === "Fetch.enable") {
      dropped.fetchEnable++;
      const reply = JSON.stringify({ id: m.id, result: {}, ...(m.sessionId ? { sessionId: m.sessionId } : {}) });
      setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data: reply })), 0);
      return;
    }
    if (blockOff && m.method === "Network.setBlockedURLs") {
      for (const k of ["urls", "urlPatterns"]) if (Array.isArray(m.params?.[k])) {
        const kept = m.params[k].filter((u) => !STOPPED_HOST_URLS.includes(typeof u === "string" ? u : u?.urlPattern));
        if (kept.length !== m.params[k].length) dropped.blockLists++;
        m.params[k] = kept;
      }
    }
    this.ws.send(JSON.stringify(m));
  }
  close() { /* left open on purpose: see above */ }
};

/* Every reader and route at once, in one browser; returns what each handed back. */
async function runPass({ stripRules, blockOff }) {
  const w = wrapper({ stripRules });
  const b = oneBrowser(w);
  const WS = readerSocket({ blockOff });
  try {
    const jobs = [];
    for (const [name, read] of Object.entries(READERS)) for (const c of CASES) {
      const port = await freePort();
      jobs.push((async () => {
        let r = null, err = null;
        try { r = await read(start(c, name), { browser: w.sh, spawnFn: b.spawnFn, port, WS }); }
        catch (e) { err = e; }
        return { name, c, r, err };
      })());
    }
    return await Promise.all(jobs);
  } finally { await b.close(); }
}

test("no browser reader asks a gradable host, by any route a page has", { skip, timeout: 300000 }, async () => {
  assert.ok(real, "CI has no browser, so this proof did not run");
  assert.match(HOST_RESOLVER_RULES, /^--host-resolver-rules=MAP gradable\.com ~NOTFOUND, MAP \*\.gradable\.com ~NOTFOUND$/);
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  P = srv.address().port;
  try {
    /* The control for the counter: a gradable Host that does reach this server is logged and counted. */
    await new Promise((resolve, reject) => {
      const req = httpRequest({ host: "127.0.0.1", port: P, path: "/control", headers: { host: `poet.gradable.com:${P}` } },
        (res) => { res.resume(); res.on("end", resolve); });
      req.on("error", reject); req.end();
    });
    assert.equal(log.filter((l) => stoppedHostOf(`http://${l.host}/`)).length, 1, "the server does not count a gradable Host");

    const PASSES = [
      { stripRules: false, blockOff: false, what: "with both layers on" },
      { stripRules: true, blockOff: false, what: "with the resolver rules bypassed (the request layer alone)" },
      { stripRules: false, blockOff: true, what: "with the request layer off (the resolver alone)" },
      { stripRules: true, blockOff: true, what: "CONTROL, with both layers off", control: true },
    ];
    for (const pass of PASSES) {
      log.length = 0;
      dropped.fetchEnable = 0; dropped.blockLists = 0;
      const results = await runPass(pass);
      const asked = log.filter((l) => stoppedHostOf(`http://${l.host}/`));
      const bare = (l) => `${l.host}${l.path.split("?")[0]}`;
      const paths = new Set(log.map(bare));
      /* The pages around the gradable requests really ran, so a zero is a measurement. */
      for (const p of ["start.example/r302", "start.example/meta", "start.example/iframe", "mid.example/inner",
                       "start.example/w.js", "start.example/sw.js", "start.example/okws"])
        assert.ok(paths.has(p), `${pass.what}: ${p} was never asked, so the case did not run (asked: ${[...paths].join(", ")})`);
      if (pass.blockOff) assert.ok(dropped.fetchEnable >= results.length && dropped.blockLists >= 1,
        `${pass.what}: the request layer was not really off (${JSON.stringify(dropped)})`);
      if (pass.control) {
        const reached = new Set(asked.map(bare));
        for (const [c, p] of Object.entries(REACHES))
          assert.ok(reached.has(p), `CONTROL: route ${c} never reached ${p} with nothing stopping it, so it proves nothing (reached: ${[...reached].join(", ")})`);
        continue;
      }
      const counted = pass.stripRules ? asked.filter((l) => !RESOLVER_ONLY.has(bare(l))) : asked;
      assert.deepEqual(counted, [], `${pass.what}, requests reached a gradable host: ${JSON.stringify(counted)}`);
      for (const { name, c, r } of results) {
        const urls = [r?.url, ...(r?.responses ?? []).map((x) => x.url), ...(r?.kept ?? []).map((x) => x.url)].filter(Boolean);
        assert.ok(!urls.some((u) => /gradable\.com/i.test(u)), `${pass.what}: ${name} ${c} handed back a gradable response: ${urls.join(", ")}`);
        assert.ok(!/must never be read/.test(JSON.stringify(r ?? {})), `${pass.what}: ${name} ${c} handed back a gradable body`);
      }
    }
  } finally { srv.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); }
});
