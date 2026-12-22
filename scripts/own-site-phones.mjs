#!/usr/bin/env node
/* READ EACH ELEVATOR'S OWN WEBSITE ONCE FOR ITS PHONE NUMBER -- 2026-12-22.
 *
 * Owner, Dec 22: one run, approved (.github/workflows/own-site-phones.yml, by
 * hand only, no schedule). The rules are in lib/own-site-phones.mjs; this file
 * is the reading and the writing.
 *
 * MANNERS. The label in lib/ua.mjs and nothing else. robots.txt first, obeyed
 * (lib/robots.mjs reads it, a group naming any form of our label included); a
 * robots.txt that redirects off the site is treated as unavailable and nothing
 * is read; one that answers 401, 403 or 429 is a no; one that cannot be read
 * (5xx, no answer) means the site is not read and is recorded "unreachable".
 * One request at a time per host and at least ten seconds between them
 * (lib/hostgate.mjs), robots.txt and every redirect hop counted. At most three
 * pages a site: the home page (or, on a domain several companies share, the
 * company's own path), a contact page and a locations or about page. Plain GET
 * only: no login, no form, no browser, no script run. A redirect is followed
 * by hand and only on the same site. A 401, 403, 429 or a bot check (on any
 * status) is a no: the site is written down as refused that day and never
 * asked again.
 *
 * OUTPUT. sources/<id>.json gains phone and phoneSource for each number found;
 * a manifest that already has a phone is never touched. data/own-site-phones.json
 * keeps, per site, what was asked, when and with what answer, and per board
 * filled a hash of the number written (never the number). It is written after
 * every site, so a run cut short keeps what it asked. The log carries counts.
 *
 *   node scripts/own-site-phones.mjs            count the places and sites, ask nothing
 *   node scripts/own-site-phones.mjs --read     ask, and write what was found
 *   node scripts/own-site-phones.mjs --hold <branch>   the numbers go to that review branch: mark the read sites waiting on it
 *   node scripts/own-site-phones.mjs --settle [--open <branch,branch>]
 *                                               mark settled each read site whose numbers are on disk (the review
 *                                               branch was merged); one whose branch is no longer open is asked again
 *
 * REVIEW. No number goes on main from the run. The workflow puts the numbers
 * (sources/ only) on a branch own-site-phones/<date>. What a person checks, per
 * board filled (the page, the label, the number's own line and the headings
 * over it, masked: no address, no other number, no name), is written outside
 * the repository (--review-out) and becomes the branch commit's message, so no
 * review file is ever in a tree a merge could bring to main. bids is public:
 * nothing around the line is kept. A person reads the commit and merges the
 * branch by hand, or deletes it (a branch is not closed any other way). The
 * record on main marks each read site waiting on that branch (committed:
 * false, review: <branch>), and no later run asks it again while it exists.
 *
 *   node scripts/own-site-phones.mjs --review-text <file>   the commit message for a review file
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, renameSync } from "node:fs";
import { safeFetch } from "../lib/safe-fetch.mjs";   /* no stopped host, no redirect to one */
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { UA } from "../lib/ua.mjs";
import { pathAllowedFor } from "../lib/robots.mjs";
import { HostGate, HOST_GAP_MS } from "../lib/hostgate.mjs";
import { digits10 } from "../lib/roster-phones.mjs";
import { orgKey } from "../lib/orgkey.mjs";
import { stoppedOf } from "../lib/sources.mjs";
import { targets, restrictedHosts, decide, nextPages, notOwnSite, siteHost, inScope, townWords, refusedStatus, botSign,
  isLoginPage, numberHash, safeUrl, exactUrl, MAX_PAGES, KIND } from "../lib/own-site-phones.mjs";

export const LEDGER = "data/own-site-phones.json";
/* The review is never in the repository: --review-out names a file outside it. */
export function reviewText(review, branch = "") {
  const boards = Object.entries(review?.boards ?? {});
  const out = [`own-site phones: ${boards.length} boards given the number printed on their own site, for review`, "",
    `Read on ${review?.on ?? "?"}. Check each line below against its page. Merge ${branch || "this branch"} by hand to publish them`,
    "(take a board's manifest out of the merge to leave it blank), or delete the branch to ask again on the next run.",
    "Names, addresses and other numbers are masked; nothing around the line is kept, the page has it.", ""];
  for (const [id, b] of boards) {
    out.push(`${id} (${b.host})`, `  page:  ${b.url}`, `  label: ${b.label}`, `  line:  ${b.line}`);
    if (b.headings?.length) out.push(`  under: ${b.headings.join(" > ")}`);
    out.push("");
  }
  return out.join("\n");
}
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const readJson = (p, dflt) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return dflt; } };

export function loadInputs(root) {
  const manifests = [];
  for (const f of readdirSync(join(root, "sources")).filter((f) => f.endsWith(".json"))) {
    const m = readJson(join(root, "sources", f), null);
    if (m && typeof m.id === "string") manifests.push({ ...m, _file: join(root, "sources", f) });
  }
  const merged = [];
  const md = join(root, "data/merged");
  if (existsSync(md)) for (const f of readdirSync(md).filter((f) => f.endsWith(".json"))) {
    const p = readJson(join(md, f), null);
    if (p && typeof p === "object" && !Array.isArray(p)) merged.push(p);
  }
  const ledger = readJson(join(root, LEDGER), { hosts: {} });
  if (!ledger.hosts) ledger.hosts = {};
  const registry = readJson(join(root, "geocodes/places.json"), {})?.registry ?? {};
  const index = readJson(join(root, "data/index.json"), { sources: [] });
  return { manifests, merged, ledger, registry, index };
}

/* A response's headers as a plain object (for lib/cdp.mjs botCheckSign). */
const headersOf = (res) => {
  const o = {};
  try { res.headers?.forEach?.((v, k) => { o[k] = v; }); } catch { /* none */ }
  return o;
};

/**
 * One site: robots.txt, then up to three pages. Returns
 * { status: "read"|"refused"|"robots"|"offsite"|"unreachable", why, pages: [{ url, html }] }.
 * fetchImpl is called only through the gate.
 */
export async function readSite(site, { fetchImpl, gate }) {
  const host = site.host, scope = site.scope ?? "";
  let origin, start;
  try { start = new URL(site.start); origin = start.origin; } catch { return { status: "unreachable", why: "no web address", pages: [] }; }
  const gated = (url, opts) => gate.run(url, () => safeFetch(url, opts, fetchImpl));
  const ask = (url, accept) => gated(url, { headers: { "user-agent": UA, accept }, redirect: "manual", signal: AbortSignal.timeout(20000) });

  /* robots.txt, redirects followed by hand and only on this site. */
  let robots = null;
  {
    let u = origin + "/robots.txt";
    for (let hop = 0; hop < 4 && robots === null; hop++) {
      let res;
      try { res = await ask(u, "text/plain"); }
      catch (e) { return { status: "unreachable", why: "robots.txt did not answer", pages: [] }; }
      if (refusedStatus(res.status)) return { status: "robots", why: `robots.txt answered HTTP ${res.status}`, pages: [] };
      if (res.status >= 300 && res.status < 400) {
        let next;
        try { next = new URL(res.headers?.get?.("location") ?? "", u).href; } catch { next = ""; }
        if (!next || siteHost(next) !== host) return { status: "offsite", why: "robots.txt sends readers to another site", pages: [] };
        u = next; continue;
      }
      if (res.status >= 500) return { status: "unreachable", why: `robots.txt answered HTTP ${res.status}`, pages: [] };
      const body = res.ok ? String(await res.text()).slice(0, 200000) : "";
      if (botSign({ headers: headersOf(res), body })) return { status: "refused", why: "a bot check", pages: [] };
      robots = res.ok ? body : "";   // a 4xx robots.txt (not there) allows everything
    }
    if (robots === null) return { status: "unreachable", why: "robots.txt redirects too often", pages: [] };
  }
  const allowed = (url) => { try { const x = new URL(url); return pathAllowedFor(robots, x.pathname + x.search); } catch { return false; } };

  const pages = [];
  const tried = new Set();
  const get = async (url) => {
    let u = url;
    for (let hop = 0; hop < 4; hop++) {
      if (tried.has(u) && hop > 0) return { skip: "a redirect loop" };
      tried.add(u);
      if (notOwnSite(u) || !inScope(u, host, scope)) return { offsite: true };
      if (isLoginPage(u)) return { skip: "a login page" };
      if (!allowed(u)) return { closed: true };
      let res;
      try { res = await ask(u, "text/html"); }
      catch (e) { return { unreachable: String(e?.message ?? e).slice(0, 120) }; }
      if (refusedStatus(res.status)) return { refused: `HTTP ${res.status}` };
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers?.get?.("location");
        if (!loc) return { skip: `HTTP ${res.status} with nowhere to go` };
        try { u = new URL(loc, u).href; } catch { return { skip: "a broken redirect" }; }
        continue;
      }
      const html = String(await res.text().catch(() => "")).slice(0, 2_000_000);
      /* A bot check is a no on any status. */
      if (botSign({ headers: headersOf(res), body: html })) return { refused: "a bot check" };
      if (!res.ok) return { skip: `HTTP ${res.status}`, server: res.status >= 500 };
      const type = String(res.headers?.get?.("content-type") ?? "text/html");
      if (!/html/i.test(type)) return { skip: "not a web page" };
      return { url: u, html };
    }
    return { skip: "too many redirects" };
  };

  const first = await get(scope ? start.href : origin + "/");
  if (first.refused) return { status: "refused", why: first.refused, pages };
  if (first.closed) return { status: "robots", why: "robots.txt says no", pages };
  if (first.offsite) return { status: "offsite", why: "the first page sends readers to another site", pages };
  if (first.unreachable || first.server) return { status: "unreachable", why: first.unreachable ?? first.skip, pages };
  if (!first.html) return { status: "unreachable", why: first.skip ?? "no page", pages };
  pages.push({ url: first.url, html: first.html });
  for (const next of nextPages(first.html, first.url, scope)) {
    if (pages.length >= MAX_PAGES) break;
    if (pages.some((p) => p.url === next)) continue;
    const r = await get(next);
    if (r.refused) return { status: "refused", why: r.refused, pages: [] };
    if (r.html) pages.push({ url: r.url, html: r.html });
  }
  return { status: "read", why: "", pages };
}

/* A licence roll that prints another number for the same business in the same
   town: reported, not resolved. Map(orgKey -> Set(digits)). */
export function rollNumbers(registry) {
  const out = new Map();
  for (const r of Object.values(registry ?? {})) {
    const key = orgKey(r?.state, r?.location, r?.operator), d = digits10(r?.phone);
    if (!key || !d) continue;
    if (!out.has(key)) out.set(key, new Set());
    out.get(key).add(d);
  }
  return out;
}
function rollConflict(m, phone, rolls) {
  const key = orgKey(m.state, m.town || m.location, m.operator);
  const set = key ? rolls.get(key) : null;
  return Boolean(set && set.size && !set.has(digits10(phone)));
}

function writeLedger(root, ledger, summary, today) {
  const sorted = Object.fromEntries(Object.entries(ledger.hosts).sort(([a], [b]) => a.localeCompare(b)));
  const out = {
    note: "Elevators' own websites, each read once for its business phone number (scripts/own-site-phones.mjs). " +
      "Per site: what was asked, the day, and the answer; the numbers are in each board's manifest with the page they were printed on, " +
      "and `filled` keeps a fingerprint of each number written, never the number. A site marked refused or robots is never asked again.",
    kind: KIND,
    last: { on: today, ...Object.fromEntries(Object.entries(summary).filter(([k]) => k !== "notOwnSite")) },
    hosts: sorted,
  };
  const p = join(root, LEDGER);
  writeFileSync(p + ".tmp", JSON.stringify(out, null, 1) + "\n");
  renameSync(p + ".tmp", p);
}

export async function run({ root, fetchImpl = globalThis.fetch, today, read = false, gapMs = HOST_GAP_MS, sleep,
                            concurrency = 6, budgetMs = 100 * 60_000, now = Date.now, log = console.log, reviewOut = null }) {
  if (!DAY.test(String(today ?? ""))) throw new Error("today must be YYYY-MM-DD");
  const { manifests, merged, ledger, registry, index } = loadInputs(root);
  const restricted = restrictedHosts({ manifests, index, stoppedOf });
  const { sites, counts, why } = targets({ manifests, merged, ledger, restricted, today });
  log(`places listed without a phone, on an elevator's own site: ${counts.targets} on ${counts.sites} sites`);
  log(`not asked: ${counts.hasPhone} boards with a phone, ${counts.placeHasPhone} places with a phone from another board, ` +
      `${counts.noOwnSite} with no own site on file, ${counts.restricted} on a site that stopped or refused our readers ` +
      `(${restricted.size} hosts), ${counts.otherCompany} named for another company, ${counts.sharedDomain} on a shared domain ` +
      `with no company path, ${counts.notUS + counts.noState} outside the US or with no state, ${counts.askedBefore} asked before`);
  const summary = { ...counts, restrictedHosts: restricted.size, notOwnSite: why, asked: 0, read: 0, refused: 0, robots: 0,
    offsite: 0, unreachable: 0, notReached: 0, filled: 0, unsure: 0, conflicts: 0, fax: 0, person: 0, notBusiness: 0,
    areaCode: 0, otherTown: 0, notNamed: 0 };
  if (!read) return summary;

  const byId = new Map(manifests.map((m) => [m.id, m]));
  const rolls = rollNumbers(registry);
  const townsOnHost = new Map();
  for (const m of manifests) {
    if (m.retired) continue;
    const h = siteHost(m.website);
    if (!h) continue;
    if (!townsOnHost.has(h)) townsOnHost.set(h, new Set());
    for (const t of townWords(m)) townsOnHost.get(h).add(t.toLowerCase());
  }
  const skipOf = (site) => new Set(site.ids.flatMap((id) => [...townWords(byId.get(id) ?? {}), byId.get(id)?.operator ?? ""])
    .flatMap((t) => String(t).toLowerCase().split(/[^a-z]+/)).filter(Boolean));
  const gate = new HostGate({ gapMs, ...(sleep ? { sleep } : {}), spaced: () => true });
  const start = now();
  const queue = [...sites];

  const review = { on: today, boards: {} };
  const writeReview = () => {
    if (!reviewOut || !Object.keys(review.boards).length) return;
    const sorted = { ...review, boards: Object.fromEntries(Object.entries(review.boards).sort(([a], [b]) => a.localeCompare(b))) };
    writeFileSync(reviewOut + ".tmp", JSON.stringify(sorted, null, 1) + "\n");
    renameSync(reviewOut + ".tmp", reviewOut);
  };
  const work = async () => {
    for (let site = queue.shift(); site; site = queue.shift()) {
      if (now() - start > budgetMs) { summary.notReached += site.ids.length; continue; }
      summary.asked++;
      let r;
      try { r = await readSite(site, { fetchImpl, gate }); }
      catch (e) { r = { status: "unreachable", why: String(e?.message ?? e).slice(0, 120), pages: [] }; }
      summary[r.status] = (summary[r.status] ?? 0) + 1;
      const entry = { host: site.host, ...(site.scope ? { scope: site.scope } : {}), status: r.status, on: today, lastAsked: today, ids: site.ids };
      /* An error's text can carry a page's full address: only the publishable part goes in the record. */
      if (r.why) entry.why = String(r.why).replace(/https?:\/\/[^\s"'<>]+/g, (u) => safeUrl(u, skipOf(site))).replace(/\p{Cc}/gu, " ").slice(0, 160);
      if (r.status === "read") {
        /* Not read for good until its numbers are committed: --settle clears this
           after the roster guard passes, in the same commit as the numbers. */
        entry.committed = false;
        entry.pages = r.pages.map((p) => exactUrl(p.url, skipOf(site)) || safeUrl(p.url, skipOf(site)));
        const tg = site.ids.map((id) => byId.get(id));
        const towns = site.scope ? tg.flatMap((m) => townWords(m)) : [...(townsOnHost.get(site.host) ?? [])];
        const d = decide({ pages: r.pages, targets: tg, siteTowns: towns, readOn: today });
        for (const k of ["fax", "person", "notBusiness", "areaCode", "otherTown", "notNamed"]) summary[k] += d.counts[k] ?? 0;
        entry.filled = {}; entry.unsure = {}; entry.conflicts = [];
        for (const [id, w] of d.unsure) { entry.unsure[id] = w; summary.unsure++; }
        for (const [id, f] of d.fill) {
          const m = byId.get(id);
          const onDisk = readJson(m._file, null);
          if (!onDisk || digits10(onDisk.phone)) { entry.conflicts.push(id); summary.conflicts++; continue; }
          if (rollConflict(m, f.phone, rolls)) { entry.conflicts.push(id); summary.conflicts++; continue; }
          onDisk.phone = f.phone;
          onDisk.phoneSource = f.phoneSource;
          writeFileSync(m._file, JSON.stringify(onDisk, null, 2) + "\n");
          entry.filled[id] = numberHash(f.phone);
          review.boards[id] = { host: site.host, url: f.phoneSource.url, label: f.phoneSource.label,
            ...(d.review?.get(id) ?? {}) };
          summary.filled++;
        }
        if (!entry.conflicts.length) delete entry.conflicts;
        if (!Object.keys(entry.unsure).length) delete entry.unsure;
      }
      ledger.hosts[site.key] = entry;
      writeLedger(root, ledger, summary, today);
      writeReview();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, 12)) }, work));
  writeLedger(root, ledger, summary, today);
  log(`asked ${summary.asked} sites: ${summary.read} read, ${summary.refused} refused, ${summary.robots} closed by robots.txt, ` +
      `${summary.offsite} sent elsewhere, ${summary.unreachable} unreachable; ${summary.notReached} places not reached in the time`);
  log(`numbers filled: ${summary.filled}; left blank: ${summary.unsure} unsure, ${summary.conflicts} conflicts; ` +
      `skipped on the pages: ${summary.fax} fax, ${summary.person} beside a person, ${summary.notBusiness} not the business's, ` +
      `${summary.areaCode} out-of-state area codes, ${summary.otherTown} under another town; ` +
      `${summary.notNamed} boards whose site does not name their company`);
  return summary;
}

const loadLedger = (root) => JSON.parse(readFileSync(join(root, LEDGER), "utf8"));
const saveLedger = (root, ledger) => {
  const p = join(root, LEDGER);
  writeFileSync(p + ".tmp", JSON.stringify(ledger, null, 1) + "\n");
  renameSync(p + ".tmp", p);
};
/* Is this board's number, from this read, on disk? */
const onDisk = (root, id, e, hash) => {
  const m = readJson(join(root, "sources", `${id}.json`), null);
  return m?.phoneSource?.kind === KIND && m.phoneSource.readOn === e.on && numberHash(m.phone) === hash;
};

/**
 * After the roster guard has passed on what --read wrote, before the numbers
 * go to the review branch: each site read this time that filled a board waits
 * on that branch (committed: false, review: branch); one that filled nothing
 * has nothing to review and is settled now.
 */
export function hold({ root, branch, log = console.log }) {
  if (!/^own-site-phones\/[\w.-]+$/.test(String(branch ?? ""))) throw new Error("branch must be own-site-phones/<name>");
  if (!existsSync(join(root, LEDGER))) { log("no record"); return { held: 0, settled: 0 }; }
  const ledger = loadLedger(root);
  let held = 0, settled = 0;
  for (const e of Object.values(ledger.hosts ?? {})) {
    if (e?.status !== "read" || e.committed !== false || e.review) continue;
    if (Object.keys(e.filled ?? {}).length) { e.review = branch; held++; }
    else { delete e.committed; settled++; }
  }
  saveLedger(root, ledger);
  log(`${held} sites wait on the review branch; ${settled} read with nothing to review`);
  return { held, settled };
}

/**
 * Run by the workflow before it asks anybody (its first step), or by hand
 * with --open listing the review branches that still exist. A review branch
 * is closed by deleting it; there is no other way to close one. For each site
 * read and not yet settled:
 *   - any of its numbers on disk (its branch was merged into main): settled,
 *     keeping a fingerprint only for the numbers that are there (a board a
 *     person took out of the merge stays blank and is not asked for again);
 *   - none on disk and its branch still exists: left waiting, not asked again;
 *   - none on disk and its branch deleted (or never pushed): left unsettled
 *     with no branch, so the next run asks the site again.
 */
export function settle({ root, open = [], log = console.log }) {
  if (!existsSync(join(root, LEDGER))) { log("no record"); return { settled: 0, dropped: 0, waiting: 0, again: 0 }; }
  const openSet = new Set(open);
  const ledger = loadLedger(root);
  let settled = 0, dropped = 0, waiting = 0, again = 0;
  for (const e of Object.values(ledger.hosts ?? {})) {
    if (e?.status !== "read" || e.committed !== false) continue;
    const fills = Object.entries(e.filled ?? {});
    const here = fills.filter(([id, h]) => onDisk(root, id, e, h));
    if (!fills.length || here.length) {
      for (const [id] of fills) if (!here.some(([x]) => x === id)) { delete e.filled[id]; dropped++; }
      delete e.committed; delete e.review; settled++;
    } else if (e.review && openSet.has(e.review)) waiting++;
    else { delete e.review; again++; }
  }
  saveLedger(root, ledger);
  log(`settled ${settled} sites (${dropped} fingerprints dropped for numbers not on disk); ${waiting} wait on an open review branch; ${again} to ask again`);
  return { settled, dropped, waiting, again };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const today = arg("--today", new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }));
  if (args.includes("--settle")) {
    settle({ root, open: String(arg("--open", "") ?? "").split(/[\s,]+/).filter(Boolean) }); process.exit(0);
  }
  if (args.includes("--hold")) { hold({ root, branch: arg("--hold") }); process.exit(0); }
  if (args.includes("--review-text")) {
    process.stdout.write(reviewText(JSON.parse(readFileSync(arg("--review-text"), "utf8")), arg("--branch", "")) + "\n"); process.exit(0);
  }
  const reviewOut = arg("--review-out", null);
  if (reviewOut && resolve(reviewOut).startsWith(root + "/")) { console.error("own-site phones: the review goes outside the repository"); process.exit(1); }
  run({ root, today, read: args.includes("--read"), reviewOut: reviewOut && resolve(reviewOut), concurrency: Number(arg("--concurrency", "6")),
        budgetMs: Number(arg("--budget", "6000")) * 1000 })
    .catch((e) => { console.error(`own-site phones: ${String(e?.message ?? e).slice(0, 200)}`); process.exit(1); });
}
