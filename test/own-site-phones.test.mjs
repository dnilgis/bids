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
import { readFileSync, writeFileSync, readdirSync, mkdtempSync, mkdirSync, rmSync, existsSync, cpSync, appendFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { masked, safeUrl, exactUrl, PERSON_PATH, notOwnSite, targets, findNumbers, decide, nextPages, ownSiteSourced, isBotPage, botSign, NOT_OWN_HOSTS, KIND,
  restrictedHosts, townWords, namesAnotherCompany, numberHash, askAgain, REASK_DAYS } from "../lib/own-site-phones.mjs";
import { stoppedOf } from "../lib/sources.mjs";
import { areaCodeFits, STATE_AREA_CODES } from "../lib/area-codes.mjs";
import { readSite, run, settle, hold, reviewText, LEDGER } from "../scripts/own-site-phones.mjs";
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
    "https://www.stonehedgeinc.com/", "https://stonehedge.stonex.com/x", "https://www.stonex.com/", "https://coop.square.site/",
    "https://coop.webflow.io/", "https://coop.github.io/", "https://coop.netlify.app/", "http://10.0.0.1/", "ftp://somecoop.com/", "not a url", "", null])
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

test("the co-op's locations page: a card number with no label is not taken; staff lines and the head office never", () => {
  const hits = findNumbers(COOP);
  const by = (d) => hits.filter((h) => h.digits === d);
  assert.ok(by("3095550131").every((h) => h.person), "a staff member's office line sits in a staff element");
  for (const d of ["5635550132", "5635550133"]) assert.ok(by(d).every((h) => h.why), d);
  assert.equal(by("5635550101").length, 1, "a tel: link and its own text are one number");
  assert.match(by("5635550101")[0].why, /no business label/, "the card prints the number with no label: positive evidence only");
  assert.ok(!hits.some((h) => h.digits === "3095550177" && h.why === ""), "the head office line is not taken");
  const tg = [
    { id: "rv-dewitt", operator: "River Valley Coop", location: "DeWitt", state: "IA" },
    { id: "rv-altona", operator: "River Valley Coop", location: "Altona", state: "IL" },
    { id: "rv-bradford", operator: "River Valley Coop", location: "Bradford", state: "IL" },
  ];
  const d = decide({ pages: [{ url: "https://coop.example/locations", html: COOP }], targets: tg, readOn: "2026-12-22" });
  assert.equal(d.fill.size, 0, "no card says what its number is");
  assert.match(d.unsure.get("rv-bradford"), /no labelled number under this town/);
  /* The same cards with a label are each town's own. */
  const labelled = COOP.replace(/<a href="tel:563-555-0101">/, "Grain Office: <a href=\"tel:563-555-0101\">")
    .replace(/<a href="tel:309-555-0102">/, "Grain Office: <a href=\"tel:309-555-0102\">")
    .replace(/<span class="location-name">(DeWitt|Altona|Bradford), (IA|IL) <\/span>/g, "<h3>$1</h3>");
  const d2 = decide({ pages: [{ url: "https://coop.example/locations", html: labelled }], targets: tg, readOn: "2026-12-22" });
  assert.deepEqual(d2.fill.get("rv-dewitt"), { phone: "563-555-0101",
    phoneSource: { kind: KIND, url: "https://coop.example/locations", readOn: "2026-12-22", label: "Grain Office" } });
  assert.equal(d2.fill.get("rv-altona")?.phone, "309-555-0102");
  assert.equal(d2.fill.has("rv-bradford"), false, "a town printed with no number gets none, not the head office's");
});

test("a one-yard elevator's home page: the Call Us line; never the fax, never the manager's cell", () => {
  const hits = findNumbers(HOME);
  assert.ok(hits.find((h) => h.digits === "5175550111").why, "the fax line is never taken");
  assert.ok(hits.find((h) => h.digits === "5175550199").why, "the manager's cell is never taken");
  const d = decide({ pages: [{ url: "https://elev.example/", html: HOME }],
    targets: [{ id: "jfe", operator: "Example Farmers Elevator", location: "Williamston", state: "MI" }], readOn: "2026-12-22" });
  assert.deepEqual(d.fill.get("jfe"), { phone: "517-555-0110",
    phoneSource: { kind: KIND, url: "https://elev.example/", readOn: "2026-12-22", label: "Call Us" } });
  assert.ok(d.counts.fax >= 1);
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
  assert.equal(one(`<a href="tel:+1-319-555-0152">Call Us</a>`), "319-555-0152");
  assert.equal(one(`<a href="tel:+1-319-555-0153">Call the elevator</a>`), null, "link text that is not a business label");
  /* Two numbers in one block that are not phone and fax: neither (over-withholding is the accepted cost). */
  assert.equal(one(`<p>Office: 319-555-0160</p><p>Grain: 319-555-0161</p>`), null);
  /* Across pages, a grain line wins over an office line. */
  assert.equal(decide({ pages: [{ url: "https://x.example/", html: `<p>Office: 319-555-0160</p>` }, { url: "https://x.example/contact", html: `<p>Grain: 319-555-0161</p>` }],
    targets: [{ id: "t", location: "Town", state: "IA" }], readOn: "2026-12-22" }).fill.get("t")?.phone, "319-555-0161");
  assert.equal(one(`<p>Grain: 319-555-0162</p><p>Grain desk: 319-555-0163</p>`), null);
  /* Another department's line is not the elevator's. */
  assert.equal(one(`<p>Agronomy: 319-555-0170</p>`), null);
  assert.equal(one(`<p>Propane: 319-555-0171</p><p>Office: 319-555-0172</p>`), null, "a department line beside it");
  assert.equal(one(`<div><p>Propane: 319-555-0171</p><p>a</p></div><p>b</p><p>c</p><div><p>Office: 319-555-0172</p><p>d</p></div>`), "319-555-0172",
    "a department's number in a block of its own, far enough off, does not spoil the office line");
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
    return { status: p.status ?? 200, ok: (p.status ?? 200) < 300, url, headers: { get: (k) => headers.get(k.toLowerCase()) ?? null, forEach: (fn) => headers.forEach((v, k) => fn(v, k)) },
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
    assert.deepEqual(ledger.hosts["elev.example"].filled, { "elev-williamston": numberHash("517-555-0110") });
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

test("a site is read for good only once its numbers are committed; if the guard fails it is asked again", async () => {
  const pages = { "https://elev.example/robots.txt": { status: 404 }, "https://elev.example/": { body: HOME },
    "https://nope.example/robots.txt": { status: 404 }, "https://nope.example/": { status: 403 } };
  const file = "sources/elev-williamston.json";
  /* The guard failed: the workflow puts sources/ back and commits the record alone. */
  const t = scratch();
  try {
    const before = readFileSync(join(t, file), "utf8");
    await run({ root: t, fetchImpl: fakeWeb(pages), today: "2026-12-22", read: true, gapMs: 0, log: () => {} });
    const rec = JSON.parse(readFileSync(join(t, LEDGER), "utf8"));
    assert.equal(rec.hosts["elev.example"].committed, false, "read, not yet committed");
    assert.equal(rec.hosts["nope.example"].committed, undefined, "a no is a no at once");
    writeFileSync(join(t, file), before);
    const again = fakeWeb(pages);
    const s2 = await run({ root: t, fetchImpl: again, today: "2026-12-23", read: true, gapMs: 0, log: () => {} });
    assert.ok(again.asked.some((a) => a.url === "https://elev.example/"), "the uncommitted site is asked again");
    assert.ok(!again.asked.some((a) => /nope\.example/.test(a.url)), "the refusal stands");
    assert.equal(s2.filled, 1);
  } finally { rmSync(t, { recursive: true, force: true }); }
  /* The guard passed: the numbers wait on a review branch; while it is open nobody is asked again. */
  const BR = "own-site-phones/2026-12-22";
  const u = scratch();
  try {
    const before = readFileSync(join(u, file), "utf8");
    const out = join(tmpdir(), `own-site-review-${process.pid}.json`);
    await run({ root: u, fetchImpl: fakeWeb(pages), today: "2026-12-22", read: true, gapMs: 0, log: () => {}, reviewOut: out });
    const rv = JSON.parse(readFileSync(out, "utf8")); rmSync(out);
    assert.ok(!readdirSync(join(u, "data")).some((f) => /review/.test(f)), "no review file in the repository");
    assert.deepEqual(Object.keys(rv.boards["elev-williamston"]).sort(), ["headings", "host", "label", "line", "url"], "nothing around the line");
    assert.deepEqual(Object.keys(rv.boards), ["elev-williamston"]);
    assert.equal(rv.boards["elev-williamston"].url, "https://elev.example/");
    assert.match(rv.boards["elev-williamston"].line, /Call Us/);
    assert.ok(Array.isArray(rv.boards["elev-williamston"].headings));
    assert.deepEqual(hold({ root: u, branch: BR, log: () => {} }), { held: 1, settled: 0 });
    assert.throws(() => hold({ root: u, branch: "main", log: () => {} }), /own-site-phones\//);
    /* What main holds meanwhile: the record, the manifest as it was. */
    const filledText = readFileSync(join(u, file), "utf8");
    writeFileSync(join(u, file), before);
    let rec = JSON.parse(readFileSync(join(u, LEDGER), "utf8"));
    assert.equal(rec.hosts["elev.example"].committed, false);
    assert.equal(rec.hosts["elev.example"].review, BR);
    assert.deepEqual(settle({ root: u, open: [BR], log: () => {} }), { settled: 0, dropped: 0, waiting: 1, again: 0 });
    const open = fakeWeb(pages);
    await run({ root: u, fetchImpl: open, today: "2026-12-23", read: true, gapMs: 0, log: () => {} });
    assert.equal(open.asked.length, 0, "a site whose numbers wait on an open review branch is not asked again");
    /* The branch is merged: the number is on disk, and settle marks the site read for good. */
    writeFileSync(join(u, file), filledText);
    assert.deepEqual(settle({ root: u, open: [BR], log: () => {} }), { settled: 1, dropped: 0, waiting: 0, again: 0 });
    rec = JSON.parse(readFileSync(join(u, LEDGER), "utf8"));
    assert.equal(rec.hosts["elev.example"].committed, undefined);
    assert.equal(rec.hosts["elev.example"].review, undefined);
    assert.ok(ownSiteSourced(JSON.parse(readFileSync(join(u, file), "utf8")), rec));
    const again = fakeWeb({});
    await run({ root: u, fetchImpl: again, today: "2026-12-23", read: true, gapMs: 0, log: () => {} });
    assert.equal(again.asked.length, 0);
  } finally { rmSync(u, { recursive: true, force: true }); }
  /* The branch is closed without merging: the site is asked again. */
  const v = scratch();
  try {
    const before = readFileSync(join(v, file), "utf8");
    await run({ root: v, fetchImpl: fakeWeb(pages), today: "2026-12-22", read: true, gapMs: 0, log: () => {} });
    hold({ root: v, branch: BR, log: () => {} });
    writeFileSync(join(v, file), before);
    assert.deepEqual(settle({ root: v, open: [], log: () => {} }), { settled: 0, dropped: 0, waiting: 0, again: 1 });
    const rec = JSON.parse(readFileSync(join(v, LEDGER), "utf8"));
    assert.equal(rec.hosts["elev.example"].committed, false);
    assert.equal(rec.hosts["elev.example"].review, undefined);
    const again = fakeWeb(pages);
    await run({ root: v, fetchImpl: again, today: "2026-12-24", read: true, gapMs: 0, log: () => {} });
    assert.ok(again.asked.some((x) => x.url === "https://elev.example/"), "asked again");
  } finally { rmSync(v, { recursive: true, force: true }); }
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
  const ledger = { hosts: { "elev.example": { host: "elev.example", status: "read", on: "2026-12-22", filled: { e: numberHash("517-555-0110") } } } };
  assert.equal(ownSiteSourced(m, ledger), true);
  assert.equal(ownSiteSourced({ ...m, phone: "517-555-0119" }, ledger), false, "a number changed after the run no longer matches its fingerprint");
  assert.equal(ownSiteSourced(m, { hosts: { "elev.example": { ...ledger.hosts["elev.example"], filled: ["e"] } } }), false, "an id with no fingerprint");
  assert.doesNotMatch(numberHash("517-555-0110"), /5175550110/);
  assert.equal(ownSiteSourced(m, { hosts: {} }), false, "no run read that site");
  assert.equal(ownSiteSourced(m, { hosts: { "elev.example": { ...ledger.hosts["elev.example"], filled: {} } } }), false, "the run did not fill it");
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

/* ── the checker's cases, Dec 22: each must give nothing ────────────────── */

test("a site any of our readers was stopped, paused, refused, rate-limited or bot-checked on is closed, from the data", () => {
  const m = (id, platform, website, o = {}) => ({ id, platform, website, url: website + "bids", operator: id, state: "IA", enabled: true, ...o });
  const manifests = [
    m("stopped", "newcoop", "https://www.stopped.example/"),
    m("refused", "x", "https://refused.example/"),
    m("botcheck", "x", "https://botcheck.example/"),
    m("held", "x", "https://held.example/"),
    m("off", "x", "https://off.example/"),
    m("errored", "x", "https://errored.example/"),
    m("noted", "x", "https://noted.example/", { enabled: false, note: "Paused by the owner after every read was refused (403)." }),
    m("board-on-other-host", "x", "https://own.example/", { url: "https://limits.example/api/bids" }),
    m("fine", "x", "https://fine.example/"),
    m("broken", "x", "https://broken.example/"),
  ];
  const index = { sources: [
    { id: "refused", status: "refused", health: "refused" },
    { id: "botcheck", status: "skipped", botCheckAt: "2026-12-20T15:00:00Z" },
    { id: "held", status: "skipped", holdUntil: "2026-12-23T00:00:00Z", holdHost: "held-board.example" },
    { id: "off", status: "skipped", offSince: "2026-12-21" },
    { id: "errored", status: "broken", error: "could not read their page. https://errored.example/bids -> HTTP 429" },
    { id: "board-on-other-host", status: "broken", error: "https://limits.example/api/bids -> HTTP 403" },
    { id: "fine", status: "ok" },
    { id: "broken", status: "broken", error: "their page changed: no table" },
  ] };
  const r = restrictedHosts({ manifests, index, stoppedOf });
  for (const h of ["stopped.example", "refused.example", "botcheck.example", "held.example", "held-board.example", "off.example",
    "errored.example", "noted.example", "own.example", "limits.example"]) assert.ok(r.has(h), `${h} is not closed`);
  assert.equal(r.has("fine.example"), false);
  assert.equal(r.has("broken.example"), false, "a broken page is not a refusal");
  /* And it closes them to the targets. */
  const merged = manifests.map((x) => ({ place: "p-" + x.id, bids: [{ source: x.id }] }));
  const t = targets({ manifests, merged, restricted: r });
  assert.deepEqual(t.sites.map((x) => x.host), ["broken.example", "fine.example"]);
  /* On the repository's own data: NEW Cooperative, Five Star and Landus are closed. */
  const ROOTJ = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
  const all = readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json")).map((f) => ROOTJ("sources/" + f));
  const real = restrictedHosts({ manifests: all, index: ROOTJ("data/index.json"), stoppedOf });
  for (const h of ["newcoop.com", "fivestarcoop.com", "landus.ag"]) assert.ok(real.has(h), `${h} is open to the reader`);
});

test("boards named for another company, shared domains, no state: not asked", () => {
  assert.ok(namesAnotherCompany({ operator: "Linn Co-operative Oil Company", location: "Cargill Beans" }));
  assert.ok(namesAnotherCompany({ operator: "Innovative Ag Services", location: "POET SR" }));
  assert.ok(namesAnotherCompany({ operator: "New Vision Coop", location: "ADM Mankato" }));
  assert.ok(namesAnotherCompany({ operator: "Acme Coop", location: "Town", deliveryPoint: true }));
  assert.equal(namesAnotherCompany({ operator: "CHS Inc", location: "CHS Fairmont" }), false, "CHS's own yard on CHS's own site");
  assert.equal(namesAnotherCompany({ operator: "Acme Coop", location: "West Bend" }), false);
  const m = (id, o) => ({ id, operator: "Acme Coop", state: "IA", location: id, enabled: true, ...o });
  const manifests = [
    m("cargill", { location: "Cargill Cedar Rapids", website: "https://acme.example/" }),
    m("own", { website: "https://acme.example/" }),
    m("fs-root", { operator: "West Central FS", website: "https://www.fscoops.example/" }),
    m("fs-other", { operator: "East Prairie FS", website: "https://www.fscoops.example/east-prairie" }),
    m("fs-path", { operator: "Grand Prairie FS", website: "https://www.fscoops.example/grand-prairie/grain" }),
    m("nostate", { state: null, website: "https://nostate.example/" }),
    m("province", { state: "ON", website: "https://prov.example/" }),
  ];
  const merged = manifests.map((x) => ({ place: "p-" + x.id, bids: [{ source: x.id }] }));
  const t = targets({ manifests, merged });
  assert.deepEqual(t.sites.map((x) => [x.key, x.ids]), [["acme.example", ["own"]],
    ["fscoops.example/east-prairie", ["fs-other"]], ["fscoops.example/grand-prairie/grain", ["fs-path"]]]);
  assert.equal(t.counts.otherCompany, 1);
  assert.equal(t.counts.sharedDomain, 1, "a shared domain with no company path is skipped");
  assert.equal(t.counts.noState, 2);
  /* On a shared domain only the company's own path is read. */
  assert.deepEqual(nextPages(`<a href="/grand-prairie/grain/contact">Contact</a><a href="/contact">Contact FS</a><a href="/about">About</a>`,
    "https://fscoops.example/grand-prairie/grain", "/grand-prairie/grain"), ["https://fscoops.example/grand-prairie/grain/contact"]);
});

test("a site that does not name the board's own company gives it nothing (Winchester Ag on another co-op's site)", () => {
  const html = `<h1>Wheaton Grain</h1><p>Main office: 715-555-0101</p>`;
  const d = decide({ pages: [{ url: "https://wheaton.example/", html }],
    targets: [{ id: "w", operator: "Winchester Ag Service", location: "Winchester", state: "WI" }], readOn: "2026-12-22" });
  assert.equal(d.fill.size, 0);
  assert.match(d.unsure.get("w"), /does not name this company/);
  const ok = decide({ pages: [{ url: "https://w.example/", html: `<h1>Winchester Ag Service</h1><p>Main office: 715-555-0101</p>` }],
    targets: [{ id: "w", operator: "Winchester Ag Service", location: "Winchester", state: "WI" }], readOn: "2026-12-22" });
  assert.equal(ok.fill.get("w")?.phone, "715-555-0101");
});

test("every planted line that is not the elevator's own business number gives nothing", () => {
  /* Every page names the company, so each case tests its own rule and not that one. */
  const one = (html, o = {}) => decide({ pages: [{ url: "https://x.example/", html: `<h1>Acme Grain</h1>\n${html}` }],
    targets: [{ id: "t", operator: "Acme Grain", location: "Town", state: "IA", ...o }], readOn: "2026-12-22" }).fill.get("t")?.phone ?? null;
  const NOTHING = {
    "fax after the number": `<p>319-555-0101 (fax)</p>`,
    "fax after, no brackets": `<p>Office 319-555-0101 fax</p>`,
    "fax in the tel text": `<p><a href="tel:3195550101">Fax 319-555-0101</a></p>`,
    "cell after the number": `<p>319-555-0101 cell</p>`,
    "cell in the tel text": `<p><a href="tel:3195550101">Cell: 319-555-0101</a></p>`,
    "mobile after": `<p>Phone: 319-555-0101 (mobile)</p>`,
    "a name before": `<p>John Smith 319-555-0101</p>`,
    "a name after": `<p>319-555-0101 John Smith</p>`,
    "a name after a tel link": `<p><a href="tel:3195550101">319-555-0101</a> - Mary Jones</p>`,
    "a name below": `<p>319-555-0101</p><p>Mary Jones</p>`,
    "a name above": `<p>Mary Jones</p><p>Grain: 319-555-0101</p>`,
    "a manager": `<p>Manager: 319-555-0101</p>`,
    "a manager's title after": `<p>319-555-0101, Elevator Manager</p>`,
    "a staff card": `<div class="staff-card"><h4>Pat Q. Doe</h4><p>Grain: 319-555-0101</p></div>`,
    "a team member": `<div class="team-member"><span>Merchandising</span><a href="tel:3195550101">319-555-0101</a></div>`,
    "agronomy heading": `<h3>Agronomy</h3><p>319-555-0101</p>`,
    "propane heading": `<h3>Propane</h3><p>Call 319-555-0101</p>`,
    "feed heading": `<h2>Feed</h2><p>Office</p><p>319-555-0101</p>`,
    "energy heading": `<h3>Energy</h3><p>Phone: 319-555-0101</p>`,
    "insurance heading": `<h3>Insurance</h3><p>Phone: 319-555-0101</p>`,
    "web designer": `<footer><p>Website by Prairie Web Design 319-555-0101</p></footer>`,
    "designed by": `<p>Site designed by Acme Media, 319-555-0101</p>`,
    "hotline": `<p>Ethics hotline: 319-555-0101</p>`,
    "after hours": `<p>After hours emergency: 319-555-0101</p>`,
    "another town": `<p>Othertown, IA 50000</p><p>Phone: 319-555-0101</p>`,
    "toll-free": `<p>Phone: 800-555-0101</p>`,
    "two grain lines": `<p>Grain: 319-555-0101</p><p>Grain desk: 319-555-0102</p>`,
  };
  for (const [name, html] of Object.entries(NOTHING)) assert.equal(one(html), null, name);
  /* Checker round 2 (2026-12-22): each of these was still taken. Fax first; a
     person's line, a department, another town or a support desk gives nothing. */
  const ROUND2 = {
    "'Fax number is' then 'Office N'": `<p>Fax number is</p><p>Office 319-555-0101</p>`,
    "'Duane Miller: N'": `<p>Duane Miller: 319-555-0101</p>`,
    "'Call Dave: N'": `<p>Call Dave: 319-555-0101</p>`,
    "an h3 name, a title, then 'Office: N'": `<h3>Duane Ostrander</h3><p>Location Lead</p><p>Office: 319-555-0101</p>`,
    "a fa-fax icon then N": `<p><i class="fa fa-fax"></i> 319-555-0101</p>`,
    "'Fx: N'": `<p>Fx: 319-555-0101</p>`,
    "the fax column of a Phone/Fax table": `<table><tr><th>Location</th><th>Fax</th></tr><tr><td>Town</td><td>319-555-0101</td></tr></table>`,
    "'Phone / Fax' with two numbers": `<p>Phone / Fax: 319-555-0101 / 319-555-0102</p>`,
    "a fa-mobile icon then N": `<p><i class="fas fa-mobile-alt"></i> 319-555-0101</p>`,
    "N with a person's name below": `<p>319-555-0101</p><p>Duane Ostrander</p>`,
    "an h3 person above": `<h3>Duane Ostrander</h3><p>319-555-0101</p>`,
    "'Duane Schmidt, Grain Sales N'": `<p>Duane Schmidt, Grain Sales 319-555-0101</p>`,
    "a Trucking heading": `<h3>Trucking</h3><p>Phone: 319-555-0101</p>`,
    "an Agronomy Center heading with an address before the number": `<h3>Agronomy Center</h3><p>100 Main St</p><p>319-555-0101</p>`,
    "'AgSites Support: N'": `<p>AgSites Support: 319-555-0101</p>`,
  };
  for (const [name, html] of Object.entries(ROUND2)) assert.equal(one(html), null, name);
  /* Towns: a Parkersburg heading on a site whose only board is Dike is not Dike's;
     a street named Dike is not the town; a list of towns then a head office line is no one's. */
  const dike = { location: "Dike" };
  assert.equal(one(`<h3>Parkersburg</h3><p>Phone: 319-555-0101</p>`, dike), null, "Parkersburg heading");
  assert.equal(one(`<h3>Parkersburg</h3><p>100 Dike Road</p><p>Phone: 319-555-0101</p>`, dike), null, "Dike Road under Parkersburg");
  assert.equal(one(`<ul><li>Dike</li><li>Parkersburg</li><li>Aplington</li></ul><p>Corporate Office: 319-555-0101</p>`, dike), null, "a list of towns");
  /* A heading without a state is fine when it is this town. */
  assert.equal(one(`<h3>Dike</h3><p>Phone: 319-555-0101</p>`, dike), "319-555-0101");
  /* A two-word town heading is the town, not a person, when it is this board's town. */
  assert.equal(one(`<h3>Mount Pleasant</h3><p>Phone: 319-555-0101</p>`, { location: "Mount Pleasant" }), "319-555-0101");
  assert.equal(one(`<h3>Lake Mills</h3><p>Lake Mills, IA 50450</p><p>Phone: 319-555-0101</p>`, { location: "Lake Mills" }), "319-555-0101");
  assert.equal(one(`<h3>Duane Ostrander</h3><p>Phone: 319-555-0101</p>`, { location: "Lake Mills" }), null);
  /* Checker round 3 (2026-12-22): positive evidence only. Each of these is blank. */
  const ROUND3 = {
    "no label at all": `<p>319-555-0101</p>`,
    "a label not on the list": `<p>Corporate Office: 319-555-0101</p>`,
    "toll free": `<p>Toll Free: 319-555-0101</p>`,
    "office and fax on one line": `<p>Office 319-555-0101 Fax 319-555-0102</p>`,
    "a label and more words": `<p>Phone us anytime at 319-555-0101</p>`,
    "F as a token beside it": `<p>Phone: 319-555-0101</p><p>F 319-555-0102 ext 4</p>`,
    "a print icon beside it": `<p>Phone: 319-555-0101</p><p><i class="fa fa-print"></i> 319-555-0102 x</p>`,
    "a phone-iphone icon beside it": `<p>Phone: 319-555-0101</p><p><span class="icon-phone-iphone"></span> Call anytime</p>`,
    "an img named fax beside it": `<p>Phone: 319-555-0101</p><p><img src="/img/fax.png"> 319-555-0102 x</p>`,
    "an svg named fax beside it": `<p>Phone: 319-555-0101</p><p><svg class="icon"><use href="#fax"></use></svg> 319-555-0102 x</p>`,
    "Phone and Fax": `<p>Phone and Fax: 319-555-0101</p>`,
    "Phone & Fax": `<p>Phone &amp; Fax: 319-555-0101</p>`,
    "Phone & Fax label over a phone line": `<div><h4>Phone &amp; Fax</h4><p>Phone: 319-555-0101</p></div>`,
    "a second number in the block, not a fax": `<p>Phone: 319-555-0101<br>Grain: 319-555-0102</p>`,
    "an ALL CAPS name beside it": `<p>DUANE OSTRANDER</p><p>Phone: 319-555-0101</p>`,
    "Last, First beside it": `<p>Ostrander, Duane</p><p>Phone: 319-555-0101</p>`,
    "a quoted nickname beside it": `<p>Ask for "Dewey"</p><p>Phone: 319-555-0101</p>`,
    "a person's email beside it": `<p>Phone: 319-555-0101</p><p>dostrander@acmegrain.com</p>`,
    "a lone first name with a dash": `<p>Dewey - 319-555-0101</p>`,
    "a lone first name with a colon above": `<p>Dewey:</p><p>Phone: 319-555-0101</p>`,
    "a team class on an ancestor": `<div class="our-team"><div><p>Phone: 319-555-0101</p></div></div>`,
    "a contact-person class on an ancestor": `<section class="contact-person"><p>Phone: 319-555-0101</p></section>`,
    "a job title beside it": `<p>Grain Merchandiser</p><p>Phone: 319-555-0101</p>`,
    "two capitalised words not the business's": `<p>Ostrander Dewey</p><p>Phone: 319-555-0101</p>`,
    "an X Location line in the block": `<div><p>Parkersburg Location</p><p>Phone: 319-555-0101</p></div>`,
    "an X Elevator line in the block": `<div><p>Aplington Elevator</p><p>Phone: 319-555-0101</p></div>`,
    "an li holding another place": `<ul><li>Parkersburg</li><li>Phone: 319-555-0101</li></ul>`,
    "another town and state in the block": `<p>Parkersburg, IA 50665<br>Phone: 319-555-0101</p>`,
  };
  for (const [name, html] of Object.entries(ROUND3)) assert.equal(one(html), null, name);
  /* The positive controls: each of these is the business's own line and fills. */
  const FILLS = {
    "Phone: N": `<p>Phone: 319-555-0101</p>`,
    "Grain Office: (N)": `<p>Grain Office: (319) 555-0101</p>`,
    "Main Office in bold, a tel link": `<p><b>Main Office:</b> <a href="tel:3195550101">319-555-0101</a></p>`,
    "a tel link whose text is Call Us": `<p><a href="tel:3195550101">Call Us</a></p>`,
    "Scale House": `<p>Scale House - 319-555-0101</p>`,
    "a label cell before": `<table><tr><td>Phone</td><td>319-555-0101</td></tr></table>`,
    "a dt before": `<dl><dt>Main Office</dt><dd>319-555-0101</dd></dl>`,
    "the company's name with a colon": `<p>Acme Grain: 319-555-0101</p>`,
    "the town's name with a colon": `<p>Town: 319-555-0101</p>`,
    "a plain fax line beside it": `<p>Phone: 319-555-0101</p><p>Fax: 319-555-0102</p>`,
    "a phone icon on its line": `<p><i class="fa fa-phone"></i> Phone: 319-555-0101</p>`,
    "the business's general mailbox": `<p>Phone: 319-555-0101</p><p>info@acmegrain.com</p>`,
    "its town heading and address": `<div><h3>Town</h3><p>100 Main St<br>Town, IA 50000</p><p>Elevator: 319-555-0101</p></div>`,
    "hours beside it": `<p>Monday - Friday 7:30 to 4:30</p><p>Phone: 319-555-0101</p>`,
    "a street address beside it": `<p>1405 Oak Grove Road</p><p>Phone: 319-555-0101</p>`,
  };
  for (const [name, html] of Object.entries(FILLS)) assert.equal(one(html), "319-555-0101", name);
  /* A multi-town site: each number in a block whose heading names its town. */
  const two = `<h1>Acme Grain</h1><div><h3>Dike</h3><p>Grain Office: 319-555-0101</p></div><div><h3>Parkersburg</h3><p>Grain Office: 319-555-0102</p></div>`;
  const dd = decide({ pages: [{ url: "https://x.example/", html: two }], readOn: "2026-12-22", targets: [
    { id: "d", operator: "Acme Grain", location: "Dike", state: "IA" }, { id: "p", operator: "Acme Grain", location: "Parkersburg", state: "IA" }] });
  assert.equal(dd.fill.get("d")?.phone, "319-555-0101");
  assert.equal(dd.fill.get("p")?.phone, "319-555-0102");
  const noHead = `<h1>Acme Grain</h1><p>Grain Office: 319-555-0101</p>`;
  const dn = decide({ pages: [{ url: "https://x.example/", html: noHead }], readOn: "2026-12-22", siteTowns: ["Dike", "Parkersburg"],
    targets: [{ id: "d", operator: "Acme Grain", location: "Dike", state: "IA" }] });
  assert.equal(dn.fill.size, 0, "on a multi-town site a number under no town heading is no one's");
  /* The same shapes that ARE the business still give the number. */
  assert.equal(one(`<p>Town, IA 50000</p><p>Phone: 319-555-0101</p><p>Fax: 319-555-0102</p>`), "319-555-0101");
  assert.equal(one(`<h3>Grain</h3><p>Phone: 319-555-0101</p>`), "319-555-0101");
  assert.equal(one(`<p>Agronomy | Feed | Grain</p><p>Office: 319-555-0101</p>`), "319-555-0101");
});

test("a town named only in a menu or in 'Serving X' is no claim; West Bend and North Branch stay whole", () => {
  const html = `<h1>Acme Grain</h1><nav><a href="/town">Town</a> <a href="/other">Other</a></nav>
    <p>Serving Town and Other since 1910</p><p>Main office: 319-555-0101</p>
    <div class="location"><h3>Other</h3><p>Other, IA 50001</p><p>Phone: 319-555-0102</p></div>`;
  const tg = [{ id: "town", operator: "Acme Grain", location: "Town", state: "IA" }, { id: "other", operator: "Acme Grain", location: "Other", state: "IA" }];
  const d = decide({ pages: [{ url: "https://x.example/", html }], targets: tg, readOn: "2026-12-22" });
  assert.equal(d.fill.has("town"), false, "Town is only in the menu and a 'Serving' line");
  assert.equal(d.fill.get("other")?.phone, "319-555-0102");
  assert.deepEqual(townWords({ location: "West Bend" }), ["West Bend"]);
  assert.deepEqual(townWords({ location: "North Branch" }), ["North Branch"]);
  assert.deepEqual(townWords({ location: "Hastings Elevator" }), ["Hastings Elevator", "Hastings"]);
  /* A West Bend number is not Bend's, nor the reverse. */
  const wb = `<h1>Acme</h1><div><h3>West Bend</h3><p>Phone: 515-555-0101</p></div><div><h3>Bend</h3><p>Phone: 515-555-0102</p></div>`;
  const d2 = decide({ pages: [{ url: "https://x.example/", html: wb }], readOn: "2026-12-22",
    targets: [{ id: "wb", operator: "Acme", location: "West Bend", state: "IA" }, { id: "b", operator: "Acme", location: "Bend", state: "IA" }] });
  assert.equal(d2.fill.get("wb")?.phone, "515-555-0101");
  assert.equal(d2.fill.get("b")?.phone, "515-555-0102");
});

test("a bot check is a no on any status, and Cloudflare's passive script is not one", async () => {
  for (const body of ["<html><script src=/.well-known/sgcaptcha/?r=x></script></html>", "<h1>Sorry, you have been blocked</h1>",
    "<title>Human Verification</title>", "<title>Just a moment...</title>"])
    for (const status of [200, 403, 404, 503]) {
      const web = fakeWeb({ "https://elev.example/robots.txt": { status: 404 }, "https://elev.example/": { status, body } });
      const r = await readSite(site("elev.example"), { fetchImpl: web, gate: clockGate().gate });
      assert.equal(r.status, "refused", `${status}: ${body}`);
    }
  const newcoop = readFileSync(join(ROOT, "fixtures/newcoop-cashbids-2026-10-02.html"), "utf8");
  assert.match(newcoop, /\/cdn-cgi\/challenge-platform\//, "the fixture carries the passive script");
  assert.equal(botSign({ body: newcoop }), "", "the passive challenge-platform script is not a bot check");
  const web = fakeWeb({ "https://elev.example/robots.txt": { status: 404 }, "https://elev.example/": { body: newcoop } });
  assert.equal((await readSite(site("elev.example"), { fetchImpl: web, gate: clockGate().gate })).status, "read");
  assert.equal(botSign({ headers: { "cf-mitigated": "challenge" }, body: "" }), "cf-mitigated: challenge");
});

test("Incapsula's resource script on an ordinary page is not a bot check; SiteGround's empty 202 is", async () => {
  const pages = readdirSync(join(ROOT, "fixtures")).filter((f) => /^stonehedge-.*-page(-\d+)?\.html$/.test(f));
  assert.ok(pages.length >= 10, "the stonehedge page fixtures are there");
  const incap = pages.filter((f) => /_Incapsula_Resource/.test(readFileSync(join(ROOT, "fixtures", f), "utf8")));
  assert.ok(incap.some((f) => /cendak/.test(f)) && incap.some((f) => /mrga/.test(f)), "CenDak and MRGA carry the script");
  for (const f of pages) {
    const body = readFileSync(join(ROOT, "fixtures", f), "utf8");
    assert.equal(botSign({ body }), "", f);
    const web = fakeWeb({ "https://elev.example/robots.txt": { status: 404 }, "https://elev.example/": { body } });
    assert.notEqual((await readSite(site("elev.example"), { fetchImpl: web, gate: clockGate().gate })).status, "refused", f);
  }
  /* The real Incapsula block page is still one. */
  assert.ok(botSign({ body: "<html><body>Request unsuccessful. Incapsula incident ID: 1</body></html>" }));
  const sg = fakeWeb({ "https://elev.example/robots.txt": { status: 404 }, "https://elev.example/": { status: 202, headers: { "sg-captcha": "challenge" }, body: "" } });
  assert.equal((await readSite(site("elev.example"), { fetchImpl: sg, gate: clockGate().gate })).status, "refused");
  assert.ok(botSign({ headers: { "sg-captcha": "challenge" }, body: "" }));
});

test("robots.txt: a redirect off the site reads nothing; a 5xx or no answer is unreachable, not a no; the gap holds", async () => {
  const off = fakeWeb({ "https://elev.example/robots.txt": { status: 301, headers: { location: "https://hosting.example/robots.txt" } },
    "https://hosting.example/robots.txt": { body: "User-agent: *\nAllow: /\n" }, "https://elev.example/": { body: HOME } });
  const r1 = await readSite(site("elev.example"), { fetchImpl: off, gate: clockGate().gate });
  assert.equal(r1.status, "offsite");
  assert.deepEqual(off.asked.map((a) => a.url), ["https://elev.example/robots.txt"]);
  const five = fakeWeb({ "https://elev.example/robots.txt": { status: 503 }, "https://elev.example/": { body: HOME } });
  const r2 = await readSite(site("elev.example"), { fetchImpl: five, gate: clockGate().gate });
  assert.equal(r2.status, "unreachable");
  assert.equal(five.asked.length, 1);
  const dead = async () => { throw new Error("connect ETIMEDOUT"); };
  assert.equal((await readSite(site("elev.example"), { fetchImpl: dead, gate: clockGate().gate })).status, "unreachable");
  /* A same-site redirect is followed, ten seconds apart like every request. */
  const same = fakeWeb({ "https://elev.example/robots.txt": { status: 301, headers: { location: "https://www.elev.example/robots.txt" } },
    "https://www.elev.example/robots.txt": { body: "User-agent: *\nDisallow: /\n" } });
  const { gate, waits } = clockGate();
  assert.equal((await readSite(site("elev.example"), { fetchImpl: same, gate })).status, "robots");
  assert.deepEqual(waits, [10_000]);
});

test("the record is written after every site, so a run cut short keeps what it asked", async () => {
  const t = scratch();
  try {
    writeFileSync(join(t, "sources/zz-second.json"), JSON.stringify({ id: "zz-second", platform: "test", enabled: true, operator: "Second Grain",
      location: "Mason", state: "MI", website: "https://zz.example/", phone: null }, null, 2) + "\n");
    writeFileSync(join(t, "data/merged/zz-second.json"), JSON.stringify({ place: "zz-second", bids: [{ source: "zz-second" }] }));
    const base = fakeWeb({ "https://elev.example/robots.txt": { status: 404 }, "https://elev.example/": { body: HOME },
      "https://nope.example/robots.txt": { status: 404 }, "https://nope.example/": { status: 403 } });
    let seen = null;
    const web = async (url, opts) => {
      if (url.startsWith("https://zz.example/")) {
        seen = JSON.parse(readFileSync(join(t, LEDGER), "utf8"));
        throw new Error("the runner was cancelled");
      }
      return base(url, opts);
    };
    await run({ root: t, fetchImpl: web, today: "2026-12-22", read: true, gapMs: 0, concurrency: 1, log: () => {} });
    assert.ok(seen, "the last site was asked");
    assert.equal(seen.hosts["elev.example"].status, "read", "the first site was on disk before the last was asked");
    assert.equal(seen.hosts["nope.example"].status, "refused");
  } finally { rmSync(t, { recursive: true, force: true }); }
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
  /* Settle before asking; the guard; then the numbers to a review branch and the record to main;
     if that did not happen, the record alone (sources/ put back), whatever failed. */
  const settleStep = y.indexOf("- name: Settle what a person merged"), guardStep = y.indexOf("- name: The roster guard"),
    nums = y.indexOf("- name: Numbers to a review branch, the record to main"), rec = y.indexOf("- name: The record only");
  assert.ok(settleStep > guard && ask > settleStep && guardStep > ask && nums > guardStep && rec > nums);
  const numStep = y.slice(nums, rec), recStep = y.slice(rec);
  assert.ok(numStep.indexOf("--hold") > 0 && numStep.indexOf("--hold") < numStep.indexOf("git checkout -- sources/"));
  assert.ok(numStep.indexOf("git checkout -- sources/") < numStep.indexOf("commit-and-push.sh"), "main gets the record without the numbers");
  assert.match(numStep, /git push -q origin "\$br"/);
  assert.doesNotMatch(numStep, /if:/, "the numbers go anywhere only when every step before passed");
  assert.match(recStep, /if: always\(\) && steps\.numbers\.outcome != 'success'/);
  assert.match(recStep, /git checkout -- sources\//);
  assert.match(recStep, /git add data\/own-site-phones\.json/);
  assert.doesNotMatch(recStep, /git add sources/);
  assert.doesNotMatch(y.slice(ask, guardStep), /git add|commit-and-push/, "nothing read is committed before the guard");
  assert.doesNotMatch(y, /git push[^\n]*\bmain\b|HEAD:main/, "nothing pushes the numbers to main");
  /* The review is never in the repository: written to the runner's temp, carried in the branch commit's message. */
  assert.doesNotMatch(y, /data\/own-site-review|git add[^\n]*review/, "no review file is committed anywhere");
  assert.match(y, /--review-out "\$\{RUNNER_TEMP:-\/tmp\}\/own-site-review\.json"/);
  assert.match(numStep, /git commit -q -F "\$tmp\/own-site-review\.txt" -- sources\//);
  /* Finding A: a branch already on the remote keeps its hold. */
  assert.ok(recStep.indexOf("ls-remote --exit-code --heads origin \"$br\"") > 0 && recStep.indexOf("ls-remote") < recStep.indexOf("cp \"$saved\""));
  const inside = spawnSync(process.execPath, [join(ROOT, "scripts/own-site-phones.mjs"), "--review-out", join(ROOT, "data/x.json")], { encoding: "utf8" });
  assert.notEqual(inside.status, 0); assert.match(inside.stderr, /outside the repository/);
});

/* ── the workflow's two commit steps, run for real ──────────────────────── */

/* The `run:` script of the named step, as the runner would get it. */
function stepScript(name) {
  const y = readFileSync(join(ROOT, ".github/workflows/own-site-phones.yml"), "utf8").split("\n");
  const at = y.findIndex((l) => l.trim() === `- name: ${name}`);
  assert.ok(at >= 0, name);
  const r = y.findIndex((l, k) => k > at && /^\s+run: \|\s*$/.test(l));
  const ind = y[r + 1].match(/^\s*/)[0].length;
  const out = [];
  for (let k = r + 1; k < y.length && (y[k].trim() === "" || y[k].match(/^\s*/)[0].length >= ind); k++) out.push(y[k].slice(ind));
  return out.join("\n");
}

test("the workflow: numbers only to a review branch, the record to main; put back when they cannot land; settled once merged", () => {
  const t = mkdtempSync(join(tmpdir(), "own-site-wf-"));
  const git = (cwd, ...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd, stdio: "pipe" }).toString();
  const step = (cwd, name) => spawnSync("bash", ["-e", "-o", "pipefail", "-c", stepScript(name)],
    { cwd, env: { ...process.env, RUNNER_TEMP: join(t, "runner-temp"), NET_TIMEOUT: "20", PUSH_TRIES: "2", GITHUB_REF_NAME: "main",
      GITHUB_STEP_SUMMARY: join(t, "summary.md") }, stdio: "pipe" });
  const manifest = { id: "a", operator: "Acme Grain", location: "Town", state: "IA", website: "https://a.example/", phone: null };
  const withCode = (dir) => {
    /* The runner has the code (not committed here: excluded, as the engine checkout is). */
    cpSync(join(ROOT, "lib"), join(dir, "lib"), { recursive: true });
    mkdirSync(join(dir, "scripts"));
    for (const f of ["own-site-phones.mjs", "commit-and-push.sh"]) cpSync(join(ROOT, "scripts", f), join(dir, "scripts", f));
    appendFileSync(join(dir, ".git/info/exclude"), "lib/\nscripts/\n");
  };
  const reviewBranches = (bare) => git(bare, "for-each-ref", "--format=%(refname:short)", "refs/heads/own-site-phones/").split("\n").filter(Boolean);
  try {
    const scenario = (tag, mainEdits) => {
      rmSync(join(t, "runner-temp"), { recursive: true, force: true }); mkdirSync(join(t, "runner-temp"));
      const bare = join(t, `${tag}.git`), seed = join(t, `${tag}-seed`), run = join(t, `${tag}-run`), other = join(t, `${tag}-main`);
      execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
      mkdirSync(join(seed, "sources"), { recursive: true }); mkdirSync(join(seed, "data"));
      writeFileSync(join(seed, "sources/a.json"), JSON.stringify(manifest, null, 2) + "\n");
      writeFileSync(join(seed, "data/own-site-phones.json"), JSON.stringify({ hosts: {} }, null, 1) + "\n");
      git(t, "init", "-q", "-b", "main", seed); git(seed, "add", "."); git(seed, "commit", "-qm", "seed");
      git(seed, "remote", "add", "origin", bare); git(seed, "push", "-q", "-u", "origin", "main");
      git(t, "clone", "-q", bare, run); git(t, "clone", "-q", bare, other);
      withCode(run);
      /* What --read left: the number on the manifest, the site read and not yet committed, the review file. */
      writeFileSync(join(run, "sources/a.json"), JSON.stringify({ ...manifest, phone: "319-555-0101",
        phoneSource: { kind: KIND, url: "https://a.example/", readOn: "2026-12-22", label: "Phone" } }, null, 2) + "\n");
      writeFileSync(join(run, "data/own-site-phones.json"), JSON.stringify({ hosts: {
        "a.example": { host: "a.example", status: "read", on: "2026-12-22", ids: ["a"], committed: false, filled: { a: numberHash("319-555-0101") } },
        "n.example": { host: "n.example", status: "read", on: "2026-12-22", ids: ["n"], committed: false, filled: {} },
        "no.example": { host: "no.example", status: "refused", on: "2026-12-22", ids: ["b"] } } }, null, 1) + "\n");
      writeFileSync(join(t, "runner-temp/own-site-review.json"), JSON.stringify({ on: "2026-12-22", boards: { a: { host: "a.example",
        url: "https://a.example/", label: "Phone", line: "Phone: 319-555-0101", headings: ["Acme Grain", "Contact"] } } }) + "\n");
      if (mainEdits) {
        writeFileSync(join(other, "sources/a.json"), JSON.stringify({ ...manifest, phone: "319-555-0199" }, null, 2) + "\n");
        git(other, "commit", "-qam", "a manifest edited on main mid-run"); git(other, "push", "-q");
      }
      const numbers = step(run, "Numbers to a review branch, the record to main");
      const after = numbers.status === 0 ? null : step(run, "The record only, when the numbers did not reach their branch");
      const check = join(t, `${tag}-check`);
      git(t, "clone", "-q", bare, check);
      return { bare, check, numbers, after, onMain: (p) => JSON.parse(readFileSync(join(check, p), "utf8")),
        log: git(check, "log", "--format=%s", "--name-only", "-3") };
    };

    /* Main edited the manifest mid-run: the numbers cannot land on their branch cleanly; nothing goes anywhere but the record. */
    const lost = scenario("lost", true);
    assert.notEqual(lost.numbers.status, 0, "the numbers step fails on the conflict");
    assert.match(lost.numbers.stderr.toString(), /patch does not apply|patch failed/, "and fails where the numbers meet main's edit");
    assert.equal(lost.after.status, 0, lost.after.stderr.toString().slice(-400));
    assert.equal(lost.onMain("sources/a.json").phone, "319-555-0199", "main's edit stands; our number is not on main");
    assert.ok(!existsSync(join(lost.check, "data/own-site-review.json")), "no review file on main");
    let rec = lost.onMain("data/own-site-phones.json");
    assert.equal(rec.hosts["a.example"].committed, false, "the site read keeps committed: false, so the next run asks it again");
    assert.equal(rec.hosts["a.example"].review, undefined, "and waits on no branch");
    assert.equal(rec.hosts["no.example"].status, "refused", "the refusal is on main, never asked again");
    assert.match(lost.log, /numbers not committed/);

    /* Nothing moved on main: the record to main, the numbers to the review branch only. */
    const ok = scenario("ok", false);
    assert.equal(ok.numbers.status, 0, ok.numbers.stderr.toString().slice(-600));
    assert.equal(ok.onMain("sources/a.json").phone, null, "no number on main");
    assert.ok(!existsSync(join(ok.check, "data/own-site-review.json")), "no review file on main");
    rec = ok.onMain("data/own-site-phones.json");
    const [br, ...more] = reviewBranches(ok.bare);
    assert.equal(more.length, 0);
    assert.match(br, /^own-site-phones\/\d{4}-\d{2}-\d{2}$/);
    assert.equal(rec.hosts["a.example"].committed, false);
    assert.equal(rec.hosts["a.example"].review, br, "the site read waits on its branch");
    assert.equal(rec.hosts["n.example"].committed, undefined, "a read with nothing to review is settled at once");
    git(ok.check, "fetch", "-q", "origin", br);
    const onBranch = (p) => JSON.parse(git(ok.check, "show", `FETCH_HEAD:${p}`));
    assert.equal(onBranch("sources/a.json").phone, "319-555-0101", "the number is on the review branch");
    assert.deepEqual(git(ok.check, "diff", "--name-only", "main", "FETCH_HEAD").trim().split("\n"), ["sources/a.json"],
      "the branch carries the numbers and nothing else: no review file can reach main");
    const msg = git(ok.check, "log", "-1", "--format=%B", "FETCH_HEAD");
    assert.match(msg, /^own-site phones: 1 boards given the number printed on their own site, for review/);
    assert.match(msg, /a \(a\.example\)\n  page:  https:\/\/a\.example\/\n  label: Phone\n  line:  Phone: 319-555-0101\n  under: Acme Grain > Contact/);
    assert.match(msg, /delete the branch/);

    /* Finding A: cancelled right after the push. The branch is on the remote, so the hold stands. */
    const late = step(join(t, "ok-run"), "The record only, when the numbers did not reach their branch");
    assert.equal(late.status, 0, late.stderr.toString().slice(-400));
    assert.match(late.stdout.toString(), /the hold stands/);
    const kept = join(t, "ok-kept"); git(t, "clone", "-q", ok.bare, kept);
    assert.equal(JSON.parse(readFileSync(join(kept, "data/own-site-phones.json"), "utf8")).hosts["a.example"].review, br, "still waiting on its branch");
    assert.match(readFileSync(join(t, "summary.md"), "utf8"), /Review branch: own-site-phones\//);

    /* Before the merge, a later run's settle leaves it waiting; a person merges by hand; the next settle settles it. */
    const later = join(t, "later");
    git(t, "clone", "-q", ok.bare, later); withCode(later);
    let s = step(later, "Settle what a person merged");
    assert.equal(s.status, 0, s.stderr.toString().slice(-400));
    assert.match(s.stdout.toString(), /1 wait on an open review branch/);
    const person = join(t, "person");
    git(t, "clone", "-q", ok.bare, person);
    git(person, "merge", "-q", "--no-ff", "-m", "merge the reviewed numbers", `origin/${br}`);
    git(person, "push", "-q", "origin", "main");
    git(later, "pull", "-q", "--ff-only");
    s = step(later, "Settle what a person merged");
    assert.equal(s.status, 0, s.stderr.toString().slice(-400));
    const done = join(t, "done");
    git(t, "clone", "-q", ok.bare, done);
    rec = JSON.parse(readFileSync(join(done, "data/own-site-phones.json"), "utf8"));
    assert.equal(rec.hosts["a.example"].committed, undefined, "settled once merged");
    assert.equal(rec.hosts["a.example"].review, undefined);
    assert.equal(rec.hosts["a.example"].filled.a, numberHash("319-555-0101"));
    assert.equal(JSON.parse(readFileSync(join(done, "sources/a.json"), "utf8")).phone, "319-555-0101");
    assert.ok(!readdirSync(join(done, "data")).some((f) => /review/.test(f)), "no review file ever on main");
  } finally { rmSync(t, { recursive: true, force: true }); }
});

/* ── round 5: yield on real pages, and the leaks the checker found ───────── */

const ACME = (html, o = {}, t = null) => decide({ pages: [{ url: "https://x.example/", html: `<h1>Acme Grain</h1>\n${html}` }],
  targets: t ?? [{ id: "t", operator: "Acme Grain", location: "Town", state: "IA", ...o }], readOn: "2026-12-22" });
const oneOf = (html, o) => ACME(html, o).fill.get("t")?.phone ?? null;

test("site chrome beside a phone line is not a person: footers, menus, app stores, legal lines, social links", () => {
  const CHROME = ["Google Play", "App Store", "Download Our App", "Get It On Google Play", "Available On The App Store",
    "Privacy Policy", "Terms Of Use", "Terms And Conditions", "All Rights Reserved", "Copyright Notice", "Site Map", "Sitemap",
    "Follow Us", "Like Us On Facebook", "Connect With Us", "Quick Links", "Useful Links", "Sign Up", "Join Our Newsletter",
    "Subscribe Now", "Customer Login", "My Account", "Pay Online", "Equal Opportunity Employer", "Accessibility Statement",
    "Cookie Preferences", "Latest News", "Upcoming Events", "Contact Us", "Find Us", "Back To Top", "Board Of Directors",
    "Annual Meeting", "Powered By Barchart", "Web Design By", "Facebook Twitter Instagram", "YouTube LinkedIn"];
  for (const c of CHROME) {
    assert.equal(oneOf(`<p>100 Main St<br>Town, IA 50000</p><p>Phone: 319-555-0101</p><p>${c}</p><p>${c.toUpperCase()}</p>`), "319-555-0101", c);
  }
});

test("plain headed town sections each fill their own town", () => {
  const tg = [{ id: "d", operator: "Acme Grain", location: "Dike", state: "IA" }, { id: "a", operator: "Acme Grain", location: "Allison", state: "IA" }];
  const flat = ACME(`<h3>Dike</h3><p>Office: 319-555-0101</p><h3>Allison</h3><p>Office: 319-555-0102</p>`, {}, tg);
  assert.equal(flat.fill.get("d")?.phone, "319-555-0101");
  assert.equal(flat.fill.get("a")?.phone, "319-555-0102");
  const bold = ACME(`<p><strong>Dike</strong></p><p>Office: 319-555-0101</p><p><strong>Allison</strong></p><p>Office: 319-555-0102</p>`, {}, tg);
  assert.equal(bold.fill.get("d")?.phone, "319-555-0101");
  assert.equal(bold.fill.get("a")?.phone, "319-555-0102");
  /* A town list, each "Town: N", is each town's own (Scott Equity's footer). */
  const list = ACME(`<p>Dike: 319-555-0101<br>Allison: 319-555-0102</p>`, {}, tg);
  assert.equal(list.fill.get("d")?.phone, "319-555-0101");
  assert.equal(list.fill.get("a")?.phone, "319-555-0102");
});

test("checker round 4 leaks: each is blank", () => {
  const tg = [{ id: "d", operator: "Acme Grain", location: "Dike", state: "IA" }, { id: "a", operator: "Acme Grain", location: "Allison", state: "IA" }];
  const multi = (html) => { const d = ACME(html, {}, tg); return [d.fill.get("d")?.phone ?? null, d.fill.get("a")?.phone ?? null]; };
  /* A footer line after a town's section is not that town's. */
  assert.deepEqual(multi(`<h3>Dike</h3><p>Grain: 319-555-0101</p><footer><p>Phone: 319-555-0109</p></footer>`), ["319-555-0101", null]);
  assert.deepEqual(multi(`<div><h3>Dike</h3><p>Grain: 319-555-0101</p></div><p>Phone: 319-555-0109</p>`), ["319-555-0101", null]);
  assert.deepEqual(multi(`<h3>Allison</h3><p>Main Office: 319-555-0109</p>`), [null, null], "a main office line is no yard's on a multi-town site");
  assert.deepEqual(multi(`<h3>Dike</h3><div class="site-footer"><p>Phone: 319-555-0109</p></div>`), [null, null]);
  /* Stacked headings: which number is whose is not said. */
  assert.deepEqual(multi(`<h3>Dike</h3><h3>Allison</h3><p>Office: 319-555-0101</p><p>Office: 319-555-0102</p>`), [null, null]);
  assert.deepEqual(multi(`<div class="row"><h3>Dike</h3><h3>Allison</h3></div><div class="row"><p>Office: 319-555-0101</p><p>Office: 319-555-0102</p></div>`), [null, null]);
  assert.deepEqual(multi(`<table><tr><th>Dike</th><th>Allison</th></tr><tr><td>Office</td><td>319-555-0101</td><td>319-555-0102</td></tr></table>`), [null, null],
    "columns that do not line up");
  const ok = multi(`<table><tr><th>Dike</th><th>Allison</th></tr><tr><td>Phone: 319-555-0101</td><td>Phone: 319-555-0102</td></tr></table>`);
  assert.deepEqual(ok, ["319-555-0101", "319-555-0102"], "columns that line up give each its own");
  /* One-town board: a head office address with a town and ZIP and no comma; another place's elevator. */
  const dike = { location: "Dike" };
  assert.equal(oneOf(`<p>Head office: 100 Main St Parkersburg IA 50665</p><p>Phone: 319-555-0101</p>`, dike), null);
  assert.equal(oneOf(`<p>Parkersburg, Iowa 50665</p><p>Phone: 319-555-0101</p>`, dike), null);
  assert.equal(oneOf(`<h3>Parkersburg Grain</h3><p>Phone: 319-555-0101</p>`, dike), null);
  assert.equal(oneOf(`<p>Call the Parkersburg Elevator for bids.</p><p>Phone: 319-555-0101</p>`, dike), null);
  /* Staff by class or id, any case, any place in the word. */
  for (const w of [`<div class="staffMember">`, `<div class="StaffCard">`, `<div class="contact-card">`, `<div id="staff">`, `<div class="EmployeeList">`, `<div class="ourTeam">`])
    assert.equal(oneOf(`${w}<p>Phone: 319-555-0101</p></div>`), null, w);
  /* Names: initials, accents, a surname and an initial, lower case. */
  for (const n of ["D. Schmidt", "José Peña", "Schmidt, D.", "duane schmidt", "Contact: d. schmidt"])
    assert.equal(oneOf(`<p>${n}</p><p>Phone: 319-555-0101</p>`), null, n);
  /* A tel link that says cell, mobile or fax; fax by class, title or href. */
  for (const t of [`<a href="tel:3195550101" title="Cell">Phone: 319-555-0101</a>`, `<a href="tel:3195550101" class="mobile">Phone: 319-555-0101</a>`,
    `<span class="cell-phone"><a href="tel:3195550101">Phone: 319-555-0101</a></span>`, `<a href="tel:3195550101" aria-label="Fax">Phone: 319-555-0101</a>`,
    `<span class="fax-number">Phone: <a href="tel:3195550101">319-555-0101</a></span>`])
    assert.equal(oneOf(`<p>${t}</p>`), null, t);
  for (const t of [`<p>Phone: 319-555-0101</p><p class="fax">319-555-0102 ext</p>`, `<p>Phone: 319-555-0101</p><p title="Fax">319-555-0102 ext</p>`,
    `<p>Phone: 319-555-0101</p><p><a href="fax:3195550102">send us a page</a></p>`, `<p class="fax">Phone: 319-555-0101</p>`])
    assert.equal(oneOf(t), null, t);
  /* A grid cell is not a cell phone. */
  assert.equal(oneOf(`<div class="cell large-6"><p><a href="tel:3195550101">Phone: 319-555-0101</a></p></div>`), "319-555-0101");
});

test("a site read that filled nothing is asked again after 90 days, not sooner; a refusal or a filled read never", () => {
  assert.equal(REASK_DAYS, 90);
  const read0 = { status: "read", on: "2026-12-22", lastAsked: "2026-12-22", filled: {} };
  assert.equal(askAgain(read0, "2027-01-10"), false);
  assert.equal(askAgain(read0, "2027-03-21"), false, "89 days");
  assert.equal(askAgain(read0, "2027-03-22"), true, "90 days");
  assert.equal(askAgain({ status: "read", on: "2026-12-22", filled: {} }, "2027-03-22"), true, "an old record without lastAsked counts from its day");
  assert.equal(askAgain({ status: "read", on: "2026-01-01", filled: { a: "x" } }, "2027-12-01"), false, "a site that filled a board is done");
  for (const st of ["refused", "robots", "offsite"]) assert.equal(askAgain({ status: st, on: "2025-01-01" }, "2027-12-01"), false, st);
  assert.equal(askAgain({ status: "unreachable", on: "2026-12-22" }, "2026-12-23"), true);
  assert.equal(askAgain({ status: "read", on: "2026-12-22", committed: false, filled: { a: "x" } }, "2026-12-22"), true);
});

test("a site read that filled nothing: the run records lastAsked and asks again only after 90 days", async () => {
  const t = scratch();
  try {
    const empty = { "https://elev.example/robots.txt": { status: 404 }, "https://elev.example/": { body: "<p>No numbers here</p>" },
      "https://nope.example/robots.txt": { status: 404 }, "https://nope.example/": { status: 403 } };
    await run({ root: t, fetchImpl: fakeWeb(empty), today: "2026-12-22", read: true, gapMs: 0, log: () => {} });
    const rec = JSON.parse(readFileSync(join(t, LEDGER), "utf8")).hosts["elev.example"];
    assert.equal(rec.lastAsked, "2026-12-22");
    assert.deepEqual(rec.filled, {});
    settle({ root: t, log: () => {} });
    const soon = fakeWeb(empty);
    await run({ root: t, fetchImpl: soon, today: "2027-02-01", read: true, gapMs: 0, log: () => {} });
    assert.ok(!soon.asked.some((a) => /elev\.example/.test(a.url)), "not before 90 days");
    const later = fakeWeb(empty);
    await run({ root: t, fetchImpl: later, today: "2027-03-23", read: true, gapMs: 0, log: () => {} });
    assert.ok(later.asked.some((a) => a.url === "https://elev.example/"), "asked again after 90 days");
    assert.ok(!later.asked.some((a) => /nope\.example/.test(a.url)), "a refusal is never asked again");
  } finally { rmSync(t, { recursive: true, force: true }); }
});

test("every captured page in fixtures/: decide() fills exactly the business lines checked by hand", () => {
  /* Each captured page is read as its site would be: the boards whose id starts
     with a word of the file name, every page of that site together. Each fill
     below was checked by hand on the page: the elevator's own Phone, Ph or
     Call Us line under its own address, or the town list in Scott Equity's
     footer. The numbers are pinned by fingerprint (numberHash), with the label
     and the page. A change to the rules or to the boards that moves this list
     is checked by hand again before the pins move. 2026-12-22: 0 before round 5
     (site chrome read as names), 9 after it, 7 after round 6: Jorgensen and
     Burgess print a person's email address beside the line in the original
     captures (4ea753cab), which the committed copies redact; the same 7 fill
     from the original captures, checked by hand outside the repository. */
  const PINS = {
    "dellrapidscoopgrain-dellrapids": ["71983cebdfc88362", "Phone", "cashbidssingle-dellrapidscoopgrain-2026-10-27.html"],
    "emeradofarmerselevator-emerado": ["ae34b620f5c710d5", "Phone", "cashbidssingle-emeradofarmerselevator-2026-10-27.html"],
    "ndmgrain-grandforks": ["e4dfa6bd40828d4f", "Phone", "cashbidssingle-ndmgrain-2026-10-27.html"],
    "stewartgrain-williamsport": ["c787f8e55a5aa3a6", "Phone", "cashbidssingle-stewartgrain-2026-10-27.html"],
    "milnorgrain-milnor": ["142890ebc73310da", "Ph", "stonehedge-milnorgrain-page.html"],
    "scottequityexchange-scott": ["8b8037d5c924962e", "Scott", "stonehedge-scottequityexchange-page.html"],
    "scottequityexchange-vanwert": ["7c7521f154c3ebf6", "Van Wert", "stonehedge-scottequityexchange-page.html"],
  };
  const ms = readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8"))).filter((m) => !m.retired && m.id);
  const by = new Map(); for (const m of ms) { const p = m.id.split("-")[0]; if (!by.has(p)) by.set(p, []); by.get(p).push(m); }
  const sites = new Map();
  for (const f of readdirSync(join(ROOT, "fixtures")).filter((f) => /\.html?$/.test(f)).sort()) {
    const p = f.replace(/\.html?$/, "").split("-").find((t) => by.has(t));
    if (p) { if (!sites.has(p)) sites.set(p, []); sites.get(p).push(f); }
  }
  assert.ok(sites.size >= 80, `${sites.size} sites`);
  const got = {};
  for (const [p, files] of sites) {
    const d = decide({ pages: files.map((f) => ({ url: `https://${f.replace(/\.html$/, "").toLowerCase()}.${p}.example/`, html: readFileSync(join(ROOT, "fixtures", f), "utf8") })), targets: by.get(p), readOn: "2026-12-22" });
    for (const [id, x] of d.fill) {
      got[id] = [numberHash(x.phone), x.phoneSource.label, new URL(x.phoneSource.url).hostname.split(".")[0] + ".html"];
      assert.equal(x.phoneSource.url, `https://${new URL(x.phoneSource.url).hostname}/`, "cited by the exact page");
    }
  }
  assert.deepEqual(got, PINS);
});

test("checker round 5: chrome only as whole phrases, after-hours lines, staff headings, fax wrappers, emails, more places", () => {
  /* A lone chrome word never excuses a name. */
  for (const n of [`<p>Duane Quick</p>`, `<p>Quick, Duane</p>`, `<p>DUANE QUICK</p>`, `<p>D. Quick</p>`, `<h3>Duane Quick</h3>`,
    `<p>Mary Privacy</p>`, `<p>Tom Page</p>`, `<p>Ann Rights</p>`, `<p>Joe Pay</p>`, `<p>Pat Bill</p>`, `<p>Lee Price</p>`,
    `<p>Sam Board</p>`, `<p>Duane May</p>`, `<p>Carl Link</p>`, `<p>Quick Duane</p>`])
    assert.equal(oneOf(`${n}<p>Phone: 319-555-0101</p>`), null, n);
  /* The whole phrases still are chrome. */
  for (const c of ["Quick Links", "Privacy Policy", "All Rights Reserved", "Google Play", "Pay Online", "Board of Directors"])
    assert.equal(oneOf(`<p>Phone: 319-555-0101</p><p>${c}</p>`), "319-555-0101", c);
  /* After hours and emergency: from the line beside it or the heading. */
  for (const a of [`<p>After Hours</p><p>Phone: 319-555-0101</p>`, `<p>after hours:</p><p>Phone: 319-555-0101</p>`,
    `<p>Phone: 319-555-0101</p><p>Weekends and after hours</p>`, `<h3>Emergency</h3><p>Phone: 319-555-0101</p>`,
    `<h3>After-Hours Line</h3><p>Phone: 319-555-0101</p>`])
    assert.equal(oneOf(a), null, a);
  /* Designer and support wording stays own-line only. */
  assert.equal(oneOf(`<p>Phone: 319-555-0101</p><p>Website by AgSites</p>`), "319-555-0101");
  /* Staff and manager headings block everything under them. */
  for (const hd of ["Location Managers", "Branch Managers", "Our Staff", "Meet Our Team", "Grain Buyers", "Merchandisers", "Contacts",
    "Agronomists", "Superintendents", "Originators"])
    assert.equal(oneOf(`<h2>${hd}</h2><p>x</p><p>y</p><p>z</p><p>Phone: 319-555-0101</p>`), null, hd);
  assert.equal(oneOf(`<h2>Our Staff</h2><h3>Town</h3><p>Phone: 319-555-0101</p>`), null, "a lower heading under a staff heading");
  assert.equal(oneOf(`<h2>Our Staff</h2><p>a</p><h2>Town</h2><p>Phone: 319-555-0101</p>`), "319-555-0101", "a new heading of the same rank ends it");
  const tg = [{ id: "d", operator: "Acme Grain", location: "Dike", state: "IA" }, { id: "a", operator: "Acme Grain", location: "Allison", state: "IA" }];
  const listed = ACME(`<h3>Location Managers</h3><p>Dike: 319-555-0101<br>Allison: 319-555-0102</p>`, {}, tg);
  assert.equal(listed.fill.size, 0, "a town list under a managers heading is no one's");
  /* A fax marker on a wrapper. */
  for (const w of [`<div class="fax"><p>Phone: 319-555-0101</p></div>`, `<li id="faxNumber"><span>Phone: 319-555-0101</span></li>`,
    `<div title="Fax"><p>Phone: 319-555-0101</p></div>`, `<div class="contact-fax-line"><div><p>Phone: 319-555-0101</p></div></div>`])
    assert.equal(oneOf(w), null, w);
  /* Any email that is not a general mailbox, even a reserved example address. */
  assert.equal(oneOf(`<p>Phone: 319-555-0101</p><p>jdoe@example.com</p>`), null);
  assert.equal(oneOf(`<p>Phone: 319-555-0101</p><p>removed@example.com</p>`), null);
  assert.equal(oneOf(`<p>Phone: 319-555-0101</p><p>info@example.com</p>`), "319-555-0101");
  /* Another town's elevator in a sentence; an address with no state. */
  const dike = { location: "Dike" };
  assert.equal(oneOf(`<p>Deliveries go to the Parkersburg elevator.</p><p>Phone: 319-555-0101</p>`, dike), null);
  assert.equal(oneOf(`<p>Bring grain to our Parkersburg scale</p><p>Phone: 319-555-0101</p>`, dike), null);
  assert.equal(oneOf(`<p>100 Main St, Parkersburg 50665</p><p>Phone: 319-555-0101</p>`, dike), null);
  assert.equal(oneOf(`<p>100 Main St, Dike 50624</p><p>Phone: 319-555-0101</p>`, dike), "319-555-0101");
});

test("checker round 6: page-builder wrappers, more after-hours and staff wording, given names with business words, wrong towns", () => {
  const W = (h, body) => `<div class="elementor-widget-wrap"><div class="elementor-widget"><h2>${h}</h2></div></div>` +
    `<div class="elementor-widget-wrap"><div class="elementor-widget"><p>${body}</p></div></div>`;
  /* A heading in its own wrapper governs the numbers after it. */
  for (const h of ["Location Managers", "Our Team", "After Hours", "Fax"])
    assert.equal(oneOf(W(h, "Phone: 319-555-0101")), null, h);
  /* until the next heading of equal or higher rank. */
  assert.equal(oneOf(W("Our Team", "Lots of people") + W("Grain Office", "Phone: 319-555-0101")), "319-555-0101", "a new h2 ends it");
  assert.equal(oneOf(`<div><h2>Our Team</h2></div><div><h3>Town</h3></div><div><p>Phone: 319-555-0101</p></div>`), null, "an h3 under it does not");
  /* A footer number is not governed by a heading in the page body. */
  assert.equal(oneOf(`<div><h2>Our Team</h2></div><p>People</p><footer><p>Phone: 319-555-0101</p></footer>`), "319-555-0101");
  /* After-hours wording. */
  for (const a of ["Nights &amp; Weekends", "After 5pm", "After 5:30 p.m. and other times", "Night line", "Weekend", "Dump Line", "On call", "On-call"])
    assert.equal(oneOf(`<p>${a}</p><p>Phone: 319-555-0101</p>`), null, a);
  /* Staff wording as plain paragraphs, governing what follows. */
  for (const a of ["Location Managers", "Who to call", "Who to Call:"])
    assert.equal(oneOf(`<p>${a}</p><p>x</p><p>y</p><p>z</p><p>Phone: 319-555-0101</p>`), null, a);
  /* A given name with a business word is a person. */
  for (const n of ["Duane Store", "Mary Weather", "Tom Sales", "DUANE SALES", "Sales - Tom Weather"])
    assert.equal(oneOf(`<p>${n}</p><p>Phone: 319-555-0101</p>`), null, n);
  /* Wrong town on a one-town board. */
  const dike = { location: "Dike" };
  for (const x of [`<p>Located in Parkersburg</p>`, `<h2>Parkersburg Office</h2>`, `<p>100 Main, Parkersburg</p>`,
    `<div><h2>Parkersburg Office</h2></div>`, `<p>We are located at Lake Mills.</p>`])
    assert.equal(oneOf(`${x}<p>Phone: 319-555-0101</p>`, dike), null, x);
  for (const x of [`<p>Located in Dike</p>`, `<h2>Main Office</h2>`, `<p>100 Main, Dike</p>`, `<p>100 Main St, Suite 2</p>`])
    assert.equal(oneOf(`${x}<p>Phone: 319-555-0101</p>`, dike), "319-555-0101", x);
  /* Multi-town: Headquarters and Call Us lines never go to a town. */
  const tg = [{ id: "d", operator: "Acme Grain", location: "Dike", state: "IA" }, { id: "a", operator: "Acme Grain", location: "Allison", state: "IA" }];
  for (const x of [`<h2>Dike</h2><p>Headquarters</p><p>Phone: 319-555-0101</p>`, `<h2>Dike Headquarters</h2><p>Phone: 319-555-0101</p>`,
    `<h2>Dike</h2><p>Call Us: 319-555-0101</p>`, `<h2>Headquarters</h2><h3>Dike</h3><p>Phone: 319-555-0101</p>`])
    assert.equal(ACME(x, {}, tg).fill.size, 0, x);
  assert.equal(ACME(`<h2>Dike</h2><p>Phone: 319-555-0101</p><h2>Allison</h2><p>Phone: 319-555-0102</p>`, {}, tg).fill.size, 2, "plain town sections still fill");
});

test("each fill comes with only its line and the headings over it, masked: no address in any spelling, no other number, no name", () => {
  const d = ACME(`<h2>Contact</h2><p>a</p><p>b</p><p>c</p><p>d</p><p>Phone: 319-555-0101</p><p>e</p><p>f</p><h2>Write to us</h2><p>jo@acme.example</p>`);
  const r = d.review.get("t");
  assert.deepEqual(Object.keys(r).sort(), ["headings", "line"], "nothing around the line");
  assert.equal(r.line, "Phone: 319-555-0101");
  assert.deepEqual(r.headings, ["Acme Grain", "Contact"]);
  const M = (x) => masked(x, { keep: "3195550101", skip: new Set(["acme", "dike"]) });
  /* The checker's cases: no token of a name, an address or another number survives. */
  const cases = { "Jose de la Cruz": ["Jose", "de", "la", "Cruz"], "Kyle's Desk": ["Kyle"], "Questions? Ask for Pfeiffer": ["Pfeiffer", "Ask"],
    "Pfeiffer, J.": ["Pfeiffer", "J"], "xavier quist": ["xavier", "quist"], "duane pfeiffer": ["duane", "pfeiffer"],
    "Contact Tanner Hill": ["Tanner", "Hill"], "O'BRIEN": ["BRIEN", "O'"], "SEAN": ["SEAN"], "jdoe(a)a-coop.com": ["jdoe", "coop", "com"],
    "jdoe at a-coop": ["jdoe", "coop"], "jdoe -at- a-coop.com": ["jdoe", "coop", "com"], "jdoe_at_a-coop.com": ["jdoe", "coop"],
    "Email jdoe": ["jdoe", "Email"], "Text 555-0177": ["555", "0177"], "Cell: 555-0177": ["555", "0177", "Cell"], "ext. 4411": ["4411", "ext"],
    "319-555-CORN": ["319", "555", "CORN"], "josé@acme.example": ["josé", "example"], "o'brien@x.com": ["brien"],
    "Mary.Jo [at] acme [dot] com": ["Mary", "Jo"], "jo＠acme.com": ["jo"] };
  for (const [c, bad] of Object.entries(cases)) {
    const out = M(c);
    for (const w of bad) assert.doesNotMatch(out, new RegExp(`(^|[^\\p{L}])${w.replace(/[.()]/g, "\\$&")}($|[^\\p{L}])`, "iu"), `${c} -> ${out}`);
    assert.doesNotMatch(out, /\d/, c);
  }
  assert.equal(M("Contact Tanner Hill"), "Contact \u2026");
  assert.equal(M("Jose de la Cruz \u2026 SEAN"), "\u2026", "repeats collapse");
  /* The filled number itself stays on its own line; every other number goes. */
  assert.equal(M("Phone: 319-555-0101 Cell 319-555-0199"), "Phone: 319-555-0101 \u2026");
  assert.equal(masked("Phone: 319-555-0101", { skip: new Set() }), "Phone:", "a heading keeps no digits at all");
  for (const k of ["Acme Grain", "Contact Us", "Grain Office", "Dike Office", "Main Office Hours", "Dike IA", "Iowa"]) assert.equal(M(k), k, k);
  /* Control characters, and a cap. */
  assert.equal(M("Grain\u0000Office\u0007"), "Grain Office");
  assert.doesNotMatch(M("Grain\u0000"), /\p{Cc}/u);
  assert.ok(M("grain ".repeat(200)).length <= 200);
  /* The review a person reads, as the commit message carries it. */
  const txt = reviewText({ on: "2026-12-22", boards: { t: { host: "x.example", url: "https://x.example/", label: "Phone", ...r } } }, "own-site-phones/2026-12-22");
  assert.match(txt, /line:  Phone: 319-555-0101/);
  assert.doesNotMatch(txt, /Duane|jo@/);
  /* Published page addresses: scheme, host and a generic path only. */
  const U = (u) => safeUrl(u, new Set(["acme", "dike"]));
  assert.equal(U("https://x.example/contact-us?ref=jdoe#map"), "https://x.example/contact-us");
  assert.equal(U("https://x.example/about/staff/jo-smith"), "https://x.example/about");
  assert.equal(U("https://x.example/locations/dike.html"), "https://x.example/locations/dike.html");
  assert.equal(U("https://x.example/p/12345/contact"), "https://x.example/");
  assert.equal(U("https://x.example/acme-grain/contact/"), "https://x.example/acme-grain/contact/");
  assert.equal(U("https://X.example/Kyle-Pfeiffer"), "https://x.example/");
  /* A person's page is never one of the pages read. */
  const next = nextPages(`<a href="/staff/kyle-pfeiffer">Contact Kyle</a><a href="/team/jo">About Jo</a><a href="/contact-us">Contact</a>`, "https://x.example/");
  assert.ok(!next.some((u) => /staff|team/.test(u)), next.join(" "));
  assert.ok(next.includes("https://x.example/contact-us"));
});

test("the record and the manifest carry only a page's scheme, host and generic path; a person's page is never read", async () => {
  const t = scratch();
  try {
    const home = HOME.replace(/<body([^>]*)>/i, `<body$1><a href="/staff/kyle-pfeiffer">Kyle</a><a href="/contact-us?who=jdoe#map">Contact</a>`);
    const web = fakeWeb({ "https://elev.example/robots.txt": { status: 404 }, "https://elev.example/": { body: home },
      "https://elev.example/contact-us?who=jdoe": { body: home } });
    await run({ root: t, fetchImpl: web, today: "2026-12-22", read: true, gapMs: 0, log: () => {} });
    assert.ok(!web.asked.some((a) => /staff/.test(a.url)), "a person's page is not read");
    const rec = readFileSync(join(t, LEDGER), "utf8");
    assert.doesNotMatch(rec, /jdoe|\?who|#map|kyle/i);
    assert.match(rec, /https:\/\/elev\.example\/contact-us"/);
    const m = JSON.parse(readFileSync(join(t, "sources/elev-williamston.json"), "utf8"));
    assert.equal(m.phoneSource.url, safeUrl(m.phoneSource.url));
    assert.doesNotMatch(m.phoneSource.url, /[?#]/);
  } finally { rmSync(t, { recursive: true, force: true }); }
});

test("each number is cited by the exact page it was read on, or not filled at all", async () => {
  const base = { operator: "Example Farmers Elevator" };
  const cases = [["/contactus", "https://elev.example/contactus"],
    ["/index.cfm?show=11&mid=3#top", "https://elev.example/index.cfm?show=11&mid=3"],
    ["/pages/custom.php?id=12366&utm_source=x", "https://elev.example/pages/custom.php?id=12366"],
    ["/staff/duane-pfeiffer", null], ["/contact.php?who=jdoe", null], ["/duane-pfeiffer", null]];
  for (const [path, want] of cases) {
    const t = scratch();
    try {
      /* The home page names the company and links on; only the linked page prints the number. */
      const home = `<html><body><h1>${base.operator}</h1><a href="${path}">Contact</a></body></html>`;
      const asked = new URL(path, "https://elev.example/"); asked.hash = "";
      const web = fakeWeb({ "https://elev.example/robots.txt": { status: 404 }, "https://elev.example/": { body: home },
        [asked.href]: { body: HOME } });
      /* A person's page is never even read; the others are read, and cited exactly or not at all. */
      const s = await run({ root: t, fetchImpl: web, today: "2026-12-22", read: true, gapMs: 0, log: () => {} });
      const m = JSON.parse(readFileSync(join(t, "sources/elev-williamston.json"), "utf8"));
      if (want) {
        assert.equal(s.filled, 1, path);
        assert.equal(m.phoneSource.url, want, path);
        assert.ok(ownSiteSourced(m, JSON.parse(readFileSync(join(t, LEDGER), "utf8"))), path);
      } else {
        assert.equal(s.filled, 0, path);
        assert.ok(!m.phone, path);
        if (/staff/.test(path)) assert.ok(!web.asked.some((a) => /staff/.test(a.url)), "a person's page is not read");
      }
    } finally { rmSync(t, { recursive: true, force: true }); }
  }
  /* decide() itself: a number read only on a page that cannot be cited is left blank, never cited to another page. */
  const one = (url) => decide({ pages: [{ url: "https://x.example/", html: "<h1>Acme Grain</h1>" }, { url, html: `<h1>Acme Grain</h1><p>Phone: 319-555-0101</p>` }],
    targets: [{ id: "t", operator: "Acme Grain", location: "Town", state: "IA" }], readOn: "2026-12-22" });
  assert.equal(one("https://x.example/staff/duane-pfeiffer").fill.size, 0);
  assert.equal(one("https://x.example/staff/duane-pfeiffer").unsure.get("t"), "the page it is printed on cannot be cited as is");
  assert.equal(one("https://x.example/aboutus").fill.get("t").phoneSource.url, "https://x.example/aboutus");
  for (const p of ["/our-staff/jo", "/meet-the-team/jo", "/staff-directory/jo", "/about/team-members/jo", "/people/jo", "/bios/jo", "/profile/jo"])
    assert.ok(PERSON_PATH.test(p), p);
  for (const p of ["/contact-us/", "/locations/dike", "/about/team"]) assert.ok(!PERSON_PATH.test(p), p);
  assert.equal(exactUrl("https://x.example/our-team"), "");
});
