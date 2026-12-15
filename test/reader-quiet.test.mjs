/* THE READER GOES RED ONLY WHEN THE FEED IS STALE, AND A KILLED PASS STILL PUBLISHES.
 *
 * 2026-12-15. Runs 49444476079, 49485572225, 49496333276 and 49570032752 all
 * ended red, and each emailed the owner and commented on the "read boyceville
 * is failing" issue, while main took a bids commit about every ten minutes. The
 * job logs show one shape in all eight jobs: read wall at 360s, the rounding
 * worklist 185-196s, commit at +552s to +564s, a lost push race, a 29-41s
 * rebase, then the 600s kill. Seven of the eight pushes had landed anyway.
 *
 * These drive the real scripts in throwaway git repositories: a bare origin, a
 * clone, and a stand-in one-pass.sh, because what matters is what git ends up
 * holding on the remote, not what a regex finds in a file.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, copyFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
};
const git = (cwd, ...a) => {
  const r = spawnSync("git", a, { cwd, env: ENV, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

/* A bare origin with one commit, a working clone of it with the real scripts,
   and a second clone that can push "somebody else's" commit. */
function world(indexGenerated = "2026-12-15T15:00:00Z") {
  const tmp = mkdtempSync(join(tmpdir(), "rq-"));
  const bare = join(tmp, "origin.git");
  git(tmp, "init", "--bare", "-q", "-b", "main", bare);
  const seed = join(tmp, "seed");
  git(tmp, "clone", "-q", bare, seed);
  git(seed, "checkout", "-q", "-b", "main");
  mkdirSync(join(seed, "data"));
  writeFileSync(join(seed, "data/index.json"), JSON.stringify({ generated: indexGenerated }) + "\n");
  writeFileSync(join(seed, "data/a.json"), "0\n");
  git(seed, "add", "-A");
  git(seed, "commit", "-qm", "seed");
  git(seed, "push", "-q", "origin", "main");
  const work = join(tmp, "work");
  git(tmp, "clone", "-q", bare, work);
  mkdirSync(join(work, "scripts"));
  for (const f of ["pass-with-retries.sh", "commit-and-push.sh", "feed-age.sh"])
    copyFileSync(join(ROOT, "scripts", f), join(work, "scripts", f));
  // The scripts are not part of the data; keep them out of `git add -A`.
  writeFileSync(join(work, ".git/info/exclude"), "scripts/\n");
  const other = join(tmp, "other");
  git(tmp, "clone", "-q", bare, other);
  return { tmp, bare, work, other, done: () => rmSync(tmp, { recursive: true, force: true }) };
}

function pass(w, body, { available = 60, timeout = 3, env = {} } = {}) {
  writeFileSync(join(w.work, "scripts/one-pass.sh"), `set -uo pipefail\n${body}\n`);
  const r = spawnSync("bash", ["scripts/pass-with-retries.sh", "t", String(available)], {
    cwd: w.work, encoding: "utf8",
    env: { ...ENV, PASS_TIMEOUT: String(timeout), PASS_SLACK: "1", NET_TIMEOUT: "10", ...env },
  });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
}

const remoteHas = (w, path) => {
  try { return git(w.bare, "show", `main:${path}`); } catch { return null; }
};

test("a pass killed AFTER its push landed counts as published, and is not read again", () => {
  const w = world();
  try {
    const r = pass(w, `
      n=$(cat .n 2>/dev/null || echo 0); echo $((n+1)) > .n
      echo 1 > data/a.json; git add data/a.json
      bash scripts/commit-and-push.sh "bids: a" >/dev/null 2>&1
      sleep 30`);
    assert.equal(r.code, 0, r.out);
    assert.equal(readFileSync(join(w.work, ".n"), "utf8").trim(), "1", "the boards were read again");
    assert.match(r.out, /published before the kill/);
    assert.equal(remoteHas(w, "data/a.json"), "1");
  } finally { w.done(); }
});

test("a pass killed after its COMMIT and before its push has the push made for it", () => {
  /* The 15:24 backup on 2026-12-15: rebased at 15:24:07.61, killed at
     15:24:07.79, and the price never reached main. */
  const w = world();
  try {
    // Somebody else pushes first, so the rescue has to rebase as well.
    writeFileSync(join(w.other, "data/b.json"), "theirs\n");
    git(w.other, "add", "-A"); git(w.other, "commit", "-qm", "theirs"); git(w.other, "push", "-q", "origin", "main");
    const r = pass(w, `
      n=$(cat .n 2>/dev/null || echo 0); echo $((n+1)) > .n
      echo 2 > data/a.json; git add data/a.json; git commit -qm "bids: a"
      sleep 30`);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /published after the kill/);
    assert.equal(remoteHas(w, "data/a.json"), "2", "the read the pass committed never reached the remote");
    assert.equal(remoteHas(w, "data/b.json"), "theirs", "the other writer's commit was lost");
    assert.equal(readFileSync(join(w.work, ".n"), "utf8").trim(), "1", "the boards were read again");
  } finally { w.done(); }
});

test("a pass killed mid-REBASE is put back and pushed", () => {
  const w = world();
  try {
    writeFileSync(join(w.other, "data/b.json"), "theirs\n");
    git(w.other, "add", "-A"); git(w.other, "commit", "-qm", "theirs"); git(w.other, "push", "-q", "origin", "main");
    /* An interactive-free rebase that stops: a conflicting edit to the same
       line, so git leaves rebase-merge behind exactly as a kill would. */
    const r = pass(w, `
      n=$(cat .n 2>/dev/null || echo 0); echo $((n+1)) > .n
      echo 3 > data/a.json; git add data/a.json; git commit -qm "bids: a"
      git fetch -q origin main; git rebase -q --exec "sleep 30" FETCH_HEAD >/dev/null 2>&1
      sleep 30`, { timeout: 4 });
    assert.equal(r.code, 0, r.out);
    assert.equal(remoteHas(w, "data/a.json"), "3");
    assert.equal(remoteHas(w, "data/b.json"), "theirs");
  } finally { w.done(); }
});

test("a pass killed BEFORE it committed is still a failed read, retried as before", () => {
  const w = world();
  try {
    const r = pass(w, `
      n=$(cat .n 2>/dev/null || echo 0); echo $((n+1)) > .n
      [ "$n" -ge 1 ] && exit 0
      sleep 30`, { available: 30 });
    assert.equal(r.code, 0, r.out);
    assert.equal(readFileSync(join(w.work, ".n"), "utf8").trim(), "2");
    assert.match(r.out, /attempt 1 timed out/);
    assert.doesNotMatch(r.out, /published (before|after) the kill/);
  } finally { w.done(); }
});

/* ── the feed's age decides the alarm ─────────────────────────────────────── */

function age(w, nowIso, env = {}) {
  const r = spawnSync("bash", ["scripts/feed-age.sh"], {
    cwd: w.work, encoding: "utf8",
    env: { ...ENV, FEED_AGE_NOW: String(Date.parse(nowIso) / 1000), NET_TIMEOUT: "10", ...env },
  });
  assert.equal(r.status, 0, r.stderr);
  return Object.fromEntries(r.stdout.trim().split("\n").map((l) => l.split(/=(.*)/s).slice(0, 2)));
}

test("fresh, behind and stale are read off main's data/index.json", () => {
  const w = world("2026-12-15T15:00:00Z");
  try {
    assert.deepEqual(age(w, "2026-12-15T15:10:00Z"),
      { gen: "2026-12-15T15:00:00Z", age: "10", behind: "false", stale: "false" });
    assert.equal(age(w, "2026-12-15T15:20:00Z").behind, "true");
    assert.equal(age(w, "2026-12-15T16:30:00Z").stale, "false", "90 minutes is the limit, not over it");
    assert.equal(age(w, "2026-12-15T16:31:00Z").stale, "true");
  } finally { w.done(); }
});

test("it reads MAIN AS IT IS NOW, not the commit the run checked out", () => {
  /* The run's checkout is two hours old; another run has pushed since. */
  const w = world("2026-12-15T13:00:00Z");
  try {
    writeFileSync(join(w.other, "data/index.json"), JSON.stringify({ generated: "2026-12-15T14:55:00Z" }));
    git(w.other, "add", "-A"); git(w.other, "commit", "-qm", "bids: later"); git(w.other, "push", "-q", "origin", "main");
    const a = age(w, "2026-12-15T15:00:00Z");
    assert.equal(a.age, "5");
    assert.equal(a.stale, "false");
  } finally { w.done(); }
});

test("an unreadable remote falls back to the checkout, never to 'fresh'", () => {
  const w = world("2026-12-15T13:00:00Z");
  try {
    git(w.work, "remote", "set-url", "origin", join(w.tmp, "nowhere.git"));
    assert.equal(age(w, "2026-12-15T15:00:00Z").stale, "true");
    writeFileSync(join(w.work, "data/index.json"), "{}\n");
    const none = age(w, "2026-12-15T13:01:00Z");
    assert.equal(none.stale, "true", "a missing stamp read as a fresh one");
  } finally { w.done(); }
});

/* ── the pass makes room for its push ─────────────────────────────────────── */

const ONE = readFileSync(join(ROOT, "scripts/one-pass.sh"), "utf8");

test("every bake between the read and the commit runs inside the commit deadline", () => {
  const between = ONE.slice(ONE.indexOf('stage "dashboard"'), ONE.indexOf('stage "commit and push"'));
  const runs = [...between.matchAll(/^if (.*node scripts\/\S+)/gm)].map((m) => m[1]);
  assert.ok(runs.length >= 5, `found ${runs.length} bakes`);
  for (const r of runs) assert.match(r, /^bake \w+ node /, `"${r}" runs outside the commit deadline`);
  /* The merge is the feed; the worklist is the slow one. Feed first. */
  assert.ok(between.indexOf("merge_bids.mjs") < between.indexOf("rounding_audit.mjs"),
    "the rounding worklist runs before the merge, so it can starve the feed");
  /* And the deadline leaves the push two of commit-and-push.sh's network calls. */
  const commitBy = Number(ONE.match(/COMMIT_BY="\$\{PASS_COMMIT_BY:-(\d+)\}"/)[1]);
  const helper = readFileSync(join(ROOT, "scripts/pass-with-retries.sh"), "utf8");
  const passS = Number(helper.match(/PASS_TIMEOUT="\$\{PASS_TIMEOUT:-(\d+)\}"/)[1]);
  const net = Number(readFileSync(join(ROOT, "scripts/commit-and-push.sh"), "utf8")
    .match(/net_timeout="\$\{NET_TIMEOUT:-(\d+)\}"/)[1]);
  assert.ok(commitBy + 2 * net <= passS, `commit by ${commitBy}s leaves the push under ${2 * net}s of a ${passS}s pass`);
});

test("bake stops a slow step at the deadline and skips one with no time left", () => {
  const fn = ONE.slice(ONE.indexOf("bake() {"), ONE.indexOf("\n}\n", ONE.indexOf("bake() {")) + 3);
  const sh = (body) => spawnSync("bash", ["-c", `COMMIT_BY=2\n${fn}\n${body}`], { encoding: "utf8" });
  const t0 = Date.now();
  const slow = sh("bake slow sleep 20; echo rc=$?");
  assert.ok(Date.now() - t0 < 6000, "the deadline did not stop it");
  assert.match(slow.stdout, /rc=124/);
  assert.match(slow.stdout, /::warning title=slow stopped::/);
  const late = sh("SECONDS=5; bake late echo ran; echo rc=$?");
  assert.doesNotMatch(late.stdout, /^ran$/m);
  assert.match(late.stdout, /::warning title=late skipped::/);
  const ok = sh("bake fine true; echo rc=$?");
  assert.match(ok.stdout, /rc=0/);
});

test("a stopped worklist or feed never leaves half-written files for the next pass", () => {
  const after = (re) => ONE.slice(ONE.search(re)).split(/^fi$/m)[0];
  assert.match(after(/^if bake rounding /m),
    /else[\s\S]*git checkout -- data\/gaps\/rounding-disagreement\.csv data\/rounding-residuals\.json/);
  assert.match(after(/^if bake merge /m),
    /else[\s\S]*git checkout -- data\/merged-index\.json data\/merged data\/merged-all\.json/);
});
