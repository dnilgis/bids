/* NO GENERATOR DROPS A BOARD LOCATION.
 *
 * Sig's rule (STANDING-DECISIONS Nov 10, restated Dec 8): never drop an
 * elevator. The StoneX generator skips nothing but the labels it lists
 * (test/stonehedge-every-location.test.mjs). On Dec 8 two more generators
 * refused labels they could not place, measured from their saved boards:
 *
 *   scripts/cih-manifests.mjs        12 (Ladd Elevator 4, Russell Grain 8)
 *   scripts/own-board-manifests.mjs  12 (buyer plants on Five Star and CPI,
 *                                       Landus Mcleansboro, Nexus Golden Grain)
 *
 * Since Dec 9 both place them the same way (scripts/place-label.mjs) and the
 * ceiling is 0 for all three. A label that is not a delivery point is listed
 * with its reason (held: StoneX NOT_A_LOCATION / ASK_OWNER, CIH HELD) and is
 * not counted. Never raise a ceiling.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { build as stonehedge } from "../scripts/stonehedge-manifests.mjs";
import { build as cih } from "../scripts/cih-manifests.mjs";
import { build as ownBoard } from "../scripts/own-board-manifests.mjs";

const CEILING = { stonehedge: 0, cih: 0, ownBoard: 0 };

test("no generator refuses a board location (ceiling 0, never raised)", () => {
  const counts = {
    stonehedge: stonehedge().skipped.filter((s) => !s.held).length,
    cih: cih().skipped.filter((s) => !s.held).length,
    ownBoard: ownBoard().skipped.length,
  };
  for (const [k, n] of Object.entries(counts))
    assert.ok(n <= CEILING[k], `${k} refuses ${n} board locations, more than its ceiling of ${CEILING[k]}: ` +
      "never drop an elevator (STANDING-DECISIONS Nov 10)");
});

test("every held label carries its reason", () => {
  for (const s of [...stonehedge().skipped, ...cih().skipped].filter((x) => x.held))
    assert.match(s.why, /\S{3,}/, s.tag);
  assert.equal(ownBoard().skipped.length, 0, "own-board holds nothing");
});
