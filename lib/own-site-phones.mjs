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
export function targets({ manifests, merged, ledger = {}, restricted = new Map() }) {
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
    if (before && before.status !== "unreachable" && !(before.status === "read" && before.committed === false)) { counts.askedBefore++; continue; }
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
    if (/\.(pdf|jpe?g|png|gif|docx?|xlsx?|zip)$/i.test(u.pathname) || isLoginPage(u.href)) continue;
    u.hash = "";
    const text = decode(m[4].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    links.push({ url: u.href, text, path: u.pathname });
  }
  const pick = (re) => links.find((l) => re.test(l.text) || re.test(l.path))?.url;
  const contact = pick(/contact/i) ?? (scope ? null : origin + "/contact");
  const about = pick(/locations?\b/i) ?? pick(/about/i) ?? (scope ? null : origin + "/about");
  return [...new Set([contact, about].filter(Boolean))];
}

/* ── the numbers on a page ─────────────────────────────────────────────── */

/* A phone number as printed in text (the same shape lib/phone-column.mjs scrubs). */
const NUMBER = /(?<![\d.])(?:\+?1[-. ]?)?\(?([2-9]\d{2})\)?[-. ]?([2-9]\d{2})[-. ]?(\d{4})(?![\d.])/g;

/* An element whose class or itemprop says it holds a person: a staff card's
   name, an employee gallery, a team list. A class that names a company,
   business, store or location is not one. */
const PERSON_CLASS = /(?:^|[\s_-])(employees?|staff|person|people|team|team-?members?|our-?team|members?|bio|bios|profile|leadership|directory-?entry|vcard-?name)(?:$|[\s_-])|(?:__|-)name(?:$|[\s_-])/i;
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
/* Words that make a line somebody's own. */
const PERSON_WORDS = /\b(cell|cellular|mobile|direct line|direct|personal|home|text me|after hours|manager|mgr|merchandiser|president|owner|superintendent|agronomist|specialist|coordinator|director|representative|rep|ceo|cfo|coo|gm|supervisor|accountant|bookkeeper|secretary|contact person|grain sales|sales rep|buyer)\b/i;
/* Words a business's own label is made of: a line of only capitalised words
   with none of these reads as a person's name ("Duane Miller:"). */
const BUSINESS_VOCAB = /\b(call|us|our|main|office|offices|phone|phones|telephone|tel|grain|grains|elevator|elevators|scale|toll|free|local|fax|contact|contacts|sales|desk|line|lines|number|numbers|location|locations|store|shop|yard|co|coop|co-op|cooperative|inc|llc|company|corp|farmers|farm|farms|ag|agri|services?|bids?|cash|market|marketing|merchandising|center|centre|plant|terminal|department|dept|general|information|info|headquarters|hq|corporate|branch|division|hours|today|now|toll-free|customer|accounts?|billing|dispatch|receiving|shipping|feed|agronomy|energy|propane|fuel|seed|mill|exchange|equity|union|association|commodities|trading|terminal)\b/i;
const NAMEISH = /^(?:(?:Mr|Mrs|Ms|Dr)\.?\s+)?[A-Z][a-z]+\.?(?:\s+[A-Z]\.?)?\s+[A-Z][a-zA-Z'-]+(?:\s*,\s*[A-Za-z][A-Za-z &/]{0,40})?\s*[:\-]?$/;
export const looksLikePerson = (line) => {
  const s = String(line ?? "").replace(/[;|()]/g, " ").replace(/\s+/g, " ").trim();
  /* Any capitalised pair where the first word is a common given name. */
  for (const x of s.matchAll(/\b([A-Z][a-z]+)\.?\s+(?:[A-Z]\.?\s+)?[A-Z][a-zA-Z'-]+\b/g)) if (GIVEN.has(x[1].toLowerCase())) return true;
  /* A label that is only a name ("Duane Miller:", "Duane Schmidt, Grain Sales"). */
  const head = s.split(",")[0];
  if (NAMEISH.test(s) && !BUSINESS_VOCAB.test(head) && !/,\s*[A-Z]{2}\s*[:\-]?$/.test(s)) return true;
  /* "Call Dave", "Ask for Dave", "Contact Dave". */
  const c = /\b(?:[Cc]all|[Aa]sk for|[Cc]ontact|[Tt]ext)\s+([A-Z][a-z]+)\b/.exec(s);
  if (c && !BUSINESS_VOCAB.test(c[1]) && !/^(The|Today|Ahead|Anytime|Toll|For|Before|With|To|Us|Our|Me|Them)$/.test(c[1])) return true;
  return false;
};

export const FAX = /\bfax\b|\bfx\b|\bfacsimile\b|\bf\s*[:#.]\s*$/i;
const FAX_WORD = /\bfax\b|\bfx\b|\bfacsimile\b/i;
const FAX_AFTER = /^[\s()[\]\-,:|.]*(fax|fx|f\b|facsimile)/i;
const PERSON_AFTER = /^[\s()[\]\-,:|.]*(cell|c\b|mobile|m\b|direct|ext\.? ?\d+ ?\(?direct)/i;
const PHONE_FAX = /\b(phone|ph|tel|telephone|office)\s*[\/&,|]\s*(fax|fx)\b|\b(fax|fx)\s*[\/&,|]\s*(phone|ph|tel|telephone)\b/i;
export const GRAIN = /\b(grain|elevators?|scale|scale house|bids?|merchandising|origination|commodit\w*|grain marketing)\b/i;
export const OFFICE = /\b(office|main|phone|call|call us|tel|telephone|ph|p|toll)\b/i;
export const OTHER_DEPT = /\b(agronomy|agronomist|feed|feed mill|fuel|fuels|propane|energy|petroleum|insurance|c-?store|convenience|hardware|lumber|seed|tire|shop|service center|parts|lawn|garden|pet|retail store|accounting|payroll|human resources|hr|credit|careers|lp gas|gas|oil|refined fuels|crop insurance|grocery|trucking|transportation|logistics|freight|rail|livestock|repair|car wash|bakery|deli)\b/i;
/* Lines that are not the business at all. */
const NOT_BUSINESS = /\b(website by|web ?site design|web design\w*|designed by|developed by|site by|powered by|hosted by|hosting|marketing agency|hotline|helpline|crisis|suicide|tip line|ethics|whistle\w*|fraud|poison|call 811|811 before|dig safe|one call|emergency|after hours|report (a|an)|do not call|support|tech support|technical|webmaster|help ?desk|agsites|site admin\w*|it department)\b|\b(911|988|811)\b/i;

/* A table with a Fax (or Cell) column: each cell in that column is labelled,
   so a number in it reads as what the header says it is. */
function labelColumns(html) {
  return html.replace(/<table\b[\s\S]*?<\/table\s*>/gi, (table) => {
    const rows = table.split(/(?=<tr\b)/i);
    let cols = null;
    return rows.map((row) => {
      const cells = row.split(/(?=<t[hd]\b)/i);
      const text = cells.map((c) => c.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
      if (!cols && text.some((t) => /^(fax|fx|cell|mobile)\b/i.test(t)) && !text.some((t) => NUMBER_ONE.test(t))) {
        cols = text.map((t) => (/^(fax|fx)\b/i.test(t) ? "Fax: " : /^(cell|mobile)\b/i.test(t) ? "Mobile: " : ""));
        return row;
      }
      if (!cols) return row;
      return cells.map((c, i) => (cols[i] ? c.replace(/^(<t[hd]\b[^>]*>)/i, `$1${cols[i]}`) : c)).join("");
    }).join("");
  });
}
const NUMBER_ONE = /(?<![\d.])(?:\+?1[-. ]?)?\(?([2-9]\d{2})\)?[-. ]?([2-9]\d{2})[-. ]?(\d{4})(?![\d.])/;

/**
 * The page as lines of text, with each tel: link kept as a marker, each
 * person-holding element and each heading or list item marked, and icons
 * turned into the word they stand for, so a number can be read with the words
 * printed beside it. Menus are left out: a town named in a menu is no claim.
 */
export function pageLines(html) {
  let h = String(html ?? "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg|head|nav|select)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(ul|ol|div)\b[^>]*\b(role\s*=\s*["']?(navigation|menu)|class\s*=\s*["'][^"']*\b(menu|nav|navbar|navigation|dropdown)\b)[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  /* An icon says what the number beside it is (Font Awesome and the like). */
  h = h.replace(/<(i|span|em|img)\b([^>]*)>/gi, (all, tag, attrs) => {
    const v = /\b(class|alt|title|aria-label)\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs);
    const c = v ? (v[3] ?? v[4] ?? "") : "";
    if (/\bfa-fax\b|\bicon-fax\b|(^|[\s_-])fax($|[\s_-])/i.test(c)) return `${all} Fax: `;
    if (/\bfa-mobile|\bfa-cell|\bicon-mobile|(^|[\s_-])(mobile|cell)($|[\s_-])/i.test(c)) return `${all} Mobile: `;
    return all;
  });
  h = labelColumns(h);
  h = h.replace(/<a\b[^>]*\bhref\s*=\s*("tel:([^"]*)"|'tel:([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi, (all, q, a, b, inner) => {
    const d = digits10(decode(a ?? b ?? ""));
    const text = decode(String(inner).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    return d ? ` \u27E6tel:${d}\u27E7 ${text.replace(/[\u27E6\u27E7]/g, "")} \u27E6/tel\u27E7 ` : " ";
  });
  /* A person-holding element, a heading or a list item: a marker before its text. */
  h = h.replace(/<([a-z][a-z0-9]*)\b([^>]*)>/gi, (all, tag, attrs) => {
    const cls = /\bclass\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const v = cls ? (cls[2] ?? cls[3] ?? cls[4] ?? "") : "";
    const ip = /\bitemprop\s*=\s*["']?(name|givenName|familyName|employee|founder)\b/i.test(attrs) && !/Organization|LocalBusiness/i.test(attrs);
    const person = ip || (v && PERSON_CLASS.test(" " + v + " ") && !NOT_PERSON_CLASS.test(v));
    const block = /^(p|div|li|tr|td|th|br|h[1-6]|section|article|address|dd|dt|ul|ol|table|footer|header|aside)$/i.test(tag);
    const head = /^(h[1-6]|li|dt|th|strong|b)$/i.test(tag) ? " \u27E6h\u27E7 " : "";
    return (block ? "\n" : " ") + (person ? " \u27E6person\u27E7 " : "") + head;
  });
  h = h.replace(/<\/(p|div|li|tr|td|th|h[1-6]|section|article|address|dd|dt|ul|ol|table|footer|header|aside)\s*>/gi, "\n");
  h = h.replace(/<[^>]+>/g, " ");
  return decode(h).split(/\n/).map((l) => l.replace(/[ \t\r\f\v]+/g, " ").trim())
    .filter((l) => l && l.replace(/\u27E6[^\u27E7]*\u27E7/g, "").trim());
}

const words = (s) => String(s ?? "").replace(/\u27E6[^\u27E7]*\u27E7/g, " ").replace(NUMBER, " ").replace(/\s+/g, " ").trim();

/* "Town, ST" as an address prints it. */
const TOWN_STATE = /\b([A-Z][A-Za-z.'-]+(?:[ \t]+[A-Z][A-Za-z.'-]+){0,2}),[ \t]*([A-Z]{2})\b/g;
export const townsIn = (text) => [...String(text ?? "").matchAll(TOWN_STATE)]
  .filter((m) => STATE_AREA_CODES[m[2]]).map((m) => m[1].replace(/\s+/g, " ").trim());

/* A heading or list item that reads as a place: one to three capitalised
   words, no digits, none of a business's own words, not a department, not a
   person. "Parkersburg" is one; "Grain", "Contact Us", "Agronomy" are not. */
export const placeHeadings = (lines) => lines
  .filter((l) => /\u27E6h\u27E7/.test(l))
  .map((l) => words(l).replace(/[:.]$/, "").replace(/,\s*[A-Z]{2}$/, "").trim())
  .filter((w) => /^[A-Z][A-Za-z.'-]+(?: [A-Z][A-Za-z.'-]+){0,2}$/.test(w) && w.length <= 30 && !BUSINESS_VOCAB.test(w)
    && !OTHER_DEPT.test(w) && !GRAIN.test(w) && !FAX_WORD.test(w) && !PERSON_WORDS.test(w)
    && !/^(Home|About|Welcome|Hours|Directions|Details|Map|Email|Address|Locations?|News|Contact|Menu|More|Staff|Team|Our Team|Employees|Board|Directors|History|Careers|Links|Resources|Weather|Markets?|Futures|Specials?|Products?|Search|Login|Account|Overview|Mission|Visit|Hours Of Operation)$/i.test(w));

/**
 * Every phone number on a page, each with what was printed beside it.
 * Returns [{ digits, via, label, context, after, heads, fax, person, dept, grain, office, notBusiness, line }].
 * A number written both as a tel: link and as its visible text is one hit.
 */
export function findNumbers(html, { towns = [] } = {}) {
  const lines = pageLines(html);
  /* A line that is only one of our own towns ("Mount Pleasant", "Lake Mills, IA") is a place, not a person. */
  const townSet = new Set([...towns].map((t) => String(t).toLowerCase()));
  const isTown = (l) => townSet.has(String(l ?? "").replace(/[:.]$/, "").replace(/,\s*[A-Z]{2}(\s+\d{5}(-\d{4})?)?$/, "").trim().toLowerCase());
  const personLine = (l) => !isTown(l) && looksLikePerson(l);
  const hits = [];
  let lastCut = -1;   // the last line that printed a number
  lines.forEach((line, i) => {
    const found = [];
    for (const m of line.matchAll(/\u27E6tel:(\d{10})\u27E7([^\u27E6]*)\u27E6\/tel\u27E7/g)) {
      found.push({ digits: m[1], at: m.index, end: m.index + m[0].length, via: "tel", inner: m[2] });
    }
    const textOnly = line.replace(/\u27E6tel:\d{10}\u27E7[^\u27E6]*\u27E6\/tel\u27E7|\u27E6[^\u27E7]*\u27E7/g, (s) => " ".repeat(s.length));
    for (const m of textOnly.matchAll(NUMBER)) found.push({ digits: m[1] + m[2] + m[3], at: m.index, end: m.index + m[0].length, via: "text", inner: "" });
    found.sort((a, b) => a.at - b.at);
    /* "Phone / Fax: N / N": which is which is not said; both are withheld. */
    const combo = found.length > 1 && PHONE_FAX.test(words(line));
    let from = 0;
    found.forEach((f, k) => {
      const before = line.slice(from, f.at);
      const own = words(before);
      const upLines = lines.slice(Math.max(lastCut + 1, i - 4), i);
      const above = upLines.length ? words(upLines[upLines.length - 1]) : "";
      const below = words(lines[i + 1] ?? "");
      const label = (own || above).slice(-80).trim();
      const nextAt = found[k + 1]?.at ?? line.length;
      const afterRaw = line.slice(f.end, nextAt);
      const after = words(afterRaw);
      const inner = words(f.inner);
      const context = upLines.concat(before).join("\n");
      const near = upLines.slice(-3).concat(before);
      const nearWords = near.map(words);
      /* Fax first: on the number's own label, in the link text, just after it,
         on a combined Phone/Fax label, or on a line above with nothing between. */
      const fax = combo || FAX.test(own.slice(-24)) || FAX_WORD.test(own) || FAX_WORD.test(inner)
        || FAX_AFTER.test(after) || FAX_AFTER.test(afterRaw.replace(NUMBER, ""))
        || (!own || OFFICE.test(own)) && upLines.slice(-2).some((l) => FAX_WORD.test(words(l)));
      const person = /\u27E6person\u27E7/.test(near.join("\n") + afterRaw) || PERSON_WORDS.test(label) || PERSON_WORDS.test(inner)
        || PERSON_AFTER.test(after) || PERSON_WORDS.test(after.slice(0, 40))
        || nearWords.some((l) => personLine(l)) || personLine(own) || looksLikePerson(inner)
        || personLine(after.slice(0, 60)) || personLine(below);
      const notBusiness = NOT_BUSINESS.test(`${label} ${inner} ${after.slice(0, 60)} ${nearWords.join(" ")}`);
      const grain = GRAIN.test(label) || GRAIN.test(inner);
      /* The heading the number sits under: walking up through the block, the
         first line that names a department or grain decides ("Agronomy |
         Feed | Grain" names grain, so it is the grain office's). */
      let heading = false;
      for (const l of [own, ...upLines.slice().reverse().map(words)]) {
        const g = GRAIN.test(l), o = OTHER_DEPT.test(l);
        if (g || o) { heading = o && !g; break; }
      }
      const dept = (!grain && (OTHER_DEPT.test(label) || OTHER_DEPT.test(inner))) || (!grain && heading);
      const office = OFFICE.test(label) || OFFICE.test(inner) || (f.via === "tel" && !label);
      hits.push({ digits: f.digits, via: f.via, label: (label || inner).slice(-80).trim(), context, after,
        heads: placeHeadings(upLines), fax, person, dept, grain, office, notBusiness, line: i });
      from = f.end;
    });
    if (found.length) lastCut = i;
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
const namesTown = (text, towns) => towns.some((t) => new RegExp(`(^|[^A-Za-z0-9]\\s*)(?<!\\d\\s)${esc(t)}(?!\\s+${STREET})([^A-Za-z]|$)`, "i").test(text));
/* "Serving Lamoni and the area" says where the customers are, not where the yard is. */
const stripServing = (text) => String(text ?? "").split("\n").filter((l) => !/\bserv(ing|es|e)\b/i.test(l)).join("\n");

/* Does the site name the board's own company? A distinctive word of the
   operator's name must be printed on one of the pages read. An operator
   whose name is all generic words ("Farmers Cooperative Co.") passes. */
export function namesOperator(pagesText, operator) {
  const toks = distinctive(nameTokens(operator));
  if (!toks.length) return true;
  const text = String(pagesText ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, " ");
  return toks.some((t) => new RegExp(`(^| )${t}( |$)`).test(text));
}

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
 * pages:     [{ url, html }] read from one site, in order
 * targets:   [manifest] that would take a number from it
 * siteTowns: every town any of our boards on this host is in (with phones or not)
 * readOn:    YYYY-MM-DD
 * Returns { fill: Map(id -> { phone, phoneSource }), unsure: Map(id -> why), counts }.
 */
export function decide({ pages, targets, siteTowns = null, readOn }) {
  const all = [];
  const towns = new Set((siteTowns ?? targets.flatMap((m) => townWords(m))).map((t) => t.toLowerCase()));
  for (const p of pages) for (const h of findNumbers(p.html, { towns })) all.push({ ...h, url: p.url });
  const pagesText = pages.map((p) => pageLines(p.html).join("\n")).join("\n");
  const flagged = (k) => new Set(all.filter((h) => h[k]).map((h) => h.digits));
  const faxed = flagged("fax"), personal = flagged("person"), other = flagged("notBusiness");
  const counts = { numbers: new Set(all.map((h) => h.digits)).size, fax: faxed.size, person: personal.size,
    notBusiness: other.size, dept: 0, areaCode: 0, otherTown: 0, notNamed: 0 };
  const usable = all.filter((h) => !faxed.has(h.digits) && !personal.has(h.digits) && !other.has(h.digits));
  const oneTown = towns.size <= 1;
  const fill = new Map(), unsure = new Map(), picked = new Map();
  for (const m of targets) {
    const state = String(m.state ?? "").toUpperCase();
    if (!namesOperator(pagesText, m.operator)) { counts.notNamed++; unsure.set(m.id, "the site does not name this company"); continue; }
    const mine = townWords(m).map((t) => t.toLowerCase());
    let cands = usable.filter((h) => !h.dept);
    counts.dept += usable.length - cands.length;
    const fits = cands.filter((h) => areaCodeFits(h.digits, state));
    counts.areaCode += cands.length - fits.length;
    /* A number printed under another town's address is that town's. */
    const here = fits.filter((h) => !townsIn(stripServing(h.context)).some((t) => !mine.some((x) => x === t.toLowerCase() || x.startsWith(t.toLowerCase() + " ") || t.toLowerCase().startsWith(x + " "))));
    /* Under a heading or list item that names a place: only if that place is this town (and no other place is listed with it). */
    const opWords = new Set(nameTokens(m.operator).map((w) => w.toLowerCase()));
    const underMine = here.filter((h) => {
      const heads = h.heads.filter((w) => !w.split(" ").every((x) => opWords.has(x.toLowerCase())));
      return heads.every((w) => mine.includes(w.toLowerCase()));
    });
    counts.otherTown += fits.length - underMine.length;
    cands = underMine;
    if (!oneTown) cands = cands.filter((h) => namesTown(stripServing(h.context), townWords(m)));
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
    if (townsOf.get(c.digits).size > 1) { unsure.set(id, "the same number is printed for more than one town"); continue; }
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
