/* ROBOTS.TXT FOR EVERY AGRICHARTS READ, KEPT FOR A DAY -- 2026-12-23.
 *
 * The owner's decision (Dec 23): robots.txt governs every AgriCharts read. The
 * poller asks a host's robots.txt before its board page and skips a path it
 * disallows. One robots.txt a host a day is enough (RFC 9309 says a crawler
 * may keep one up to 24 hours), so an answer is kept in data/robots/
 * agricharts.json between passes and the board's two reads a trading day add
 * at most one request per host per day, not one per read.
 *
 * Only what applies to us is kept: the rules of the group that names us (or
 * "*"), with the status and when it was asked. A robots.txt that could not be
 * read (5xx, no answer, 401/403/429) is never kept: it shuts the host for this
 * pass only (lib/robots.mjs) and is asked again at the host's next read. */
import { robotsFor, groupsFor, pathAllowedFor } from "./robots.mjs";

export const ROBOTS_KEEP_H = 24;
export const ROBOTS_BOOK_FILE = "data/robots/agricharts.json";

/** A robots.txt body holding exactly these rules, for pathAllowedFor. */
const textOf = (rules) => ["User-agent: *", ...rules.map((r) => `${r.allow ? "Allow" : "Disallow"}: ${r.value}`)].join("\n");

export class RobotsBook {
  /** saved: the file's parsed JSON ({ hosts: { origin: { status, rules, at } } }) or null. */
  constructor({ saved = null, now = () => Date.now(), keepH = ROBOTS_KEEP_H, fetchImpl = globalThis.fetch } = {}) {
    this.now = now; this.keepMs = keepH * 3600_000; this.fetchImpl = fetchImpl;
    this.hosts = new Map();     // origin -> { status, rules, at }   (kept ones only)
    this.live = new Map();      // lib/robots.mjs cache for this pass
    this.asked = 0;
    for (const [origin, e] of Object.entries(saved?.hosts ?? {})) {
      const t = Date.parse(e?.at ?? "");
      if (!Number.isFinite(t) || this.now() - t >= this.keepMs || !Array.isArray(e.rules)) continue;
      this.hosts.set(origin, { status: e.status, rules: e.rules, at: e.at });
    }
  }

  /** { ok, why } for one url. Asks robots.txt only when no kept answer is under a day old. */
  async verdict(url) {
    let u;
    try { u = new URL(url); } catch { return { ok: false, why: "not a URL" }; }
    const path = u.pathname + u.search;
    let kept = this.hosts.get(u.origin);
    if (kept && this.now() - Date.parse(kept.at) >= this.keepMs) { this.hosts.delete(u.origin); kept = null; }
    if (!kept) {
      if (!this.live.has(u.origin)) this.asked++;
      const r = await robotsFor(u.origin, this.live, this.fetchImpl);
      if (r.closed)
        return { ok: false, why: `${u.host}/robots.txt could not be read (${r.status || r.error}), so the site is not read this pass` };
      kept = { status: r.status, rules: groupsFor(r.text), at: new Date(this.now()).toISOString() };
      this.hosts.set(u.origin, kept);
    }
    if (!pathAllowedFor(textOf(kept.rules), path))
      return { ok: false, why: `${u.host}/robots.txt disallows ${u.pathname}` };
    return { ok: true, why: "" };
  }

  toJSON() {
    const hosts = {};
    for (const [o, e] of [...this.hosts].sort(([a], [b]) => a.localeCompare(b))) hosts[o] = e;
    return { note: "robots.txt rules that apply to AGSIST, per AgriCharts host, kept up to "
      + `${ROBOTS_KEEP_H} hours (lib/robots-book.mjs).`, hosts };
  }
}
