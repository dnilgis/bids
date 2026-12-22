/* EVERY READER ASKS THE NETWORK THROUGH ONE DOOR -- 2026-12-22.
 *
 * The owner stopped reading gradable.com. A reader asked for an ADM or POET page
 * could still get there through a redirect, so every fetch in scripts/ and lib/
 * goes through lib/safe-fetch.mjs (host refused, redirects followed by hand) and
 * every browser read goes through lib/cdp.mjs (the host on every block list).
 * This file fails on a reader that asks any other way, and proves the door works. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { safeFetch, StoppedHostError } from "../lib/safe-fetch.mjs";
import { fetchWithin } from "../lib/deadline.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const walk = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? walk(p) : /\.(mjs|js|cjs)$/.test(n) ? [p] : [];
});
const FILES = [...walk(join(ROOT, "scripts")), ...walk(join(ROOT, "lib"))]
  .map((p) => relative(ROOT, p).split("\\").join("/")).sort();

/* ---- a scanner that knows strings, templates, regexes and comments -------------
   Returns `code` (the source with every comment blanked and the INSIDE of every
   string, template text and regex blanked to spaces; quotes, backticks, slashes,
   ${ } and newlines stay, so lines and columns do not move) and `literals` (each
   string or template-text piece with its value and its offset). A "/*" inside a
   string is a string, not a comment: the line-based stripper this replaced hid
   scripts/probe.mjs:57 behind `"accept": "*" + "/*"` two lines above it. */
const KEYWORDS_BEFORE_REGEX = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new", "delete",
  "void", "throw", "instanceof", "yield", "await"]);
function scan(src) {
  const out = src.split("");
  const literals = [];
  const blank = (i) => { if (out[i] !== "\n") out[i] = " "; };
  const stack = [];            // for templates: brace depth of each open ${ ... }
  let i = 0, lastSig = "", lastWord = "";
  const n = src.length;
  const readQuoted = (q) => {  // i at the opening quote
    const start = i; let v = ""; i++;
    while (i < n && src[i] !== q) {
      if (src[i] === "\\" && i + 1 < n) { v += src[i] + src[i + 1]; blank(i); blank(i + 1); i += 2; continue; }
      if (src[i] === "\n" && q !== "`") break;
      v += src[i]; blank(i); i++;
    }
    literals.push({ kind: "string", value: v, at: start });
    i++;                        // past the closing quote
  };
  const readTemplateText = () => {   // i just past a backtick or a closing } of ${ }
    const start = i; let v = "";
    while (i < n) {
      if (src[i] === "\\" && i + 1 < n) { v += src[i] + src[i + 1]; blank(i); blank(i + 1); i += 2; continue; }
      if (src[i] === "`") { literals.push({ kind: "template", value: v, at: start }); i++; return "end"; }
      if (src[i] === "$" && src[i + 1] === "{") { literals.push({ kind: "template", value: v, at: start }); i += 2; return "expr"; }
      v += src[i]; blank(i); i++;
    }
    literals.push({ kind: "template", value: v, at: start });
    return "end";
  };
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === "/" && d === "/") { while (i < n && src[i] !== "\n") { blank(i); i++; } continue; }
    if (c === "/" && d === "*") {
      blank(i); blank(i + 1); i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) { blank(i); i++; }
      if (i < n) { blank(i); blank(i + 1); i += 2; }
      continue;
    }
    if (c === "'" || c === '"') { readQuoted(c); lastSig = "s"; lastWord = ""; continue; }
    if (c === "`") { i++; if (readTemplateText() === "expr") stack.push(0); lastSig = "s"; lastWord = ""; continue; }
    if (stack.length && c === "{") { stack[stack.length - 1]++; i++; lastSig = "{"; continue; }
    if (stack.length && c === "}") {
      if (stack[stack.length - 1] === 0) {
        stack.pop(); i++;
        if (readTemplateText() === "expr") stack.push(0);
        lastSig = "s"; lastWord = ""; continue;
      }
      stack[stack.length - 1]--; i++; lastSig = "}"; continue;
    }
    if (c === "/") {
      const division = /[\w$)\]}]/.test(lastSig) && !KEYWORDS_BEFORE_REGEX.has(lastWord);
      if (!division) {          // a regex literal
        i++; let inClass = false;
        while (i < n && src[i] !== "\n") {
          if (src[i] === "\\") { blank(i); blank(i + 1); i += 2; continue; }
          if (src[i] === "[") inClass = true; else if (src[i] === "]") inClass = false;
          else if (src[i] === "/" && !inClass) break;
          blank(i); i++;
        }
        i++; while (i < n && /[a-z]/i.test(src[i])) i++;
        lastSig = "s"; lastWord = ""; continue;
      }
    }
    if (/[\w$]/.test(c)) {
      let w = ""; while (i < n && /[\w$]/.test(src[i])) { w += src[i]; i++; }
      lastSig = w[w.length - 1]; lastWord = w; continue;
    }
    if (!/\s/.test(c)) { lastSig = c; lastWord = ""; }
    i++;
  }
  return { code: out.join(""), literals };
}

const lineOf = (src, at) => src.slice(0, at).split("\n").length;
const SOURCES = new Map(FILES.map((f) => [f, readFileSync(join(ROOT, f), "utf8")]));
const SCANNED = new Map([...SOURCES].map(([f, src]) => [f, scan(src)]));
const before = (code, at, n = 60) => code.slice(Math.max(0, at - n), at);

/* WHAT MAY STAY, each for a reason a person can check:
   - lib/safe-fetch.mjs is the door itself;
   - lib/cdp.mjs talks to the browser it launched on 127.0.0.1 (its devtools port),
     and owns the one devtools WebSocket and the one child process that is the browser;
   - two scripts run local programs (git, pdftotext) and none of them is a fetcher;
   - lib/imap.mjs and scripts/alert-email.mjs are mail (TLS to the mail server);
   - scripts/regen-manifests.mjs imports this repository's own generator scripts by path. */
const DOOR = "lib/safe-fetch.mjs";
const CHILD_PROCESS_OK = new Set(["lib/cdp.mjs", "scripts/phone_column_guard.mjs", "scripts/futures_column_guard.mjs", "scripts/capture-pages.mjs"]);
const TLS_OK = new Set(["lib/imap.mjs", "scripts/alert-email.mjs"]);
const DYNAMIC_IMPORT_OK = new Set(["scripts/regen-manifests.mjs"]);
const NET_MODULES = /^(node:)?(http|https|http2|net|dgram|undici|ws|puppeteer|puppeteer-core|playwright|playwright-core|node-fetch|axios|got|tls)$/;

export function findings(f, src, { code, literals }) {
  if (f === DOOR) return [];
  const bad = [];
  const say = (at, why) => bad.push(`${f}:${lineOf(src, at)} ${why}: ${src.split("\n")[lineOf(src, at) - 1].trim().slice(0, 120)}`);
  /* The one form allowed: an injected fetch's default, which is then only handed to safeFetch. */
  const c = code.replace(/\b(fetchImpl|fetchFn|impl)(\s*=\s*)globalThis\.fetch(?![\w$])/g, (m, a, b) => `${a}${b}${" ".repeat("globalThis.fetch".length)}`);
  const each = (re, why, ok = () => false) => { for (const m of c.matchAll(re)) if (!ok(m)) say(m.index, why); };
  const devtools = (m) => f === "lib/cdp.mjs" && literals.some((l) => l.at === m.index + m[0].length + 1 && l.value.startsWith("http://127.0.0.1:"));
  /* Every way to call a fetch: f(u), f?.(u), f.call/apply/bind(...), bare or as a
     member (deps.fetchImpl(u), opts.fetch(u)). A member `.fetch(` is a fetch it was
     handed, except a mail client's (imap.fetch(uid) reads a message by its number);
     globalThis.fetch(u) and its kin are reported once, below, as the global fetch. */
  for (const m of c.matchAll(/(?<![\w$])(fetch|fetchImpl|fetchFn|impl)\s*(?:\?\.\s*)?(\(|\.\s*(?:call|apply|bind)(?![\w$]))/g)) {
    const member = before(c, m.index).match(/([\w$]*)\s*(\?\.|\.)\s*$/);
    const at = m.index;
    if (m[1] !== "fetch") { say(at, "calls an injected fetch directly"); continue; }
    if (member) {
      if (/^(globalThis|window|self|global)$/.test(member[1]) || /^imap$/i.test(member[1])) continue;
      say(at, "calls a fetch it was handed");
      continue;
    }
    if (/\basync\s*$/.test(before(c, at)) || /^fetch\s*\([^()]*\)\s*\{/.test(c.slice(at, at + 200))) continue;   /* a method named fetch */
    if (m[2] === "(" && devtools({ index: at, 0: m[0] })) continue;
    say(at, "calls fetch() directly");
  }
  each(/\b(globalThis|window|self|global)\s*(\?\.|\.)\s*fetch(?![\w$])/g, "reaches for the global fetch");
  each(/(\?\?|\|\||&&|[=:,(\[?]|\breturn|=>)\s*fetch(?![\w$(]|\s*:|\s*\?\.|\s*\.)/g, "hands the bare fetch to something");
  each(/\{[^{}]*\bfetch\b[^{}]*\}\s*=\s*(globalThis|window|self|global)\b/g, "takes fetch out of the global object");
  if (f !== "lib/cdp.mjs") each(/\bWebSocket\b/g, "opens a WebSocket");
  each(/\bimport\s*\(\s*(?![`"'\s])/g, "imports something it does not name", () => DYNAMIC_IMPORT_OK.has(f));
  for (const l of literals) {
    const pre = before(code, l.at).replace(/`$/, "");   /* a template's text starts past its backtick */
    const spec = /(\bfrom|\bimport|\bimport\s*\(|\brequire\s*\()\s*$/.test(pre);
    if (spec && NET_MODULES.test(l.value) && !(TLS_OK.has(f) && /^(node:)?tls$/.test(l.value)))
      say(l.at, `imports ${l.value}, which asks the network without the door`);
    if (spec && /^(node:)?child_process$/.test(l.value) && !CHILD_PROCESS_OK.has(f)) say(l.at, "runs other programs");
    if (/\[\s*$/.test(pre) && l.value === "fetch") say(l.at, "reaches for fetch by name");
    if (/(^|[\s;|&(])(curl|wget)(\s|$)/.test(l.value) && /\b(exec|execSync|execFile|execFileSync|spawn|spawnSync|fork)\s*\(\s*$/.test(pre))
      say(l.at, "runs curl or wget");
    /* Text a page will run (a Runtime.evaluate expression, a script handed to a
       browser) that asks the network: any fetch( in template text, and in a plain
       string a fetch( that reads as code (after await, return, =, (, ;, {, ",", =>,
       or called with a quoted address). Only lib/cdp.mjs drives a page. */
    if (f !== "lib/cdp.mjs" && (l.kind === "template"
          ? /(?<![\w$])fetch\s*(\?\.\s*)?\(|\bXMLHttpRequest\b|\bsendBeacon\s*\(|\bnew\s+(EventSource|WebSocket)\b/.test(l.value)
          : /(\bawait|\breturn|=>|[=(;{,])\s*fetch\s*(\?\.\s*)?\(|(?<![\w$])fetch\s*\(\s*\\?['"`]|\bnew\s+XMLHttpRequest\b|\bsendBeacon\s*\(/.test(l.value)))
      say(l.at, "puts a network call in text a page will run");
    if (f !== "lib/cdp.mjs" && (/^(Page\.navigate|Target\.(createTarget|attachToTarget|setAutoAttach))$/.test(l.value) || /--remote-debugging/.test(l.value)))
      say(l.at, "drives a browser outside lib/cdp.mjs");
  }
  return bad;
}

test("the scanner knows a string from a comment, a template from code, a regex from a division", () => {
  const t = (s) => scan(s).code;
  /* What hid scripts/probe.mjs:57: a "*" + "/*" inside a string opened a comment for the old stripper. */
  assert.equal(t('const h = { a: "*/*" };\nconst r = await fetch(u);\n'), 'const h = { a: "   " };\nconst r = await fetch(u);\n');
  const old = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
  const probe = SOURCES.get("scripts/probe.mjs").split("\n");
  assert.match(probe[56], /safeFetch\(url/, "probe.mjs:57 moved; point this check at its fetch line");
  assert.doesNotMatch(old(probe.join("\n")).split("\n")[56], /safeFetch/, "the old stripper did not hide line 57 after all");
  assert.match(t(probe.join("\n")).split("\n")[56], /safeFetch\(url, \{ headers, redirect: "      " \}\)/);
  assert.equal(t("const s = `a ${ fetch(x) } b /* no */ ${ {k: 1}.k }`; /* c */ go()"),
                 "const s = `  ${ fetch(x) }            ${ {k: 1}.k }`;         go()");
  assert.equal(t("x = a / b; y = /fetch\\(/.test(s); return /x/g"), "x = a / b; y = /       /.test(s); return / /g");
  assert.equal(t("const u = 'http://a.example/x'; // fetch(u)\nnext()"), "const u = '                  ';            \nnext()");
});

test("every way around the door is found, and the real tree has none", () => {
  const check = (src, f = "scripts/x.mjs") => findings(f, src, scan(src)).map((b) => b.match(/^\S+ (.+?): /)[1]);
  const cases = {
    'const r = await fetch(u);': "calls fetch() directly",
    'const r = await fetchImpl(u, o);': "calls an injected fetch directly",
    'const r = await window.fetch(u);': "reaches for the global fetch",
    'const r = await globalThis.fetch(u);': "reaches for the global fetch",
    'const g = globalThis["fetch"];': "reaches for fetch by name",
    'const { fetch: f } = globalThis;': "takes fetch out of the global object",
    'const f = opts.fetch ?? fetch;': "hands the bare fetch to something",
    'run({ fetchImpl: fetch });': "hands the bare fetch to something",
    'get(url, fetch);': "hands the bare fetch to something",
    'const ws = new WebSocket(u);': "opens a WebSocket",
    'const h = await import("node:https");': "imports node:https, which asks the network without the door",
    'import http from "http";': "imports http, which asks the network without the door",
    'const u = require("undici");': "imports undici, which asks the network without the door",
    'import { execSync } from "node:child_process";': "runs other programs",
    'execSync("curl -s https://x.example/");': "runs curl or wget",
    'execFileSync(`wget -q ${u}`);': "runs curl or wget",
    'const m = await import(name);': "imports something it does not name",
    'send("Page.navigate", { url });': "drives a browser outside lib/cdp.mjs",
    'const r = await deps.fetchImpl(u);': "calls an injected fetch directly",
    'const r = await ctx.fetchFn?.(u);': "calls an injected fetch directly",
    'const r = await fetchImpl.call(null, u);': "calls an injected fetch directly",
    'const r = await opts.fetch(u);': "calls a fetch it was handed",
    'const r = await opts?.fetch?.(u);': "calls a fetch it was handed",
    'const r = await this.fetch(u);': "calls a fetch it was handed",
    'const r = await fetch?.(u);': "calls fetch() directly",
    'const r = await fetch.call(globalThis, u);': "calls fetch() directly",
    'const r = await fetch.apply(null, [u]);': "calls fetch() directly",
    'const get = fetch.bind(globalThis);': "calls fetch() directly",
    'await send("Runtime.evaluate", { expression: `fetch(${JSON.stringify(u)}).then((r) => r.text())` });': "puts a network call in text a page will run",
    'const js = `(async () => { const r = await fetch(u); return r.status; })()`;': "puts a network call in text a page will run",
    'const js = `new XMLHttpRequest()`;': "puts a network call in text a page will run",
    'const js = "fetch(\'https://x.example/\').then(r => r.text())";': "puts a network call in text a page will run",
    'const js = "(async () => (await fetch(u)).status)()";': "puts a network call in text a page will run",
  };
  for (const [src, why] of Object.entries(cases)) assert.deepEqual(check(src), [why], src);
  /* And what is not a way around it. */
  for (const src of ['const r = await safeFetch(u, o, fetchImpl);', 'export async function run({ fetchImpl = globalThis.fetch } = {}) {}',
                     'const msg = "fetch(u) failed: " + e;', '/* fetch(u) */ go();', 'const o = { fetch: 1 };', 'async fetch(uid) { return 1; }',
                     'imap.fetch(3);', 'const re = /fetch\\(/;', 'const m = await imap.fetch(uid);', 'fetch(uid) { return 1; }',
                     'const r = await safeFetch(u, { fetch: 1 });', 'log(`fetch failed for ${u}`);', 'const msg = `could not fetch ${u}`;',
                     'const a = deps.fetchImplName;', 'const n = fetchCount(3);', 'note("the fetch (if any) ran");'])
    assert.deepEqual(check(src), [], src);

  assert.ok(FILES.length > 100 && FILES.includes("scripts/poll.mjs") && FILES.includes("lib/robots.mjs"), `${FILES.length} files`);
  const bad = FILES.flatMap((f) => findings(f, SOURCES.get(f), SCANNED.get(f)));
  assert.deepEqual(bad, [], "\n" + bad.join("\n"));
});

/* ---- the door itself ------------------------------------------------------ */
const reply = (status, headers = {}, body = "") => new Response(status === 204 || status === 304 || (status >= 300 && status < 400) ? null : body,
                                                                { status, headers });

test("a stopped host is refused before anything is sent", async () => {
  const sent = [];
  const impl = async (u) => { sent.push(u); return reply(200); };
  for (const u of ["https://poet.gradable.com/market", "http://gradable.com/", "https://adm.GRADABLE.com/x"])
    await assert.rejects(safeFetch(u, {}, impl), (e) => e instanceof StoppedHostError && e.host === "gradable.com");
  await assert.rejects(safeFetch("https://adm.gradable.com/", { redirect: "manual" }, impl), StoppedHostError);
  assert.deepEqual(sent, []);
  await assert.rejects(fetchWithin("https://poet.gradable.com/", {}, Date.now() + 5000, { impl }), StoppedHostError);
  assert.deepEqual(sent, []);
});

test("a redirect toward a stopped host is refused at that hop; others are followed as fetch would", async () => {
  const sent = [];
  const site = {
    "https://www.adm.com/grain": reply(302, { location: "https://adm.com/grain" }),
    "https://adm.com/grain": reply(301, { location: "https://adm.gradable.com/market" }),
    "http://example.com/a": reply(301, { location: "/b" }),
    "http://example.com/b": reply(308, { location: "https://www.example.com/c" }),
    "https://www.example.com/c": reply(200, {}, "board"),
  };
  const impl = async (u, o) => { sent.push([u, o.redirect, o.method ?? "GET"]); return site[u].clone(); };
  await assert.rejects(safeFetch("https://www.adm.com/grain", { headers: { "user-agent": "AGSIST/1.0" } }, impl),
    (e) => e instanceof StoppedHostError && /https:\/\/adm\.com\/grain redirects to gradable\.com/.test(e.message));
  assert.deepEqual(sent.map((s) => s[0]), ["https://www.adm.com/grain", "https://adm.com/grain"], "the stopped host was asked");
  sent.length = 0;
  const r = await safeFetch("http://example.com/a", {}, impl);
  assert.equal(await r.text(), "board");
  assert.equal(r.url, "https://www.example.com/c");
  assert.equal(r.redirected, true);
  assert.deepEqual(sent, [["http://example.com/a", "manual", "GET"], ["http://example.com/b", "manual", "GET"],
                          ["https://www.example.com/c", "manual", "GET"]]);
});

test("the caller's own redirect choice, method, headers and signal reach the request unchanged", async () => {
  const seen = [];
  const impl = async (u, o) => { seen.push(o); return reply(302, { location: "https://elsewhere.example/" }); };
  const ac = new AbortController();
  const headers = { "User-Agent": "AGSIST/1.0", Accept: "text/html" };
  const r = await safeFetch("https://a.example/", { headers, redirect: "manual", signal: ac.signal, method: "POST" }, impl);
  assert.equal(r.status, 302, "manual stays manual: the caller sees the hop");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].headers, headers);
  assert.equal(seen[0].signal, ac.signal);
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].redirect, "manual");

  /* Following: 303 turns a POST into a GET with no body; another origin loses the Authorization header. */
  const hops = [];
  const site = { "https://a.example/p": reply(303, { location: "https://b.example/q" }), "https://b.example/q": reply(200, {}, "ok") };
  const impl2 = async (u, o) => { hops.push([u, o.method, o.body, new Headers(o.headers).get("authorization"), new Headers(o.headers).get("user-agent")]); return site[u].clone(); };
  await safeFetch("https://a.example/p", { method: "POST", body: "x=1", headers: { authorization: "Bearer t", "user-agent": "AGSIST/1.0" } }, impl2);
  assert.deepEqual(hops, [["https://a.example/p", "POST", "x=1", "Bearer t", "AGSIST/1.0"],
                          ["https://b.example/q", "GET", undefined, null, "AGSIST/1.0"]]);
});

test("more than twenty hops fails as fetch does", async () => {
  let n = 0;
  const impl = async () => reply(302, { location: `https://loop.example/${++n}` });
  await assert.rejects(safeFetch("https://loop.example/0", {}, impl),
    (e) => e instanceof TypeError && e.message === "fetch failed" && e.cause?.message === "redirect count exceeded");
  assert.equal(n, 21);
});

/* ---- the same answers as fetch, on a real server ---------------------------
   Each case is asked twice of one local server: once with Node's own fetch
   following, once with safeFetch following by hand. The status, the final url,
   `redirected`, the body, the error (if any) and every request the server saw
   (method, path, content-type, authorization, body) must be the same. */
test("safeFetch follows exactly as fetch does, case by case", async () => {
  const seen = [];
  const srv = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      seen.push([req.method, req.url, req.headers["content-type"] ?? null, req.headers.authorization ?? null, body]);
      const u = new URL(req.url, "http://x");
      const loc = u.searchParams.get("loc"), st = Number(u.searchParams.get("st") || 0);
      if (u.pathname === "/raw") { res.writeHead(302, { location: Buffer.from("/caf\u00e9?x=1", "utf8").toString("latin1") }); return res.end(); }
      if (u.pathname.startsWith("/pad-")) { res.writeHead(302, { location: { "/pad-lead": "   /f", "/pad-trail": "/f   ", "/pad-both": "  /f  ", "/pad-tab": "\t/f\t" }[u.pathname] }); return res.end(); }
      if (u.pathname === "/empty") { res.writeHead(302, { location: "" }); return res.end(); }
      if (st) { res.writeHead(st, loc !== null ? { location: loc } : {}); return res.end("redirect body"); }
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(`final ${req.method} ${req.url}`);
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const B = `http://127.0.0.1:${srv.address().port}`;
  const L = B.replace("127.0.0.1", "localhost");
  const post = { method: "POST", body: "x=1", headers: { "content-type": "text/x", authorization: "Bearer t" } };
  const CASES = [
    ["a 300 is not followed", `${B}/a?st=300&loc=/f`, {}],
    ["a 302 with no Location is handed back", `${B}/a?st=302`, {}],
    ["301", `${B}/a?st=301&loc=/f`, {}],
    ["308 to another path", `${B}/a?st=308&loc=/g/h?q=1`, {}],
    ["a non-http Location fails", `${B}/a?st=302&loc=${encodeURIComponent("ftp://x.example/")}`, {}],
    ["a data: Location fails", `${B}/a?st=302&loc=${encodeURIComponent("data:text/plain,hi")}`, {}],
    ["the final url has no #fragment", `${B}/a?st=302&loc=${encodeURIComponent("/f#frag")}`, {}],
    ["a raw UTF-8 Location is read as UTF-8", `${B}/raw`, {}],
    ["an empty Location loops to the limit", `${B}/empty`, {}],
    ["303 after GET keeps content-type", `${B}/a?st=303&loc=/f`, { headers: { "content-type": "text/x" } }],
    ["303 after HEAD stays HEAD", `${B}/a?st=303&loc=/f`, { method: "HEAD", headers: { "content-type": "text/x" } }],
    ["303 after POST is a bare GET", `${B}/a?st=303&loc=/f`, post],
    ["301 after POST is a bare GET", `${B}/a?st=301&loc=/f`, post],
    ["302 after POST is a bare GET", `${B}/a?st=302&loc=/f`, post],
    ["307 keeps the POST and its body", `${B}/a?st=307&loc=/f`, post],
    ["308 keeps the POST and its body", `${B}/a?st=308&loc=/f`, post],
    ["another origin loses Authorization", `${B}/a?st=302&loc=${encodeURIComponent(`${L}/f`)}`, { headers: { authorization: "Bearer t" } }],
    ["a Location with leading spaces is followed", `${B}/pad-lead`, {}],
    ["a relative chain", `${B}/a?st=302&loc=${encodeURIComponent(`/b?st=307&loc=${encodeURIComponent("../c")}`)}`, {}],
  ];
  const outcome = async (f) => {
    seen.length = 0;
    try {
      const r = await f();
      return { status: r.status, url: r.url, redirected: r.redirected, body: await r.text(), seen: [...seen] };
    } catch (e) {
      return { error: `${e.name}: ${e.message} / ${e.cause?.message ?? ""}`, seen: [...seen] };
    }
  };
  try {
    for (const [name, url, opts] of CASES) {
      const native = await outcome(() => fetch(url, opts));
      const ours = await outcome(() => safeFetch(url, opts));
      assert.deepEqual(ours, native, name);
    }
    /* A Location ending in spaces or a tab: fetch fails before any further hop.
       Its cause text is an undici internal ("Cannot create property 'hash' ..."),
       so the failure and every request the server saw are compared, and ours
       must name the reason plainly. */
    for (const p of ["/pad-trail", "/pad-both", "/pad-tab"]) {
      const native = await outcome(() => fetch(`${B}${p}`));
      const ours = await outcome(() => safeFetch(`${B}${p}`));
      assert.match(native.error ?? "", /^TypeError: fetch failed \//, `fetch fails on ${p}`);
      assert.equal(ours.error, "TypeError: fetch failed / Invalid URL", p);
      assert.deepEqual(ours.seen, native.seen, p);
    }
  } finally { srv.close(); }
});
