#!/usr/bin/env node
/*
 * THE LAST STEP OF A POLL PASS BEFORE THE COMMIT, NEXT TO THE PHONE COLUMN:
 * nothing about to be committed publishes an exchange futures price (CME
 * DS-45; the rule is lib/ds45.mjs). poll.mjs and merge_bids.mjs already write
 * their files that way; this catches what they did not write this pass (a
 * board not read keeps its last file, a bake that failed leaves the copy it
 * wrote before the rule) and anything a later writer forgets.
 *
 *   node scripts/futures_column_guard.mjs [--root DIR] [--dry] [--skip-list PATH]
 *
 * What it does, and only this:
 *   - every board file (data/<id>.json with a `bids` list), every merged
 *     shard, data/merged-all.json and data/merged-index.json: each
 *     futuresPriceCents / futuresCents is set to null; the key, the row, its
 *     cash and its basis stay;
 *   - data/index.json, data/directory.json and the merged files: a futures
 *     figure inside a sentence becomes "x";
 *   - index.html (the status page): the same, in its text and titles.
 * Prints counts only.
 *
 * ONE FILE NEVER HOLDS BACK THE PRICES (one-pass.sh: no bake can). An output
 * that cannot be read is put back to its last committed copy and checked
 * again; if that fails too, its path goes on the skip list and one-pass.sh
 * leaves it out of the commit. A file that does not exist is skipped.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { FUTURES_KEYS, scrubDeep, scrubHtml } from "../lib/ds45.mjs";

const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const ROOT = flag("--root") ? resolve(flag("--root")) : resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DRY = argv.includes("--dry");
const SKIP_LIST = flag("--skip-list");
const DATA = join(ROOT, "data");

/* The files in data/ that are not board files but are checked here. */
const AGGREGATES = new Set(["index.json", "directory.json", "merged-index.json", "merged-all.json"]);

/* Keep each file's own layout (the same rule as scripts/phone_column_guard.mjs):
   board files are written with two spaces and a newline, the index with one
   space, merged places with one space and no newline, merged-all flat. */
const indentOf = (text) => { const m = text.match(/^\{\n( +)"/); return m ? m[1].length : 0; };
const serialise = (obj, text) => {
  const n = indentOf(text);
  return (n ? JSON.stringify(obj, null, n) : JSON.stringify(obj)) + (text.endsWith("\n") ? "\n" : "");
};

/** Null every futures price key in a JSON value, in place. Returns how many. */
export function nullFutures(o) {
  let n = 0;
  const walk = (v) => {
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    if (!v || typeof v !== "object") return;
    for (const k of Object.keys(v)) {
      if (FUTURES_KEYS.includes(k)) { if (v[k] !== null) { v[k] = null; n++; } }
      else walk(v[k]);
    }
  };
  walk(o);
  return n;
}

export function guard() {
  const counts = { boards: 0, boardRows: 0, aggregates: 0, merged: 0, mergedRows: 0, statusPage: 0,
                   restored: 0, leftOut: 0 };
  const skip = [];
  const restore = (p) => {
    try { execFileSync("git", ["checkout", "HEAD", "--", relative(ROOT, p)], { cwd: ROOT, stdio: "ignore" }); return true; }
    catch { return false; }
  };
  /* Parse, apply, write when something changed. Unreadable: restore it and
     try once more; still unreadable: leave it out of the commit. */
  const onFile = (p, fix) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const text = readFileSync(p, "utf8");
        if (p.endsWith(".html")) {
          const [out, n] = fix(text);
          if (n && !DRY) writeFileSync(p, out);
          return n;
        }
        const o = JSON.parse(text);
        const changed = fix(o);
        if (changed && !DRY) writeFileSync(p, serialise(o, text));
        return changed;
      } catch {
        if (attempt === 0 && !DRY && restore(p)) { counts.restored++; continue; }
        skip.push(relative(ROOT, p)); counts.leftOut++;
        return 0;
      }
    }
    return 0;
  };

  if (existsSync(DATA)) {
    for (const f of readdirSync(DATA).filter((f) => f.endsWith(".json")).sort()) {
      const p = join(DATA, f);
      if (AGGREGATES.has(f)) {
        counts.aggregates += onFile(p, (o) => {
          const rows = nullFutures(o);
          counts.mergedRows += rows;
          return rows + scrubDeep(o);
        }) ? 1 : 0;
        continue;
      }
      /* A board file is one with a list of bids. Anything else in data/ (the
         registries, the roster, the ledgers) is left exactly as it is. */
      let rows = 0;
      const n = onFile(p, (o) => {
        if (!o || typeof o !== "object" || !Array.isArray(o.bids)) return 0;
        rows = nullFutures(o.bids);
        return rows + scrubDeep(o);
      });
      if (n) { counts.boards++; counts.boardRows += rows; }
    }
  }
  const mdir = join(DATA, "merged");
  if (existsSync(mdir)) for (const f of readdirSync(mdir).filter((f) => f.endsWith(".json")).sort()) {
    let rows = 0;
    const n = onFile(join(mdir, f), (o) => { rows = nullFutures(o); return rows + scrubDeep(o); });
    if (n) { counts.merged++; counts.mergedRows += rows; }
  }
  const html = join(ROOT, "index.html");
  if (existsSync(html)) counts.statusPage = onFile(html, (t) => scrubHtml(t));

  if (SKIP_LIST && !DRY) writeFileSync(SKIP_LIST, skip.map((s) => s + "\n").join(""));
  return counts;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(JSON.stringify(guard()));
}
