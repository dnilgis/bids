/* NO PERSON'S EMAIL ADDRESS IN A PUBLIC FOLDER. 2026-12-21.
 *
 * This repository is served whole by GitHub Pages (.nojekyll), so fixtures/,
 * debug/, data/ and test/fixtures/ are public web pages. Saved location pages
 * from two grain companies carried the names and addresses of their staff, a
 * state's mailing-list PDF carried a list of people, and none of it was needed
 * by a reader: no parser here reads an email address.
 *
 * The rule: an address that could be a person's fails this test. A role
 * address (info@, grain@ and the short list in scripts/redact_secrets.py) is the
 * business and passes; so do placeholder domains and file names that only look
 * like an address (logo@2x.png). The failure names files and counts, never an
 * address, so the log does not republish what it found.
 *
 * Saved pages go through scripts/redact_secrets.py (redact_emails) before they
 * are written; this is the backstop for anything that skips it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FOLDERS = ["fixtures", "debug", "data", "test/fixtures"];

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/* Kept in step with ROLE_LOCALS in scripts/redact_secrets.py (checked below). */
const ROLE_LOCALS = new Set([
  "info", "grain", "grains", "sales", "office", "admin", "contact", "support",
  "noreply", "no-reply", "donotreply", "webmaster", "help", "service",
  "customerservice", "accounting", "marketing", "orders", "bids", "cashbids",
  "elevator", "agronomy", "feed", "merchandising", "scale", "dispatch",
  "hello", "inquiries", "team", "bot", "bots", "removed", "feedback", "accounts",
]);
const PLACEHOLDER_DOMAINS = ["example.com", "example.org", "example.net", "users.noreply.github.com", "domain.com"];
const NOT_A_TLD = new Set(["png", "jpg", "jpeg", "gif", "svg", "webp", "js", "css"]);

export function isPersonEmail(addr) {
  const [local, domain = ""] = String(addr).toLowerCase().split("@");
  if (NOT_A_TLD.has(domain.split(".").pop())) return false;
  if (PLACEHOLDER_DOMAINS.some((d) => domain === d || domain.endsWith("." + d))) return false;
  return !ROLE_LOCALS.has(local);
}

/* HTML hides an @ as an entity often enough to matter. */
const decode = (s) => s.replace(/&#0*64;|&#x0*40;|&commat;/gi, "@");

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) yield* walk(p);
    else if (st.isFile()) yield p;
  }
}

export function personEmailsIn(text) {
  let n = 0;
  for (const m of decode(text).matchAll(EMAIL)) if (isPersonEmail(m[0])) n++;
  return n;
}

test("the classifier: a person's address fails, a role, a placeholder and a file name pass", () => {
  const person = ["pat", ".", "q", "@", "coop-x", ".com"].join("");
  assert.equal(isPersonEmail(person), true);
  assert.equal(isPersonEmail("jq@coop-x.com"), true, "initials are a person");
  assert.equal(isPersonEmail("info@coop-x.com"), false);
  assert.equal(isPersonEmail("Grain@Coop-X.com"), false, "case does not matter");
  assert.equal(isPersonEmail("someone@example.com"), false);
  assert.equal(isPersonEmail("logo@2x.png"), false);
  assert.equal(personEmailsIn(`write to ${person.replace("@", "&#64;")}`), 1, "an entity-hidden @ is still an address");
});

test("the role list here is the one the capture writers use", () => {
  const py = readFileSync(join(ROOT, "scripts/redact_secrets.py"), "utf8");
  const block = /ROLE_LOCALS = frozenset\(\(([\s\S]*?)\)\)/.exec(py);
  assert.ok(block, "scripts/redact_secrets.py has no ROLE_LOCALS");
  const theirs = new Set([...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  assert.deepEqual([...theirs].sort(), [...ROLE_LOCALS].sort());
  const dom = /PLACEHOLDER_DOMAINS = \(([^)]*)\)/.exec(py);
  assert.deepEqual([...dom[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]), PLACEHOLDER_DOMAINS);
});

test("no file in fixtures/, debug/, data/ or test/fixtures/ carries a person's email address", () => {
  const bad = [];
  let files = 0;
  for (const f of FOLDERS) {
    for (const p of walk(join(ROOT, f))) {
      files++;
      const n = personEmailsIn(readFileSync(p, "latin1"));
      if (n) bad.push(`${p.slice(ROOT.length + 1)} (${n})`);
    }
  }
  assert.ok(files > 100, `only ${files} files walked: the folders moved, so this guard reads nothing`);
  assert.deepEqual(bad, [], `${bad.length} file(s) carry an address that could be a person's `
    + "(counts only; remove the address, or add a role word to the list in both files if it is a role)");
});
