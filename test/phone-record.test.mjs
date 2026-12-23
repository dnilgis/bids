/* NO PHONE IS PUBLISHED WITHOUT ITS CLEAN SOURCE RECORDED -- 2026-12-23.
 *
 * Owner rule (Dec 21 and 22): phones only from clean sources (the elevator's own
 * page, a state licence roll), each with its source recorded. An exposure audit
 * on Dec 23 found 24 manifest phones with none of the recorded sources; 23 are
 * held here (no phone shown, location kept) and one, Central Missouri Agri
 * Service at Marshall, keeps its number because its manifest names the Missouri
 * licence row that carries the same number.
 * Every number in this file is a fictional 555-01xx number.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, readdirSync, mkdtempSync, mkdirSync, symlinkSync, copyFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { phoneRecordOf, loadPhoneContext, recordedPhone } from "../lib/phone-record.mjs";
import { manifestPhones, followIndex } from "../lib/phone-column.mjs";
import { digits10 } from "../lib/roster-phones.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ctx = loadPhoneContext(ROOT);
const readJ = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
const isManifest = (j) => j && typeof j === "object" && !Array.isArray(j) && typeof j.id === "string" && "operator" in j && "platform" in j;
const manifests = () => [
  ...readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json")).map((f) => ["sources/" + f, readJ(join(ROOT, "sources", f))]),
  ...readdirSync(ROOT).filter((f) => f.endsWith(".json") && !/^package(-lock)?\.json$/.test(f)).map((f) => [f, readJ(join(ROOT, f))]),
].filter(([, j]) => isManifest(j));

test("every phone a manifest publishes has a recorded clean source", () => {
  const all = manifests();
  assert.ok(all.length > 1000, `manifests read: ${all.length}`);
  const bad = all.filter(([, m]) => digits10(m.phone) && !phoneRecordOf(m, ctx)).map(([p]) => p);
  assert.deepEqual(bad, [], `published phones with no recorded source (hold them, or record where each was printed): ${bad.join(", ")}`);
  /* and every kind of record names where and, where it can, when */
  for (const [p, m] of all) {
    const r = phoneRecordOf(m, ctx);
    if (!r) continue;
    assert.ok(["own-site", "licence-roll", "operator-published", "manifest-note"].includes(r.kind), p);
    assert.ok(r.url || r.roll, `${p}: a record names a page or a roll`);
    if (r.kind !== "manifest-note") assert.match(String(r.readOn), /^\d{4}-\d\d-\d\d$/, `${p}: dated`);
  }
});

test("the 23 held boards keep their place and show no phone", () => {
  const held = ["aceethanol-stanley", "agpartners-bellechester", "agpartners-cannonfalls", "agpartners-elgin", "agpartners-eyota",
    "agpartners-goodhue", "agpartners-lakecity", "agpartners-lewiston", "agpartners-pineisland", "agpartners-stewartville",
    "agpartners-traverse", "agpartners-viola", "agpartners-wanamingo", "boyceville", "bunge-ladoga-email",
    "centralcommodities-stanberry", "coopelev-coopelev", "fivestar-newhampton", "flashgrain-granton", "flashgrain-thorp",
    "newcoop-cainsville", "sunriseag-buckman", "westfieldspecialtygrains-westfield"];
  for (const id of held) {
    const m = readJ(join(ROOT, "sources", `${id}.json`));
    assert.ok(m, `${id} is still a source`);
    assert.equal(m.phone, null, `${id}: held`);
    assert.ok(m.location && m.state, `${id}: its place is kept`);
  }
  const groups = readJ(join(ROOT, "geocodes/roster-phone-groups.json")).groups.flat();
  for (const id of held) assert.ok(groups.includes("src:" + id), `${id}: its number's equality stays for the map (no digits)`);
  const cmas = readJ(join(ROOT, "sources/centralmissouriagriservice-marshall.json"));
  assert.equal(phoneRecordOf(cmas, ctx)?.kind, "licence-roll", "the licence roll it names carries its number");
});

test("the record: each clean source, and nothing else", () => {
  const note = { id: "x", phone: "608-555-0143", url: "https://coop.example/bids",
    note: "Address and phone are the operator's own, from https://coop.example/contact read 2026-12-20." };
  assert.deepEqual(phoneRecordOf(note, {}), { kind: "manifest-note", url: "https://coop.example/contact", readOn: "2026-12-20" });
  const none = { id: "y", phone: "608-555-0144", url: "https://coop.example/bids", note: "Read from their board." };
  assert.equal(phoneRecordOf(none, {}), null);
  assert.equal(recordedPhone(none, {}), null);
  const roll = { id: "z", phone: "(608) 555-0145", url: "https://coop.example/", registryId: "reg:WI|coop|town" };
  const rctx = { registry: { "WI|coop|town": { phone: "608.555.0145", source: "registry-wi" } }, registryOn: "2026-12-22" };
  assert.deepEqual(phoneRecordOf(roll, rctx), { kind: "licence-roll", roll: "registry-wi", registryId: "WI|coop|town", readOn: "2026-12-22" });
  assert.equal(phoneRecordOf({ ...roll, phone: "608-555-0146" }, rctx), null, "a roll that prints another number records nothing");
  const own = { id: "w", phone: "608-555-0147", website: "https://coop.example/", url: "https://coop.example/bids",
    phoneSource: { kind: "own-site", url: "https://coop.example/contact", readOn: "2026-12-22", label: "Grain Office" } };
  assert.equal(phoneRecordOf(own, { ownSite: { hosts: {} } }), null, "an own-site phone the run's record does not back is not recorded");
  /* the guard: an unrecorded number leaves the index, a recorded one stays */
  const idx = { sources: [{ id: "x", phone: "608-555-0143" }, { id: "y", phone: "608-555-0144" }] };
  followIndex(idx, manifestPhones([note, none], {}));
  assert.deepEqual(idx.sources.map((r) => r.phone), ["608-555-0143", null]);
});

test("the guard's rule over the real index leaves no phone without a recorded source", () => {
  const idx = readJ(join(ROOT, "data/index.json"));
  if (!idx) return assert.fail("data/index.json is not in this checkout");
  const all = manifests().map(([, m]) => m);
  followIndex(idx, manifestPhones(all, ctx));
  const byId = new Map(all.map((m) => [m.id, m]));
  const left = idx.sources.filter((r) => digits10(r.phone) && !phoneRecordOf(byId.get(r.id), ctx)).map((r) => r.id);
  assert.deepEqual(left, []);
});

/* ---- end to end: the poll writes the record beside the number, and holds the rest ---- */
function runPoll(T) {
  return new Promise((res) => {
    const c = spawn(process.execPath, ["scripts/poll.mjs"], { cwd: T, env: { ...process.env, READ_ALL: "1" } });
    let out = "";
    c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { out += d; });
    const t = setTimeout(() => c.kill("SIGKILL"), 100000);
    c.on("close", (code) => { clearTimeout(t); res({ code, out }); });
  });
}

test("poll.mjs copies each phone's record onto its index row, and holds a phone with none", { timeout: 200000 }, async () => {
  const srv = createServer((req, res) => { res.writeHead(500); res.end("down"); });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  const T = mkdtempSync(join(tmpdir(), "phone-record-"));
  try {
    for (const d of ["scripts", "sources", "data"]) mkdirSync(join(T, d));
    copyFileSync(join(ROOT, "scripts/poll.mjs"), join(T, "scripts/poll.mjs"));
    symlinkSync(join(ROOT, "lib"), join(T, "lib"));
    if (existsSync(join(ROOT, "package.json"))) copyFileSync(join(ROOT, "package.json"), join(T, "package.json"));
    const base = JSON.parse(readFileSync(join(ROOT, "sources/adellcoop-adell.json"), "utf8"));
    const a = { ...base, id: "rec-a", url: `http://127.0.0.1:${port}/a`, phone: "608-555-0143",
      note: "Address and phone are the operator's own, from https://coop.example/contact read 2026-12-20." };
    const b = { ...base, id: "rec-b", url: `http://127.0.0.1:${port}/b`, phone: "608-555-0144", note: "Read from their board." };
    for (const m of [a, b]) writeFileSync(join(T, "sources", `${m.id}.json`), JSON.stringify(m, null, 2));
    const p = await runPoll(T);
    const idx = JSON.parse(readFileSync(join(T, "data/index.json"), "utf8"));
    const ra = idx.sources.find((r) => r.id === "rec-a"), rb = idx.sources.find((r) => r.id === "rec-b");
    assert.equal(ra?.phone, "608-555-0143", p.out.slice(-1500));
    assert.deepEqual(ra.phoneSource, { kind: "manifest-note", url: "https://coop.example/contact", readOn: "2026-12-20" });
    assert.equal(rb.phone, null, "no record, no phone");
    assert.equal(rb.phoneSource, undefined);
    assert.match(p.out, /phones: 1 manifest phone\(s\) held/);
    /* the held number is not written anywhere in the index */
    assert.equal(JSON.stringify(idx).includes("555-0144"), false, "the held number is nowhere in the index");
  } finally { srv.close(); }
});
