/* WHAT THIS REPOSITORY MAY PUBLISH OF AN EXCHANGE FUTURES PRICE.
 *
 * CME Data Services notice DS-45 (public website display, effective
 * 2027-01-01). The owner chose on 2026-12-21 to comply without a licence, live
 * now (notes STANDING-DECISIONS, Dec 21). agsist applies the same rule in its
 * engine (scripts/ds45.py on fx/cme-ds45); the numbers below are its numbers.
 * Everything in this repository is public: every file under data/, the status
 * page (index.html) and the map. So "publish" here means "write into a file
 * that is committed".
 *
 * A CME futures number may be published only as
 *
 *   an hourly snapshot  the last trade at or before HH:05 Central, published
 *                       no sooner than SNAPSHOT_LAG_MIN minutes after HH:05;
 *   a settle            a trade date's settlement (or another end-of-day
 *                       figure of it), from 07:00 Central on the calendar day
 *                       after that trade date;
 *   a derived number    (a change, cash = futures + basis) only when worked
 *                       from numbers that are themselves allowed then.
 *
 * WHAT THAT MEANS HERE. The quotes this repository reads (the futures column
 * of an elevator's board, the platform quote feeds in lib/quotes.mjs, agsist's
 * prices file) are read whenever a pass runs. A read is a last trade at some
 * moment, never an HH:05 snapshot and never a settle, so none of them carries
 * a tag that `mayPublish` accepts, and every one is withheld from what is
 * written: the board files' `futuresPriceCents` and the merged feed's
 * `futuresCents` are written as null (the key stays, so the shape every
 * consumer reads does not change), and a futures figure inside a published
 * sentence (a refusal on the status page, the index, the directory) is
 * replaced by "x". The quotes are still read and still check every board
 * (lib/board.mjs, lib/quotes.mjs): only what is written changes.
 *
 * WHAT IS NOT TOUCHED. An elevator's own posted cash and basis are its own
 * commercial numbers, not exchange data, and are published as they were. No
 * elevator, no row and no posted bid is dropped by anything here.
 *
 * A number that does qualify can be published later by giving it a tag:
 * { kind: "snapshot", at } or { kind: "settle", date } (`mayPublish`). Nothing
 * writes one today. */

import { centralParts, centralToUtc } from "./central.mjs";

export const SNAPSHOT_MINUTE = 5;      // snapshots are taken at HH:05 Central
export const SNAPSHOT_LAG_MIN = 15;    // published no sooner than 15 minutes after HH:05 (the notice: more than 10)
export const SETTLE_RELEASE_HM = [7, 0]; // 07:00 Central on the calendar day after the trade date

/* The keys a board file and a merged row carry a futures price under. */
export const FUTURES_KEYS = ["futuresPriceCents", "futuresCents"];

const ymdShift = (ymd, days) => new Date(Date.parse(`${ymd}T12:00:00Z`) + days * 864e5).toISOString().slice(0, 10);

/** When the settle of `tradeDate` ("YYYY-MM-DD", the Central trade date) may first be published. */
export function settleRelease(tradeDate) {
  const d = String(tradeDate ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isFinite(Date.parse(`${d}T12:00:00Z`))) return null;
  const [y, m, dd] = ymdShift(d, 1).split("-").map(Number);
  return centralToUtc(y, m, dd, ...SETTLE_RELEASE_HM);
}

/** Whether a settle of `tradeDate` may be published at `now`. */
export function settleReleased(tradeDate, now) {
  const r = settleRelease(tradeDate);
  return r != null && new Date(now).getTime() >= r.getTime();
}

/** Whether `at` is an HH:05:00 Central snapshot moment that may be published at `now`. */
export function snapshotReleased(at, now) {
  const t = Date.parse(at ?? "");
  if (!Number.isFinite(t)) return false;
  const p = centralParts(new Date(t));
  if (p.M !== SNAPSHOT_MINUTE || new Date(t).getUTCSeconds() !== 0 || new Date(t).getUTCMilliseconds() !== 0) return false;
  return new Date(now).getTime() >= t + SNAPSHOT_LAG_MIN * 60e3;
}

/** Whether a futures value carrying this tag may be published at `now`. Untagged: never. */
export function mayPublish(tag, now) {
  if (!tag || typeof tag !== "object") return false;
  if (tag.kind === "snapshot") return snapshotReleased(tag.at, now);
  if (tag.kind === "settle") return settleReleased(tag.date, now);
  return false;
}

/* ---------- the files ---------- */

/* A BOARD WHOSE "CASH" IS THE FUTURES PRICE (owner, 2026-12-22). Every row at
   a basis of exactly 0 on two or more contracts is a futures panel, not a bid:
   the same test scripts/merge_bids.mjs holdNotRealBids uses to hold it
   (auroracooperative-futuresmarkets, wfware-wfwarecompanyinc on 2026-12-21).
   Its rows stay, with no price, and its note says why. */
export function futuresOnlyBoard(bids) {
  const rows = (bids ?? []).filter((b) => b && typeof b === "object");
  return rows.length > 0
    && rows.every((b) => (b.basisDollars ?? b.basisCents ?? b.basis) === 0)
    && new Set(rows.map((b) => b.futuresMonth).filter(Boolean)).size >= 2;
}
export const FUTURES_ONLY_NOTE = "Every row of this board is the futures price at a basis of 0, which is not a bid, "
  + "so no price is published for it.";

/* THE NOTE A BOARD FILE CARRIES no longer says a futures price is carried.
   The manifests and generators word it several ways (lib/board.mjs, the
   *-manifests scripts); each sentence that says so is replaced here, where
   every written board file passes. */
export const NO_FUTURES_SENTENCE = "No exchange futures price is published; the futures quote is used only to check "
  + "that the columns were read correctly.";
export function publicNote(note) {
  if (typeof note !== "string") return note;
  return note
    .replace(/Cash, basis and the futures price are/g, "Cash and basis are")
    .replace(/; the futures (?:price|quote) is carried only so a (?:consumer|reader) can re-check cash minus basis[^.]*\./g,
      "; no exchange futures price is published.")
    .replace(/The futures (?:price|quote)[^.;]*?\bcarried only so a (?:consumer|reader) can re-check cash minus basis[^.]*\./g,
      NO_FUTURES_SENTENCE);
}

/** A board file as it may be published: every row's futuresPriceCents null, the note
 *  reworded, and on a futures-only board no cash either. Returns a new object; key order
 *  is kept, so the written shape is the same. */
export function publicBoardFile(file) {
  if (!file || typeof file !== "object" || !Array.isArray(file.bids)) return file;
  const panel = futuresOnlyBoard(file.bids);
  const out = { ...file, bids: file.bids.map((b) => {
    if (!b || typeof b !== "object") return b;
    const o = { ...b };
    if ("futuresPriceCents" in o) o.futuresPriceCents = null;
    if (panel && "cash" in o) o.cash = null;
    return o;
  }) };
  /* Held, not stale: lib/decide.mjs never ages such a board into "stale". */
  if (panel && "status" in out && (out.status === "ok" || out.status === "stale")) {
    out.status = "held";
    delete out.staleReason;
  }
  if (out.source && typeof out.source === "object" && typeof out.source.note === "string") {
    let note = publicNote(out.source.note);
    if (panel && !note.includes(FUTURES_ONLY_NOTE)) note = `${note} ${FUTURES_ONLY_NOTE}`;
    if (note !== out.source.note) out.source = { ...out.source, note };
  }
  return out;
}

/** Null every futures price key in a merged row list, in place. Returns how many were nulled. */
export function withholdRows(rows) {
  let n = 0;
  for (const r of rows ?? []) {
    if (!r || typeof r !== "object") continue;
    for (const k of FUTURES_KEYS) if (k in r && r[k] !== null) { r[k] = null; n++; }
  }
  return n;
}

/* ---------- sentences ---------- */

/* A sentence about futures: only these get their figures taken out, so a
   sentence about a phone or a basis is left alone. "quote" is matched as a
   word, so an HTML &quot; does not count. */
const ABOUT_FUTURES = /futur|\bquot(?:e|es|ed|ing)\b|\bcontract|\bsettle|last trade|\bfut\b/i;
/* A cent figure: 484.75c, -0.25c, +1.25c, 12430c. Not inside a word or an id
   (the "61c" of a UUID segment is preceded by a letter or digit). */
const CENTS = /(?<![\w.])[+-]?\d+(?:\.\d+)?c\b/g;
/* A dollar futures figure named as one: "futures 4.81", "fut 4.81",
   "quoted 815.9", "quoted at 4.4875", "quoted future (448.75c)". */
const NAMED = /\b(futures?(?: price)?|fut|quoted(?: future)?(?: at)?)(\s*\(?\s*)\$?[+-]?\d+(?:\.\d+)?(?![\w.])/gi;

/** A sentence with every futures figure replaced by "x". Unchanged when it is not about futures. */
export function scrubText(s) {
  if (typeof s !== "string" || !ABOUT_FUTURES.test(s)) return s;
  return s.replace(NAMED, (_m, word, gap) => `${word}${gap}x`).replace(CENTS, "xc");
}

/** Scrub every string inside a JSON value, in place. Returns how many strings changed. */
export function scrubDeep(o) {
  let n = 0;
  const walk = (v) => {
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) {
        if (typeof v[i] === "string") { const t = scrubText(v[i]); if (t !== v[i]) { v[i] = t; n++; } }
        else walk(v[i]);
      }
    } else if (v && typeof v === "object") {
      for (const k of Object.keys(v)) {
        if (typeof v[k] === "string") { const t = scrubText(v[k]); if (t !== v[k]) { v[k] = t; n++; } }
        else walk(v[k]);
      }
    }
  };
  walk(o);
  return n;
}

/** The status page with every futures figure in its text and title attributes taken out.
 *  Returns [html, how many pieces changed]. */
export function scrubHtml(html) {
  let n = 0;
  const fix = (t) => { const u = scrubText(t); if (u !== t) n++; return u; };
  const out = String(html)
    .replace(/(\s(?:title|aria-label|alt)=")([^"]*)(")/g, (_m, a, v, b) => a + fix(v) + b)
    .replace(/>([^<]+)</g, (_m, t) => `>${fix(t)}<`);
  return [out, n];
}

/* ---------- the check ---------- */

/** Every place a futures figure is published in a JSON value: [{ path, why }]. Empty when none. */
export function leaks(o) {
  const out = [];
  const walk = (v, path) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === "object") {
      for (const k of Object.keys(v)) {
        if (FUTURES_KEYS.includes(k) && v[k] !== null && v[k] !== undefined)
          out.push({ path: `${path}.${k}`, why: `a futures price (${k}) is published` });
        else walk(v[k], `${path}.${k}`);
      }
    } else if (typeof v === "string" && scrubText(v) !== v) out.push({ path, why: "a futures figure in a sentence" });
  };
  walk(o, "$");
  return out;
}
