/* A BROWSER, DRIVEN OVER THE DEVTOOLS PROTOCOL, WITH NO DEPENDENCIES.
 *
 * WHY THERE IS A BROWSER IN A SCRAPER AT ALL — 2026-08-20.
 *
 * DTN Content Services answered a probe from the Actions runner like this:
 *
 *   HTTP 403
 *   {"messages":[{"type":"Authorization","id":"AGW-403=002","status":403,
 *     "message":"The api key is valid, but it is valid to be used within a
 *                browser only."}]}
 *
 * The key was valid. The site id was valid. The path was right. The gateway
 * scopes those widget keys to browser use, and no server-side request can pass
 * that check — which is also why every path under /markets/ answered 403
 * whether or not it existed, and why two days of probing found nothing.
 *
 * There are two ways past it. One is to forge the Origin and Referer headers
 * the check reads, which is three lines and is a request claiming to come from
 * a page it did not come from. The other is to use a browser, on the
 * customer's own public page, which is what the message asks for and what a
 * visitor's machine does. Sig chose the browser. Nothing here forges anything:
 * we load the page they publish, and read the response their own widget asked
 * for.
 *
 * WHY NOT PLAYWRIGHT. This repository has zero dependencies, on purpose — the
 * test suite exercises exactly the code that runs, and there is no lockfile to
 * drift. Node 22 ships a global WebSocket, and both the sandbox and GitHub's
 * ubuntu runner already have a Chromium. That is the whole requirement, so the
 * client is about a hundred lines here instead of a hundred megabytes there.
 *
 * WHAT IT TAKES CARE TO DO
 *   - It asks for ONE response, the one whose URL matches, and gives up with a
 *     list of what it did see rather than hanging.
 *   - It blocks images, fonts, media and stylesheets. We want one JSON body,
 *     not their whole page, and their bandwidth is not ours to spend.
 *   - It always kills the browser, including on the failure paths. A leaked
 *     Chromium on a runner is a job that never ends.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

/* Where a Chromium might be, most specific first. BIDS_BROWSER wins, because
   the one thing worse than not finding a browser is finding the wrong one. */
/* WHO THE BROWSER SAYS IT IS: AGSIST, and nothing else (lib/ua.mjs, B16). See the
   spawn flags below. */
import { UA } from "./ua.mjs";
import { STOPPED_HOSTS, STOPPED_HOST_URLS, stoppedHostOf } from "./stopped-hosts.mjs";   /* gradable.com: never loaded, by any page */
export { UA };

export const BROWSER_CANDIDATES = [
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/opt/hostedtoolcache/chromium/latest/x64/chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
  "/snap/bin/chromium",
];

export function findBrowser(env = process.env, exists = existsSync) {
  if (env.BIDS_BROWSER) {
    if (!exists(env.BIDS_BROWSER))
      throw new Error(`BIDS_BROWSER is set to ${env.BIDS_BROWSER} and there is nothing there`);
    return env.BIDS_BROWSER;
  }
  /* GitHub's ubuntu images set CHROME_BIN, and taking their word for it is
     better than hard-coding a path that an image refresh can move. It is only
     believed if it is actually there. */
  if (env.CHROME_BIN && exists(env.CHROME_BIN)) return env.CHROME_BIN;
  for (const p of BROWSER_CANDIDATES) if (exists(p)) return p;
  throw new Error(
    `no browser found. Looked at: ${BROWSER_CANDIDATES.join(", ")}. Set BIDS_BROWSER ` +
    `to one, or install Chromium. GitHub's ubuntu runners ship Google Chrome.`);
}

/* Does this response belong to the request we are waiting for?
   Substring, not equality: the widget appends its own query parameters and the
   key, and the key must never be written into a manifest to match against. */
/* A LIST OF TARGETS IS ANY ONE OF THEM -- 2026-12-28. Bushel's 8.0.0 front end
   asks GetPublicBidsList where the pages used to ask GetBidsList, and a pass
   reads whichever the page asks (lib/sources.mjs targetsOf). A plain string is
   matched exactly as before. */
export function matchesTarget(url, target) {
  if (Array.isArray(target)) return target.some((t) => matchesTarget(url, t));
  if (!url || !target) return false;
  try {
    const u = new URL(url), t = new URL(target);
    return u.origin === t.origin && u.pathname === t.pathname;
  } catch {
    return String(url).includes(String(target));
  }
}

/* THE BROWSER PUTS THE KEY IN THE URL, WHICH IS THE THING WE MOVED IT OUT OF.
 *
 * poll.mjs was changed today to send keys as a header precisely so they would
 * stay out of log lines and error messages in a public repository. The widget
 * does not have that discipline: it asks for
 * `...cash-bids?apikey=exwhq…&units=us`, and that URL is what comes back from
 * the capture, goes into the log, and is stamped into `source.url` in the
 * committed file. Redacted here, at the only place that ever sees it, rather
 * than at each of the places that would have printed it. */
export function redactUrl(url) {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()])
      if (/(^|_)(apikey|api_key|key|token|secret|sig)$/i.test(k)) u.searchParams.set(k, "<redacted>");
    return u.toString();
  } catch {
    return String(url).replace(/([?&](?:apikey|api_key|key|token|secret|sig)=)[^&#]*/gi, "$1<redacted>");
  }
}

/* THE SAME REDACTION FOR TEXT THAT IS NOT A URL -- 2026-09-26.
 *
 * redactUrl() takes a key out of an address. A page's own HTML carries it in
 * three other spellings: in a query string inside an iframe src or a script
 * (`?apikey=abc&`, also as `&amp;apikey=abc` and `\\u0026apikey=abc`), and as
 * an assignment (`apikey: "abc"`, `"api_key":"abc"`). capture({readPage:true})
 * hands the page's document to a caller that wants only its title and address,
 * so the key is taken out here, once, and nobody downstream has to remember. */
export function redactText(text) {
  return String(text ?? "")
    .replace(/((?:[?&;]|&amp;|\\u0026)(?:apikey|api_key|key|token|secret|sig)=)[^&"'\s<>\\#]+/gi, "$1<redacted>")
    .replace(/((?:apikey|api_key)["']?\s*[:=]\s*["'])[^"']+/gi, "$1<redacted>");
}

const BLOCK = ["Image", "Font", "Media", "Stylesheet"];

/**
 * Load `pageUrl` in a browser and hand back the body of the first response
 * whose origin+path match `target`.
 * @returns {Promise<{body: string, url: string, status: number}>}
 */
/* WHICH REQUESTS TO NAME WHEN THE ONE WE CAME FOR NEVER ARRIVED -- 2026-10-12.
 *
 * The timeout used to print the first twelve requests in the order they were
 * made, and poll.mjs keeps 300 characters of the message. On a WordPress site
 * that is the page itself and its own stylesheets, every time. Central United
 * Coop's sixteen locations have refused on this since 2026-10-03 with
 * "The page did make 108 request(s): centralunitedcoop.com/,
 * centralunitedcoop.com/wp-content/plugins/smart-slider-3/..." -- which says
 * the page loaded and nothing else. Whether it still asks DTN for anything at
 * all, under a new site id or through an iframe on another host, was among the
 * other hundred and six and never reached the log.
 *
 * The answer to "where did the widget go" is almost always a request to some
 * OTHER host. So those are named first, each once, then the page's own. The
 * count and the wording in front are unchanged: lib/breaker.mjs keys on
 * "did make 0 request(s)". Exported for its test. */
export function listRequests(seen, pageUrl, max = 12) {
  let home = "";
  try { home = new URL(pageUrl).host.replace(/^www\./, ""); } catch { /* no page host */ }
  const own = (u) => {
    const h = String(u).split("/")[0].replace(/^www\./, "");
    return Boolean(home) && (h === home || h.endsWith(`.${home}`));
  };
  const uniq = [...new Set(seen)];
  const ordered = [...uniq.filter((u) => !own(u)), ...uniq.filter(own)];
  return `${ordered.slice(0, max).join(", ")}${ordered.length > max ? " …" : ""}`;
}

/* A BOT CHECK, TOLD APART FROM A SLOW PAGE -- 2026-10-20.
 *
 * www.newcoop.com has answered our browser with a Cloudflare challenge on most
 * passes since 15:30 UTC Oct 19. capture() saw the check page at the board's
 * own address, the accept test (rightly) said it was not the board, and the
 * listener kept waiting for a reload that never came: every one of those
 * passes spent the full browser clock (45,000ms, or whatever was left) and
 * then reported "no readable response", which reads like a slow site.
 *
 * The signs, all of them Cloudflare's own:
 *   - the response header `cf-mitigated: challenge`, which Cloudflare sets on
 *     every challenge response so a client can tell one apart;
 *   - the challenge page itself: `window._cf_chl_opt`, a script from
 *     /cdn-cgi/challenge-platform/h/... (the "orchestrate" path), or the title
 *     "Just a moment...".
 *
 * NOT a sign: /cdn-cgi/challenge-platform/scripts/jsd/main.js. Cloudflare
 * injects that passive script into ordinary pages, and NEW Cooperative's real
 * board carries it (fixtures/newcoop-cashbids-2026-10-02.html, line 12854). A
 * test that matched "challenge-platform" anywhere would call their board a
 * bot check.
 *
 * WE DO NOT TRY TO GET PAST IT. No stealth flags, no faked fingerprint, no
 * solving, no retry from another address. Seeing one ends the read. */
export class BotCheck extends Error {
  constructor(host, how) {
    super(`blocked by a bot check: ${host} answered our browser with a Cloudflare challenge page (${how}) `
      + `instead of its board. We do not try to get past a site's bot check.`);
    this.name = "BotCheck";
    this.botCheck = true;
    this.host = host;
  }
}

/* A REFUSAL IS AN ANSWER, IN A BROWSER TOO -- 2026-12-22.
 * Until Dec 22 capture() resolved with whatever body came back at the board's
 * address, a 403 page included, and poll.mjs read the body and not the status;
 * captureRendered and captureFetched said "did not load" or "never answered
 * 200". So a browser board that said no (Bushel, StoneHedge, DTN, the cash
 * grid: 555 boards) never counted as a refusal and was never held. Now a 401,
 * 403 or 429 on the board's address or on the page's own document ends the
 * read as an HttpRefusal carrying the status and the Retry-After header. */
export const REFUSAL_STATUSES = new Set([401, 403, 429]);
export class HttpRefusal extends Error {
  constructor(host, status, retryAfter = null) {
    super(`refused: ${host} answered HTTP ${status}${retryAfter ? ` (Retry-After: ${retryAfter})` : ""}. A refusal is a no.`);
    this.name = "HttpRefusal";
    this.httpRefusal = true;
    this.status = status;
    this.retryAfter = retryAfter;
    this.host = host;
  }
}
const hostOfUrl = (u) => { try { return new URL(u).host; } catch { return String(u ?? ""); } };

/* ONLY THE MAIN FRAME'S DOCUMENT SPEAKS FOR THE SITE -- 2026-12-22 (the checker
 * on bids #68). An ad or widget iframe answering 403 is not the elevator saying
 * no, and a page that redirects bare to www and is refused there is. So a
 * document's refusal counts when it is the main frame's, on whatever host the
 * redirects ended at, and an iframe's never does. The main frame's id is asked
 * for before navigating (it does not change when the frame navigates); where it
 * cannot be had, the first document seen is the main frame's, since navigation
 * starts there. */
export async function mainFrameOf(send) {
  let id = null;
  try { id = (await send("Page.getFrameTree", {}))?.frameTree?.frame?.id ?? null; } catch { id = null; }
  return (params) => {
    if (params?.type !== "Document") return false;
    if (id == null && params?.frameId) id = params.frameId;
    return id == null || params?.frameId == null || params.frameId === id;
  };
}

const header = (headers, name) => {
  for (const [k, v] of Object.entries(headers ?? {})) if (k.toLowerCase() === name) return String(v);
  return "";
};

/** How a response shows itself to be a Cloudflare challenge, or "" when it does not. */
export function botCheckSign({ headers = {}, body = "" } = {}) {
  if (/^\s*challenge\s*$/i.test(header(headers, "cf-mitigated"))) return "cf-mitigated: challenge";
  const b = String(body ?? "").slice(0, 200000);
  if (/window\._cf_chl_opt\b/.test(b)) return "_cf_chl_opt";
  if (/\/cdn-cgi\/challenge-platform\/h\//.test(b)) return "challenge-platform/h/";
  if (/<title>\s*Just a moment\.\.\.\s*<\/title>/i.test(b)) return "\"Just a moment...\"";
  return "";
}

/* HOW LONG A CHECK PAGE IS GIVEN TO TURN INTO THE BOARD: NOT AT ALL -- 2026-12-22.
   Until Dec 21 a check page was given 8 seconds, because newcoop.com's check
   sometimes reloaded into the board on its own. A browser that waits on a
   Cloudflare check lets the check's own script run, which is how a managed
   challenge is passed. A bot check is the site saying no (owner, Dec 21): the
   read ends the moment one is seen. */
export const BOT_CHECK_GRACE_MS = 0;

export async function capture({ pageUrl, target, browser, timeoutMs = 45000, port = 0,
                                readPage = false, accept = null, spawnFn = spawn, WS = WebSocket,
                                botCheckGraceMs = BOT_CHECK_GRACE_MS }) {
  return withBrowser({ browser, timeoutMs, port, spawnFn, WS }, async (send, on) => {
      await send("Network.enable", {});
      await send("Network.setBlockedURLs", { urls: [...STOPPED_HOST_URLS] });
      await send("Page.enable", {});
      const isMainDoc = await mainFrameOf(send);
      /* Blocking by TYPE needs Fetch domain interception; blocking by pattern
         does not and is enough here. Their logo is not our business.
       *
       * `*.css` USED TO BE ON THIS LIST AND IS THE REASON TWO CO-OPERATIVES
       * COULD NOT BE READ AT ALL.
       *
       * Measured 2026-08-20 on the runner. Ag-Land FS and Insight FS, both
       * Next.js sites on fscooperatives.com: this function made SIX THOUSAND
       * TWO HUNDRED AND EIGHTY-FIVE requests in forty-five seconds and never
       * saw api.dtn.com at all. `captureAll` had loaded the same Ag-Land page
       * minutes earlier, made FIFTY-THREE requests, and came away with the
       * board. The only difference in how the two touch the network was this
       * line. Starve that app of its stylesheets and it never stops asking
       * for things, and the request it never gets round to is the one we came
       * for.
       *
       * A stylesheet is a few kilobytes and it is not what this was saving.
       * The list is now identical to captureAll's, which is the one that has
       * been shown to work on a hostile page. */
      await send("Network.setBlockedURLs", {
        urls: ["*.png", "*.jpg", "*.jpeg", "*.gif", "*.svg", "*.webp",
               "*.woff", "*.woff2", "*.ttf", "*.otf", "*.mp4", ...STOPPED_HOST_URLS],
      });

      const seen = [];
      /* THE FIRST MATCH IS NOT NECESSARILY THE ANSWER.
       *
       * This used to clearTimeout on the first matching response and reject if
       * its body would not read. Measured 2026-08-20: that lost Ag-Land FS and
       * Insight FS -- both `fscooperatives.com` -- to "the response matched but
       * its body never became readable", while `captureAll` had pulled 45,608
       * bytes off the very same Ag-Land page minutes earlier. The difference
       * was not the network. It was that captureAll records EVERY match and
       * prefers whichever one hands over a body, and this took the first and
       * gave up.
       *
       * A page can produce a match with no readable body for perfectly
       * ordinary reasons: a CORS preflight on the same origin and path, a 204,
       * a 304 off the cache, a response the renderer has already evicted. None
       * of those is the board, and each of them used to be fatal.
       *
       * So: a failed read is recorded and IGNORED, and we keep listening until
       * the real one arrives or the clock runs out. The timeout is cleared only
       * when a body is actually in hand. */
      let unreadable = 0, empty = 0, rejected = 0;
      /* Held outside the executor so the finally below can always clear it.
         See the note under the promise. */
      let timer = null, graceTimer = null, botHow = "";
      let host = ""; try { host = new URL(pageUrl).host; } catch { host = String(pageUrl); }
      const hit = new Promise((resolve, reject) => {
        /* The first sign of a bot check starts a short clock of its own. */
        const challenged = (how) => {
          if (graceTimer) return;
          botHow = how;
          graceTimer = setTimeout(() => { clearTimeout(timer); reject(new BotCheck(host, how)); },
                                  Math.max(0, Math.min(botCheckGraceMs, timeoutMs)));
          graceTimer.unref?.();
        };
        const t = timer = setTimeout(() => reject(botHow ? new BotCheck(host, botHow) : new Error(
          `no readable response matching ${[].concat(target).join(" or ")} within ${timeoutMs}ms. ` +
          (unreadable
            ? `${unreadable} response(s) DID match but no body could be read from them. `
            : "") +
          (empty
            ? `${empty} response(s) DID match and came back empty (0 bytes). `
            : "") +
          (rejected
            ? `${rejected} response(s) matched and were read, and none looked like the board (the caller's accept test). `
            : "") +
          `The page did make ${seen.length} request(s): ${listRequests(seen, pageUrl)}`)),
          timeoutMs);
        on("Network.responseReceived", async (params) => {
          const url = params?.response?.url;
          if (url && !url.startsWith("data:")) seen.push(shortUrl(url));
          /* A challenge on the PAGE (the board's api is another host, as on
             DTN): the document's own header says so, no body needed. */
          const sign = botCheckSign({ headers: params?.response?.headers });
          if (sign && isMainDoc(params)) challenged(sign);
          const st0 = params?.response?.status;
          if (!sign && REFUSAL_STATUSES.has(st0) && (isMainDoc(params) || matchesTarget(url, target))) {
            clearTimeout(t);
            reject(new HttpRefusal(hostOfUrl(url), st0, header(params.response.headers, "retry-after") || null));
            return;
          }
          if (!matchesTarget(url, target)) return;
          /* THERE IS NO SPECIAL CASE FOR 204 AND 304 HERE, AND THERE WAS.
             It short-circuited before the general rule below, which meant no
             test could reach that rule through a bodyless response -- three
             mutants survived against it because the fast path was doing all
             the work and hiding the slow one. Deleted rather than kept: the
             general rule handles it, and the only thing the special case
             bought was 1.8 seconds on a response nobody is waiting for. */
          const status = params.response.status;
          /* The body is not ready the instant the headers are. */
          let body = null;
          for (let i = 0; i < 12 && body === null; i++) {
            try { body = (await send("Network.getResponseBody", { requestId: params.requestId })).body; }
            catch { await new Promise((r) => setTimeout(r, 150)); }
          }
          if (body === null) { unreadable++; return; }
          /* ZERO BYTES IS NOT A BODY IN HAND -- 2026-11-24.
             Chrome used to refuse Network.getResponseBody for a 204 ("no data
             found"), so a bodyless match landed in `unreadable` above and the
             listener kept waiting. Chrome 158 (GitHub's ubuntu-26.04 image,
             first seen on the 2026-11-23 scheduled run, reproduced locally on
             158.0.8127.36) answers the same call with body "" instead, and
             this resolved on the 204 and never saw the board behind it. An
             empty response is never the board, whatever the browser says
             about it: count it apart, so the log tells "came back empty" from
             "would not open", and keep listening. */
          if (body === "") { empty++; return; }
          /* A MATCHING RESPONSE THAT IS NOT THE BOARD IS NOT THE ANSWER -- 2026-10-02.
             newcoop.com answers the first load about half the time with a 6,136-byte
             check page at the same address and then reloads into the board; taking
             the first match refused all 66 NEW Coop sources on every other poll.
             A caller's `accept` says what the board looks like; anything else is
             counted and the listener keeps waiting for the reload. */
          if (accept && !accept(body)) {
            rejected++;
            const how = botCheckSign({ headers: params.response.headers, body });
            if (how) challenged(how);
            return;
          }
          if (!accept) {
            const how = botCheckSign({ headers: params.response.headers, body });
            if (how) { challenged(how); return; }
          }
          clearTimeout(t);
          if (graceTimer) clearTimeout(graceTimer);
          resolve({ body, url: redactUrl(url), status });
        });
      });

      /* Same as captureAll's: navigation is the page's clock, not the
         protocol's. capture() is the call poll.mjs makes on every browser
         source, so the twenty-second ceiling landed hardest here. */
      /* THIS REJECTION MUST HAVE A HANDLER BEFORE ANYTHING CAN THROW.
       *
       * 2026-09-11, dnilgis/bids, the `read` job. unitedequityinc.com went
       * behind a Cloudflare challenge and served the runner nothing at all --
       * "The page did make 0 request(s)". `Page.navigate` threw, so the
       * `return await hit` below was never reached, `hit` had no handler, and
       * forty-five seconds later its timer rejected into an unhandled
       * rejection. Node 22 exits the process on that.
       *
       * The timing is the proof rather than the theory: last source read ok at
       * 15:51:03, process dead at 15:51:48. Exactly `timeoutMs`, firing long
       * after that source's own catch in poll.mjs had moved on and started the
       * next one.
       *
       * poll.mjs gives every source a try/catch and that CONTAINS A REFUSAL --
       * riceland-weiner was refused in the same pass for failing
       * cash - basis = futures and the pass carried on. It cannot contain a
       * rejection that arrives with no one awaiting it. And because
       * scripts/one-pass.sh is `set -e` with `node scripts/poll.mjs` ahead of
       * `git add data/`, the crash discarded the whole pass: 255 sources read
       * and thrown away, three times over, and 85 minutes with no commit in the
       * middle of the trading day.
       *
       * Two lines, and they are not redundant. The no-op catch marks the
       * rejection handled so it can never reach the process; the finally stops
       * the timer once this call is done either way, so nothing is left armed.
       * A source that cannot be read is one refused source, which is what the
       * per-source catch was always for. */
      hit.catch(() => {});
      try {
        await send("Page.navigate", { url: pageUrl }, { callTimeoutMs: timeoutMs });
        const got = await hit;
        /* THE PAGE THAT ASKED, ON REQUEST -- 2026-09-26. The response is JSON and
           names no operator; the page that asked for it does, in its title. One
           evaluate on the tab that is already open costs no second page load. It
           is redacted here, it is capped, and a page that will not answer it
           costs the caller its operator name and nothing else. */
        if (readPage) {
          let html = "";
          try {
            const ev = await Promise.race([
              send("Runtime.evaluate", {
                expression: "document.documentElement ? document.documentElement.outerHTML : ''",
                returnByValue: true }),
              new Promise((_, rej) => setTimeout(() => rej(new Error("Runtime.evaluate did not answer")), 5000)),
            ]);
            html = redactText(String(ev?.result?.value ?? "").slice(0, 400000));
          } catch { html = ""; }
          return { ...got, pageHtml: html };
        }
        return got;
      } finally {
        if (timer) clearTimeout(timer);
        if (graceTimer) clearTimeout(graceTimer);
      }
  });
}

/* THE PAGE THE READER SEES, NOT THE RESPONSE THE PAGE FETCHED -- 2026-09-26.
 *
 * `capture` returns the body of a response. StoneHedge (StoneX) has none worth
 * returning: the widget's own document is an empty React shell, the same 5,858
 * bytes for every customer, and the prices exist only in the DOM after React
 * has drawn them (fixtures/stonehedge-*-bids-*.html against
 * fixtures/stonehedge-*-component-rendered.html). So this loads the CUSTOMER'S
 * page, finds the widget address their own page embeds -- key and all -- opens
 * that in the same tab, waits until the tables are drawn and stop changing, and
 * hands back the document.
 *
 * WHERE THE KEY COMES FROM: the customer's page. It sits in the iframe `src`
 * (and in a script on a page that writes the iframe), exactly as a visitor's
 * browser reads it. It is held in memory for one navigation, it is NEVER
 * returned (the url handed back has been through redactUrl) and it is never
 * written to a manifest. Nothing is forged: this is the address their page asks
 * a visitor to load.
 *
 * WAITING FOR A DRAWN BOARD IS THE WHOLE PROBLEM. React draws the rows after
 * the document has loaded, and a page half drawn is a board with locations
 * missing. So it waits for at least one row and then for the count of rows and
 * groups to stand still for `settleMs`. A board still changing at the deadline
 * is an error, not a partial answer: nothing can say a half-drawn table is
 * complete.
 *
 * `find` and `ready` are the two page-side expressions, exported so the test can
 * assert what they look for rather than trust it.
 */
export const FIND_WIDGET_JS = `(() => {
  const want = "/component/bids";
  for (const f of document.querySelectorAll("iframe")) {
    const u = f.getAttribute("src") || f.src || "";
    if (u.includes(want)) return new URL(u.trim(), location.href).href;
  }
  const m = document.documentElement.outerHTML.replace(/&amp;|\\\\u0026/g, "&")
    .match(/https?:\\/\\/[^"'<>\\s\\\\]*\\/component\\/bids\\?[^"'<>\\s\\\\]*/);
  return m ? m[0] : "";
})()`;
export const READY_JS = `(() => JSON.stringify({
  rows: document.querySelectorAll(".bid-table-row").length,
  groups: document.querySelectorAll(".bid-group").length,
  updated: /Updated/.test(document.body ? document.body.innerText : ""),
  picker: [...document.querySelectorAll("select.location-picker option")].filter((o) => o.value).length,
  named: new Set([...document.querySelectorAll(".bid-group-name")].map((n) => n.textContent.trim())).size
}))()`;

/* `keep` (2026-10-27): a RegExp of response URLs whose JSON bodies the widget
 * itself asked for and the caller wants too (StoneHedge's delivery periods,
 * which name the contract a board may no longer print). Returned as `kept`,
 * [{ url, body }], urls redacted. Nothing extra is requested: only responses
 * the page fetched on its own are read. */
export async function captureRendered({ pageUrl, target, browser, timeoutMs = 45000, settleMs = 1000,
                                        pollMs = 250, port = 0, spawnFn = spawn, WS = WebSocket, keep = null }) {
  return withBrowser({ browser, timeoutMs, port, spawnFn, WS }, async (send, on) => {
    const deadline = Date.now() + timeoutMs;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const ask = async (expression) =>
      (await send("Runtime.evaluate", { expression, returnByValue: true }))?.result?.value;
    const keptIds = [];
    /* The page's or the widget's own document answering 401/403/429, or a bot
       check on it, ends the read (HttpRefusal, BotCheck). */
    let docNo = null;
    const isMainDoc = await mainFrameOf(send);
    if (on) on("Network.responseReceived", (params) => {
      if (!isMainDoc(params) || docNo) return;
      const r = params.response ?? {};
      const how = botCheckSign({ headers: r.headers });
      if (how) docNo = new BotCheck(hostOfUrl(r.url), how);
      else if (REFUSAL_STATUSES.has(r.status)) docNo = new HttpRefusal(hostOfUrl(r.url), r.status, header(r.headers, "retry-after") || null);
    });
    const refusedYet = () => { if (docNo) throw docNo; };
    if (keep && on) on("Network.responseReceived", (params) => {
      const u = params?.response?.url ?? "";
      if (params?.response?.status === 200 && keep.test(u)) keptIds.push({ id: params.requestId, url: u });
    });
    const readKept = async () => {
      const out = [];
      for (const k of keptIds) {
        try {
          const r = await send("Network.getResponseBody", { requestId: k.id });
          out.push({ url: redactUrl(k.url), body: r.base64Encoded ? Buffer.from(r.body, "base64").toString("utf8") : r.body });
        } catch { /* gone from the buffer: not kept, and the caller says so */ }
      }
      return out;
    };
    await send("Page.enable", {});
    await send("Runtime.enable", {});
    await send("Network.enable", {});
    await send("Network.setBlockedURLs", {
      urls: ["*.png", "*.jpg", "*.jpeg", "*.gif", "*.svg", "*.webp",
             "*.woff", "*.woff2", "*.ttf", "*.otf", "*.mp4", ...STOPPED_HOST_URLS],
    });

    /* ONE NAVIGATE CALL SITE, given the page budget as cdp.test.mjs requires. */
    const go = (url) => send("Page.navigate", { url }, { callTimeoutMs: timeoutMs });
    const nav = await go(pageUrl);
    refusedYet();
    if (nav?.errorText) throw new Error(`${pageUrl} did not load: ${nav.errorText}`);

    let widget = null;
    while (!widget && Date.now() < deadline) {
      refusedYet();
      let u = "";
      try { u = String((await ask(FIND_WIDGET_JS)) ?? "").trim(); } catch { /* the page is still navigating */ }
      if (u && matchesTarget(u, target)) widget = u;
      else await sleep(pollMs);
    }
    if (!widget)
      throw new Error(`[rendered] ${pageUrl} embeds no ${target} (no iframe, and no such address in the page) `
        + `within ${timeoutMs}ms. The page's own widget is what carries the key, so without it there `
        + `is nothing to load`);

    const nav2 = await go(widget);
    refusedYet();
    if (nav2?.errorText) throw new Error(`[rendered] the widget did not load: ${nav2.errorText}`);

    /* THE DRAW WAIT IS 20 SECONDS, NOT THE WHOLE BUDGET. A widget that never
       draws must not spend 45s a page: eight such pages are the entire pass. */
    const drawDeadline = Math.min(deadline, Date.now() + 20000);
    let prev = null, since = Date.now(), last = null;
    while (Date.now() < drawDeadline) {
      refusedYet();
      let st = null;
      try { st = JSON.parse(String((await ask(READY_JS)) ?? "null")); } catch { /* not ready */ }
      last = st;
      /* COMPLETE MEANS EVERY LOCATION IN THE WIDGET'S OWN PICKER HAS DRAWN.
         Unchanged for one second is not proof: a widget that draws in steps
         with a pause returned 6 of 9 locations. No picker (one location) needs
         no such check. */
      if (st && st.rows > 0 && st.updated && (!st.picker || st.named >= st.picker)) {
        const key = `${st.rows}/${st.groups}`;
        if (key !== prev) { prev = key; since = Date.now(); }
        else if (Date.now() - since >= settleMs) {
          const html = String((await ask("document.documentElement.outerHTML")) ?? "");
          if (!html) throw new Error("the widget document came back empty");
          return { body: html, url: redactUrl(widget), status: 200, ...(keep ? { kept: await readKept() } : {}) };
        }
      } else { prev = null; since = Date.now(); }
      await sleep(pollMs);
    }
    refusedYet();
    throw new Error(`[rendered] the widget at ${redactUrl(widget)} never finished drawing within 20000ms `
      + `(last seen: ${last ? `${last.rows} row(s), ${last.named} of ${last.picker} location(s)${last.updated ? "" : ", no Updated stamp"}` : "nothing readable"}). `
      + `A half-drawn board is not read`);
  });
}

/* THE LAUNCH, WRITTEN ONCE.
 *
 * `capture` and `captureAll` want the same browser on the same socket and
 * differ only in what they do with it. When this was inlined in `capture`,
 * adding the second reader meant copying thirty lines of spawn flags, port
 * arithmetic, stderr plumbing and the browser-socket-is-not-the-page-socket
 * lesson -- and a copy of that lesson is a copy that goes stale.
 *
 * It always kills the browser, and it always attaches what the browser said
 * to whatever went wrong, because a bare "socket never opened" is unactionable
 * and Chromium usually explained itself on stderr.
 */
/* FETCHED FROM INSIDE THEIR OWN PAGE -- added 2026-10-02 for Landus.
 *
 * www.landus.ag answered HTTP 429 to all 100 plain requests of the first poll,
 * the first one included, so it is not a rate limit: the host refuses
 * non-browser clients outright. A real page load passes (capture.yml runs
 * 36956170275 and 37014798250 both got /api/cash-bids 200), but their page
 * asks for ONE location, 109, whatever its own URL says. So: load the page,
 * wait until it has settled on its own origin, and then ask for the location
 * we want with fetch() from inside it, exactly the request the page's own
 * picker makes. Same origin, same cookies, one request. Nothing else on the
 * page is touched. */
export async function captureFetched({ pageUrl, target, browser, timeoutMs = 45000, pollMs = 250,
                                       port = 0, spawnFn = spawn, WS = WebSocket }) {
  let origin;
  try { origin = new URL(target).origin; } catch { throw new Error(`[fetched] target ${redactUrl(String(target))} is not a URL`); }
  if (new URL(pageUrl).origin !== origin)
    throw new Error(`[fetched] the page ${shortUrl(pageUrl)} and the target ${shortUrl(target)} are on different origins; `
      + `a fetch from the page would be a cross-site request, which is not what their own page does`);
  return withBrowser({ browser, timeoutMs, port, spawnFn, WS }, async (send, on) => {
    const deadline = Date.now() + timeoutMs;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    /* "SETTLED ON THEIR ORIGIN" IS NOT "PAST THE CHALLENGE". The first live
       run (poll 37016186036) waited for readyState complete on www.landus.ag,
       fetched, and got 429 five times out of five: a bot-challenge page sits at
       the same address and is complete too. What proves the page is through is
       the page's OWN request to the same API path answering 200, so that is
       what is waited for. */
    const apiDir = new URL(target).pathname.replace(/[^/]*$/, "");
    const isMainDoc = await mainFrameOf(send);
    let pageOk = null, pageRefused = 0, docNo = null, apiNo = null;
    on("Network.responseReceived", (params) => {
      const r = params?.response;
      let u; try { u = new URL(r?.url); } catch { return; }
      /* their page's own document refusing us, or a bot check on it, on
         whatever host its redirects ended at; an iframe's is not theirs */
      if (isMainDoc(params) && !docNo) {
        const how = botCheckSign({ headers: r.headers });
        if (how) docNo = new BotCheck(u.host, how);
        else if (REFUSAL_STATUSES.has(r.status)) docNo = new HttpRefusal(u.host, r.status, header(r.headers, "retry-after") || null);
      }
      if (u.origin !== origin || !u.pathname.startsWith(apiDir)) return;
      if (r.status === 200) pageOk ??= u.pathname;
      else {
        pageRefused++;
        if (REFUSAL_STATUSES.has(r.status)) apiNo = new HttpRefusal(u.host, r.status, header(r.headers, "retry-after") || null);
      }
    });
    await send("Page.enable", {});
    await send("Runtime.enable", {});
    await send("Network.enable", {});
    await send("Network.setBlockedURLs", {
      urls: ["*.png", "*.jpg", "*.jpeg", "*.gif", "*.svg", "*.webp",
             "*.woff", "*.woff2", "*.ttf", "*.otf", "*.mp4", ...STOPPED_HOST_URLS],
    });
    const nav = await send("Page.navigate", { url: pageUrl }, { callTimeoutMs: timeoutMs });
    if (docNo) throw docNo;
    if (nav?.errorText) throw new Error(`[fetched] ${shortUrl(pageUrl)} did not load: ${nav.errorText}`);
    let ready = null;
    while (Date.now() < deadline) {
      try {
        ready = (await send("Runtime.evaluate", { expression: "JSON.stringify([location.origin, document.readyState])", returnByValue: true }))?.result?.value;
        const [o, st] = JSON.parse(ready ?? "[]");
        if (o === origin && st === "complete") break;
      } catch { /* still navigating */ }
      await sleep(pollMs);
    }
    const [o, st] = JSON.parse(ready ?? "[null,null]");
    if (o !== origin || st !== "complete")
      throw new Error(`[fetched] ${shortUrl(pageUrl)} never settled on ${origin} within ${timeoutMs}ms (last: ${ready ?? "nothing"})`);
    while (!pageOk && !docNo && !apiNo && Date.now() < deadline) await sleep(pollMs);
    if (docNo) throw docNo;
    if (!pageOk && apiNo) throw apiNo;
    if (!pageOk)
      throw new Error(`[fetched] ${shortUrl(pageUrl)} loaded, but its own requests to ${origin}${apiDir} never answered 200 `
        + `within ${timeoutMs}ms (${pageRefused} refused): the page did not get past their gate, so asking from it would be refused too`);
    const left = Math.max(1000, deadline - Date.now());
    const expr = `(async () => { const c = new AbortController(); const t = setTimeout(() => c.abort(), ${left});
      try { const r = await fetch(${JSON.stringify(target)}, { credentials: "same-origin", headers: { Accept: "application/json, text/plain, */*" }, signal: c.signal });
            return JSON.stringify({ status: r.status, retryAfter: r.headers.get("retry-after"), body: await r.text() }); }
      catch (e) { return JSON.stringify({ status: 0, error: String(e && e.message || e) }); }
      finally { clearTimeout(t); } })()`;
    const res = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, { callTimeoutMs: left + 2000 });
    let out;
    try { out = JSON.parse(res?.result?.value ?? "null"); } catch { out = null; }
    if (!out) throw new Error(`[fetched] the in-page fetch of ${shortUrl(target)} returned nothing readable`);
    if (REFUSAL_STATUSES.has(out.status)) throw new HttpRefusal(new URL(target).host, out.status, out.retryAfter || null);
    if (out.status !== 200)
      throw new Error(`[fetched] the in-page fetch of ${shortUrl(target)} -> ${out.status ? `HTTP ${out.status}` : out.error}`);
    if (!out.body) throw new Error(`[fetched] ${shortUrl(target)} answered 200 with an empty body`);
    return { body: out.body, url: redactUrl(target), status: 200 };
  });
}

export const HOST_RESOLVER_RULES = "--host-resolver-rules="
  + STOPPED_HOSTS.flatMap((h) => [`MAP ${h} ~NOTFOUND`, `MAP *.${h} ~NOTFOUND`]).join(", ");

/* THE SAME HOSTS, AT THE REQUEST LAYER AND IN WHAT IS KEPT -- 2026-12-22.
 * Resolver rules do not apply to a request that goes through a proxy (the
 * proxy resolves it). No reader here launches through one, but a runner whose
 * environment sets one would. So the page session also pauses any request to a
 * stopped host and fails it (Fetch domain: documents, frames, scripts, XHR,
 * fetch alike), and any response from one is dropped before a reader sees it,
 * so captureAll can never hand back such a body. Fetch.enable is sent without
 * waiting: commands on one session run in order, so it is in force before the
 * reader's own first command, and a socket that does not know it costs nothing. */
function guardStopped(send, on) {
  const patterns = STOPPED_HOST_URLS.map((urlPattern) => ({ urlPattern }));
  const attach = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
  const quiet = (pr) => { pr?.catch?.(() => {}); };
  quiet(send("Fetch.enable", { patterns }));
  on("Fetch.requestPaused", (p) => quiet(send("Fetch.failRequest", { requestId: p?.requestId, errorReason: "BlockedByClient" })));
  /* A FRAME IN ANOTHER PROCESS IS ANOTHER TARGET. A cross-site iframe, and any
     frame or worker inside it, has its own session, which the page's Fetch rule
     does not reach (measured: an iframe of a stopped host nested inside another
     site's iframe got through when the resolver rules were bypassed). Each one is
     attached as it starts, paused, given the same rule, then let go; its events
     go only to the "child:" listeners here. */
  const adopt = (p) => {
    const sessionId = p?.sessionId;
    if (!sessionId) return;
    quiet(send("Fetch.enable", { patterns }, { sessionId }));
    quiet(send("Target.setAutoAttach", attach, { sessionId }));
    quiet(send("Runtime.runIfWaitingForDebugger", {}, { sessionId }));
  };
  quiet(send("Target.setAutoAttach", attach));
  on("Target.attachedToTarget", adopt);
  on("child:Target.attachedToTarget", adopt);
  on("child:Fetch.requestPaused", (p, sessionId) =>
    quiet(send("Fetch.failRequest", { requestId: p?.requestId, errorReason: "BlockedByClient" }, { sessionId })));
  const urlOfEvent = (p) => p?.response?.url ?? p?.request?.url ?? p?.redirectResponse?.url ?? "";
  return (event, fn) => on(event, (params) => {
    if (stoppedHostOf(urlOfEvent(params))) return;
    return fn(params);
  });
}

async function withBrowser({ browser, timeoutMs = 45000, port = 0,
                             spawnFn = spawn, WS = WebSocket }, body) {
  const exe = browser ?? findBrowser();
  /* A fixed port would collide when two sources are read at once. Node's own
     high-resolution clock is the cheapest source of a distinct one, and 0 is
     not usable here because CDP's /json/version needs a port we can name. */
  const p = port || 9000 + Number(process.hrtime.bigint() % 900n);
  const child = spawnFn(exe, [
    "--headless=new", `--remote-debugging-port=${p}`, "--remote-debugging-address=127.0.0.1",
    "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run",
    "--no-default-browser-check", "--disable-extensions", "--mute-audio",
    "--window-size=1280,900",
    /* SAY WHO WE ARE, AND ONLY THAT -- 2026-12-22.
     *
     * Chromium's own label carries "HeadlessChrome", and from 2026-08-27 to
     * 2026-12-21 this flag replaced it with a desktop Chrome string with our
     * name on the end, because a site served that label a fuller page. That was
     * a browser's label on a reader, which B16 and the owner rule out: every
     * reader says AGSIST/1.0 and nothing that passes for a person's browser.
     * A site that serves less to an honest label, or refuses it, has answered;
     * we read what it gives us or we do not read it.
     */
    `--user-agent=${UA}`,
    /* A HOST WE STOPPED READING DOES NOT RESOLVE -- 2026-12-22. The block lists
       below act per page; this acts for the whole browser: a redirect, a meta
       refresh, a frame at any depth, a worker or a service worker all meet a
       name that is not found, before any connection (lib/stopped-hosts.mjs). */
    HOST_RESOLVER_RULES,
    "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });

  const kill = () => { try { child.kill("SIGKILL"); } catch { /* already gone */ } };
  let stderr = "";
  child.stderr?.on("data", (d) => { stderr += String(d); if (stderr.length > 4000) stderr = stderr.slice(-4000); });

  try {
    await waitForPort(p, timeoutMs, () => child.exitCode);
    /* THE BROWSER SOCKET IS NOT THE PAGE SOCKET, and the difference costs an
       hour if you have not met it. /json/version hands back a browser-level
       endpoint, which knows about Target and Browser and answers
       "'Network.enable' wasn't found" to everything else. The Network and Page
       domains live on a PAGE target, so we ask /json/list for the tab Chromium
       already opened and talk to that. */
    const pageWs = await waitForPageTarget(p, timeoutMs);
    return await withSocket(pageWs, WS, timeoutMs, (send, on) => body(send, guardStopped(send, on)));
  } catch (e) {
    /* A BOT CHECK STAYS A BOT CHECK. Its message is what goes into index.json,
       and Chromium's dbus chatter on stderr is not about the site; the flag on
       it is what poll.mjs reads. */
    if (e instanceof BotCheck) throw e;
    /* AND A REFUSAL STAYS A REFUSAL: its status is the site's answer. */
    if (e instanceof HttpRefusal) throw e;
    const tail = stderr.trim().split("\n").slice(-3).join(" | ");
    throw new Error(`${e.message}${tail ? ` [browser said: ${tail}]` : ""}`);
  } finally {
    kill();
  }
}

/* Host and path only. The diagnostic list of "what the page did request" is
   printed on failure, and a query string is both noisy and the place a key
   lives. */
const shortUrl = (u) => { try { const x = new URL(u); return x.host + x.pathname; } catch { return redactUrl(String(u)).slice(0, 60); } };

async function waitForPageTarget(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let saw = [];
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      saw = list.map((t) => t.type);
      const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* the endpoint is up but the tab is not yet listed */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`the browser opened its port but never listed a page target (saw: ${saw.join(", ") || "nothing"})`);
}

async function waitForPort(port, timeoutMs, exitCode) {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < deadline) {
    if (exitCode() !== null) throw new Error(`the browser exited (code ${exitCode()}) before it opened port ${port}`);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return await res.json();
      last = `HTTP ${res.status}`;
    } catch (e) { last = e.message; }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`the browser never opened its debugging port ${port} (${last})`);
}

/** Open the socket, run `body(send, on)`, and always close it. */
export async function withSocket(wsUrl, WS, timeoutMs, body) {
  const ws = new WS(wsUrl);
  const pending = new Map();
  const listeners = new Map();
  let id = 0;

  /* EVERY DEVTOOLS CALL HAS A DEADLINE -- 2026-08-26.
   *
   * This promise used to settle only when the browser answered with a matching
   * id, or errored. There was no third outcome, so a browser that simply STOPPED
   * ANSWERING left it pending for ever. Nothing above it could recover: readBody
   * awaits this twelve times over, captureAll then awaits
   * `Promise.allSettled(bodies)`, and allSettled waits on the slowest of them
   * with no clock of its own. One wedged renderer therefore hung the entire
   * sweep, not the page -- the run sat there until the six-hour job wall or a
   * person cancelled it.
   *
   * Measured: mnsoy.com has now done exactly this on two separate runs, which
   * is what a deterministic hang looks like as opposed to a flaky network.
   *
   * A socket that has stopped answering is a FAILURE, and it has to be
   * reported as one. The ceiling is per call and deliberately well under the
   * page budget: Network.getResponseBody answers in milliseconds when it is
   * going to answer at all. Page.navigate is the ONE EXCEPTION and is passed
   * the page budget explicitly at both its call sites -- I claimed here that it
   * resolves when navigation starts and so never needs long, and eight sources
   * came back broken the next morning proving otherwise. This
   * can only ever end a wait sooner; it cannot suppress an answer that arrived
   * in time. */
  const callMs = Math.max(50, Math.min(timeoutMs, 20000));
  const send = (method, params, { callTimeoutMs = callMs, sessionId = null } = {}) =>
    new Promise((resolve, reject) => {
      const mid = ++id;
      const t = setTimeout(() => {
        pending.delete(mid);
        reject(new Error(`${method} did not answer in ${callTimeoutMs}ms — ` +
          `the browser stopped responding on this page`));
      }, callTimeoutMs);
      /* UNREF'D: this timer exists to end a wait, never to create one. Left
         referenced it holds the Node event loop open all by itself, so a
         process whose work is finished sits there until the longest
         outstanding deadline expires -- which turned a two-second test file
         into a hang. It still fires while anything else is running. */
      t.unref?.();
      pending.set(mid, {
        resolve: (v) => { clearTimeout(t); resolve(v); },
        reject: (e) => { clearTimeout(t); reject(e); },
      });
      try { ws.send(JSON.stringify(sessionId ? { id: mid, method, params, sessionId } : { id: mid, method, params })); }
      catch (e) { clearTimeout(t); pending.delete(mid); reject(e); }
    });
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  };

  ws.addEventListener("message", (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(`${m.error.message} (${m.error.code})`)) : resolve(m.result ?? {});
      return;
    }
    /* An event from a child target (an out-of-process frame or a worker the page
       session attached to) goes only to "child:" listeners, so a reader sees
       exactly the page's own events, as before (guardStopped attaches them). */
    const key = m.sessionId ? `child:${m.method}` : m.method;
    for (const fn of listeners.get(key) ?? []) fn(m.params, m.sessionId);
  });

  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("the devtools socket never opened")), timeoutMs);
    ws.addEventListener("open", () => { clearTimeout(t); resolve(); }, { once: true });
    ws.addEventListener("error", () => { clearTimeout(t); reject(new Error("the devtools socket errored")); }, { once: true });
  });

  try { return await body(send, on); }
  finally { try { ws.close(); } catch { /* already closed */ } }
}


/* WHAT FEEDS DOES THIS PAGE USE? — the question `capture` cannot ask.
 *
 * `capture` waits for ONE response whose URL you already know. That is right
 * for polling and exactly wrong for finding a board nobody has looked at: it
 * needs the DTN site id up front, so the site id has to come from somewhere
 * else first, and "somewhere else" was a human reading DevTools. Ag Partners
 * cost one screenshot. Ninety-two co-operatives cannot cost ninety-two.
 *
 * So this loads a page, lets it run, and reports EVERY response it made, with
 * the body of each one that could be a board. The site id stops being an input
 * and becomes an output.
 *
 * IT WAITS FOR QUIET, NOT FOR A MATCH. There is no target to match, so the end
 * condition is the network going idle -- `quietMs` with nothing new -- capped
 * by `timeoutMs`, because a page that polls its own board on a timer is never
 * quiet and would otherwise hold the batch until the job's own clock killed it.
 *
 * IT NEVER THROWS. A batch of thirty pages must not lose the twenty-nine that
 * worked because the thirtieth timed out, and what a failing page DID request
 * is usually the interesting part of why it failed.
 */
export async function captureAll({
  pageUrl, browser, timeoutMs = 45000, quietMs = 2500, maxBodyBytes = 400000,
  port = 0, spawnFn = spawn, WS = WebSocket, keep = looksLikeData,
  rescueMax = 3, rescueWaitMs = 1200, rescueNavMs = 8000, rescueBudgetMs = 25000,
  snapshotDom = false,
} = {}) {
  const responses = [];
  /* rec -> the unredacted URL. A Map rather than a field on the record, so it
     cannot be serialised, logged or returned by accident. */
  const raw = new Map();
  try {
    return await withBrowser({ browser, timeoutMs, port, spawnFn, WS }, async (send, on) => {
      await send("Network.enable", {});
      await send("Page.enable", {});
      await send("Network.setBlockedURLs", {
        urls: ["*.png", "*.jpg", "*.jpeg", "*.gif", "*.svg", "*.webp",
               "*.woff", "*.woff2", "*.ttf", "*.otf", "*.mp4", ...STOPPED_HOST_URLS],
      });

      let last = Date.now();
      const bodies = [];
      on("Network.responseReceived", (params) => {
        const url = params?.response?.url;
        if (!url || url.startsWith("data:")) return;
        last = Date.now();
        const mime = params.response.mimeType ?? "";
        const rec = { url: redactUrl(url), status: params.response.status, mime, body: null };
        responses.push(rec);
        /* THE RAW URL IS KEPT, AND IT NEVER LEAVES THIS FUNCTION.
           The rescue below has to re-request the exact thing the page asked
           for, and `rec.url` has already had the customer's key taken out of
           it. So the unredacted one is held here, off the record that gets
           returned and printed, and is dropped when this closure goes. */
        if (keep(url, mime)) {
          raw.set(rec, url);
          bodies.push(readBody(send, params.requestId, rec, maxBodyBytes));
        }
      });

      /* A PAGE THAT NEVER LOADED IS NOT A PAGE WITH NO BOARD.
       *
       * Both come back as zero recognised feeds, and across a batch of fifty-six
       * that is the difference between "this operator runs something we cannot
       * read yet" -- which is the queue -- and "their DNS is broken today",
       * which is a retry. Measured against a closed port: without this the
       * result was indistinguishable from a clean page with no feed on it.
       *
       * Page.navigate reports it in the reply, so it costs nothing to ask. */
      /* PAGE.NAVIGATE GETS THE PAGE'S OWN BUDGET, NOT THE PROTOCOL'S -- 2026-08-26.
       *
       * My own regression, caught on the first fetch after it shipped. The
       * per-call ceiling I added to stop a silent browser hanging the run is
       * twenty seconds, and I justified it by saying Page.navigate "resolves
       * when navigation STARTS, not when it finishes, so it does not
       * legitimately need twenty seconds". That is true of the protocol and
       * false of Chromium: a busy renderer does not answer the navigate call
       * either, and Premier Cooperative's page is one that takes longer than
       * twenty seconds to get that far. Eight sources that had read cleanly
       * for days came back "broken" -- and broken is the loudest word this
       * system has.
       *
       * Navigation is the one call whose duration is legitimately the PAGE's
       * rather than the protocol's, so it gets the page budget. Every other
       * call keeps the tight ceiling, which is where the hang actually was. */
      const nav = await send("Page.navigate", { url: pageUrl },
                             { callTimeoutMs: timeoutMs });
      const navError = nav?.errorText ?? null;

      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline && Date.now() - last < quietMs)
        await new Promise((r) => setTimeout(r, 100));

      /* AND A WALL ROUND THE WHOLE COLLECTION, not only round each call.
       *
       * Even with every devtools call bounded, a page with two hundred
       * responses whose bodies each retry twelve times can outlast any sane
       * page budget. The bodies that have arrived are kept; the ones still
       * outstanding are abandoned and SAID SO, because a body we gave up on
       * and a body that came back empty are different facts and the log has
       * to be able to tell them apart. */
      const bodyWallMs = Math.max(5000, Math.min(timeoutMs, 30000));
      let bodyWall = null;
      const settled = await Promise.race([
        Promise.allSettled(bodies).then(() => true),
        new Promise((r) => setTimeout(() => r(false), bodyWallMs)),
      ]);
      if (!settled)
        bodyWall = `gave up waiting for response bodies after ${bodyWallMs}ms; ` +
          `whatever had arrived by then is kept, the rest were abandoned`;

      /* THE RENDERED PAGE, ON REQUEST — 2026-09-26.
       *
       * Every response above is what the page FETCHED. A board that a script
       * draws into the document has a second face nobody has kept: the table
       * the reader actually sees. That is the specimen an adapter for a
       * JavaScript board has to be written against when the fetched JSON does
       * not carry the display rules (units, which rows are hidden, the column
       * order). It is opt-in and it goes BEFORE the rescue, because the rescue
       * navigates the page away and this would then read the wrong document.
       * The DOM is a string in memory; redaction is the caller's job, exactly
       * as it is for a body. Never throws: a page that will not answer has no
       * snapshot and says why. */
      let dom = null, domError = null;
      if (snapshotDom) {
        try {
          const ev = await Promise.race([
            send("Runtime.evaluate", {
              expression: "document.documentElement ? document.documentElement.outerHTML : ''",
              returnByValue: true }),
            new Promise((_, rej) => setTimeout(() => rej(new Error("Runtime.evaluate did not answer in 8000ms")), 8000)),
          ]);
          dom = String(ev?.result?.value ?? "").slice(0, maxBodyBytes);
          if (!dom) domError = "the page had no document to snapshot";
        } catch (e) { domError = e?.message ?? String(e); }
      }

      /* ---- THE RESCUE ------------------------------------------------------
       *
       * Measured 2026-08-22 on United Cooperative, Beaver Dam. discover found
       * `stonehedge.stonex.com/component/bids` carrying twenty-four Wisconsin
       * location ids, and the body came back:
       *
       *   No resource with given identifier found (-32000)
       *
       * Their page has NO IFRAME — the URL is written straight into their HTML
       * — and Barchart's `?module=futureMarketOverview&js=1` failed the same
       * way on the same page. Chromium does not keep every response body around
       * for the asking, and once it has let one go, -32000 is all there is.
       *
       * So ask again, as a page. These are ordinary GETs that return a document;
       * loaded as the top-level document the body is simply there, with no
       * protocol gymnastics and no second session to attach to.
       *
       * NOTHING IS FORGED. It is the same URL their own page requested, from
       * the same browser, moments later — the same principle the DTN sources
       * already run on. The key stays theirs and is never written down: the
       * URL used here came out of `raw`, and what gets returned is still the
       * redacted one.
       *
       * IT GOES LAST, AND IT IS CAPPED. Navigating replaces the page, so every
       * response above has already been recorded; and a page with thirty
       * unreadable resources must not turn into thirty extra loads. */
      /* MOST BOARD-LIKE FIRST, BECAUSE THE CAP IS REAL.
       *
       * This took them in arrival order, and on 2026-08-23 United Cooperative
       * had FIVE unreadable bodies against a cap of three. The three it spent
       * were the Barchart bundle, a second copy of it and a stylesheet; the one
       * thing worth having -- `stonehedge.stonex.com/component/bids` -- was
       * fourth in the queue and printed "not re-requested". The cap was right;
       * the order was not.
       *
       * Same shape of score discover uses for its candidate list: a board says
       * bid, cash, grain, market or component somewhere in its path, and a
       * stylesheet or a font says so too, in the other direction. */
      const boardish = (u) => {
        let n = 0;
        if (/\b(bid|bids|cash|grain|market|quote|price|component|cashgrid)\b/i.test(u)) n += 3;
        if (/\.(css|woff2?|ttf|otf|png|jpe?g|svg|gif|ico)(\?|$)/i.test(u)) n -= 5;
        if (/\.js(\?|$)/i.test(u)) n -= 1;
        return n;
      };
      const stuck = responses
        .filter((r) => raw.has(r) && r.body == null && r.bodyError && /^https?:/.test(raw.get(r) ?? ""))
        .sort((a, b) => boardish(raw.get(b)) - boardish(raw.get(a)));
      /* A CDP CALL THAT NEVER ANSWERS WILL WAIT FOR EVER, AND ONE DID.
       *
       * `send` resolves when a reply with a matching id arrives and has no
       * timeout of its own. `Page.navigate` to a page that hangs simply never
       * comes back. Measured 2026-08-23: a sweep of forty-four candidates was
       * killed by the job's 55-minute wall at page 24 of 44, stuck on
       * mnsoy.com/cash-bids/, and the twenty-three pages already read were only
       * recoverable because they had been printed as they went.
       *
       * The capture loop above is bounded by its own deadline. The rescue was
       * not bounded by anything. Every rescue call now races a clock, and the
       * whole rescue shares one budget, so a hostile page costs a known number
       * of seconds instead of a batch. */
      const within = (ms, label, p) => Promise.race([
        p,
        new Promise((_, rej) => setTimeout(() => rej(new Error(`${label} did not answer in ${ms}ms`)), ms)),
      ]);
      const rescueDeadline = Date.now() + rescueBudgetMs;

      for (const rec of stuck.slice(0, rescueMax)) {
        if (Date.now() > rescueDeadline) {
          rec.rescue = `not re-requested: the ${rescueBudgetMs}ms rescue budget for this page was spent`;
          continue;
        }
        try {
          const r = await within(rescueNavMs, "Page.navigate",
                                 send("Page.navigate", { url: raw.get(rec) }));
          if (r?.errorText) { rec.rescue = `navigation failed: ${r.errorText}`; continue; }
          await new Promise((res) => setTimeout(res, rescueWaitMs));
          const ev = await within(rescueNavMs, "Runtime.evaluate", send("Runtime.evaluate", {
            expression: "document.documentElement ? document.documentElement.outerHTML : ''",
            returnByValue: true,
          }));
          const text = String(ev?.result?.value ?? "");
          if (!text) { rec.rescue = "asked again as a page and it came back empty"; continue; }

          /* AN API ANSWERS A BROWSER DIFFERENTLY, AND THE ANSWER IS USELESS.
           *
           * Measured 2026-08-23. Navigating to Bushel's GetBidsList returned
           * `<h1>Whitelabel Error Page</h1> … status=404`; futures.bushelops.com
           * returned `not found`; AgriCharts returned `403 Forbidden`. All of
           * them arrived as 200-with-HTML and would have been recorded as that
           * feed's body — an error page wearing a board's URL.
           *
           * The original response said what it was. If it was JSON and what
           * came back is a document, the rescue did not find the same thing and
           * must not pretend it did. Refused, and the reason kept, because a
           * refusal nobody can see is what started this whole thread. */
          const wasJson = /json/i.test(rec.mime ?? "");
          if (wasJson && /^\s*<(?:!doctype|html)\b/i.test(text)) {
            rec.rescue = `re-requested as a page and got a ${text.length}-byte HTML document where the ` +
              `original was ${rec.mime} — an API answering a browser, not the board. Not used.`;
            continue;
          }
          rec.body = text.slice(0, maxBodyBytes);
          rec.truncated = text.length > maxBodyBytes;
          /* Said out loud, because a body obtained a different way is a
             different provenance and the next person must not think the first
             read worked. */
          rec.rescue = `body unreadable in the page (${rec.bodyError}); re-requested as a page and read ${text.length} bytes`;
        } catch (e) {
          rec.rescue = `re-request failed: ${e?.message ?? String(e)}`;
        }
      }
      if (stuck.length > rescueMax)
        for (const rec of stuck.slice(rescueMax))
          rec.rescue = `not re-requested: ${stuck.length} unreadable bodies on this page, cap is ${rescueMax}`;

      return { pageUrl, responses, navError, bodyWall,
               ...(snapshotDom ? { dom, domError } : {}),
               quiet: Date.now() - last >= quietMs };
    });
  } catch (e) {
    return { pageUrl, responses, navError: null, quiet: false, error: e.message };
  }
}

/* The body is not ready the instant the headers are, and a body that never
   arrives must not take the page down with it -- it is recorded as null and
   the URL is still reported, which is itself the finding for a feed that
   answered 403. */
/* WHY IT DID NOT ARRIVE IS THE WHOLE FINDING.
 *
 * This swallowed every error for twelve attempts and returned with `rec.body`
 * still null. Downstream that prints "NO BODY HANDED OVER", which reads exactly
 * like "the response was empty" — and those two need completely different next
 * moves.
 *
 * Measured 2026-08-22 on StoneHedge. discover found
 * `stonehedge.stonex.com/component/bids` on all three pages asked, with United
 * Cooperative's TWENTY-FOUR Wisconsin location ids sitting in the query string,
 * and every one reported no body. Nothing said whether the response was empty,
 * evicted, cross-origin, or something the renderer would not surrender — so the
 * only way on was to guess, and `--dump` could not help because it needs a body
 * it does not have.
 *
 * The error is kept now. A refusal that says WHICH refusal it was costs one
 * string and saves a run. */
export async function readBody(send, requestId, rec, maxBodyBytes, tries = 12, waitMs = 150) {
  let lastErr = null;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await send("Network.getResponseBody", { requestId });
      const text = r.base64Encoded
        ? Buffer.from(r.body, "base64").toString("utf8") : String(r.body);
      rec.body = text.slice(0, maxBodyBytes);
      rec.truncated = text.length > maxBodyBytes;
      /* AN EMPTY BODY IS AN ANSWER, and a different one from an unreadable
         body. Recorded so the two can never be read as the same thing. */
      if (text.length === 0) rec.bodyNote = "the response really was empty (0 bytes)";
      return;
    } catch (e) {
      lastErr = e?.message ?? String(e);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  rec.bodyError = lastErr ?? "no reason given";
  rec.bodyTries = tries;
}

/* Could this response be a price board?
 *
 * BY MIME AND BY SHAPE, because each one alone misses a whole family. Several
 * of these feeds are served as text/html or text/plain out of a `.php` or a
 * `.cfm`, so mime alone misses them; and matching on "the URL says bids"
 * misses every feed that calls itself `component`, `markets`, `q` or
 * `cashgrid`. Either signal is enough to keep the body -- this is a net, and
 * the cost of a false keep is a few kilobytes in a log while the cost of a
 * false drop is not finding the board at all.
 */
export const looksLikeData = (url, mime = "") => {
  if (/^(image|font|video|audio)\//.test(mime)) return false;
  if (/javascript|css/.test(mime)) return false;
  if (/json|xml|csv|text\/plain/.test(mime)) return true;
  return /(bid|bids|cash|grain|market|quote|price|feed|api|ajax|component|cashgrid)/i
    .test(String(url).replace(/[?&#].*$/, ""));
};
