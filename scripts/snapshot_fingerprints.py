#!/usr/bin/env python3
"""A public, dated fingerprint of every daily bid snapshot. 2026-12-29.

WHAT THIS IS

The daily bid snapshots (one file per Central-time weekday at 15:00, and a second at 18:00) are kept in a private
archive. This script writes one public line per snapshot file to data/fingerprints.jsonl:

    {"day":"2026-12-28","file":"2026-12-28.json.gz","bytes":151234,"sha256":"<64 hex>","hashed":"2026-12-29"}

  day     the snapshot's own Central-time day, from its file name
  file    the file name in the archive (a second snapshot that day ends -1800)
  bytes   the length of the stored file, in bytes
  sha256  the sha256 of the exact stored bytes (the .json.gz file as kept, not the JSON inside it)
  hashed  the Central-time day this line was written. Lines written on 2026-12-29 for days before it are the
          one-time backfill: they say when the hash was taken, never that it was taken earlier.

No prices, no elevator names, nothing from inside the file: only its length and hash. Once this repository's history
holds a line, the file it names cannot be changed later without the hash showing it.

APPEND ONLY

A line, once written, never changes. `run` only adds lines for files the ledger does not name yet, and refuses to
write when the ledger on disk is not a byte-for-byte prefix of what it would write. `check-prefix OLD NEW` is the same
check between two copies of the ledger (the workflow runs it against the last commit before it commits).

HOW TO RECOMPUTE A LINE (docs/FINGERPRINTS.md has the long form)

    sha256sum 2026-12-28.json.gz      # must equal the line's sha256
    wc -c < 2026-12-28.json.gz        # must equal the line's bytes
    python3 scripts/snapshot_fingerprints.py hash 2026-12-28.json.gz

COMMANDS

    run    --ledger data/fingerprints.jsonl (--from-api | --from-git DIR | --from-dir DIR) [--ref raw] [--hashed DAY]
    verify --ledger data/fingerprints.jsonl (--from-git DIR | --from-dir DIR | --from-api)
    hash   FILE...
    check-prefix OLD NEW
"""
import argparse
import datetime as dt
import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

LEDGER = "data/fingerprints.jsonl"
FOLDER = "bids-daily"
NAME = re.compile(r"^(\d{4})-(\d{2})-(\d{2})(?:-(\d{4}))?\.json\.gz$")
DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
SHA = re.compile(r"^[0-9a-f]{64}$")
FIELDS = ("day", "file", "bytes", "sha256", "hashed")
UA = "AGSIST/1.0 agsist-bidreader (+https://agsist.com; snapshot fingerprints)"
API = "https://api.github.com"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Refused(Exception):
    """The ledger would change in a way it must never change."""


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


def line_for(name, data, hashed):
    day = day_of(name)
    if not day:
        raise ValueError(f"not a snapshot file name: {name}")
    if not DAY.match(hashed or ""):
        raise ValueError(f"hashed must be a day (YYYY-MM-DD): {hashed!r}")
    if hashed < day:
        raise Refused(f"{name}: a hash cannot be dated {hashed}, before the snapshot's own day {day}")
    return {"day": day, "file": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(), "hashed": hashed}


def dumps(line):
    return json.dumps({k: line[k] for k in FIELDS}, separators=(",", ":"))


def parse(text):
    """The ledger's lines, each checked. Raises ValueError on the first bad one."""
    out, seen = [], set()
    if text and not text.endswith("\n"):
        raise ValueError("the ledger does not end with a newline (a cut-off write?)")
    for i, raw in enumerate(text.splitlines(), 1):
        try:
            obj = json.loads(raw)
        except json.JSONDecodeError as e:
            raise ValueError(f"line {i}: not JSON ({e.msg})")
        if not isinstance(obj, dict) or tuple(obj) != FIELDS:
            raise ValueError(f"line {i}: fields must be exactly {', '.join(FIELDS)} in that order")
        if dumps(obj) != raw:
            raise ValueError(f"line {i}: not in the one written form (spacing or key order)")
        if day_of(obj["file"]) != obj["day"]:
            raise ValueError(f"line {i}: day {obj['day']} does not match file {obj['file']}")
        if not isinstance(obj["bytes"], int) or isinstance(obj["bytes"], bool) or obj["bytes"] <= 0:
            raise ValueError(f"line {i}: bytes must be a positive whole number")
        if not SHA.match(str(obj["sha256"])):
            raise ValueError(f"line {i}: sha256 must be 64 lowercase hex characters")
        if not DAY.match(str(obj["hashed"])) or obj["hashed"] < obj["day"]:
            raise ValueError(f"line {i}: hashed {obj['hashed']} is not a day on or after {obj['day']}")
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


# ---- where the snapshot files are read from. Each source yields (name, blob_sha or None, fetch()) per file. ----

def _keep(path):
    parts = path.split("/")
    if len(parts) != 3 or parts[0] != FOLDER:
        return None
    year, name = parts[1], parts[2]
    day = day_of(name)
    return name if day and day[:4] == year else None


def from_dir(root):
    base = os.path.join(root, FOLDER)
    for year in sorted(os.listdir(base)) if os.path.isdir(base) else []:
        d = os.path.join(base, year)
        if not os.path.isdir(d):
            continue
        for name in sorted(os.listdir(d), key=order):
            if _keep(f"{FOLDER}/{year}/{name}"):
                p = os.path.join(d, name)
                yield name, None, (lambda p=p: read_bytes(p))


def from_git(repo, ref):
    out = subprocess.run(["git", "-C", repo, "ls-tree", "-r", ref, "--", FOLDER + "/"],
                         capture_output=True, text=True, check=True).stdout
    rows = []
    for row in out.splitlines():
        meta, path = row.split("\t", 1)
        _mode, kind, sha = meta.split()
        name = _keep(path)
        if kind == "blob" and name:
            rows.append((name, sha))
    for name, sha in sorted(rows, key=lambda r: order(r[0])):
        yield name, sha, (lambda sha=sha: subprocess.run(["git", "-C", repo, "cat-file", "blob", sha],
                                                         capture_output=True, check=True).stdout)


def _get(url, token, raw=False):
    headers = {"User-Agent": UA, "Accept": "application/vnd.github.raw" if raw else "application/vnd.github+json",
               "X-GitHub-Api-Version": "2022-11-28"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            body = r.read()
    except urllib.error.HTTPError as e:  # the message names the path only, never the key
        raise RuntimeError(f"HTTP {e.code} reading {url.split('?')[0].replace(API, '')}") from None
    return body if raw else json.loads(body)


def from_api(repo, ref, token, get=_get):
    top = get(f"{API}/repos/{repo}/contents/{FOLDER}?ref={ref}", token)
    rows = []
    for d in sorted((x for x in top if x.get("type") == "dir" and re.match(r"^\d{4}$", x.get("name", ""))),
                    key=lambda x: x["name"]):
        for f in get(f"{API}/repos/{repo}/contents/{FOLDER}/{d['name']}?ref={ref}", token):
            name = _keep(f"{FOLDER}/{d['name']}/{f.get('name', '')}")
            if f.get("type") == "file" and name:
                rows.append((name, f["sha"]))
    for name, sha in sorted(rows, key=lambda r: order(r[0])):
        yield name, sha, (lambda sha=sha: get(f"{API}/repos/{repo}/git/blobs/{sha}", token, raw=True))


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


def read_bytes(path):
    with open(path, "rb") as f:
        return f.read()


def read_text(path):
    return read_bytes(path).decode("utf-8") if os.path.exists(path) else ""


def cmd_run(a):
    hashed = a.hashed or central_today()
    text = read_text(a.ledger)
    have = {o["file"] for o in parse(text)}
    new = []
    for name, sha, fetch in source_of(a):
        if name in have:
            continue  # never re-read, never rewritten
        if day_of(name) > hashed:
            print(f"skip {name}: dated after {hashed}")
            continue
        new.append(line_for(name, stored_bytes(name, sha, fetch), hashed))
        if a.max and len(new) >= a.max:
            break
    out, added = append(text, new)
    if not added:
        print(f"fingerprints: nothing new ({len(have)} files already in {a.ledger})")
        return 0
    os.makedirs(os.path.dirname(os.path.abspath(a.ledger)), exist_ok=True)
    with open(a.ledger, "a", encoding="utf-8") as f:  # append mode: the old bytes are never rewritten
        f.write(out[len(text):])
    check_prefix(text, read_text(a.ledger))
    for x in added:
        print(f"fingerprint {x['file']} {x['bytes']} bytes sha256 {x['sha256']} hashed {x['hashed']}")
    print(f"fingerprints: {len(added)} added to {a.ledger}")
    return 0


def cmd_verify(a):
    lines = {o["file"]: o for o in parse(read_text(a.ledger))}
    bad = seen = 0
    missing = []
    for name, sha, fetch in source_of(a):
        o = lines.get(name)
        if o is None:
            missing.append(name)
            continue
        data = stored_bytes(name, sha, fetch)
        seen += 1
        if len(data) != o["bytes"] or hashlib.sha256(data).hexdigest() != o["sha256"]:
            bad += 1
            print(f"DIFFERS {name}: ledger {o['bytes']} bytes {o['sha256']}, "
                  f"now {len(data)} bytes {hashlib.sha256(data).hexdigest()}")
    for name in missing:
        print(f"not in the ledger yet: {name}")
    print(f"verify: {seen} files recomputed, {bad} differ, {len(missing)} not in the ledger yet")
    return 1 if bad else 0


def cmd_hash(a):
    for p in a.files:
        data = read_bytes(p)
        print(json.dumps({"file": os.path.basename(p), "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()},
                         separators=(",", ":")))
    return 0


def cmd_check_prefix(a):
    check_prefix(read_bytes(a.old), read_bytes(a.new))
    print("append only: the old ledger is an exact prefix of the new one")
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
    a = ap.parse_args(argv)
    try:
        return {"run": cmd_run, "verify": cmd_verify, "hash": cmd_hash, "check-prefix": cmd_check_prefix}[a.cmd](a)
    except (Refused, ValueError, RuntimeError, subprocess.CalledProcessError) as e:
        print(f"::error title=snapshot fingerprints::{e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
