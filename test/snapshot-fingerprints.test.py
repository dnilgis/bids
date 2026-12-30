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
  - every run compares the whole archive (blob id and length) with the ledger and fails, writing nothing, when a
    stored file changed or went missing;
  - the pull request check (check-base against main) fails an edited, deleted or reordered past line;
  - all 94 reconstructed snapshots are marked: 42 "rebuilt" 2026-10-27 (proved by the archive commit of that day),
    52 "rebuilt_by" 2026-10-20 (the archive's history begins with them that day), and no backfill hash changed;
  - a new file that carries an "origin" is marked "rebuilt_by" its hash day by itself, and a file that is not a
    gzipped JSON snapshot stops the run;
  - the workflow checks the prefix before it commits and after the push, the ledger has no merge driver, and a read
    error names the file and the status, never the archive's address.

    python3 test/snapshot-fingerprints.test.py
"""
import gzip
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
import zlib
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "test" / "fixtures" / "fingerprints"
spec = importlib.util.spec_from_file_location("snapshot_fingerprints", ROOT / "scripts" / "snapshot_fingerprints.py")
fp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fp)

# Taken with sha256sum, wc -c and git hash-object on the fixture files, so this test does not grade the script with
# its own answer.
EXPECTED = {
    "2026-12-28.json.gz": (173, "45044883c54c7a4300190a718b2e58b9bfa6c1c9c6667f6a3ab6b6120ab565a4",
                           "748d511b3dcdf92f5dc12348216eac502059133a"),
    "2026-12-28-1800.json.gz": (173, "b200144ca9578f46ab7edd7921bd79e4d94c6da57fc011a05c9e545e5f7ef1f8",
                                "61ed20083e2f8bd4f29105604b426b2546f333bb"),
}

# The 42 snapshots the archive rebuilt from the bids history on 2026-10-27 (archive commit 7bff72ae: 41 modified,
# 2026-09-01 added). Every weekday from 2026-08-20 to 2026-10-16.
REBUILT_2026_10_27 = """
2026-08-20 2026-08-21 2026-08-24 2026-08-25 2026-08-26 2026-08-27 2026-08-28 2026-08-31 2026-09-01 2026-09-02
2026-09-03 2026-09-04 2026-09-07 2026-09-08 2026-09-09 2026-09-10 2026-09-11 2026-09-14 2026-09-15 2026-09-16
2026-09-17 2026-09-18 2026-09-21 2026-09-22 2026-09-23 2026-09-24 2026-09-25 2026-09-28 2026-09-29 2026-09-30
2026-10-01 2026-10-02 2026-10-05 2026-10-06 2026-10-07 2026-10-08 2026-10-09 2026-10-12 2026-10-13 2026-10-14
2026-10-15 2026-10-16""".split()

# The 52 snapshots rebuilt from the git history of the bids feed (each carries "origin":{"backfill":"git history of
# data/bids.json",...}). The archive's history begins with them, these exact bytes, in its first commit on
# 2026-10-20; no commit proves an earlier day, so they are marked rebuilt on or before it.
REBUILT_BY_2026_10_20 = """
2026-06-09 2026-06-10 2026-06-11 2026-06-12 2026-06-15 2026-06-16 2026-06-17 2026-06-18 2026-06-19 2026-06-22
2026-06-23 2026-06-24 2026-06-25 2026-06-26 2026-06-29 2026-06-30 2026-07-01 2026-07-02 2026-07-03 2026-07-06
2026-07-07 2026-07-08 2026-07-09 2026-07-10 2026-07-13 2026-07-14 2026-07-15 2026-07-16 2026-07-17 2026-07-20
2026-07-21 2026-07-22 2026-07-23 2026-07-24 2026-07-27 2026-07-28 2026-07-29 2026-07-30 2026-07-31 2026-08-03
2026-08-04 2026-08-05 2026-08-06 2026-08-07 2026-08-10 2026-08-11 2026-08-12 2026-08-13 2026-08-14 2026-08-17
2026-08-18 2026-08-19""".split()

# sha256 over "file bytes sha256\n" for every backfill line, as first written on 2026-12-29 (before the git and
# rebuilt fields were added). Marking the rebuilt files must not change one hash.
BACKFILL_HASHES = "9c0741c0770f81e1f6ec35648489a5adba32be97892c5421ffa5dddc941d4c4c"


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
            self.assertEqual((o["bytes"], o["sha256"], o["git"]), EXPECTED[o["file"]])
            self.assertEqual(fp.git_blob_sha(data), o["git"])
            self.assertEqual(len(data), o["bytes"])
            self.assertEqual(hashlib.sha256(data).hexdigest(), o["sha256"])
            self.assertEqual(fp.line_for(o["file"], data, "2026-12-29"), o)

    def test_recompute_from_a_folder_matches(self):
        code, out = run("verify", "--ledger", str(FIX / "ledger.jsonl"), "--from-dir", str(FIX))
        self.assertEqual(code, 0, out)
        self.assertIn("2 files recomputed, 0 differ, 0 gone, 0 not in the ledger yet", out)

    def test_hash_command_prints_the_same_values(self):
        code, out = run("hash", str(FIX / "bids-daily" / "2026" / "2026-12-28.json.gz"))
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out), {"file": "2026-12-28.json.gz", "bytes": 173,
                                           "sha256": EXPECTED["2026-12-28.json.gz"][1],
                                           "git": EXPECTED["2026-12-28.json.gz"][2]})

    def test_a_changed_byte_is_caught(self):
        with tempfile.TemporaryDirectory() as d:
            shutil.copytree(FIX / "bids-daily", Path(d) / "bids-daily")
            p = Path(d) / "bids-daily" / "2026" / "2026-12-28.json.gz"
            b = bytearray(p.read_bytes()); b[20] ^= 1; p.write_bytes(bytes(b))
            code, out = run("verify", "--ledger", str(FIX / "ledger.jsonl"), "--from-dir", d)
            self.assertEqual(code, 1)
            self.assertIn("DIFFERS 2026-12-28.json.gz", out)


def commit_all(repo, msg="fixture"):
    git(repo, "add", "-A")
    git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", msg)


def archive(d):
    repo = Path(d) / "archive"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "raw")
    shutil.copytree(FIX / "bids-daily", repo / "bids-daily")
    (repo / "bids-daily" / "2026" / "notes.txt").write_text("not a snapshot")
    (repo / "bids-daily" / "2025").mkdir()
    shutil.copy(FIX / "bids-daily" / "2026" / "2026-12-28.json.gz", repo / "bids-daily" / "2025")  # wrong year
    commit_all(repo)
    return repo


class Sources(unittest.TestCase):
    def test_git_tree_run_writes_the_fixture_ledger(self):
        with tempfile.TemporaryDirectory() as d:
            repo = archive(d)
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

        def get(url, token, raw=False, what=""):
            calls.append(url)
            self.assertEqual(token, "dummy")
            if url.endswith("/contents/bids-daily?ref=raw"):
                return [{"type": "dir", "name": "2026"}, {"type": "file", "name": "README"}]
            if url.endswith("/contents/bids-daily/2026?ref=raw"):
                return [{"type": "file", "name": n, "sha": sha[n], "size": len(files[n])} for n in sorted(files)]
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
        for name, s, size, fetch in rows:
            self.assertEqual((size, s), (EXPECTED[name][0], EXPECTED[name][2]))
            data = fp.stored_bytes(name, s, fetch)
            self.assertEqual(hashlib.sha256(data).hexdigest(), EXPECTED[name][1])

    def test_api_bytes_that_are_not_the_stored_blob_are_refused(self):
        get, _ = self._api(tamper=True)
        name, s, _size, fetch = fp.from_api("owner/archive", "raw", "dummy", get=get)[0]
        with self.assertRaises(RuntimeError):
            fp.stored_bytes(name, s, fetch)

    def test_the_key_and_the_archive_address_are_never_in_an_error(self):
        import urllib.error
        import urllib.request
        real = urllib.request.urlopen

        def boom(req, timeout=0):
            raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, None)
        urllib.request.urlopen = boom
        try:
            with self.assertRaises(RuntimeError) as e:
                fp._get(fp.API + "/repos/someowner/somearchive/git/blobs/abc", "secret-value-123", raw=True,
                        what="2026-12-28.json.gz")
            with self.assertRaises(RuntimeError) as e2:
                fp._get(fp.API + "/repos/someowner/somearchive/contents/bids-daily?ref=raw", "secret-value-123")
        finally:
            urllib.request.urlopen = real
        self.assertEqual(str(e.exception), "HTTP 404 reading 2026-12-28.json.gz")
        self.assertEqual(str(e2.exception), "HTTP 404 reading the archive listing")
        for msg in (str(e.exception), str(e2.exception)):
            self.assertNotIn("secret-value-123", msg)
            self.assertNotIn("someowner", msg)
            self.assertNotIn("somearchive", msg)
            self.assertNotIn("repos/", msg)


class WholeArchive(unittest.TestCase):
    """Every run compares every archived file with its line; a change fails loudly and writes nothing."""

    def _setup(self, d):
        repo = archive(d)
        ledger = Path(d) / "fingerprints.jsonl"
        code, out = run("run", "--ledger", str(ledger), "--from-git", str(repo), "--ref", "raw", "--hashed", "2026-12-29")
        self.assertEqual(code, 0, out)
        return repo, ledger, ledger.read_bytes()

    def _rerun(self, repo, ledger):
        return run("run", "--ledger", str(ledger), "--from-git", str(repo), "--ref", "raw", "--hashed", "2026-12-30")

    def test_a_changed_archive_file_fails_and_writes_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            repo, ledger, before = self._setup(d)
            p = repo / "bids-daily" / "2026" / "2026-12-28.json.gz"
            b = bytearray(p.read_bytes()); b[30] ^= 1; p.write_bytes(bytes(b))
            shutil.copy(FIX / "bids-daily" / "2026" / "2026-12-28.json.gz", repo / "bids-daily" / "2026" / "2026-12-29.json.gz")
            commit_all(repo, "rewrite one, add one")
            code, out = self._rerun(repo, ledger)
            self.assertEqual(code, 1, out)
            self.assertIn("::error title=snapshot fingerprints::2026-12-28.json.gz changed in the archive", out)
            self.assertIn("nothing written", out)
            self.assertEqual(ledger.read_bytes(), before, "not even the new file's line was written")

    def test_a_same_length_change_is_caught_by_the_blob_id(self):
        with tempfile.TemporaryDirectory() as d:
            repo, ledger, before = self._setup(d)
            p = repo / "bids-daily" / "2026" / "2026-12-28-1800.json.gz"
            b = bytearray(p.read_bytes()); b[-9] ^= 0xFF; p.write_bytes(bytes(b))
            self.assertEqual(p.stat().st_size, 173)
            commit_all(repo, "same length")
            code, out = self._rerun(repo, ledger)
            self.assertEqual(code, 1, out)
            self.assertIn("2026-12-28-1800.json.gz changed in the archive", out)
            self.assertEqual(ledger.read_bytes(), before)

    def test_a_file_gone_from_the_archive_fails(self):
        with tempfile.TemporaryDirectory() as d:
            repo, ledger, before = self._setup(d)
            (repo / "bids-daily" / "2026" / "2026-12-28.json.gz").unlink()
            commit_all(repo, "drop one")
            code, out = self._rerun(repo, ledger)
            self.assertEqual(code, 1, out)
            self.assertIn("2026-12-28.json.gz is in the ledger and no longer in the archive", out)
            self.assertEqual(ledger.read_bytes(), before)

    def test_an_unchanged_archive_adds_only_the_new_file(self):
        with tempfile.TemporaryDirectory() as d:
            repo, ledger, before = self._setup(d)
            shutil.copy(FIX / "bids-daily" / "2026" / "2026-12-28.json.gz", repo / "bids-daily" / "2026" / "2026-12-29.json.gz")
            commit_all(repo, "add one")
            code, out = self._rerun(repo, ledger)
            self.assertEqual(code, 0, out)
            after = ledger.read_bytes()
            self.assertTrue(after.startswith(before))
            self.assertEqual(json.loads(after[len(before):])["file"], "2026-12-29.json.gz")

    def test_the_api_listing_is_compared_without_downloading(self):
        lines = fp.parse((FIX / "ledger.jsonl").read_text())
        listed = {n: (e[2], e[0]) for n, e in EXPECTED.items()}
        self.assertEqual(fp.changed(lines, listed), [])
        listed["2026-12-28.json.gz"] = ("0" * 40, 173)
        self.assertEqual(len(fp.changed(lines, listed)), 1)


class ReconstructedMarkedByItself(unittest.TestCase):
    """A new file that says where it came from ("origin") is marked rebuilt_by its hash day."""

    def _snap(self, origin):
        doc = {"schema": "agsist-bids-daily/1", "day": "2026-12-29", "note": "test fixture, made up"}
        if origin is not None:
            doc["origin"] = origin
        return gzip.compress(json.dumps(doc).encode(), mtime=0)

    def test_origin_marks_the_line_and_a_live_file_is_not_marked(self):
        with tempfile.TemporaryDirectory() as d:
            repo = archive(d)
            (repo / "bids-daily" / "2026" / "2026-12-29.json.gz").write_bytes(
                self._snap({"backfill": "git history of data/bids.json", "commit": "0" * 40}))
            (repo / "bids-daily" / "2026" / "2026-12-29-1800.json.gz").write_bytes(self._snap(None))
            commit_all(repo, "one rebuilt, one live")
            ledger = Path(d) / "fingerprints.jsonl"
            code, out = run("run", "--ledger", str(ledger), "--from-git", str(repo), "--ref", "raw",
                            "--hashed", "2026-12-30")
            self.assertEqual(code, 0, out)
            got = {o["file"]: o for o in fp.parse(ledger.read_text())}
            self.assertEqual(got["2026-12-29.json.gz"]["rebuilt_by"], "2026-12-30")
            self.assertNotIn("rebuilt", got["2026-12-29.json.gz"])
            for n in ("2026-12-29-1800.json.gz", "2026-12-28.json.gz", "2026-12-28-1800.json.gz"):
                self.assertNotIn("rebuilt_by", got[n], n)
                self.assertNotIn("rebuilt", got[n], n)
            self.assertIn("2026-12-29.json.gz", out)
            self.assertIn("(reconstructed: rebuilt_by)", out)

    def test_a_file_that_is_not_a_gzipped_snapshot_stops_the_run(self):
        with tempfile.TemporaryDirectory() as d:
            repo = archive(d)
            (repo / "bids-daily" / "2026" / "2026-12-29.json.gz").write_bytes(b"not gzip at all")
            commit_all(repo, "broken")
            ledger = Path(d) / "fingerprints.jsonl"
            code, out = run("run", "--ledger", str(ledger), "--from-git", str(repo), "--ref", "raw",
                            "--hashed", "2026-12-30")
            self.assertEqual(code, 1, out)
            self.assertIn("2026-12-29.json.gz: not a gzipped JSON snapshot", out)
            self.assertFalse(ledger.exists() and ledger.read_text(), "nothing written")

    def test_a_corrupt_gzip_stream_stops_the_run_with_an_error(self):
        # a good gzip header over a broken deflate stream: gzip raises zlib.error, which is not an OSError
        bad = bytearray(gzip.compress(b'{"day":"2026-12-29"}' * 50, mtime=0))
        bad[10] = 0xFF
        with self.assertRaises(zlib.error):
            gzip.decompress(bytes(bad))
        with tempfile.TemporaryDirectory() as d:
            repo = archive(d)
            (repo / "bids-daily" / "2026" / "2026-12-29.json.gz").write_bytes(bytes(bad))
            commit_all(repo, "corrupt stream")
            ledger = Path(d) / "fingerprints.jsonl"
            code, out = run("run", "--ledger", str(ledger), "--from-git", str(repo), "--ref", "raw",
                            "--hashed", "2026-12-30")
            self.assertEqual(code, 1, out)
            self.assertIn("::error title=snapshot fingerprints::2026-12-29.json.gz: not a gzipped JSON snapshot (error)",
                          out)
            self.assertIn("nothing written", out)
            self.assertFalse(ledger.exists() and ledger.read_text(), "nothing written")

    def test_the_marks_are_strict(self):
        text = (FIX / "ledger.jsonl").read_text()
        a = text.splitlines()[0]
        both = a[:-1] + ',"rebuilt":"2026-12-28","rebuilt_by":"2026-12-28"}\n'
        early = a[:-1] + ',"rebuilt_by":"2026-12-27"}\n'
        late = a[:-1] + ',"rebuilt_by":"2026-12-30"}\n'
        ok = a[:-1] + ',"rebuilt_by":"2026-12-29"}\n'
        for bad in (both, early, late):
            with self.assertRaises(ValueError):
                fp.parse(bad)
        self.assertEqual(fp.parse(ok)[0]["rebuilt_by"], "2026-12-29")
        with self.assertRaises(ValueError):
            fp.line_for("2026-12-28.json.gz", b"x", "2026-12-29", rebuilt="2026-12-29", rebuilt_by="2026-12-29")


class PullRequestCheck(unittest.TestCase):
    """check-base: the ledger on main must be an exact prefix of the pull request's (test.yml runs it)."""

    def _repo(self, d):
        repo = Path(d) / "bids"
        (repo / "data").mkdir(parents=True)
        git(repo, "init", "-q", "-b", "main")
        (repo / "README").write_text("x")
        commit_all(repo, "no ledger yet")
        git(repo, "branch", "before-ledger")
        shutil.copy(FIX / "ledger.jsonl", repo / "data" / "fingerprints.jsonl")
        commit_all(repo, "ledger")
        return repo, repo / "data" / "fingerprints.jsonl"

    def _check(self, ledger, ref="main"):
        return run("check-base", ref, "--ledger", str(ledger))

    def test_repro_a_changed_sha_fails_the_pull_request(self):
        with tempfile.TemporaryDirectory() as d:
            repo, ledger = self._repo(d)
            ledger.write_text(ledger.read_text().replace("45044883c54c", "45044883c54d"))
            code, out = self._check(ledger)
            self.assertEqual(code, 1, out)
            self.assertIn("append only: line 1", out)

    def test_repro_a_deleted_line_fails_the_pull_request(self):
        with tempfile.TemporaryDirectory() as d:
            repo, ledger = self._repo(d)
            ledger.write_text(ledger.read_text().splitlines(keepends=True)[1])
            code, out = self._check(ledger)
            self.assertEqual(code, 1, out)
            self.assertIn("append only", out)

    def test_repro_a_reorder_fails_the_pull_request(self):
        with tempfile.TemporaryDirectory() as d:
            repo, ledger = self._repo(d)
            a, b = ledger.read_text().splitlines(keepends=True)
            ledger.write_text(b + a)
            code, out = self._check(ledger)
            self.assertEqual(code, 1, out)
            self.assertIn("append only", out)

    def test_an_append_passes_and_so_does_a_base_with_no_ledger(self):
        with tempfile.TemporaryDirectory() as d:
            repo, ledger = self._repo(d)
            with open(ledger, "a") as f:
                f.write(fp.dumps(fp.line_for("2026-12-29.json.gz", b"abc", "2026-12-29")) + "\n")
            self.assertEqual(self._check(ledger)[0], 0)
            self.assertEqual(self._check(ledger, "before-ledger")[0], 0)

    def test_a_base_that_does_not_exist_is_an_error_not_an_empty_ledger(self):
        with tempfile.TemporaryDirectory() as d:
            repo, ledger = self._repo(d)
            code, out = self._check(ledger, "no-such-branch")
            self.assertEqual(code, 1, out)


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
    def test_the_rebuilt_snapshots_are_marked_and_no_hash_changed(self):
        lines = fp.parse((ROOT / fp.LEDGER).read_text())
        self.assertEqual(len(REBUILT_2026_10_27), 42)
        self.assertEqual(len(REBUILT_BY_2026_10_20), 52)
        self.assertEqual(sorted(o["day"] for o in lines if "rebuilt" in o), REBUILT_2026_10_27)
        self.assertEqual(sorted(o["day"] for o in lines if "rebuilt_by" in o), REBUILT_BY_2026_10_20)
        for o in lines:
            if "rebuilt" in o:
                self.assertEqual(o["rebuilt"], "2026-10-27", o["file"])
            if "rebuilt_by" in o:
                self.assertEqual(o["rebuilt_by"], "2026-10-20", o["file"])
            if "rebuilt" in o or "rebuilt_by" in o:
                self.assertEqual(o["file"], o["day"] + ".json.gz")
        # the first 94 days, every weekday Jun 9 to Oct 16, are all reconstructions; nothing after is marked
        marked = sorted(REBUILT_2026_10_27 + REBUILT_BY_2026_10_20)
        self.assertEqual(marked, sorted(o["day"] for o in lines if o["day"] <= "2026-10-16"))
        self.assertEqual(len(marked), 94)
        back = [o for o in lines if o["hashed"] == "2026-12-29"]
        digest = hashlib.sha256("".join(f"{o['file']} {o['bytes']} {o['sha256']}\n" for o in back).encode()).hexdigest()
        self.assertEqual(digest, BACKFILL_HASHES, "a backfill hash changed")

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
    def test_the_job_checks_the_prefix_before_it_commits_and_after_the_push(self):
        y = (ROOT / ".github" / "workflows" / "fingerprints.yml").read_text()
        before_at = y.index("git show HEAD:data/fingerprints.jsonl > \"$RUNNER_TEMP/fingerprints.before\"")
        run_at = y.index("snapshot_fingerprints.py run")
        prefix_at = y.index("snapshot_fingerprints.py check-prefix")
        push_at = y.index("commit-and-push.sh \"")
        after_at = y.index("git show HEAD:data/fingerprints.jsonl > \"$RUNNER_TEMP/fingerprints.after\"")
        landed_at = y.index("check-prefix \"$RUNNER_TEMP/fingerprints.before\" \"$RUNNER_TEMP/fingerprints.after\"")
        self.assertLess(before_at, run_at)
        self.assertLess(run_at, prefix_at)
        self.assertLess(prefix_at, push_at)
        self.assertLess(push_at, after_at)
        self.assertLess(after_at, landed_at)
        self.assertIn("set -o pipefail", y)
        self.assertIn("git add data/fingerprints.jsonl", y)
        self.assertNotIn("git add -A", y, "the job stages its ledger only")

    def test_the_ledger_has_no_merge_driver(self):
        attr = subprocess.run(["git", "check-attr", "merge", "--", fp.LEDGER], cwd=ROOT, capture_output=True,
                              text=True, check=True).stdout
        self.assertIn("merge: unspecified", attr, "a rebase must stop on the ledger, never merge its lines")

    def test_every_pull_request_runs_the_prefix_check_against_its_base(self):
        y = (ROOT / ".github" / "workflows" / "test.yml").read_text()
        self.assertIn("snapshot_fingerprints.py check-base origin/fingerprint-base", y)
        self.assertIn("refs/heads/$BASE:refs/remotes/origin/fingerprint-base", y)
        self.assertIn("BASE: ${{ github.base_ref }}", y)


if __name__ == "__main__":
    r = unittest.main(exit=False, verbosity=1).result
    skipped = len(r.skipped)
    if skipped:
        print(f"{skipped} skipped: a skip is not a pass")
    sys.exit(0 if r.wasSuccessful() and not skipped else 1)
