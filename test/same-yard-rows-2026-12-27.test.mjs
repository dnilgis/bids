// Pairs of rows a person confirmed are one yard (data/same-yard-decisions.json `rows`) are one record in the
// directory: the kept row lists the folded row in mergedFrom (rule "same-yard") with the folded row's own id,
// and the ledger holds that id for the kept row, so anything joined to either id finds the same elevator.
// Real case (Dec 27 2026): a board and its roster or licence row drawn as two pins, and two roster rows at the
// CHS Stateline yard near Holyoke, each its own id downstream.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = JSON.parse(readFileSync(join(ROOT, "data", "directory.json"), "utf8"));
const rows = JSON.parse(readFileSync(join(ROOT, "data", "same-yard-decisions.json"), "utf8")).rows || [];
const ledger = new Map(readFileSync(join(ROOT, "data", "elevator-ids.jsonl"), "utf8").split("\n").filter(Boolean)
  .map((l) => JSON.parse(l)).map((r) => [r.key, r]));
const byKey = new Map(dir.elevators.map((e) => [e.id, e]));
const byElevId = new Map(dir.elevators.map((e) => [e.elevId, e]));
const heldIn = new Map();
for (const e of dir.elevators) for (const m of e.mergedFrom || []) if (m.elevId) heldIn.set(m.elevId, e);
/* The one record an id names today: its own live row, else the row that lists it as folded. */
const recordOf = (id) => byElevId.get(id) ?? heldIn.get(id) ?? null;

/* The pairs decided on Dec 27 2026, by elevId as they were that day. Survivor first. */
const DECIDED = [
  ["eph8w3m0bb", "ekh3v8fe26"],   // Flagler Cooperative Association, Flagler CO
  ["efj42jw2z9", "e2pb66yd29"],   // CHS Stateline yard, Holyoke CO (the board at the same address)
  ["efj42jw2z9", "e9garegfmp"],   // CHS Stateline yard, Holyoke CO, second roster row
  ["e0vee92pqm", "ea6gwvdb3w"],   // Randolph Cooperative Grain, Heyworth IL
  ["e8qr2ma1w5", "esv5cy63p7"],   // Landus Cooperative, Rushville IN
  ["ecckcxjack", "e7b427j892"],   // South Bend Ethanol, South Bend IN
  ["eym4z7s97t", "e1v6cdj5we"],   // Southwest Iowa Renewable Energy, Council Bluffs IA
  ["e1egdte6hk", "e5vg0dff27"],   // Nelson Grain, Marshalltown IA
  ["e2rnmjcpn2", "eg4wpqkzm1"],   // The Scoular Company, Pittsburg KS
  ["ebm2d9dwvx", "etzqgvcjaq"],   // Milnor Grain Company, Milnor ND
  ["erd49tc55n", "ehk2sxm0x3"],   // The Jewell Grain Co., Jewell near Defiance OH
  ["epvezbwh2b", "eh8syf6z79"],   // Revillo Farmers Elevator, Revillo SD
  ["erwmjzfz5y", "enveyctg6n"],   // Countyline Co-op, Pemberville OH
  ["ej8re5fxpt", "ejcbv8stfv"],   // ADM, Havana IL
  ["e6s5vp846g", "exmngswpng"],   // Lincolnway Energy, Nevada IA
  ["evxyn8k0ye", "ezevmbphsc"],   // Shell Rock Soy Processing, Shell Rock IA
  ["e43b6chvbr", "epwk1jxd68"],   // Agri Trails Coop, Hope KS
  ["ejpne6qb1a", "eca7rdfsea"],   // Premier Grain, Lyndon OH (licence row "South Salem (Lyndon)")
  ["ea2xyw2922", "ejx99j1dkp"],   // Ridgeville Elevator, Ridgeville Corners OH
  ["e2rnmjcpn2", "e22btjxy6d"],   // The Scoular Company, Pittsburg KS, second roster row
  ["evxyn8k0ye", "evphjthhzn"],   // Shell Rock Soy Origination, Shell Rock IA, licence row
];

test("every decided pair resolves to one record, the survivor's", () => {
  for (const [keep, fold] of DECIDED) {
    const k = recordOf(keep), f = recordOf(fold);
    assert.ok(k, `${keep}: no record`);
    assert.equal(k.elevId, keep, `${keep} is not a live row's own id`);
    assert.equal(f, k, `${fold} does not resolve to ${keep}'s record`);
    assert.ok(!byElevId.has(fold), `${fold} is still a live row of its own`);
  }
});

test("each pair is recorded in the decisions file with its ids", () => {
  const have = new Set(rows.map((p) => p.elevIds.join(">")));
  for (const [keep, fold] of DECIDED) assert.ok(have.has(`${keep}>${fold}`), `${keep} <- ${fold} not in rows`);
});

test("every row pair is folded: kept row live, folded row listed with its ledger id and held", () => {
  assert.ok(rows.length >= DECIDED.length, `rows: ${rows.length}`);
  for (const p of rows) {
    const k = byKey.get(p.keep);
    assert.ok(k, `${p.keep} is not on the map`);
    assert.ok(!byKey.has(p.fold), `${p.fold} is still a pin`);
    assert.equal(k.elevId, p.elevIds[0], `${p.keep}: id moved`);
    const m = (k.mergedFrom || []).find((x) => x.id === p.fold);
    assert.ok(m, `${p.keep}: ${p.fold} not in mergedFrom`);
    assert.equal(m.rule, "same-yard");
    assert.equal(m.elevId, p.elevIds[1], `${p.fold}: listed with another id`);
    const l = ledger.get(p.fold);
    assert.equal(l?.id, p.elevIds[1], `${p.fold}: ledger id changed`);
    assert.equal(l?.heldBy, p.keep, `${p.fold}: ledger line not held by ${p.keep}`);
  }
  assert.equal(dir.counts.sameYard?.folded, rows.length);
  assert.deepEqual(dir.counts.sameYard?.notApplied, []);
});

test("the decisions are well formed and say why in names and towns only", () => {
  const folds = new Set(), keeps = new Set(rows.map((p) => p.keep));
  for (const p of rows) {
    assert.ok(p.keep && p.fold && p.keep !== p.fold, JSON.stringify(p));
    assert.ok(!folds.has(p.fold), `${p.fold} folded twice`);
    folds.add(p.fold);
    assert.ok(!keeps.has(p.fold), `${p.fold} is folded and also kept`);
    assert.match(p.decided, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(p.why && p.why.length > 20, `${p.fold}: no reason`);
    assert.doesNotMatch(p.why, /\d{3}\D?\d{3}\D?\d{4}/, `${p.fold}: a phone number in the reason`);
    assert.doesNotMatch(p.why, /@/, `${p.fold}: an email address in the reason`);
    assert.equal(p.elevIds.length, 2);
  }
});
