#!/usr/bin/env python3
"""
A COMPANY'S NAME IS NOT A TOWN: THE BARTLETT GRAIN BOARDS, AND DAVISBORO.

2026-12-11, found by the Keystone Michigan review (PR #56):

  * River Valley Cooperative's "Bartlett Grain" and Russell Grain's
    "BARTLETT GRAIN" were pinned at Bartlett, IL, a Chicago suburb. The
    geocoder's "Grain" rung cut the label to "Bartlett" and found that town in
    the ZIP table. The label is the name of another business, Bartlett Grain
    Company, LLC, which has no row at Bartlett, IL. Russell Grain's own board
    puts its Bartlett at Jacksonville; River Valley's is Bartlett's Sheffield
    yard (the evidence is in each manifest's note).
  * AGrowStar's "DAVISBORO, GA" was pinned from ZIP 31038, which is Hillsboro,
    GA, 97 km away.

This drives scripts/build_geocodes.py itself (locate(), derived_centroid(),
near_its_town()) with the real ZIP table, the real manifests and the real
directory and licence rows, so it tests the producer, not a copy of its output.
On the code before this fix the Bartlett labels resolve to Bartlett, IL and
every check on them below fails.

    python3 test/bartlett-davisboro-pins.test.py

No network.
"""
import importlib.util
import json
import os
import sys
from pathlib import Path

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

spec = importlib.util.spec_from_file_location("bg", os.path.join(ROOT, "scripts", "build_geocodes.py"))
BG = importlib.util.module_from_spec(spec)
spec.loader.exec_module(BG)

FAILED = []


def check(ok, name, detail=""):
    print(("  ok    " if ok else "  FAIL  ") + name + ("" if ok else "  -- " + detail))
    if not ok:
        FAILED.append(name)


def manifest(sid):
    with open(os.path.join(ROOT, "sources", sid + ".json")) as f:
        return json.load(f)


towns, boxes, _counties, zips = BG.build_tables()
bartlett = towns[("bartlett", "IL")]

# The trap is real: Bartlett, IL is in the ZIP table.
check(("bartlett", "IL") in towns, "the ZIP table has a Bartlett in IL")

print("\nthe label alone, as both boards print it, never gives Bartlett, IL")
for lab in ("Bartlett Grain", "BARTLETT GRAIN"):
    s = {"id": "x", "location": lab, "state": "IL"}
    named = getattr(BG, "company_named", lambda *_: None)(lab)
    check(named == "BARTLETTGRAIN", "\"%s\" is a business on file (Bartlett Grain Company, LLC)" % lab, repr(named))
    check(BG.derived_centroid(s, towns, zips) is None,
          "\"%s\" filed in IL gets no town centroid" % lab,
          repr(BG.derived_centroid(s, towns, zips)))
    ok, why = BG.near_its_town(bartlett[0], bartlett[1], s, towns)
    check("Bartlett" not in why and "BARTLETT" not in why,
          "\"%s\" is not distance-checked against Bartlett, IL" % lab, why)

print("\nthe two shipped boards, where they sit now")
WANT = {
    "russellgrain-bartlettgrain": ("62650", "Jacksonville"),
    "rivervalleycoop-bartlettgrain": ("61361", "Sheffield"),
}
for sid, (z5, town) in WANT.items():
    s = manifest(sid)
    check(s.get("state") == "IL" and s.get("town") == town and s.get("zip") == z5,
          "%s is filed at %s, IL %s" % (sid, town, z5),
          "%r %r %r" % (s.get("state"), s.get("town"), s.get("zip")))
    lat, lon, prec, via, note = BG.locate(s, towns, zips, False, None)
    check(lat is not None, "%s is placed" % sid)
    if lat is None:
        continue
    want = zips[z5]
    check(BG.km(lat, lon, want[0], want[1]) < 0.05, "%s sits on ZIP %s (%s)" % (sid, z5, town),
          "%.4f,%.4f" % (lat, lon))
    check(BG.km(lat, lon, bartlett[0], bartlett[1]) > 140, "%s is nowhere near Bartlett, IL" % sid,
          "%.0f km" % BG.km(lat, lon, bartlett[0], bartlett[1]))
    check(prec == "town" and via == "zip-code", "%s says town precision, from its ZIP" % sid,
          "%r %r" % (prec, via))
    ok, why = BG.near_its_town(lat, lon, s, towns)
    check(ok, "%s passes the town distance check" % sid, why)

print("\na company with a row of its own at the town keeps it")
# Baring Elevator's own directory row is at Baring, MO.
s = {"id": "x", "location": "Baring Elevator", "state": "MO"}
got = BG.derived_centroid(s, towns, zips)
check(got is not None and got[4] == "Baring", "\"Baring Elevator\" filed in MO is still Baring, MO", repr(got))
# A bare town that happens to start a company's name is a town.
for lab, st in (("Hunter", "KS"), ("Sterling", "NE"), ("Jewell", "IA"), ("Hillsboro Grain", "WI")):
    got = BG.derived_centroid({"id": "x", "location": lab, "state": st}, towns, zips)
    check(got is not None and got[3] == "zip-centroid", "\"%s\" filed in %s still resolves by name" % (lab, st), repr(got))
# A business's own correct coordinate is no longer refused for being far from
# the town in its name: Ramsey Grain's yard is at Rochester, IL (its licence
# rows are Rochester and Buckhart), not at Ramsey, IL 70 km south.
r = manifest("ramseygrain-rochester")
ok, why = BG.near_its_town(float(r["lat"]), float(r["lon"]), r, towns)
check(ok and "Ramsey" not in why, "Ramsey Grain's Rochester pin is not checked against Ramsey, IL", why)

print("\nDavisboro, GA is pinned at Davisboro, not at Hillsboro's ZIP")
d = manifest("agrowstar-davisboroga")
lat, lon, prec, via, note = BG.locate(d, towns, zips, False, None)
dz, hz = zips["31018"], zips["31038"]
check(dz[2] == "Davisboro" and hz[2] == "Hillsboro", "31018 is Davisboro and 31038 is Hillsboro in the ZIP table")
check(d.get("zip") == "31018", "the manifest carries Davisboro's ZIP", repr(d.get("zip")))
check(lat is not None and BG.km(lat, lon, dz[0], dz[1]) < 0.05, "it sits on ZIP 31018", "%r,%r" % (lat, lon))
check(lat is not None and BG.km(lat, lon, hz[0], hz[1]) > 90, "and not on Hillsboro's ZIP",
      "%.0f km" % BG.km(lat, lon, hz[0], hz[1]) if lat is not None else "unplaced")
check(prec == "town" and note == "31018 (Davisboro)", "town precision, resolved from 31018 (Davisboro)", "%r %r" % (prec, note))
check(BG.in_state(lat, lon, "GA", boxes), "inside Georgia")

print("\nthe rule moves only these boards in the whole repository")
# The rule switched off is firms={}: no label is a company. Every enabled
# source is placed both ways; the ones that differ are the ones it moves.
moved, checked_differently = [], []
has_rule = hasattr(BG, "label_towns")
check(has_rule, "build_geocodes.py has the company-name rule (label_towns)")
for f in (sorted(Path(ROOT, "sources").glob("*.json")) if has_rule else []):
    try:
        s = json.loads(f.read_text())
    except Exception:
        continue
    if s.get("enabled") is False:
        continue
    on = BG.locate(s, towns, zips, False, None)
    off = BG.locate(s, towns, zips, False, None, firms={})
    if on[:2] != off[:2]:
        moved.append(s["id"])
    if on[0] is not None and BG.near_its_town(on[0], on[1], s, towns) != BG.near_its_town(on[0], on[1], s, towns, firms={}):
        checked_differently.append(s["id"])
check(moved == ["rivervalleycoop-bartlettgrain", "russellgrain-bartlettgrain"],
      "the rule moves exactly the two Bartlett boards (without it the label still wins over their ZIP)",
      ", ".join(moved))
check(checked_differently == ["ramseygrain-rochester", "rivervalleycoop-bartlettgrain", "russellgrain-bartlettgrain"],
      "the distance check changes only for the two Bartlett boards and Ramsey Grain",
      ", ".join(checked_differently))
# And with the two Bartlett manifests as they were before this fix (no ZIP),
# the rule is exactly what keeps them off Bartlett, IL.
for sid in (WANT if has_rule else []):
    old = dict(manifest(sid), zip=None, town=None, lat=None, lon=None)
    on = BG.locate(old, towns, zips, False, None)
    off = BG.locate(old, towns, zips, False, None, firms={})
    check(on[0] is None and off[0] is not None and BG.km(off[0], off[1], bartlett[0], bartlett[1]) < 1,
          "%s without its ZIP: unplaced with the rule, Bartlett, IL without it" % sid, "%r / %r" % (on, off))

if FAILED:
    print("\n%d FAILED: %s" % (len(FAILED), ", ".join(FAILED)))
    sys.exit(1)
print("\nall passed")
