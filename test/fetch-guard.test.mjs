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
import { safeFetch, StoppedHostError } from "../lib/safe-fetch.mjs";
import { fetchWithin } from "../lib/deadline.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const walk = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? walk(p) : /\.(mjs|js|cjs)$/.test(n) ? [p] : [];
});
const FILES = [...walk(join(ROOT, "scripts")), ...walk(join(ROOT, "lib"))]
  .map((p) => relative(ROOT, p).split("\\").join("/")).sort();

/* Comments say "fetch()" all the time; code is what is checked. */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
                         .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");

/* The only calls that may stay, each for a reason a person can check:
   lib/cdp.mjs talks to the browser it launched, on 127.0.0.1, and hands one fetch
   to the page itself, which the page makes under the browser's block list. */
const ALLOWED = [
  ["lib/safe-fetch.mjs", /.*/],
  ["lib/cdp.mjs", /fetch\(`http:\/\/127\.0\.0\.1:\$\{port\}\/json\/(list|version)`\)/],
  ["lib/cdp.mjs", /fetch\(\$\{JSON\.stringify\(target\)\}/],
];
const allowed = (file, line) => ALLOWED.some(([f, re]) => f === file && re.test(line));

test("no reader calls fetch(), or an injected fetch, except through safeFetch", () => {
  assert.ok(FILES.length > 100 && FILES.includes("scripts/poll.mjs") && FILES.includes("lib/robots.mjs"), `${FILES.length} files`);
  const bad = [];
  for (const f of FILES) {
    /* The one form allowed: an injected fetch's default, which is then only handed to safeFetch. */
    const lines = code(readFileSync(join(ROOT, f), "utf8"))
      .replace(/\b(fetchImpl|fetchFn|impl)\s*=\s*globalThis\.fetch(?![\w$])/g, "$1 = DEFAULT_FETCH").split("\n");
    lines.forEach((line, i) => {
      if (allowed(f, line)) return;
      const hits = [
        [/(?<![\w.$])(?<!async\s+)fetch\s*\(/, "calls fetch() directly"],
        [/(?<![\w.$])(fetchImpl|fetchFn|impl)\s*\(/, "calls an injected fetch directly"],
        [/globalThis\.fetch(?![\w$])/, "uses globalThis.fetch other than as the default an injected fetch starts from"],
        [/=\s*fetch(?![\w$])/, "defaults to the bare fetch (use globalThis.fetch with safeFetch)"],
        [/[(,]\s*fetch\s*[,)]/, "hands the bare fetch to something"],
        [/from\s+["'](node:)?(https?|http2|net|undici)["']|require\(\s*["'](node:)?(https?|http2|net|undici)["']\s*\)/, "asks the network without fetch"],
      ].filter(([re]) => re.test(line));
      for (const [, why] of hits) bad.push(`${f}:${i + 1} ${why}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(bad, [], "\n" + bad.join("\n"));
});

test("only lib/cdp.mjs drives a browser, and the TLS sockets left are the mail ones", () => {
  const bad = [];
  for (const f of FILES) {
    if (f === "lib/cdp.mjs") continue;
    const src = code(readFileSync(join(ROOT, f), "utf8"));
    if (/Page\.navigate|remote-debugging-port|puppeteer|playwright|Target\.createTarget/.test(src)) bad.push(`${f}: drives a browser`);
    if (/from\s+["']node:tls["']/.test(src) && !["lib/imap.mjs", "scripts/alert-email.mjs"].includes(f)) bad.push(`${f}: opens TLS sockets`);
  }
  assert.deepEqual(bad, []);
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
  await assert.rejects(safeFetch("https://loop.example/0", {}, impl), /more than 20 redirects/);
  assert.equal(n, 21);
});
