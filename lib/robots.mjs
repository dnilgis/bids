/* ROBOTS.TXT, ASKED BEFORE A PAGE IS -- 2026-12-22.
 *
 * One reader for the readers that visit pages a person did not name: the
 * discover sweep loads elevator home pages and their board pages in a browser,
 * and it had no robots check at all (the audit, Dec 21). urlfinder and
 * capture-pages already asked; this is the same rule for the sweep.
 *
 * RFC 9309: the group naming our token ("agsist", the start of every label in
 * lib/ua.mjs) wins over "*"; the longest matching rule wins, and Allow wins a
 * tie; "*" and "$" in a rule are honoured. A robots.txt that is not there (4xx)
 * allows everything. One that cannot be read (5xx, or no answer) is treated as
 * "do not read this site" for the run, which is what the RFC says for 5xx and
 * the cautious reading of a timeout. A 401 or 403 on robots.txt itself is the
 * site saying no, so it disallows too. */
import { UA, ROBOTS_TOKEN } from "./ua.mjs";
import { stoppedHostOf } from "./stopped-hosts.mjs";

/* EVERY NAME WE GO BY -- 2026-12-22. A site that writes a group for us may name
 * any part of the label it saw in its log: "AGSIST/1.0", "AGSIST",
 * "agsist-bidreader", or the bare token. Each of those groups is ours, in any
 * letter case. (The first version matched only a prefix of "agsist", so a
 * `User-agent: agsist-bidreader` / `Disallow: /` was ignored.) */
export function ourNames(token = ROBOTS_TOKEN, label = UA) {
  const head = String(label).split("(")[0].trim().split(/\s+/).filter(Boolean);
  const out = new Set();
  for (const n of [...(Array.isArray(token) ? token : [token]), ...head]) {
    const v = String(n).toLowerCase();
    if (!v) continue;
    out.add(v);
    out.add(v.split("/")[0]);
  }
  return [...out];
}

/** Does the robots.txt agent `a` (lower case) name us? */
function namesUs(a, names) {
  const base = a.split("/")[0];
  return names.some((n) => n === a || n === base || n.startsWith(a));
}

/** The rules that apply to us, from a robots.txt body. */
export function groupsFor(robotsTxt, token = ROBOTS_TOKEN) {
  const groups = [];
  let cur = null, lastWasAgent = false;
  for (const raw of String(robotsTxt ?? "").split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const m = line.match(/^(user-agent|disallow|allow)\s*:\s*(.*)$/i);
    if (!m) continue;
    const field = m[1].toLowerCase(), value = m[2].trim();
    if (field === "user-agent") {
      if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (field === "disallow" && !value) continue;
    cur.rules.push({ allow: field === "allow", value });
  }
  const names = ourNames(token);
  const ours = groups.filter((g) => g.agents.some((a) => a !== "*" && a && namesUs(a, names)));
  const pick = ours.length ? ours : groups.filter((g) => g.agents.includes("*"));
  return pick.flatMap((g) => g.rules);
}

/** May we read `path` (path plus query) under this robots.txt? */
export function pathAllowedFor(robotsTxt, path, token = ROBOTS_TOKEN) {
  const p = path || "/";
  let best = null;
  for (const r of groupsFor(robotsTxt, token)) {
    const re = new RegExp("^" + r.value.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
    if (!re.test(p)) continue;
    if (!best || r.value.length > best.value.length || (r.value.length === best.value.length && r.allow)) best = r;
  }
  return !best || best.allow;
}

/** robots.txt for one origin, once per run (`cache` is a Map). */
export async function robotsFor(origin, cache, fetchImpl = fetch) {
  if (cache.has(origin)) return cache.get(origin);
  let r;
  /* A stopped host is never asked, not even for robots.txt, and a redirect is
     followed by hand so that one cannot lead there either (lib/stopped-hosts.mjs). */
  const stopped = stoppedHostOf(origin);
  if (stopped) {
    r = { text: "", status: 0, closed: true, error: `${stopped} is a host we stopped reading` };
    cache.set(origin, r);
    return r;
  }
  try {
    let url = origin + "/robots.txt", res;
    for (let hop = 0; ; hop++) {
      res = await fetchImpl(url, { headers: { "user-agent": UA }, redirect: "manual",
                                   signal: AbortSignal.timeout(15000) });
      const to = res.status >= 300 && res.status < 400 && res.headers?.get?.("location");
      if (!to) break;
      if (hop >= 5) throw new Error("robots.txt redirected more than five times");
      url = new URL(to, url).href;
      const h = stoppedHostOf(url);
      if (h) throw new Error(`robots.txt redirects to ${h}, a host we stopped reading`);
    }
    const refused = res.status === 401 || res.status === 403 || res.status === 429;
    r = { text: res.ok ? String(await res.text()).slice(0, 200000) : "", status: res.status,
          closed: res.status >= 500 || refused };
  } catch (e) {
    r = { text: "", status: 0, closed: true, error: String(e?.message ?? e).slice(0, 200) };
  }
  cache.set(origin, r);
  return r;
}

/** { ok, why } for one URL. */
export async function mayRead(url, cache, fetchImpl = fetch) {
  let u;
  try { u = new URL(url); } catch { return { ok: false, why: "not a URL" }; }
  const r = await robotsFor(u.origin, cache, fetchImpl);
  if (r.closed)
    return { ok: false, why: `${u.host}/robots.txt could not be read (${r.status || r.error}), so the site is not read this run` };
  if (!pathAllowedFor(r.text, u.pathname + u.search))
    return { ok: false, why: `${u.host}/robots.txt disallows ${u.pathname}` };
  return { ok: true, why: "" };
}
