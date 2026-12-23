#!/usr/bin/env node
/* DOES EACH AGRICHARTS LOCATION'S MOBILE PAGE CARRY ITS BIDS? -- 2026-12-23.
 *
 * The check behind the switch to the mobile board (lib/agricharts-mobile.mjs).
 * For every enabled AgriCharts source it finds the board's mobile page, asks
 * that host's robots.txt first, reads the page once if robots.txt allows it,
 * and says for each source whether the page carries rows for its locationId.
 * It never reads a /markets/ page.
 *
 * Politeness is the poller's own: AGSIST/1.0, one request at a time, and at
 * least ten seconds between two requests to one host (lib/hostgate.mjs). Every
 * robots.txt is asked first, in one pass, so the page read after it on the
 * same host never waits.
 *
 *   node scripts/agricharts-mobile-check.mjs --out /tmp/acm
 *
 * Writes <out>/report.json and the pages read, <out>/pages/<host>.html. It
 * changes no source and no data file. */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { UA } from "../lib/ua.mjs";
import { robotsFor, pathAllowedFor } from "../lib/robots.mjs";
import { safeFetch } from "../lib/safe-fetch.mjs";
import { HostGate } from "../lib/hostgate.mjs";
import { AGRICHARTS_PLATFORMS, MOBILE_PATH, mobileUrlsFor, boardLocations,
         isAgriChartsMarketsPath } from "../lib/agricharts-mobile.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** Enabled AgriCharts sources grouped by board url. */
export function boardsOf(sources) {
  const boards = new Map();
  for (const s of sources) {
    if (s.enabled === false || !AGRICHARTS_PLATFORMS.includes(s.platform)) continue;
    const b = boards.get(s.url) ?? { url: s.url, platform: s.platform, sources: [] };
    b.sources.push({ id: s.id, locationId: String(s.locationId ?? ""), operator: s.operator, location: s.location });
    boards.set(s.url, b);
  }
  return [...boards.values()].sort((a, b) => a.url.localeCompare(b.url));
}

async function main() {
  const args = process.argv.slice(2);
  const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "/tmp/agricharts-mobile";
  mkdirSync(join(out, "pages"), { recursive: true });
  const sources = readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8")));
  /* MOBILE_CHECK_ONLY: comma-separated substrings of board urls, to re-ask a few. */
  const only = String(process.env.MOBILE_CHECK_ONLY ?? "").split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
  /* An entry ending in /robots.txt asks that robots.txt alone and no board. */
  const robotsOnly = only.filter((x) => /\/robots\.txt$/.test(x));
  if (robotsOnly.length) {
    const cache = new Map();
    const gate0 = new HostGate();
    mkdirSync(join(out, "robots"), { recursive: true });
    for (const u of robotsOnly) {
      const origin = new URL(u).origin;
      const r = await robotsFor(origin, cache, (x, init) => gate0.run([x], () => safeFetch(x, init)));
      writeFileSync(join(out, "robots", `${new URL(origin).hostname}.txt`), `# ${origin}/robots.txt HTTP ${r.status}\n${r.text}`);
      console.log(`${origin}/robots.txt -> ${r.status} ${r.text.length} bytes`);
    }
    return;
  }
  const boards = boardsOf(sources).filter((b) => !only.length || only.some((o) => b.url.includes(o)));
  const gate = new HostGate();
  const robots = new Map();
  const fetchVia = (url, init) => gate.run([url], () => safeFetch(url, init));
  let requests = 0;
  const robotsOf = async (url) => {
    const origin = new URL(url).origin;
    if (!robots.has(origin)) requests++;
    return robotsFor(origin, robots, (u, init) => fetchVia(u, init));
  };
  console.log(`${boards.length} board(s), ${boards.reduce((n, b) => n + b.sources.length, 0)} source(s)`);
  /* robots.txt of every first candidate, in one pass */
  for (const b of boards) { const c = mobileUrlsFor(b.url)[0]; if (c) await robotsOf(c); }
  const report = [];
  for (const b of boards) {
    const tries = [];
    let found = null;
    for (const url of mobileUrlsFor(b.url)) {
      if (isAgriChartsMarketsPath(url)) continue;            // never, by construction
      const r = await robotsOf(url);
      const t = { url, robotsStatus: r.status, robotsClosed: !!r.closed,
                  robotsAllows: !r.closed && pathAllowedFor(r.text, MOBILE_PATH) };
      tries.push(t);
      if (!t.robotsAllows) continue;
      requests++;
      try {
        const res = await fetchVia(url, { headers: { "User-Agent": UA, Accept: "text/html" }, redirect: "follow",
                                          signal: AbortSignal.timeout(20000) });
        t.status = res.status;
        t.finalUrl = res.url;
        const body = res.ok ? await res.text() : "";
        t.bytes = body.length;
        if (!res.ok) continue;
        const seen = boardLocations(body);
        t.board = seen.ok;
        t.why = seen.why;
        t.locations = Object.fromEntries(seen.locations);
        if (seen.ok) {
          writeFileSync(join(out, "pages", `${new URL(url).hostname}.html`), body);
          found = { url, locations: seen.locations };
          break;
        }
      } catch (e) { t.error = String(e?.message ?? e).slice(0, 200); }
    }
    const sources = b.sources.map((s) => {
      const l = found?.locations.get(s.locationId);
      return { ...s, mobileUrl: found?.url ?? null, rows: l?.rows ?? 0, mobileName: l?.name ?? null };
    });
    report.push({ board: b.url, platform: b.platform, mobileUrl: found?.url ?? null, tries, sources });
    const have = sources.filter((s) => s.rows > 0).length;
    console.log(`${b.url} -> ${found?.url ?? "no mobile board"}: ${have} of ${sources.length} location(s) carry bids`
      + (found ? "" : ` (${tries.map((t) => `${t.url} robots ${t.robotsStatus}${t.robotsAllows ? "" : " disallows"}`
        + `${t.status ? ` page ${t.status}` : ""}${t.why ? ` ${t.why.slice(0, 80)}` : ""}`).join("; ")})`));
  }
  const all = report.flatMap((b) => b.sources);
  const summary = {
    at: new Date().toISOString(), requests, boards: report.length,
    boardsWithMobile: report.filter((b) => b.mobileUrl).length,
    sources: all.length, sourcesWithBids: all.filter((s) => s.rows > 0).length,
    robotsDisallowHosts: [...new Set(report.flatMap((b) => b.tries).filter((t) => !t.robotsAllows)
      .map((t) => new URL(t.url).hostname))].sort(),
  };
  writeFileSync(join(out, "report.json"), JSON.stringify({ summary, report }, null, 1));
  /* every robots.txt as it came, for the fixtures a robots test is written against */
  mkdirSync(join(out, "robots"), { recursive: true });
  for (const [origin, r] of robots)
    writeFileSync(join(out, "robots", `${new URL(origin).hostname}.txt`), `# ${origin}/robots.txt HTTP ${r.status}\n${r.text}`);
  console.log(JSON.stringify(summary));
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
