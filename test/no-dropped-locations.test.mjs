/* NO GENERATOR DROPS MORE BOARD LOCATIONS THAN IT DID ON 2026-12-08.
 *
 * Sig's rule (STANDING-DECISIONS Nov 10, restated Dec 8): never drop an
 * elevator. The StoneX generator now skips nothing but the labels it lists
 * (test/stonehedge-every-location.test.mjs). Two more generators still refuse
 * labels they cannot place, measured on Dec 8 from their saved boards:
 *
 *   scripts/cih-manifests.mjs        12 (Ladd Elevator 4, Russell Grain 8)
 *   scripts/own-board-manifests.mjs  12 (buyer plants on Five Star and CPI,
 *                                       Landus Mcleansboro, Nexus Golden Grain)
 *
 * They are the next to fix. Until then the count may only go down: a change
 * that makes either refuse one more label fails here. Lower the ceiling when
 * a fix lands; never raise it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { build as stonehedge } from "../scripts/stonehedge-manifests.mjs";
import { build as cih } from "../scripts/cih-manifests.mjs";
import { build as ownBoard } from "../scripts/own-board-manifests.mjs";

const CEILING = { stonehedge: 0, cih: 12, ownBoard: 12 };

test("no generator refuses more board locations than the Dec 8 ceiling", () => {
  const counts = {
    stonehedge: stonehedge().skipped.filter((s) => !s.held).length,
    cih: cih().skipped.length,
    ownBoard: ownBoard().skipped.length,
  };
  for (const [k, n] of Object.entries(counts))
    assert.ok(n <= CEILING[k], `${k} refuses ${n} board locations, more than the ${CEILING[k]} it refused on 2026-12-08: ` +
      "never drop an elevator (STANDING-DECISIONS Nov 10)");
});
