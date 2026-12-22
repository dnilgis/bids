/* THE ONE WAY A READER OF OURS ASKS THE NETWORK -- 2026-12-22.
 *
 * safeFetch(url, opts, impl) is fetch with two differences, and only two:
 *   1. a URL on a host we stopped reading (lib/stopped-hosts.mjs: gradable.com)
 *      is refused before anything is sent: StoppedHostError, no request;
 *   2. redirects are followed HERE, one hop at a time, so a page on an allowed
 *      host that answers 301/302/303/307/308 toward a stopped host is refused at
 *      that hop instead of being followed by the runtime.
 * Everything else is the caller's: headers (UA), signal and deadline, method,
 * body, and the caller's own `redirect` choice. "manual" and "error" are passed
 * through unchanged after the host check, exactly as fetch would treat them; a
 * caller that follows redirects itself already sees every hop.
 *
 * Following matches fetch's rules (WHATWG fetch, as Node's undici implements it),
 * and test/fetch-guard.test.mjs compares the two on a local server case by case:
 *   - only 301, 302, 303, 307 and 308 with a Location are followed; any other
 *     answer, a 300 or a redirect with no Location included, is handed back;
 *   - the Location's bytes are read as UTF-8, resolved against the current URL,
 *     and must be http or https; one ending in a space or tab fails, as it
 *     does in fetch; an empty one is the same URL again, which
 *     ends at the hop limit as fetch's does;
 *   - at most 20 redirects, then TypeError("fetch failed"), as fetch fails;
 *   - 301/302 after a POST, and 303 after anything but GET or HEAD, become a GET
 *     with no body and no body headers; a 303 after GET or HEAD keeps everything;
 *   - a hop to another origin drops Authorization, Cookie and Proxy-Authorization;
 *   - the answer carries the final address, without its #fragment, in `url`,
 *     and `redirected`, as fetch's does.
 *
 * test/fetch-guard.test.mjs fails on any reader that calls fetch() or launches a
 * browser without this (or lib/cdp.mjs, whose block lists carry the same hosts). */
import { stoppedHostOf } from "./stopped-hosts.mjs";

export class StoppedHostError extends Error {
  constructor(host, url, via = null) {
    super(via ? `${via} redirects to ${host}, a host we stopped reading; not followed`
              : `${host} is a host we stopped reading; ${url} is not asked`);
    this.name = "StoppedHostError";
    this.host = host;
    this.url = url;
  }
}

const MAX_HOPS = 20;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const CROSS_ORIGIN_DROP = ["authorization", "cookie", "proxy-authorization", "host"];
const BODY_HEADERS = ["content-type", "content-length", "content-encoding", "content-language", "content-location"];

const urlOf = (input) => (typeof input === "string" ? input : input?.url ?? String(input));
/* fetch's own failure shape: TypeError("fetch failed") with the reason as its cause. */
const failed = (why) => new TypeError("fetch failed", { cause: new TypeError(why) });
/* A Location's bytes arrive as Latin-1 characters; fetch reads them as UTF-8. */
const decodeLocation = (v) => (/[^\x00-\x7f]/.test(v) ? Buffer.from(v, "latin1").toString("utf8") : v);
const withoutHash = (u) => { const x = new URL(u); x.hash = ""; return x.href; };

export async function safeFetch(input, opts = {}, impl = globalThis.fetch) {
  let url = urlOf(input);
  const first = stoppedHostOf(url);
  if (first) throw new StoppedHostError(first, url);
  const mode = opts.redirect ?? "follow";
  if (mode !== "follow") return impl(input, opts);

  let method = String(opts.method ?? "GET").toUpperCase();
  let body = opts.body;
  let headers = null;          /* the caller's own object until a hop has to change it */
  let current = input;
  for (let hop = 0; ; hop++) {
    const res = await impl(current, hop === 0 ? { ...opts, redirect: "manual" }
                                              : { ...opts, method, body, headers, redirect: "manual" });
    const status = res?.status ?? 0;
    const raw = REDIRECTS.has(status) ? res.headers?.get?.("location") ?? null : null;
    if (raw === null) {
      if (hop > 0) {
        try { Object.defineProperty(res, "url", { value: withoutHash(url), configurable: true }); } catch {}
        try { Object.defineProperty(res, "redirected", { value: true, configurable: true }); } catch {}
      }
      return res;
    }
    /* fetch fails on a Location that ends in a space or tab (leading ones never
       arrive: the header parser strips them); so do we, before any hop. */
    if (/[ \t]$/.test(raw)) throw failed("Invalid URL");
    let next;
    try { next = new URL(decodeLocation(raw), url); } catch { throw failed("Invalid URL"); }
    if (next.protocol !== "http:" && next.protocol !== "https:") throw failed("URL scheme must be a HTTP(S) scheme");
    if (hop >= MAX_HOPS) throw failed("redirect count exceeded");
    if (!next.hash) next.hash = new URL(url).hash;
    const stopped = stoppedHostOf(next.href);
    try { await res.body?.cancel?.(); } catch {}
    if (stopped) throw new StoppedHostError(stopped, next.href, url);
    headers ??= new Headers(opts.headers ?? {});
    if (((status === 301 || status === 302) && method === "POST") || (status === 303 && method !== "GET" && method !== "HEAD")) {
      method = "GET";
      body = undefined;
      for (const h of BODY_HEADERS) headers.delete(h);
    }
    if (next.origin !== new URL(url).origin) for (const h of CROSS_ORIGIN_DROP) headers.delete(h);
    url = next.href;
    current = next.href;
  }
}
