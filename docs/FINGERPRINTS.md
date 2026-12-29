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
| `rebuilt` | only on a file rewritten after its day: the day the stored file was written (below) |

No prices, no elevator names and nothing else from inside a file is published here.

## The backfill

The lines for snapshots taken before 2026-12-29 were all written once, on 2026-12-29, and say `"hashed":"2026-12-29"`.
They prove those files have not changed since that day, not since the day each was taken.

## The rebuilt snapshots

On 2026-10-27 the 42 weekday snapshots from 2026-08-20 to 2026-10-16 were rebuilt from this repository's own bid
history (one of them, 2026-09-01, was stored then for the first time). Those files were not
written on their own day, and their lines say so with `"rebuilt":"2026-10-27"`. Their hashes are of the files as
stored now, the rebuilt ones.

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
The job runs that check before it commits and again on what landed after the push, and the ledger has no merge
driver, so a rebase that meets another change to it stops. Every pull request runs the same prefix check against
main. Git history is the date: the commit that added a line shows when it was public.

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
