/* A SOURCE LISTED, NOT READ, SINCE 2026-12-23 (shared by the tests that pinned
 * a desktop cashgrid manifest). The owner's decision: AgriCharts is read only
 * from the mobile board, never from /markets/, and a location whose mobile page
 * carried no bids when checked (fixtures/agricharts-mobile-check-2026-12-23.json)
 * stays listed with no price. What such a test can still say about the
 * location: it is listed under its own name and town, reads nothing, carries no
 * board file, and the check found no mobile bids for it. */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CHECK = JSON.parse(readFileSync(join(ROOT, "fixtures/agricharts-mobile-check-2026-12-23.json"), "utf8"));
const CHECKED = new Map(CHECK.boards.flatMap((b) => b.sources.map((s) => [s.id, { ...s, board: b.board, mobileUrl: b.mobileUrl }])));

export function assertListedNoMobileBids(id) {
  const m = JSON.parse(readFileSync(join(ROOT, "sources", `${id}.json`), "utf8"));
  assert.equal(m.enabled, false, id);
  assert.equal(m.keepListed, true, id);
  assert.equal(m.platform, "not-read", id);
  for (const k of ["url", "browserPage", "locationId", "bands"]) assert.ok(!(k in m), `${id} carries ${k}`);
  assert.ok(m.operator && m.location, id);
  assert.match(m._pending, /^Listed, not read since 2026-12-23/, id);
  assert.ok(!existsSync(join(ROOT, "data", `${id}.json`)), `${id}: board file still in data/`);
  const c = CHECKED.get(id);
  assert.ok(c, `${id} was not in the mobile check`);
  assert.equal(c.rows, 0, `${id}: the check found mobile bids for it`);
  return { manifest: m, checked: c };
}

/* THE MANIFEST AS IT WAS READ UNTIL 2026-12-23, for a test of the desktop
 * cashgrid adapter against a saved board (the adapter still exists; no source
 * uses it). Built from the listing record and the check's own board url and
 * location id, with the cashgrid's fixed fields; never written anywhere. */
export function manifestAsRead(id) {
  const m = JSON.parse(readFileSync(join(ROOT, "sources", `${id}.json`), "utf8"));
  const c = CHECKED.get(id);
  assert.ok(c, `${id} was not in the mobile check`);
  const { keepListed, pinFrom, _pending, ...rest } = m;
  return { ...rest, platform: "agricharts-cashgrid", url: c.board, locationId: c.locationId, currency: "USD",
           identityAlternative: "agricharts-cashgrid:contract-named+heading-agrees",
           bands: { corn: [2, 12], soybean: [6, 32], wheat: [3, 20] }, cadence: "grain-day", enabled: true,
           cashRounding: "round-cent-either" };
}
