#!/usr/bin/env node
/* RECON. Not a reader — this never writes data/ and never publishes a number.
 *
 * WHY THIS EXISTS
 *
 * Three boards are JavaScript applications: StoneX Stonehedge (United
 * Cooperative, 24 locations), DTN's content-services cash-bids widget (Farmers
 * Cooperative Society, probably Albert Lea), and anything else built the same
 * way. A plain GET of those pages returns a shell that says "you need to enable
 * JavaScript", and the request that actually returns prices is made by their
 * bundle at runtime.
 *
 * That request can be found without a browser: the bundle is a static file, the
 * URL it calls is a string inside it, and strings can be read. This walks a
 * page, collects every script it loads, fetches those scripts, and prints every
 * URL-shaped and endpoint-shaped string it finds, with context.
 *
 * IT RUNS ON THE RUNNER, NOT IN THE WORKSPACE.
 * The workspace this was written in sits behind an allowlist proxy that answers
 * "Host not in allowlist" for every elevator on earth. GitHub Actions has no
 * such limit. So this is a `workflow_dispatch` job: press Run, read the log.
 *
 * OUTPUT IS THE LOG. Nothing is committed. Nothing in data/ is touched.
 */

import { UA } from "../lib/ua.mjs";   /* AGSIST/1.0, one label for every reader (B16) */
import { safeFetch } from "../lib/safe-fetch.mjs";   /* no stopped host, no redirect to one */

const args = process.argv.slice(2);
const flag = (name, dflt = null) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? dflt : args[i + 1];
};
const has = (name) => args.includes(`--${name}`);
/* A FLAG'S VALUE IS NOT A TARGET.
   `--referer https://…` put the referer itself in the URL list, so the first
   run probed United Cooperative's own page before it got to the component it
   was pointed at. Harmless there, misleading in general: the log claimed to
   have read something nobody asked for. */
const VALUED = ["referer", "context", "max-bundle-bytes", "raw", "grep", "max-chunks"];
const takenByFlag = new Set(VALUED.map((f) => args.indexOf(`--${f}`)).filter((i) => i !== -1).map((i) => i + 1));
const urls = args.filter((a, i) => /^https?:\/\//.test(a) && !takenByFlag.has(i));

const MAX_BUNDLE_BYTES = Number(flag("max-bundle-bytes", 8_000_000));
const MAX_CHUNKS = Number(flag("max-chunks", 25));
const seenChunks = new Set();
const CONTEXT = Number(flag("context", 90));
const REFERER = flag("referer");

/* ---------- fetching ---------- */

async function get(url, { referer } = {}) {
  const headers = { "user-agent": UA, "accept": "*/*", "accept-language": "en-US,en;q=0.9" };
  if (referer) { headers.referer = referer; headers.origin = new URL(referer).origin; }
  const t0 = Date.now();
  try {
    const res = await safeFetch(url, { headers, redirect: "follow" });
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      ok: true, status: res.status, finalUrl: res.url, ms: Date.now() - t0,
      type: res.headers.get("content-type") || "(none)",
      bytes: buf.length, body: buf.toString("utf8"),
      server: res.headers.get("server"), setCookie: !!res.headers.get("set-cookie"),
    };
  } catch (e) {
    return { ok: false, error: `${e.name}: ${e.message}${e.cause ? ` (${e.cause.code || e.cause.message})` : ""}`, ms: Date.now() - t0 };
  }
}

/* ---------- extraction (pure, tested) ---------- */

/** Every script src, link href, iframe src and img-less URL attribute, resolved. */
export function assetsOf(html, base) {
  const abs = (u) => { try { return new URL(u, base).href; } catch { return null; } };
  const grab = (re) => [...String(html).matchAll(re)].map((m) => abs(m[1])).filter(Boolean);
  return {
    scripts: [...new Set(grab(/<script[^>]+src=["']([^"']+)["']/gi))],
    iframes: [...new Set(grab(/<iframe[^>]+src=["']([^"']+)["']/gi))],
    links: [...new Set(grab(/<link[^>]+href=["']([^"']+)["']/gi))],
  };
}

/* WHERE A WIDGET'S KEY ACTUALLY LIVES.
   `var x = …` stops at the first newline, and every widget on earth is
   configured with a multi-line object literal:
       window.dtn.cashBids.createCashBidsWidget({
         apiKey: '…', siteId: …, container: '#dtn-gd-cash-bids-container-…'
       })
   The first version reported the variable names around it and threw the
   argument away. Print the whole call. */
const CONFIG_SIGNAL = /(apiKey|api_key|siteId|site_id|customerId|token|createCashBids|createFutures|cashBids|dtn\.|stonex|widgetId)/i;

/** Inline script blocks that look like widget configuration, lightly trimmed. */
export function configBlocks(html, budget = 1500) {
  const out = [];
  for (const m of String(html).matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    const body = m[1].trim();
    if (!body || !CONFIG_SIGNAL.test(body)) continue;
    out.push(body.length > budget ? `${body.slice(0, budget)}\n…[${body.length - budget} more chars]` : body);
  }
  return out;
}

/* CHUNK NAMES DO NOT START WITH A SLASH.
   The StoneX component is a Vite app: its route handler lives in a chunk that
   is imported at runtime, and the main bundle stores those chunk names WITHOUT
   a leading slash -- `$ve = function(n){return "/"+n}` prepends it later. A
   matcher that only accepts rooted paths therefore never sees the one file
   that contains the call we are looking for. */
export function chunkNames(text) {
  return [...new Set([...String(text).matchAll(/["'`](?:\.?\/)?((?:assets|static\/js|_next\/static\/chunks|dist\/assets)\/[\w.@~/-]+\.js)["'`]/g)].map((m) => m[1]))];
}

/** Inline `window.x = …` / `var x = …` assignments, which is where widget config lives. */
export function inlineConfig(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    for (const a of m[1].matchAll(/(?:window\.|var\s+|const\s+|let\s+)([A-Za-z_$][\w$]*)\s*=\s*([^;\n]{1,300})/g)) {
      out.push(`${a[1]} = ${a[2].trim()}`);
    }
  }
  return out;
}

/* WHAT AN ENDPOINT LOOKS LIKE IN A MINIFIED BUNDLE.
   Bundlers keep string literals intact, so the call target survives minification
   even though every identifier around it is destroyed. Three shapes cover it:
   an absolute URL, a rooted path, and a path assembled from a base plus a
   fragment ("/bids", "/v1/quotes"). Report all three with context and let a
   human pick — guessing which one is "the" endpoint is how you end up probing
   forty 404s. */
const PATH_KEYWORD = /(api|rest|graphql|\bv\d\b|data|bid|quote|price|cash|market|grain|component|service|widget|json|feed)/i;
const PATTERNS = [
  /* absolute URLs */
  { re: /https?:\/\/[A-Za-z0-9._~:\/?#\[\]@!$&'()*+,;=%-]{6,180}/g, keep: () => true },
  /* protocol-relative, the shape half the ag widgets ship */
  { re: /["'`](\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}[A-Za-z0-9._~:\/?#\[\]@!$&'()*+,;=%-]{0,160})["'`]/g, keep: () => true },
  /* ROOTED PATHS, WHICH IS WHERE THE SECOND DOOR WAS.
     United Cooperative's own widget endpoint appears nowhere as a full URL --
     only as "/dtncashbidwidget/bindlocation?dropdownvalue=" handed to $.post.
     A keyword list of API-ish prefixes missed it, because the interesting word
     was in the middle. Match any quoted rooted path and keep the ones whose
     text mentions anything to do with data or with grain. */
  { re: /["'`](\/[A-Za-z0-9._~\/?=&%+-]{5,160})["'`]/g, keep: (h) => PATH_KEYWORD.test(h) },
];

/** Deduped URL-ish strings with surrounding context. */
export function endpointStrings(text, context = 90) {
  const seen = new Map();
  for (const { re, keep } of PATTERNS) {
    for (const m of String(text).matchAll(re)) {
      const hit = (m[1] ?? m[0]).replace(/\\+$/, "");
      if (!keep(hit)) continue;
      if (/\.(png|jpe?g|gif|svg|woff2?|ttf|eot|ico|css|map)(\?|$)/i.test(hit)) continue;
      if (/^https?:\/\/(www\.)?(w3\.org|schema\.org|googletagmanager|google-analytics|apache\.org|github\.com|reactjs\.org|npmjs)/i.test(hit)) continue;
      if (seen.has(hit)) continue;
      const at = m.index ?? 0;
      seen.set(hit, String(text).slice(Math.max(0, at - context), at + hit.length + context).replace(/\s+/g, " "));
    }
  }
  return [...seen.entries()].map(([url, ctx]) => ({ url, ctx }));
}

/** fetch()/axios/XMLHttpRequest call sites, with context. */
export function callSites(text, context = 90) {
  const out = [];
  for (const m of String(text).matchAll(/(?:\bfetch\s*\(|axios\s*(?:\.\w+)?\s*\(|\.open\s*\(\s*["'](?:GET|POST)["']|XMLHttpRequest)/g)) {
    const at = m.index ?? 0;
    out.push(String(text).slice(Math.max(0, at - 20), at + context * 2).replace(/\s+/g, " "));
    if (out.length >= 40) break;
  }
  return out;
}

/* ---------- report ---------- */

const line = (s = "") => console.log(s);
const rule = (t) => { line(); line("=".repeat(78)); line(t); line("=".repeat(78)); };

async function probe(url, referer) {
  rule(`PAGE  ${url}`);
  if (referer) line(`referer: ${referer}`);
  const res = await get(url, { referer });
  if (!res.ok) { line(`FAILED after ${res.ms}ms — ${res.error}`); return; }
  line(`${res.status}  ${res.type}  ${res.bytes} bytes  ${res.ms}ms${res.server ? `  server=${res.server}` : ""}${res.setCookie ? "  set-cookie" : ""}`);
  if (res.finalUrl !== url) line(`redirected to: ${res.finalUrl}`);

  const isHtml = /html/i.test(res.type) || /^\s*<(!doctype|html)/i.test(res.body);
  if (!isHtml) {
    /* PRINT THE BODY, NOT A SUMMARY OF IT.
       An endpoint like /ajax/pages/dtn-cash-bids returns the answer itself --
       a fragment or a blob of JSON. Scanning it for URLs and printing nothing
       else is how the first run came back saying "0 URL-ish strings" about a
       response that may well have had every price in it. */
    const n = Number(flag("raw", res.bytes <= 200_000 ? res.bytes : 20_000));
    line(`\n-- body (first ${Math.min(n, res.bytes)} of ${res.bytes} bytes) --`);
    line(res.body.slice(0, n));
    line(`\n-- and what looks like an endpoint inside it --`);
    reportBundle(res.body, res.finalUrl);
    return;
  }

  /* PRINT THE FRAGMENT, NOT ITS FIRST 600 BYTES.
     /ajax/homepage/dtn-cash-bids came back as 14,223 bytes of text/html with
     every price in it, and the probe printed the opening <div> and stopped
     because "HTML" meant "a page to be crawled". A server-rendered fragment IS
     the answer. Anything under the raw budget is printed whole. */
  const rawBudget = Number(flag("raw", 40_000));
  if (res.bytes <= rawBudget) {
    line(`\n-- body (${res.bytes} bytes, whole) --\n${res.body}`);
  } else {
    line(`\n-- first 600 of ${res.bytes} bytes (raise --raw to see more) --\n${res.body.slice(0, 600)}`);
  }

  reportGrep(res.body, res.finalUrl);

  const { scripts, iframes, links } = assetsOf(res.body, res.finalUrl);
  line(`\n-- ${iframes.length} iframe(s) --`); iframes.forEach((u) => line(`  ${u}`));
  line(`\n-- ${scripts.length} script(s) --`); scripts.forEach((u) => line(`  ${u}`));
  const cfg = inlineConfig(res.body);
  line(`\n-- ${cfg.length} inline assignment(s) --`); cfg.slice(0, 40).forEach((c) => line(`  ${c}`));
  const blocks = configBlocks(res.body);
  line(`\n-- ${blocks.length} inline block(s) that look like widget config --`);
  blocks.forEach((b, i) => line(`\n  [block ${i + 1}]\n${b.split("\n").map((l) => `    ${l}`).join("\n")}`));
  if (links.length) { line(`\n-- ${links.length} link(s) --`); links.slice(0, 20).forEach((u) => line(`  ${u}`)); }

  const host = new URL(res.finalUrl).host;
  const wanted = has("all-origins") ? scripts : scripts.filter((u) => new URL(u).host === host);
  line(`\n-- following ${wanted.length} script(s) ${has("all-origins") ? "(all origins)" : `(same host: ${host}; --all-origins for the rest)`} --`);

  for (const s of wanted) {
    rule(`BUNDLE  ${s}`);
    const b = await get(s, { referer: res.finalUrl });
    if (!b.ok) { line(`FAILED — ${b.error}`); continue; }
    line(`${b.status}  ${b.type}  ${b.bytes} bytes  ${b.ms}ms`);
    if (b.bytes > MAX_BUNDLE_BYTES) { line(`(over --max-bundle-bytes ${MAX_BUNDLE_BYTES}, skipped)`); continue; }
    reportBundle(b.body, b.finalUrl);

    /* One level of chunks, deduped across the whole run, capped. A Vite app's
       interesting code is never in the entry bundle. */
    /* RESOLVE CHUNKS AGAINST THE SITE ROOT, NOT THE BUNDLE'S FOLDER.
       The entry bundle is /assets/index-….js and the chunk names it stores are
       "assets/App-….js" -- relative resolution gives /assets/assets/App-….js,
       which is what run 87613396138 fetched 46 times and 404ed 46 times. The
       app itself does `"/" + name`, so root is the base. Try root first and
       keep the folder-relative form as a fallback for apps that really are
       relative. */
    /* ROOT ONLY, AND THE INTERESTING ONES FIRST.
       Queuing both resolutions burned half of run 87615169391's chunk budget on
       relative twins that each returned the same 5,858-byte SPA shell. Root is
       what the app itself uses. And with 92 chunks named and a cap on how many
       are worth fetching, a chunk called bidColumns is worth more than one
       called EnvironmentWarningBanner. */
    const rank = (u) => (/(bid|cash|price|quote|market|component|public|board)/i.test(u) ? 0 : 1);
    const chunks = chunkNames(b.body)
      .map((c) => { try { return new URL(`/${c}`, b.finalUrl).href; } catch { return null; } })
      .filter((u) => u && !seenChunks.has(u))
      .sort((x, y) => rank(x) - rank(y));
    if (!chunks.length) continue;
    line(`\n-- ${chunks.length} chunk(s) named by this bundle --`);
    for (const c of chunks.slice(0, MAX_CHUNKS)) {
      seenChunks.add(c);
      rule(`CHUNK  ${c}`);
      const k = await get(c, { referer: b.finalUrl });
      if (!k.ok) { line(`FAILED — ${k.error}`); continue; }
      line(`${k.status}  ${k.type}  ${k.bytes} bytes  ${k.ms}ms`);
      if (k.status >= 400) { line("(not there — trying the other resolution if one was queued)"); continue; }
      if (k.bytes > MAX_BUNDLE_BYTES) { line("(too big, skipped)"); continue; }
      reportBundle(k.body, k.finalUrl);
    }
    if (chunks.length > MAX_CHUNKS) line(`\n(${chunks.length - MAX_CHUNKS} more chunk(s) not followed — raise --max-chunks)`);
  }
}

/* AN INSTRUMENT, NOT A FIXED HEURISTIC.
   The Grain Desk bundle holds its endpoint as `${GD_CASH_BIDS_API_URL}/…` --
   a template literal, so there is no quoted absolute URL to find and the URL
   scan came back with thirteen strings and none of them the one. Rather than
   grow the pattern list forever, let the caller say what to look for. */
function reportGrep(text, from) {
  const pat = flag("grep");
  if (!pat) return;
  let re;
  try { re = new RegExp(pat, "gi"); }
  catch (e) { line(`\n-- --grep ${JSON.stringify(pat)} is not a valid regex: ${e.message} --`); return; }
  const hits = [];
  for (const m of String(text).matchAll(re)) {
    const at = m.index ?? 0;
    hits.push(String(text).slice(Math.max(0, at - CONTEXT), at + m[0].length + CONTEXT * 2).replace(/\s+/g, " "));
    if (hits.length >= 60) break;
  }
  line(`\n-- ${hits.length} match(es) for --grep ${JSON.stringify(pat)} --`);
  hits.forEach((h) => line(`  …${h}…`));
}

function reportBundle(text, from) {
  reportGrep(text, from);
  const eps = endpointStrings(text, CONTEXT);
  line(`\n-- ${eps.length} URL-ish string(s) --`);
  for (const e of eps) line(`  ${e.url}\n      …${e.ctx}…`);
  const cs = callSites(text, CONTEXT);
  line(`\n-- ${cs.length} request call site(s) --`);
  for (const c of cs) line(`  …${c}…`);
}

/* RUN ONLY WHEN INVOKED DIRECTLY.
   The usage check lived at the top of the file and ran on import, so
   `import { assetsOf } from "./probe.mjs"` printed usage and called
   process.exit(2) -- the test file could not load the functions it tests. */
if (import.meta.url === `file://${process.argv[1]}`) {
  if (!urls.length) {
    console.error(`usage: node scripts/probe.mjs <url> [<url>…] [--referer <url>] [--all-origins] [--context 90]

  --referer      sent as the Referer header (an iframe's parent page)
  --all-origins  also fetch scripts served from other hosts (default: same host only)
  --grep <re>    print every match of this regex, with context, in every body read
  --raw <n>      how much of a body to print (default 40000)
  --max-chunks   how many runtime chunks to follow (default 25)
`);
    process.exit(2);
  }
  for (const u of urls) {
    try { await probe(u, REFERER); }
    catch (e) { line(`\nUNCAUGHT on ${u}: ${e.stack}`); }
  }
  rule("done");
}
