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

import { parseBoard, locationNames } from "./adapters/agricharts.mjs";

/* WHERE A MOBILE BOARD MIGHT LIVE (from scripts/agricharts-sweep.mjs, which
 * re-exports it). Two forms, both measured, neither derivable from the other:
 *
 *     https://<sub>.mobile.agricharts.com/cash/prices.php
 *     https://mobile.<vanity-domain>/cash/prices.php
 *
 * The <sub> is AgriCharts' own name for the customer; on every operator
 * checked it is the vanity domain's own label. */
export function mobileCandidates(siteUrl) {
  let host;
  try { host = new URL(siteUrl).hostname.toLowerCase().replace(/^www\./, ""); }
  catch { return []; }
  const out = [];
  const push = (h) => { const u = `https://${h}/cash/prices.php`; if (!out.includes(u)) out.push(u); };

  /* Already an AgriCharts host: the sub is right there and needs no guessing. */
  const ac = host.match(/^([a-z0-9-]+)\.agricharts\.com$/);
  if (ac) { push(`${ac[1]}.mobile.agricharts.com`); return out; }

  push(`mobile.${host}`);
  const label = host.split(".")[0];
  if (label) {
    push(`${label}.mobile.agricharts.com`);
    /* Hyphens are a domain-name convenience and AgriCharts' own subs do not
       carry them: pce-coops.com is served by pce-coops.agricharts.com, but
       ag-land.com is agland. Both spellings are one request each. */
    const flat = label.replace(/-/g, "");
    if (flat !== label) push(`${flat}.mobile.agricharts.com`);
  }
  return out;
}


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
