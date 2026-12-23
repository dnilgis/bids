/* AGRICHARTS, READ ONLY FROM THE MOBILE BOARD -- 2026-12-23.
 *
 * The owner's decision (Dec 23): every AgriCharts board is read from the
 * mobile page (/cash/prices.php), never from the desktop cashgrid under
 * /markets/, which robots.txt disallows on most AgriCharts sites. robots.txt
 * now governs every AgriCharts read (lib/robots.mjs, asked by scripts/poll.mjs
 * before the page). A location whose mobile page does not carry its bids stays
 * listed with no price (keepListed, platform "not-read"); its /markets/ page is
 * not read instead.
 *
 * This file holds what the switch and its guard share: which hosts are
 * AgriCharts, where a board's mobile page may live, and what one mobile page
 * says about the locations a source list expects on it. */

import { mobileCandidates } from "../scripts/agricharts-sweep.mjs";
import { parseBoard, locationNames } from "./adapters/agricharts.mjs";

/* Every platform that reads an AgriCharts (Barchart white-label) board. */
export const AGRICHARTS_PLATFORMS = ["agricharts", "agricharts-cashgrid", "agricharts-cashgrid-browser"];
export const MOBILE_PATH = "/cash/prices.php";

/** True when the url is on an AgriCharts board path of any AgriCharts site. */
export const isAgriChartsMarketsPath = (url) => {
  try { return new URL(url).pathname.toLowerCase().startsWith("/markets/"); } catch { return false; }
};

/** Is this source an AgriCharts read (by platform, or by an agricharts.com host)? */
export function isAgriChartsSource(s) {
  if (AGRICHARTS_PLATFORMS.includes(s?.platform)) return true;
  for (const u of [s?.url, s?.browserPage]) {
    try { if (/(^|\.)agricharts\.com$/i.test(new URL(u).hostname)) return true; } catch { /* not a url */ }
  }
  return false;
}

/** Where the mobile board for a board url may be, in the order to ask. A
    mobile url is its own only candidate. */
export function mobileUrlsFor(boardUrl) {
  let u;
  try { u = new URL(boardUrl); } catch { return []; }
  if (u.pathname === MOBILE_PATH) return [`${u.origin}${MOBILE_PATH}`];
  return mobileCandidates(boardUrl);
}

/** What one mobile page carries: { ok, why, locations: Map(id -> { name, rows }) }. */
export function boardLocations(html) {
  let rows;
  try { rows = parseBoard(html); }
  catch (e) { return { ok: false, why: String(e?.message ?? e).slice(0, 300), locations: new Map() }; }
  const names = locationNames(html);
  const locations = new Map();
  for (const r of rows) {
    const l = locations.get(r.locationId) ?? { name: names.get(r.locationId) ?? r.location ?? null, rows: 0 };
    l.rows++;
    locations.set(r.locationId, l);
  }
  return { ok: true, why: null, locations };
}

/* STAFF CONTACTS DO NOT GO INTO A FIXTURE. A mobile page can carry a
   merchandiser's name, e-mail or direct line in a contact block. A saved page
   keeps the boards and drops those: every e-mail address, every phone number,
   every mailto:/tel: link, and the contact list items. */
export function stripContacts(html) {
  return String(html ?? "")
    .replace(/<a[^>]*href=["'](?:mailto|tel):[^"']*["'][^>]*>[\s\S]*?<\/a>/gi, "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "")
    .replace(/(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "");
}
