#!/usr/bin/env python3
"""ARKANSAS PUBLISHES A WORKBOOK, AND IT IS ASKED FOR UNDER OUR OWN NAME.

On Dec 5, 2026 the Arkansas Department of Agriculture took the warehouse table
off its grain warehouse page and put the list behind a PDF and an .xlsx on its
MIP portal. xlrd 2 reads only the legacy .xls, so the "xlsx" route reads the
workbook with the standard library and hands its rows to read_csv(), the same
header search and column mapping Ohio and Texas go through.

Pinned here:
1. xlsx_grid() reads shared strings, inline strings, numbers (a ZIP stored as
   72401.0 is 72401) and gaps between cells, from the first sheet the workbook
   names, wherever its relationships put it.
2. read_xlsx() finds the header below a title row and maps the columns.
3. The Arkansas row is on the xlsx route at the portal's direct download URL
   and sends the honest agent, "AGSIST/1.0 (+https://agsist.com)" (B16); the
   fetcher sends a source's own agent and keeps the workbook in the dump.
4. The router sends "xlsx" to fetch_file().

    python test/xlsx-route.test.py
"""
import importlib.util
import io
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("fr", ROOT / "scripts" / "fetch_registries.py")
fr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fr)

fails = []


def check(cond, msg):
    if not cond:
        fails.append(msg)


M = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
P = "http://schemas.openxmlformats.org/package/2006/relationships"


def workbook(rows, sheet_part="worksheets/sheet7.xml", decoy=True):
    """A minimal real .xlsx: shared strings for text, inline strings for one
    cell, numbers as numbers. The first sheet is NOT sheet1.xml, and a decoy
    sheet1.xml exists, so a reader that guesses the part name is caught."""
    shared, sidx = [], {}
    def cell(ref, v):
        if isinstance(v, (int, float)):
            return '<c r="%s"><v>%s</v></c>' % (ref, repr(float(v)))
        if v.startswith("inline:"):
            return '<c r="%s" t="inlineStr"><is><t>%s</t></is></c>' % (ref, v[7:])
        if v not in sidx:
            sidx[v] = len(shared)
            shared.append(v)
        return '<c r="%s" t="s"><v>%d</v></c>' % (ref, sidx[v])
    body = []
    for i, row in enumerate(rows, 1):
        cs = "".join(cell("%s%d" % (chr(65 + j), i), v) for j, v in enumerate(row) if v != "")
        body.append('<row r="%d">%s</row>' % (i, cs))
    sheet = '<worksheet xmlns="%s"><sheetData>%s</sheetData></worksheet>' % (M, "".join(body))
    sst = '<sst xmlns="%s">%s</sst>' % (M, "".join(
        "<si><r><t>%s</t></r><r><t>%s</t></r></si>" % (s[:1], s[1:]) if len(s) > 3 else "<si><t>%s</t></si>" % s
        for s in shared))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("xl/workbook.xml",
                   '<workbook xmlns="%s" xmlns:r="%s"><sheets><sheet name="Warehouses" sheetId="1" r:id="rId9"/>'
                   '<sheet name="Other" sheetId="2" r:id="rId1"/></sheets></workbook>' % (M, R))
        z.writestr("xl/_rels/workbook.xml.rels",
                   '<Relationships xmlns="%s"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/>'
                   '<Relationship Id="rId9" Target="%s"/></Relationships>' % (P, sheet_part))
        z.writestr("xl/" + sheet_part, sheet)
        if decoy:
            z.writestr("xl/worksheets/sheet1.xml",
                       '<worksheet xmlns="%s"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>WRONG SHEET</t></is></c></row></sheetData></worksheet>' % M)
        z.writestr("xl/sharedStrings.xml", sst)
    return buf.getvalue()


ROWS = [
    ["State Licensed Public Grain Warehouses", "", "", "", "", ""],
    ["Company Name", "Address", "City", "State", "Zip", "County"],
    ["Riceland Foods Inc", "2120 S Park Ave", "Stuttgart", "AR", 72160, "Arkansas"],
    ["inline:Delta Grain LLC", "", "Jonesboro", "AR", 72401, "Craighead"],
    ["Big River Elevator", "1 Levee Rd", "Helena", "AR", 72342, ""],
]
RAW = workbook(ROWS)

# ── 1. the grid ───────────────────────────────────────────────────────────
grid = fr.xlsx_grid(RAW)
check(grid[0][0] == "State Licensed Public Grain Warehouses", "the first sheet named is not the one read: %r" % grid[:1])
check(all("WRONG SHEET" not in c for r in grid for c in r), "the decoy sheet1.xml was read")
check(grid[2][4] == "72160", "a ZIP stored as a number reads %r, not 72160" % grid[2][4])
check(grid[3][0] == "Delta Grain LLC", "the inline string reads %r" % grid[3][0])
check(grid[3][1] == "" and grid[3][2] == "Jonesboro", "a gap between cells shifted the row: %r" % grid[3])
check(grid[2][0] == "Riceland Foods Inc", "a rich-text shared string reads %r" % grid[2][0])

# ── 2. the records ────────────────────────────────────────────────────────
diag = {}
recs, text = fr.read_xlsx(RAW, diag)
check(len(recs) == 3, "%d records from 3 data rows: %s" % (len(recs), diag.get("errors")))
check(diag.get("headerRow") == 1, "the header below the title row was not found: %r" % diag.get("headerRow"))
r0 = recs[0] if recs else {}
check(r0.get("name") == "Riceland Foods Inc" and r0.get("city") == "Stuttgart" and r0.get("st") == "AR"
      and r0.get("zip") == "72160" and r0.get("county") == "Arkansas", "the columns mapped wrong: %r" % r0)
check(text.splitlines()[1].startswith("Company Name,Address,City"), "the kept text is not the sheet")

bad = {}
recs_bad, text_bad = fr.read_xlsx(b"<html>not a workbook</html>", bad)
check(recs_bad == [] and text_bad == "" and any("xlsx:" in e for e in bad.get("errors", [])),
      "an error page is not refused by name: %r" % bad)

# ── 3. the Arkansas row and the agent it sends ────────────────────────────
ar = [s for s in fr.SOURCES if s["state"] == "AR"]
check(len(ar) == 1, "%d Arkansas rows" % len(ar))
ar = ar[0] if ar else {}
check(ar.get("route") == "xlsx", "Arkansas is not on the xlsx route")
check(ar.get("url", "").startswith("https://mip.agri.arkansas.gov/public/get_file?filename=")
      and ar.get("url", "").endswith(".xlsx"), "Arkansas does not ask the portal's direct download: %r" % ar.get("url"))
check("safelinks" not in ar.get("url", ""), "a mail-scanner redirect is not the document's address")
check(ar.get("ua") == "AGSIST/1.0 (+https://agsist.com)", "Arkansas's agent is %r" % ar.get("ua"))
check("mozilla" not in (ar.get("ua") or "").lower(), "a browser string stands in for our own name")

sent = {}


class Resp:
    status = 200

    def __init__(self, body):
        self.body = body

    def read(self):
        return self.body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def fake_urlopen(req, timeout=None):
    sent["ua"] = req.get_header("User-agent")
    sent["url"] = req.full_url
    return Resp(RAW)


real = urllib.request.urlopen
urllib.request.urlopen = fake_urlopen
try:
    with tempfile.TemporaryDirectory() as d:
        dump = Path(d)
        recs, diag = fr.scrape(ar, 1, 5, False, dump)
        check(sent.get("ua") == "AGSIST/1.0 (+https://agsist.com)", "the fetcher sent %r" % sent.get("ua"))
        check(sent.get("url") == ar.get("url"), "the fetcher asked %r" % sent.get("url"))
        check(len(recs) == 3, "scrape() read %d of 3 Arkansas rows: %s" % (len(recs), diag.get("errors")))
        check(all(r.get("kind") == "warehouse" for r in recs), "the source's kind is not on the rows")
        kept = sorted(p.name for p in dump.iterdir())
        check(any(n.endswith(".xlsx") for n in kept) and any(n.endswith(".csv") for n in kept),
              "the dump does not keep the workbook and its text: %r" % kept)
        # a source with no agent of its own still sends the default
        other = dict(ar, ua=None, state="ZZ")
        fr.scrape(other, 1, 5, False, None)
        check(sent.get("ua") == fr.UA, "a source without its own agent sent %r" % sent.get("ua"))
finally:
    urllib.request.urlopen = real

# ── 5. the workbook Arkansas published, captured Dec 9, 2026 ─────────────
# registries.yml run 48201521246 asked the portal as AGSIST/1.0 and got 200,
# 7,493 bytes; the file is frozen here (BUILD-RULES 50 and 70: a test reads
# frozen input). Its own title rows say "Current count: 32".
FX = ROOT / "fixtures" / "registry-ar-grain-warehouses-2026-12-09.xlsx"
check(FX.exists(), "the captured Arkansas workbook is missing")
if FX.exists():
    d = {}
    recs, text = fr.read_xlsx(FX.read_bytes(), d)
    check(d.get("statedTotal") == {"total": 32}, "the workbook's own count was not read: %r" % d.get("statedTotal"))
    check(len(recs) == d.get("rowsSeen") == 32, "%d records from %r data rows" % (len(recs), d.get("rowsSeen")))
    check("INCOMPLETE" not in d, d.get("INCOMPLETE"))
    check(all(r.get("st") == "AR" and r.get("city") and r.get("name") for r in recs), "a row lost its name, town or state")
    check(all(r.get("licence", "").startswith("80-GW-") for r in recs), "the licence column is not mapped")
    short = {}
    fr.read_xlsx(workbook([["Fiscal year 2027 | Current count: 40"]] + ROWS[1:]), short)
    check("says 40" in (short.get("INCOMPLETE") or ""), "a parse short of the stated count is not said: %r" % short)

# ── 4. the router ─────────────────────────────────────────────────────────
SRC = (ROOT / "scripts" / "fetch_registries.py").read_text()
check("xlsx" in fr.ROUTES, "ROUTES does not name xlsx")
check(SRC.count('src["route"] == "xlsx"') == 1, "the xlsx branch is in %d place(s)" % SRC.count('src["route"] == "xlsx"'))

if fails:
    print("FAIL xlsx-route:")
    for f in fails:
        print("  -", f)
    sys.exit(1)
print("ok xlsx-route: 5 groups")
