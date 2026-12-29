# Snapshot fingerprints

`data/fingerprints.jsonl` holds one line for every daily cash bid snapshot (from 2026-12-29). A snapshot is one
gzipped JSON file per Central-time weekday from 15:00, and a second from 18:00 (its name ends `-1800`). The files are
kept in a private archive; this file is the public record that each one existed, byte for byte, by the time its line
was committed here.

```
{"day":"2026-12-28","file":"2026-12-28.json.gz","bytes":199932,"sha256":"78788e2f...","git":"...","hashed":"2026-12-29"}
```

| field | what it is |
|---|---|
| `day` | the snapshot's Central-time day, from its file name |
| `file` | the file name in the archive |
| `bytes` | the length of the stored file in bytes |
| `sha256` | the sha256 of the exact stored bytes: the `.json.gz` file as kept, not the JSON inside it |
| `git` | the git blob id of the same bytes, so each run can check the whole archive from its file listing |
| `hashed` | the Central-time day the line was written |
| `rebuilt` | only on a file reconstructed after its day, when a commit proves the day the stored file was written (below) |
| `rebuilt_by` | only on a file reconstructed after its day when no commit proves the day: the stored file existed by then, so it was rebuilt on or before it (below) |

No prices, no elevator names and nothing else from inside a file is published here.

## The backfill

The lines for snapshots taken before 2026-12-29 were all written once, on 2026-12-29, and say `"hashed":"2026-12-29"`.
They prove those files have not changed since that day, not since the day each was taken.

## The rebuilt snapshots

The archive's first 94 snapshots, every weekday from 2026-06-09 to 2026-10-16, were not written on their own day.
They were reconstructed later from history, and each says so in its own `origin` field. Their hashes are of the
files as stored now.

- 52 files, 2026-06-09 to 2026-08-19: rebuilt from the git history of the bids feed. The archive's history begins
  with a copy taken on 2026-10-20 that already holds these exact bytes, and no earlier commit is left to prove the
  day they were written, so their lines say `"rebuilt_by":"2026-10-20"`: rebuilt on or before that day.
- 42 files, 2026-08-20 to 2026-10-16: rebuilt on 2026-10-27 from this repository's bid board history, in one
  archive commit of that day (41 replaced earlier versions; 2026-09-01 was stored then for the first time). Their
  lines say `"rebuilt":"2026-10-27"`.

From 2026-10-19 on, every snapshot was written by the live writer on its own day and carries no `origin`.

Only a reconstruction that sets `origin` in the file is marked automatically: the fingerprint job reads that field
from every new file and marks its line `"rebuilt_by"` its hash day. The backfill and the board-history rebuild set
it, and from 2026-12-29 so does a snapshot built on any day but its own (a hand build of a past day from an old
file). A file rebuilt some other way without an `origin` would read as written live, so whoever makes one sets it.

## When a line is written

The fingerprint job (`.github/workflows/fingerprints.yml`) runs at 21:47, 23:47, 00:47 and 02:47 UTC on weekdays.
In Central standard time the 21:47 run takes the 15:00 file about 47 minutes after 15:00 and the 00:47 run the 18:00
file about 47 minutes after 18:00; the other two are second tries for a late file. In Central daylight time the
15:00 file waits about 1 hour 40 minutes for the 21:47 run, and the 23:47 run takes the 18:00 file. `hashed` always
says the day the line was really written.

## Every run checks the whole archive

Before it adds anything, the job compares every file in the archive listing with its line (git blob id and length).
A file that changed, or a file the ledger names that the archive no longer has, fails the run with an error and
nothing is written.

## Append only

A line is never changed or removed. The script adds lines only for files the ledger does not name, refuses to write
a different line for a file it already names, and checks that the old ledger is an exact byte prefix of the new one.
The job runs that check before it commits and again on what landed after the push. The ledger has no merge driver:
a conflicting change stops the rebase; anything else is caught after the push by the landed check. Every pull
request runs the same prefix check against main. Git history is the date: the commit that added a line shows when
it was public.

A pull request check that was green can go red when it is re-run after the job has appended lines to main: the
branch's copy is then behind, not edited. Update the branch from main (merge main into it) and the check passes.

## When a stored snapshot is replaced

A line is never rewritten, so once a file has a line, replacing that file in the archive (even for a good reason)
makes every run fail with "changed in the archive" and add nothing until the original bytes are back. To restore
them, write the blob the line names straight back from the archive's own history, on the archive branch:

```
git cat-file blob <the line's git> > bids-daily/<year>/<file>
python3 scripts/snapshot_fingerprints.py hash bids-daily/<year>/<file>   # sha256 and git equal the line's
# then commit and push
```

Run it in a full clone of the archive branch (not a shallow one): the blob id names the exact bytes, and the
history that holds them keeps them, whatever commits came after.

## How to recompute a line

With a copy of the snapshot file:

```
sha256sum 2026-12-28.json.gz          # equals the line's sha256
wc -c < 2026-12-28.json.gz            # equals the line's bytes
git hash-object 2026-12-28.json.gz    # equals the line's git
python3 scripts/snapshot_fingerprints.py hash 2026-12-28.json.gz
```

Do not unzip it first: the hash is of the stored `.json.gz` bytes. To recompute every line from a folder laid out
like the archive (`bids-daily/<year>/<file>`):

```
python3 scripts/snapshot_fingerprints.py verify --from-dir <folder>
```

It prints one `DIFFERS` line per file whose bytes no longer match, one `GONE` line per file missing, and exits 1 if
any differ or are gone.
