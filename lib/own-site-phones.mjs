/* AN ELEVATOR'S PHONE, FROM ITS OWN WEBSITE, WITH A TRAIL A STRANGER CAN FOLLOW -- 2026-12-22.
 *
 * Owner, Dec 22: fill in the numbers the right way, so nobody can say they were
 * got by any other means. Every number this fills names where it was printed:
 *
 *   phoneSource: { kind: "own-site", url, readOn: "YYYY-MM-DD", label }
 *
 * url is the page of the elevator's OWN website the number was printed on,
 * readOn the day it was read, label the words printed beside it ("Grain
 * Office:", "Call Us:"). Anyone can open the url and see it.
 *
 * WHICH PLACES. A board we list (data/merged) whose place has no phone at all
 * today, whose manifest names a website on the company's own domain. Never a
 * bid platform, a data vendor, a directory or a social site (NOT_OWN_HOSTS),
 * never gradable.com in any form, never a site that has said no before.
 *
 * WHAT IS TAKEN. A business number printed on the page: tel: links and numbers
 * in the text. Not a fax. Not a number printed beside a person's name, or
 * called cell, mobile or direct: that is somebody's own line. Not a number for
 * another department (agronomy, feed, fuel, propane). Not a number whose area
 * code does not ring in the elevator's state (lib/area-codes.mjs). A site that
 * lists several towns gives a town only the number printed under that town's
 * own name. More than one candidate and nothing to choose between them: no
 * number. If unsure, publish nothing.
 *
 * Pure functions here; scripts/own-site-phones.mjs does the reading, with the
 * label in lib/ua.mjs, robots.txt from lib/robots.mjs and one request at a time
 * per host, at least ten seconds apart.
 */
import { digits10 } from "./roster-phones.mjs";
import { areaCodeFits } from "./area-codes.mjs";

export const KIND = "own-site";
export const MAX_PAGES = 3;

/* ── whose site is it ──────────────────────────────────────────────────── */

/* Hosts that are never an elevator's own site: bid platforms and data vendors
   (their pages carry the vendor's data, and some have asked not to be read),
   directories, maps, social sites and site builders' shared domains. A host is
   rejected when it is one of these or ends in "." + one of these. */
export const NOT_OWN_HOSTS = [
  /* bid platforms, data vendors, marketplaces */
  "gradable.com", "agricharts.com", "barchart.com", "dtn.com", "dtnpf.com", "dtnag.com", "bushelpowered.com",
  "bushelsites.com", "bushel.ag", "bushel.com", "grainbids.com", "grainbids.net", "stonehedgeinc.com", "stonehedge.com",
  "aghost.net", "cihedging.com", "qtmarketcenter.com", "graindiscovery.com", "farmerbids.com", "cashbids.com",
  "offerspot.com", "agyield.com", "agrimarketing.com", "farmlogs.com", "grainhedge.com", "farmersbusinessnetwork.com",
  "fbn.com", "farmprogress.com", "agweb.com", "agriculture.com", "successful-farming.com", "grainnet.com",
  "agdaily.com", "cmegroup.com", "theice.com", "usda.gov",
  /* directories, maps, reviews */
  "yelp.com", "yellowpages.com", "yp.com", "manta.com", "bbb.org", "mapquest.com", "google.com", "goo.gl",
  "g.page", "bing.com", "superpages.com", "dexknows.com", "chamberofcommerce.com", "bizapedia.com",
  "opencorporates.com", "zoominfo.com", "dnb.com", "buzzfile.com", "allbiz.com", "cylex.us.com", "hotfrog.com",
  "foursquare.com", "nextdoor.com", "wikipedia.org", "loopnet.com", "merchantcircle.com", "showmelocal.com",
  "localsolution.com", "city-data.com", "mapcarta.com", "waze.com", "apple.com",
  /* social */
  "facebook.com", "fb.com", "fb.me", "instagram.com", "twitter.com", "x.com", "linkedin.com", "youtube.com",
  "tiktok.com", "pinterest.com", "threads.net",
  /* shared site-builder domains: a page there is not the company's own domain */
  "wixsite.com", "godaddysites.com", "weebly.com", "squarespace.com", "wordpress.com", "blogspot.com",
  "business.site", "webs.com", "jimdosite.com", "sites.google.com", "site123.me", "carrd.co",
];
/* A first label that says the host is a vendor's portal on the company's
   domain (dtn.example-coop.com is DTN's server, not the co-op's site). */
const PORTAL_LABEL = /^(dtn|agricharts|barchart|bushel|gradable|stonehedge|aghost|cih|qt|grainbids|portal|bids)$/;
/* A vendor's name anywhere in the host. */
const VENDOR_WORD = /agricharts|barchart|gradable|grainbids|stonehedge|bushelpowered|bushelsites|aghost|dtnpf|cihedging|qtmarket|graindiscovery/;

export const siteHost = (url) => {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; }
};

/** "" when the url is an elevator's own site, else why it is not. */
export function notOwnSite(url) {
  let u;
  try { u = new URL(String(url ?? "")); } catch { return "no web address"; }
  if (!/^https?:$/.test(u.protocol)) return "not a web page";
  const h = u.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  if (!h.includes(".") || /^[\d.]+$/.test(h) || h.includes(":")) return "not a domain name";
  if (VENDOR_WORD.test(h)) return "a bid platform's host";
  const hit = NOT_OWN_HOSTS.find((d) => h === d || h.endsWith("." + d));
  if (hit) return `${hit} is not the elevator's own site`;
  if (PORTAL_LABEL.test(h.split(".")[0]) && h.split(".").length > 2) return "a vendor's portal on the company's domain";
  return "";
}

/* ── which places ──────────────────────────────────────────────────────── */

/**
 * manifests: [manifest]           sources/*.json
 * merged:    [place]              data/merged/*.json ({ place, phone, bids: [{ source }] })
 * ledger:    data/own-site-phones.json as on disk (or {})
 * Returns { sites: [{ host, start, ids, states }], counts }.
 * One site per host; `ids` are the manifests that would take a number from it.
 */
export function targets({ manifests, merged, ledger = {} }) {
  const byId = new Map(manifests.filter((m) => m && typeof m.id === "string").map((m) => [m.id, m]));
  const placesOf = new Map();
  const placePhone = new Map();
  for (const p of merged ?? []) {
    const ids = (p?.bids ?? []).map((b) => b?.source).filter(Boolean);
    const has = Boolean(digits10(p?.phone)) || ids.some((id) => digits10(byId.get(id)?.phone));
    placePhone.set(p?.place, has);
    for (const id of ids) { if (!placesOf.has(id)) placesOf.set(id, new Set()); placesOf.get(id).add(p?.place); }
  }
  const counts = { manifests: byId.size, listed: 0, hasPhone: 0, placeHasPhone: 0, retired: 0, notUS: 0,
    noOwnSite: 0, askedBefore: 0, targets: 0, sites: 0 };
  const why = {};
  const sites = new Map();
  for (const m of byId.values()) {
    if (m.retired) { counts.retired++; continue; }
    if (!placesOf.has(m.id)) continue;
    counts.listed++;
    if (digits10(m.phone)) { counts.hasPhone++; continue; }
    if ([...placesOf.get(m.id)].some((p) => placePhone.get(p))) { counts.placeHasPhone++; continue; }
    if (m.country && m.country !== "US") { counts.notUS++; continue; }
    const w = notOwnSite(m.website);
    if (w) { counts.noOwnSite++; why[w] = (why[w] ?? 0) + 1; continue; }
    const host = siteHost(m.website);
    const before = ledger?.hosts?.[host];
    if (before && before.status !== "unreachable") { counts.askedBefore++; continue; }
    if (!sites.has(host)) sites.set(host, { host, start: m.website, ids: [], states: new Set() });
    const s = sites.get(host);
    s.ids.push(m.id);
    if (m.state) s.states.add(String(m.state).toUpperCase());
    counts.targets++;
  }
  counts.sites = sites.size;
  return { sites: [...sites.values()].map((s) => ({ ...s, ids: s.ids.sort(), states: [...s.states].sort() }))
    .sort((a, b) => a.host.localeCompare(b.host)), counts, why };
}

/* ── a refusal ─────────────────────────────────────────────────────────── */

/* A page that is a bot check, not the site. A reCAPTCHA on a contact form is
   not one: the page is the site and the form is simply not used. */
const BOT_PAGE = /cf-chl-|\/cdn-cgi\/challenge-platform|<title>\s*Just a moment\.\.\.|Attention Required! \| Cloudflare|px-captcha|_Incapsula_Resource|Request unsuccessful\. Incapsula|sucuri_cloudproxy|Checking your browser before accessing|Please verify you are a human|DDoS protection by/i;
export const isBotPage = (html) => BOT_PAGE.test(String(html ?? ""));
export const refusedStatus = (status) => status === 401 || status === 403 || status === 429;
const LOGIN_PATH = /\/(wp-login\.php|login|log-in|signin|sign-in|account\/login|user\/login)(\/|$|\?)/i;
export const isLoginPage = (url) => { try { return LOGIN_PATH.test(new URL(url).pathname); } catch { return false; } };

/* ── the next pages to read ────────────────────────────────────────────── */

const decode = (s) => String(s ?? "")
  .replace(/&nbsp;|&#160;|&#xa0;/gi, " ").replace(/&amp;/gi, "&").replace(/&#0?39;|&apos;|&rsquo;|&#8217;/gi, "'")
  .replace(/&quot;/gi, "\"").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&#8211;|&#8212;|&ndash;|&mdash;/gi, "-")
  .replace(/&#(\d+);/g, (a, n) => { const c = Number(n); return c > 31 && c < 0x10000 ? String.fromCharCode(c) : " "; });

/**
 * At most two more pages on the same site: a linked contact page (else
 * /contact) and a linked locations or about page (else /about).
 */
export function nextPages(html, pageUrl) {
  const host = siteHost(pageUrl);
  let origin;
  try { origin = new URL(pageUrl).origin; } catch { return []; }
  const links = [];
  for (const m of String(html ?? "").matchAll(/<a\b[^>]*\bhref\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]{0,300}?)<\/a>/gi)) {
    const href = decode(m[2] ?? m[3] ?? "").trim();
    if (!href || /^(mailto|tel|javascript|data):/i.test(href) || href.startsWith("#")) continue;
    let u;
    try { u = new URL(href, pageUrl); } catch { continue; }
    if (siteHost(u.href) !== host || !/^https?:$/.test(u.protocol)) continue;
    if (/\.(pdf|jpe?g|png|gif|docx?|xlsx?|zip)$/i.test(u.pathname) || isLoginPage(u.href)) continue;
    u.hash = "";
    const text = decode(m[4].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    links.push({ url: u.href, text, path: u.pathname });
  }
  const pick = (re) => links.find((l) => re.test(l.text) || re.test(l.path))?.url;
  const contact = pick(/contact/i) ?? origin + "/contact";
  const about = pick(/locations?\b/i) ?? pick(/about/i) ?? origin + "/about";
  return [...new Set([contact, about])];
}

/* ── the numbers on a page ─────────────────────────────────────────────── */

/* A phone number as printed in text (the same shape lib/phone-column.mjs scrubs). */
const NUMBER = /(?<![\d.])(?:\+?1[-. ]?)?\(?([2-9]\d{2})\)?[-. ]?([2-9]\d{2})[-. ]?(\d{4})(?![\d.])/g;

/* An element whose class or itemprop says it holds a person: a staff card's
   name, an employee gallery, a team list. A class that names a company,
   business, store or location is not one. */
const PERSON_CLASS = /(?:^|[\s_-])(employees?|staff|person|people|team-?members?|our-?team|bio|directory-?entry|vcard-?name)(?:$|[\s_-])|(?:__|-)name(?:$|[\s_-])|\bitemprop\s*=\s*["']?(name|givenName|familyName)/i;
const NOT_PERSON_CLASS = /company|business|store|location|site|brand|org/i;

/* Common given names: a line that starts with one of these and a capitalised
   surname reads as a person. A list, not a guess about every name; the class
   check and the words below catch the rest, and a number that is caught
   wrongly is only withheld. */
const GIVEN = new Set(("aaron adam alan albert alex alexis alicia allen allison amanda amber amy andrea andrew angela anita ann anna " +
  "anne annette anthony april arthur ashley austin barb barbara becky ben benjamin beth betty bill billy blake bob bobby " +
  "bonnie brad bradley brandon brenda brent brett brian bridget brittany brooke bruce bryan caleb cameron carl carla carol " +
  "caroline carrie casey cassie cathy chad charles charlie cheryl chris christina christine christopher chuck cindy clint " +
  "cody colby cole colleen connie corey courtney craig curt curtis cynthia dale dan dana daniel danielle darin darren dave " +
  "david dawn dean deb debbie deborah debra denise dennis derek diane don donald donna doug douglas drew dustin dwight " +
  "dylan ed eddie edward elizabeth emily eric erica erik erin ethan evan frank gail gary gene george gerald glen glenn " +
  "grant greg gregory hannah heather heidi holly howard ian jack jackie jacob jake james jamie jan jane janet jared jason " +
  "jay jean jeff jeffrey jen jenna jennifer jenny jeremy jerry jesse jessica jill jim jimmy jo joan jodi jody joe joel " +
  "john johnny jon jonathan jordan joseph josh joshua joy joyce judy julie justin karen kari karl kate kathleen kathy " +
  "katie kay keith kelly ken kendra kenneth kent kerry kevin kim kimberly kirk kris kristen kristin kristy kurt kyle " +
  "lance larry laura lauren laurie lee leon leslie linda lisa logan lori lucas luke lynn mandy marc marcia marcus margaret " +
  "maria marie mark marsha martin marty mary matt matthew megan melanie melissa michael michele michelle mike mindy " +
  "missy misty mitch mitchell molly monica nancy nathan neil nick nicholas nicole noah norm pam pamela pat patricia " +
  "patrick paul paula peggy pete peter phil phillip rachel randy ray raymond rebecca renee rhonda rich richard rick " +
  "ricky rita rob robert robin rod rodney roger ron ronald ross roy russ russell ruth ryan sally sam samantha sandra " +
  "sandy sara sarah scott sean seth shane shannon sharon shawn shelly sherry stacy stan stephanie stephen steve steven " +
  "sue susan suzanne tammy tanner tara taylor ted teresa terri terry theresa thomas tim timothy tina todd tom tommy " +
  "toni tony tracy travis trent trevor troy tyler valerie vicki vickie victoria vince wade wanda wayne wendy william " +
  "zach zachary").split(" "));
const PERSON_WORDS = /\b(cell|mobile|direct line|direct|personal|home|text me|after hours|emergency)\b/i;
export const looksLikePerson = (line) => {
  const s = String(line ?? "").replace(/[,:]/g, " ").trim();
  const m = /^(?:(?:Mr|Mrs|Ms|Dr)\.?\s+)?([A-Z][a-z]+)\.?\s+(?:[A-Z]\.?\s+)?([A-Z][a-zA-Z'-]+)\b/.exec(s);
  return Boolean(m && GIVEN.has(m[1].toLowerCase()));
};

export const FAX = /\bfax\b|\bf(?:ax)?\s*[:#.]\s*$/i;
export const GRAIN = /\b(grain|elevators?|scale|scale house|bids?|merchandis\w*|origination|commodit\w*|marketing)\b/i;
export const OFFICE = /\b(office|main|phone|call|call us|tel|telephone|ph|p|toll)\b/i;
export const OTHER_DEPT = /\b(agronomy|feed|feed mill|fuel|fuels|propane|energy|petroleum|c-?store|convenience|hardware|lumber|seed|tire|shop|service center|parts|lawn|garden|pet|retail store|accounting|payroll|human resources|hr|credit|careers)\b/i;

/**
 * The page as lines of text, with each tel: link kept as a marker and each
 * person-holding element marked, so a number can be read with the words
 * printed beside it.
 */
export function pageLines(html) {
  let h = String(html ?? "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, " ");
  h = h.replace(/<a\b[^>]*\bhref\s*=\s*("tel:([^"]*)"|'tel:([^']*)')[^>]*>/gi, (all, q, a, b) => {
    const d = digits10(decode(a ?? b ?? ""));
    return d ? ` \u27E6tel:${d}\u27E7 ` : " ";
  });
  /* A person-holding element: a marker before its text. */
  h = h.replace(/<([a-z][a-z0-9]*)\b([^>]*)>/gi, (all, tag, attrs) => {
    const cls = /\b(class|itemprop)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const v = cls ? (cls[3] ?? cls[4] ?? cls[5] ?? "") : "";
    const person = cls && (cls[1].toLowerCase() === "itemprop" ? /^(name|givenName|familyName)$/i.test(v) && !/Organization/i.test(attrs)
      : PERSON_CLASS.test(" " + v + " ") && !NOT_PERSON_CLASS.test(v));
    const block = /^(p|div|li|tr|td|th|br|h[1-6]|section|article|address|dd|dt|ul|ol|table|footer|header|aside|nav)$/i.test(tag);
    return (block ? "\n" : " ") + (person ? " \u27E6person\u27E7 " : "");
  });
  h = h.replace(/<\/(p|div|li|tr|td|th|h[1-6]|section|article|address|dd|dt|ul|ol|table|footer|header|aside|nav)\s*>/gi, "\n");
  h = h.replace(/<[^>]+>/g, " ");
  return decode(h).split(/\n/).map((l) => l.replace(/[ \t\r\f\v]+/g, " ").trim()).filter(Boolean);
}

const words = (s) => String(s ?? "").replace(/\u27E6[^\u27E7]*\u27E7/g, " ").replace(NUMBER, " ").replace(/\s+/g, " ").trim();

/**
 * Every phone number on a page, each with what was printed beside it.
 * Returns [{ digits, via: "tel"|"text", label, context, fax, person, dept, grain, office }].
 * A number written both as a tel: link and as its visible text is one hit.
 */
export function findNumbers(html) {
  const lines = pageLines(html);
  const hits = [];
  let lastCut = -1;   // the last line that printed a number other than a fax
  lines.forEach((line, i) => {
    const found = [];
    for (const m of line.matchAll(/\u27E6tel:(\d{10})\u27E7/g)) found.push({ digits: m[1], at: m.index, via: "tel" });
    const textOnly = line.replace(/\u27E6[^\u27E7]*\u27E7/g, (s) => " ".repeat(s.length));
    for (const m of textOnly.matchAll(NUMBER)) {
      const d = m[1] + m[2] + m[3];
      /* The visible text of a tel: link just before it is the same hit. */
      if (found.some((f) => f.digits === d && f.via === "tel" && m.index - f.at < 40 && m.index > f.at)) continue;
      found.push({ digits: d, at: m.index, via: "text" });
    }
    found.sort((a, b) => a.at - b.at);
    let from = 0, printed = false;
    for (const f of found) {
      const before = line.slice(from, f.at);
      const own = words(before);
      /* The words beside the number: on its own line before it; else the
         line above, when this line is the number alone. */
      const above = i - 1 > lastCut ? words(lines[i - 1] ?? "") : "";
      const label = (own || above).slice(-80).trim();
      const context = lines.slice(Math.max(lastCut + 1, i - 4), i).concat(before).join("\n");
      const near = lines.slice(Math.max(lastCut + 1, i - 2), i).concat(before);
      /* A tel: link's visible text, pushed to the next line by markup, is the same hit. */
      const prev = hits[hits.length - 1];
      if (f.via === "text" && !own && prev && prev.via === "tel" && prev.digits === f.digits && prev.line === i - 1) { from = f.at; continue; }
      const fax = FAX.test(own.slice(-24)) || (!own && FAX.test(above.slice(-24)));
      const person = /\u27E6person\u27E7/.test(near.join("\n")) || PERSON_WORDS.test(label) || near.some((l) => looksLikePerson(words(l)));
      const grain = GRAIN.test(label);
      const dept = !grain && OTHER_DEPT.test(label);
      const office = OFFICE.test(label) || (f.via === "tel" && !label);
      hits.push({ digits: f.digits, via: f.via, label, context, fax, person, dept, grain, office, line: i });
      from = f.at;
      if (!fax) printed = true;
    }
    if (printed) lastCut = i;
  });
  return hits;
}

/* ── the choice ────────────────────────────────────────────────────────── */

export const townWords = (m) => {
  const t = [m?.town, m?.location].filter(Boolean).map((s) => String(s).replace(/\b(north|south|east|west|elevator|terminal|plant|main|office|location|facility|yard|site)\b/gi, " ").replace(/\s+/g, " ").trim()).filter((s) => s.length >= 3);
  return [...new Set(t)];
};
const namesTown = (text, towns) => towns.some((t) => new RegExp(`(^|[^A-Za-z])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}([^A-Za-z]|$)`, "i").test(text));

/* One number from candidates, or none: a grain line first, then the office,
   then the only number there is. Two of the best kind is no answer. */
function choose(cands) {
  for (const pick of [(c) => c.grain, (c) => c.office, () => true]) {
    const set = cands.filter(pick);
    const distinct = [...new Set(set.map((c) => c.digits))];
    if (distinct.length === 1) return set.find((c) => c.digits === distinct[0]);
    if (distinct.length > 1) return null;
  }
  return null;
}

/**
 * pages:    [{ url, html }] read from one site, in order
 * targets:  [manifest] that would take a number from it
 * siteTowns: every town any of our manifests on this host is in (with phones or not)
 * readOn:   YYYY-MM-DD
 * Returns { fill: Map(id -> { phone, phoneSource }), unsure: Map(id -> why), counts }.
 */
export function decide({ pages, targets, siteTowns = null, readOn }) {
  const all = [];
  for (const p of pages) for (const h of findNumbers(p.html)) all.push({ ...h, url: p.url });
  const faxed = new Set(all.filter((h) => h.fax).map((h) => h.digits));
  const personal = new Set(all.filter((h) => h.person).map((h) => h.digits));
  const counts = { numbers: new Set(all.map((h) => h.digits)).size, fax: faxed.size, person: personal.size, dept: 0, areaCode: 0 };
  const usable = all.filter((h) => !faxed.has(h.digits) && !personal.has(h.digits));
  const towns = new Set((siteTowns ?? targets.flatMap((m) => townWords(m))).map((t) => t.toLowerCase()));
  const oneTown = towns.size <= 1;
  const fill = new Map(), unsure = new Map(), picked = new Map();
  for (const m of targets) {
    const state = String(m.state ?? "").toUpperCase();
    let cands = usable.filter((h) => !h.dept);
    counts.dept += usable.length - cands.length;
    const fits = cands.filter((h) => areaCodeFits(h.digits, state));
    counts.areaCode += cands.length - fits.length;
    cands = fits;
    if (!oneTown) cands = cands.filter((h) => namesTown(h.context, townWords(m)));
    if (!cands.length) { unsure.set(m.id, oneTown ? "no business number on the site" : "no number printed under this town"); continue; }
    const c = choose(cands);
    if (!c) { unsure.set(m.id, "more than one number and nothing to choose between them"); continue; }
    picked.set(m.id, c);
  }
  /* A number given to two different towns is a head office line, not either yard's. */
  const townsOf = new Map();
  for (const [id, c] of picked) {
    const m = targets.find((x) => x.id === id);
    const t = townWords(m)[0]?.toLowerCase() ?? id;
    if (!townsOf.has(c.digits)) townsOf.set(c.digits, new Set());
    townsOf.get(c.digits).add(t);
  }
  for (const [id, c] of picked) {
    if (!oneTown && townsOf.get(c.digits).size > 1) { unsure.set(id, "the same number is printed for more than one town"); continue; }
    const d = c.digits;
    fill.set(id, {
      phone: `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`,
      phoneSource: { kind: KIND, url: c.url, readOn, label: c.label.replace(/[\s:,-]+$/, "").slice(0, 80) || (c.via === "tel" ? "phone link" : "") },
    });
  }
  return { fill, unsure, counts };
}

/* ── the provenance check (the roster guard's side) ─────────────────────── */

/**
 * A manifest's phone that says it came from the elevator's own site, and the
 * run that read it says so too: the url is on the manifest's own website's
 * host, the host was read that day, and the run filled this very manifest.
 * A claim the ledger does not back is no source at all.
 */
export function ownSiteSourced(m, ledger) {
  const s = m?.phoneSource;
  if (!s || typeof s !== "object" || s.kind !== KIND || !digits10(m.phone)) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s.readOn ?? ""))) return false;
  const host = siteHost(m.website);
  if (!host || siteHost(s.url) !== host || notOwnSite(s.url)) return false;
  const h = ledger?.hosts?.[host];
  return Boolean(h && h.status === "read" && h.on === s.readOn && (h.filled ?? []).includes(m.id));
}
