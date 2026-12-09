/* THE GENERATORS NEVER READ data/directory.json.
 *
 * Every poll rebuilds the directory, and it files each board we publish in
 * place of the known row it matches. Read by a generator, that made a
 * manifest's own publication change what the next run writes: on 2026-12-09
 * fivestar-reicksviewmilling's reason changed after the poll filed our board
 * in place of known:2011, and main went red on sources/ drift with no code
 * change (cedarcountycoop-gpc the same day, the other way round). The
 * generators read the known rows from geocodes/places.json (`known`, built
 * from data/known-elevators.json; `registry`, from data/registries.json),
 * which only the jobs that run scripts/regen-manifests.mjs write.
 *
 * Run for real, in a fresh process, with every file read recorded: a read of
 * the directory anywhere under the generators, however it is spelled, fails. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const PROBE = `
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const seen = new Set();
for (const fn of ["readFileSync", "openSync", "createReadStream", "existsSync", "statSync"]) {
  const orig = fs[fn];
  fs[fn] = function (p, ...rest) { seen.add(String(p?.pathname ?? p)); return orig.call(this, p, ...rest); };
}
const op = fs.promises.readFile;
fs.promises.readFile = function (p, ...rest) { seen.add(String(p?.pathname ?? p)); return op.call(this, p, ...rest); };
syncBuiltinESMExports();
const root = process.argv[1];
const counts = {};
for (const g of ["cih", "own-board", "stonehedge"]) {
  const mod = await import(root + "scripts/" + g + "-manifests.mjs");
  const r = mod.build();
  counts[g] = (r.manifests ?? r).length;
}
const pl = await import(root + "scripts/place-label.mjs");
pl.evidenceStates("Five Star Cooperative");
pl.placeLabel({ label: "Reicks View Milling", operator: "Five Star Cooperative", states: ["IA"], home: "IA", marked: true });
const reg = await import(root + "scripts/regen-manifests.mjs");
process.stdout.write(JSON.stringify({ counts, seen: [...seen] }));
`;

test("no generator reads data/directory.json, and the probe saw the files they do read", () => {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, ROOT], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 });
  assert.equal(r.status, 0, r.stderr);
  const { counts, seen } = JSON.parse(r.stdout);
  const dirReads = seen.filter((p) => /(^|[\\/])data[\\/]directory\.json$/.test(p));
  assert.deepEqual(dirReads, [], "a generator read data/directory.json, which every poll rewrites");
  /* the probe is live: it saw the inputs the generators do read, and they built */
  assert.ok(seen.some((p) => /geocodes[\\/]places\.json$/.test(p)), "the probe recorded no read of geocodes/places.json");
  assert.ok(seen.some((p) => /data[\\/]known-elevators\.json$/.test(p)), "the probe recorded no read of data/known-elevators.json");
  assert.ok(counts.cih > 0 && counts["own-board"] > 0 && counts.stonehedge > 0, JSON.stringify(counts));
});
