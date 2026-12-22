/* ONE REQUEST AT A TIME PER HOST, TEN SECONDS APART (lib/hostgate.mjs; owner, Dec 22, 2026:
 * "I don't want to hammer anyone's site for basis, slow the reading down"). Every clock is an argument. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HostGate, HOST_GAP_MS, gateKey } from "../lib/hostgate.mjs";
import { isSkip } from "../lib/breaker.mjs";

/* A fake clock: sleep moves it, and a request takes `ms` of it. */
function clock() {
  let t = 1_000_000;
  return { now: () => t, sleep: async (ms) => { t += ms; }, spend: (ms) => { t += ms; } };
}

test("the gap is ten seconds, and a site's two spellings are one host", () => {
  assert.equal(HOST_GAP_MS, 10_000);
  assert.equal(gateKey("https://www.Example.com/a"), "example.com");
  assert.equal(gateKey("https://example.com/b"), "example.com");
});

test("requests to one host start at least ten seconds after the last one ended; other hosts do not wait", async () => {
  const c = clock();
  const g = new HostGate({ now: c.now, sleep: c.sleep });
  const starts = [];
  const ask = (url) => g.run([url], async () => { starts.push([gateKey(url), c.now()]); c.spend(1500); });
  await ask("https://api.dtn.com/1");
  await ask("https://www.landus.ag/1");
  await ask("https://api.dtn.com/2");
  await ask("https://api.dtn.com/3");
  const dtn = starts.filter(([h]) => h === "api.dtn.com").map(([, t]) => t);
  for (let i = 1; i < dtn.length; i++) assert.ok(dtn[i] - dtn[i - 1] >= 10_000 + 1500, `gap ${dtn[i] - dtn[i - 1]}`);
  assert.equal(starts[1][1] - starts[0][1], 1500, "another host did not wait for the first");
  assert.equal(g.asked.get("api.dtn.com"), 3);
});

test("one at a time: two workers on one host never overlap", async () => {
  const g = new HostGate({ gapMs: 20 });
  let inFlight = 0, most = 0;
  const work = () => g.run(["https://x.agricharts.com/a"], async () => {
    inFlight++; most = Math.max(most, inFlight);
    await new Promise((r) => setTimeout(r, 15));
    inFlight--;
  });
  await Promise.all([work(), work(), work()]);
  assert.equal(most, 1);
});

test("a wait the pass has no time for is a skip, not a request", async () => {
  const c = clock();
  const g = new HostGate({ now: c.now, sleep: c.sleep });
  let asked = 0;
  await g.run(["https://bushel.example/a"], async () => { asked++; });
  await assert.rejects(g.run(["https://bushel.example/b"], async () => { asked++; }, { budgetLeftMs: () => 12_000 }),
    (e) => isSkip(e) && /requests to one host are 10 seconds apart/.test(e.message));
  assert.equal(asked, 1);
});

test("a planted burst is caught: without the gate the same calls start together", async () => {
  const c = clock();
  const starts = [];
  for (const u of ["https://api.dtn.com/1", "https://api.dtn.com/2"]) starts.push(c.now());
  assert.equal(starts[1] - starts[0], 0, "the ungated case is a burst");
  const g = new HostGate({ now: c.now, sleep: c.sleep });
  const gated = [];
  for (const u of ["https://api.dtn.com/1", "https://api.dtn.com/2"]) await g.run([u], async () => { gated.push(c.now()); });
  assert.ok(gated[1] - gated[0] >= 10_000);
});

test("the poll asks every page through the gate: plain requests, browser loads and the shared quote pages", () => {
  const poll = readFileSync(new URL("../scripts/poll.mjs", import.meta.url), "utf8");
  assert.match(poll, /const hostGate = new HostGate\(\);/);
  assert.match(poll, /await hostGate\.run\(\[url\], \(\) => \{\n\s*deadline \?\?= fetchDeadline\(\);/);
  assert.match(poll, /got = await hostGate\.run\(\[s\.browserPage, s\.url\], \(\) => \{/);
  assert.match(poll, /await hostGate\.run\(\[u\], \(\) => fetchWithin\(u, /);
  /* and nothing else in the read path fetches around it */
  const calls = poll.match(/fetchWithin\(/g) ?? [];
  assert.equal(calls.length, 3, "a request that does not go through the gate (the paste, our own worker, is the third)");
});
