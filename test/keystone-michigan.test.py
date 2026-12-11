#!/usr/bin/env python3
"""
KEYSTONE HAMILTON IS IN MICHIGAN, AND A NAME ALONE NEVER MOVES IT BACK.

2026-12-11. A grain merchandiser wrote in: AGSIST showed Keystone Cooperative
"Hamilton" bids as Hamilton, IN, and there is no elevator in Hamilton, IN. The
bids come from Hamilton, Michigan. Keystone is an Indiana co-op, its manifests
were all filed in IN, and the geocoder then matched "Hamilton" and "Holland" by
name to the Indiana towns of those names (Steuben and Dubois counties), one of
them 334 miles from the yard. The same board calls a sibling "Fremont MI".

This drives scripts/build_geocodes.py itself (locate(), near_its_town()) with
the real ZIP table, so it tests the producer, not a copy of its output.

    python3 test/keystone-michigan.test.py

No network.
"""
import importlib.util
import json
import os
import sys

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

# The ZIP table really does hold both towns of each name; that is the trap.
for t in ("hamilton", "holland", "fremont"):
    check((t, "IN") in towns and (t, "MI") in towns,
          "the ZIP table has a %s in IN and in MI" % t)

# HAMILTON, MI 49419 is the answer, from the shipped manifest.
MI_TOWN = {
    "keystonecooperative-hamilton": "Hamilton",
    "keystonecooperative-holland": "Holland",
    "keystonecooperative-fremontmi": "Fremont",
    "keystonecooperative-whitecloud": "White Cloud",
}
for sid, town in MI_TOWN.items():
    s = manifest(sid)
    check(s.get("state") == "MI", "%s is filed in MI" % sid, "filed in %r" % s.get("state"))
    lat, lon, prec, via, note = BG.locate(s, towns, zips, False, None)
    check(lat is not None, "%s is placed" % sid)
    if lat is None:
        continue
    check(BG.in_state(lat, lon, "MI", boxes), "%s lands inside Michigan" % sid, "%s,%s" % (lat, lon))
    check(not BG.in_state(lat, lon, "IN", boxes, pad=0), "%s does not land in Indiana" % sid, "%s,%s" % (lat, lon))
    mi = towns[(BG.slug(town), "MI")]
    d = BG.km(lat, lon, mi[0], mi[1])
    check(d < 1, "%s sits on %s, MI" % (sid, town), "%.1f km away" % d)
    ok, why = BG.near_its_town(lat, lon, s, towns)
    check(ok, "%s passes the town distance check" % sid, why)
    check(prec == "town", "%s says it is a town centre, not the yard" % sid, prec)

ham = manifest("keystonecooperative-hamilton")
z49419 = zips.get("49419")
lat, lon = BG.locate(ham, towns, zips, False, None)[:2]
check(z49419 and BG.km(lat, lon, z49419[0], z49419[1]) < 1,
      "Keystone Hamilton is at Hamilton, MI 49419")
hin = towns[("hamilton", "IN")]
check(BG.km(lat, lon, hin[0], hin[1]) > 100,
      "and nowhere near Hamilton, IN", "%.0f km" % BG.km(lat, lon, hin[0], hin[1]))

# A SAME-NAMED TOWN IN ANOTHER STATE IS NEVER PICKED OVER THE STATED ONE.
# The filed state decides which Hamilton; the name never decides it alone.
for st in ("MI", "IN", "OH"):
    s = {"id": "x", "location": "Hamilton", "state": st}
    got = BG.derived_centroid(s, towns, zips)
    want = towns[("hamilton", st)]
    check(got is not None and BG.km(got[0], got[1], want[0], want[1]) < 0.05,
          "\"Hamilton\" filed in %s resolves to Hamilton, %s" % (st, st))

# A label that states its state outranks the filed one: "Fremont MI" filed in
# IN must not become Fremont, IN (Steuben County), with or without a pin.
bad = {"id": "x", "location": "Fremont MI", "state": "IN"}
check(BG.label_state("Fremont MI") == "MI", "the label \"Fremont MI\" states MI")
check(BG.label_names_other_state(bad) == "MI", "and filed in IN that is another state")
check(BG.derived_centroid(bad, towns, zips) is None,
      "\"Fremont MI\" filed in IN gets no Indiana centroid")
fin = towns[("fremont", "IN")]
ok, why = BG.near_its_town(fin[0], fin[1], bad, towns)
check(not ok and "names MI" in why,
      "a Fremont, IN pin on \"Fremont MI\" filed in IN is refused", why)
bad_zip = dict(bad, zip="46737")          # Fremont, IN's ZIP on the same label
check(BG.derived_centroid(bad_zip, towns, zips) is None,
      "an Indiana ZIP on a label that says MI does not place it either")

# The same label filed in its own state is fine, and nothing is read into a
# word that only looks like a state.
check(BG.label_names_other_state({"location": "Fremont MI", "state": "MI"}) is None,
      "\"Fremont MI\" filed in MI is not an outlier")
for lab in ("Fairground Elevator", "Legacy Feed", "Scircleville Grain", "Hamilton", "Union Mills",
            "Mill 240 at Tarkio", "GOLDEN GRAIN", "Ag Plus In"):
    check(BG.label_state(lab) is None, "\"%s\" states no state" % lab, BG.label_state(lab) or "")

if FAILED:
    print("\n%d FAILED: %s" % (len(FAILED), ", ".join(FAILED)))
    sys.exit(1)
print("\nall passed")
