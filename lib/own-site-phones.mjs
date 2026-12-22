/* AN ELEVATOR'S PHONE, FROM ITS OWN WEBSITE, WITH A TRAIL A STRANGER CAN FOLLOW -- 2026-12-22.
 *
 * Owner, Dec 22: fill in the numbers the right way, so nobody can say they were
 * got by any other means. Every number this fills names where it was printed:
 *
 *   phoneSource: { kind: "own-site", url, readOn: "YYYY-MM-DD", label }
 *
 * url is the page of the elevator's OWN website the number was printed on,
 * readOn the day it was read, label the words printed beside it ("Grain
 * Office", "Call Us"). Anyone can open the url and see it. The run's record
 * (data/own-site-phones.json) keeps, per board filled, a hash of the number it
 * wrote, so a number changed by hand afterwards no longer counts as read there.
 *
 * WHICH PLACES. A board we list (data/merged) whose place has no phone at all
 * today, in a US state, whose manifest names a website on the company's own
 * domain. Never:
 *   - a bid platform, a data vendor, a directory, a social site or a shared
 *     site-builder domain (NOT_OWN_HOSTS);
 *   - a host any of our boards was stopped, paused, refused, rate-limited or
 *     bot-checked on, as the bids index and the manifests record it
 *     (restrictedHosts: derived from the data, not a hand list);
 *   - a site that said no to this reader before (the run's record);
 *   - a board named for another company than the one that runs it (a co-op's
 *     listing of an ADM, Cargill or CHS delivery point), or marked as one;
 *   - a domain several companies share, unless the board's website names the
 *     company's own path there, and then only that path is read.
 *
 * WHAT IS TAKEN. A business number printed on the page: tel: links and numbers
 * in the text, never script text and never the site's menus. Not a fax. Not a
 * number beside a person's name (before, after or below it), in a staff card, or
 * called cell, mobile, direct, or a manager's. Not a number under another
 * department's heading or label (agronomy, feed, energy, propane, insurance).
 * Not a web designer's, a hotline's or an emergency line. Not a number printed
 * under another town. Not a number whose area code does not ring in the
 * elevator's state (lib/area-codes.mjs). Not from a site that does not name the
 * board's own company. A site that lists several towns gives a town only the
 * number printed under that town's own name. More than one candidate and
 * nothing to choose between them: no number. If unsure, publish nothing.
 *
 * Pure functions here; scripts/own-site-phones.mjs does the reading.
 */
import { createHash } from "node:crypto";
import { OWN_SITE_KIND } from "./own-site-keep.mjs";
import { digits10 } from "./roster-phones.mjs";
import { areaCodeFits, STATE_AREA_CODES } from "./area-codes.mjs";
import { botCheckSign } from "./cdp.mjs";
import { nameTokens, distinctive } from "./elevsites.mjs";
import { operatorKey } from "./orgkey.mjs";

export const KIND = OWN_SITE_KIND;
export const MAX_PAGES = 3;

/** The record's fingerprint of a number written: never the number itself. */
export const numberHash = (phone) => {
  const d = digits10(phone);
  return d ? createHash("sha256").update("own-site:" + d).digest("hex").slice(0, 16) : "";
};

/* ── whose site is it ──────────────────────────────────────────────────── */

/* Hosts that are never an elevator's own site. A host is rejected when it is
   one of these or ends in "." + one of these. */
export const NOT_OWN_HOSTS = [
  /* bid platforms, data vendors, marketplaces */
  "gradable.com", "agricharts.com", "barchart.com", "dtn.com", "dtnpf.com", "dtnag.com", "bushelpowered.com",
  "bushelsites.com", "bushelops.com", "bushel.ag", "bushel.com", "grainbids.com", "grainbids.net", "stonehedgeinc.com",
  "stonehedge.com", "stonex.com", "aghost.net", "cihedging.com", "qtmarketcenter.com", "graindiscovery.com",
  "grainbridge.com", "farmerbids.com", "cashbids.com", "offerspot.com", "agyield.com", "agrimarketing.com",
  "farmlogs.com", "grainhedge.com", "farmersbusinessnetwork.com", "fbn.com", "farmprogress.com", "agweb.com",
  "agriculture.com", "successful-farming.com", "grainnet.com", "agdaily.com", "cmegroup.com", "theice.com", "usda.gov",
  /* directories, maps, reviews */
  "yelp.com", "yellowpages.com", "yp.com", "manta.com", "bbb.org", "mapquest.com", "google.com", "goo.gl",
  "g.page", "bing.com", "superpages.com", "dexknows.com", "chamberofcommerce.com", "bizapedia.com",
  "opencorporates.com", "zoominfo.com", "dnb.com", "buzzfile.com", "allbiz.com", "cylex.us.com", "hotfrog.com",
  "foursquare.com", "nextdoor.com", "wikipedia.org", "loopnet.com", "merchantcircle.com", "showmelocal.com",
  "localsolution.com", "city-data.com", "mapcarta.com", "waze.com", "apple.com",
  /* social */
  "facebook.com", "fb.com", "fb.me", "instagram.com", "twitter.com", "x.com", "linkedin.com", "youtube.com",
  "tiktok.com", "pinterest.com", "threads.net",
  /* shared site-builder and hosting domains: a page there is not the company's own domain */
  "wixsite.com", "godaddysites.com", "weebly.com", "squarespace.com", "square.site", "webflow.io", "wordpress.com",
  "blogspot.com", "business.site", "webs.com", "jimdosite.com", "sites.google.com", "site123.me", "carrd.co",
  "github.io", "githubusercontent.com", "netlify.app", "vercel.app", "herokuapp.com", "azurewebsites.net",
];
/* A first label that says the host is a vendor's portal on the company's
   domain (dtn.example-coop.com is DTN's server, not the co-op's site). */
const PORTAL_LABEL = /^(dtn|agricharts|barchart|bushel|gradable|stonehedge|aghost|cih|qt|grainbids|portal|bids|api)$/;
/* A vendor's name anywhere in the host. */
const VENDOR_WORD = /agricharts|barchart|gradable|grainbids|stonehedge|stonex|bushelpowered|bushelsites|bushelops|aghost|dtnpf|cihedging|qtmarket|graindiscovery/;

export const siteHost = (url) => {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, ""); } catch { return ""; }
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

/* ── hosts that have told our readers no, from the data ─────────────────── */

/* Words the bids index and the manifests use when a site stopped us. */
const NO_WORDS = /\brefus\w*|bot check|\b40[13]\b|\b429\b|blocked|stopped reading|paused|rate.?limit\w*|forbidden|turned off|retry-after/i;

/**
 * Every host one of our boards was stopped, paused, refused, rate-limited or
 * bot-checked on. Reads, per board: the platform's stop (lib/sources.mjs
 * PLATFORM_STOPPED), and the bids index row's status, botCheckAt, holdUntil,
 * holdHost, offSince, refusedRuns and error; a disabled manifest whose note says
 * why in those words. Each such board's website, board and page hosts are all
 * closed to this reader. Returns Map(host -> why).
 * manifests: [manifest]; index: data/index.json; stoppedOf: platform -> reason or null
 */
export function restrictedHosts({ manifests, index, stoppedOf = () => null }) {
  const rows = new Map((index?.sources ?? []).filter((r) => r && r.id).map((r) => [r.id, r]));
  const out = new Map();
  const close = (u, why) => { const h = siteHost(u) || String(u ?? "").toLowerCase().replace(/^www\./, ""); if (h && !out.has(h)) out.set(h, why); };
  for (const m of manifests ?? []) {
    if (!m || typeof m.id !== "string") continue;
    const r = rows.get(m.id) ?? {};
    const why = stoppedOf(m.platform) ? "the owner stopped reading it"
      : (r.status === "refused" || r.health === "refused") ? "it refused our reader"
      : r.botCheckAt ? "it answered with a bot check"
      : r.offSince ? "it was turned off after refusals"
      : Number(r.refusedRuns) > 0 ? "it refused our reader"
      : r.holdUntil || r.holdHost ? "it is on hold after a refusal or a rate limit"
      : NO_WORDS.test(String(r.error ?? "")) ? "its last read was refused or stopped"
      : (m.enabled === false && NO_WORDS.test(String(m.note ?? "") + " " + String(m.publicNote ?? ""))) ? "its manifest says it was stopped"
      : "";
    if (!why) continue;
    for (const u of [m.website, m.url, m.browserPage]) if (u) close(u, why);
    if (r.holdHost) close(`https://${r.holdHost}/`, why);
  }
  return out;
}

/* ── which places ──────────────────────────────────────────────────────── */

/* A board named for a company other than the one that runs it: a co-op's
   listing of a processor's or a terminal's yard. */
const OTHER_COMPANY = /\b(ADM|Archer|Cargill|CGB|Consolidated Grain|AGP|Ag Processing|CHS|Bunge|POET|Primient|Ingredion|Viserion|Marquis|Gavilon|Scoular|Andersons|Dreyfus|LDC|Tate|Valero|Green Plains|Bartlett|Perdue|Zeeland|ethanol|biorefining|bio-?refinery|soy ?processing|crush)\b/i;
export function namesAnotherCompany(m) {
  if (m?.deliveryPoint || m?.sameYardAs) return true;
  const name = `${m?.location ?? ""} ${m?.town ?? ""}`;
  const hit = name.match(new RegExp(OTHER_COMPANY.source, "gi")) ?? [];
  return hit.some((w) => !new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(String(m?.operator ?? "")));
}

const pathOf = (url) => { try { return new URL(url).pathname.replace(/\/+$/, ""); } catch { return ""; } };

/**
 * manifests: [manifest]           sources/*.json
 * merged:    [place]              data/merged/*.json ({ place, phone, bids: [{ source }] })
 * ledger:    data/own-site-phones.json as on disk (or {})
 * restricted: Map(host -> why)    restrictedHosts()
 * Returns { sites: [{ key, host, start, scope, ids, states }], counts, why }.
 * One site per host, or per company path on a shared domain; `scope` is the
 * path every page read must stay under ("" for the whole site).
 */
/* A site read that filled nothing may be asked again, but not sooner than this. */
export const REASK_DAYS = 90;
const daysBetween = (a, b) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000;
/* May a site with this record be asked again on `today`? A refusal (refused,
   robots, offsite) never; unreachable always; a read whose numbers were never
   committed at once; a read that filled nothing once REASK_DAYS have passed
   since it was last asked; a read that filled a board never. */
export function askAgain(before, today) {
  if (!before) return true;
  if (before.status === "unreachable") return true;
  if (before.status !== "read") return false;
  /* Its numbers wait on a review branch nobody has merged or closed yet. */
  if (before.committed === false && before.review) return false;
  if (before.committed === false) return true;
  const filled = before.filled && typeof before.filled === "object" ? Object.keys(before.filled).length : 0;
  if (filled) return false;
  const last = before.lastAsked ?? before.on;
  return Boolean(today && last && daysBetween(last, today) >= REASK_DAYS);
}
export function targets({ manifests, merged, ledger = {}, restricted = new Map(), today = null }) {
  const byId = new Map(manifests.filter((m) => m && typeof m.id === "string").map((m) => [m.id, m]));
  const placesOf = new Map();
  const placePhone = new Map();
  for (const p of merged ?? []) {
    const ids = (p?.bids ?? []).map((b) => b?.source).filter(Boolean);
    const has = Boolean(digits10(p?.phone)) || ids.some((id) => digits10(byId.get(id)?.phone));
    placePhone.set(p?.place, has);
    for (const id of ids) { if (!placesOf.has(id)) placesOf.set(id, new Set()); placesOf.get(id).add(p?.place); }
  }
  /* Which companies' boards name each host: more than one is a shared domain. */
  const opsOn = new Map();
  for (const m of byId.values()) {
    if (m.retired) continue;
    const h = siteHost(m.website), k = operatorKey(m.operator);
    if (!h || !k) continue;
    if (!opsOn.has(h)) opsOn.set(h, new Set());
    opsOn.get(h).add(k);
  }
  const counts = { manifests: byId.size, listed: 0, hasPhone: 0, placeHasPhone: 0, retired: 0, notUS: 0, noState: 0,
    noOwnSite: 0, restricted: 0, otherCompany: 0, sharedDomain: 0, askedBefore: 0, targets: 0, sites: 0 };
  const why = {};
  const sites = new Map();
  for (const m of byId.values()) {
    if (m.retired) { counts.retired++; continue; }
    if (!placesOf.has(m.id)) continue;
    counts.listed++;
    if (digits10(m.phone)) { counts.hasPhone++; continue; }
    if ([...placesOf.get(m.id)].some((p) => placePhone.get(p))) { counts.placeHasPhone++; continue; }
    if (m.country && m.country !== "US") { counts.notUS++; continue; }
    if (!STATE_AREA_CODES[String(m.state ?? "").toUpperCase()]) { counts.noState++; continue; }
    const w = notOwnSite(m.website);
    if (w) { counts.noOwnSite++; why[w] = (why[w] ?? 0) + 1; continue; }
    const host = siteHost(m.website);
    if (restricted.has(host)) { counts.restricted++; continue; }
    if (namesAnotherCompany(m)) { counts.otherCompany++; continue; }
    let scope = "";
    if ((opsOn.get(host)?.size ?? 0) > 1) {
      scope = pathOf(m.website);
      if (!scope) { counts.sharedDomain++; continue; }
    }
    const key = host + scope;
    const before = ledger?.hosts?.[key] ?? ledger?.hosts?.[host];
    /* Unreachable, or read but its numbers never committed (the guard failed or
       the run was cut off before the commit): asked again. */
    if (before && !askAgain(before, today)) { counts.askedBefore++; continue; }
    if (!sites.has(key)) sites.set(key, { key, host, scope, start: scope ? m.website : null, ids: [], states: new Set() });
    const s = sites.get(key);
    if (!s.start) s.start = m.website;
    s.ids.push(m.id);
    s.states.add(String(m.state).toUpperCase());
    counts.targets++;
  }
  counts.sites = sites.size;
  return { sites: [...sites.values()].map((s) => ({ ...s, ids: s.ids.sort(), states: [...s.states].sort() }))
    .sort((a, b) => a.key.localeCompare(b.key)), counts, why };
}

/* ── a refusal ─────────────────────────────────────────────────────────── */

/* A page that is a bot check, not the site, on any status. Cloudflare's own
   signs are lib/cdp.mjs botCheckSign (cf-mitigated, _cf_chl_opt, the
   challenge-platform/h/ path, the "Just a moment..." title); the passive
   /cdn-cgi/challenge-platform/scripts/jsd/ script Cloudflare puts on ordinary
   pages is NOT one. The others are the block and check pages of the other
   hosts and firewalls. A reCAPTCHA on a contact form is not one either. */
const OTHER_BOT_PAGE = /sgcaptcha|Sorry, you have been blocked|Human Verification|Attention Required! \| Cloudflare|px-captcha|Request unsuccessful\. Incapsula|sucuri_cloudproxy|Checking your browser before accessing|Please verify you are a human|DDoS protection by|Access to this page has been denied/i;
export function botSign({ headers = {}, body = "" } = {}) {
  const cf = botCheckSign({ headers, body });
  if (cf) return cf;
  /* SiteGround's check answers 202 with an empty body and an sg-captcha header. */
  for (const [k, v] of Object.entries(headers ?? {})) if (/^sg-captcha$/i.test(k) || /^x-sg-captcha/i.test(k) || (/captcha/i.test(k) && v)) return `${k} header`;
  const m = OTHER_BOT_PAGE.exec(String(body ?? "").slice(0, 200000));
  return m ? m[0] : "";
}
export const isBotPage = (html, headers = {}) => Boolean(botSign({ headers, body: html }));
export const refusedStatus = (status) => status === 401 || status === 403 || status === 429;
const LOGIN_PATH = /\/(wp-login\.php|login|log-in|signin|sign-in|account\/login|user\/login|my-account)(\/|$|\?)/i;
export const isLoginPage = (url) => { try { return LOGIN_PATH.test(new URL(url).pathname); } catch { return false; } };

/* ── the next pages to read ────────────────────────────────────────────── */

const decode = (s) => String(s ?? "")
  .replace(/&nbsp;|&#160;|&#xa0;/gi, " ").replace(/&amp;/gi, "&").replace(/&#0?39;|&apos;|&rsquo;|&#8217;/gi, "'")
  .replace(/&quot;/gi, "\"").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&#8211;|&#8212;|&ndash;|&mdash;/gi, "-")
  .replace(/&#(\d+);/g, (a, n) => { const c = Number(n); return c > 31 && c < 0x10000 ? String.fromCharCode(c) : " "; });

/** Is url on this site, under scope (a path, "" for the whole site)? */
export const inScope = (url, host, scope = "") => {
  if (siteHost(url) !== host) return false;
  if (!scope) return true;
  const p = pathOf(url) + "/";
  return p.startsWith(scope.replace(/\/+$/, "") + "/");
};

/**
 * At most two more pages on the same site (under scope on a shared domain): a
 * linked contact page (else /contact) and a linked locations or about page
 * (else /about). On a shared domain only linked pages under the company's path.
 */
export function nextPages(html, pageUrl, scope = "") {
  const host = siteHost(pageUrl);
  let origin;
  try { origin = new URL(pageUrl).origin; } catch { return []; }
  const links = [];
  for (const m of String(html ?? "").matchAll(/<a\b[^>]*\bhref\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]{0,300}?)<\/a>/gi)) {
    const href = decode(m[2] ?? m[3] ?? "").trim();
    if (!href || /^(mailto|tel|javascript|data):/i.test(href) || href.startsWith("#")) continue;
    let u;
    try { u = new URL(href, pageUrl); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || !inScope(u.href, host, scope)) continue;
    if (/\.(pdf|jpe?g|png|gif|docx?|xlsx?|zip)$/i.test(u.pathname) || isLoginPage(u.href) || PERSON_PATH.test(u.pathname)) continue;
    u.hash = "";
    const text = decode(m[4].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    links.push({ url: u.href, text, path: u.pathname });
  }
  const pick = (re) => links.find((l) => re.test(l.text) || re.test(l.path))?.url;
  const contact = pick(/contact/i) ?? (scope ? null : origin + "/contact");
  const about = pick(/locations?\b/i) ?? pick(/about/i) ?? (scope ? null : origin + "/about");
  return [...new Set([contact, about].filter(Boolean))];
}

/* ── the numbers on a page: positive evidence only ─────────────────────── */
/*
 * 2026-12-22, checker round 3. Blocking bad shapes one by one did not
 * converge, so a number is taken only on positive evidence, and anything else
 * is left blank. ALL of these must hold:
 *  1. LABEL. Its own line says what it is, from a short list (Phone, Main,
 *     Office, Main Office, Grain, Grain Office, Elevator, Scale, Scale House,
 *     Call Us, Tel and a few spellings of those), or the company's or this
 *     town's name with a colon; the line holds nothing else but separators and
 *     the one number. The label may instead be the tel: link's own text, or
 *     the table cell (or dt) directly before the number's cell.
 *  2. NO FAX NEAR. No fax word or sign (fax, fx, F as a token, a fax, print or
 *     mobile icon, an image or svg named for one) within two lines or in the
 *     same element block, and no second number in the block, unless that line
 *     is plainly the fax ("Fax: N" and nothing else). Never under a combined
 *     "Phone and Fax" label.
 *  3. NO PERSON NEAR. In the block or two lines either side: no two
 *     capitalised words that are not business, place or calendar words (ALL
 *     CAPS too), no "Last, First", no quoted nickname, no email address that
 *     is not the business's general box, no lone first name with a colon or
 *     dash, no job title, and no ancestor whose class says staff, team,
 *     employee, member, person or contact person.
 *  4. TOWN. On a site that lists more than one of our towns, the nearest
 *     heading above the number (in its own block or the blocks around it)
 *     names this board's town and no other, or the label is the town's name.
 *     On a one-town site, no other place is named in the block, the two lines
 *     either side or the heading. A street named for the town ("100 Dike
 *     Road") is not the town.
 * Also: no other department's heading or line near it, no web designer,
 * hotline or support line, an area code that rings in the board's state, and
 * a site that names the board's company. Over-withholding is the accepted cost.
 */

/* A phone number as printed in text (the same shape lib/phone-column.mjs scrubs). */
const NUMBER = /(?<![\d.])(?:\+?1[-. ]?)?\(?([2-9]\d{2})\)?[-. ]?([2-9]\d{2})[-. ]?(\d{4})(?![\d.])/g;
const numbersIn = (s) => [...String(s ?? "").matchAll(NUMBER)].map((m) => m[1] + m[2] + m[3]);

/* An element whose class says it holds a person. A class that names a company,
   business, store or location is not one. */
const PERSON_CLASS = /staff|employee|team-?member|teammember|our-?team|(?:^|[\s_-])team(?:$|[\s_-])|personnel|people|person|contact-?card|(?:^|[\s_-])bios?(?:$|[\s_-])|profile|leadership|directory|vcard|(?:__|-)name(?:$|[\s_-])/i;
const NOT_PERSON_CLASS = /company|business|store|location|site|brand|org/i;
/* class or id of an element that holds a person (case and position do not matter: staffMember, StaffCard, id="staff"). */
const personNode = (n) => {
  const v = `${n.cls ?? ""} ${n.attrs ? attr(n, "id") : ""}`.trim();
  if (!v) return false;
  const m = PERSON_CLASS.exec(v);
  if (!m) return false;
  return !(/name/i.test(m[0]) && NOT_PERSON_CLASS.test(v));
};
const GIVEN = new Set(("duane dwayne darrell darryl merle vern verne lyle arlen arlin marlin marlyn lowell delmar orville harlan kermit lavern laverne leroy elmer floyd lloyd virgil wendell myron melvin marvin calvin alvin norman herman delbert gilbert duwayne rusty bud butch denny kenny lonnie ronnie donnie barry harry marge marlene darlene arlene sheila jolene " +
  "aaron adam alan albert alex alexis alicia allen allison amanda amber amy andrea andrew angela anita ann anna " +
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
const TITLES = /\b(manager|mgr|merchandiser|merchandising manager|president|vice president|vp|owner|superintendent|agronomist|specialist|coordinator|director|representative|rep|ceo|cfo|coo|gm|supervisor|accountant|bookkeeper|secretary|treasurer|assistant|lead|foreman|clerk|controller|buyer|originator|salesman|sales rep|grain sales|contact person|cell|cellular|mobile|direct|personal|text me)\b/i;

/* The labels a business number may carry. */
const LABELS = new Set(["phone", "phone number", "telephone", "tel", "ph", "main", "main phone", "main office", "main office phone",
  "office", "office phone", "grain", "grain office", "grain phone", "elevator", "elevator phone", "scale", "scale house",
  "call us", "call"]);
const GRAIN_LABEL = /^(grain|grain office|grain phone|elevator|elevator phone|scale|scale house)$/;
const FAX_WORD = /\b(fax|fx|facsimile|telefax)\b/i;
const F_TOKEN = /(^|[\s(|\/,])F(?=[\s.:)|\/]|$)/;
export const FAX_SIGN = { test: (s) => FAX_WORD.test(s) || F_TOKEN.test(s) };
const COMBINED = /\b(phone|tel|telephone|ph|office)\s*(and|&|\/|\+|-)\s*(fax|fx)\b|\b(fax|fx)\s*(and|&|\/|\+|-)\s*(phone|tel|telephone|ph)\b/i;
export const GRAIN = /\b(grain|elevators?|scale|scale house|bids?|merchandising|origination|commodit\w*)\b/i;
export const OTHER_DEPT = /\b(agronomy|agronomist|feed|feed mill|fuel|fuels|propane|energy|petroleum|insurance|c-?store|convenience|hardware|lumber|seed|tire|shop|service center|parts|lawn|garden|pet|retail store|accounting|payroll|human resources|hr|credit|careers|lp gas|gas|oil|refined fuels|crop insurance|grocery|trucking|transportation|logistics|freight|rail|livestock|repair|car wash|bakery|deli)\b/i;
/* After-hours and emergency lines: from the number's own line, the lines beside it or its heading. */
const AFTER_HOURS = new RegExp("\\b(after[- ]?hours?|emergenc\\w*|on[- ]?call|weekends?|nights?|night[- ]?line|evenings?|dump[- ]?line|" +
  "after\\s*\\d{1,2}(:\\d{2})?\\s*(a\\.?m\\.?|p\\.?m\\.?|o'?clock)?|before\\s*\\d{1,2}(:\\d{2})?\\s*(a\\.?m\\.?|p\\.?m\\.?)|other times|off[- ]hours|holidays?)(?![\\p{L}])", "iu");
/* Words that make a heading a list of people: a staff, team or contacts heading, or any job title in the plural. */
const STAFF_HEAD = /\b(staff|our team|meet (our|the) team|team members?|team|employees|who to call|whom to call|call (one of )?(our|these)|personnel|people|contacts|key contacts|who to call|leadership|management|directory|managers|location managers|branch managers|general managers|grain buyers|buyers|merchandisers|originators|agronomists|specialists|coordinators|directors|representatives|reps|supervisors|superintendents|presidents|owners|accountants|bookkeepers|secretaries|treasurers|assistants|leads|foremen|clerks|controllers|salesmen|sales team|sales staff)\b/i;
const NOT_BUSINESS = /\b(website by|web ?site design|web design\w*|designed by|developed by|site by|powered by|hosted by|hosting|marketing agency|hotline|helpline|crisis|suicide|tip line|ethics|whistle\w*|fraud|poison|call 811|811 before|dig safe|one call|emergency|after hours|report (a|an)|do not call|support|tech support|technical|webmaster|help ?desk|agsites|site admin\w*|it department)\b|\b(911|988|811)\b/i;

/* Words that are not a person's name: a business's words, labels, places,
   streets, the calendar. Two capitalised words made only of others read as a name. */
const NOT_NAME = new Set(("call us our main office offices phone phones telephone tel grain grains elevator elevators scale house toll free " +
  "local fax contact contacts sales desk line lines number numbers location locations store shop yard co coop co-op cooperative " +
  "inc llc ltd company corp corporation farmers farmer farm farms ag agri agricultural service services bid bids cash market markets " +
  "marketing merchandising center centre plant terminal department dept general information info headquarters hq corporate branch " +
  "division hours today now customer account accounts billing dispatch receiving shipping feed agronomy energy propane fuel seed mill " +
  "exchange equity union association commodities commodity trading email e-mail address mailing physical directions map visit drop by " +
  "the of and at for in on to from with a an we are open closed holiday holidays home about news weather futures welcome " +
  "monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat sun weekdays weekends " +
  "january february march september october november december jan feb mar apr jun jul aug sep sept oct nov dec " +
  "road rd street st avenue ave drive dr lane ln boulevard blvd highway hwy way trail parkway pkwy court ct place pl circle cir route rte " +
  "po box p.o. suite ste county city town village township state us usa north south east west n s e w ne nw se sw " +
  "iowa illinois indiana ohio michigan wisconsin minnesota missouri nebraska kansas dakota oklahoma texas kentucky tennessee " +
  "arkansas colorado montana wyoming idaho washington oregon california new york pennsylvania mississippi alabama georgia " +
  "louisiana virginia carolina maryland delaware jersey " +
  /* Only words that are never a surname. Site chrome is matched as whole phrases (CHROME below): a lone
     Quick, Privacy, Page, Rights, Pay, Bill, Price, Board, May or Link never excuses a two-word name. */
  "website staff careers employment google apple android itunes facebook twitter instagram youtube linkedin tiktok pinterest " +
  "snapchat copyright sitemap newsletter newsletters login logout signup faq faqs").split(/\s+/));
/* Site chrome, as whole phrases: footers, menus, app stores, legal lines, social links. */
const CHROME = ["google play", "get it on google play", "app store", "available on the app store", "download on the app store",
  "download our app", "download the app", "get the app", "our app", "mobile app", "privacy policy", "privacy statement", "privacy notice",
  "terms of use", "terms of service", "terms and conditions", "terms & conditions", "all rights reserved", "copyright notice",
  "site map", "follow us", "follow us on", "like us on facebook", "find us on facebook", "connect with us", "stay connected",
  "quick links", "useful links", "helpful links", "important links", "sign up", "sign in", "log in", "join our newsletter",
  "subscribe now", "subscribe to our newsletter", "customer login", "patron login", "my account", "pay online", "pay your bill",
  "pay bill", "online payments", "make a payment", "equal opportunity employer", "equal opportunity provider", "equal opportunity lender",
  "equal opportunity provider and employer", "accessibility statement", "cookie preferences", "cookie policy", "cookie settings",
  "latest news", "recent news", "news and events", "upcoming events", "contact us", "find us", "back to top", "skip to content",
  "skip to main content", "board of directors", "annual meeting", "annual report", "powered by", "web design by", "website by",
  "designed by", "read more", "learn more", "view all", "see all", "click here", "more info", "get directions", "request a quote",
  "current price", "price list", "page not found", "next page", "previous page", "main menu", "search for", "toggle navigation"];
const CHROME_RE = new RegExp(`(?<![\\p{L}])(${CHROME.sort((a, b) => b.length - a.length).map((c) => c.replace(/[.*+?^${}()|[\]\\&]/g, (x) => (x === "&" ? "&" : "\\" + x)).replace(/\s+/g, "\\s+")).join("|")})(?![\\p{L}])`, "giu");
/* Menu and button words: a line of these alone is not a place (they never excuse a name). */
const UI_WORDS = new Set("details detail more learn read view see click here menu search login log sign back top next previous page pages link links website site staff team careers jobs employment events news upcoming latest home about weather".split(" "));
const stripChrome = (s) => String(s ?? "").replace(CHROME_RE, " | ");
const STATE_ABBR = new Set(Object.keys(STATE_AREA_CODES));

/* ── reading a page into lines that know their elements ── */

const VOID = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
const BLOCK = new Set("address article aside blockquote body center dd div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header html li main ol p section table tbody thead tfoot td th tr ul".split(" "));
const CONTAINER = new Set("address article aside blockquote body center dd div dl fieldset figure footer form header html li main ol p section table td th tr ul".split(" "));
const HEADING_TAG = /^(h[1-6]|th|dt)$/;

function parseTree(html) {
  let h = String(html ?? "").replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|head|select|iframe|object|nav)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(ul|ol)\b[^>]*\b(role\s*=\s*["']?(navigation|menu)|class\s*=\s*["'][^"']*\b(menu|nav|navbar|navigation|dropdown)\b)[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    /* An svg icon is read for what it stands for, and nothing else of it. */
    .replace(/<svg\b([^>]*)>([\s\S]*?)<\/svg\s*>/gi, (a, attrs, inner) => {
      const t = attrs + " " + inner.replace(/\bd\s*=\s*"[^"]*"/g, "");
      return /fax|print/i.test(t) ? '<i class="fa-fax"></i>' : /mobile|iphone|cell/i.test(t) ? '<i class="fa-mobile"></i>'
        : /phone/i.test(t) ? '<i class="fa-phone"></i>' : " ";
    });
  const root = { tag: "#root", attrs: "", cls: "", children: [], parent: null, id: 0 };
  let cur = root, ids = 1;
  const inStack = (pred) => { for (let n = cur; n; n = n.parent) if (pred(n)) return n; return null; };
  const closeTo = (n) => { cur = n.parent ?? root; };
  for (const m of h.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>|([^<]+)|</g)) {
    if (m[4] != null || m[0] === "<") { cur.children.push({ text: m[4] ?? "<" }); continue; }
    const tag = m[2].toLowerCase();
    if (m[1]) { const n = inStack((x) => x.tag === tag); if (n) closeTo(n); continue; }
    /* Implicit ends, as a browser does them. */
    if (BLOCK.has(tag) && cur.tag === "p") closeTo(cur);
    if (tag === "li") { const n = inStack((x) => x.tag === "li" || x.tag === "ul" || x.tag === "ol"); if (n?.tag === "li") closeTo(n); }
    if (tag === "td" || tag === "th") { const n = inStack((x) => /^(td|th|tr|table)$/.test(x.tag)); if (n && /^t[dh]$/.test(n.tag)) closeTo(n); }
    if (tag === "tr") { const n = inStack((x) => /^(tr|table)$/.test(x.tag)); if (n?.tag === "tr") closeTo(n); }
    if (tag === "dt" || tag === "dd") { const n = inStack((x) => /^(dt|dd|dl)$/.test(x.tag)); if (n && n.tag !== "dl") closeTo(n); }
    const attrs = m[3] ?? "";
    const c = /\bclass\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const node = { tag, attrs, cls: c ? (c[2] ?? c[3] ?? c[4] ?? "") : "", children: [], parent: cur, id: ids++ };
    cur.children.push(node);
    if (!VOID.has(tag) && !/\/\s*$/.test(attrs)) cur = node;
  }
  return root;
}
const attr = (n, k) => { const m = new RegExp(`\\b${k}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(n.attrs ?? ""); return m ? (m[2] ?? m[3] ?? m[4] ?? "") : ""; };
const iconOf = (n) => {
  const t = `${n.cls} ${attr(n, "alt")} ${attr(n, "title")} ${attr(n, "aria-label")} ${n.tag === "img" ? attr(n, "src") : ""}`;
  if (/fax/i.test(t)) return "fax";
  if (/print/i.test(t)) return "print";
  if (/mobile|iphone|cell/i.test(t)) return "mobile";
  if (/\bfa-phone|icon-phone|phone/i.test(t)) return "phone";
  return null;
};
const textOf = (n) => n.text != null ? n.text : (n.children ?? []).map(textOf).join(" ");

/**
 * The page as lines. Each line: { text, el, chain, heading } where el is the
 * block element the line sits in, chain its ancestors (innermost first), and
 * heading says the line is a heading (h1-h6, th, dt, or a line all in bold)
 * with no number in it. tel: links read as ⟦tel:D⟧ link text ⟦/tel⟧ and icons
 * as ⟦icon:fax|print|mobile|phone⟧.
 */
export function pageLines(html) {
  const root = parseTree(html);
  const lines = [];
  let parts = [], bold = [], blockEl = root;
  const flush = () => {
    const text = decode(parts.join("")).replace(/[ \t\r\n\f\v]+/g, " ").trim();
    const plain = text.replace(/\u27E6[^\u27E7]*\u27E7/g, "").trim();
    if (plain || /\u27E6tel:/.test(text)) {
      const chain = []; for (let n = blockEl; n; n = n.parent) chain.push(n);
      const outside = decode(parts.filter((p, k) => !bold[k]).join("")).replace(/\u27E6[^\u27E7]*\u27E7/g, "").trim();
      const heading = !numbersIn(text).length && !/\u27E6tel:/.test(text) && (HEADING_TAG.test(blockEl.tag) || (!outside && !!plain));
      lines.push({ text, el: blockEl, chain, heading });
    }
    parts = []; bold = [];
  };
  const walk = (n, inBold) => {
    if (n.text != null) { parts.push(n.text); bold.push(inBold); return; }
    const tag = n.tag;
    if (tag === "br") { flush(); return; }
    if (/^(i|span|em|img)$/.test(tag)) { const k = iconOf(n); if (k && (tag === "img" || !textOf(n).trim())) { parts.push(` \u27E6icon:${k}\u27E7 `); bold.push(inBold); if (tag === "img") return; } }
    if (tag === "img") { const alt = attr(n, "alt"); if (alt) { parts.push(` ${alt} `); bold.push(inBold); } return; }
    if (tag === "a") {
      const href = attr(n, "href");
      if (/^fax:/i.test(href)) { parts.push(` \u27E6icon:fax\u27E7 ${textOf(n)} `); bold.push(inBold); return; }
      if (/^tel:/i.test(href)) {
        const d = digits10(decode(href.slice(4)));
        const inner = textOf(n).replace(/[\u27E6\u27E7]/g, "");
        /* The link's own title, class or label, or its parent's, saying cell, mobile or fax. */
        const says = [n, n.parent, n.parent?.parent].filter(Boolean)
          .map((x) => `${x.cls ?? ""} ${attr(x, "id")} ${attr(x, "title")} ${attr(x, "aria-label")} ${x === n ? attr(x, "data-type") : ""}`).join(" ");
        /* A bare "cell" class is a grid cell; only "cell phone", "mobile number" and the like, or the link's own words, say so. */
        const own = `${n.cls ?? ""} ${attr(n, "title")} ${attr(n, "aria-label")} ${attr(n, "data-type")}`;
        const sign = /fax/i.test(says) ? "fax" : /(cell|mobile)[\s_-]?(phone|number|no|tel)/i.test(says) || /cell|mobile/i.test(own) ? "mobile" : "";
        if (d) { parts.push(` ${sign ? `\u27E6icon:${sign}\u27E7 ` : ""}\u27E6tel:${d}\u27E7 ${inner} \u27E6/tel\u27E7 `); bold.push(inBold); }
        return;
      }
    }
    /* class="fax", title="Fax", id="fax" on any element is a fax sign. */
    const isBlock = BLOCK.has(tag);
    let saved = blockEl;
    if (isBlock) { flush(); blockEl = n; }
    if (/fax/i.test(`${n.cls} ${attr(n, "id")} ${attr(n, "title")}`)) { parts.push(" \u27E6icon:fax\u27E7 "); bold.push(inBold); }
    for (const c of n.children) walk(c, inBold || tag === "b" || tag === "strong");
    if (isBlock) { flush(); blockEl = saved; }
  };
  walk(root, false);
  flush();
  return lines;
}

const plainOf = (s) => String(s ?? "").replace(/\u27E6[^\u27E7]*\u27E7/g, " ").replace(/\s+/g, " ").trim();
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9&' ]+/g, " ").replace(/\s+/g, " ").trim();
const ROLE_BOX = /^(info|office|grain|contact|mail|admin|elevator|scale|main|hello|general|bids|cashbids|sales|accounting|accounts|ap|ar|billing|frontdesk|reception|help|service|customerservice|orders|dispatch)$/i;

/* "Town, ST" as an address prints it. */
const TOWN_STATE = /\b([A-Z][A-Za-z.'-]+(?:[ \t]+[A-Z][A-Za-z.'-]+){0,2}),[ \t]*([A-Z]{2})\b/g;
const STATE_NAMES = "Iowa|Illinois|Indiana|Ohio|Michigan|Wisconsin|Minnesota|Missouri|Nebraska|Kansas|North Dakota|South Dakota|Oklahoma|Texas|Kentucky|Tennessee|Arkansas|Colorado|Montana|Wyoming|Idaho|Washington|Oregon|California|Pennsylvania|Mississippi|Alabama|Georgia|Louisiana|Virginia|North Carolina|South Carolina|Maryland|Delaware|New York|New Jersey";
/* "Town ST 50000" or "Town, Iowa 50000": an address with no comma, or a state spelled out, and a ZIP. */
const TOWN_ZIP = new RegExp(`((?:[A-Z][A-Za-z.'-]+[ \\t]+){0,3}[A-Z][A-Za-z.'-]+),?[ \\t]+(?:([A-Z]{2})|(${STATE_NAMES}))[ \\t]+\\d{5}(?:-\\d{4})?\\b`, "g");
const STREETISH = /^(road|rd|street|st|avenue|ave|drive|dr|lane|ln|boulevard|blvd|highway|hwy|way|trail|parkway|pkwy|court|ct|place|pl|circle|cir|route|rte|box|suite|ste|n|s|e|w|ne|nw|se|sw|north|south|east|west|main)\.?$/i;
export const townsIn = (text) => {
  const t = String(text ?? "");
  const out = [...t.matchAll(TOWN_STATE)].filter((m) => STATE_AREA_CODES[m[2]]).map((m) => m[1].replace(/\s+/g, " ").trim());
  /* "Parkersburg 50665": a town and a ZIP with no state. */
  for (const m of t.matchAll(/((?:[A-Z][A-Za-z.'-]+[ \t]+){0,3}[A-Z][A-Za-z.'-]+),?[ \t]+\d{5}(?:-\d{4})?(?![\d-])/g)) {
    const ws = m[1].split(/\s+/);
    let k = ws.length; while (k > 0 && !STREETISH.test(ws[k - 1])) k--;
    const town = ws.slice(k).filter((w) => !STATE_ABBR.has(w) && !new RegExp(`^(${STATE_NAMES})$`, "i").test(w)).join(" ");
    if (town && !/^(box|suite|ste)$/i.test(town)) out.push(town);
  }
  for (const m of t.matchAll(TOWN_ZIP)) {
    if (m[2] && !STATE_AREA_CODES[m[2]]) continue;
    const ws = m[1].split(/\s+/);
    let k = ws.length; while (k > 0 && !STREETISH.test(ws[k - 1])) k--;
    const town = ws.slice(k).join(" ");
    if (town) out.push(town);
  }
  return [...new Set(out.map((x) => x.replace(/[.,'-]+$/, "")).filter(Boolean))];
};

/* Every number a line prints: a tel: link and its own visible text are one. */
function lineNumbers(text) {
  const out = [];
  for (const m of text.matchAll(/\u27E6tel:(\d{10})\u27E7([^\u27E6]*)\u27E6\/tel\u27E7/g)) out.push({ digits: m[1], via: "tel", inner: m[2].trim() });
  const rest = text.replace(/\u27E6tel:\d{10}\u27E7[^\u27E6]*\u27E6\/tel\u27E7/g, " ");
  for (const d of numbersIn(rest)) out.push({ digits: d, via: "text", inner: "" });
  const seen = new Set();
  return out.filter((h) => !seen.has(h.digits) && seen.add(h.digits));
}

/* Given names that are also everyday words are not read as names in lower case. */
const LOWER_GIVEN = new Set([...GIVEN].filter((g) => !/^(will|mark|bill|dawn|art|ray|joy|hope|grant|dean|rich|jack|gene|don|pat|sue|rob|guy|bob|chuck|bud|lee|may|june|april|august|faith|grace|rose|summer|wade|carol|frank|earl|max|sky|price|chase|hunter|lane|miles|cliff|glen|dale|forest|sterling|herb|penny|ruby|crystal|amber|holly|ivy|iris|daisy|lily|olive|bonnie|sandy|rusty|buck|wes|ken|al|ed|ted|tim|tom|tony|ben|sam|dan|don|ann|kim|kay|lynn|jean|joe|jay|ron|rod|roy|val|vince|nick|trey|troy|wayne|brandon|kent|lance)$/.test(g)));
const COMMON = new Set(("the and for are you your our with from that this have has was were will can may all any per not but out off now new old get got see use its his her him she they them their there here what when where who why how more most less than then also just only into onto over under about after before again each every both such same some very well ever even still last next first second third other others another back down long little great good best free open hours daily today grain bids price prices cash corn soybeans soy beans wheat oats office phone call").split(" "));
/* Does this line print a person? `skip` holds words that are this site's
   own (its towns and its company's words). */
function personIn(text, skip) {
  const s = stripChrome(plainOf(text));
  if (TITLES.test(s)) return "a job title";
  for (const m of s.matchAll(/[\w.+-]+@[\w-]+\.[\w.]+/g)) if (!ROLE_BOX.test(m[0].split("@")[0])) return "an email address";
  if (/["\u201C\u2018'][A-Z][a-z]+["\u201D\u2019']/.test(s)) return "a quoted name";
  const notName = (w) => { const x = w.toLowerCase().replace(/[.'\u2019-]+$/, ""); return NOT_NAME.has(x) || skip.has(x) || STATE_ABBR.has(w) || LABELS.has(x) || /\d/.test(w); };
  /* An initial and a surname ("D. Schmidt"), or a surname and an initial ("Schmidt, D."). */
  for (const m of s.matchAll(/(?<![\p{L}.])(\p{Lu})\.\s*(\p{Lu}[\p{Ll}'\u2019-]+)/gu)) if (!notName(m[2]) && !/^(P|O|N|S|E|W)$/.test(m[1])) return "an initial and a name";
  for (const m of s.matchAll(/(\p{Lu}[\p{Ll}'\u2019-]+),\s*(\p{Lu})\.(?!\p{L})/gu)) if (!notName(m[1])) return "a name and an initial";
  /* A name in lower case ("duane miller"). */
  for (const m of s.matchAll(/(?<![\p{L}])(\p{Ll}+)\s+(\p{Ll}{3,})(?![\p{L}])/gu))
    if (LOWER_GIVEN.has(m[1]) && !NOT_NAME.has(m[2]) && !COMMON.has(m[2]) && !skip.has(m[2])) return "a name in lower case";
  for (const m of s.matchAll(/(?<![\p{L}.])\p{Ll}\.\s*(\p{Ll}{3,})(?![\p{L}])/gu)) if (!NOT_NAME.has(m[1]) && !COMMON.has(m[1]) && !skip.has(m[1])) return "an initial and a name";
  /* A line that is only two or three lower-case words none of which is an everyday or business word. */
  const lw = s.replace(/[:,.\-]+$/, "").trim().split(/\s+/);
  if (lw.length >= 2 && lw.length <= 3 && lw.every((w) => /^\p{Ll}+$/u.test(w) && w.length >= 2 && !NOT_NAME.has(w) && !COMMON.has(w) && !skip.has(w))) return "a name in lower case";
  /* Accented names read as names ("José Peña"). */
  for (const m of s.matchAll(/(?<![\p{L}])(\p{Lu}[\p{Ll}'\u2019-]+)\s+(\p{Lu}[\p{Ll}'\u2019-]+)(?![\p{L}])/gu)) {
    if (!/[^\x00-\x7F]/.test(m[0])) continue;
    if (!notName(m[1]) && !notName(m[2])) return "an accented name";
  }
  for (const m of s.matchAll(/\b([A-Z][a-z]+|[A-Z]{2,})\.?\s+(?:[A-Z]\.?\s+)?([A-Z][a-z'\u2019-]+|[A-Z]{2,}[A-Z'\u2019-]*)\b/g)) {
    /* "1405 Oak Grove Road" is an address, not a person. */
    const after = s.slice(m.index + m[0].length), before = s.slice(0, m.index);
    if (/^\s+(road|rd|street|st|avenue|ave|drive|dr|lane|ln|boulevard|blvd|highway|hwy|way|trail|parkway|pkwy|court|ct|place|pl|circle|cir|route|rte)\b/i.test(after) || /\d\s*$/.test(before)) continue;
    if (GIVEN.has(m[1].toLowerCase())) return "a person's name";
    if (!notName(m[1]) && !notName(m[2])) return "two capitalised words that are not the business's";
  }
  for (const m of s.matchAll(/\b([A-Z][a-z]+),\s+([A-Z][a-z]+)\b/g)) if (!notName(m[1]) && !notName(m[2])) return "a Last, First name";
  for (const m of s.matchAll(/(?:^|[^\w])([A-Z][a-z]+)\s*[:\-\u2013\u2014]/g)) if (!notName(m[1])) return "a first name with a colon or dash";
  const c = /\b(?:[Cc]all|[Aa]sk for|[Cc]ontact|[Tt]ext)\s+([A-Z][a-z]+)\b/.exec(s);
  if (c && !notName(c[1])) return "call a person";
  return "";
}

/* Does this line name a place other than the board's own? */
function otherPlaceIn(text, own, skip) {
  const s0 = plainOf(text).replace(NUMBER, " ").replace(/\s+/g, " ").trim().replace(/[:.]$/, "");
  if (!stripChrome(s0).replace(/[|\s]+/g, "")) return "";
  const s = s0;
  const mine = (t) => { const x = t.toLowerCase(); return own.some((o) => o === x) || [...x.split(" ")].every((w) => skip.has(w) || NOT_NAME.has(w)); };
  for (const t of townsIn(s)) if (!mine(t)) return t;
  const k = /^(.+?)\s+(locations?|elevator|branch|facility|plant|terminal|yard|site|office|offices)$/i.exec(s);
  if (k && !mine(k[1]) && !LABELS.has(norm(k[1]))) return k[1];
  /* "Located in Parkersburg", "based at Lake Mills". */
  for (const m of s.matchAll(/\b(?:[Ll]ocated|[Bb]ased|[Ss]ituated|[Ff]ound)\s+(?:in|at|near)\s+(?:downtown\s+|beautiful\s+)?(\p{Lu}[\p{L}.'-]+(?:\s+\p{Lu}[\p{L}.'-]+){0,2})/gu)) {
    const ws = m[1].split(/\s+/);
    while (ws.length && (NOT_NAME.has(ws[ws.length - 1].toLowerCase().replace(/[.,]$/, "")) || STATE_ABBR.has(ws[ws.length - 1]))) ws.pop();
    const x = ws.join(" ").replace(/[.,'-]+$/, "");
    if (x && !mine(x)) return x;
  }
  /* "100 Main, Parkersburg": a street address and a town with no state or ZIP. */
  for (const m of s.matchAll(/\b\d{1,6}\s+[\p{L}\d. '-]{2,40}?,\s*(\p{Lu}[\p{L}.'-]+(?:\s+\p{Lu}[\p{L}.'-]+){0,2})/gu)) {
    const ws = m[1].split(/\s+/);
    if (STREETISH.test(ws[0]) || /^(suite|ste|unit|apt|po|p\.o\.|box|floor)$/i.test(ws[0])) continue;
    while (ws.length && (NOT_NAME.has(ws[ws.length - 1].toLowerCase().replace(/[.,]$/, "")) || STATE_ABBR.has(ws[ws.length - 1].replace(/[.,]$/, "")) || new RegExp(`^(${STATE_NAMES})$`, "i").test(ws[ws.length - 1]))) ws.pop();
    const x = ws.join(" ").replace(/[.,'-]+$/, "");
    if (x && !mine(x)) return x;
  }
  /* Another place's elevator named in a heading or a sentence ("Parkersburg Grain"). */
  for (const m of s.matchAll(/(?<![\p{L}])((?:\p{Lu}[\p{Ll}.'-]+\s+){0,1}\p{Lu}[\p{Ll}.'-]+)\s+([Gg]rain|[Ee]levators?|[Cc]o-?op|[Cc]ooperative|[Ll]ocations?|[Bb]ranch|[Tt]erminal|[Ff]acility|[Pp]lant|[Yy]ard|[Ss]cale)(?![\p{L}])/gu)) {
    const x = m[1].split(/\s+/).filter((w) => !NOT_NAME.has(w.toLowerCase())).join(" ");
    if (x && !mine(x)) return x;
  }
  if (/^[A-Z][A-Za-z.'-]+(?: [A-Z][A-Za-z.'-]+){0,2}$/.test(s) && s.length <= 30) {
    const ws = s.split(" ");
    /* Only a bare proper name ("Parkersburg", "Lake Mills"): a line with any business, chrome or calendar word ("Upcoming Events") is not a place. */
    if (!mine(s) && !ws.some((w) => NOT_NAME.has(w.toLowerCase()) || UI_WORDS.has(w.toLowerCase()) || LABELS.has(w.toLowerCase()) || skip.has(w.toLowerCase()))
        && !OTHER_DEPT.test(s) && !GRAIN.test(s)) return s;
  }
  return "";
}

const inChain = (line, node) => line.chain.includes(node);
/* The element block a number sits in: its innermost container that holds
   any other line; a table cell's block is its row. */
function blockOf(lines, i) {
  for (const n of lines[i].chain) {
    if (!CONTAINER.has(n.tag) && n.tag !== "#root") continue;
    const b = /^t[dh]$/.test(n.tag) ? (n.parent?.tag === "tr" ? n.parent : n) : n;
    const idx = lines.map((l, k) => (inChain(l, b) ? k : -1)).filter((k) => k >= 0);
    if (idx.some((k) => k !== i) || n.tag === "#root") return { node: b, idx };
  }
  return { node: null, idx: [i] };
}
/* The nearest heading above line i inside the blocks around it, walking out. */
function headingOf(lines, i) {
  for (const n of lines[i].chain) {
    for (let j = i - 1; j >= 0; j--) if (lines[j].heading && inChain(lines[j], n)) return lines[j];
  }
  return null;
}

/* The headings a line sits under, by document order: the nearest heading
   above it, then each higher-ranked one above that (h2 over h3, h1 over h2),
   whatever wrapper each sits in (page builders put every heading in its own
   div). A short plain line that only names a staff list or an after-hours
   line ("Location Managers", "Who to call", "Nights & Weekends") counts as a
   heading of the lowest rank. A footer's headings govern only the footer. */
const rankOf = (l) => { const m = /^h([1-6])$/.exec(l.el.tag); return m ? Number(m[1]) : 7; };
const MENUISH = (n) => n.tag === "a" || /(^|[\s_-])(menu|nav|navbar|navigation|breadcrumbs?)([\s_-]|$)/i.test(`${n.cls ?? ""} ${attr(n, "id")}`);
function headLike(l) {
  if (l.heading) return rankOf(l);
  const t = plainOf(l.text);
  if (!t || /\d{3}/.test(t) || t.split(/\s+/).length > 5 || l.chain.some(MENUISH)) return 0;
  return STAFF_HEAD.test(t) || AFTER_HOURS.test(t) || /^\s*fax\b/i.test(t) ? 7.5 : 0;
}
function headsOver(lines, i) {
  const out = [];
  const foot = lines[i].chain.some(FOOTERISH);
  let rank = 99;
  for (let j = i - 1; j >= 0; j--) {
    const l = lines[j];
    const r = headLike(l);
    if (!r || l.chain.some(FOOTERISH) !== foot) continue;
    if (r < rank) { out.push(l); rank = r; }
    if (rank === 1) break;
  }
  return out;
}
/* On a multi-town site the head office's line is no yard's. */
const HEAD_OFFICE = /^(main|main office|main phone|main office phone|call|call us|headquarters|hq|corporate|corporate office|home office|general office)$/;
const HQ_WORDS = /\b(headquarters|head office|corporate office|home office|general office|\bhq\b|call us)\b/i;
const FOOTERISH = (n) => /^(footer|header|aside|nav)$/.test(n.tag) || /footer|copyright|site-?info|colophon|bottom-?bar/i.test(`${n.cls ?? ""} ${attr(n, "id")}`);
/* The heading's section holds the number: the element the heading sits in is
   one of the number's own, and nothing footer-like stands between them. */
function sectionHolds(lines, head, i) {
  const hc = head.el.parent ?? head.el;
  if (!inChain(lines[i], hc)) return false;
  for (const n of lines[i].chain) { if (n === hc) break; if (FOOTERISH(n)) return false; }
  return true;
}
/* Headings stacked with nothing between ("Dike" then "Allison", then their numbers): which is which is not said. */
function stackedOther(lines, head, towns, own) {
  const j = lines.indexOf(head);
  for (const k of [j - 1, j + 1]) {
    const l = lines[k];
    if (!l || !l.heading) continue;
    if (townsNamed(plainOf(l.text), towns).some((t) => !own.includes(t))) return true;
  }
  return false;
}
/* A number in a table cell under a row of town headings takes its column's
   heading: null when not in such a table, false when the column is not clear. */
function columnHeading(lines, i, towns) {
  const td = lines[i].chain.find((n) => n.tag === "td" || n.tag === "th");
  const tr = td?.parent?.tag === "tr" ? td.parent : null;
  const table = lines[i].chain.find((n) => n.tag === "table");
  if (!td || !tr || !table) return null;
  const rows = []; const walk = (n) => { for (const c of n.children ?? []) { if (c.tag === "tr") rows.push(c); else if (c.tag && c.tag !== "table") walk(c); } }; walk(table);
  const cellsOf = (r) => r.children.filter((c) => c.tag === "td" || c.tag === "th");
  const head = rows.find((r) => r !== tr && cellsOf(r).filter((c) => townsNamed(decode(textOf(c)), towns).length).length >= 2);
  if (!head) return null;
  const hc = cellsOf(head), rc = cellsOf(tr);
  if (hc.length !== rc.length) return false;
  return decode(textOf(hc[rc.indexOf(td)])).replace(/\s+/g, " ").trim();
}

/* The label on the number's own line, or none. */
function labelOf(lines, i, hit) {
  const t = lines[i].text;
  if (lineNumbers(t).length !== 1) return null;
  if (/\u27E6icon:(fax|print|mobile)\u27E7/.test(t)) return null;
  const inner = hit.via === "tel" && !numbersIn(hit.inner).length ? hit.inner : "";
  const rest = t.replace(/\u27E6tel:\d{10}\u27E7[^\u27E6]*\u27E6\/tel\u27E7/g, " ").replace(NUMBER, " ")
    .replace(/\u27E6icon:phone\u27E7/g, " ").replace(/\u27E6[^\u27E7]*\u27E7/g, " ¤ ");
  if (/¤/.test(rest)) return null;
  /* "Phone: N" written inside the link itself. */
  const innerRest = hit.via === "tel" && numbersIn(hit.inner).length ? hit.inner.replace(NUMBER, " ") : "";
  const raw0 = (rest + " " + innerRest);
  const raw = raw0.replace(/^[\s:|\-\u2013\u2014.,()\/\u2022\u00B7#]+|[\s:|\-\u2013\u2014.,()\/\u2022\u00B7#]+$/g, "").trim();
  const colon = /:/.test(raw0);
  if (raw) {
    if (inner && !LABELS.has(norm(inner))) return null;
    return { text: raw, norm: norm(raw), colon };
  }
  if (inner) return { text: inner.trim(), norm: norm(inner), colon: false };
  /* The cell or dt directly before. */
  const el = lines[i].el;
  if (/^(td|th|dd)$/.test(el.tag) && el.parent) {
    const sibs = el.parent.children.filter((c) => c.tag);
    const prev = sibs[sibs.indexOf(el) - 1];
    if (prev && /^(td|th|dt)$/.test(prev.tag)) {
      const p = decode(textOf(prev)).replace(/\s+/g, " ").trim();
      if (p && !numbersIn(p).length) return { text: p.replace(/[:\s]+$/, ""), norm: norm(p), colon: /:/.test(p) };
    }
  }
  return null;
}

/**
 * Every number on a page, each with the board-independent verdict: why it
 * cannot be anybody's business line, or "" when it may be.
 * Returns [{ digits, via, line, label, grain, why, fax, person, notBusiness, dept }].
 */
export function findNumbers(html, { skip = new Set(), towns = [], lines = pageLines(html) } = {}) {
  /* A list of our towns, each "Town: N" ("Scott: N", "Van Wert: N"), is each town's own line: one does not spoil the next. */
  const townList = new Set(towns.map((t) => String(t).toLowerCase()));
  const staffOver = (k) => headsOver(lines, k).some((l) => STAFF_HEAD.test(plainOf(l.text)));
  /* Numbers in a table under a row of town headings, each in its own town's column. */
  const colTown = (k) => { const c = townList.size > 1 ? columnHeading(lines, k, [...townList]) : null; return typeof c === "string" ? c.toLowerCase() : ""; };
  const townLabelled = (k) => { const ns = lineNumbers(lines[k].text); if (ns.length !== 1) return ""; const l = labelOf(lines, k, ns[0]); return l && l.colon && townList.has(l.norm) ? l.norm : ""; };
  const hits = [];
  lines.forEach((ln, i) => {
    for (const h of lineNumbers(ln.text)) {
      const label = labelOf(lines, i, h);
      const whole = blockOf(lines, i), node = whole.node;
      /* Headed sections in one block ("Dike / Office: N / Allison / Office: M"):
         the number's section runs from the heading above it to the next one. */
      const heads = whole.idx.filter((k) => lines[k].heading);
      const above = heads.filter((k) => k < i), below = heads.filter((k) => k > i);
      const lo = above.length ? Math.max(...above) : -1, hi = below.length ? Math.min(...below) : lines.length;
      /* A footer, header or aside is its own section: a line in one does not share a block with a line outside it. */
      const inFooter = (k) => lines[k].chain.some(FOOTERISH);
      const mineFooter = inFooter(i);
      const idx = (heads.length ? whole.idx.filter((k) => k >= lo && k < hi) : whole.idx).filter((k) => inFooter(k) === mineFooter);
      const around = [i - 2, i - 1, i + 1, i + 2].filter((k) => k >= 0 && k < lines.length);
      const near = [...new Set([...idx, ...around.filter((k) => (!heads.length || (k >= lo && k < hi)) && inFooter(k) === mineFooter)])].filter((k) => k !== i).sort((a, b) => a - b);
      /* A fax sign is looked for across the section edge too. */
      const faxNear = [...new Set([...idx, ...around])].filter((k) => k !== i);
      const blockText = idx.map((k) => plainOf(lines[k].text)).join("\n");
      const r = { digits: h.digits, via: h.via, line: i, label, grain: !!label && GRAIN_LABEL.test(label.norm),
        block: node, near, why: "", fax: false, person: false, notBusiness: false, dept: false };
      /* 2. Fax first. */
      const plainlyFax = (k) => {
        const t = lines[k].text, ns = lineNumbers(t);
        if (ns.length !== 1 || ns[0].digits === h.digits) return false;
        const rest = plainOf(t.replace(/\u27E6tel:\d{10}\u27E7[^\u27E6]*\u27E6\/tel\u27E7/g, " ")).replace(NUMBER, " ").replace(/[\s:|\-.,()]+/g, " ").trim();
        return /^(fax|fx|f|facsimile)?$/i.test(rest) && (/^(fax|fx|f|facsimile)$/i.test(rest) || /\u27E6icon:fax\u27E7/.test(t)) && !/\u27E6icon:(print|mobile)\u27E7/.test(t);
      };
      const faxSign = (t) => FAX_SIGN.test(plainOf(t)) || /\u27E6icon:(fax|print|mobile)\u27E7/.test(t);
      if (COMBINED.test(blockText) || faxNear.some((k) => COMBINED.test(plainOf(lines[k].text))) || COMBINED.test(plainOf(ln.text))) r.why = "a combined phone and fax label";
      else if (faxSign(ln.text)) r.why = "a fax sign on its line";
      else if (ln.chain.some((n) => /fax/i.test(`${n.cls ?? ""} ${attr(n, "id")}`) || /^\s*fax\b/i.test(attr(n, "title")))) r.why = "a fax wrapper around it";
      else if (faxNear.some((k) => faxSign(lines[k].text) && !plainlyFax(k))) r.why = "a fax sign beside it";
      else if (idx.some((k) => k !== i && lineNumbers(lines[k].text).some((x) => x.digits !== h.digits) && !plainlyFax(k)
        && !(townLabelled(i) && townLabelled(k) && townLabelled(i) !== townLabelled(k) && !staffOver(i) && !staffOver(k))
        && !(colTown(i) && colTown(k) && colTown(i) !== colTown(k)))) r.why = "a second number in its block";
      if (!r.why && headsOver(lines, i).some((l) => /\bfax\b/i.test(plainOf(l.text)))) r.why = "under a fax heading";
      if (r.why) { r.fax = true; hits.push(r); continue; }
      /* 3. A person. */
      const pc = ln.chain.find(personNode) ?? [...idx, ...near].map((k) => lines[k].chain.find(personNode)).find(Boolean);
      if (pc) r.why = "a staff, team or person element";
      else if (staffOver(i)) r.why = "under a staff or managers heading";
      else for (const k of [i, ...near]) { const p = personIn(lines[k].text, skip); if (p) { r.why = p; break; } }
      if (r.why) { r.person = true; hits.push(r); continue; }
      /* Not the business at all, or another department. */
      /* Not the business: on its own line or under its heading ("Powered by" in a footer two lines off is chrome, not a label). */
      const head = headingOf(lines, i);
      if (NOT_BUSINESS.test(plainOf(ln.text))) { r.why = "not the business's line"; r.notBusiness = true; hits.push(r); continue; }
      if ([i, ...near].some((k) => AFTER_HOURS.test(plainOf(lines[k].text))) || headsOver(lines, i).some((l) => AFTER_HOURS.test(plainOf(l.text)))) {
        r.why = "an after-hours or emergency line"; r.notBusiness = true; hits.push(r); continue; }
      const deptLine = (t) => OTHER_DEPT.test(t) && !GRAIN.test(t);
      if ((head && deptLine(plainOf(head.text))) || headsOver(lines, i).some((l) => deptLine(plainOf(l.text))) || [i, ...near].some((k) => deptLine(plainOf(lines[k].text)))) { r.why = "another department"; r.dept = true; hits.push(r); continue; }
      /* 1. The label. */
      if (!label) r.why = "no business label on its line";
      hits.push(r);
    }
  });
  return hits;
}

/* ── the choice ────────────────────────────────────────────────────────── */

/* The names a board's town goes by: its town, its location name, and the
   location name less a trailing kind of site ("Hastings Elevator"). Never
   shortened from the front: West Bend stays West Bend. */
export const townWords = (m) => {
  const t = [m?.town, m?.location].filter(Boolean).flatMap((s) => {
    const x = String(s).replace(/\s+/g, " ").trim();
    const y = x.replace(/\s+(elevator|elevators|terminal|plant|facility|yard)$/i, "").trim();
    /* Never down to a bare direction or a one-word stub of a two-word town. */
    return /^(north|south|east|west|new|old|lake|port|fort|mount|mt|saint|st)$/i.test(y) ? [x] : [x, y];
  }).filter((s) => s.length >= 3);
  return [...new Set(t)];
};
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
/* The town named as a place, not as a street ("100 Dike Road" is not Dike). */
const STREET = "(?:road|rd|street|st|avenue|ave|drive|dr|lane|ln|boulevard|blvd|highway|hwy|way|trail|parkway|pkwy|court|ct|place|pl|circle|cir)\\b";
/* Which of the site's towns a text names, longest first, so "West Bend" is not also Bend. */
const townsNamed = (text, towns) => {
  let rest = String(text ?? "");
  const found = [];
  for (const t of [...towns].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`(^|[^A-Za-z0-9]\\s*)(?<!\\d\\s)${esc(t)}(?!\\s+${STREET})(?=[^A-Za-z]|$)`, "gi");
    if (re.test(rest)) { found.push(t.toLowerCase()); rest = rest.replace(re, "$1 "); }
  }
  return found;
};
const namesTown = (text, towns) => towns.some((t) => new RegExp(`(^|[^A-Za-z0-9]\\s*)(?<!\\d\\s)${esc(t)}(?!\\s+${STREET})([^A-Za-z]|$)`, "i").test(text));

/* Does the site name the board's own company? A distinctive word of the
   operator's name must be printed on one of the pages read. An operator
   whose name is all generic words ("Farmers Cooperative Co.") passes. */
export function namesOperator(pagesText, operator) {
  const toks = distinctive(nameTokens(operator));
  if (!toks.length) return true;
  const text = String(pagesText ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, " ");
  return toks.some((t) => new RegExp(`(^| )${t}( |$)`).test(text));
}
const operatorNames = (op) => {
  const n = norm(op);
  return [n, n.replace(/\s+(inc|llc|ltd|co|corp|company|cooperative|coop)$/, "")].filter(Boolean);
};

/**
 * pages:     [{ url, html }] read from one site, in order
 * targets:   [manifest] that would take a number from it
 * siteTowns: every town any of our boards on this host is in (with phones or not)
 * readOn:    YYYY-MM-DD
 * Returns { fill: Map(id -> { phone, phoneSource }), unsure: Map(id -> why), counts }.
 */
export function decide({ pages, targets, siteTowns = null, readOn }) {
  const towns = [...new Set((siteTowns ?? targets.flatMap((m) => townWords(m))).map((t) => t.toLowerCase()))];
  const skip = new Set();
  for (const t of towns) for (const w of t.split(/\s+/)) skip.add(w);
  for (const m of targets) for (const w of norm(m.operator).split(" ")) if (w) skip.add(w);
  const read = pages.map((p) => { const lines = pageLines(p.html); return { url: p.url, lines, hits: findNumbers(p.html, { skip, towns, lines }) }; });
  const all = read.flatMap((r) => r.hits.map((h) => ({ ...h, url: r.url, lines: r.lines })));
  const pagesText = read.map((r) => r.lines.map((l) => plainOf(l.text)).join("\n")).join("\n");
  /* A number ruled out anywhere on the site as a fax, a person's or not the
     business's is ruled out everywhere. */
  const flagged = (k) => new Set(all.filter((h) => h[k]).map((h) => h.digits));
  const faxed = flagged("fax"), personal = flagged("person"), other = flagged("notBusiness"), dept = flagged("dept");
  const counts = { numbers: new Set(all.map((h) => h.digits)).size, fax: faxed.size, person: personal.size, notBusiness: other.size,
    dept: dept.size, noLabel: new Set(all.filter((h) => !h.label).map((h) => h.digits)).size, areaCode: 0, otherTown: 0, notNamed: 0 };
  const usable = all.filter((h) => !h.why && !faxed.has(h.digits) && !personal.has(h.digits) && !other.has(h.digits) && !dept.has(h.digits));
  const multi = towns.length > 1;
  const fill = new Map(), unsure = new Map(), picked = new Map(), review = new Map();
  for (const m of targets) {
    const state = String(m.state ?? "").toUpperCase();
    if (!namesOperator(pagesText, m.operator)) { counts.notNamed++; unsure.set(m.id, "the site does not name this company"); continue; }
    const own = townWords(m);
    const ownLow = own.map((t) => t.toLowerCase());
    const ops = operatorNames(m.operator);
    let cands = [];
    for (const h of usable) {
      /* 1. The label: a business word, or this town's or the company's name with a colon. */
      const L = h.label;
      const townLabel = L.colon && ownLow.includes(L.norm);
      if (!LABELS.has(L.norm) && !townLabel && !(L.colon && ops.includes(L.norm))) continue;
      if (!areaCodeFits(h.digits, state)) { counts.areaCode++; continue; }
      /* 4. The town. */
      const lines = h.lines, i = h.line;
      const head = headingOf(lines, i);
      const near = [...new Set([...h.near])];
      if (multi) {
        if (HEAD_OFFICE.test(L.norm) || [i, ...near].some((k) => HQ_WORDS.test(plainOf(lines[k].text))) || headsOver(lines, i).some((l) => HQ_WORDS.test(plainOf(l.text)))) { counts.otherTown++; continue; }
        const all = [...new Set([...towns, ...ownLow])];
        let ok = townLabel;
        if (!ok) {
          const col = columnHeading(lines, i, all);
          if (col === false) { counts.otherTown++; continue; }
          const htext = col ?? (head ? plainOf(head.text) : "");
          const named = htext ? townsNamed(htext, all) : [];
          ok = named.length > 0 && named.every((t) => ownLow.includes(t));
          if (ok && col == null && head) ok = sectionHolds(lines, head, i) && !stackedOther(lines, head, all, ownLow);
        }
        if (!ok) { counts.otherTown++; continue; }
        if (near.some((k) => otherPlaceIn(lines[k].text, ownLow, skip) && !namesTown(plainOf(lines[k].text), own))) { counts.otherTown++; continue; }
      } else {
        const where = [...near, ...(head ? [lines.indexOf(head)] : []), ...headsOver(lines, i).map((l) => lines.indexOf(l))];
        if (where.some((k) => k >= 0 && otherPlaceIn(lines[k].text, ownLow, skip))) { counts.otherTown++; continue; }
      }
      cands.push(h);
    }
    if (!cands.length) { unsure.set(m.id, multi ? "no labelled number under this town" : "no labelled business number on the site"); continue; }
    let distinct = [...new Set(cands.map((c) => c.digits))];
    if (distinct.length > 1) { const g = cands.filter((c) => c.grain); const gd = [...new Set(g.map((c) => c.digits))]; if (gd.length === 1) { cands = g; distinct = gd; } }
    if (distinct.length !== 1) { unsure.set(m.id, "more than one number and nothing to choose between them"); continue; }
    /* Cited by the exact page it was read on: one that can be published as
       is, or none (never another page of the site). */
    const citable = cands.find((c) => exactUrl(c.url, skip));
    if (!citable) { unsure.set(m.id, "the page it is printed on cannot be cited as is"); continue; }
    picked.set(m.id, citable);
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
    if (townsOf.get(c.digits).size > 1) { unsure.set(id, "the same number is printed for more than one town"); continue; }
    const d = c.digits;
    fill.set(id, {
      phone: `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`,
      phoneSource: { kind: KIND, url: exactUrl(c.url, skip), readOn, label: masked(c.label.text, { skip }).slice(0, 80) },
    });
    review.set(id, contextOf(c.lines, c.line, { keep: d, skip }));
  }
  return { fill, unsure, counts, review };
}


/* What a person checks before a number goes on main, and all that is ever
   pushed (bids is public): the number's own line and the headings over it,
   nothing around them, and only words from a fixed list. Pattern masking
   leaked (names in odd spellings, "jdoe -at- a-coop.com", "319-555-CORN"),
   so every token that is not a business, department, label or place word,
   the company's own name or one of our boards' towns, or a state, becomes
   "…" (repeats collapsed). Digits go entirely, except the filled number
   itself on its own line. Control characters go; each field is capped. */
export const SHOW_WORDS = new Set((
  "phone phones telephone tel ph main office offices grain grains elevator elevators scale house scalehouse call us contact " +
  "information info general business number numbers line lines toll free local hours open closed today daily location locations " +
  "branch branches yard terminal facility plant site mill feed feedmill agronomy agronomic energy propane fuel fuels petroleum " +
  "seed seeds chemical fertilizer agriculture agricultural ag agri farm farms farmers farmer service services center centre " +
  "department dept division headquarters corporate company co coop co-op cooperative cooperatives inc llc ltd corp association " +
  "exchange equity union elevator's market markets marketing merchandising bids bid cash prices price quotes futures " +
  "commodities commodity trading sales store shop retail parts receiving shipping dispatch accounting billing payroll credit " +
  "insurance lumber hardware tire repair trucking transportation logistics rail livestock " +
  "the of and at for in on to from with a an & our your welcome home about find visit directions map hours " +
  "north south east west n s e w ne nw se sw county city town village township state " +
  "monday tuesday wednesday thursday friday saturday sunday weekdays " +
  "corn soybeans soybean beans wheat oats milo sorghum sunflowers canola barley rye " +
  "contact-us about-us our-locations find-us grain-bids cash-bids").split(/\s+/));
const SHOW_STATES = new Set(STATE_NAMES.toLowerCase().split("|").flatMap((x) => x.split(" ")));
const CAP = 200;
export function masked(text, { keep = "", skip = new Set() } = {}) {
  let s = String(text ?? "").replace(/\p{Cc}/gu, " ");
  const KEEP = "\u2063KEEP\u2063";
  if (keep) s = s.replace(NUMBER, (m) => (digits10(m) === keep ? ` ${KEEP} ` : " "));
  const out = [];
  for (const raw of s.split(/\s+/)) {
    if (!raw) continue;
    if (raw === KEEP) { out.push(`${keep.slice(0, 3)}-${keep.slice(3, 6)}-${keep.slice(6)}`); continue; }
    if (/\d/.test(raw)) continue;
    if (!/[\p{L}\p{N}]/u.test(raw)) continue;
    const core = raw.replace(/^[^\p{L}&]+|[^\p{L}]+$/gu, "");
    const tail = /:$/.test(raw) ? ":" : "";
    const low = core.toLowerCase();
    const ok = core && !/[@\uFF20_]/.test(raw) && (SHOW_WORDS.has(low) || skip.has(low) || SHOW_STATES.has(low)
      || (core.length === 2 && core === core.toUpperCase() && STATE_ABBR.has(core)));
    out.push(ok ? core + tail : "\u2026");
  }
  const joined = out.join(" ").replace(/\u2026(?:\s*\u2026)+/g, "\u2026").replace(/\s+/g, " ").trim();
  return joined.length > CAP ? joined.slice(0, CAP - 1) + "\u2026" : joined;
}
export function contextOf(lines, i, { keep = "", skip = new Set() } = {}) {
  const show = (l) => masked(plainOf(l.text), { keep, skip });
  return { line: show(lines[i]), headings: headsOver(lines, i).reverse().map((l) => masked(plainOf(l.text), { skip })) };
}

/* A page's address as it may be published: scheme, host and path only, the
   path cut back to its last segment that is a generic slug ("contact",
   "about-us", "locations", the company's own name or a town of ours). */
export function safeUrl(url, skip = new Set()) {
  let u;
  try { u = new URL(String(url ?? "")); } catch { return ""; }
  if (!/^https?:$/.test(u.protocol)) return "";
  const keep = [];
  for (const seg of u.pathname.split("/").filter(Boolean)) {
    let x;
    try { x = decodeURIComponent(seg).toLowerCase(); } catch { break; }
    x = x.replace(/\.(html?|php|aspx?|cfm|jsp)$/, "");
    const words = x.split(/[-_]+/);
    if (!/^[a-z]+(?:[-_][a-z]+)*$/.test(x) || !words.every((w) => SHOW_WORDS.has(w) || skip.has(w) || SHOW_STATES.has(w))) break;
    keep.push(seg.replace(/\.(html?|php|aspx?|cfm|jsp)$/i, (e) => e));
  }
  return `${u.protocol}//${u.host.toLowerCase()}/${keep.join("/")}${keep.length && u.pathname.endsWith("/") ? "/" : ""}`;
}
/* A link to one person's page: any segment holding staff, team, people, bio,
   profile, employee, directory, member or leadership ("/our-staff/",
   "/meet-the-team/", "/staff-directory/") with a further segment after it. */
export const PERSON_PATH = /\/[^/?#]*(staff|team|people|bio|profile|employee|directory|member|leadership)[^/?#]*\/[^/?#]+/i;
const PERSONISH = /staff|team|people|bio|profile|employee|directory|member|leadership|agent|rep\b/i;

/* The exact page a number was read on, as it may be published, or "" when it
   cannot be: scheme, host, the whole path, and only numeric query values
   ("?id=12366", "?show=11&mid=3"). Every path segment must be a page-style
   slug: a business or place word, our company's or towns' names, a CMS word
   (pages, custom, index, contactus...), or one of those ending in an id. A
   fragment and tracking parameters go; any other non-numeric parameter, or a
   person-like segment, means the page is not cited (the number stays blank). */
const PAGE_WORDS = new Set(("contactus aboutus contacts pages page custom index default home main content site sites en us our info " +
  "node post posts article articles view display show cms public web www get touch reach hours news").split(" "));
const TRACKING = /^(utm_[a-z]+|fbclid|gclid|msclkid|mc_[a-z]+|ref|source|_ga|_gl|hsctatab|amp)$/i;
export function exactUrl(url, skip = new Set()) {
  let u;
  try { u = new URL(String(url ?? "")); } catch { return ""; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return "";
  const segs = u.pathname.split("/").filter(Boolean);
  for (const seg of segs) {
    let x;
    try { x = decodeURIComponent(seg).toLowerCase(); } catch { return ""; }
    x = x.replace(/\.(html?|php\d?|aspx?|cfm|jsp|shtml)$/, "");
    if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(x) || PERSONISH.test(x)) return "";
    const words = x.split(/[-_]+/);
    const ok = (w) => SHOW_WORDS.has(w) || PAGE_WORDS.has(w) || skip.has(w) || SHOW_STATES.has(w);
    if (!words.every((w, k) => ok(w) || (/^\d+$/.test(w) && (k === words.length - 1 || words.length === 1)))) return "";
  }
  const q = [];
  for (const [k, v] of u.searchParams) {
    if (TRACKING.test(k)) continue;
    if (!/^[a-z][a-z_]{0,15}$/i.test(k) || !/^\d{1,12}$/.test(v)) return "";
    q.push(`${k}=${v}`);
  }
  return `${u.protocol}//${u.host.toLowerCase()}${u.pathname}${q.length ? "?" + q.join("&") : ""}`;
}

/* ── the provenance check (the roster guard's side) ─────────────────────── */

/**
 * A manifest's phone that says it came from the elevator's own site, and the
 * run that read it says so too: the url is on the manifest's own website's
 * host, the site was read that day, and the run filled this very board with
 * this very number (the record keeps a hash of it). A claim the record does
 * not back is no source at all.
 */
export function ownSiteSourced(m, ledger) {
  const s = m?.phoneSource;
  if (!s || typeof s !== "object" || s.kind !== KIND || !digits10(m.phone)) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s.readOn ?? ""))) return false;
  const host = siteHost(m.website);
  if (!host || siteHost(s.url) !== host || notOwnSite(s.url)) return false;
  for (const h of Object.values(ledger?.hosts ?? {})) {
    if (!h || h.status !== "read" || h.on !== s.readOn) continue;
    if (h.host && h.host !== host) continue;
    const filled = h.filled;
    if (filled && typeof filled === "object" && !Array.isArray(filled) && filled[m.id] === numberHash(m.phone)) return true;
  }
  return false;
}
