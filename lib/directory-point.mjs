/*
 * directory-point.mjs: where the directory pins a board.
 *
 * geocodes/places.json is the table of record, and it is rebuilt by the
 * monthly registries run and by sync_known, not on every pass. A board
 * published between two rebuilds was filed "location not resolved" in the
 * directory although its own manifest carries the point its placement found
 * (Dec 9, 2026: 33 of the 54 boards bids #43 published, each with a town
 * centroid from a licence roll, the ZIP table or the directory, latPrecision
 * "town"). The merged feed already pins them from the manifest (merge_bids.mjs
 * coordOf); the directory now does too.
 *
 * ONLY WHERE THE GEOCODER HAS NOT JUDGED IT. A source the table lists as
 * unplaced was looked at and its coordinate refused ("coordinate rejected:
 * 226 km from Granger"); that verdict stands and the manifest's point is not
 * used behind its back. The fallback is for a source the table has not seen.
 *
 * Only a point that is on file. Nothing is derived here: no town lookup, no
 * ZIP, no name reading. A manifest with no coordinate stays unplaced, with the
 * geocoder's reason, and stays listed.
 */

const US = (lat, lon) => lat >= 17 && lat <= 72 && lon >= -180 && lon <= -60;

/** {lat, lon, precision, via} or null. g: the geocodes/places.json entry;
    judged: the table's unplaced reason for this source, if any. */
export function directoryPoint(s, g, judged = null) {
  if (g && Number.isFinite(g.lat) && Number.isFinite(g.lon)) {
    return { lat: g.lat, lon: g.lon, precision: g.precision ?? null, via: "geocodes" };
  }
  if (judged) return null;
  const lat = Number(s?.lat), lon = Number(s?.lon);
  if (s?.lat == null || s?.lon == null || !Number.isFinite(lat) || !Number.isFinite(lon) || !US(lat, lon)) return null;
  /* A manifest point with no stated precision is not promoted to a rooftop
     here: the geocoder decides that on its rebuild, against its own centroids. */
  return { lat, lon, precision: s.latPrecision || "town", via: "source-file" };
}

/* The reason a generated manifest gives for carrying no coordinate, in its own
   words ("NO COORDINATE: Cedar Rapids, IA has 14 ZIPs, so no one centre stands
   for it."), or null. The placement that left lat and lon null on purpose
   knows why better than a generic line does. */
export function manifestCoordWhy(s) {
  const m = /NO COORDINATE: (.+?\.)(?=\s|$)/.exec(String(s?.note ?? ""));
  return m ? `no coordinate on file: ${m[1]}` : null;
}
