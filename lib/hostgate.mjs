/* ONE REQUEST AT A TIME PER HOST, TEN SECONDS APART -- 2026-12-22.
 *
 * Owner, Dec 22: "I don't want to hammer anyone's site for basis, slow the
 * reading down." With two reads a trading day (lib/schedule.mjs) a host that
 * serves many boards (AgriCharts, DTN, Bushel, Landus) would still see all of
 * them asked in the first pass after a slot, three at a time. The gate spaces
 * them: one request at a time to a host, and at least HOST_GAP_MS from the end
 * of one to the start of the next. A source the pass cannot fit in is not
 * asked this pass (a skip: nothing attempted, nothing known to be wrong) and is
 * still due on the next pass of the slot's window.
 *
 * A host is its name without a leading www, so a site's two spellings share
 * one gate. Loopback addresses (the tests' local servers) are not spaced; a
 * real board never is one. Retry-After is honoured elsewhere: a 429 holds the
 * host for the pass (lib/breaker.mjs HostHold) and the page until its stamp. */
import { Skipped } from "./breaker.mjs";

export const HOST_GAP_MS = 10_000;

export const gateKey = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, "").toLowerCase(); }
  catch { return String(url ?? ""); }
};
const loopback = (h) => h === "localhost" || h === "::1" || h === "[::1]" || /^127\./.test(h);

export class HostGate {
  constructor({ gapMs = HOST_GAP_MS, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
                spaced = (h) => !loopback(h) } = {}) {
    this.gapMs = gapMs; this.now = now; this.sleep = sleep; this.spaced = spaced;
    this.tail = new Map();   // host -> the promise the next holder waits on
    this.last = new Map();   // host -> when its last request ended (ms)
    this.asked = new Map();  // host -> requests made through the gate this pass
  }

  async #lock(host) {
    const prev = this.tail.get(host) ?? Promise.resolve();
    let release;
    const mine = new Promise((r) => { release = r; });
    this.tail.set(host, prev.then(() => mine));
    await prev;
    return release;
  }

  /** How long a request to `host` would wait now for its gap, in ms. */
  waitFor(host) {
    if (!this.spaced(host) || !this.last.has(host)) return 0;
    return Math.max(0, this.last.get(host) + this.gapMs - this.now());
  }

  /**
   * Run `fn` holding every host in `urls` (one at a time per host, gap kept).
   * `budgetLeftMs` says how long the pass has left; if the gap would leave less
   * than `floorMs` of it, nothing is asked and a Skipped is thrown.
   */
  async run(urls, fn, { budgetLeftMs = () => Infinity, floorMs = 5_000 } = {}) {
    const hosts = [...new Set((Array.isArray(urls) ? urls : [urls]).filter(Boolean).map(gateKey))].sort();
    const releases = [];
    try {
      for (const h of hosts) releases.push(await this.#lock(h));
      const wait = Math.max(0, ...hosts.map((h) => this.waitFor(h)));
      if (wait > 0 && budgetLeftMs() - wait < floorMs)
        throw Object.assign(new Skipped(`not asked this pass: ${hosts.join(", ")} was asked moments ago, and requests to one host `
          + `are ${Math.round(this.gapMs / 1000)} seconds apart (lib/hostgate.mjs); the pass has no time left for the `
          + `wait. It is still due on the next pass of this slot. Nothing about this source is known to be wrong.`),
          { carry: "not reached" });
      if (wait > 0) await this.sleep(wait);
      for (const h of hosts) this.asked.set(h, (this.asked.get(h) ?? 0) + 1);
      try { return await fn(); }
      finally { const t = this.now(); for (const h of hosts) this.last.set(h, t); }
    } finally {
      for (const r of releases) r();
    }
  }
}
