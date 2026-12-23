#!/usr/bin/env node
/*
 * THE LAST STEP OF A POLL PASS BEFORE THE COMMIT: every file the pass wrote,
 * or kept because its writer failed, carries no phone its manifest does not
 * carry. The rules are in lib/phone-column.mjs; this reads and writes.
 *
 *   node scripts/phone_column_guard.mjs [--root DIR] [--dry] [--skip-list PATH]
 *
 * Prints counts only.
 *
 * ONE FILE NEVER HOLDS BACK THE PRICES (one-pass.sh: no bake can). Each file
 * is read on its own:
 *   - a manifest that cannot be read keeps no phone anywhere: its board's
 *     index row, board file and merged place are treated as carrying none;
 *   - an output that cannot be read is put back to its last committed copy
 *     (git checkout HEAD, since the pass has already staged it) and checked again; if that fails too, its path goes on
 *     the skip list (--skip-list), and one-pass.sh leaves it out of the commit.
 * A file that does not exist is skipped.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { manifestPhones, permittedDigits, followIndex, followBoard, followMerged, followDirectory, followStatusPage }
  from "../lib/phone-column.mjs";
import { cleanLabels } from "../lib/clean-phones.mjs";
import { loadPhoneContext } from "../lib/phone-record.mjs";

const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const ROOT = flag("--root") ? resolve(flag("--root")) : resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DRY = argv.includes("--dry");
const SKIP_LIST = flag("--skip-list");
const DATA = join(ROOT, "data");

/* Keep each file's own layout: the index is written with one-space indent,
   board files by lib/board.mjs's serialise, merged places with one space and
   no newline. */
const indentOf = (text) => { const m = text.match(/^\{\n( +)"/); return m ? m[1].length : 0; };
const serialise = (obj, text) => {
  const n = indentOf(text);
  return (n ? JSON.stringify(obj, null, n) : JSON.stringify(obj)) + (text.endsWith("\n") ? "\n" : "");
};

export function guard() {
  const counts = { manifests: 0, manifestsUnreadable: 0, index: 0, boards: 0, merged: 0, directory: 0, statusPage: 0,
                   restored: 0, leftOut: 0 };
  const skip = [];

  const restore = (p) => {
    try { execFileSync("git", ["checkout", "HEAD", "--", relative(ROOT, p)], { cwd: ROOT, stdio: "ignore" }); return true; }
    catch { return false; }
  };
  /* An output file: parse, apply, write. Unreadable: restore it and try once
     more; still unreadable: leave it out of the commit. */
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

  const manifests = [];
  for (const f of readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json")).sort()) {
    try { manifests.push(JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8"))); }
    catch { manifests.push({ id: f.slice(0, -5), phone: null }); counts.manifestsUnreadable++; }
  }
  /* Only a phone whose clean source is recorded (lib/phone-record.mjs). The
     record's lists missing or unreadable record nothing but the notes. */
  let ctx;
  try { ctx = loadPhoneContext(ROOT); } catch { ctx = { published: null, ownSite: { hosts: {} }, registry: {} }; counts.recordUnreadable = 1; }
  const byId = manifestPhones(manifests, ctx);
  counts.held = manifests.filter((m) => m?.phone && byId.get(m.id) == null).length;
  const P = permittedDigits(byId);
  counts.manifests = byId.size;

  const idx = join(DATA, "index.json");
  if (existsSync(idx)) counts.index = onFile(idx, (o) => followIndex(o, byId));
  for (const id of byId.keys()) {
    const p = join(DATA, `${id}.json`);
    if (existsSync(p)) counts.boards += onFile(p, (o) => followBoard(o, byId.get(id)));
  }
  const mdir = join(DATA, "merged");
  if (existsSync(mdir)) for (const f of readdirSync(mdir).filter((f) => f.endsWith(".json")))
    counts.merged += onFile(join(mdir, f), (o) => followMerged(o, byId));
  const dirp = join(DATA, "directory.json");
  /* The clean sources a grey pin's number may come from (lib/clean-phones.mjs).
     Missing or unreadable, they permit nothing: every grey number goes, and
     the prices still go out. */
  const opt = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return {}; } };
  /* Valid JSON of the wrong shape must not stop the rest of the guard: no
     clean source, so every grey number comes off. */
  let clean;
  try { clean = cleanLabels(opt(join(DATA, "registries.json")), opt(join(ROOT, "geocodes", "agricharts-published.json")), manifests); }
  catch { clean = new Map(); counts.cleanUnreadable = 1; }
  if (existsSync(dirp)) counts.directory = onFile(dirp, (o) => followDirectory(o, P, clean));
  const html = join(ROOT, "index.html");
  if (existsSync(html)) counts.statusPage = onFile(html, (t) => followStatusPage(t, P));

  if (SKIP_LIST && !DRY) writeFileSync(SKIP_LIST, skip.map((s) => s + "\n").join(""));
  return counts;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(JSON.stringify(guard()));
}
