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
 * Following matches fetch's rules (WHATWG fetch, as Node's undici implements it):
 * at most 20 hops; 303, and 301/302 after a POST, become a GET without a body;
 * a hop to another origin drops Authorization, Cookie and Proxy-Authorization.
 * The answer carries the final address in `url` and `redirected`, as fetch's does.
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
const CROSS_ORIGIN_DROP = ["authorization", "cookie", "proxy-authorization"];

const urlOf = (input) => (typeof input === "string" ? input : input?.url ?? String(input));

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
    const location = status >= 300 && status < 400 ? res.headers?.get?.("location") : null;
    if (!location) {
      if (hop > 0) {
        try { Object.defineProperty(res, "url", { value: url, configurable: true }); } catch {}
        try { Object.defineProperty(res, "redirected", { value: true, configurable: true }); } catch {}
      }
      return res;
    }
    if (hop >= MAX_HOPS) throw new TypeError(`fetch failed: more than ${MAX_HOPS} redirects from ${urlOf(input)}`);
    const next = new URL(location, url).href;
    const stopped = stoppedHostOf(next);
    try { await res.body?.cancel?.(); } catch {}
    if (stopped) throw new StoppedHostError(stopped, next, url);
    headers ??= new Headers(opts.headers ?? {});
    if (status === 303 || ((status === 301 || status === 302) && method === "POST")) {
      if (method !== "HEAD") method = "GET";
      body = undefined;
      for (const h of ["content-type", "content-length", "content-encoding", "content-language", "content-location"]) headers.delete(h);
    }
    if (new URL(next).origin !== new URL(url).origin) for (const h of CROSS_ORIGIN_DROP) headers.delete(h);
    url = next;
    current = next;
  }
}
