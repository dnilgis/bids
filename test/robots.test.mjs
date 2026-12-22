/* robots.txt groups that name us apply, under any name of ours (the checker on bids #68, Dec 22, 2026).
 *
 * The first lib/robots.mjs matched a group only when its agent was a prefix of "agsist", so a site that wrote
 * `User-agent: agsist-bidreader` or `User-agent: AGSIST/1.0` and `Disallow: /` was read anyway.
 *
 *   node --test test/robots.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { groupsFor, pathAllowedFor, ourNames, mayRead } from "../lib/robots.mjs";
import { UA } from "../lib/ua.mjs";

const NAMES = ["AGSIST/1.0", "AGSIST", "agsist", "agsist-bidreader", "Agsist-BidReader", "AGSIST-BIDREADER", "agsist/2.0"];

test("Disallow: / under each name of ours shuts us out, whatever the letter case", () => {
  for (const n of NAMES) {
    const txt = `User-agent: *\nAllow: /\n\nUser-agent: ${n}\nDisallow: /\n`;
    assert.equal(pathAllowedFor(txt, "/grain/cash-bids/"), false, `User-agent: ${n}`);
    assert.equal(pathAllowedFor(txt, "/"), false, `User-agent: ${n}`);
  }
});

test("a group naming us with others in it applies too, and our group beats *", () => {
  const txt = "User-agent: googlebot\nUser-agent: agsist-bidreader\nDisallow: /bids\n\nUser-agent: *\nDisallow: /\n";
  assert.equal(pathAllowedFor(txt, "/bids/today"), false);
  assert.equal(pathAllowedFor(txt, "/about"), true, "our own group replaces *, as RFC 9309 says");
  assert.deepEqual(groupsFor(txt).map((r) => r.value), ["/bids"]);
});

test("a group for someone else does not apply to us", () => {
  for (const n of ["googlebot", "agsist-other-bot", "bingbot", "GPTBot"]) {
    const txt = `User-agent: ${n}\nDisallow: /\n`;
    assert.equal(pathAllowedFor(txt, "/x"), true, `User-agent: ${n}`);
  }
});

test("our names come from the label we send", () => {
  const names = ourNames();
  assert.match(UA, /^AGSIST\/1\.0 agsist-bidreader /);
  for (const n of ["agsist", "agsist/1.0", "agsist-bidreader"]) assert.ok(names.includes(n), n);
});

test("mayRead says no for a site whose robots.txt names agsist-bidreader", async () => {
  const fake = async () => ({ ok: true, status: 200, text: async () => "User-agent: agsist-bidreader\nDisallow: /\n" });
  const r = await mayRead("https://elevator.example/grain/cash-bids/", new Map(), fake);
  assert.equal(r.ok, false);
});
