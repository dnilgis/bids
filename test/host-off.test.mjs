/* A REFUSAL STICKS TO THE HOST, AND A HOST THAT SAYS NO IS SWITCHED OFF -- 2026-12-23.
 *
 * The real cases, from data/index.json on Dec 22 and 23:
 *   Landus   every board asked answered 429 on www.landus.ag and then, asked on
 *            its twin, 429 on landus.ag, at 15:12Z and again at 20:00Z. Counted
 *            per board at 5 boards a pass, it would take about 76 trading days
 *            to switch off.
 *   Nexus    35 of 35 boards: the page comes back, 54 KB, with no bid board on
 *            it ("not Nexus's board, or the page moved"). Not a 401, 403 or 429,
 *            so nothing ever stopped it.
 * Every page served here is synthetic: no staff name, email or phone.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, symlinkSync, copyFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { HostHold } from "../lib/breaker.mjs";
import { urlsFor } from "../lib/sources.mjs";
import { gateKey } from "../lib/hostgate.mjs";
import { slotsBefore } from "../lib/schedule.mjs";
import { hostOf, countedByHost, servedNoBoard, HostTally, nextHostRecord, applyHostOff, pruneHosts, hostBlocks,
         HOST_REFUSED_SLOTS_TO_STOP, HOST_EMPTY_SLOTS_TO_STOP } from "../lib/host-off.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
/* Dec 22's two read slots, 09:00 and 13:45 Central, and the next morning's. */
const S1 = "2026-12-22T15:00:00.000Z", S2 = "2026-12-22T19:45:00.000Z", S3 = "2026-12-23T15:00:00.000Z";

test("www.X and X are one host: the twin of a refused address is the same host, and a 429 holds both", () => {
  const landus = { url: "https://www.landus.ag/api/cash-bids?location=4", platform: "landus" };
  const urls = urlsFor(landus);
  assert.deepEqual(urls, ["https://www.landus.ag/api/cash-bids?location=4", "https://landus.ag/api/cash-bids?location=4"]);
  assert.equal(new Set(urls.map(gateKey)).size, 1, "both names are one host");
  assert.equal(hostOf(landus), "landus.ag");
  const hh = new HostHold();
  hh.hold("www.landus.ag", 429);
  assert.equal(hh.held("landus.ag"), true, "a 429 on www.landus.ag holds landus.ag");
  assert.equal(hh.held("WWW.LANDUS.AG"), true);
  hh.hold("api.dtn.com", 403);
  assert.equal(hh.held("api.dtn.com"), false, "a 403 still holds no shared host for the pass");
});

test("Landus: two refused slots in a row switch the host off; passes inside one slot are one answer", () => {
  const day = "2026-12-22";
  let r = nextHostRecord(undefined, "refused", S1, day, "landus.ag");
  assert.equal(r.rec.refusedSlots, 1); assert.equal(r.switched, false);
  /* five more passes in the same slot, all refused or not asked: still one */
  for (let i = 0; i < 5; i++) { r = nextHostRecord(r.rec, "refused", S1, day, "landus.ag"); assert.equal(r.rec.refusedSlots, 1); }
  r = nextHostRecord(r.rec, null, S1, day, "landus.ag");
  assert.equal(r.rec.refusedSlots, 1, "a pass that did not ask says nothing");
  r = nextHostRecord(r.rec, "refused", S2, day, "landus.ag");
  assert.equal(HOST_REFUSED_SLOTS_TO_STOP, 2);
  assert.equal(r.switched, true, "the second refused slot switches it off");
  assert.equal(r.rec.offSince, day);
  assert.match(r.rec.offWhy, /^turned off 2026-12-22: landus\.ag it refused us \(401, 403 or 429\) in 2 read slots in a row\. A refusal is a no/);
  assert.match(r.rec.offWhy, /stays listed/);
  /* it stays off through later refusals, and is not switched again */
  const r3 = nextHostRecord(r.rec, "refused", S3, "2026-12-23", "landus.ag");
  assert.equal(r3.switched, false); assert.equal(r3.rec.offSince, day);
  /* an answer in between breaks the run */
  let a = nextHostRecord(undefined, "refused", S1, day, "h");
  a = nextHostRecord(a.rec, "answered", S1, day, "h");
  assert.deepEqual(a.rec, { slot: S1, answer: "answered" }, "a board read in the slot: the slot answered");
  a = nextHostRecord(a.rec, "refused", S1, day, "h");
  assert.equal(a.rec.answer, "answered", "a later refusal in the same slot does not undo the answer");
  a = nextHostRecord(a.rec, "refused", S2, day, "h");
  assert.equal(a.rec.refusedSlots, 1); assert.equal(a.switched, false);
});

test("Nexus: a page served with no board, HOST_EMPTY_SLOTS_TO_STOP slots in a row, switches the host off", () => {
  const nexusErr = Object.assign(new Error(`no <section class="location"> in 54499 bytes: not Nexus's board, or the page moved`));
  assert.equal(servedNoBoard(nexusErr), true);
  assert.equal(servedNoBoard(Object.assign(new Error("x or the page moved"), { empty: true })), false,
    "a board that is there and empty is the elevator answering");
  assert.equal(servedNoBoard(new Error("could not read their page. https://x -> HTTP 500")), false);
  assert.equal(HOST_EMPTY_SLOTS_TO_STOP, 4);
  const slots = slotsBefore(Date.parse("2026-12-23T21:00:00Z"), 5).reverse().map((t) => new Date(t).toISOString());
  let rec;
  for (const [i, s] of slots.slice(0, 3).entries()) {
    const r = nextHostRecord(rec, "empty", s, s.slice(0, 10), "nexus.coop");
    rec = r.rec; assert.equal(r.switched, false); assert.equal(rec.emptySlots, i + 1);
  }
  const r4 = nextHostRecord(rec, "empty", slots[3], slots[3].slice(0, 10), "nexus.coop");
  assert.equal(r4.switched, true);
  assert.match(r4.rec.offWhy, /nexus\.coop it served its page with no bid board on it in 4 read slots in a row/);
  /* a refusal breaks an empty run and the other way round */
  const x = nextHostRecord({ slot: S1, answer: "empty", before: { refused: 0, empty: 2 }, refusedSlots: 0, emptySlots: 3 }, "refused", S2, "d", "h");
  assert.equal(x.rec.emptySlots, 0); assert.equal(x.rec.refusedSlots, 1);
});

test("the tally takes the best answer per host; partner feeds and local files are not counted", () => {
  const t = new HostTally();
  t.note("landus.ag", "refused"); t.note("landus.ag", "empty");
  t.note("api.dtn.com", "refused"); t.note("api.dtn.com", "answered"); t.note("api.dtn.com", "refused");
  t.note("x", null);
  assert.deepEqual(Object.fromEntries(t.entries()), { "landus.ag": "refused", "api.dtn.com": "answered" },
    "one DTN site's 403 among answers is not the host saying no");
  assert.equal(countedByHost({ platform: "emmert-cash-bids", url: "https://flshgrn.com/x" }), false);
  assert.equal(countedByHost({ platform: "bunge-email", url: "file://data/email/x" }), false);
  assert.equal(countedByHost({ platform: "landus", url: "https://www.landus.ag/" }), true);
  assert.equal(hostOf({ url: "https://api.example/x", browserPage: "https://www.coop.example/bids" }, "browser"), "coop.example");
});

test("switching off rides on the existing turn-off: every row on the host, listed, cleared once by a person", () => {
  const hosts = { "landus.ag": { slot: S2, answer: "refused", refusedSlots: 2, emptySlots: 0, offSince: "2026-12-22", offWhy: "turned off 2026-12-22: ..." } };
  const rows = [{ id: "landus-a", lat: 42 }, { id: "landus-b" }, { id: "other-c" }, { id: "landus-d", offSince: "2026-12-20", offWhy: "own count" }];
  const src = { "landus-a": {}, "landus-b": { refusalsClearedOn: "2026-12-23" }, "other-c": {}, "landus-d": {} };
  const hostOfRow = (r) => (r.id.startsWith("landus") ? "landus.ag" : "other.example");
  let res = applyHostOff(rows, hosts, (id) => src[id], hostOfRow, () => false);
  assert.deepEqual(res.off, ["landus-a"], "b is cleared and not asked yet; d is already off on its own count");
  assert.equal(rows[0].offHost, "landus.ag"); assert.equal(rows[0].offSince, "2026-12-22"); assert.equal(rows[0].lat, 42);
  assert.equal(rows[2].offSince, undefined);
  /* b is asked once and the host is still off: the clearing is used up */
  res = applyHostOff(rows, hosts, (id) => src[id], hostOfRow, (id) => id === "landus-b");
  assert.deepEqual(res.off, ["landus-b"]); assert.equal(rows[1].offClearedBy, "2026-12-23");
  assert.ok(hostBlocks(hosts["landus.ag"], src["landus-b"], rows[1]), "the used clearing does not clear it again");
  assert.equal(hostBlocks(hosts["landus.ag"], { refusalsClearedOn: "2026-12-24" }, rows[1]), null, "a newer one does");
  /* the host answers (after a person cleared a board): what it switched off is asked again */
  const answered = { "landus.ag": { slot: S3, answer: "answered" } };
  res = applyHostOff(rows, answered, (id) => src[id], hostOfRow);
  assert.deepEqual(res.back.sort(), ["landus-a", "landus-b"]);
  assert.equal(rows[0].offSince, undefined);
  assert.equal(rows[3].offSince, "2026-12-20", "a board off on its own count stays off");
  assert.deepEqual(Object.keys(pruneHosts({ a: { slot: S1, answer: "answered" }, b: { slot: S2, answer: "answered" }, c: { slot: S1, refusedSlots: 1 } }, S2)), ["b", "c"]);
});

/* ---- end to end: the real poll against a local host ---- */
function runPoll(T) {
  return new Promise((res) => {
    const c = spawn(process.execPath, ["scripts/poll.mjs"], { cwd: T, env: { ...process.env, READ_ALL: "1" } });
    let out = "";
    c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { out += d; });
    const t = setTimeout(() => c.kill("SIGKILL"), 100000);
    c.on("close", (code) => { clearTimeout(t); res({ code, out }); });
  });
}
function scratch(manifests, index) {
  const T = mkdtempSync(join(tmpdir(), "host-off-"));
  for (const d of ["scripts", "sources", "data"]) mkdirSync(join(T, d));
  copyFileSync(join(ROOT, "scripts/poll.mjs"), join(T, "scripts/poll.mjs"));
  symlinkSync(join(ROOT, "lib"), join(T, "lib"));
  if (existsSync(join(ROOT, "package.json"))) copyFileSync(join(ROOT, "package.json"), join(T, "package.json"));
  for (const m of manifests) writeFileSync(join(T, "sources", `${m.id}.json`), JSON.stringify(m, null, 2));
  if (index) writeFileSync(join(T, "data/index.json"), JSON.stringify(index));
  return T;
}
const readIndex = (T) => JSON.parse(readFileSync(join(T, "data/index.json"), "utf8"));
const unhold = (T) => {
  const idx = readIndex(T);
  for (const r of idx.sources) delete r.holdUntil;
  writeFileSync(join(T, "data/index.json"), JSON.stringify(idx));
};
const prevSlot = () => new Date(slotsBefore(Date.now(), 2)[1]).toISOString();

test("poll.mjs end to end (Landus): a refused address is not asked again on the same host, the second refused slot "
  + "switches the host off, and no board on it is asked after", { timeout: 300000 }, async () => {
  const seen = [];
  const srv = createServer((req, res) => {
    seen.push(req.url);
    res.writeHead(429, { "content-type": "text/html" });
    res.end("<html><body>Too many requests</body></html>");
  });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  try {
    const base = JSON.parse(readFileSync(join(ROOT, "sources/adellcoop-adell.json"), "utf8"));
    const a = { ...base, id: "landuslike-a", url: `http://127.0.0.1:${port}/api/cash-bids?location=4`,
                altUrls: [`http://127.0.0.1:${port}/twin/api/cash-bids?location=4`] };
    const b = { ...base, id: "landuslike-b", url: `http://127.0.0.1:${port}/api/cash-bids?location=129` };
    /* The slot before this one already refused, as Landus's 15:12Z read did. */
    const T = scratch([a, b], { sources: [], hosts: { "127.0.0.1": { slot: prevSlot(), answer: "refused",
      before: { refused: 0, empty: 0 }, refusedSlots: 1, emptySlots: 0 } } });
    const p1 = await runPoll(T);
    assert.equal(seen.filter((u) => u.includes("location=4")).length, 1, `the twin of a refused address was asked: ${seen.join(", ")}`);
    const idx = readIndex(T);
    const ra = idx.sources.find((r) => r.id === a.id);
    assert.match(ra?.error ?? "", /twin\/api\/cash-bids\?location=4 -> not asked: (127\.0\.0\.1 refused us on this board's other address|127\.0\.0\.1 answered 429)/, p1.out.slice(-2000));
    assert.equal(idx.hosts["127.0.0.1"].offSince, new Date().toISOString().slice(0, 10), p1.out.slice(-2000));
    assert.match(p1.out, /::warning title=127\.0\.0\.1 turned off::turned off .*in 2 read slots in a row/);
    for (const id of [a.id, b.id]) {
      const r = idx.sources.find((x) => x.id === id);
      assert.equal(r.offHost, "127.0.0.1", id);
      assert.match(r.offWhy, /A refusal is a no/);
    }
    /* next pass, holds run out: nothing on the host is asked, a board new since then included; all stay listed */
    const c = { ...base, id: "landuslike-c", url: `http://127.0.0.1:${port}/api/cash-bids?location=58` };
    writeFileSync(join(T, "sources", `${c.id}.json`), JSON.stringify(c, null, 2));
    unhold(T);
    const asked = seen.length;
    const p2 = await runPoll(T);
    assert.equal(seen.length, asked, `a board on a switched-off host was asked: ${seen.slice(asked).join(", ")}\n${p2.out.slice(-1500)}`);
    const idx2 = readIndex(T);
    for (const id of [a.id, b.id]) assert.equal(idx2.sources.find((x) => x.id === id)?.notAsked, "turned off", id);
    assert.equal(idx2.sources.find((x) => x.id === c.id)?.offHost, "127.0.0.1", "the new board is off with its host");
    /* a person clears one board: it is asked once; still refused, so it is off again and the clearing is used */
    a.refusalsClearedOn = idx2.hosts["127.0.0.1"].offSince;
    writeFileSync(join(T, "sources", `${a.id}.json`), JSON.stringify(a, null, 2));
    unhold(T);
    await runPoll(T);
    assert.equal(seen.length, asked + 1, "the cleared board is asked once, on one address");
    const ra3 = readIndex(T).sources.find((x) => x.id === a.id);
    assert.equal(ra3.offClearedBy, a.refusalsClearedOn);
    assert.ok(ra3.offSince);
    unhold(T);
    await runPoll(T);
    assert.equal(seen.length, asked + 1, "the used clearing does not ask it again");
  } finally { srv.close(); }
});

test("poll.mjs end to end (Nexus): a page with no bid board on the fourth slot in a row switches the host off",
  { timeout: 200000 }, async () => {
  const seen = [];
  /* Synthetic: the shape of their page without the board, no names, no numbers. */
  const page = `<!doctype html><html><head><title>Cash Bids</title></head><body><header><nav>Home Grain Agronomy</nav></header>`
    + `<main><h1>Cash Bids</h1><p>${"Content is loading. ".repeat(60)}</p></main></body></html>`;
  const srv = createServer((req, res) => { seen.push(req.url); res.writeHead(200, { "content-type": "text/html" }); res.end(page); });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  try {
    const base = JSON.parse(readFileSync(join(ROOT, "sources/nexus-marblerockia.json"), "utf8"));
    const a = { ...base, url: `http://127.0.0.1:${port}/cash-bids/` };
    const T = scratch([a], { sources: [], hosts: { "127.0.0.1": { slot: prevSlot(), answer: "empty",
      before: { refused: 0, empty: 2 }, refusedSlots: 0, emptySlots: 3 } } });
    const p1 = await runPoll(T);
    assert.ok(seen.length >= 1);
    const idx = readIndex(T);
    const r = idx.sources.find((x) => x.id === a.id);
    assert.match(r.error ?? "", /or the page moved/, p1.out.slice(-1500));
    assert.equal(idx.hosts["127.0.0.1"].emptySlots, 4);
    assert.ok(idx.hosts["127.0.0.1"].offSince, p1.out.slice(-1500));
    assert.equal(r.offHost, "127.0.0.1");
    const asked = seen.length;
    await runPoll(T);
    assert.equal(seen.length, asked, "not asked again");
    assert.equal(readIndex(T).sources.find((x) => x.id === a.id)?.notAsked, "turned off");
  } finally { srv.close(); }
});
