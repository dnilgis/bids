/* gradable.com is closed as a host, not only as a platform (2026-12-22): the discover
 * sweep asks adm.com, poet.com and POET's own sites, and a browser loading one of those
 * follows its redirects and loads what it frames, which can be poet.gradable.com or
 * adm.gradable.com. lib/stopped-hosts.mjs names the host; the browser reads block it,
 * robots.txt never asks it, and the sweep neither starts on it nor follows to it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STOPPED_HOSTS, STOPPED_HOST_URLS, stoppedHostOf } from "../lib/stopped-hosts.mjs";
import { robotsFor, mayRead } from "../lib/robots.mjs";
import { robotsFor as pagesRobotsFor, allowedBy } from "../scripts/capture-pages.mjs";
import { stoppedOf } from "../lib/sources.mjs";

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the host and every subdomain are stopped; a look-alike is not", () => {
  assert.deepEqual(STOPPED_HOSTS, ["gradable.com"]);
  assert.ok(stoppedOf("gradable"), "the host list and PLATFORM_STOPPED say the same thing");
  for (const u of ["https://gradable.com/", "https://poet.gradable.com/market/Big-Stone-City--SD",
                   "http://ADM.Gradable.com/market", "https://api.adm.gradable.com./x"])
    assert.equal(stoppedHostOf(u), "gradable.com", u);
  for (const u of ["https://notgradable.com/", "https://gradable.com.example.net/", "https://poet.com/grain",
                   "https://www.adm.com/", "https://example.org/?next=https://poet.gradable.com/", "not a url"])
    assert.equal(stoppedHostOf(u), null, u);
  assert.deepEqual(STOPPED_HOST_URLS, ["*://gradable.com/*", "*://*.gradable.com/*", "*://gradable.com:*", "*://*.gradable.com:*"]);
});

test("every browser read blocks the stopped host, the reset included", () => {
  const cdp = src("lib/cdp.mjs");
  const calls = [...cdp.matchAll(/Network\.setBlockedURLs",\s*\{\s*urls:\s*\[([\s\S]*?)\]\s*,?\s*\}/g)].map((m) => m[1]);
  assert.ok(calls.length >= 5, `found ${calls.length} block lists`);
  for (const c of calls) assert.match(c, /\.\.\.STOPPED_HOST_URLS\s*$/, `a block list without the stopped host: [${c.trim()}]`);
  assert.match(cdp, /import \{[^}]*\bSTOPPED_HOST_URLS\b[^}]*\} from "\.\/stopped-hosts\.mjs";/);
  /* And the whole browser: the resolver rules, the request layer in every frame, and what is kept. */
  assert.match(cdp, /^\s+HOST_RESOLVER_RULES,$/m);
  assert.match(cdp, /withSocket\(pageWs, WS, timeoutMs, \(send, on\) => body\(send, guardStopped\(send, on\)\)\)/);
});

test("robots.txt is never asked of a stopped host, and a redirect cannot lead there", async () => {
  const asked = [];
  const none = async (u) => { asked.push(u); throw new Error("must not be asked"); };
  const r = await robotsFor("https://poet.gradable.com", new Map(), none);
  assert.equal(r.closed, true);
  assert.match(r.error, /gradable\.com is a host we stopped reading/);
  assert.deepEqual(asked, []);
  const m = await mayRead("https://adm.gradable.com/market", new Map(), none);
  assert.equal(m.ok, false);
  assert.deepEqual(asked, []);

  /* poet.com/robots.txt answering 301 to poet.gradable.com: the hop is not taken. */
  const hops = [];
  const redirecting = async (u, o) => {
    hops.push([u, o.redirect]);
    return { ok: false, status: 301, headers: new Headers({ location: "https://poet.gradable.com/robots.txt" }), text: async () => "" };
  };
  const r2 = await robotsFor("https://poet.com", new Map(), redirecting);
  assert.equal(r2.closed, true);
  assert.match(r2.error, /redirects to gradable\.com, a host we stopped reading/);
  assert.deepEqual(hops, [["https://poet.com/robots.txt", "manual"]]);

  /* An ordinary redirect is still followed, by hand. */
  const seen = [];
  const ordinary = async (u) => {
    seen.push(u);
    return u === "http://www.example.com/robots.txt"
      ? { ok: false, status: 301, headers: new Headers({ location: "https://www.example.com/robots.txt" }), text: async () => "" }
      : { ok: true, status: 200, headers: new Headers(), text: async () => "User-agent: *\nDisallow: /private\n" };
  };
  const r3 = await robotsFor("http://www.example.com", new Map(), ordinary);
  assert.deepEqual(seen, ["http://www.example.com/robots.txt", "https://www.example.com/robots.txt"]);
  assert.equal(r3.closed, false);
  assert.match(r3.text, /Disallow: \/private/);
});

test("the sweep checks the host before robots.txt and before following a link", () => {
  const d = src("scripts/discover.mjs");
  const top = d.indexOf("const stoppedHost = stoppedHostOf(pageUrl);");
  assert.ok(top > 0 && top < d.indexOf("const may = await mayRead(pageUrl, robotsCache);"),
    "a stopped host must be skipped before its robots.txt is asked");
  assert.match(d.slice(top, top + 300), /continue;/);
  const follow = d.indexOf("if (stoppedHostOf(next))");
  assert.ok(follow > 0 && follow < d.indexOf("const mayNext = await mayRead(next, robotsCache);"));
});

test("capture-pages: a robots.txt on, or redirecting to, a stopped host closes the site, as lib/robots.mjs does", async () => {
  const asked = [];
  const to = (location) => async (u, o) => {
    asked.push([u, o.redirect]);
    return { ok: false, status: 302, headers: new Headers({ location }), text: async () => "" };
  };
  const r = await pagesRobotsFor("https://www.poetgrain.example", new Map(), to("https://poet.gradable.com/robots.txt"));
  assert.equal(r.unreachable, true);
  assert.match(r.error, /redirects to gradable\.com/);
  assert.equal(allowedBy(r, "https://www.poetgrain.example/bids"), false);
  assert.deepEqual(asked, [["https://www.poetgrain.example/robots.txt", "manual"]]);
  const direct = await pagesRobotsFor("https://adm.gradable.com", new Map(), to("/x"));
  assert.equal(allowedBy(direct, "https://adm.gradable.com/market"), false);
  assert.equal(asked.length, 1, "the stopped host itself was asked");
  /* Any other failure still allows, as before. */
  const down = await pagesRobotsFor("https://co.example", new Map(), async () => { throw new Error("no answer"); });
  assert.equal(allowedBy(down, "https://co.example/bids"), true);
});
