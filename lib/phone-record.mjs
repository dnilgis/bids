/* EVERY PUBLISHED PHONE SAYS WHERE IT CAME FROM -- 2026-12-23.
 *
 * Owner rule (Dec 21 and 22): an elevator's phone is published only from a
 * clean source, each with its source recorded: the elevator's own published
 * page or a state licence roll, never the Barchart roster. An exposure audit on
 * Dec 23 found 24 manifest phones with no such record (13 DTN, 4 cashbidssingle,
 * 2 Emmert, one each Bunge email, NEW Coop, Grain Desk, QT and Five Star). They
 * are held: no phone shown, the location kept.
 *
 * A manifest's phone is recorded when one of these says so, and this is the
 * record copied onto its index row as `phoneSource`:
 *
 *   own-site           phoneSource.kind "own-site", and the run's record
 *                      (data/own-site-phones.json) backs that site, that day, this
 *                      number (lib/own-site-phones.mjs ownSiteSourced)
 *                      -> { kind, url, readOn, label }
 *   licence-roll       the licence row the manifest names (registryId, or
 *                      registry["..."] in its note) carries the same number
 *                      (geocodes/places.json registry)
 *                      -> { kind, roll, registryId, readOn }
 *   operator-published the operator's own AgriCharts page for this host and
 *                      location prints the same number
 *                      (geocodes/agricharts-published.json)
 *                      -> { kind, url, readOn }
 *   manifest-note      the manifest's note names the elevator's own page or a
 *                      licence row as the phone's source (lib/roster-phones.mjs
 *                      OWN_PHONE)
 *                      -> { kind, url, readOn }  (readOn null when the note gives no date)
 *
 * Anything else is no record, and the phone is not published.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { digits10, ownPhoneCited, operatorPublishes } from "./roster-phones.mjs";
import { ownSiteSourced } from "./own-site-phones.mjs";

const day = (t) => (/^\d{4}-\d\d-\d\d/.test(String(t ?? "")) ? String(t).slice(0, 10) : null);
const readJ = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };

/** What the record reads: the three clean lists, from a checkout. Missing ones permit nothing. */
export function loadPhoneContext(root) {
  const places = readJ(join(root, "geocodes", "places.json"));
  return {
    published: readJ(join(root, "geocodes", "agricharts-published.json")),
    ownSite: readJ(join(root, "data", "own-site-phones.json")) ?? { hosts: {} },
    registry: places?.registry ?? {},
    registryOn: day(places?.generated),
  };
}

/** The licence rows a manifest names. */
const registryIdsOf = (m) => [].concat(m?.registryId ?? [],
  [...String(m?.note ?? "").matchAll(/registry\["([^"]+)"\]/g)].map((x) => x[1]))
  .map((r) => String(r).replace(/^reg:/, ""));

/**
 * The record for a manifest's phone, or null when it has none (or no phone).
 * ctx: { published, ownSite, registry, registryOn } (loadPhoneContext)
 */
export function phoneRecordOf(m, ctx = {}) {
  const d = digits10(m?.phone);
  if (!d) return null;
  if (ownSiteSourced(m, ctx.ownSite)) {
    const s = m.phoneSource;
    return { kind: "own-site", url: s.url, readOn: s.readOn, ...(s.label ? { label: s.label } : {}) };
  }
  for (const rid of registryIdsOf(m)) {
    const row = ctx.registry?.[rid];
    if (row && digits10(row.phone) === d)
      return { kind: "licence-roll", roll: row.source ?? null, registryId: rid, readOn: ctx.registryOn ?? null };
  }
  if (operatorPublishes(m, ctx.published)) {
    const host = new URL(m.url).hostname;
    return { kind: "operator-published", url: `https://${host}/inc/cashbids/cashbids-js.php`,
             readOn: day(ctx.published.hosts[host]?.fetched) };
  }
  if (ownPhoneCited(m.note)) {
    const url = String(m.note).match(/https?:\/\/[^\s"'),;]+/)?.[0]?.replace(/[.]+$/, "") ?? m.website ?? null;
    return { kind: "manifest-note", url, readOn: String(m.note).match(/\b20\d\d-\d\d-\d\d\b/)?.[0] ?? null };
  }
  return null;
}

/** The phone to publish for a manifest: its own when recorded, else null. */
export const recordedPhone = (m, ctx) => (phoneRecordOf(m, ctx) ? (m.phone ?? null) : null);
