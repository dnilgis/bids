/* A SOURCE LISTED, NOT READ, SINCE 2026-12-23 (shared by the tests that pinned
 * a desktop cashgrid manifest). The owner's decision: AgriCharts is read only
 * from the mobile board, never from /markets/, and a location whose mobile page
 * carried no bids when checked (fixtures/mobile-check-2026-12-23.json)
 * stays listed with no price. What such a test can still say about the
 * location: it is listed under its own name and town, reads nothing, carries no
 * board file, and the check found no mobile bids for it. */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CHECK = JSON.parse(readFileSync(join(ROOT, "fixtures/mobile-check-2026-12-23.json"), "utf8"));
const CHECKED = new Map(CHECK.boards.flatMap((b) => b.sources.map((s) => [s.id, { ...s, board: b.board, mobileUrl: b.mobileUrl }])));

export function assertListedNoMobileBids(id) {
  const m = JSON.parse(readFileSync(join(ROOT, "sources", `${id}.json`), "utf8"));
  assert.equal(m.enabled, false, id);
  assert.equal(m.keepListed, true, id);
  assert.equal(m.platform, "not-read", id);
  for (const k of ["url", "browserPage", "locationId", "bands"]) assert.ok(!(k in m), `${id} carries ${k}`);
  assert.ok(m.operator && m.location, id);
  assert.match(m._pending, /^Listed, not read since 2026-12-23/, id);
  /* readFrom names the board it was read from, a host and a location id, never a page to read */
  assert.deepEqual(Object.keys(m.readFrom ?? {}).sort(), ["host", "locationId"], id);
  assert.match(m.readFrom.host, /^[a-z0-9_.-]+$/, id);
  assert.ok(!existsSync(join(ROOT, "data", `${id}.json`)), `${id}: board file still in data/`);
  const c = CHECKED.get(id);
  assert.ok(c, `${id} was not in the mobile check`);
  assert.equal(c.rows, 0, `${id}: the check found mobile bids for it`);
  return { manifest: m, checked: c };
}

/* THE MANIFEST AS IT WAS READ UNTIL 2026-12-23, for a test of the desktop
 * cashgrid adapter against a saved board (the adapter still exists; no source
 * uses it): its read fields exactly as they stood on 2026-12-22
 * (fixtures/cashgrid-manifests-2026-12-22.json) under the listing record's
 * name, town and pin. Never written anywhere. */
export const AS_READ = JSON.parse(readFileSync(join(ROOT, "fixtures/cashgrid-manifests-2026-12-22.json"), "utf8")).manifests;
export function manifestAsRead(id) {
  const m = JSON.parse(readFileSync(join(ROOT, "sources", `${id}.json`), "utf8"));
  const r = AS_READ[id];
  assert.ok(r, `${id} is not in the 2026-12-22 snapshot`);
  const { keepListed, pinFrom, _pending, platform, enabled, ...rest } = m;
  return { ...rest, ...r };
}
