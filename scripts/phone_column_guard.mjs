#!/usr/bin/env node
/*
 * THE LAST STEP OF A POLL PASS BEFORE THE COMMIT: every file the pass wrote,
 * or kept because its writer failed, carries no phone its manifest does not
 * carry. The rules are in lib/phone-column.mjs; this reads and writes.
 *
 *   node scripts/phone_column_guard.mjs [--root DIR] [--dry]
 *
 * Prints counts only. Exits 1 if a file it must check cannot be read or
 * written, so scripts/one-pass.sh can stop the commit rather than publish a
 * file nobody checked (fail closed). A file that does not exist is skipped.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { manifestPhones, permittedDigits, followIndex, followBoard, followMerged, followDirectory, followStatusPage }
  from "../lib/phone-column.mjs";
import { cleanLabels } from "../lib/clean-phones.mjs";

const argv = process.argv.slice(2);
const at = argv.indexOf("--root");
const ROOT = at >= 0 ? resolve(argv[at + 1]) : resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DRY = argv.includes("--dry");
const DATA = join(ROOT, "data");

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
/* Keep each file's own layout: the index is written with one-space indent,
   board files by lib/board.mjs's serialise, merged places and the directory
   compact or indented as found. */
const indentOf = (text) => { const m = text.match(/^\{\n( +)"/); return m ? m[1].length : 0; };
const write = (p, obj, text) => {
  if (DRY) return;
  const n = indentOf(text);
  writeFileSync(p, (n ? JSON.stringify(obj, null, n) : JSON.stringify(obj)) + (text.endsWith("\n") ? "\n" : ""));
};

export function guard() {
  const manifests = [];
  for (const f of readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json")).sort())
    manifests.push(readJson(join(ROOT, "sources", f)));
  const byId = manifestPhones(manifests);
  const P = permittedDigits(byId);
  const counts = { manifests: byId.size, index: 0, boards: 0, merged: 0, directory: 0, statusPage: 0 };

  const idx = join(DATA, "index.json");
  if (existsSync(idx)) {
    const text = readFileSync(idx, "utf8"); const o = JSON.parse(text);
    counts.index = followIndex(o, byId);
    if (counts.index) write(idx, o, text);
  }
  for (const id of byId.keys()) {
    const p = join(DATA, `${id}.json`);
    if (!existsSync(p)) continue;
    const text = readFileSync(p, "utf8"); const o = JSON.parse(text);
    if (followBoard(o, byId.get(id))) { counts.boards++; write(p, o, text); }
  }
  const mdir = join(DATA, "merged");
  if (existsSync(mdir)) for (const f of readdirSync(mdir).filter((f) => f.endsWith(".json"))) {
    const p = join(mdir, f); const text = readFileSync(p, "utf8"); const o = JSON.parse(text);
    if (followMerged(o, byId)) { counts.merged++; write(p, o, text); }
  }
  const dirp = join(DATA, "directory.json");
  if (existsSync(dirp)) {
    const text = readFileSync(dirp, "utf8"); const o = JSON.parse(text);
    /* The clean sources a grey pin's number may come from. Missing, they
       permit nothing (every grey number goes); unreadable, the guard fails. */
    const opt = (p) => (existsSync(p) ? readJson(p) : {});
    const clean = cleanLabels(opt(join(DATA, "registries.json")), opt(join(ROOT, "geocodes", "agricharts-published.json")), manifests);
    counts.directory = followDirectory(o, P, clean);
    if (counts.directory) write(dirp, o, text);
  }
  const html = join(ROOT, "index.html");
  if (existsSync(html)) {
    const [out, n] = followStatusPage(readFileSync(html, "utf8"), P);
    counts.statusPage = n;
    if (n && !DRY) writeFileSync(html, out);
  }
  return counts;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try { console.log(JSON.stringify(guard())); }
  catch (e) { console.error(`::error title=phone column::${String(e?.message ?? e).slice(0, 200)}`); process.exit(1); }
}
