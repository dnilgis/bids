#!/usr/bin/env python3
"""The split between a licensee's name and its town, checked against real places (Dec 26, 2026).

The PDF patterns take the name greedily, so the name ran up to the LAST point the town could start:

    POET GRAIN, LLC BBIG STONE CITY A+VCS      -> "POET GRAIN, LLC BBIG" in "TONE CITY"     (South Dakota)
    12 Ag Plus, Inc. Columbia City Whitley Active -> "Ag Plus, Inc. Columbia" in "City"     (Indiana)
    Rocky Mountain ... Tech., Inc. Twin Falls, ID -> "... Twin" in "Falls"                  (Idaho)
    ELYS INCORPORATED GUIDE ROCK WEBSTER       -> "ELYS INCORPORATED GUIDE" in "ROCK"       (Nebraska)

pdf_records() now checks the town it read against the ZIP table and, for a county column, the Census counties,
and tries the other splits of the same line when it is no place in that state. The lines below are the real
lines of the committed lists (test/fixtures/registries/name-town-splits-2026-12-26.json), no network.
"""
import importlib.util, json, pathlib, re, sys
ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("fr", ROOT / "scripts" / "fetch_registries.py")
fr = importlib.util.module_from_spec(spec); sys.modules["fr"] = fr; spec.loader.exec_module(fr)
fails = []


def ok(c, m):
    print(("  ok   " if c else "  FAIL ") + m)
    if not c:
        fails.append(m)


def source(st, kind):
    return next(s for s in fr.SOURCES if s["state"] == st and s.get("route") == "pdf" and s["kind"] == kind)


def read(line, src, state):
    recs = fr.pdf_records(line, {}, src.get("pattern"), None, src.get("cityStrip"), state=state)
    return {k: recs[0][k] for k in ("name", "city", "st", "county") if recs and recs[0].get(k)} if recs else None


towns, counties = fr._places()
ok(len(towns.get("SD", ())) > 300 and len(towns.get("IN", ())) > 500, "the ZIP table loads (SD and IN towns)")
ok(len(counties.get("IN", ())) == 92, f"Indiana has 92 counties in the outline file, got {len(counties.get('IN', ()))}")

fx = json.loads((ROOT / "test/fixtures/registries/name-town-splits-2026-12-26.json").read_text())
n_fixed = 0
for doc in fx["documents"]:
    src = source(doc["state"], doc["kind"])
    print(f"\n{doc['list']}")
    for r in doc["fixed"]:
        got = read(r["line"], src, doc["state"])
        ok(got == r["reads"], f"{r['line']!r} -> {got}")
        was = fr.pdf_records(r["line"], {}, src.get("pattern"), None, src.get("cityStrip"))[0]
        ok(not fr._split_is_placed(was, doc["state"]), f"   and the old reading {was.get('city')!r} is no place there")
        rec = fr.pdf_records(r["line"], {}, src.get("pattern"), None, src.get("cityStrip"), state=doc["state"])[0]
        ok(fr._split_is_placed(rec, doc["state"]),
           f"   and {got['city']!r} is one" + (" (a foreign town, kept with no US state)" if rec.get("outOfCountry") else ""))
        n_fixed += 1
    for r in doc["keep"]:
        got = read(r["line"], src, doc["state"])
        ok(got == r["reads"], f"kept as read: {r['line']!r} -> {got}")
ok(n_fixed == 67, f"67 real lines read with a new split (SD 23, IN 27, ID 12, NE 5), got {n_fixed}")

print("\nthe cases the brief named")
sd = source("SD", "dealer+warehouse")
ok(read("POET GRAIN, LLC BBIG STONE CITY A+VCS", sd, "SD") == {"name": "POET GRAIN, LLC", "city": "BIG STONE CITY"},
   "Poet Grain is in Big Stone City, not 'Tone City'")
ok(read("AGTEGRA COOPERATIVE F BOWDLE WEST TOWN A+VCS", sd, "SD")
   == {"name": "AGTEGRA COOPERATIVE", "city": "BOWDLE WEST TOWN"}, "a permit letter set off by a space: Bowdle")

print("\nprobes built to slip through")
# The greedy reading names a real town: it stands, even when an earlier split would also name one.
ok(read("BHURON GRAIN LLC SPIERRE A+VCS", sd, "SD") == {"name": "BHURON GRAIN LLC", "city": "PIERRE"},
   "a name word that hides a town ('BHURON') does not take the record when the greedy town is real")
# No split names a place: the greedy reading stands, nothing is invented.
ok(read("SOMECO LLC BNOWHEREVILLE A+VCS", sd, "SD") == {"name": "SOMECO LLC", "city": "NOWHEREVILLE"},
   "a town no table knows keeps the greedy reading")
ok(fr.pdf_records("AGTEGRA COOPERATIVE FBOWDLE WEST -316 A+VCS", {}, sd["pattern"], None, sd["cityStrip"],
                  state="SD") == [], "BOWDLE WEST -316 is still unread rather than misread")
# A foreign licensee is never moved into a US town.
got = fr.pdf_records("SCOULAR CANADA, ULC BSASKATOON, SK A+VCS", {}, sd["pattern"], None, sd["cityStrip"], state="SD")
ok(got and got[0].get("city") == "SASKATOON" and got[0].get("outOfCountry") == "SK" and not got[0].get("st"),
   f"Saskatoon stays a foreign town with no US state: {got}")
ind = source("IN", "dealer+warehouse")
# A county that is not an Indiana county never makes a split: "City Whitley" is no county.
ok(read("12 Ag Plus, Inc. Columbia City Whitley Active", ind, "IN")
   == {"name": "Ag Plus, Inc.", "city": "Columbia City", "county": "Whitley"}, "Columbia City, county Whitley")
ok(read("1 Berne Hi-Way Hatchery, Inc. Berne Adams Active", ind, "IN")
   == {"name": "Berne Hi-Way Hatchery, Inc.", "city": "Berne", "county": "Adams"}, "a one-word town is untouched")
# Without a state the reader behaves as it did (the tests that call it bare keep their meaning).
ok(fr.pdf_records("POET GRAIN, LLC BBIG STONE CITY A+VCS", {}, sd["pattern"])[0]["city"] == "TONE CITY",
   "with no state given, the old reading (the check needs a state to look towns up in)")

print("\nthe pinned Oct 23 South Dakota text, whole")
text = (ROOT / "test/fixtures/registries/sd-puc-grain-licenses-2026-10-23.txt").read_text()
a = fr.pdf_records(text, {}, sd["pattern"], sd["continuation"], sd["cityStrip"])
d = {}
b = fr.pdf_records(text, d, sd["pattern"], sd["continuation"], sd["cityStrip"], state="SD")
ok(len(a) == len(b), f"the same number of records ({len(a)} and {len(b)}): a split never drops a licensee")
ok(not [r for r in b if re.search(r"\s[BFSW][A-Z]{2,},?$", r["name"]) and not fr._split_is_placed(r, "SD")],
   "no record left with a permit letter glued to the end of its name and an unknown town")
ok(d.get("pdfSplitsFixed", 0) >= 20, f"the run counts what it moved (pdfSplitsFixed {d.get('pdfSplitsFixed')})")

print("\nthe fetch passes the source's state")
code = (ROOT / "scripts/fetch_registries.py").read_text()
ok('src.get("carry"), state=src.get("state"))' in code, "fetch_file() calls pdf_records with state=src['state']")

print("\nname-town split: %s" % ("all passed" if not fails else "%d FAILED" % len(fails)))
sys.exit(1 if fails else 0)
