#!/usr/bin/env node
/* READ EACH ELEVATOR'S OWN WEBSITE ONCE FOR ITS PHONE NUMBER -- 2026-12-22.
 *
 * Owner, Dec 22: one run, approved (.github/workflows/own-site-phones.yml, by
 * hand only, no schedule). The rules are in lib/own-site-phones.mjs; this file
 * is the reading and the writing.
 *
 * MANNERS. The label in lib/ua.mjs and nothing else. robots.txt first, from
 * lib/robots.mjs, obeyed, a group naming us included. One request at a time per
 * host and at least ten seconds between them (lib/hostgate.mjs), robots.txt
 * counted. At most three pages a site: the home page, a contact page and a
 * locations or about page. Plain GET only: no login, no form, no browser, no
 * script run. A redirect is followed only on the same site. A 401, 403, 429 or
 * a bot check is a no: the site is written down as refused that day and never
 * asked again; robots.txt saying no is the same.
 *
 * OUTPUT. sources/<id>.json gains phone and phoneSource for each number found;
 * a manifest that already has a phone is never touched. data/own-site-phones.json
 * keeps, per site, what was asked, when and with what answer (no numbers). The
 * log carries counts only.
 *
 *   node scripts/own-site-phones.mjs            count the places and sites, ask nothing
 *   node scripts/own-site-phones.mjs --read     ask, and write what was found
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { UA } from "../lib/ua.mjs";
import { mayRead } from "../lib/robots.mjs";
import { HostGate, HOST_GAP_MS } from "../lib/hostgate.mjs";
import { digits10 } from "../lib/roster-phones.mjs";
import { orgKey } from "../lib/orgkey.mjs";
import { targets, decide, nextPages, notOwnSite, siteHost, townWords, refusedStatus, isBotPage, isLoginPage,
  MAX_PAGES, KIND } from "../lib/own-site-phones.mjs";

export const LEDGER = "data/own-site-phones.json";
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
  return { manifests, merged, ledger, registry };
}

/**
 * One site: robots.txt, then up to three pages. Returns
 * { status: "read"|"refused"|"robots"|"offsite"|"unreachable", why, pages: [{ url, html }] }.
 * fetchImpl is called only through the gate.
 */
export async function readSite(site, { fetchImpl, gate, robotsCache = new Map(), log = () => {} }) {
  const host = site.host;
  let origin;
  try { origin = new URL(site.start).origin; } catch { return { status: "unreachable", why: "no web address", pages: [] }; }
  const gated = (url, opts) => gate.run(url, () => fetchImpl(url, opts));
  const pages = [];
  const tried = new Set();
  /* One page, redirects followed by hand and only on this site. */
  const get = async (url) => {
    let u = url;
    for (let hop = 0; hop < 4; hop++) {
      if (tried.has(u) && hop > 0) return { skip: "a redirect loop" };
      tried.add(u);
      if (notOwnSite(u) || siteHost(u) !== host) return { offsite: true };
      if (isLoginPage(u)) return { skip: "a login page" };
      const ok = await mayRead(u, robotsCache, gated);
      if (!ok.ok) return { robots: ok.why };
      let res;
      try {
        res = await gated(u, { headers: { "user-agent": UA, accept: "text/html" }, redirect: "manual",
                                signal: AbortSignal.timeout(20000) });
      } catch (e) { return { unreachable: String(e?.message ?? e).slice(0, 120) }; }
      if (refusedStatus(res.status)) return { refused: `HTTP ${res.status}` };
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers?.get?.("location");
        if (!loc) return { skip: `HTTP ${res.status} with nowhere to go` };
        try { u = new URL(loc, u).href; } catch { return { skip: "a broken redirect" }; }
        continue;
      }
      if (!res.ok) return { skip: `HTTP ${res.status}`, server: res.status >= 500 };
      const type = String(res.headers?.get?.("content-type") ?? "text/html");
      if (!/html/i.test(type)) return { skip: "not a web page" };
      const html = String(await res.text()).slice(0, 2_000_000);
      if (isBotPage(html)) return { refused: "a bot check" };
      return { url: u, html };
    }
    return { skip: "too many redirects" };
  };

  const first = await get(origin + "/");
  if (first.refused) return { status: "refused", why: first.refused, pages };
  if (first.robots) return { status: "robots", why: "robots.txt says no", pages };
  if (first.offsite) return { status: "offsite", why: "the home page sends readers to another site", pages };
  if (first.unreachable || first.server) return { status: "unreachable", why: first.unreachable ?? first.skip, pages };
  if (!first.html) return { status: "unreachable", why: first.skip ?? "no page", pages };
  pages.push({ url: first.url, html: first.html });
  for (const next of nextPages(first.html, first.url)) {
    if (pages.length >= MAX_PAGES) break;
    if (pages.some((p) => p.url === next)) continue;
    const r = await get(next);
    if (r.refused) return { status: "refused", why: r.refused, pages: [] };
    if (r.html) pages.push({ url: r.url, html: r.html });
  }
  return { status: "read", why: "", pages };
}

/* A licence roll that prints another number for the same business in the same
   town: reported, not resolved. rolls is Map(orgKey -> Set(digits)). */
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

export async function run({ root, fetchImpl = fetch, today, read = false, gapMs = HOST_GAP_MS, sleep,
                            concurrency = 6, budgetMs = 100 * 60_000, now = Date.now, log = console.log }) {
  if (!DAY.test(String(today ?? ""))) throw new Error("today must be YYYY-MM-DD");
  const { manifests, merged, ledger, registry } = loadInputs(root);
  const { sites, counts, why } = targets({ manifests, merged, ledger });
  log(`places listed without a phone, on an elevator's own site: ${counts.targets} on ${counts.sites} sites`);
  log(`not asked: ${counts.hasPhone} boards with a phone, ${counts.placeHasPhone} places with a phone from another board, ` +
      `${counts.noOwnSite} with no own site on file, ${counts.notUS} outside the US, ${counts.askedBefore} asked before`);
  const summary = { ...counts, notOwnSite: why, asked: 0, read: 0, refused: 0, robots: 0, offsite: 0, unreachable: 0,
    notReached: 0, filled: 0, unsure: 0, conflicts: 0, fax: 0, person: 0, areaCode: 0 };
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
  const gate = new HostGate({ gapMs, ...(sleep ? { sleep } : {}), spaced: () => true });
  const robotsCache = new Map();
  const start = now();
  const queue = [...sites];
  const changed = new Set();

  const work = async () => {
    for (let site = queue.shift(); site; site = queue.shift()) {
      if (now() - start > budgetMs) { summary.notReached += site.ids.length; continue; }
      summary.asked++;
      let r;
      try { r = await readSite(site, { fetchImpl, gate, robotsCache }); }
      catch (e) { r = { status: "unreachable", why: String(e?.message ?? e).slice(0, 120), pages: [] }; }
      summary[r.status] = (summary[r.status] ?? 0) + 1;
      const entry = { status: r.status, on: today, ids: site.ids };
      if (r.why) entry.why = r.why;
      if (r.status === "read") {
        entry.pages = r.pages.map((p) => p.url);
        const tg = site.ids.map((id) => byId.get(id));
        const d = decide({ pages: r.pages, targets: tg, siteTowns: [...(townsOnHost.get(site.host) ?? [])], readOn: today });
        summary.fax += d.counts.fax; summary.person += d.counts.person; summary.areaCode += d.counts.areaCode;
        entry.filled = []; entry.unsure = {}; entry.conflicts = [];
        for (const [id, why] of d.unsure) { entry.unsure[id] = why; summary.unsure++; }
        for (const [id, f] of d.fill) {
          const m = byId.get(id);
          const onDisk = readJson(m._file, null);
          if (!onDisk || digits10(onDisk.phone)) { entry.conflicts.push(id); summary.conflicts++; continue; }
          if (rollConflict(m, f.phone, rolls)) { entry.conflicts.push(id); summary.conflicts++; continue; }
          onDisk.phone = f.phone;
          onDisk.phoneSource = f.phoneSource;
          writeFileSync(m._file, JSON.stringify(onDisk, null, 2) + "\n");
          changed.add(id);
          entry.filled.push(id);
          summary.filled++;
        }
        if (!entry.conflicts.length) delete entry.conflicts;
        if (!Object.keys(entry.unsure).length) delete entry.unsure;
      }
      ledger.hosts[site.host] = entry;
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, 12)) }, work));

  const sorted = Object.fromEntries(Object.entries(ledger.hosts).sort(([a], [b]) => a.localeCompare(b)));
  const out = {
    note: "Elevators' own websites, each read once for its business phone number (scripts/own-site-phones.mjs). " +
      "Per site: what was asked, the day, and the answer; the numbers are in each board's manifest with the page they were printed on. " +
      "A site marked refused or robots is never asked again.",
    kind: KIND,
    last: { on: today, ...Object.fromEntries(Object.entries(summary).filter(([k]) => k !== "notOwnSite")) },
    hosts: sorted,
  };
  writeFileSync(join(root, LEDGER), JSON.stringify(out, null, 1) + "\n");
  log(`asked ${summary.asked} sites: ${summary.read} read, ${summary.refused} refused, ${summary.robots} closed by robots.txt, ` +
      `${summary.offsite} sent elsewhere, ${summary.unreachable} unreachable; ${summary.notReached} places not reached in the time`);
  log(`numbers filled: ${summary.filled}; left blank: ${summary.unsure} unsure, ${summary.conflicts} conflicts; ` +
      `skipped on the pages: ${summary.fax} fax, ${summary.person} beside a person, ${summary.areaCode} out-of-state area codes`);
  return summary;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const today = arg("--today", new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }));
  run({ root, today, read: args.includes("--read"), concurrency: Number(arg("--concurrency", "6")),
        budgetMs: Number(arg("--budget", "6000")) * 1000 })
    .then((s) => { if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `filled=${s.filled}\n`, { flag: "a" }); })
    .catch((e) => { console.error(`own-site phones: ${String(e?.message ?? e).slice(0, 200)}`); process.exit(1); });
}
