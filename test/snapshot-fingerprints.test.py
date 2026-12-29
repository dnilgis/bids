#!/usr/bin/env python3
"""
THE SNAPSHOT FINGERPRINTS (2026-12-29): one public line per daily bid snapshot, append only.

What is checked, all without the network:
  - a fixture snapshot's sha256 and length equal its line in the fixture ledger, and those expected values were
    taken with sha256sum and wc -c, not with this script;
  - a recompute from the stored bytes matches, read three ways (a folder, a git tree, the GitHub API shape), and the
    API path refuses bytes whose git blob id is not the stored one;
  - append only: a past line can never change, the job refuses to rewrite one, and check-prefix catches an edit,
    a deletion and a reorder;
  - the real ledger: every line in the one written form, no file twice, never hashed before its own day, and the
    backfill labelled with the day it was hashed (2026-12-29), never earlier;
  - the workflow runs the prefix check against the last commit before it commits.

    python3 test/snapshot-fingerprints.test.py
"""
import hashlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "test" / "fixtures" / "fingerprints"
spec = importlib.util.spec_from_file_location("snapshot_fingerprints", ROOT / "scripts" / "snapshot_fingerprints.py")
fp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fp)

# Taken with sha256sum and wc -c on the fixture files, so this test does not grade the script with its own answer.
EXPECTED = {
    "2026-12-28.json.gz": (173, "45044883c54c7a4300190a718b2e58b9bfa6c1c9c6667f6a3ab6b6120ab565a4"),
    "2026-12-28-1800.json.gz": (173, "b200144ca9578f46ab7edd7921bd79e4d94c6da57fc011a05c9e545e5f7ef1f8"),
}


def run(*argv):
    buf = io.StringIO()
    with redirect_stdout(buf):
        code = fp.main(list(argv))
    return code, buf.getvalue()


def git(repo, *args):
    return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, check=True).stdout


class FixtureHash(unittest.TestCase):
    def test_fixture_hash_equals_its_line(self):
        lines = fp.parse((FIX / "ledger.jsonl").read_text())
        self.assertEqual([o["file"] for o in lines], list(EXPECTED))
        for o in lines:
            data = (FIX / "bids-daily" / "2026" / o["file"]).read_bytes()
            self.assertEqual((o["bytes"], o["sha256"]), EXPECTED[o["file"]])
            self.assertEqual(len(data), o["bytes"])
            self.assertEqual(hashlib.sha256(data).hexdigest(), o["sha256"])
            self.assertEqual(fp.line_for(o["file"], data, "2026-12-29"), o)

    def test_recompute_from_a_folder_matches(self):
        code, out = run("verify", "--ledger", str(FIX / "ledger.jsonl"), "--from-dir", str(FIX))
        self.assertEqual(code, 0, out)
        self.assertIn("2 files recomputed, 0 differ, 0 not in the ledger yet", out)

    def test_hash_command_prints_the_same_values(self):
        code, out = run("hash", str(FIX / "bids-daily" / "2026" / "2026-12-28.json.gz"))
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out), {"file": "2026-12-28.json.gz", "bytes": 173,
                                           "sha256": EXPECTED["2026-12-28.json.gz"][1]})

    def test_a_changed_byte_is_caught(self):
        with tempfile.TemporaryDirectory() as d:
            shutil.copytree(FIX / "bids-daily", Path(d) / "bids-daily")
            p = Path(d) / "bids-daily" / "2026" / "2026-12-28.json.gz"
            b = bytearray(p.read_bytes()); b[20] ^= 1; p.write_bytes(bytes(b))
            code, out = run("verify", "--ledger", str(FIX / "ledger.jsonl"), "--from-dir", d)
            self.assertEqual(code, 1)
            self.assertIn("DIFFERS 2026-12-28.json.gz", out)


class Sources(unittest.TestCase):
    def test_git_tree_run_writes_the_fixture_ledger(self):
        with tempfile.TemporaryDirectory() as d:
            repo = Path(d) / "archive"
            repo.mkdir()
            git(repo, "init", "-q", "-b", "raw")
            shutil.copytree(FIX / "bids-daily", repo / "bids-daily")
            (repo / "bids-daily" / "2026" / "notes.txt").write_text("not a snapshot")
            (repo / "bids-daily" / "2025").mkdir()
            shutil.copy(FIX / "bids-daily" / "2026" / "2026-12-28.json.gz", repo / "bids-daily" / "2025")  # wrong year
            git(repo, "add", "-A")
            git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "fixture")
            ledger = Path(d) / "fingerprints.jsonl"
            code, out = run("run", "--ledger", str(ledger), "--from-git", str(repo), "--ref", "raw",
                            "--hashed", "2026-12-29")
            self.assertEqual(code, 0, out)
            # same bytes as the hand-made fixture ledger, and the day's 15:00 file before its 18:00 one
            self.assertEqual(ledger.read_bytes(), (FIX / "ledger.jsonl").read_bytes())
            code, out = run("run", "--ledger", str(ledger), "--from-git", str(repo), "--ref", "raw",
                            "--hashed", "2026-12-30")
            self.assertEqual(code, 0)
            self.assertIn("nothing new", out)
            self.assertEqual(ledger.read_bytes(), (FIX / "ledger.jsonl").read_bytes(), "a second run changed nothing")

    def _api(self, tamper=False):
        files = {n: (FIX / "bids-daily" / "2026" / n).read_bytes() for n in EXPECTED}
        sha = {n: fp.git_blob_sha(b) for n, b in files.items()}
        calls = []

        def get(url, token, raw=False):
            calls.append(url)
            self.assertEqual(token, "dummy")
            if url.endswith("/contents/bids-daily?ref=raw"):
                return [{"type": "dir", "name": "2026"}, {"type": "file", "name": "README"}]
            if url.endswith("/contents/bids-daily/2026?ref=raw"):
                return [{"type": "file", "name": n, "sha": sha[n]} for n in sorted(files)]
            for n, s in sha.items():
                if url.endswith("/git/blobs/" + s):
                    self.assertTrue(raw)
                    return files[n] + (b"x" if tamper else b"")
            raise AssertionError(url)
        return get, calls

    def test_api_source_reads_the_stored_blobs(self):
        get, calls = self._api()
        rows = list(fp.from_api("owner/archive", "raw", "dummy", get=get))
        self.assertEqual([r[0] for r in rows], ["2026-12-28.json.gz", "2026-12-28-1800.json.gz"])
        for name, s, fetch in rows:
            data = fp.stored_bytes(name, s, fetch)
            self.assertEqual(hashlib.sha256(data).hexdigest(), EXPECTED[name][1])

    def test_api_bytes_that_are_not_the_stored_blob_are_refused(self):
        get, _ = self._api(tamper=True)
        name, s, fetch = next(iter(fp.from_api("owner/archive", "raw", "dummy", get=get)))
        with self.assertRaises(RuntimeError):
            fp.stored_bytes(name, s, fetch)

    def test_the_key_is_never_in_an_error(self):
        import urllib.error
        import urllib.request
        real = urllib.request.urlopen

        def boom(req, timeout=0):
            raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, None)
        urllib.request.urlopen = boom
        try:
            with self.assertRaises(RuntimeError) as e:
                fp._get(fp.API + "/repos/o/r/contents/bids-daily?ref=raw", "secret-value-123")
        finally:
            urllib.request.urlopen = real
        self.assertNotIn("secret-value-123", str(e.exception))
        self.assertIn("404", str(e.exception))


class AppendOnly(unittest.TestCase):
    def setUp(self):
        self.text = (FIX / "ledger.jsonl").read_text()
        self.lines = fp.parse(self.text)

    def test_a_past_line_is_never_rewritten(self):
        other = dict(self.lines[0], sha256="0" * 64)
        with self.assertRaises(fp.Refused):
            fp.append(self.text, [other])
        later = dict(self.lines[0], hashed="2027-01-04")  # same bytes, a later date: still a rewrite
        with self.assertRaises(fp.Refused):
            fp.append(self.text, [later])

    def test_an_identical_line_is_dropped_and_a_new_one_goes_last(self):
        new = fp.line_for("2026-12-29.json.gz", b"abc", "2026-12-29")
        out, added = fp.append(self.text, [self.lines[1], new])
        self.assertEqual(added, [new])
        self.assertTrue(out.startswith(self.text))
        self.assertEqual(out[len(self.text):], fp.dumps(new) + "\n")

    def test_check_prefix_catches_edit_delete_and_reorder(self):
        a, b = self.text.splitlines(keepends=True)
        self.assertTrue(fp.check_prefix(self.text, self.text))
        self.assertTrue(fp.check_prefix("", self.text))
        # an edited line, the first line gone, the two swapped, the last line gone
        for changed in (a.replace('"bytes":173', '"bytes":174') + b, b, b + a, a):
            with self.assertRaises(fp.Refused):
                fp.check_prefix(self.text, changed)

    def test_the_job_refuses_when_the_ledger_on_disk_was_edited(self):
        with tempfile.TemporaryDirectory() as d:
            old, new = Path(d) / "old", Path(d) / "new"
            old.write_text(self.text)
            new.write_text(self.text.replace("45044883", "45044884"))
            code, out = run("check-prefix", str(old), str(new))
            self.assertEqual(code, 1)
            self.assertIn("append only", out)

    def test_a_hash_is_never_dated_before_its_snapshot(self):
        with self.assertRaises(fp.Refused):
            fp.line_for("2026-12-30.json.gz", b"abc", "2026-12-29")
        with self.assertRaises(ValueError):
            fp.parse(self.text.replace('"hashed":"2026-12-29"', '"hashed":"2026-12-27"', 1))

    def test_the_ledger_shape_is_strict(self):
        for bad in (self.text.rstrip("\n"),                                   # cut-off write
                    self.text.replace('{"day"', '{ "day"', 1),                 # not the written form
                    self.text + self.text.splitlines(keepends=True)[0],       # a file twice
                    self.text.replace('"day":"2026-12-28"', '"day":"2026-12-27"', 1)):  # day not the file's
            with self.assertRaises(ValueError):
                fp.parse(bad)


class RealLedger(unittest.TestCase):
    def test_every_line_is_well_formed_and_the_backfill_says_when_it_was_hashed(self):
        text = (ROOT / fp.LEDGER).read_text()
        lines = fp.parse(text)
        self.assertGreater(len(lines), 100, "the backfill is there")
        back = [o for o in lines if o["day"] < "2026-12-29"]
        self.assertTrue(back)
        for o in back:
            self.assertGreaterEqual(o["hashed"], "2026-12-29",
                                    f"{o['file']} claims a hash taken before the fingerprints began")
        for o in lines:
            self.assertNotIn("price", json.dumps(o))
        self.assertEqual([o["file"] for o in lines[:len(back)]],
                         sorted((o["file"] for o in back), key=fp.order), "the backfill is in time order")


class Workflow(unittest.TestCase):
    def test_the_job_checks_the_prefix_against_the_last_commit_before_it_commits(self):
        y = (ROOT / ".github" / "workflows" / "fingerprints.yml").read_text()
        run_at = y.index("snapshot_fingerprints.py run")
        prefix_at = y.index("snapshot_fingerprints.py check-prefix")
        push_at = y.index("commit-and-push.sh")
        self.assertIn("git show HEAD:data/fingerprints.jsonl", y)
        self.assertLess(run_at, prefix_at)
        self.assertLess(prefix_at, push_at)
        self.assertIn("git add data/fingerprints.jsonl", y)
        self.assertNotIn("git add -A", y, "the job stages its ledger only")


if __name__ == "__main__":
    r = unittest.main(exit=False, verbosity=1).result
    skipped = len(r.skipped)
    if skipped:
        print(f"{skipped} skipped: a skip is not a pass")
    sys.exit(0 if r.wasSuccessful() and not skipped else 1)
