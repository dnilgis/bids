# Snapshot fingerprints

`data/fingerprints.jsonl` holds one line for every daily cash bid snapshot (from 2026-12-29). A snapshot is one
gzipped JSON file per Central-time weekday from 15:00, and a second from 18:00 (its name ends `-1800`). The files are
kept in a private archive; this file is the public record that each one existed, byte for byte, by the time its line
was committed here.

```
{"day":"2026-12-28","file":"2026-12-28.json.gz","bytes":199932,"sha256":"78788e2f...","hashed":"2026-12-29"}
```

| field | what it is |
|---|---|
| `day` | the snapshot's Central-time day, from its file name |
| `file` | the file name in the archive |
| `bytes` | the length of the stored file in bytes |
| `sha256` | the sha256 of the exact stored bytes: the `.json.gz` file as kept, not the JSON inside it |
| `hashed` | the Central-time day the line was written |

No prices, no elevator names and nothing else from inside a file is published here.

## The backfill

The lines for snapshots taken before 2026-12-29 were all written once, on 2026-12-29, and say `"hashed":"2026-12-29"`.
They prove those files have not changed since that day, not since the day each was taken. From then on the
fingerprint job adds each new snapshot's line a few minutes after it lands, usually the same day; `hashed` always says the day it was really written
(`.github/workflows/fingerprints.yml`).

## Append only

A line is never changed or removed. The script adds lines only for files the ledger does not name, refuses to write
a different line for a file it already names, and checks that the old ledger is an exact byte prefix of the new one.
The job runs the same check against the last commit before it commits. Git history is the date: the commit that
added a line shows when it was public.

## How to recompute a line

With a copy of the snapshot file:

```
sha256sum 2026-12-28.json.gz          # equals the line's sha256
wc -c < 2026-12-28.json.gz            # equals the line's bytes
python3 scripts/snapshot_fingerprints.py hash 2026-12-28.json.gz
```

Do not unzip it first: the hash is of the stored `.json.gz` bytes. To recompute every line from a folder laid out
like the archive (`bids-daily/<year>/<file>`):

```
python3 scripts/snapshot_fingerprints.py verify --from-dir <folder>
```

It prints one `DIFFERS` line per file whose bytes no longer match and exits 1 if any differ.
