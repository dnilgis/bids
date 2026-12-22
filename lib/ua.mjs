/* WHO WE SAY WE ARE, IN ONE PLACE -- 2026-12-22.
 *
 * Every request this repository makes names itself as AGSIST (B16): the poll,
 * the browser lane, the sweeps and every probe. Never a browser's label, never
 * a disguise, never nothing. "agsist-bidreader" stays on it because that is the
 * name operators have seen in their logs since August, and the address says
 * how to reach us.
 *
 * test/honest-agents.test.mjs fails if any reader sends a browser-like label or
 * one without AGSIST/1.0. A refusal (401, 403, 429, a bot check) is a no; no
 * reader here tries another label to get past one. */
export const UA = "AGSIST/1.0 agsist-bidreader (+https://agsist.com; posted bid)";

/* The token a robots.txt group would name us by. */
export const ROBOTS_TOKEN = "agsist";
