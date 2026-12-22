// A board's mergedFrom never lists an id that another drawn row holds: that id is live there, not folded here.
// Real case (Dec 22): three Barchart rows (ADM Grain at Des Moines, POET Biorefining at Fairbank, ADM Grain at
// Creve Coeur) were folded by phone on Dec 21 into a Mid-Iowa or similar board and, new to the ledger, took that
// board's id. When the stopped boards came back as listed and not read (bids#62), each one's sameAsKnown named
// the same row, and the board listed it as folded with the other board's live id.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = JSON.parse(readFileSync(join(ROOT, "data", "directory.json"), "utf8"));
const byId = new Map(dir.elevators.map((e) => [e.id, e]));

test("the real case: ADM Des Moines is listed, not read, keeps its own id, and lists no Mid-Iowa id", () => {
  const b = byId.get("adm-desmoinesia");
  assert.ok(b, "adm-desmoinesia is not listed");
  assert.equal(b.platform, "not-read");
  assert.equal(b.elevId, "enn2h1pnqv");
  assert.ok(!(b.mergedFrom || []).some((m) => m.elevId === "ed8t81yfds"), "lists midiowa-admdsm's id as folded");
  assert.equal(byId.get("midiowa-admdsm")?.elevId, "ed8t81yfds", "midiowa-admdsm's id moved");
});

test("the committed directory: no mergedFrom entry carries another drawn row's id", () => {
  const owner = new Map(dir.elevators.map((e) => [e.elevId, e.id]));
  for (const e of dir.elevators) for (const m of e.mergedFrom || []) {
    const o = m.elevId && owner.get(m.elevId);
    assert.ok(!o || o === e.id, `${e.id} lists ${m.id} with ${m.elevId}, the live id of ${o}`);
  }
});
