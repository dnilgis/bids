/* HOSTS NO READER OF OURS ASKS -- 2026-12-22.
 *
 * The owner stopped reading every board on gradable.com (lib/sources.mjs
 * PLATFORM_STOPPED.gradable). Stopping the platform keeps the poller and the
 * gradable scripts away, but a browser asked for some other page still loads
 * what that page embeds and follows where it redirects: an ADM or POET page the
 * discover sweep asks (adm.com, poet.com, *.poetgrain.com) can frame or forward
 * to poet.gradable.com or adm.gradable.com. So the host itself is closed:
 *   - every browser read blocks these URLs (lib/cdp.mjs, Network.setBlockedURLs),
 *     main document, frames, scripts, XHR and redirects alike;
 *   - the sweep never starts on, or follows to, one of them (scripts/discover.mjs);
 *   - robots.txt is never fetched from one, nor followed there by a redirect
 *     (lib/robots.mjs). */
export const STOPPED_HOSTS = ["gradable.com"];

/* Chrome's URL patterns: the bare host and every subdomain, any scheme, with or
   without a port ("*://*.gradable.com/*" does not match "poet.gradable.com:8443/"). */
export const STOPPED_HOST_URLS = STOPPED_HOSTS.flatMap((h) => [`*://${h}/*`, `*://*.${h}/*`, `*://${h}:*`, `*://*.${h}:*`]);

/** The stopped host a URL is on (itself or a subdomain), or null. */
export function stoppedHostOf(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase().replace(/\.$/, ""); } catch { return null; }
  return STOPPED_HOSTS.find((h) => host === h || host.endsWith("." + h)) ?? null;
}
