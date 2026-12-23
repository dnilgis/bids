/* A HOST THAT SAYS NO IS SWITCHED OFF, WHOLE -- 2026-12-23.
 *
 * Owner rule (Dec 21 and 22): a 403 is a no. The per-source rule in
 * lib/breaker.mjs (REFUSALS_TO_STOP) counts each board on its own, and a host
 * that serves many boards never reaches it: Landus answered 429 on both of its
 * names at 15:12Z and 20:00Z on Dec 22, but it is paced at 5 boards a pass, so
 * each of its 51 boards is asked about once in ten passes and would take about
 * 76 trading days to reach three. Nexus serves its page without the bid board
 * on every read (35 of 35 sources): the adapter refuses ("not Nexus's board, or
 * the page moved"), which is not a 401, 403 or 429, so nothing ever stops it.
 *
 * So the answer is counted per HOST, per read slot (lib/schedule.mjs: two a
 * trading day). A host is its name without a leading www (lib/hostgate.mjs
 * gateKey): www.landus.ag and landus.ag are one host, and a refusal on one is
 * a refusal on both. In each slot a host's answer is one of:
 *
 *   answered  some board on it was read                     clears both counts
 *   refused   401, 403 or 429 on every address asked, or a bot check, and
 *             nothing on it was read                        refused + 1, empty = 0
 *   empty     it served a page and the page had no board on it ("or the page
 *             moved", "returned no board at all"), and nothing was read or
 *             refused                                        empty + 1, refused = 0
 *
 * A slot in which the host was not asked (not due, paced, held, out of time) or
 * failed some other way (a timeout, a 500) says nothing and carries both counts.
 * Several passes inside one slot are one answer: the best of them.
 *
 * HOST_REFUSED_SLOTS_TO_STOP refused slots in a row, or HOST_EMPTY_SLOTS_TO_STOP
 * empty ones, switch the host off through the existing turn-off (lib/breaker.mjs
 * turnedOff): every index row on the host carries `offSince`, `offWhy` and
 * `offHost`, the poll does not ask it, and it stays listed with its place; its
 * last price is withdrawn on the usual two-missed-slots rule, so the pin goes
 * grey with no price. The host's own record is in data/index.json `hosts`, and
 * the switch is a ::warning in the pass log.
 *
 * Only a person turns it back on: `refusalsClearedOn` in one board's manifest,
 * as before, asks that board once. If the host then answers, the host's record
 * clears and every board it switched off is asked again at the next slot. If it
 * says no again, that board is off again and the clearing is used up.
 *
 * Partner feeds and our own (lib/schedule.mjs UNSCHEDULED_PLATFORMS) are not
 * counted: they are read by arrangement, not on our clock. Nothing here asks
 * anything: it reads what the pass already got.
 */
import { gateKey } from "./hostgate.mjs";
import { isScheduled } from "./schedule.mjs";

export const HOST_REFUSED_SLOTS_TO_STOP = 2;
export const HOST_EMPTY_SLOTS_TO_STOP = 4;

/** The host a source's page is asked on: the browser page for a browser read, else its url. */
export function hostOf(s, transport = "fetch") {
  const u = transport === "browser" ? (s?.browserPage ?? s?.url) : s?.url;
  if (!u) return null;
  try { new URL(u); } catch { return null; }
  return gateKey(u);
}

/** Is this source counted per host at all? */
export const countedByHost = (s) => isScheduled(s?.platform) && !/^file:/.test(String(s?.url ?? ""));

/* The adapters' own words for "the page came back and the board was not on it"
   (lib/adapters/nexus.mjs, newcoop.mjs, cpicoop.mjs, fivestar.mjs, andersons.mjs,
   bushel.mjs). A board that is there and empty (e.empty, "posting nothing") is
   not this: the elevator answered. */
const NO_BOARD = /or the page moved|returned no board at all/i;
export const servedNoBoard = (e) => Boolean(e) && e.empty !== true && NO_BOARD.test(String(e.message ?? ""));

const RANK = { answered: 3, refused: 2, empty: 1 };
/** The better of two answers in one slot (answered > refused > empty). */
export const better = (a, b) => ((RANK[a] ?? 0) >= (RANK[b] ?? 0) ? a : b) ?? null;

/** What this pass's answers from one host come to. */
export class HostTally {
  constructor() { this.by = new Map(); }
  note(host, outcome) {
    if (!host || !RANK[outcome]) return;
    this.by.set(host, better(this.by.get(host), outcome));
  }
  entries() { return [...this.by.entries()]; }
}

const step = (before, outcome) => outcome === "answered" ? { refused: 0, empty: 0 }
  : outcome === "refused" ? { refused: (before.refused ?? 0) + 1, empty: 0 }
  : outcome === "empty" ? { refused: 0, empty: (before.empty ?? 0) + 1 }
  : { refused: before.refused ?? 0, empty: before.empty ?? 0 };

/** The dated note a switched-off host carries, and every board on it. */
export function hostOffNote(host, counts, day) {
  const how = counts.refused >= HOST_REFUSED_SLOTS_TO_STOP
    ? `it refused us (401, 403 or 429) in ${counts.refused} read slots in a row`
    : `it served its page with no bid board on it in ${counts.empty} read slots in a row`;
  return `turned off ${day}: ${host} ${how}. A refusal is a no, so no board on ${host} is asked again until a person `
    + `clears one (refusalsClearedOn in its manifest). Every location stays listed with its place.`;
}

/**
 * One host's record after this pass's answer.
 * prev     its record from last pass (or undefined)
 * outcome  "answered" | "refused" | "empty" | null (not asked or no evidence)
 * slot     the ISO instant of the read slot this pass belongs to (lib/schedule.mjs slotsBefore)
 * day      YYYY-MM-DD, for the note
 * Returns { rec, switched } where switched says it was switched off by this pass.
 */
export function nextHostRecord(prev, outcome, slot, day, host) {
  const p = prev ?? {};
  if (!outcome || !slot) return { rec: prev ?? null, switched: false };
  const sameSlot = p.slot === slot;
  const before = sameSlot ? { refused: p.before?.refused ?? 0, empty: p.before?.empty ?? 0 }
                          : { refused: p.refusedSlots ?? 0, empty: p.emptySlots ?? 0 };
  const answer = sameSlot ? better(p.answer, outcome) : outcome;
  const c = step(before, answer);
  /* The host answered: both counts and any off are over. */
  if (answer === "answered") return { rec: { slot, answer }, switched: false };
  const rec = { slot, answer, before, refusedSlots: c.refused, emptySlots: c.empty };
  if (p.offSince) { rec.offSince = p.offSince; rec.offWhy = p.offWhy; return { rec, switched: false }; }
  if (c.refused >= HOST_REFUSED_SLOTS_TO_STOP || c.empty >= HOST_EMPTY_SLOTS_TO_STOP) {
    rec.offSince = day;
    rec.offWhy = hostOffNote(host, c, day);
    return { rec, switched: true };
  }
  return { rec, switched: false };
}

/**
 * Carry the hosts' state onto the index rows, in place.
 * rows       index rows (all of them, carried ones too)
 * hosts      { host: record } after this pass
 * sourceOf   id -> manifest
 * hostOfRow  row -> host (or null)
 * asked      id -> true when this pass asked that board
 * Returns { off: [ids newly switched off], back: [ids turned back on] }.
 * A row on an off host gets the host's offSince and note unless a person's
 * clearing in its manifest, newer than the off and not used yet, asks it once.
 * A row the host switched off whose host has since answered is turned back on.
 */
export function applyHostOff(rows, hosts, sourceOf, hostOfRow, asked = () => false) {
  const off = [], back = [];
  for (const r of rows) {
    const h = hostOfRow(r);
    const rec = h ? hosts[h] : null;
    if (r.offHost && !(hosts[r.offHost]?.offSince)) {
      delete r.offSince; delete r.offWhy; delete r.offHost; delete r.offClearedBy; delete r.refusedRuns;
      back.push(r.id);
      continue;
    }
    if (!rec?.offSince) continue;
    if (r.offSince) continue;   /* already off (on its own count or the host's) */
    const s = sourceOf(r.id) ?? {};
    const by = s.refusalsClearedOn ?? "";
    const cleared = Date.parse(by);
    /* Cleared by a person and not asked yet: it is asked once. Asked, and the
       host is still off: the clearing is used up. */
    if (Number.isFinite(cleared) && cleared >= Date.parse(rec.offSince) && by !== r.offClearedBy && !asked(r.id)) continue;
    r.offSince = rec.offSince;
    r.offWhy = rec.offWhy;
    r.offHost = h;
    if (s.refusalsClearedOn) r.offClearedBy = s.refusalsClearedOn;
    off.push(r.id);
  }
  return { off, back };
}

/** Records worth keeping: a count, an off, or an answer in the current slot. */
export function pruneHosts(hosts, slot) {
  const out = {};
  for (const h of Object.keys(hosts).sort()) {
    const r = hosts[h];
    if (!r) continue;
    if (r.offSince || r.refusedSlots || r.emptySlots || r.slot === slot) out[h] = r;
  }
  return out;
}

/** Is this board's host switched off for it? A person's clearing in its manifest,
 *  newer than the host's off and not used on this row yet, lets it be asked once. */
export function hostBlocks(rec, s = {}, row = {}) {
  if (!rec?.offSince) return null;
  const by = s?.refusalsClearedOn ?? "";
  const cleared = Date.parse(by);
  if (Number.isFinite(cleared) && cleared >= Date.parse(rec.offSince) && by !== row?.offClearedBy) return null;
  return { since: rec.offSince, why: rec.offWhy };
}
