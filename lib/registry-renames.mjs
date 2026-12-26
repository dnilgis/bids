/* A LICENCE ROW WHOSE KEY CHANGED BECAUSE ITS READING WAS FIXED, NOT BECAUSE THE YARD DID.
 *
 * 2026-12-26. The licence-list reader cut some names and towns in the wrong
 * place ("POET GRAIN, LLC BBIG" in "TONE CITY", "Ag Plus, Inc. Columbia" in
 * "City"). A registry row's key is its state, name and town, so the fixed
 * reading gives the same yard a new key, and the rename rule in lib/elevid.mjs
 * cannot see it: the operator and the town both changed at once. Without this
 * the old id would go stale and the yard would take a fresh one.
 *
 * data/registry-renames.json lists each old key and the key its fixed reading
 * makes. For each, after every drop and fold of the build:
 *   claim   the new key is drawn and the ledger has never seen it: it takes the
 *           old key's id (assignIds' claim), so the yard keeps its id.
 *   alias   the yard is now one row with another (the same business in the same
 *           town on a second list, or a board we read, the new key folded into
 *           it or dropped against it by orgKey): the row that holds it
 *           lists the old key in mergedFrom (rule "renamed"), so anything joined
 *           to the old id follows it there. Nothing is dropped from the map that
 *           the directory's own merge rules did not already say is the same yard.
 *   none    no drawn row has the new key, and not exactly one drawn row has its
 *           orgKey: counted, nothing guessed.
 * An old key that is live again, or that the ledger never gave an id, is skipped.
 *
 * Node, no dependencies.
 */
import { orgKey } from "./orgkey.mjs";

/**
 * renames: { oldKey: newKey }
 * rows: the directory rows after every drop and fold ({ id, state, location, operator })
 * ledger: Map(key -> { id }) as read before assignIds
 * regRaw: geocodes/places.json `registry` ({ rid: { state, location, operator } })
 * folded: Map(key -> { board }) of this build's dup-merge folds: a new key folded into a board is that board's
 * -> { claims: Map(newKey -> [oldKey]), alias: [{ into, id }], counts }
 */
export function planRenames(renames, rows, ledger, regRaw = {}, folded = new Map()) {
  const claims = new Map(), alias = [];
  const counts = { listed: 0, claimed: 0, aliased: 0, unmatched: 0, skipped: 0 };
  const byId = new Map(rows.map((r) => [r.id, r]));
  const byOrg = new Map();
  for (const r of rows) {
    const k = orgKey(r.state, r.location, r.operator);
    if (!k) continue;
    if (!byOrg.has(k)) byOrg.set(k, []);
    byOrg.get(k).push(r);
  }
  for (const [oldKey, newKey] of Object.entries(renames || {})) {
    counts.listed++;
    if (byId.has(oldKey) || !ledger.get(oldKey)) { counts.skipped++; continue; }
    let into = byId.get(newKey) ?? byId.get(folded.get(newKey)?.board) ?? null;
    if (!into) {
      const r = regRaw[String(newKey).replace(/^reg:/, "")];
      const k = r ? orgKey(r.state, r.location, r.operator) : null;
      const hits = k ? byOrg.get(k) ?? [] : [];
      if (hits.length === 1) into = hits[0];
    }
    if (!into) { counts.unmatched++; continue; }
    /* One claim per new key: a second old key for the same yard is an alias of it. */
    if (into.id === newKey && !ledger.has(newKey) && !claims.has(newKey)) {
      claims.set(newKey, [oldKey]);
      counts.claimed++;
    } else {
      alias.push({ into: into.id, id: oldKey });
      counts.aliased++;
    }
  }
  return { claims, alias, counts };
}
