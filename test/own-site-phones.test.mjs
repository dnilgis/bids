/* AN ELEVATOR'S PHONE FROM ITS OWN WEBSITE, AND ONLY THERE -- 2026-12-22.
 *
 * lib/own-site-phones.mjs and scripts/own-site-phones.mjs, on real cases:
 * the two fixtures in test/fixtures/own-site/ are trimmed from pages already
 * captured in fixtures/ (no new fetch), with 555 numbers. Every network call
 * here is a fake: nothing leaves the machine.
 *
 *   node --test test/own-site-phones.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, readdirSync, mkdtempSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { notOwnSite, targets, findNumbers, decide, nextPages, ownSiteSourced, isBotPage, NOT_OWN_HOSTS, KIND }
  from "../lib/own-site-phones.mjs";
import { areaCodeFits, STATE_AREA_CODES } from "../lib/area-codes.mjs";
import { readSite, run, LEDGER } from "../scripts/own-site-phones.mjs";
import { HostGate } from "../lib/hostgate.mjs";
import { UA } from "../lib/ua.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const fx = (n) => readFileSync(join(ROOT, "test/fixtures/own-site", n), "utf8");
const COOP = fx("coop-locations.html");
const HOME = fx("single-elevator-home.html");

/* ── whose site ─────────────────────────────────────────────────────────── */

test("a bid platform, a data vendor, a directory or a social site is never the elevator's own site", () => {
  for (const u of ["https://adm.gradable.com/market/Patoka--IL", "https://poet.gradable.com/", "https://gradable.com/",
    "https://agstate.agricharts.com/markets/cash.php", "https://www.barchart.com/x", "https://dtn.cfscoop.com/index.cfm",
    "https://smithfieldgrain.o.bushelsites.com/", "https://poetbiorefining-ashton.aghost.net/", "https://www.facebook.com/somecoop",
    "https://m.facebook.com/somecoop", "https://www.yelp.com/biz/x", "https://somecoop.wixsite.com/home", "https://grainbids.com/x",
    "https://www.stonehedgeinc.com/", "http://10.0.0.1/", "ftp://somecoop.com/", "not a url", "", null])
    assert.notEqual(notOwnSite(u), "", `${u} passed as an own site`);
  for (const u of ["https://rivervalleycoop.com/", "https://www.heartlandcoop.com/grain", "http://jorgensenfe.com/cash-bids",
    "https://www.landus.ag/", "https://cfscoop.com/"])
    assert.equal(notOwnSite(u), "", `${u} is the company's own domain`);
  assert.ok(NOT_OWN_HOSTS.includes("gradable.com") && NOT_OWN_HOSTS.includes("agricharts.com"));
});

test("which places: listed, no phone anywhere on the place, an own site, never a site that said no", () => {
  const m = (id, o) => ({ id, operator: "Acme Coop", state: "IA", location: id, enabled: true, ...o });
  const manifests = [
    m("a-one", { website: "https://acmecoop.com/bids" }),
    m("a-two", { website: "https://www.acmecoop.com/" }),
    m("a-phone", { website: "https://acmecoop.com/", phone: "319-555-0101" }),
    m("a-sib", { website: "https://acmecoop.com/" }),                       // its place has a board with a phone
    m("a-vendor", { website: "https://acme.agricharts.com/markets/cash.php" }),
    m("a-gradable", { website: "https://adm.gradable.com/market/X--IA" }),
    m("a-unlisted", { website: "https://acmecoop.com/" }),
    m("a-retired", { website: "https://acmecoop.com/", retired: true }),
    m("a-ca", { website: "https://acmecoop.ca/", country: "CA" }),
    m("b-refused", { website: "https://bcoop.com/" }),
    m("c-down", { website: "https://ccoop.com/" }),
  ];
  const merged = ["a-one", "a-two", "a-phone", "a-vendor", "a-gradable", "a-retired", "a-ca", "b-refused", "c-down"]
    .map((id) => ({ place: "p-" + id, bids: [{ source: id }] }));
  merged.push({ place: "p-sib", bids: [{ source: "a-sib" }, { source: "a-phone" }] });
  const ledger = { hosts: { "bcoop.com": { status: "refused", on: "2026-12-22" }, "ccoop.com": { status: "unreachable", on: "2026-12-22" } } };
  const { sites, counts } = targets({ manifests, merged, ledger });
  assert.deepEqual(sites.map((s) => [s.host, s.ids]), [["acmecoop.com", ["a-one", "a-two"]], ["ccoop.com", ["c-down"]]]);
  assert.equal(counts.hasPhone, 1);
  assert.equal(counts.placeHasPhone, 1);
  assert.equal(counts.noOwnSite, 2, "the AgriCharts and Gradable boards are not asked");
  assert.equal(counts.askedBefore, 1, "a refusal is never asked again; an unreachable site may be");
  assert.equal(counts.notUS, 1);
  assert.equal(counts.retired, 1);
});

/* ── the numbers on a page ──────────────────────────────────────────────── */

test("the co-op's locations page: each town its own number, never a staff line, a cell or the head office", () => {
  const hits = findNumbers(COOP);
  const by = (d) => hits.filter((h) => h.digits === d);
  assert.ok(by("3095550131").every((h) => h.person), "a staff member's office line is beside their name");
  assert.ok(by("5635550132").every((h) => h.person));
  assert.ok(by("5635550133").every((h) => h.person), "a staff member's cell");
  assert.ok(by("5635550101").every((h) => !h.person && !h.fax));
  assert.equal(by("5635550101").length, 1, "a tel: link and its own text are one number");
  assert.ok(!hits.some((h) => h.digits === "3095550177" && /model/.test(h.context)), "script text is not read");

  const tg = [
    { id: "rv-dewitt", operator: "River Valley Coop", location: "DeWitt", state: "IA" },
    { id: "rv-altona", operator: "River Valley Coop", location: "Altona", state: "IL" },
    { id: "rv-bradford", operator: "River Valley Coop", location: "Bradford", state: "IL" },
  ];
  const url = "https://coop.example/locations";
  const d = decide({ pages: [{ url, html: COOP }], targets: tg, readOn: "2026-12-22" });
  assert.deepEqual(d.fill.get("rv-dewitt"), { phone: "563-555-0101",
    phoneSource: { kind: KIND, url, readOn: "2026-12-22", label: "DeWitt, IA 52742" } });
  assert.equal(d.fill.get("rv-altona")?.phone, "309-555-0102");
  assert.equal(d.fill.has("rv-bradford"), false, "a town printed with no number gets none, not the head office's");
  assert.match(d.unsure.get("rv-bradford"), /no number printed under this town/);
  const all = [...d.fill.values()].map((f) => f.phone).join(" ");
  for (const n of ["309-555-0131", "563-555-0132", "563-555-0133", "309-555-0177"]) assert.ok(!all.includes(n), `${n} was used`);
});

test("a one-yard elevator's home page: the Call Us line; never the fax, never the manager's cell", () => {
  const hits = findNumbers(HOME);
  assert.ok(hits.find((h) => h.digits === "5175550111").fax, "the fax line is a fax");
  assert.ok(hits.find((h) => h.digits === "5175550199").person, "the cell beside a name is a person's");
  const d = decide({ pages: [{ url: "https://elev.example/", html: HOME }],
    targets: [{ id: "jfe", operator: "Example Farmers Elevator", location: "Williamston", state: "MI" }], readOn: "2026-12-22" });
  assert.deepEqual(d.fill.get("jfe"), { phone: "517-555-0110",
    phoneSource: { kind: KIND, url: "https://elev.example/", readOn: "2026-12-22", label: "Call Us" } });
  assert.equal(d.counts.fax, 1);
  assert.equal(d.counts.person, 1);
  /* The fax alone on a page is no number at all. */
  const faxOnly = `<p>Fax: 517-555-0111</p><p>Fax <a href="tel:5175550112">517-555-0112</a></p>`;
  assert.equal(decide({ pages: [{ url: "https://x.example/", html: faxOnly }],
    targets: [{ id: "f", location: "Williamston", state: "MI" }], readOn: "2026-12-22" }).fill.size, 0);
});

test("a person's line in other shapes is withheld; a business line in other shapes is kept", () => {
  const one = (html, state = "IA") => decide({ pages: [{ url: "https://x.example/", html }],
    targets: [{ id: "t", location: "Town", state }], readOn: "2026-12-22" }).fill.get("t")?.phone ?? null;
  assert.equal(one(`<p>John Smith 319-555-0140</p>`), null, "a name and a number");
  assert.equal(one(`<p>Mobile: 319-555-0141</p>`), null);
  assert.equal(one(`<div class="staff-member"><h4>Pat Q. Doe</h4><a href="tel:3195550142">Call</a></div>`), null);
  assert.equal(one(`<ul><li itemprop="name">Kim Roe</li><li>Direct: 319-555-0143</li></ul>`), null);
  assert.equal(one(`<p>Grain Office: (319) 555-0150</p>`), "319-555-0150");
  assert.equal(one(`<p>Phone 319.555.0151</p>`), "319-555-0151");
  assert.equal(one(`<a href="tel:+1-319-555-0152">Call the elevator</a>`), "319-555-0152");
  /* A grain line wins over the office line; two grain lines are no answer. */
  assert.equal(one(`<p>Office: 319-555-0160</p><p>Grain: 319-555-0161</p>`), "319-555-0161");
  assert.equal(one(`<p>Grain: 319-555-0162</p><p>Grain desk: 319-555-0163</p>`), null);
  /* Another department's line is not the elevator's. */
  assert.equal(one(`<p>Agronomy: 319-555-0170</p>`), null);
  assert.equal(one(`<p>Propane: 319-555-0171</p><p>Office: 319-555-0172</p>`), "319-555-0172");
});

test("a number whose area code does not ring in the elevator's state is withheld", () => {
  assert.equal(areaCodeFits("7152894366", "WI"), true);
  assert.equal(areaCodeFits("7122894056", "WI"), false, "the Cadott case: an Iowa number on a Wisconsin row");
  assert.equal(areaCodeFits("8005550100", "IA"), false, "toll-free says nothing about where the yard is");
  assert.equal(areaCodeFits("3195550100", "ON"), false, "a province is not in the table");
  for (const s of ["IA", "IL", "MN", "NE", "KS", "ND", "SD", "WI", "IN", "OH", "MO", "MI"]) assert.ok(STATE_AREA_CODES[s].size >= 1, s);
  const d = decide({ pages: [{ url: "https://x.example/", html: `<p>Office: 712-555-0101</p>` }],
    targets: [{ id: "cadott", location: "Cadott", state: "WI" }], readOn: "2026-12-22" });
  assert.equal(d.fill.size, 0);
  assert.equal(d.counts.areaCode, 1);
});

test("the next pages: a linked contact page and a locations or about page, on the same site only, never a login", () => {
  assert.deepEqual(nextPages(COOP, "https://coop.example/"), ["https://coop.example/contact-us", "https://coop.example/locations"]);
  assert.deepEqual(nextPages(HOME, "https://elev.example/"), ["https://elev.example/contact", "https://elev.example/about"]);
  assert.deepEqual(nextPages(`<a href="https://www.facebook.com/contact">Contact</a>`, "https://elev.example/"),
    ["https://elev.example/contact", "https://elev.example/about"], "a contact link on another site is not followed");
});

/* ── the reading, on fakes ──────────────────────────────────────────────── */

/* A fake web: url -> { status, body, headers }. Records every request and its label. */
function fakeWeb(pages) {
  const asked = [];
  const f = async (url, opts = {}) => {
    asked.push({ url, ua: opts.headers?.["user-agent"], redirect: opts.redirect });
    const p = pages[url] ?? { status: 404, body: "" };
    const headers = new Map(Object.entries({ "content-type": "text/html", ...(p.headers ?? {}) }));
    return { status: p.status ?? 200, ok: (p.status ?? 200) < 300, url, headers: { get: (k) => headers.get(k.toLowerCase()) ?? null },
      text: async () => p.body ?? "" };
  };
  f.asked = asked;
  return f;
}
const clockGate = () => {
  let t = 1_000_000;
  const waits = [];
  const gate = new HostGate({ now: () => t, sleep: async (ms) => { waits.push(ms); t += ms; }, spaced: () => true });
  return { gate, waits, tick: (ms) => { t += ms; } };
};
const site = (host) => ({ host, start: `https://${host}/bids`, ids: ["x"], states: ["MI"] });

test("robots.txt first; a site that disallows us is not read at all", async () => {
  const web = fakeWeb({ "https://elev.example/robots.txt": { body: "User-agent: agsist\nDisallow: /\n\nUser-agent: *\nAllow: /\n" },
    "https://elev.example/": { body: HOME } });
  const { gate } = clockGate();
  const r = await readSite(site("elev.example"), { fetchImpl: web, gate });
  assert.equal(r.status, "robots");
  assert.deepEqual(web.asked.map((a) => a.url), ["https://elev.example/robots.txt"]);
  /* A group that names our label as the site saw it in its log is ours too. */
  const web2 = fakeWeb({ "https://elev.example/robots.txt": { body: "User-agent: agsist-bidreader\nDisallow: /\n" },
    "https://elev.example/": { body: HOME } });
  assert.equal((await readSite(site("elev.example"), { fetchImpl: web2, gate: clockGate().gate })).status, "robots");
  assert.equal(web2.asked.length, 1);
  /* A path the site closes is skipped; the rest of the site is read. */
  const web3 = fakeWeb({ "https://elev.example/robots.txt": { body: "User-agent: *\nDisallow: /contact\n" },
    "https://elev.example/": { body: HOME }, "https://elev.example/about": { body: "<p>About</p>" } });
  const r3 = await readSite(site("elev.example"), { fetchImpl: web3, gate: clockGate().gate });
  assert.equal(r3.status, "read");
  assert.ok(!web3.asked.some((a) => a.url.endsWith("/contact")), "the closed page is never asked");
});

test("a 403, a 429 or a bot check is a no, written down, and the site is never asked again", async () => {
  for (const [name, page] of [["403", { status: 403, body: "Forbidden" }], ["429", { status: 429, body: "" }],
    ["bot check", { body: "<title>Just a moment...</title><script src=/cdn-cgi/challenge-platform/x></script>" }]]) {
    const web = fakeWeb({ "https://elev.example/robots.txt": { status: 404 }, "https://elev.example/": page });
    const r = await readSite(site("elev.example"), { fetchImpl: web, gate: clockGate().gate });
    assert.equal(r.status, "refused", name);
    assert.equal(web.asked.length, 2, `${name}: nothing after the no`);
  }
  assert.ok(isBotPage("<title>Just a moment...</title>"));
  assert.ok(!isBotPage(`<form><div class="g-recaptcha" data-sitekey="x"></div></form>`), "a form's reCAPTCHA is not a bot check");
  /* A robots.txt answered with 403 is the site saying no as well. */
  const web = fakeWeb({ "https://elev.example/robots.txt": { status: 403 } });
  assert.equal((await readSite(site("elev.example"), { fetchImpl: web, gate: clockGate().gate })).status, "robots");
});

test("one request at a time per host, ten seconds apart, every request labelled AGSIST/1.0, at most three pages", async () => {
  const web = fakeWeb({ "https://elev.example/robots.txt": { body: "User-agent: *\nDisallow: /login\n" },
    "https://elev.example/": { body: HOME }, "https://elev.example/contact": { body: "<p>Contact</p>" },
    "https://elev.example/about": { body: "<p>About</p>" } });
  const { gate, waits } = clockGate();
  const r = await readSite(site("elev.example"), { fetchImpl: web, gate });
  assert.equal(r.status, "read");
  assert.deepEqual(r.pages.map((p) => p.url), ["https://elev.example/", "https://elev.example/contact", "https://elev.example/about"]);
  assert.equal(web.asked.length, 4, "robots.txt and three pages");
  assert.ok(web.asked.every((a) => a.ua === UA && /^AGSIST\/1\.0 /.test(a.ua)));
  assert.ok(web.asked.slice(1).every((a) => a.redirect === "manual"), "redirects are followed by hand");
  assert.equal(waits.length, 3);
  assert.ok(waits.every((w) => w >= 10_000), "each request after the first waits out the ten seconds");
});

test("a redirect to another site is not followed", async () => {
  const web = fakeWeb({ "https://elev.example/robots.txt": { status: 404 },
    "https://elev.example/": { status: 301, headers: { location: "https://www.facebook.com/elev" } } });
  const r = await readSite(site("elev.example"), { fetchImpl: web, gate: clockGate().gate });
  assert.equal(r.status, "offsite");
  assert.ok(!web.asked.some((a) => /facebook/.test(a.url)));
});

/* ── the run, on a scratch tree ─────────────────────────────────────────── */

function scratch() {
  const t = mkdtempSync(join(tmpdir(), "own-site-"));
  for (const d of ["sources", "data/merged", "geocodes"]) mkdirSync(join(t, d), { recursive: true });
  const src = (o) => writeFileSync(join(t, "sources", o.id + ".json"), JSON.stringify({ platform: "test", enabled: true, note: "", ...o }, null, 2) + "\n");
  src({ id: "elev-williamston", operator: "Example Farmers Elevator", location: "Williamston", state: "MI", website: "https://elev.example/bids", phone: null });
  src({ id: "elev-kept", operator: "Kept Grain", location: "Mason", state: "MI", website: "https://kept.example/", phone: "517-555-0120" });
  src({ id: "no-site", operator: "Refused Coop", location: "Lansing", state: "MI", website: "https://nope.example/", phone: null });
  src({ id: "vendor", operator: "Vendor Grain", location: "Okemos", state: "MI", website: "https://vg.agricharts.com/x", phone: null });
  for (const id of ["elev-williamston", "elev-kept", "no-site", "vendor"])
    writeFileSync(join(t, "data/merged", id + ".json"), JSON.stringify({ place: id, phone: null, bids: [{ source: id }] }));
  writeFileSync(join(t, "geocodes/places.json"), JSON.stringify({ registry: {} }));
  return t;
}

test("the run fills a phone with its source, never touches a phone already there, and logs counts only", async () => {
  const t = scratch();
  try {
    const web = fakeWeb({ "https://elev.example/robots.txt": { status: 404 }, "https://elev.example/": { body: HOME },
      "https://nope.example/robots.txt": { status: 404 }, "https://nope.example/": { status: 403 },
      "https://kept.example/robots.txt": { status: 404 }, "https://kept.example/": { body: `<p>Office: 517-555-0121</p>` } });
    const lines = [];
    const s = await run({ root: t, fetchImpl: web, today: "2026-12-22", read: true, gapMs: 0, log: (l) => lines.push(l) });
    assert.equal(s.filled, 1);
    assert.equal(s.refused, 1);
    assert.ok(!web.asked.some((a) => /kept\.example|agricharts/.test(a.url)), "a board with a phone, and a vendor's host, are never asked");
    const m = JSON.parse(readFileSync(join(t, "sources/elev-williamston.json"), "utf8"));
    assert.equal(m.phone, "517-555-0110");
    assert.deepEqual(m.phoneSource, { kind: "own-site", url: "https://elev.example/", readOn: "2026-12-22", label: "Call Us" });
    assert.equal(JSON.parse(readFileSync(join(t, "sources/elev-kept.json"), "utf8")).phone, "517-555-0120");
    const ledger = JSON.parse(readFileSync(join(t, LEDGER), "utf8"));
    assert.equal(ledger.hosts["nope.example"].status, "refused");
    assert.equal(ledger.hosts["elev.example"].status, "read");
    assert.deepEqual(ledger.hosts["elev.example"].filled, ["elev-williamston"]);
    assert.doesNotMatch(JSON.stringify(ledger), /\d{3}[-. )]+\d{3}[-. ]\d{4}|\d{10}/, "the ledger carries no number");
    assert.doesNotMatch(lines.join("\n"), /\d{3}[-. )]+\d{3}[-. ]\d{4}|example/, "the log carries counts, not numbers or sites");
    assert.ok(ownSiteSourced(m, ledger), "the manifest's claim is backed by the run that made it");

    /* A second run asks nobody it asked: the refusal stands, and the filled board has its phone. */
    const again = fakeWeb({});
    const s2 = await run({ root: t, fetchImpl: again, today: "2026-12-23", read: true, gapMs: 0, log: () => {} });
    assert.equal(again.asked.length, 0);
    assert.equal(s2.askedBefore, 1, "the refused site");
    assert.equal(s2.targets, 0);
  } finally { rmSync(t, { recursive: true, force: true }); }
});

test("a number that differs from the licence roll's for the same business and town is reported, not filled", async () => {
  const t = scratch();
  try {
    writeFileSync(join(t, "geocodes/places.json"), JSON.stringify({ registry: {
      "MI|examplefarmerselevator|williamston": { phone: "517-555-0190", operator: "Example Farmers Elevator", location: "Williamston", state: "MI" } } }));
    const web = fakeWeb({ "https://elev.example/robots.txt": { status: 404 }, "https://elev.example/": { body: HOME } });
    const s = await run({ root: t, fetchImpl: web, today: "2026-12-22", read: true, gapMs: 0, log: () => {} });
    assert.equal(s.filled, 0);
    assert.equal(s.conflicts, 1);
    assert.equal(JSON.parse(readFileSync(join(t, "sources/elev-williamston.json"), "utf8")).phone, null);
  } finally { rmSync(t, { recursive: true, force: true }); }
});

test("without --read the run counts and asks nothing", async () => {
  const t = scratch();
  try {
    const web = fakeWeb({});
    const s = await run({ root: t, fetchImpl: web, today: "2026-12-22", log: () => {} });
    assert.equal(web.asked.length, 0);
    assert.equal(s.targets, 2);
    assert.equal(s.noOwnSite, 1);
    assert.equal(existsSync(join(t, LEDGER)), false);
  } finally { rmSync(t, { recursive: true, force: true }); }
});

/* ── the provenance check the roster guard uses ─────────────────────────── */

test("an own-site claim stands only where the run that read the site backs it", () => {
  const m = { id: "e", website: "https://elev.example/bids", phone: "517-555-0110",
    phoneSource: { kind: "own-site", url: "https://elev.example/contact", readOn: "2026-12-22", label: "Call Us" } };
  const ledger = { hosts: { "elev.example": { status: "read", on: "2026-12-22", filled: ["e"] } } };
  assert.equal(ownSiteSourced(m, ledger), true);
  assert.equal(ownSiteSourced(m, { hosts: {} }), false, "no run read that site");
  assert.equal(ownSiteSourced(m, { hosts: { "elev.example": { ...ledger.hosts["elev.example"], filled: [] } } }), false, "the run did not fill it");
  assert.equal(ownSiteSourced(m, { hosts: { "elev.example": { ...ledger.hosts["elev.example"], on: "2026-12-21" } } }), false, "another day");
  assert.equal(ownSiteSourced({ ...m, phoneSource: { ...m.phoneSource, url: "https://vg.agricharts.com/elev" } }, ledger), false, "a page off the site");
  assert.equal(ownSiteSourced({ ...m, phoneSource: "the elevator's own site" }, ledger), false, "words alone");
  assert.equal(ownSiteSourced({ ...m, phone: null }, ledger), false);
});

test("every manifest that says its phone came from its own site is backed by the run that read it", () => {
  const ledger = existsSync(join(ROOT, LEDGER)) ? JSON.parse(readFileSync(join(ROOT, LEDGER), "utf8")) : { hosts: {} };
  const bad = [];
  for (const f of readdirSync(join(ROOT, "sources")).filter((n) => n.endsWith(".json"))) {
    const m = JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8"));
    if (m.phoneSource == null) continue;
    if (!ownSiteSourced(m, ledger)) bad.push(f);
  }
  assert.deepEqual(bad, [], "own-site claims no run record backs (file names only)");
});

/* ── the workflow: once, by hand, guards first ──────────────────────────── */

test("the workflow runs only by hand, checks these rules before it asks, and commits through the shared push", () => {
  const y = readFileSync(join(ROOT, ".github/workflows/own-site-phones.yml"), "utf8");
  assert.match(y, /^on:\n\s+workflow_dispatch:/m);
  assert.doesNotMatch(y, /schedule:|cron:|push:|pull_request:/);
  const guard = y.indexOf("node --test test/own-site-phones.test.mjs"), ask = y.indexOf("node scripts/own-site-phones.mjs --read");
  assert.ok(guard > 0 && ask > guard, "the rules are tested before anything is asked");
  assert.match(y, /uses: \.\/\.github\/actions\/engine/);
  assert.match(y, /commit-and-push\.sh/);
  assert.doesNotMatch(y, /gradable/i);
});
