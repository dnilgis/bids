/* A licence row whose key changed because its reading was fixed keeps its id (2026-12-26, lib/registry-renames.mjs).
 *
 * The reader cut "Ag Plus, Inc. Columbia" / "City" where the list prints "Ag Plus, Inc." / "Columbia City". The
 * fixed reading is a new key; data/registry-renames.json names the old one, and the build either lets the new row
 * claim the old id or lists the old key in mergedFrom on the row the yard is now one with. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { planRenames } from "../lib/registry-renames.mjs";
import { readLedger } from "../lib/elevid.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const L = (o) => new Map(Object.entries(o).map(([k, id]) => [k, { key: k, id }]));

test("a renamed row that is drawn and new to the ledger claims the old id", () => {
  const rows = [{ id: "reg:IN|agplusinc|columbiacity", state: "IN", location: "Columbia City", operator: "Ag Plus, Inc." }];
  const p = planRenames({ "reg:IN|agplusinccolumbia|city": "reg:IN|agplusinc|columbiacity" }, rows,
                        L({ "reg:IN|agplusinccolumbia|city": "edqz4emjs9" }));
  assert.deepEqual([...p.claims], [["reg:IN|agplusinc|columbiacity", ["reg:IN|agplusinccolumbia|city"]]]);
  assert.deepEqual(p.alias, []);
  assert.equal(p.counts.claimed, 1);
});

test("a renamed row that is now one with a drawn row (same key already held) is an alias on that row", () => {
  const rows = [{ id: "reg:NE|elysincorporated|guiderock", state: "NE", location: "GUIDE ROCK", operator: "ELYS INCORPORATED" }];
  const p = planRenames({ "reg:NE|elysincorporatedguide|rock": "reg:NE|elysincorporated|guiderock" }, rows,
                        L({ "reg:NE|elysincorporatedguide|rock": "eyt4vhwmhv", "reg:NE|elysincorporated|guiderock": "eb4ba9r8cf" }));
  assert.equal(p.claims.size, 0);
  assert.deepEqual(p.alias, [{ into: "reg:NE|elysincorporated|guiderock", id: "reg:NE|elysincorporatedguide|rock" }]);
});

test("a new key dropped against a board by orgKey, or folded into one, aliases to that board", () => {
  const rows = [{ id: "smithfieldgrain-lapaz", state: "IN", location: "La Paz", operator: "Smithfield Grain" },
                { id: "adm-newhavenin", state: "IN", location: "New Haven", operator: "ADM" }];
  const reg = { "IN|smithfieldgrain|lapaz": { state: "IN", location: "La Paz", operator: "Smithfield Grain" } };
  const folded = new Map([["reg:IN|admgraincompany|newhaven", { board: "adm-newhavenin" }]]);
  const p = planRenames({ "reg:IN|smithfieldgrainla|paz": "reg:IN|smithfieldgrain|lapaz",
                          "reg:IN|admgraincompanynew|haven": "reg:IN|admgraincompany|newhaven" }, rows,
                        L({ "reg:IN|smithfieldgrainla|paz": "e6h2hx2djg", "reg:IN|admgraincompanynew|haven": "eh7yc49z9c" }),
                        reg, folded);
  assert.deepEqual(p.alias, [{ into: "smithfieldgrain-lapaz", id: "reg:IN|smithfieldgrainla|paz" },
                             { into: "adm-newhavenin", id: "reg:IN|admgraincompanynew|haven" }]);
});

test("nothing is guessed: no drawn row, two orgKey matches, a live old key or an old key with no id", () => {
  const rows = [{ id: "a", state: "IN", location: "X", operator: "Co" }, { id: "b", state: "IN", location: "X", operator: "Co" },
                { id: "reg:IN|old|key", state: "IN", location: "Y", operator: "Z" }];
  const reg = { "IN|co|x": { state: "IN", location: "X", operator: "Co" } };
  const p = planRenames({ "reg:IN|gone|nowhere": "reg:IN|new|nowhere", "reg:IN|two|x": "reg:IN|co|x",
                          "reg:IN|old|key": "reg:IN|other|key", "reg:IN|noid|x": "reg:IN|co|x" }, rows,
                        L({ "reg:IN|gone|nowhere": "e1", "reg:IN|two|x": "e2", "reg:IN|old|key": "e3" }), reg);
  assert.equal(p.claims.size, 0);
  assert.deepEqual(p.alias, []);
  assert.deepEqual(p.counts, { listed: 4, claimed: 0, aliased: 0, unmatched: 2, skipped: 2 });
});

test("two old keys for one new key: one claim, the other an alias, never two rows on one id", () => {
  const rows = [{ id: "reg:SD|co|town", state: "SD", location: "TOWN", operator: "CO" }];
  const p = planRenames({ "reg:SD|cob|own": "reg:SD|co|town", "reg:SD|cof|own": "reg:SD|co|town" }, rows,
                        L({ "reg:SD|cob|own": "e1", "reg:SD|cof|own": "e2" }));
  assert.equal(p.counts.claimed, 1);
  assert.equal(p.counts.aliased, 1);
});

test("the committed renames: every old key holds an id in the ledger, every pair is a licence row", () => {
  const doc = JSON.parse(readFileSync(join(ROOT, "data", "registry-renames.json"), "utf8"));
  const led = readLedger(join(ROOT, "data", "elevator-ids.jsonl"));
  const pairs = Object.entries(doc.renames);
  assert.equal(pairs.length, 42);
  for (const [o, n] of pairs) {
    assert.match(o, /^reg:[A-Z]{2}\|[a-z]+\|[a-z]+$/, o);
    assert.match(n, /^reg:[A-Z]{2}\|[a-z]+\|[a-z]+$/, n);
    assert.ok(led.get(o), `${o} has an id`);
    assert.notEqual(o, n);
  }
  assert.equal(doc.renames["reg:IN|agplusinccolumbia|city"], "reg:IN|agplusinc|columbiacity");
});

test("build_directory reads the renames and passes the folds", () => {
  const src = readFileSync(join(ROOT, "scripts", "build_directory.mjs"), "utf8");
  assert.match(src, /planRenames\(read\(join\(ROOT, "data", "registry-renames\.json"\)/);
  assert.match(src, /elevators, LEDGER_IN, regRaw, foldedInto\)/);
  assert.match(src, /claims\.push\(\.\.\.\(RENAMES\.claims\.get\(e\.id\) \?\? \[\]\)\)/);
  assert.match(src, /registryRenames: RENAMES\.counts/);
});
