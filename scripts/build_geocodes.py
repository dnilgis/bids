#!/usr/bin/env python3
"""
build_geocodes.py — put every elevator on the map, and say how sure we are.

WHY THIS EXISTS

Sig, 2026-08-27: "it would be nice to have a national map with a pin on every
elevators location ... every elevator that we dont have i want greyed out or
something like that to indicate that i know you are out there, i just havent
gotten to your data yet."

A pin needs a coordinate, and on 2026-08-27 only 35 of 255 sources had one --
14%. The other 220 had a town, and 222 of the 255 had a street address that
nobody had ever turned into a point.

TWO PRECISIONS, NEVER BLURRED TOGETHER

  street   the address geocoded to a rooftop or street segment. This is where
           the elevator IS.
  town     the centroid of the town's ZIP. This is where the elevator's TOWN
           is, which can be a mile or three off, and on a national map is
           indistinguishable from the truth at a glance.

They are not the same claim and the map must not present them as one. Every
entry carries `precision`, and the map is expected to say so on hover. A town
centroid is honest for "we know this elevator exists, somewhere here"; it is
not honest for "drive to this dot".

WHY THE ZIP TABLE AND NOT A GEOCODER FOR EVERYTHING

Street geocoding needs a service. The US Census geocoder is free, needs no key
and is the right one -- but it is a network call, and a build step that cannot
run without the network is a build step that will one day quietly produce an
empty map. The ZIP centroid path uses a dataset bundled inside the `zipcodes`
package, so it works with the network unplugged, which is also how it was
developed and tested. Census refines; ZIP guarantees.

THE GUARD THAT MATTERS

Every coordinate, whatever produced it, must land inside its own state's
bounding box or it is thrown away. A wrong pin is worse than no pin: a missing
elevator reads as "not done yet", which is true, while a misplaced one reads as
a fact and is false. The boxes are derived from the ZIP dataset itself, so
there is no second source to keep in step.

Stdlib plus `zipcodes`. No key, no secret, no network required.
"""
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

try:
    import zipcodes
except ImportError:
    print("FATAL: pip install zipcodes", file=sys.stderr)
    sys.exit(2)

ROOT = Path(__file__).resolve().parent.parent
SOURCES = ROOT / "sources"
OUT = ROOT / "geocodes" / "places.json"
# Elevators somebody else told us about — today, the directory extracted from
# the Barchart feed before that subscription lapses. We do not read their
# boards; we know they exist, which is the whole point of a grey pin.
KNOWN = ROOT / "data" / "known-elevators.json"
# State licence registries. These carry no street address outside Nebraska, so
# everything from here is a town centroid — the right precision for a pin that
# means "we know you are out there", and nothing more than that.
REGISTRIES = ROOT / "data" / "registries.json"

CENSUS = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress"
UA = "AGSIST/1.0 agsist-bidreader (+https://agsist.com)"


def slug(t):
    return re.sub(r"[^a-z]", "", (t or "").lower())


def town_variants(name):
    """The ladder, widest match last, so the most literal reading wins.

    Real names that failed a plain lookup on 2026-08-27:
      "Crookston Terminal", "Kindred Terminal"    -> a facility suffix
      "Fergus Falls South (8c Dump fee)"          -> a fee note in the name
      "Carrollton/White Hal"                      -> two towns, one bid label
    Each rung is a rule about how these feeds write names, not a guess about
    which town was meant; anything still unresolved stays unresolved.
    """
    n = (name or "").strip()
    out = [n]
    no_paren = re.sub(r"\s*\([^)]*\)", "", n).strip()
    out.append(no_paren)
    for suffix in ("Terminal", "Elevator", "Shuttle", "Grain", "Annex"):
        out.append(re.sub(r"\s+%s$" % suffix, "", no_paren, flags=re.I).strip())
    if "/" in no_paren:
        out.append(no_paren.split("/")[0].strip())
    # "Fergus Falls South" -> "Fergus Falls": a compass word on the end is a
    # site within a town, not a different town.
    out.append(re.sub(r"\s+(north|south|east|west)$", "", no_paren, flags=re.I).strip())
    seen, uniq = set(), []
    for v in out:
        if v and slug(v) not in seen:
            seen.add(slug(v))
            uniq.append(v)
    return uniq


# THE LABEL CAN STATE ITS OWN STATE, AND THEN IT OUTRANKS THE FILED ONE.
#
# 2026-12-11. Keystone Cooperative's board calls one location "Fremont MI".
# Its manifest was filed in IN because Indiana is the operator's home state, and
# Hamilton and Holland, from the same Michigan group, were then matched by name
# to Hamilton, IN and Holland, IN: pins and town pages in the wrong state, one
# of them 334 miles from the yard. A town name alone cannot say which state it
# is in. When the operator writes the state into the label, that is evidence;
# the state a manifest was filed under because the operator is based there is
# not. So a label ending in another state's code is never placed in the filed
# state: there is no centroid for it, and a coordinate on file is refused.
US_STATES = frozenset((
    "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO "
    "MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY").split())


def label_state(name):
    """The two-letter US state a location label ends with ("Fremont MI",
    "BONAIRE, GA"), or None. Upper case only, so a word is never read as one."""
    m = re.search(r"(?:,\s*|\s+)([A-Z]{2})\.?$", (name or "").strip())
    return m.group(1) if m and m.group(1) in US_STATES else None


def label_names_other_state(s):
    """The state the label names when it is not the state the source is filed
    in, else None."""
    ls = label_state(s.get("location"))
    st = (s.get("state") or "").upper()
    return ls if ls and st and ls != st else None


# A COMPANY'S NAME IS NOT A TOWN.
#
# 2026-12-11. Two boards, River Valley Cooperative's "Bartlett Grain" and
# Russell Grain's "BARTLETT GRAIN", were pinned at Bartlett, IL, a Chicago
# suburb, because the "Grain" rung of town_variants() turned the label into
# "Bartlett" and Bartlett is a town in the ZIP table. The label is the name of
# another business, Bartlett Grain Company, LLC, whose own rows (the Barchart
# directory and the licence rolls) put its Illinois yards at Jacksonville and
# Sheffield and none at Bartlett. Russell Grain's own board says the same: its
# hours box lists "Bartlett" under "Jacksonville".
#
# So when the whole label is a business's name on file (operator_key, the
# key lib/orgkey.mjs uses; scripts/stonehedge-manifests.mjs isCompanyLabel()
# makes the same refusal for the manifest writers), a rung that cuts words off
# it gives no town, unless that business has a row of its own at the town it
# would resolve to in the board's state.
# "Cadott Grain" in Cadott, WI keeps its town; "Bartlett Grain" filed in IL
# does not get Bartlett. The names come from the same two inputs this build
# turns into the known and registry pins: data/known-elevators.json and
# data/registries.json. Never geocodes/places.json, which is this build's own
# output.
_LEGAL = frozenset("INC LLC LC LP LLP LTD LIMITED CO CORP CORPORATION ULC PLC PC PLLC".split())
_FOLD = {"COMPANY": "CO", "INCORPORATED": "INC", "COOPERATIVE": "COOP",
         "ASSOCIATION": "ASSN", "ASSOC": "ASSN", "CORPORATION": "CORP"}


def operator_key(name):
    """lib/orgkey.mjs operatorKey(), in Python: a trailing legal form off,
    spellings of one word folded, a leading THE dropped."""
    raw = re.sub(r"[^A-Z0-9]+", " ", str(name or "").upper().replace("&", " AND ")).strip()
    if not raw:
        return ""
    w, out, i = raw.split(), [], 0
    while i < len(w):
        if w[i] == "CO" and i + 1 < len(w) and w[i + 1] in ("OP", "OPERATIVE"):
            out.append("COOP")
            i += 2
            continue
        out.append(_FOLD.get(w[i], w[i]))
        i += 1
    if len(out) > 1 and out[0] == "THE":
        out.pop(0)
    while len(out) > 1 and out[-1] in _LEGAL:
        out.pop()
    out = "".join(out)
    return out[:-len("NONSTOCK")] if out.endswith("NONSTOCK") and len(out) > len("NONSTOCK") else out


def load_companies(known_path=None, registries_path=None):
    """operator_key -> set of (slug(town), STATE) where that business has a
    row, from the known-elevator directory and the licence rolls."""
    out = {}

    def add(name, town, st):
        k = operator_key(name)
        if not k:
            return
        towns_ = out.setdefault(k, set())
        if town and st:
            towns_.add((slug(town), st.upper()))

    try:
        kd = json.loads(Path(known_path or KNOWN).read_text())
    except Exception:
        kd = {}
    for e in (kd.get("elevators") or []):
        for nm in {e.get("facility"), e.get("company")} - {None, ""}:
            add(nm, e.get("city"), e.get("state"))
    try:
        rd = json.loads(Path(registries_path or REGISTRIES).read_text())
    except Exception:
        rd = {}
    for b in (rd.get("businesses") or []):
        st = b.get("state") or (None if b.get("outOfState") else b.get("licensedBy"))
        for town in (b.get("city"), b.get("cityAlt")):
            add(b.get("name"), town, st)
    return out


_COMPANIES = None


def companies():
    global _COMPANIES
    if _COMPANIES is None:
        _COMPANIES = load_companies()
    return _COMPANIES


def company_named(label, firms=None):
    """The operator_key of the business the whole label names, or None.

    The label as written, never with a word added: a bare town ("Hunter",
    "Sterling") is not read as Hunter Grain Company or Sterling Grain."""
    firms = companies() if firms is None else firms
    base = re.sub(r"\s*\([^)]*\)", "", (label or "")).strip()
    k = operator_key(base)
    return k if k and k in firms else None


def label_towns(s, towns, firms=None):
    """(variant, centroid) for each reading of the label as a town in the
    source's state, most literal first; none from a company's name unless the
    company has a row at that town (see A COMPANY'S NAME IS NOT A TOWN)."""
    st = (s.get("state") or "").upper()
    firms = companies() if firms is None else firms
    co = company_named(s.get("location"), firms)
    whole = slug(re.sub(r"\s*\([^)]*\)", "", s.get("location") or ""))
    for v in town_variants(s.get("location")):
        hit = towns.get((slug(v), st))
        if not hit:
            continue
        # A rung that cut words off a company's name ("Bartlett Grain" ->
        # "Bartlett") is refused unless the company has a row at that town.
        if co and slug(v) != whole and (slug(v), st) not in firms.get(co, set()):
            continue
        yield v, hit


def usable(lat, lon):
    """NULL ISLAND IS NOT A PLACE, AND THIS DATASET IS FULL OF IT.

    872 of the 42,789 ZIP records carry lat/long 0,0 -- 539 of them military
    APO/FPO, but also one in North Dakota, one in Iowa, one in Michigan and a
    scattering of others. Two things went wrong before this guard existed:

      * a town whose ZIPs included a 0,0 had its centroid dragged towards the
        Atlantic by however many of them there were, and
      * the North Dakota bounding box, taken as min/max over its ZIPs, ran from
        latitude 0 to 49 and longitude -104 to 0 because of ZIP 58803. A point
        at 40.21,-81.86 -- Ohio -- passed as North Dakota. That is exactly the
        basis1st bad row this repository already documents, sailing straight
        through the check meant to catch it.
    """
    return not (abs(lat) < 0.001 and abs(lon) < 0.001)


def build_tables():
    """(town, state) -> centroid, state -> bounding box, (county, state) ->
    centroid, and ZIP -> centroid, all from one dataset.

    THE ZIP TABLE IS NOT A DUPLICATE OF THE TOWN TABLE.
    A source's `location` is whatever the operator calls the place, and on a
    good number of boards that is a facility name rather than a town: Kokomo
    Grain's "Adm Fkt" is in Frankfort, Wheatfield Grain's "Belstra Milling" is
    in DeMotte, Legacy Farmers' "West Findlay" is in Findlay. None of those
    three is a town in any ZIP table and all three of them have a ZIP on file.
    Seven of the 45 unplaced on 2026-09-03 were exactly this."""
    by_town, pts, by_county, by_zip = {}, {}, {}, {}
    for z in zipcodes.list_all():
        lat, lon, st = z.get("lat"), z.get("long"), z.get("state")
        if lat is None or lon is None or not st:
            continue
        lat, lon = float(lat), float(lon)
        if not usable(lat, lon):
            continue
        p = pts.setdefault(st, [[], []])
        p[0].append(lat)
        p[1].append(lon)
        z5 = str(z.get("zip_code") or "")[:5]
        if z5 and z5 not in by_zip:
            by_zip[z5] = (lat, lon, z.get("city") or "", st)
        names = [z.get("city")] + list(z.get("acceptable_cities") or [])
        for nm in names:
            k = (slug(nm), st)
            if not k[0]:
                continue
            by_town.setdefault(k, []).append((lat, lon))
        # A COUNTY IS A REAL, IF COARSE, ANSWER — see the registry block below.
        cty = slug(re.sub(r"\s+county$", "", (z.get("county") or "").lower()))
        if cty:
            by_county.setdefault((cty, st), []).append((lat, lon))

    # A TRIMMED BOX, NOT MIN/MAX. Dropping 0,0 fixes the case we found; the
    # percentile trim is what stops the NEXT bad record -- a transposed sign, a
    # typo'd decimal -- from quietly widening a state to continental size. One
    # percent off each end costs a handful of genuinely remote ZIPs, and the
    # pad in in_state() gives those back.
    boxes = {}
    for st, (la, lo) in pts.items():
        la, lo = sorted(la), sorted(lo)
        if len(la) < 20:                      # too few to trim meaningfully
            boxes[st] = [la[0], la[-1], lo[0], lo[-1]]
            continue
        i = max(1, len(la) // 100)
        boxes[st] = [la[i], la[-i - 1], lo[i], lo[-i - 1]]

    mid = lambda v: (sum(a for a, _ in v) / len(v), sum(b for _, b in v) / len(v))
    return ({k: mid(v) for k, v in by_town.items()}, boxes,
            {k: mid(v) for k, v in by_county.items()}, by_zip)


def in_state(lat, lon, st, boxes, pad=0.35):
    """Inside the state's own bounding box, with a small pad for the coasts and
    for towns whose ZIP centroid sits just over a line."""
    b = boxes.get(st)
    if not b:
        return False
    return (b[0] - pad) <= lat <= (b[1] + pad) and (b[2] - pad) <= lon <= (b[3] + pad)


def km(a_lat, a_lon, b_lat, b_lon):
    """Great-circle distance. Only ever used to ask 'is this absurd', so the
    spherical earth is plenty."""
    from math import radians, sin, cos, asin, sqrt
    dlat, dlon = radians(b_lat - a_lat), radians(b_lon - a_lon)
    h = sin(dlat / 2) ** 2 + cos(radians(a_lat)) * cos(radians(b_lat)) * sin(dlon / 2) ** 2
    return 2 * 6371.0 * asin(sqrt(h))


# How far a real elevator may sit from the middle of the town it is named for.
# Rural facilities are routinely a few miles out on a rail spur; 50 km is far
# beyond that and still an order of magnitude tighter than the errors this is
# built to catch.
MAX_KM_FROM_TOWN = 50.0


def near_its_town(lat, lon, s, towns, firms=None):
    """(ok, detail). The state box catches a coordinate in the wrong REGION.
    This catches one in the wrong TOWN, which is the failure this repository
    has actually seen: of the four bad basis1st rows documented in
    geocodes/README.md, two -- West Burlington IA and Lena IL -- sit inside
    their own state and would sail through a box check while being 100 to 200
    kilometres from the elevator they claim to be.

    Silent when the town is unknown to the ZIP table: no reference point, no
    opinion. Better to place a pin unchecked than to reject one for lack of
    evidence, because the unplaced list is the thing Sig is going to work
    through and it must mean 'no data', not 'no lookup'.
    """
    st = (s.get("state") or "").upper()
    other = label_names_other_state(s)
    if other:
        return False, ("the label \"%s\" names %s and the source is filed in %s"
                       % (s.get("location"), other, st))
    for v, c in label_towns(s, towns, firms):
        d = km(lat, lon, c[0], c[1])
        return d <= MAX_KM_FROM_TOWN, "%.0f km from %s" % (d, v)
    return True, "town not in the ZIP table, no distance check possible"


# TWO COORDINATES ARE THE SAME COORDINATE AT 50 METRES.
# Not a tolerance anybody chose for elegance: it is a tenth of the distance
# between the two closest DISTINCT centroids in the ZIP table, so nothing can
# equal a centroid by coincidence, and it is well inside the 15-137 m spread
# that geocodes/README.md measured between real facility pins and their own
# published street addresses. A yard is never 50 m from the middle of its ZIP.
SAME_POINT_KM = 0.05


def derived_centroid(s, towns, zips, firms=None):
    """The centroid this build WOULD derive for this source, or None.

    (lat, lon, precision, via, note). Pulled out because it now has two
    callers and they must not drift: locate() uses it to place a source that
    carries no coordinate, and locate() ALSO uses it to ask whether a
    coordinate a manifest does carry is really one of these wearing a better
    label. Deriving the same centroid twice from two pieces of code is how the
    two answers stop matching.
    """
    st = (s.get("state") or "").upper()

    # A label that names another state has no town in this one (label_state).
    if label_names_other_state(s):
        return None

    # The town centroid, which always works and always says so. Never from a
    # company's name (label_towns).
    for v, hit in label_towns(s, towns, firms):
        return hit[0], hit[1], "town", "zip-centroid", v

    # THE ZIP, WHEN THE TOWN NAME IS NOT A TOWN.
    #
    # `location` is whatever the operator calls the place. On plenty of
    # boards that is a facility name: Kokomo Grain's "Adm Fkt" is in
    # Frankfort, Wheatfield Grain's "Belstra Milling" is in DeMotte, Legacy
    # Farmers' "West Findlay" is in Findlay. The ZIP is on file for all of
    # them and it is the same kind of answer the step above gives -- the
    # centroid of a ZIP -- so it is recorded at the same precision and with
    # the ZIP named, not the town, because the ZIP is what resolved it.
    z5 = re.sub(r"\D", "", str(s.get("zip") or ""))[:5]
    hit = zips.get(z5) if len(z5) == 5 else None
    if hit and (not st or hit[3] == st):
        note = "%s (%s)" % (z5, hit[2]) if hit[2] else z5
        return hit[0], hit[1], "town", "zip-code", note

    return None


def locate(s, towns, zips, use_census=False, census_fn=None, firms=None):
    """Where this source is, how sure we are, and what said so.

    (lat, lon, precision, via, note), or (None, None, None, None, None).

    PULLED OUT OF THE LOOP SO IT CAN BE TESTED. Three rules live in here that
    are easy to state and were each wrong until they were measured -- a
    manifest's own precision, the ZIP fallback, and the order of the first two
    steps -- and testing them by running the whole build against the whole
    repository is not a test, it is a rehearsal.
    """
    st = (s.get("state") or "").upper()
    lat = lon = prec = via = note = None
    derived = derived_centroid(s, towns, zips, firms)

    # 1. A coordinate the source file already carries beats anything derived.
    #
    # AND IT CARRIES ITS OWN PRECISION. This said "street" for every
    # manifest coordinate, whatever the manifest said about it. Measured
    # 2026-09-03: 206 manifests declare latPrecision "town" -- most of them
    # written by geocode-fill.mjs itself, from THIS file's own town
    # centroids -- and every one came back out of here as "street". The
    # round trip promoted a town centroid to a rooftop.
    #
    # geocodes/README.md is unambiguous about why that matters: "'street'
    # is where the elevator is; 'town' is the centroid of its town's ZIPs
    # and can be miles off. The map must say which." A pin that says street
    # is a pin somebody drives to.
    #
    # A LABEL IS A CLAIM; THE COORDINATE IS THE EVIDENCE. An absent
    # latPrecision used to default to "street" on the reasoning that a
    # hand-placed pin is somebody who looked at the yard. Measured across the
    # 82 manifests that carry a coordinate and no precision: 70 of them sit a
    # median 2.10 km off their own town centroid, which is a yard, and 7 sit
    # ON it to within 50 m, which is not. All 7 also have no street address.
    # So the default stands -- it is right 70 times out of 77 -- and the 7 are
    # caught by the only check that does not need the label at all: a
    # coordinate identical to the centroid this build would have derived IS
    # that centroid. The demotion is one-directional on purpose. Calling a
    # yard a town centroid costs a farmer a hover that undersells a good pin;
    # calling a town centroid a yard sends him to the wrong side of town.
    if s.get("lat") and s.get("lon"):
        lat, lon, via = float(s["lat"]), float(s["lon"]), "source-file"
        prec = s.get("latPrecision") or "street"
        if prec != "town" and derived and km(lat, lon, derived[0], derived[1]) < SAME_POINT_KM:
            prec = "town"
            note = "no precision on file, and it matches the centroid this build derives from %s (%s)" % (derived[3], derived[4])
        # A TOWN PIN THAT IS THIS BUILD'S OWN CENTROID KEEPS ITS PROVENANCE.
        #
        # Measured 2026-10-03: the monthly rebuild (registries.yml, commit
        # 553d204) relabelled 111 entries from "zip-centroid" to "source-file"
        # and dropped resolvedFrom, with zero coordinates moved. On Oct 2 the
        # ZIP pins had been written into sources/*.json; this step then saw
        # them on the manifests and recorded the manifest as their origin.
        # The table was echoing its own output, and own-board-manifests.mjs
        # zipCentroid() correctly refused the echo, so 70 Landus/CPI/NEW Coop
        # yards regenerated as NO COORDINATE and two tests went red.
        #
        # The evidence is not the manifest. It is that the centroid this build
        # derives, independently, from its own ZIP table, sits on the same
        # point (SAME_POINT_KM). Only then is the ZIP table named as the
        # source. A coordinate that is not that centroid stays "source-file".
        elif prec == "town" and derived and km(lat, lon, derived[0], derived[1]) < SAME_POINT_KM:
            via, note = derived[3], derived[4]

    # 1b. A TOWN CENTROID WITH A STREET ADDRESS IS AN UPGRADE WAITING TO HAPPEN.
    #
    # Step 1 used to end the search, so a source whose manifest coordinate was
    # a town centroid could never be improved by the geocoder no matter how
    # good an address it carried -- it kept the centroid for ever, and every
    # rebuild wrote the centroid back. Measured 2026-09-03: 58 sources declare
    # latPrecision "town" AND carry a street address, and step 2 below was
    # unreachable for all 58.
    #
    # The cross-check matters more than the upgrade. A geocoder that matches
    # the wrong "Main St" would otherwise REPLACE a coordinate we already
    # believe with one we do not, and a pin that then fails near_its_town()
    # falls off the map entirely -- a source that places today would stop
    # placing. So the census answer has to agree with the coordinate already
    # on file, to the same 50 km this build uses everywhere else for "is this
    # even the right town". Disagreement keeps the centroid; it does not
    # discard the source.
    if prec == "town" and use_census and (s.get("address") or "").strip():
        hit = _census_hit(s, st, census_fn)
        if hit:
            if lat is None or km(lat, lon, hit[0], hit[1]) <= MAX_KM_FROM_TOWN:
                lat, lon, prec, via = hit[0], hit[1], "street", "census"
                note = hit[2]
            else:
                note = ("kept the centroid: the geocoder answered %.4f,%.4f, "
                        "%.0f km away" % (hit[0], hit[1], km(lat, lon, hit[0], hit[1])))

    # 2. The street address, if a geocoder is reachable.
    if lat is None and use_census and (s.get("address") or "").strip():
        hit = _census_hit(s, st, census_fn)
        if hit:
            lat, lon, prec, via = hit[0], hit[1], "street", "census"
            note = hit[2]

    # 3. The centroid: the town by name, else the ZIP.
    if lat is None and derived:
        lat, lon, prec, via, note = derived

    return lat, lon, prec, via, note


def _census_hit(s, st, census_fn):
    """One geocoder call for this source's address, with the state appended
    when the address does not already name it. Never raises.

    THE STATE IS A WORD, NOT A SUBSTRING. This tested `st.lower() in
    address.lower()`, which finds "IN" inside "Ma-IN- St", "KS" inside
    "Ric-KS-ecker", "IL" inside "Earlv-IL-le" and "OR" inside "N-OR-th". Four
    of the 236 addresses on file with a state hit that on 2026-09-03 and were
    handed to the Census geocoder with no state at all -- a bare "301 N
    Ricksecker St" is a question about the whole country, and the answer it
    gets back is not necessarily in Kansas.
    """
    named = re.search(r"(?:^|[\s,])%s(?:[\s,]|$)" % re.escape(st), s["address"], re.I)
    addr = s["address"] if (named or not st) else "%s, %s" % (s["address"], st)
    hit = (census_fn or census)(addr)
    if census_fn is None:
        time.sleep(0.2)      # their service, our manners -- but not the suite's time
    return hit


# A WALL-CLOCK BUDGET, NOT A CALL COUNT.
# Missouri publishes a street address for all 288 of its licensees, and every
# one of them is a Census lookup at up to twenty seconds. A slow morning at
# their end is 96 minutes, which is not a degraded build — it is a job killed
# by its own timeout with nothing written. Past the budget the remaining
# addresses fall back to the town centroid and the build says how many.
CENSUS_BUDGET_S = float(os.environ.get("CENSUS_BUDGET_S", "420"))
_census_state = {"spent": 0.0, "skipped": 0, "calls": 0}


def census_exhausted():
    return _census_state["spent"] >= CENSUS_BUDGET_S


def census(address, timeout=20):
    """One address, or None. Never raises: a geocoder having a bad day must
    degrade this build to town precision, not fail it."""
    if census_exhausted():
        _census_state["skipped"] += 1
        return None
    t0 = time.time()
    try:
        return _census(address, timeout)
    finally:
        _census_state["spent"] += time.time() - t0
        _census_state["calls"] += 1


def _census(address, timeout=20):
    q = urllib.parse.urlencode({"address": address, "benchmark": "Public_AR_Current",
                                "format": "json"})
    try:
        req = urllib.request.Request(CENSUS + "?" + q, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            m = json.loads(r.read().decode())["result"]["addressMatches"]
        if not m:
            return None
        c = m[0]["coordinates"]
        return float(c["y"]), float(c["x"]), m[0].get("matchedAddress")
    except Exception:
        return None


def previous_registry_pins(path):
    """The registry section of the places file this run is about to replace,
    or {} when there is none or it cannot be read."""
    try:
        return (json.loads(Path(path).read_text()).get("registry") or {})
    except Exception:
        return {}


def carried_pin(prev, rid, address):
    """(lat, lon) of a Census street pin the previous file holds for this key at
    this exact address, or None. Only a Census answer is carried: a centroid is
    never promoted, and a changed address is asked again."""
    e = (prev or {}).get(rid)
    a = (address or "").strip()
    if not e or not a or e.get("via") != "census" or e.get("precision") != "street":
        return None
    if (e.get("address") or "").strip() != a:
        return None
    if not isinstance(e.get("lat"), (int, float)) or not isinstance(e.get("lon"), (int, float)):
        return None
    return float(e["lat"]), float(e["lon"])


# A LISTING-ONLY BOARD KEEPS THE PIN ITS OWN MANIFEST STATES -- 2026-12-22.
# The 157 boards the owner stopped reading (platform "not-read", keepListed) are
# disabled, so the loop below skips them, and this daily build dropped the pins
# they were given (#62): ADM Abilene's licence-list point went missing from
# places.json the next morning. Their manifest carries the pin and says where it
# came from (pinFrom); that is the whole answer, and nothing is looked up.
NO_PIN_WHY = ("no point on file: the stopped board's location list is no longer used, "
              "and no other source places this town")


def listed_only_place(s):
    """(entry, None) for a listing-only manifest with a pin, (None, why) without one."""
    lat, lon, pf = s.get("lat"), s.get("lon"), s.get("pinFrom") or ""
    if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
        return None, NO_PIN_WHY
    via = ("licence-list" if pf.startswith("Pinned at the state licence list")
           else "zip-centroid" if pf.startswith("Pinned at the centre of")
           else "source-file")
    return {"lat": lat, "lon": lon, "precision": s.get("latPrecision") or "town", "via": via}, None


def main():
    use_census = os.environ.get("NO_CENSUS", "") != "1"
    towns, boxes, counties, zips = build_tables()
    print("ZIP table: %d town keys, %d state boxes, %d counties"
          % (len(towns), len(boxes), len(counties)))

    srcs, listed_only = [], []
    for f in sorted(SOURCES.glob("*.json")):
        try:
            s = json.loads(f.read_text())
        except Exception as ex:
            print("  skip %s (%s)" % (f.name, type(ex).__name__))
            continue
        if s.get("enabled") is False:
            if s.get("keepListed") is True:
                listed_only.append(s)
            continue
        srcs.append(s)

    # COUNT WHAT THE MAP SAYS, NOT WHERE THE NUMBER CAME FROM.
    # This used to bucket every manifest coordinate as "scraped" and only
    # precision-count the derived ones, so a build placing 415 manifest
    # coordinates reported "scraped 415, street 0, town 71" -- and 206 of those
    # 415 are town centroids. The line the reader wants is how many pins he can
    # drive to. `from_manifest` keeps the provenance fact that "scraped" was
    # carrying, alongside the precision rather than instead of it.
    places, stats = {}, {"street": 0, "town": 0, "from_manifest": 0, "unplaced": 0,
                         "rejected_out_of_state": 0, "rejected_far_from_town": 0}
    unplaced = []
    for s in srcs:
        sid, st = s["id"], (s.get("state") or "").upper()
        lat, lon, prec, via, note = None, None, None, None, None

        lat, lon, prec, via, note = locate(s, towns, zips, use_census, census)

        if lat is None:
            # THE REASON IS THE DELIVERABLE. Sig asked for a list of the ones we
            # cannot get; a list that says "not resolved" about every row tells
            # him nothing about which are work and which are waiting on a
            # network call. Six of the eight unplaced on 2026-08-27 had a
            # perfectly good street address and were unplaced only because this
            # build ran with no route to the geocoder.
            if not (s.get("address") or "").strip():
                why = ("no street address on file, the town is not in the ZIP table, and "
                       + ("its ZIP is not either" if str(s.get("zip") or "").strip()
                          else "it has no ZIP on file"))
            elif not use_census:
                why = "has a street address; no geocoder was reachable when this table was built"
            else:
                why = "the geocoder could not match its street address, and the town is not in the ZIP table"
            stats["unplaced"] += 1
            unplaced.append((s, why))
            continue
        # NO STATE IS NOT THE SAME AS THE WRONG STATE, AND THE MESSAGE MUST SAY SO.
        # in_state() returns False when the state is missing, because there is no
        # box to be inside. That is the right verdict — an unverifiable coordinate
        # should not go on the map — but the reason came out as
        #     "coordinate rejected: 40.8528,-98.0201 is outside "
        # with the state's name simply absent. Six sources read like that on the
        # first coverage map, and a reason with a hole in it sent me looking for a
        # bad coordinate when the real fault was a missing field.
        if not (st or "").strip():
            stats["rejected_out_of_state"] += 1
            why = ("coordinate rejected: %.4f,%.4f may well be right, but this source "
                   "has no state on file, so there is nothing to check it against"
                   % (lat, lon))
            unplaced.append((s, why))
            print("  REJECTED %-28s %.4f,%.4f — no state on file" % (sid, lat, lon))
            continue
        if not in_state(lat, lon, st, boxes):
            stats["rejected_out_of_state"] += 1
            unplaced.append((s, "coordinate rejected: %.4f,%.4f is outside %s" % (lat, lon, st)))
            print("  REJECTED %-28s %.4f,%.4f is outside %s" % (sid, lat, lon, st))
            continue
        ok, why = near_its_town(lat, lon, s, towns)
        if not ok:
            stats["rejected_far_from_town"] += 1
            unplaced.append((s, "coordinate rejected: %s" % why))
            print("  REJECTED %-28s %s (%s)" % (sid, why, via))
            continue

        stats[prec] = stats.get(prec, 0) + 1
        if via == "source-file":
            stats["from_manifest"] += 1
        places[sid] = {"lat": round(lat, 5), "lon": round(lon, 5),
                       "precision": prec, "via": via}
        if note:
            places[sid]["resolvedFrom"] = note

    for s in listed_only:
        entry, why = listed_only_place(s)
        if entry:
            places[s["id"]] = entry
        else:
            unplaced.append((s, why))

    # ── the ones we only know about ────────────────────────────────────────
    # Same guards, same table, same two precisions. A grey pin that is in the
    # wrong place is exactly as wrong as a green one.
    known, kstats = {}, {"town": 0, "unplaced": 0, "rejected": 0}
    if KNOWN.exists():
        try:
            kd = json.loads(KNOWN.read_text())
        except Exception as ex:
            kd = {}
            print("could not read %s (%s)" % (KNOWN.name, type(ex).__name__))
        # WHERE THE FILE CAME FROM, WHEN THE RECORD DOES NOT SAY.
        # The harvester stamps each record now, but the file already on disk
        # predates that and every record read `unknown` — which would have made
        # the map colour 696 Barchart elevators as "source we cannot name".
        # The file's own `from` line has always carried it, so read that as the
        # default and let any per-record value win.
        _from = str(kd.get("from") or "").lower()
        default_source = ("barchart" if ("getgrainbids" in _from or "bids" in _from)
                          else (_from.split()[0] if _from else "unknown"))
        for e in (kd.get("elevators") or []):
            st = (e.get("state") or "").upper()
            # THE PRICE ENDPOINT AND THE LOCATIONS ENDPOINT NAME THE SAME
            # THINGS DIFFERENTLY. A bid row calls the business `facility`; a
            # locations row calls it `company`. Reading only one of them made
            # the operator empty for every price-derived entry, which collapsed
            # three distinct facilities into their neighbours' keys and dropped
            # the operator count from 66 to 37 without a word.
            if not e.get("operator"):
                e["operator"] = e.get("company") or e.get("facility")
            if not e.get("location"):
                e["location"] = e.get("city")
            # Barchart's own facility id is the identity when it sent one;
            # a name tuple only otherwise. Same rule as the harvester.
            kid = (str(e.get("elevatorId") or e.get("locationId") or "").strip() or
                   "%s|%s|%s|%s" % (e.get("operator") or "", e.get("branch") or "",
                                    e.get("location") or "", st))
            lat = lon = None
            prec, via = "town", "zip-centroid"
            # BARCHART'S OWN COORDINATE IF IT SENT ONE. The locations response
            # carries lat/lng and a street address, so most of these need no
            # geocoding at all -- and a point Barchart holds for the facility
            # beats any centroid we could derive. Null island is refused here
            # for the same reason it is refused everywhere else in this file.
            try:
                blat, blon = float(e.get("lat")), float(e.get("lng"))
                if usable(blat, blon):
                    lat, lon, prec, via = blat, blon, "street", "barchart"
            except (TypeError, ValueError):
                pass
            # A ZIP is a tighter centroid than a town, so try it next.
            z = str(e.get("zip") or "")[:5]
            if lat is None and z:
                for rec in zipcodes.filter_by(zip_code=z) or []:
                    if rec.get("lat") is not None and usable(float(rec["lat"]), float(rec["long"])):
                        lat, lon = float(rec["lat"]), float(rec["long"])
                        break
            if lat is None:
                hit = towns.get((slug(e.get("location")), st))
                if hit:
                    lat, lon = hit
            if lat is None:
                kstats["unplaced"] += 1
                continue
            # SELF-CONSISTENCY, USING ONLY WHAT THE RECORD ITSELF CARRIES.
            # The first live harvest gave 695 usable coordinates whose median
            # distance from their OWN ZIP's centre is 2.7 km, p99 19.3 km. So
            # the feed is good, and the handful that are not stand out sharply:
            # one Scoular record sat 395 km from its ZIP, and one facility
            # claimed Indiana while carrying an Illinois ZIP.
            zc = None
            if z:
                for rec in zipcodes.filter_by(zip_code=z) or []:
                    if rec.get("lat") is not None and usable(float(rec["lat"]), float(rec["long"])):
                        zc = (float(rec["lat"]), float(rec["long"]), rec.get("state"))
                        break
            if zc and zc[2] and st and zc[2].upper() != st:
                # Not a near miss, a contradiction: the record cannot be in two
                # states at once, and there is no way to know which half is right.
                kstats["rejected"] += 1
                continue
            suspect = None
            if zc and prec == "street":
                dk = km(lat, lon, zc[0], zc[1])
                if dk > 20:
                    # KEPT, AND SAID SO. At 20 km we are past the 99th
                    # percentile, but a country elevator really can sit that far
                    # from the middle of its ZIP. Dropping it would lose a real
                    # facility to avoid one questionable dot; showing it
                    # unmarked would state a location we do not believe.
                    suspect = "%.0f km from the centre of its own ZIP %s" % (dk, z)
            if not in_state(lat, lon, st, boxes):
                kstats["rejected"] += 1
                continue
            kstats[prec] = kstats.get(prec, 0) + 1
            known[kid] = {"lat": round(lat, 5), "lon": round(lon, 5),
                          "precision": prec, "via": via,
                          "address": e.get("address"), "url": e.get("url"),
                          "suspect": suspect,
                          "operator": e.get("operator"), "branch": e.get("branch"),
                          "location": e.get("location"), "state": st,
                          # No phone: the roster's numbers are not published
                          # (2026-12-21, lib/roster-phones.mjs).
                          "source": e.get("source") or default_source}
        print("\nknown-but-not-read: %d at a street point, %d at a ZIP or town centroid, "
              "%d unplaced, %d rejected"
              % (kstats.get("street", 0), kstats.get("town", 0),
                 kstats["unplaced"], kstats["rejected"]))

    # ── the state registries ───────────────────────────────────────────────
    registry, rstats = {}, {"town": 0, "county": 0, "unplaced": 0, "rejected": 0,
                           "mergedSameKey": 0, "keptStreet": 0}
    # A STREET PIN IS NOT RE-EARNED EVERY MORNING. 2026-10-27, run 40465551047:
    # a slow Census spent the 420s budget on 147 addresses, skipped 769, and the
    # rebuild dropped 392 registry yards from the street point they had held the
    # day before to their town's ZIP centroid. Nothing about those yards had
    # changed; the geocoder was slow. So the answer the file already holds for
    # the SAME key at the SAME address is kept, and the Census is asked only
    # for addresses it has not answered yet.
    prev_registry = previous_registry_pins(OUT)
    if REGISTRIES.exists():
        try:
            rd = json.loads(REGISTRIES.read_text())
        except Exception as ex:
            rd = {}
            print("could not read %s (%s)" % (REGISTRIES.name, type(ex).__name__))
        for b_ in (rd.get("businesses") or []):
            st = (b_.get("state") or "").upper()
            rid = "%s|%s|%s" % (st, slug(b_.get("name")), slug(b_.get("city")))
            lat = lon = None
            prec, via = "town", "zip-centroid"
            # MISSOURI PUBLISHES STREET ADDRESSES, and a state that does should
            # not be pinned to the middle of its town. The Census geocoder is
            # reachable on the runner (it moved 126 of our own elevators from
            # centroids to rooftops on 2026-08-28), so ask it here too.
            kept = carried_pin(prev_registry, rid, b_.get("address"))
            if kept:
                lat, lon, prec, via = kept[0], kept[1], "street", "census"
                rstats["keptStreet"] += 1
            elif use_census and (b_.get("address") or "").strip():
                addr = b_["address"]
                if st and st.lower() not in addr.lower():
                    addr = "%s, %s %s" % (addr, b_.get("city") or "", st)
                got = census(addr)
                time.sleep(0.2)
                if got:
                    lat, lon, prec, via = got[0], got[1], "street", "census"
            # A ZIP is tighter than a town, when the state gives one.
            z = str(b_.get("zip") or "")[:5]
            if lat is None and z:
                for rec in zipcodes.filter_by(zip_code=z) or []:
                    if rec.get("lat") is not None and usable(float(rec["lat"]), float(rec["long"])):
                        lat, lon = float(rec["lat"]), float(rec["long"])
                        break
            if lat is None:
                for v in town_variants(b_.get("city")):
                    hit = towns.get((slug(v), st))
                    if hit:
                        lat, lon = hit
                        break
            # THE ALTERNATIVE READING OF A TWO-WORD TOWN.
            # Nebraska and Indiana print NAME CITY COUNTY with nothing between
            # them, so "ELYS INCORPORATED GUIDE  ROCK" splits on whitespace and
            # the town loses its first word. fetch_registries carries both
            # readings rather than guessing; this is where the guess is settled,
            # by which one a gazetteer has heard of. "ROCK, NE" has not been;
            # "GUIDE ROCK, NE" has.
            if lat is None and b_.get("cityAlt"):
                for v in town_variants(b_["cityAlt"]):
                    hit = towns.get((slug(v), st))
                    if hit:
                        lat, lon = hit
                        prec, via = "town", "town centroid (the two-word reading)"
                        break
            # A COUNTY IS COARSE, AND IT IS NOT NOTHING.
            # Ohio names many licensed locations by SITE rather than town —
            # BIRKEMEIER FARM, BEAVERDAM FLAT, BRICKYARD — and no gazetteer has
            # those. Sixty-two Ohio elevators got no pin at all while the county
            # sat in the record, correct. Labelled "county" so a reader can see
            # the pin means "somewhere in this county" and not "here".
            if lat is None and b_.get("county"):
                hit = counties.get((slug(re.sub(r"\s+county$", "",
                                    str(b_["county"]).strip().lower())), st))
                if hit:
                    lat, lon = hit
                    prec, via = "county", "county centroid; the state named a site, not a town"
            if lat is None:
                rstats["unplaced"] += 1
                continue
            if not in_state(lat, lon, st, boxes):
                rstats["rejected"] += 1
                continue
            hit = (lat, lon)
            entry = {"lat": round(hit[0], 5), "lon": round(hit[1], 5),
                             "precision": prec, "via": via,
                             "address": b_.get("address"), "capacity": b_.get("capacity"),
                             "operator": b_.get("name"), "location": b_.get("city"),
                             # The yard's own name where the roll gives one
                             # beside the company's. Computed by the reader and
                             # dropped here is the bug cityAlt already had once.
                             "facility": b_.get("facility"),
                             "state": st, "phone": b_.get("phone"),
                             "county": b_.get("county"), "licences": b_.get("licences"),
                             # Federal / State / Unlicensed on USDA's list, a
                             # licence number on most state rolls. Carried
                             # because the directory's sentence about a row has
                             # to say which, and without this it said "state"
                             # about 2,387 federally licensed warehouses.
                             "licenceClass": b_.get("licenceClass"),
                             "licenceStatus": b_.get("licenceStatus"),
                             "nameTruncated": b_.get("nameTruncated") or None,
                             "nameRepaired": b_.get("nameRepaired") or None,
                             "source": b_.get("source") or ("registry-%s" % st.lower())}
            # TWO ROLLS CAN NAME ONE YARD, AND THE SECOND USED TO WIN SILENTLY.
            #
            # The key is state|name|town, so a business on a state roll AND on
            # USDA's national list lands on the same key twice. `registry[rid] =
            # entry` simply overwrote, and which of the two survived was decided
            # by where the record happened to sit in a sorted file. Measured on
            # the 2026-09-09 run: 719 keys arrive more than once, 739 records
            # in all, of which 736 get as far as this merge (the other three are
            # unplaced or rejected first). Most are two rolls agreeing about a
            # yard neither gives a phone for — but 163 have a phone on one side,
            # and one has a different phone on each.
            #
            # A phone is the strongest key this project has, so losing one to
            # sort order is not acceptable. They are merged instead: the finer
            # coordinate keeps the pin, every empty field is filled from the
            # other record, and both rolls are named so the provenance stays
            # readable. Nothing is invented — every value written here was
            # published by one of the two.
            RANK = {"street": 3, "town": 2, "county": 1}
            old = registry.get(rid)
            # COUNT THE PIN, NOT THE RECORD. This incremented before the merge
            # below, so street+town+county summed to the number of records read
            # rather than the number of pins written, and the line overstated
            # the map by every duplicate — 739 of them on 2026-09-09.
            if not old:
                rstats[prec] = rstats.get(prec, 0) + 1
            if old:
                rstats["mergedSameKey"] += 1
                keep, other = ((entry, old)
                               if RANK.get(prec, 0) > RANK.get(old.get("precision"), 0)
                               else (old, entry))
                for k, v in other.items():
                    if keep.get(k) in (None, "", []) and v not in (None, "", []):
                        keep[k] = v
                srcs = [s for s in (old.get("source"), entry.get("source")) if s]
                alt = sorted({s for s in srcs if s != keep.get("source")}
                             | set(old.get("sourceAlt") or []))
                if alt:
                    keep["sourceAlt"] = alt
                entry = keep
            registry[rid] = entry
        print("\nstate registries: %d at a street point, %d at a ZIP or town centroid, "
              "%d at a COUNTY centroid, %d unplaced, %d rejected, "
              "%d the same yard on two rolls; %d street pins kept from the last file "
              "at an unchanged address"
              % (rstats.get("street", 0), rstats.get("town", 0), rstats.get("county", 0),
                 rstats["unplaced"], rstats["rejected"], rstats["mergedSameKey"],
                 rstats["keptStreet"]))

    if _census_state["calls"] or _census_state["skipped"]:
        print("\ngeocoder: %d addresses asked in %.0fs, %d skipped once the %.0fs budget was spent"
              % (_census_state["calls"], _census_state["spent"],
                 _census_state["skipped"], CENSUS_BUDGET_S))

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "note": ("precision 'street' is where the elevator is; 'town' is the centroid "
                 "of its town's ZIPs and can be miles off. The map must say which."),
        "counts": stats,
        "places": dict(sorted(places.items())),
        "unplaced": {s["id"]: w for s, w in sorted(unplaced, key=lambda x: x[0]["id"])},
        "known": dict(sorted(known.items())),
        "registry": dict(sorted(registry.items())),
    }, indent=1) + "\n")

    print("\nplaced %d of %d" % (len(places), len(srcs)))
    for k, v in stats.items():
        print("   %-22s %3d" % (k, v))
    if unplaced:
        print("\nunplaced (%d) — these get no pin at all, which is the honest answer:" % len(unplaced))
        for s, w in unplaced:
            print("   %-26s %-3s %-28s %s" % (s.get("location")[:26], s.get("state"),
                                              (s.get("operator") or "")[:28], w))
    print("\nwrote %s" % OUT)


if __name__ == "__main__":
    main()
