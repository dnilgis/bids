/**
 * A number the own-site run filled (scripts/own-site-phones.mjs) lives only in
 * the manifest on disk, so a generator that rewrites the manifest from its own
 * evidence would drop it. keepOwnSite carries it through: where the generator
 * gives no phone and the manifest on disk holds one with phoneSource.kind
 * "own-site", the new manifest keeps that phone and its phoneSource. Whether
 * the number stands is the roster guard's call (ownSiteSourced), not this one's.
 * Kept in its own file so a generator imports nothing else of the run.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const OWN_SITE_KIND = "own-site";
const tenDigits = (s) => { const d = String(s ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, ""); return d.length === 10 ? d : ""; };

export function keepOwnSite(m, root) {
  if (!m?.id || tenDigits(m.phone)) return m;
  let disk;
  try { disk = JSON.parse(readFileSync(join(root, "sources", `${m.id}.json`), "utf8")); } catch { return m; }
  if (disk?.phoneSource?.kind !== OWN_SITE_KIND || !tenDigits(disk.phone)) return m;
  return { ...m, phone: disk.phone, phoneSource: disk.phoneSource };
}
