#!/usr/bin/env python3
"""A public, dated fingerprint of every daily bid snapshot. 2026-12-29.

WHAT THIS IS

The daily bid snapshots (one file per Central-time weekday from 15:00, and a second from 18:00) are kept in a
private archive. This script writes one public line per snapshot file to data/fingerprints.jsonl:

    {"day":"2026-12-28","file":"2026-12-28.json.gz","bytes":199932,"sha256":"<64 hex>","git":"<40 hex>",
     "hashed":"2026-12-29"}

  day      the snapshot's own Central-time day, from its file name
  file     the file name in the archive (a second snapshot that day ends -1800)
  bytes    the length of the stored file, in bytes
  sha256   the sha256 of the exact stored bytes (the .json.gz file as kept, not the JSON inside it)
  git      the git blob id of the same bytes (sha1 of "blob <bytes>\\0" + the bytes), so every run can compare the
           whole archive with the ledger from its file listing alone
  hashed   the Central-time day this line was written. Lines written on 2026-12-29 for days before it are the
           one-time backfill: they say when the hash was taken, never that it was taken earlier.
  rebuilt     only on a file reconstructed after its day, when a commit proves the day the stored bytes were
              written: 2026-10-27 for the 42 snapshots from Aug 20 to Oct 16 rebuilt from the bids board history.
  rebuilt_by  only on a file reconstructed after its day when no commit proves the day: the stored bytes existed
              by then ("rebuilt on or before"). 2026-10-20 for the 52 snapshots from Jun 9 to Aug 19 rebuilt from
              the git history of the bids feed; the archive's history starts with them on Oct 20.
  Only a reconstruction that sets "origin" in the file is marked automatically: `run` reads that field from every
  new file and marks the line "rebuilt_by" its hash day. The backfill and the board-history rebuild set it, and
  from 2026-12-29 so does a build for any day but the build's own (build --day <past day>). A file rebuilt some
  other way without an "origin" reads as written live; whoever makes one sets the field.

No prices, no elevator names, nothing from inside the file. Once this repository's history holds a line, the file it
names cannot change without the hash showing it.

EVERY RUN CHECKS THE WHOLE ARCHIVE

`run` first compares every file the archive lists with the ledger (git blob id and length, from the listing, no
download). A file whose bytes changed, or a file the ledger names that the archive no longer has, fails the run
loudly and nothing is written. Only then are lines added for new files.

APPEND ONLY

A line, once written, never changes. `run` refuses to write a different line for a file the ledger names and checks
the old ledger is a byte prefix of the new one. `check-prefix OLD NEW` is that check between two copies; `check-base
REF` runs it between the ledger at a git ref (origin/main, in the pull request check) and the working copy.

HOW TO RECOMPUTE A LINE (docs/FINGERPRINTS.md has the long form)

    sha256sum 2026-12-28.json.gz      # must equal the line's sha256
    wc -c < 2026-12-28.json.gz        # must equal the line's bytes
    git hash-object 2026-12-28.json.gz   # must equal the line's git
    python3 scripts/snapshot_fingerprints.py hash 2026-12-28.json.gz

COMMANDS

    run    [--ledger L] (--from-api | --from-git DIR | --from-dir DIR) [--ref raw] [--hashed DAY]
    verify [--ledger L] (--from-git DIR | --from-dir DIR | --from-api)
    hash   FILE...
    check-prefix OLD NEW
    check-base REF [--ledger L]
"""
import argparse
import gzip
import datetime as dt
import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
import zlib

LEDGER = "data/fingerprints.jsonl"
FOLDER = "bids-daily"
NAME = re.compile(r"^(\d{4})-(\d{2})-(\d{2})(?:-(\d{4}))?\.json\.gz$")
DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
SHA = re.compile(r"^[0-9a-f]{64}$")
GIT = re.compile(r"^[0-9a-f]{40}$")
FIELDS = ("day", "file", "bytes", "sha256", "git", "hashed")
OPTIONAL = ("rebuilt", "rebuilt_by")
UA = "AGSIST/1.0 agsist-bidreader (+https://agsist.com; snapshot fingerprints)"
API = "https://api.github.com"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Refused(Exception):
    """The ledger would change in a way it must never change, or the archive changed under it."""


def central_today():
    try:
        from zoneinfo import ZoneInfo
        return dt.datetime.now(ZoneInfo("America/Chicago")).date().isoformat()
    except Exception:  # no tz database: Central standard time is UTC-6, close enough to name the day
        return (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=6)).date().isoformat()


def git_blob_sha(data):
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def day_of(name):
    m = NAME.match(name)
    if not m:
        return None
    day = f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    try:
        dt.date.fromisoformat(day)
    except ValueError:
        return None
    return day


def order(name):
    """Files in time order: a day's 15:00 snapshot (no suffix) before its 18:00 one (-1800)."""
    m = NAME.match(name)
    return (day_of(name) or "", m.group(4) or "1500") if m else ("", name)


def reconstructed(data):
    """True when the snapshot carries an "origin" (a backfill or rebuild says where it came from; the live writer
    never sets one). A file that is not gzipped JSON is an error: it needs a person, not a guess."""
    try:
        doc = json.loads(gzip.decompress(data))
    except (OSError, EOFError, ValueError, zlib.error) as e:
        raise RuntimeError(f"not a gzipped JSON snapshot ({type(e).__name__})") from None
    return isinstance(doc, dict) and doc.get("origin") is not None


def line_for(name, data, hashed, rebuilt=None, rebuilt_by=None):
    day = day_of(name)
    if not day:
        raise ValueError(f"not a snapshot file name: {name}")
    if not DAY.match(hashed or ""):
        raise ValueError(f"hashed must be a day (YYYY-MM-DD): {hashed!r}")
    if hashed < day:
        raise Refused(f"{name}: a hash cannot be dated {hashed}, before the snapshot's own day {day}")
    line = {"day": day, "file": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
            "git": git_blob_sha(data), "hashed": hashed}
    if rebuilt and rebuilt_by:
        raise ValueError(f"{name}: rebuilt or rebuilt_by, not both")
    if rebuilt:
        line["rebuilt"] = rebuilt
    if rebuilt_by:
        line["rebuilt_by"] = rebuilt_by
    return line


def dumps(line):
    keys = FIELDS + tuple(k for k in OPTIONAL if k in line)
    return json.dumps({k: line[k] for k in keys}, separators=(",", ":"))


def parse(text):
    """The ledger's lines, each checked. Raises ValueError on the first bad one."""
    out, seen = [], set()
    if text and not text.endswith("\n"):
        raise ValueError("the ledger does not end with a newline (a cut-off write?)")
    tails = {()} | {(k,) for k in OPTIONAL}
    for i, raw in enumerate(text.splitlines(), 1):
        try:
            obj = json.loads(raw)
        except json.JSONDecodeError as e:
            raise ValueError(f"line {i}: not JSON ({e.msg})")
        if not isinstance(obj, dict) or tuple(obj)[:len(FIELDS)] != FIELDS \
                or tuple(obj)[len(FIELDS):] not in tails:
            raise ValueError(f"line {i}: fields must be exactly {', '.join(FIELDS)} (then one of rebuilt, "
                             "rebuilt_by, if any) in order")
        if dumps(obj) != raw:
            raise ValueError(f"line {i}: not in the one written form (spacing or key order)")
        if day_of(obj["file"]) != obj["day"]:
            raise ValueError(f"line {i}: day {obj['day']} does not match file {obj['file']}")
        if not isinstance(obj["bytes"], int) or isinstance(obj["bytes"], bool) or obj["bytes"] <= 0:
            raise ValueError(f"line {i}: bytes must be a positive whole number")
        if not SHA.match(str(obj["sha256"])):
            raise ValueError(f"line {i}: sha256 must be 64 lowercase hex characters")
        if not GIT.match(str(obj["git"])):
            raise ValueError(f"line {i}: git must be 40 lowercase hex characters")
        if not DAY.match(str(obj["hashed"])) or obj["hashed"] < obj["day"]:
            raise ValueError(f"line {i}: hashed {obj['hashed']} is not a day on or after {obj['day']}")
        for k in OPTIONAL:
            if k in obj and (not DAY.match(str(obj[k])) or not obj["day"] <= obj[k] <= obj["hashed"]):
                raise ValueError(f"line {i}: {k} {obj[k]} must be a day between {obj['day']} and {obj['hashed']}")
        if obj["file"] in seen:
            raise ValueError(f"line {i}: {obj['file']} is already in the ledger")
        seen.add(obj["file"])
        out.append(obj)
    return out


def check_prefix(old, new):
    """Every byte of the old ledger must still be there, first, in the new one."""
    if isinstance(old, str):
        old = old.encode()
    if isinstance(new, str):
        new = new.encode()
    if not new.startswith(old):
        n = next((i for i, (a, b) in enumerate(zip(old, new)) if a != b), min(len(old), len(new)))
        line = old[:n].count(b"\n") + 1
        raise Refused(f"the ledger is append only: line {line} of the old copy changed or went missing")
    parse(new.decode())
    return True


def append(ledger_text, new_lines):
    """The ledger with new_lines added at the end. A line for a file already in the ledger is dropped when it is
    identical and refused when it differs: a past line can never be rewritten."""
    have = {o["file"]: o for o in parse(ledger_text)}
    add = []
    for line in new_lines:
        old = have.get(line["file"])
        if old is not None:
            if dumps(old) != dumps(line):
                raise Refused(f"{line['file']} already has a line; it is never rewritten "
                              f"(stored sha256 {old['sha256'][:12]}..., offered {line['sha256'][:12]}...)")
            continue
        have[line["file"]] = line
        add.append(line)
    out = ledger_text + "".join(dumps(x) + "\n" for x in add)
    check_prefix(ledger_text, out)
    return out, add


def changed(lines, listed):
    """Problems between the ledger and the archive listing, one sentence each. listed: {name: (blob id, size)}."""
    out = []
    for o in lines:
        got = listed.get(o["file"])
        if got is None:
            out.append(f"{o['file']} is in the ledger and no longer in the archive")
        elif got != (o["git"], o["bytes"]):
            out.append(f"{o['file']} changed in the archive: ledger {o['bytes']} bytes git {o['git'][:12]}, "
                       f"archive {got[1]} bytes git {got[0][:12]}")
    return out


# ---- where the snapshot files are read from. Each source is a list of (name, blob id, size, fetch()). ----

def _keep(path):
    parts = path.split("/")
    if len(parts) != 3 or parts[0] != FOLDER:
        return None
    year, name = parts[1], parts[2]
    day = day_of(name)
    return name if day and day[:4] == year else None


def read_bytes(path):
    with open(path, "rb") as f:
        return f.read()


def from_dir(root):
    rows, base = [], os.path.join(root, FOLDER)
    for year in sorted(os.listdir(base)) if os.path.isdir(base) else []:
        d = os.path.join(base, year)
        if not os.path.isdir(d):
            continue
        for name in os.listdir(d):
            if _keep(f"{FOLDER}/{year}/{name}"):
                p = os.path.join(d, name)
                data = read_bytes(p)
                rows.append((name, git_blob_sha(data), len(data), (lambda p=p: read_bytes(p))))
    return sorted(rows, key=lambda r: order(r[0]))


def from_git(repo, ref):
    out = subprocess.run(["git", "-C", repo, "ls-tree", "-r", "-l", ref, "--", FOLDER + "/"],
                         capture_output=True, text=True, check=True).stdout
    rows = []
    for row in out.splitlines():
        meta, path = row.split("\t", 1)
        _mode, kind, sha, size = meta.split()
        name = _keep(path)
        if kind == "blob" and name:
            rows.append((name, sha, int(size),
                         (lambda sha=sha: subprocess.run(["git", "-C", repo, "cat-file", "blob", sha],
                                                         capture_output=True, check=True).stdout)))
    return sorted(rows, key=lambda r: order(r[0]))


def _get(url, token, raw=False, what="the archive listing"):
    headers = {"User-Agent": UA, "Accept": "application/vnd.github.raw" if raw else "application/vnd.github+json",
               "X-GitHub-Api-Version": "2022-11-28"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            body = r.read()
    except urllib.error.HTTPError as e:  # public log: the file name and the status, never the archive's address
        raise RuntimeError(f"HTTP {e.code} reading {what}") from None
    except urllib.error.URLError as e:
        raise RuntimeError(f"could not read {what} ({type(e.reason).__name__})") from None
    return body if raw else json.loads(body)


def from_api(repo, ref, token, get=_get):
    top = get(f"{API}/repos/{repo}/contents/{FOLDER}?ref={ref}", token)
    rows = []
    for d in sorted((x for x in top if x.get("type") == "dir" and re.match(r"^\d{4}$", x.get("name", ""))),
                    key=lambda x: x["name"]):
        for f in get(f"{API}/repos/{repo}/contents/{FOLDER}/{d['name']}?ref={ref}", token,
                     what=f"the archive listing for {d['name']}"):
            name = _keep(f"{FOLDER}/{d['name']}/{f.get('name', '')}")
            if f.get("type") == "file" and name:
                sha = f["sha"]
                rows.append((name, sha, int(f["size"]),
                             (lambda sha=sha, name=name: get(f"{API}/repos/{repo}/git/blobs/{sha}", token,
                                                             raw=True, what=name))))
    return sorted(rows, key=lambda r: order(r[0]))


def stored_bytes(name, sha, fetch):
    data = fetch()
    if sha and git_blob_sha(data) != sha:
        raise RuntimeError(f"{name}: the bytes read are not the stored file (git blob id differs)")
    return data


def engine_repo():
    with open(os.path.join(ROOT, ".github", "engine-paths")) as f:
        for row in f:
            p = row.split()
            if len(p) == 2 and p[0] == "repo":
                return p[1]
    raise RuntimeError("no repo line in .github/engine-paths")


def source_of(a):
    if a.from_dir:
        return from_dir(a.from_dir)
    if a.from_git:
        return from_git(a.from_git, a.ref)
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""
    if not token:
        raise RuntimeError("--from-api needs GH_TOKEN (a key that can read the archive)")
    return from_api(a.repo or engine_repo(), a.ref, token)


def read_text(path):
    return read_bytes(path).decode("utf-8") if os.path.exists(path) else ""


def cmd_run(a):
    hashed = a.hashed or central_today()
    text = read_text(a.ledger)
    lines = parse(text)
    have = {o["file"] for o in lines}
    rows = source_of(a)
    problems = changed(lines, {name: (sha, size) for name, sha, size, _f in rows})
    if problems:
        for p in problems:
            print(f"::error title=snapshot fingerprints::{p}")
        print(f"fingerprints: {len(problems)} archive file(s) differ from the ledger; nothing written")
        return 1
    new = []
    for name, sha, _size, fetch in rows:
        if name in have:
            continue  # checked above against its blob id and length; never rewritten
        if day_of(name) > hashed:
            print(f"skip {name}: dated after {hashed}")
            continue
        data = stored_bytes(name, sha, fetch)
        try:
            rebuilt_by = hashed if reconstructed(data) else None
        except RuntimeError as e:
            print(f"::error title=snapshot fingerprints::{name}: {e}")
            print("fingerprints: nothing written")
            return 1
        new.append(line_for(name, data, hashed, rebuilt_by=rebuilt_by))
        if a.max and len(new) >= a.max:
            break
    out, added = append(text, new)
    print(f"fingerprints: {len(lines)} files in the ledger match the archive")
    if not added:
        print("fingerprints: nothing new")
        return 0
    os.makedirs(os.path.dirname(os.path.abspath(a.ledger)), exist_ok=True)
    with open(a.ledger, "a", encoding="utf-8") as f:  # append mode: the old bytes are never rewritten
        f.write(out[len(text):])
    check_prefix(text, read_text(a.ledger))
    for x in added:
        mark = " (reconstructed: rebuilt_by)" if "rebuilt_by" in x else ""
        print(f"fingerprint {x['file']} {x['bytes']} bytes sha256 {x['sha256']} hashed {x['hashed']}{mark}")
    print(f"fingerprints: {len(added)} added")
    return 0


def cmd_verify(a):
    lines = {o["file"]: o for o in parse(read_text(a.ledger))}
    bad = seen = 0
    missing = []
    rows = source_of(a)
    names = {r[0] for r in rows}
    for name, sha, _size, fetch in rows:
        o = lines.get(name)
        if o is None:
            missing.append(name)
            continue
        data = stored_bytes(name, sha, fetch)
        seen += 1
        if len(data) != o["bytes"] or hashlib.sha256(data).hexdigest() != o["sha256"] or git_blob_sha(data) != o["git"]:
            bad += 1
            print(f"DIFFERS {name}: ledger {o['bytes']} bytes {o['sha256']}, "
                  f"now {len(data)} bytes {hashlib.sha256(data).hexdigest()}")
    gone = [n for n in lines if n not in names]
    for name in gone:
        print(f"GONE {name}: in the ledger, not in the archive")
    for name in missing:
        print(f"not in the ledger yet: {name}")
    print(f"verify: {seen} files recomputed, {bad} differ, {len(gone)} gone, {len(missing)} not in the ledger yet")
    return 1 if bad or gone else 0


def cmd_hash(a):
    for p in a.files:
        data = read_bytes(p)
        print(json.dumps({"file": os.path.basename(p), "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
                          "git": git_blob_sha(data)}, separators=(",", ":")))
    return 0


def cmd_check_prefix(a):
    check_prefix(read_bytes(a.old), read_bytes(a.new))
    print("append only: the old ledger is an exact prefix of the new one")
    return 0


def at_ref(ref, path, cwd):
    """The ledger's bytes at a git ref; empty only when the ref has no such file yet."""
    rel = os.path.relpath(os.path.abspath(path), cwd).replace(os.sep, "/")
    have = subprocess.run(["git", "-C", cwd, "cat-file", "-e", f"{ref}:{rel}"], capture_output=True)
    if have.returncode != 0:
        subprocess.run(["git", "-C", cwd, "rev-parse", "--verify", "--quiet", ref + "^{commit}"],
                       capture_output=True, check=True)  # a ref that does not exist is an error, not "empty"
        return b""
    return subprocess.run(["git", "-C", cwd, "show", f"{ref}:{rel}"], capture_output=True, check=True).stdout


def cmd_check_base(a):
    cwd = subprocess.run(["git", "-C", os.path.dirname(os.path.abspath(a.ledger)), "rev-parse", "--show-toplevel"],
                         capture_output=True, text=True, check=True).stdout.strip()
    old = at_ref(a.ref, a.ledger, cwd)
    check_prefix(old, read_bytes(a.ledger) if os.path.exists(a.ledger) else b"")
    print(f"append only: the ledger at {a.ref} is an exact prefix of this one")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description="Public sha256 fingerprints of the daily bid snapshots.")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for n in ("run", "verify"):
        s = sub.add_parser(n)
        s.add_argument("--ledger", default=os.path.join(ROOT, LEDGER))
        g = s.add_mutually_exclusive_group(required=True)
        g.add_argument("--from-api", action="store_true")
        g.add_argument("--from-git", metavar="DIR")
        g.add_argument("--from-dir", metavar="DIR")
        s.add_argument("--ref", default="raw")
        s.add_argument("--repo", default="")
        if n == "run":
            s.add_argument("--hashed", default="")
            s.add_argument("--max", type=int, default=0)
    s = sub.add_parser("hash")
    s.add_argument("files", nargs="+")
    s = sub.add_parser("check-prefix")
    s.add_argument("old")
    s.add_argument("new")
    s = sub.add_parser("check-base")
    s.add_argument("ref")
    s.add_argument("--ledger", default=os.path.join(ROOT, LEDGER))
    a = ap.parse_args(argv)
    cmds = {"run": cmd_run, "verify": cmd_verify, "hash": cmd_hash, "check-prefix": cmd_check_prefix,
            "check-base": cmd_check_base}
    try:
        return cmds[a.cmd](a)
    except subprocess.CalledProcessError as e:
        print(f"::error title=snapshot fingerprints::git {e.cmd[3] if len(e.cmd) > 3 else ''} failed "
              f"(exit {e.returncode})")
        return 1
    except (Refused, ValueError, RuntimeError, OSError) as e:
        print(f"::error title=snapshot fingerprints::{e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
