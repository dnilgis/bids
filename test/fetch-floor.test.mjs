/* A FETCH WITH NO TIME TO ANSWER IS NOT ASKED -- 2026-12-28.
 *
 * The real case, data/index.json of the pass stamped 2026-12-28T19:50:39Z:
 * Heartland boards came back "could not read their page.
 * https://myaccount.heartlandcoop.com/bids.htm -> no answer within 23ms", and
 * AgriCharts cash grids "-> no answer within 188ms", each recorded broken with
 * its streak moved, its www twin not asked at all. The pass budget was spent;
 * the boards were not.
 *
 * End to end here: the real poll against a local host that accepts and never
 * answers, with a pass budget short enough that a board is reached with under
 * FETCH_FLOOR_MS left. That board must carry (notAsked "not reached", status and
 * streak as they were), never be recorded broken, and never be asked. Every
 * page here is synthetic.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, symlinkSync, copyFileSync, existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { FETCH_FLOOR_MS } from "../lib/deadline.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function runPoll(T, env) {
  return new Promise((res) => {
    const c = spawn(process.execPath, ["scripts/poll.mjs"], { cwd: T, env: { ...process.env, READ_ALL: "1", ...env } });
    let out = "";
    c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { out += d; });
    const t = setTimeout(() => c.kill("SIGKILL"), 100000);
    c.on("close", (code) => { clearTimeout(t); res({ code, out }); });
  });
}

test("poll.mjs end to end: a board reached with under the fetch floor left is carried as not reached, not broken",
  { timeout: 150000 }, async () => {
  const seen = [];
  const held = [];
  /* Accepts, reads the request line, never answers, and drops the connection after 2.5 seconds: the first
     board read spends half of a five-second pass and the next is reached with about two and a half left. */
  const srv = net.createServer((s) => {
    held.push(s); s.on("error", () => {});
    s.once("data", (d) => seen.push(String(d).split(" ")[1]));
    setTimeout(() => s.destroy(), 2_500).unref();
  });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  const T = mkdtempSync(join(tmpdir(), "fetch-floor-"));
  try {
    for (const d of ["scripts", "sources", "data"]) mkdirSync(join(T, d));
    copyFileSync(join(ROOT, "scripts/poll.mjs"), join(T, "scripts/poll.mjs"));
    symlinkSync(join(ROOT, "lib"), join(T, "lib"));
    if (existsSync(join(ROOT, "package.json"))) copyFileSync(join(ROOT, "package.json"), join(T, "package.json"));
    const base = JSON.parse(readFileSync(join(ROOT, "sources/adellcoop-adell.json"), "utf8"));
    const ids = ["floorlike-a", "floorlike-b", "floorlike-c"];
    for (const id of ids)
      writeFileSync(join(T, "sources", `${id}.json`),
        JSON.stringify({ ...base, id, url: `http://127.0.0.1:${port}/${id}/` }, null, 2));
    /* Each board read fine before, one failure on its streak: the fields a skip must leave alone. */
    const was = new Date(Date.now() - 2 * 3600_000).toISOString();   /* two hours ago, never a pinned day */
    writeFileSync(join(T, "data/index.json"), JSON.stringify({ sources: ids.map((id) => ({
      id, platform: base.platform, url: `http://127.0.0.1:${port}/${id}/`, status: "ok", health: "live",
      checkedAt: was, pricedAt: was, attemptedAt: was, fails: 1, rows: 4 })), hosts: {} }));
    const p = await runPoll(T, { PASS_BUDGET_MS: "5000", FETCH_CONCURRENCY: "1", READ_CONCURRENCY: "1" });
    const idx = JSON.parse(readFileSync(join(T, "data/index.json"), "utf8"));
    const rows = ids.map((id) => idx.sources.find((r) => r.id === id));
    const log = p.out.slice(-3000);
    for (const r of rows) {
      assert.ok(r, `every board stays listed\n${log}`);
      for (const m of (r.error ?? "").matchAll(/no answer within (\d+)ms/g))
        assert.ok(Number(m[1]) >= FETCH_FLOOR_MS, `${r.id} was asked with ${m[1]}ms, under the floor: ${r.error}\n${log}`);
    }
    /* The first board read is asked; whatever is reached after it has under the floor left. */
    assert.ok(seen.length <= 1, `asked with no time to answer: ${seen.join(", ")}\n${log}`);
    const carried = rows.filter((r) => r.notAsked === "not reached");
    assert.ok(carried.length >= 1, `a board reached with under the floor left is carried as not reached\n${log}`);
    for (const r of carried) {
      assert.equal(r.status, "ok", `${r.id}: its status is carried, not broken`);
      assert.equal(r.fails, 1, `${r.id}: its streak does not move`);
      assert.equal(r.attemptedAt, was, `${r.id}: it was not attempted`);
      assert.equal(r.checkedAt, was, `${r.id}: and not checked`);
    }
    assert.match(p.out, new RegExp(`under the ${FETCH_FLOOR_MS}ms floor a fetch is given`), log);
  } finally {
    for (const s of held) s.destroy();
    srv.close();
    rmSync(T, { recursive: true, force: true });
  }
});
