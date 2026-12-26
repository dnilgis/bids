#!/usr/bin/env python3
"""
fetch_registries.py — state licensed grain dealer and warehouse registries.

WHY

Sig: "have you been getting the licensed grain buyers and populating our
elevator map" — no, and grey read zero. This is the source that fills it.
Barchart's 727 is a hard ceiling; the states are where the rest of the country
lives.

WHAT THE SURVEY FOUND, 2026-08-28

Ten candidates asked once. Seven answered, and no two states are alike:

    MO   html table, 304 rows      one page, no pager, complete at 288
    IA   html report, 140 records  plus two lists that page by POST, 251 + 102
    NE   pdf                       the only source with STREET ADDRESSES
    IL   search form               nothing to page through
    US   tableau dashboard         USDA, national, export unknown
    KS   HTTP 403                  blocks bots outright
    IL   (older url)               timed out

So this is a table of states, not a script per state. Adding one is a row.

HOW BIG IS THE COUNTRY, MEASURED 2026-09-06

There is no national list to fetch — data.gov's "USWA Active Warehouses"
dataset resolves to a PDF from 2010, and USDA's live figures come out of the
WCMD Tableau dashboard, which needs a person with a browser. But its SUMMARY
sheet is already in this repository (debug/registries/survey/
us-wcmd-summary-csv-export.html), and that sheet prints the denominator:

    GRAIN   4,802 warehouses   4,534 CCC-approved   2,388 USWA-licensed
                               9,615,545,319 bushels of capacity

That is the federally-tracked population, and it is a FLOOR, not a ceiling: it
counts warehouses that store for CCC or hold a federal licence, so a country
elevator licensed only by its own state, and every grain DEALER that buys
without storing, is outside it. For scale, this repository's directory holds
4,581 facilities across 37 states and READS 648 of them.

The per-warehouse sheet behind that dashboard is the closest thing to a
national list that exists. It is a browser job — Download -> Crosstab — and it
is the single largest thing still missing from this file.

WHAT THE LIVE RUNS TAUGHT, AND WHY THE PARSER LOOKS LIKE THIS

Four runs, each of which reported success. Every one of these was found by
reading the page the run committed, not the log it printed.

  * The Iowa directory report is NINE NESTED TABLES, 566 rows, with the data in
    one of them. A phone-column detector that wanted a phone in a third of ALL
    rows found none: 8 records out of 300. Tables are judged one at a time.
  * The report is not a table of records at all. It is a TWO-COLUMN LABEL/VALUE
    table, one <tr> per field, so the column detector was always going to fail
    on it. pairs_route reads it exactly: 140 of 140.
  * `?page=2` returned a BYTE-IDENTICAL page and the run took 25 of Iowa's 251
    dealers while reporting success. Pagination is probed, not assumed.
  * Then Missouri answered the FIRST spelling offered, because Incapsula stamps
    a fresh `cb=` nonce into one script tag on every response — so every body
    differs from every other body and any parameter "works". The probe compares
    the BUSINESSES on the page, never the bytes.
  * The probe found Missouri's `?page=2` and the fetch loop then asked for
    `?page=1`, which is the page it had already read. Zero new rows, and the
    zero-new guard broke out before page two was ever requested: 25 of 75 on a
    controlled server. The loop starts where the probe proved it moved.
  * Iowa's two lists page by POSTING A RELATIVE OFFSET INSIDE A SESSION —
    Next posts +25, Prev posts -25, and the server holds the position. Twelve
    GET spellings were refused because no URL can produce page two. That was
    never a parameter this project failed to guess; it was a shape it did not
    have.
  * Iowa prints "25 out of 251" under its own table. Three runs took the 25 and
    reported success. A source that publishes its total is checked against it,
    and a short walk is now the loudest line in the output.
  * The two Iowa sources DISAGREE ON COLUMN ORDER — the lists are
    Name/City/County/Phone, the report is Name/City/Phone/County. Inference is
    order-independent.
  * Missouri cuts every company name at FORTY CHARACTERS, mid-word, and what it
    cuts is the town suffix that separates six sibling facilities of the same
    company. Sixteen of twenty-six were completed from the city column; the rest
    carry a flag, because "Cottonw" against a city of Caruthersville is
    Cottonwood Point and nothing here knows that.

THE PAGES ARE COMMITTED. debug/registries/ holds the first two pages of every
source. All three hosts are unreachable from the machine this parser is written
on, and every fix above was posted blind into CI and read back out of a log
until that changed. Fixtures are cheaper than runs.

WHAT THESE LISTS ARE NOT

A grain DEALER licence lets a business buy grain from farmers; a WAREHOUSE
licence lets it store it. Country elevators usually hold both, but so do feed
mills, ethanol plants, processors and farm operations that a farmer cannot walk
into and sell a load to. The count of licences is an upper bound on elevators,
never a count of them, and registry_report.py measures the difference.

Fields are Name, City, County, Phone. No street address outside Nebraska, so
anything mapped from here is a town centroid — which is exactly the right
precision for a grey pin, and the map draws it as a ring rather than a dot. The
phone is the valuable field anyway: ten digits is the strongest key in this
project's dedup rule, and it is what matches these against the 727 Barchart
facilities and our own 255 without falling back to company names, which are
worthless when "CHS" is two hundred businesses.

Stdlib only. No key, no secret.
"""
import argparse
import functools
import json
import re
import sys
import time
import urllib.request
from html import unescape
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from redact_secrets import redact_emails  # noqa: E402  (a saved page keeps no person's address)
OUT = ROOT / "data" / "registries.json"
UA = "AGSIST/1.0 agsist-bidreader (+https://agsist.com)"

# THE ROUTES, NAMED. Adding a state is adding a row; adding a SHAPE is adding
# a branch, and a row that names a shape with no branch has to fail loudly
# rather than fall through to the PDF reader and report an unreadable PDF.
#
# "pdf" is the fallback branch in both fetchers and therefore never appears as
# an equality test, which is why this list exists rather than being scraped out
# of the code: test/registries.test.mjs tried that on 2026-09-04 and concluded
# the repository had stopped implementing PDFs.
ROUTES = ("html", "csv", "xls", "xlsx", "pdf")

# state, licence kind, url, notes. Adding a state is adding a row.
# A source with a "post" key pages by POSTing an offset inside a session; one
# with "paginate" pages by a URL parameter that gets probed. Neither is assumed.
SOURCES = [
    {"state": "IA", "kind": "warehouse", "note": "one-page directory report",
     "url": "http://idalsdata.org/IowaData/grainWarehouseDirectoryReportHtml.cfm?version=HTML"},
    # POST, NOT GET. Both of these page by posting a relative offset inside a
    # session — see walk_post. Twelve GET spellings were refused before the page
    # was read; it says "25 out of 251" right under the table.
    {"state": "IA", "kind": "warehouse", "note": "licensing list",
     "url": "https://data.iowaagriculture.gov/licensing_lists/grainwarehouse/",
     "post": {"fields": {"name": "", "location": "", "county": "All", "submit": "filter"},
              "offsetField": "offset", "delta": 25}},
    {"state": "IA", "kind": "dealer", "note": "licensing list",
     "url": "https://data.iowaagriculture.gov/licensing_lists/graindealers/",
     "post": {"fields": {"name": "", "location": "", "county": "All", "submit": "filter"},
              "offsetField": "offset", "delta": 25}},
    # Confirmed by the survey: a 304-row HTML table, the largest single list any
    # state was found to publish.
    {"state": "MO", "kind": "dealer+warehouse", "note": "database listing",
     "url": "https://agriculture.mo.gov/grains/grainsearch.php", "paginate": True},

    # ── VERIFIED 2026-08-28, one state at a time, by fetching each page ──────
    # Twenty-two states were checked. The Iowa shape — an HTML list that pages
    # by POST — turned out to be the EXCEPTION, not the rule. What states
    # actually publish, counted: ten PDFs, five one-page HTML tables, five
    # search forms with nothing to page through, two client-side dashboards
    # that leak no data, one CSV. Oklahoma publishes no list at all, which was
    # confirmed by looking rather than assumed from a 403.
    #
    # KANSAS WAS RECORDED HERE AS PUBLISHING NOTHING, AND THAT IS WRONG.
    #
    # Four agriculture.ks.gov URLs have returned 403 to the runner on three
    # separate days, with our own user-agent and with a browser string, and I
    # took the 2026-08-28 note at its word and stopped looking.
    #
    # Then K-State's Arthur Capper Cooperative Center, in "Mapping Grain
    # Locations in Kansas" (agmanager.info, read 2026-09-04), names its sources:
    #
    #     Kansas Department of Agriculture — "Grain Elevator Licenses" report
    #     USDA — "United States Warehouse Act Licensed Warehouses" report
    #
    # Somebody is reading a KDA licence report. The same paper counts OVER 550
    # co-operative grain locations in Kansas plus more than 250 non-co-op ones
    # — against the 361 rows this repository holds for Kansas, all of them
    # Barchart's. Kansas is the largest single hole on the map and it is not a
    # dead end; it is a door we cannot open from this network.
    #
    # It needs a person with a browser, which is why it is not a row here yet.
    #
    # So the work was never "nineteen more scrapers like Iowa's". It is three
    # routes — table, csv, pdf — and a row per state.

    # ── THE THREE BIGGEST HOLES, ASKED AGAIN ON 2026-09-07 ──────────────────
    #
    # Illinois, Kansas and Minnesota carry 383, 373 and 302 facilities in this
    # repository's directory and not one of them comes from the state. All
    # three were re-checked, from a network that is not the runner's, and none
    # of them is a row here yet. What was actually found:
    #
    # ILLINOIS — the lookup exists and is CLOSED TO ROBOTS.
    #   agr.illinois.gov points at apps.agr.illinois.gov/AEM/warehouselookup.php
    #   and that host's robots.txt disallows it. That is a decision by the
    #   publisher, not an obstacle to route around, and the older
    #   agr.state.il.us/sharepoint/warehouselookup.php would not answer a
    #   robots.txt request at all. Illinois needs a person, an email to the
    #   Warehouse Bureau, or a FOIA — not a cleverer fetch.
    #
    # KANSAS — still 403 to the runner, and the documents page has no list.
    #   agriculture.ks.gov IS reachable from an ordinary network, so the 403 is
    #   about who is asking rather than about the data. But its Grain Warehouse
    #   "Documents" page was read in full and publishes eleven items — an annual
    #   report, bond forms, a stock statement, a scale ticket — and NO licensee
    #   list. So the K-State paper's "Grain Elevator Licenses" report is not on
    #   the public documents page, and finding it is a question for KDA rather
    #   than a URL to guess at.
    #
    # MINNESOTA — a form, and the most promising of the three.
    #   www2.mda.state.mn.us/webapp/lis/default.jsp searches licences with
    #   County = ***ALL*** and License Type = GRAIN BUYER, sorts by name, city
    #   or county, and its own page says "Text downloads include county FIPS
    #   codes" — so an export exists. It is a POST form, which this file already
    #   knows how to walk (see Iowa's `post` rows), but its field names have not
    #   been read and are NOT guessed at here. One survey run against that page
    #   turns Minnesota into a row.
    #
    # OHIO IS THE BEST-SHAPED SOURCE ANY STATE PUBLISHES: a plain CSV at a
    # stable URL, no form, no pager, no licence key. Ohio is also one of the
    # worst holes on the map — 42 Barchart facilities and not one read.
    {"state": "OH", "kind": "dealer+warehouse", "note": "csv export", "route": "csv",
     "url": "https://dam.assets.ohio.gov/raw/upload/v1745847679/Grain.csv"},

    # The whole table on one page. (The sibling /licensesearch/4 is a form —
    # not that one.)
    {"state": "ND", "kind": "dealer+warehouse", "note": "licence register",
     "url": "https://lars.ndda.nd.gov/public/allLicenses/4/"},

    # ARKANSAS MOVED ITS LIST OFF THE PAGE, 2026-12-05.
    #
    # The grain warehouse page at agriculture.arkansas.gov held a 32-row table
    # until Dec 4; from Dec 5 it links a PDF and an Excel workbook on the
    # Department's MIP portal instead. The workbook is read (route "xlsx", a
    # stdlib reader: xlrd 2 reads only the legacy .xls). The PDF carries the
    # same list and is not read twice.
    #
    # THE AGENT IS THE HONEST ONE (B16): "AGSIST/1.0 (+https://agsist.com)",
    # sent as is. If the portal refuses it, the run records the refusal and the
    # committed list stays; no browser string is put in its place.
    {"state": "AR", "kind": "warehouse", "note": "licensed public grain warehouses, xlsx",
     "route": "xlsx", "ua": "AGSIST/1.0 (+https://agsist.com)",
     "url": "https://mip.agri.arkansas.gov/public/get_file"
            "?filename=CurrentStateLicensedPublicGrainWarehouseList.xlsx",
     "page": "https://agriculture.arkansas.gov/crops-industry/quality-control-and-compliance/grain-warehouses/"},

    # ── WISCONSIN. Sig's own state, and the best-shaped source of the lot. ──
    #
    # He downloaded it and sent the file on 2026-09-04: 213 licensed grain
    # dealers and warehouse keepers, "as of May 4, 2026", with a STREET ADDRESS
    # and a combined "City, State & Zip Code". Every other state has given a
    # county, or a town, or a mailing address for the head office. This gives
    # the address of the business.
    #
    # Two of its rows are elevators this repository already reads, which is the
    # cheapest confirmation available that the file is the right population:
    # "Ace Ethanol, LLC, 815 W Maple St., Stanley, WI 54768" is
    # sources/aceethanol-stanley.json, and "Adell Cooperative Union, 606 Tower
    # Ave., Adell, WI 53001" is the board the sweep has been calling
    # "location 2451" because its page names no town.
    #
    # THE URL IS INFERRED FROM THE FILE'S OWN NAME and the .pdf sibling that
    # search confirms exists at the same path. If the .xls 404s, the run says
    # so and fixtures/registry-wi-datcp.xls still proves the reader.
    # `snapshot` IS THE COPY IN THIS REPOSITORY, and it is used ONLY when the
    # live fetch fails outright. fixtures/registry-wi-datcp.xls is the file Sig
    # downloaded on 2026-09-04; its sheet tab is named "as of May 4, 2026", so
    # the document dates itself and nothing here has to guess.
    {"state": "WI", "kind": "dealer+warehouse", "note": "DATCP licensees, xls", "route": "xls",
     "url": "https://datcp.wi.gov/Documents/LicensedGrainDealersAndWarehouseKeepers.xls",
     "snapshot": "fixtures/registry-wi-datcp.xls",
     "columns": {"name": "legal name of entity", "address": "mailing address",
                 "city": "city, state & zip code", "licence": "current license status"}},

    # ── TEXAS. Eight rows in the directory; a hundred and thirty-nine here. ──
    #
    # Found 2026-09-04 by keeping the programme page and reading it. That page
    # is FORMS -- its 36 <tr> fooled the survey's row counter -- and the list
    # is one click down, behind "Click here for a list of grain warehouses
    # licensed by TDA". An .xls, which is the best shape any state publishes.
    #
    # The ?ver= token is part of the URL DotNetNuke serves; the survey could
    # not even see this link until it learned that a query string may follow an
    # extension. Whether the token is stable is unknown -- if this ever 404s,
    # re-read the programme page for a fresh one rather than trimming it off.
    #
    # COUNTY, NO CITY. Texas gives a county and no town and no street, so every
    # Texas record lands at county precision and must not claim better.
    {"state": "TX", "kind": "warehouse", "note": "licensee list, xls", "route": "xls",
     "url": "https://texasagriculture.gov/Portals/0/Reports/PIR/grain_warehouse.xls"
            "?ver=8h5xCiF7GXXNfllq9gtibA%3d%3d",
     # Stated, not inferred. "name" would land on CLI_LEGAL_NAME anyway, and
     # only because it is the earlier column -- an answer that is right until
     # somebody reorders the export.
     "columns": {"name": "cli_legal_name", "county": "county_name"}},

    # ── IDAHO, AND THE ROUTE THAT TURNED OUT TO ALREADY EXIST ───────────────
    #
    # On 2026-09-04 this was written off. The note said a pattern gets the count
    # and the state right and CANNOT SPLIT THE TOWN FROM THE COMPANY, because
    # the line carries no separator between them:
    #
    #     Ag Solution, Inc. dba Mountain Malt Idaho Falls, ID
    #     Cereal Byproducts Company Mount Prospect, IL
    #     CHS, Inc. dba CHS Primeland Lewiston, ID
    #
    # It concluded that splitting them needed a gazetteer and "that is a new
    # route rather than a pattern".
    #
    # IT IS NEITHER. The route was already in this file, thirty lines below, and
    # had been since Nebraska: _two_word_city. It offers the last word of the
    # company name as the first word of the town, carries BOTH readings, and
    # lets the Census geocoder decide on evidence. Every one of these is settled
    # by it without anything being invented:
    #
    #     city "Falls"     alt "Idaho Falls"        -> "Falls, ID" does not resolve
    #     city "City"      alt "Brigham City"       -> "City, UT" does not resolve
    #     city "Prospect"  alt "Mount Prospect"     -> "Prospect, IL" does not
    #     city "Lewiston"  alt "Primeland Lewiston" -> the ALTERNATIVE is the one
    #                                                  that does not resolve
    #
    # Rule 96, and it cost a state: before building a pipeline, grep the
    # consumer for the one that already exists.
    #
    # THESE ARE COMPANIES, NOT ELEVATORS, and the run says so. Idaho's own page
    # states "A Licensee is only listed once but may have multiple business
    # locations", and several are headquartered out of state — Ardent Mills at
    # Ogden UT, Cereal Byproducts at Mount Prospect IL, Columbia Grain at
    # Clarkston WA. `st` carries the state the document printed, so those join
    # the businesses a state licenses and places elsewhere: counted, not
    # attributed to Idaho. Measured on the committed captures: 40 and 15.
    {"state": "ID", "kind": "dealer", "note": "commodity dealer licensees", "route": "pdf",
     "url": "https://agri.idaho.gov/wp-content/uploads/WarehouseProgram/Commodity-Dealer-Licensees-1.pdf",
     "pattern": r"^(?P<no>\d{1,3})\s+(?P<name>.+)\s+(?P<city>[A-Z][A-Za-z.'-]*),\s*(?P<st>[A-Z]{2})$"},
    # The same shape, and it is an IDAHO AND WASHINGTON document — most of its
    # fifteen are Washington co-ops. The pattern reads the state off the line
    # rather than off the filename, so they file where the document puts them.
    {"state": "ID", "kind": "warehouse", "note": "Idaho and Washington co-op licensees",
     "route": "pdf",
     "url": "https://agri.idaho.gov/wp-content/uploads/WarehouseProgram/ID-WA-Cooperative-Licensees.pdf",
     "pattern": r"^(?P<no>\d{1,3})\s+(?P<name>.+)\s+(?P<city>[A-Z][A-Za-z.'-]*),\s*(?P<st>[A-Z]{2})$"},

    # ── PDFs. Eight states publish this way; these three are the largest. ────
    # "1 Berne Hi-Way Hatchery, Inc. Berne Adams Active"
    {"state": "IN", "kind": "dealer+warehouse", "note": "licensees by county", "route": "pdf",
     "url": "https://www.in.gov/dA/163601981f/Licensees-by-County-06.18.2026.pdf?language_id=1",
     "pattern": r"^\s*(?P<no>\d{1,4})\s+(?P<name>.+)\s+(?P<city>[A-Z][\w.'-]*(?:\s[A-Z][\w.'-]*)?)"
                r"\s+(?P<county>[A-Z][\w.'-]*(?:\s[A-Z][\w.'-]*)?)\s+"
                r"(?P<status>Active|Inactive|Pending|Expired)\s*$"},
    # "ADVANCED SUNFLOWER LLC BHURON A+VCS" — the permit letter is glued to the
    # town, so the name has to be greedy or the S of SUNFLOWER becomes the permit.
    {"state": "SD", "kind": "dealer+warehouse", "note": "PUC licence list", "route": "pdf",
     "url": "http://puc.sd.gov/commission/warehouse/Grain%20License%20Info.pdf",
     # The Class column is only ever A+VCS, A or B. Accepting any capitalised
     # word as a class is what let "FREDERICK FARMERS ELEVATOR" parse as a
     # company in a town called ARMERS with a class of ELEVATOR.
     # A location word may carry a bracket: "FAULKTON (TOWN)-340", "KIMBALL (PARAGON)" (Oct 23, 2026 list: both
     # were dropped for that alone, Nov 6). A word may not START with "-": "BOWDLE WEST -316" would then read as
     # permit W at a town "EST -316" (the name is greedy), so that one stays unread rather than misread.
     "pattern": r"^(?P<name>.+)\s(?P<licence>[BFSW]) ?(?P<city>[A-Z][A-Za-z0-9.'&/()-]*"
                r"(?: [A-Z0-9(][A-Za-z0-9.'&/()-]*)*?)(?:,\s*(?P<st>[A-Z]{2}))?"
                r"\s+(?P<cls>A\+VCS|A|B)\s*$",
     # THIS PATTERN SWALLOWED SIXTY-THREE COMPLETE RECORDS.
     #
     # A continuation is meant to catch the SECOND half of a wrapped licensee —
     # "BHARROLD A+VCS", a location with no name. But the shape of that fragment
     # is also the shape of an ordinary record whose company name simply STARTS
     # with B, F, S or W, and this document has sixty-three of those:
     #
     #     BUNGE USA GRAIN LLC FKIMBALL A+VCS
     #     FREMAR, LLC FCANOVA A+VCS
     #     SUNBIRD, INC BHURON A+VCS
     #
     # Each matched, each was glued onto the line above it, and because the join
     # is sequential a RUN of them collapsed into one line. That is where the
     # 296-character record naming eight businesses across four states came
     # from, and it is why it was pinned on a single town in Indiana.
     #
     # THE TEST IS NOT THE FRAGMENT'S SHAPE, IT IS WHETHER THE LINE IS ALREADY A
     # RECORD. Tightening the character class was the wrong fix and I tried it
     # first: it kept 29 lines and lost every genuine wrap, because no character
     # class can separate "BHARROLD A+VCS" from "BS GRAIN, LLC BGETTYSBURG B" —
     # only the record pattern can, and it already exists two lines up.
     # pdf_records() now refuses to treat any line as a continuation if that
     # line parses as a record on its own. Measured on the committed page: 81
     # lines matched this shape, 18 are genuine wraps, 63 are records.
     "continuation": r"^[BFSW][A-Z][A-Za-z0-9 .,'&/-]*\s+(?:A\+VCS|A|B)$",
     "cityStrip": r"-\d+$"},

    # NEBRASKA REFRESHES ITS LIST CONSTANTLY AND PUTS THE DATE IN THE FILENAME,
    # so a hard-coded URL is a scraper with an expiry date on it. The link is
    # discovered from the programme page each run instead. Nebraska is also the
    # only state that prints its own totals on the document — "TOTAL LICENSED
    # GRAIN DEALERS 116" — which is the completeness check for free.
    # ── WASHINGTON. Twenty rows in the directory; a hundred and fourteen here. ─
    #
    # The state's own licence book, and the first source that is a BLOCK per
    # company rather than a line per licensee — which is why `carry` exists.
    # It is also the best-shaped location data any state publishes: every row
    # is one warehouse, with its own licence code, its own TOWN, its county and
    # its capacity in bushels. Most states give a company and a mailing
    # address; this gives the elevator.
    #
    #     *Almota Elevator Company, Inc. 509/397-3456 185A Port Almota/Whitman 2,703,000
    #                                                 185B Union Center/Whitman  426,000
    #                                                 185C Mockonema/Whitman     457,000
    #
    # Measured on the committed capture (debug/registries/survey/
    # wa-warehouses-and-dealers-pdf.pdf, the 2023-24 book): 205 location rows,
    # 114 distinct company-and-town pairs, 109 distinct towns, 20 companies.
    # The towns are the Palouse and the Big Bend — Ritzville, Lacrosse, Colfax,
    # Pomeroy, Almira, Hartline, Steptoe, Uniontown — and Uniontown Cooperative
    # is a board this repository already reads.
    #
    # THE LICENCE CODE ABSORBS ITS OWN TRAILING LETTERS. Ritzville has enough
    # sites to run past Z and number them 295U, 295UU, 295UUU, which the text
    # extractor renders "295U U" and "295U UU". A code of \d+[A-Z] left the
    # spare letters at the front of the town and filed grain at "U Edwall" and
    # "V Washtucna" — towns that do not exist. `(?:\s?[A-Z])*` takes them.
    #
    # COUNTY IS A LABEL HERE, NOT A KEY. The extractor puts spaces inside words
    # ("Dougl as", "Ada ms", "Lincol n") and the county is carried as printed;
    # the TOWN is what geocodes and the towns come out clean.
    {"state": "WA", "kind": "dealer+warehouse", "note": "WSDA licence book", "route": "pdf",
     "url": "https://cms.agr.wa.gov/WSDAKentico/Documents/Grain-Warehouse-Audit-Grain-Dealers.pdf",
     "carry": r"^\*(?P<name>[A-Z][A-Za-z0-9&.,'\- ]{2,70}?)\s+\d{3}/\s?\d{3}\s?-\s?\d{4}",
     "pattern": r"^.*?(?:^|\s)(?:[BSD]-\d{1,4}[A-Z]?|\d{1,4}[A-Z](?:\s?[A-Z])*)"
                r"(?:\s+\([A-Z]{2}\))?\s+(?P<city>[A-Z][A-Za-z.']*(?:\s[A-Z][A-Za-z.']*)*?)"
                r"\s*/\s*(?P<county>[A-Z][A-Za-z.']*(?:\s[A-Za-z.']+)?)\s+"
                r"(?P<capacity>[\d,]{3,}).*$"},

    # ── THE NATIONAL LIST. USDA's Warehouse Capacity Management Data. ──────
    #
    # Every source above it is one state's roll. This one is the country: 4,801
    # grain warehouses in 38 states, each with a state, a county, a city, an
    # operator and a warehouse name, ingested 2026-09-09. It carries STATE
    # licensed warehouses as well as federal ones, so it is not merely the
    # United States Warehouse Act subset.
    #
    # IT IS NOT THE WHOLE COUNTRY EITHER, and the two lists are complementary.
    # A grain dealer who buys without storing holds no warehouse licence and is
    # not in here; measured against data/directory.json as it stood on 2026-09-09,
    # of the 3,011 state-and-city pairs this repository already had a row in,
    # 1,112 hold nothing on USDA's list at all. Keep both.
    #
    # THERE IS NO FETCH URL, AND THAT IS THE SOURCE'S SHAPE, NOT A FALLBACK.
    # The dashboard exports through a Tableau session download — "All Data"
    # sheet, Download -> Crosstab — which no runner can drive. (The sibling
    # sheet "WH Cap Summary" is the wrong one: commodity totals, no facilities.)
    # So the document itself is committed, and `file` says so: this source never
    # touches the network and never can. `snapshot` would be the wrong key —
    # that one means "the live fetch failed"; this one has no live fetch.
    #
    # WHICH MEANS IT ONLY REFRESHES WHEN A PERSON PULLS IT AGAIN. The ingest
    # date is read off the document's own columns and reported on every run, so
    # the age of this roll is visible in the diagnostic rather than assumed.
    #
    # THE STATE CODE IS "WCMD", NOT A STATE. It is what source_state() reads
    # back out of `registry-wcmd`, so `--states WI` carries these rows intact
    # and `--states WCMD` refreshes them and nothing else. A row's own location
    # comes from the file's State column, never from this field.
    {"state": "WCMD", "kind": "warehouse", "route": "csv",
     "note": "USDA WCMD per-warehouse export, committed",
     "url": "https://publicdashboards.dl.usda.gov/t/MRP_PUB/views/WCMDDashboard/WCMDDashboard",
     "file": "fixtures/registry-wcmd-grain.csv",
     # A ROW IS A FUNCTIONAL UNIT, NOT A SITE. A licence numbers its units, as
     # high as 197 on this export and 141 of them under one licence, and each
     # unit carries its own town and its own bushels; 153 sites hold more than
     # one unit in one town. Reading the first unit's capacity as the site's
     # would understate 153 elevators, quietly. See roll_up_units().
     "units": "functional",
     # STATED, NOT INFERRED, and three of them have to be. "Capacities" does not
     # match the header key "capacity"; "name" would land on Warehouse Name
     # because it is the only header containing the word; and "license type"
     # would lose to "[license number]", which is longer.
     "columns": {"name": "business entity", "facility": "warehouse name",
                 "city": "city", "county": "county", "st": "state",
                 "capacity": "capacities", "licence": "license type",
                 # SUSPENDED IS NOT ISSUED. Six warehouses on this export are
                 # suspended, ten pending, one pending cancellation — Hansen-
                 # Mueller at Duluth, Sioux City, Kansas City and Superior
                 # among them, about 26 million bushels between the seventeen.
                 # Reading only the licence TYPE published all of them as
                 # current licensees. The status is carried as the document
                 # printed it, and nothing here decides what it means.
                 "status": "license status"}},

    {"state": "NE", "kind": "dealer", "note": "PSC dealer list", "route": "pdf",
     "url": "https://psc.nebraska.gov/grain", "discover": r"Grain[%20\s]*Dealer[%20\s]*List[^\"']*\.pdf",
     # THE TWO NEBRASKA LICENSEES THAT ARE NOT IN THE UNITED STATES.
     # This read 114 of a stated 116 for weeks, and the INCOMPLETE line said so
     # on every run. The two it could not see are the two the document does not
     # give a US state:
     #
     #     LYFT COMMODITY TRADING LTD  3079  220,000  BC, CANADA
     #     SURESOURCE COMMODITIES, LLC 3056   75,000  PETROLIA, ONTARIO CANADA
     #
     # The second branch matches the word the document itself prints. It is
     # anchored on CANADA rather than on "any trailing words", which would have
     # swallowed the totals line. `fcity` carries the town and no `st` is set,
     # so these join the 31 businesses a state licenses and places elsewhere:
     # counted, not attributed to a state, and nothing invented to give them one.
     # Measured: 114 -> 116, and all 114 US records byte-identical.
     "pattern": r"^(?P<name>.+?)\s+(?P<licence>\d{2,5})\s+(?P<capacity>[\d,]{3,})\s+"
                r"(?:(?P<city>[A-Z][A-Za-z .'&/-]+)[,.]\s*(?P<st>[A-Z]{2})(?:\s+[A-Z]+)?"
                r"|(?P<fcity>[A-Z][A-Za-z .'&/-]*?)[,.]?\s*(?:[A-Z]{2,}\s+)?CANADA)\s*$"},
    {"state": "NE", "kind": "warehouse", "note": "PSC warehouse list", "route": "pdf",
     "url": "https://psc.nebraska.gov/grain", "discover": r"Grain[%20\s]*Warehouse[%20\s]*List[^\"']*\.pdf",
     # A DIFFERENT DOCUMENT ENTIRELY from the dealer list next to it, by the same
     # agency: "19 J. E. MEURET GRAIN CO., INC. BRUNSWICK ANTELOPE". Licence
     # first, no capacity, no state, county instead. Running the dealer's pattern
     # over it returned zero — which is the right failure, and the reason each
     # document gets its own line rather than one clever regex for all of them.
     "pattern": r"^(?P<licence>\d{1,5})\s+(?P<name>.+)\s+(?P<city>[A-Z][A-Z.'&-]*)"
                r"\s+(?P<county>[A-Z][A-Z.'&-]*)\s*$"},]

DUMP_CAP = 600_000     # bytes of each page kept as a fixture
DUMP_PAGES = 2         # first page and the one after it: enough to see the pager

PHONE = re.compile(r"\(?\d{3}\)?[\s.\-]?\d{3}[\s.\-]?\d{4}")


class Tables(HTMLParser):
    """Every <tr> in the document as a list of cell strings, plus enough of the
    raw shape to diagnose a page this parser has never seen."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows, self.headers = [], []
        self.per_table = []          # rows grouped by the table they came from
        self._row, self._cell, self._in = None, None, None
        self._depth = 0
        self.tables = 0

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self.tables += 1
            self._depth += 1
            self.per_table.append([])
        elif tag == "tr":
            self._row = []
        elif tag in ("td", "th"):
            self._cell, self._in = [], tag

    def handle_data(self, data):
        if self._cell is not None:
            self._cell.append(data)

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self._cell is not None:
            txt = re.sub(r"\s+", " ", "".join(self._cell)).strip()
            if self._row is not None:
                self._row.append(txt)
            if self._in == "th" and txt:
                self.headers.append(txt)
            self._cell, self._in = None, None
        elif tag == "tr" and self._row is not None:
            if any(c for c in self._row):
                self.rows.append(self._row)
                if self.per_table:
                    self.per_table[-1].append(self._row)
            self._row = None
        elif tag == "table":
            self._depth = max(0, self._depth - 1)


def label_split(text):
    # NOTE: callers must unescape first. This route strips tags with a regex
    # instead of going through HTMLParser, so nothing decodes the entities on
    # the way — "A &amp; K Feed & Grain" reached the output verbatim.
    """The one-page report was described as 'Name: X City Y Phone: Z County: W'
    rather than a clean table. If the table parse finds nothing, fall back to
    reading those labels out of the flat text -- same fields, different
    packaging, and no reason to lose a whole state to a layout choice."""
    out = []
    for m in re.finditer(
            # County is bounded by the NEXT record's "Name:" rather than left
            # greedy. Unbounded, it swallowed the following "Name" and with it
            # the marker the next match needed, so a two-record fixture parsed
            # as one and a three-hundred-record page would have parsed as one
            # too — a failure that looks like a thin registry, not a bug.
            r"Name:\s*(?P<name>.+?)\s*City:?\s*(?P<city>.+?)\s*Phone:?\s*(?P<phone>[\d()\-.\s]{7,}?)"
            r"\s*County:?\s*(?P<county>[A-Za-z .'\-]{2,30}?)(?=\s*Name:|\s*$)",
            text):
        out.append({"name": m.group("name").strip(), "city": m.group("city").strip(),
                    "phone": m.group("phone").strip(), "county": m.group("county").strip()})
    return out


LABELS = {"name": "name", "city": "city", "town": "city", "phone": "phone",
          "telephone": "phone", "county": "county", "address": "address",
          "zip": "zip", "state": "st", "capacity": "capacity"}


def pairs_route(groups):
    """The Iowa report is a TWO-COLUMN LABEL/VALUE TABLE — one <tr> per field.

        <tr><td>Name:</td>  <td>A & K Feed & Grain Co., Inc.</td></tr>
        <tr><td>City</td>   <td>Lime Springs</td></tr>
        <tr><td>Phone:</td> <td>563-566-2291</td></tr>
        <tr><td>County:</td><td>Howard</td></tr>

    Not one record per row, which is why the column detector found no phone
    column and kept nothing — and not flat prose either, which is what the
    labelled-text fallback pretends it is. That fallback works, and loses the
    LAST record on every page: it closes a record on the next "Name:", and the
    final one is followed by "Return to Grain Warehouse Bureau" instead. One
    record in 140 — small, permanent, and invisible.

    Reading the pairs is exact, and it goes through HTMLParser, so entities are
    already decoded and "A &amp; K Feed & Grain" cannot leak through the way it
    did on the regex route.
    """
    out = []
    for g in groups:
        two = [r for r in g if len(r) == 2]
        if len(two) < 8 or len(two) < len(g) * 0.5:
            continue
        cur = None
        for label, value in two:
            key = LABELS.get(re.sub(r"[^a-z]", "", (label or "").lower()))
            if not key:
                continue
            value = (value or "").strip()
            if key == "name":
                if cur and cur.get("phone"):
                    out.append(cur)
                cur = {"name": value} if value else None
            elif cur is not None and value:
                cur[key] = value
        if cur and cur.get("phone"):
            out.append(cur)
    return [r for r in out if r.get("name") and len(r["name"]) > 2]


def columns_of(headers, rows):
    """Map fields to column indexes by header text, and if there are no usable
    headers, infer from the data: the phone column is the one that looks like a
    phone in most rows, and Name / City / County sit around it."""
    idx = {}
    low = [h.lower() for h in headers]
    # EVERY FIELD A STATE OFFERS, NOT THE FOUR IOWA HAPPENS TO HAVE.
    # Missouri's header row reads Company Name, Manager Name, Address, City,
    # State, Zip, Phone, County, Warehouse License, Dealer Class, Capacity --
    # street addresses, ZIPs and STORAGE CAPACITY. Mapping only Iowa's four
    # threw all of that away on 288 records: addresses that would have been
    # street-precision pins instead of town centroids, and a capacity figure
    # that separates a country elevator from a feed mill far better than any
    # guess at its name.
    for want, keys in (("name", ("company name", "business name", "name", "business", "company", "firm")),
                       ("city", ("city", "town")),
                       ("county", ("county",)),
                       ("phone", ("phone", "telephone")),
                       ("address", ("address", "street")),
                       ("zip", ("zip", "postal")),
                       ("st", ("state",)),
                       ("capacity", ("capacity", "bushels")),
                       ("licence", ("license", "licence", "class"))):
        # Longest key first, so "company name" wins over "name" and a column
        # called "Manager Name" cannot be taken for the business.
        best = None
        for k in sorted(keys, key=len, reverse=True):
            for i, h in enumerate(low):
                if k in h and i not in idx.values():
                    best = i
                    break
            if best is not None:
                break
        if best is not None:
            idx[want] = best
    if "phone" not in idx and rows:
        # A THIRD OF ALL ROWS WAS THE WRONG BAR, and the Iowa directory report
        # proved it: nine nested layout tables, 566 rows between them, and the
        # real data confined to one of them. No single column had phones in a
        # third of everything, so no phone column was found, so nothing was
        # parsed — 8 records out of 300. Judge each table on its own and take
        # the column that is mostly phones WITHIN it.
        width = max(len(r) for r in rows)
        best, best_hits = None, 0
        for i in range(width):
            hits = sum(1 for r in rows if len(r) > i and PHONE.search(r[i] or ""))
            if hits > best_hits:
                best, best_hits = i, hits
        if best is not None and best_hits >= max(3, len(rows) // 4):
            idx["phone"] = best
    if "name" not in idx and rows:
        idx["name"] = 0
    # NO HEADERS AT ALL. Both Iowa lists print Name, City, County, Phone in that
    # order, so once the phone column is found the other two sit immediately
    # before it. Without this a header-less page kept the name and the phone and
    # silently dropped the CITY — and city is the only thing these records carry
    # that can be turned into a pin at all.
    if "phone" in idx and ("city" not in idx or "county" not in idx) and rows:
        # ORDER-INDEPENDENT, because the two Iowa sources do not agree on it.
        # The licensing lists print Name, City, County, Phone; the directory
        # report prints Name, City, Phone, County. Counting backwards from the
        # phone column got county right on one and city wrong on both. What is
        # stable is that whatever is left over, in order, is city then county.
        width = max(len(r) for r in rows)
        spare = [i for i in range(width) if i not in (idx.get("name"), idx.get("phone"))]
        if spare and "city" not in idx:
            idx["city"] = spare[0]
        if len(spare) > 1 and "county" not in idx:
            idx["county"] = spare[1]
    return idx


def fetch(url, timeout=45):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read().decode("utf-8", "replace")


PAGE_PARAMS = [
    ("%s?page=%%d" % "{u}", 1, 1),      # 1-indexed page number
    ("%s?page=%%d" % "{u}", 1, 0),      # 0-indexed page number
    ("%s?p=%%d" % "{u}", 1, 1),
    ("%s?pg=%%d" % "{u}", 1, 1),
    ("%s?start=%%d" % "{u}", 25, 25),   # row offset
    ("%s?offset=%%d" % "{u}", 25, 25),
    ("%s?limit=1000&offset=%%d" % "{u}", 25, 0),
    ("%s?PageNum=%%d" % "{u}", 1, 1),
    ("%s?pageNumber=%%d" % "{u}", 1, 1),
    ("%s?page_num=%%d" % "{u}", 1, 1),
    ("%s?paged=%%d" % "{u}", 1, 1),
    ("%s?from=%%d" % "{u}", 25, 0),
    ("%s?per_page=1000&page=%%d" % "{u}", 1, 1),
    ("%spage/%%d/" % "{u}", 1, 1),      # path segment, not a query
]


CSV_KEYS = {
    "name": ("company name", "business name", "licensee", "company", "name", "firm",
             "facility name", "dba", "legal name"),
    "city": ("city", "town", "city/town", "mailing city", "physical city"),
    "county": ("county",),
    "phone": ("phone", "telephone", "phone number", "business phone"),
    "address": ("address", "street", "street address", "mailing address",
                "physical address", "address 1", "address line 1"),
    "zip": ("zip", "zip code", "postal code", "zipcode"),
    "st": ("state", "st"),
    "capacity": ("capacity", "bushel capacity", "licensed capacity", "storage capacity"),
    "licence": ("license", "licence", "license number", "license type", "license no",
                "licence class", "type"),
    # THE FACILITY'S OWN NAME, WHERE A SOURCE GIVES ONE BESIDE THE COMPANY'S.
    # WCMD prints "ADM Processing Plant Elevator" under "Archer-Daniels-Midland
    # Company", and neither is the other's spelling: the parent is what matches
    # a board, the facility is what a farmer calls the yard. Keeping only one
    # throws away the join key or the local name.
    #
    # ONLY THE EXACT HEADER. "facility name" is deliberately absent: it belongs
    # to "name" already, and moving it here would silently rewrite Texas.
    "facility": ("warehouse name",),
}


def rows_to_records(header, rows, diag, columns=None):
    """Map an arbitrary column order onto our fields by header name.

    Longest match first, so "Manager Name" cannot win the name column from
    "Company Name" — that mistake threw away every Missouri street address on a
    288-record run.
    """
    idx, used = {}, set()
    lower = [re.sub(r"\s+", " ", (h or "").strip().lower()) for h in header]
    for field, names in CSV_KEYS.items():
        best, bestlen = None, -1
        for i, h in enumerate(lower):
            if i in used or not h:
                continue
            for n in names:
                # A TWO-LETTER SUBSTRING IS NOT EVIDENCE.
                #
                # "st" matched CONTACT_NAME_FIRST on Texas's export and filed
                # DONNA, KEVIN and VICKI as states — because "first" ends in
                # st. It would do the same to last, cost, district, status and
                # street. Measured 2026-09-04 on the sheet itself.
                #
                # A short key has to be the whole header or a whole word in it;
                # a long one may still match loosely, which is what lets
                # "Physical Address 1" answer for "address".
                if len(n) <= 3:
                    hit = (h == n or re.search(r"\b%s\b" % re.escape(n), h) is not None)
                else:
                    hit = (h == n or h.startswith(n) or n in h)
                if hit and len(n) > bestlen:
                    best, bestlen = i, len(n)
        if best is not None:
            idx[field] = best
            used.add(best)
    # A SOURCE MAY STATE ITS OWN MAPPING, and Texas has to.
    #
    # Its headers are UPPER_SNAKE, so "facility name" does not match
    # FACILITY_NAME and only the bare word "name" does -- which lands on
    # CLI_LEGAL_NAME purely because it is the earlier column. That is the right
    # answer (FACILITY_NAME reads "1 APEX GRAIN COMPANY LLC", numbered and
    # truncated, while CLI_LEGAL_NAME is the clean company name) and it is the
    # right answer BY ACCIDENT. A mapping that is correct by column order is a
    # mapping that changes when somebody reorders the export.
    if columns:
        lookup = {h: i for i, h in enumerate(lower)}
        for field, col in columns.items():
            key = re.sub(r"\s+", " ", str(col).strip().lower())
            if key in lookup:
                idx[field] = lookup[key]
            else:
                diag.setdefault("errors", []).append(
                    "this source names a %s column %r and the file has no such header"
                    % (field, col))
        diag["columnsStated"] = dict(columns)
    diag["columnMap"] = [{"rows": len(rows), "map": idx}]
    if "name" not in idx:
        diag.setdefault("errors", []).append("no name column in %s" % lower[:12])
        return []
    out = []
    for r in rows:
        rec = {k: (r[i].strip() if len(r) > i and r[i] else "") for k, i in idx.items()}
        # NOT THE SECOND "Mailing Address". Ohio's export repeats that header —
        # street on one, "TOWN ST 12345" on the other — and reading the second as
        # the facility's town looked like the fix for sixty-two Ohio elevators
        # with no pin. It is the CORPORATE address. Bartlett's Columbus Grove
        # elevator would have been placed in Overland Park, Kansas, and Mennel's
        # Fostoria mill in Decatur, Illinois. Measured before shipping, on the
        # committed file; it never left this machine.
        # ONE CELL, THREE FIELDS. Wisconsin's DATCP export heads a column
        # "City, State & Zip Code" and fills it "Independence, WI 54747" — the
        # town, the state and the ZIP that every other source gives separately,
        # and that geocoding needs separately. Splitting it here rather than in
        # a Wisconsin-shaped reader means any state that packs the same three
        # into one column gets the same treatment.
        #
        # ONLY WHERE THE PARTS ARE MISSING. A source that gives a real state
        # column keeps it: this fills the gaps a combined cell leaves and never
        # overwrites a field the file stated on its own.
        rec = split_city_state_zip(rec)
        nm = rec.get("name") or ""
        if len(nm) > 2 and nm.lower() not in CSV_KEYS["name"]:
            out.append(rec)
    return out


# "Independence, WI 54747" / "Adell, WI 53001" / "Sioux Falls, SD 57104-1234"
# — and "La Farge, WI54639", which is the same thing with the space missing and
# is a real row in Wisconsin's own export. The ZIP is anchored to the end and
# the state to the two capitals before it, so a town with a comma in it cannot
# eat the state, and the space between them is optional.
CITY_ST_ZIP = re.compile(
    r"^(?P<city>.+?)[,\s]+(?P<st>[A-Z]{2})\s*(?P<zip>\d{5}(?:-\d{4})?)\s*$")

# THE TWO LETTERS MUST BE A STATE. With the space made optional, "…AB12345"
# would otherwise split as happily as "…WI54639". Wisconsin's export carries
# "Montreal, Quebec H2Y 2G3" and "Saskatoon, SK" — neither is a US state, and
# neither should be forced into one.
US_STATES = frozenset(
    ("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN "
     "MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA "
     "WV WI WY PR VI GU AS MP").split())


def split_city_state_zip(rec):
    city = (rec.get("city") or "").strip()
    if not city:
        return rec
    m = CITY_ST_ZIP.match(city)
    if not m or m.group("st") not in US_STATES:
        return rec
    out = dict(rec)
    out["city"] = m.group("city").strip().rstrip(",")
    # Never overwrite what the file said in a column of its own.
    if not (rec.get("st") or "").strip():
        out["st"] = m.group("st")
    if not (rec.get("zip") or "").strip():
        out["zip"] = m.group("zip")
    return out


def read_csv(body, diag, columns=None):
    """A state that publishes a CSV has done the hard part. Ohio does."""
    import csv as _csv
    import io
    try:
        dialect = _csv.Sniffer().sniff(body[:4096], delimiters=",;\t|")
    except Exception:
        dialect = _csv.excel
    rows = [r for r in _csv.reader(io.StringIO(body), dialect) if any(c.strip() for c in r)]
    if not rows:
        return []
    # THE HEADER IS NOT ALWAYS THE FIRST ROW. Ohio's export opens with a row of
    # `s,s,s,s,s,s` before the real one — so the column mapper was handed six
    # columns all called "s", recognised none of them, and dropped 336 rows.
    # Take the first row in the first ten that actually reads like field names.
    known = {n for names in CSV_KEYS.values() for n in names}
    def score(r):
        return sum(1 for c in r
                   if any(k == c.strip().lower() or k in c.strip().lower() for k in known))
    head = max(range(min(10, len(rows))), key=lambda i: (score(rows[i]), -i))
    if score(rows[head]) < 2:
        head = 0
    diag["headerRow"] = head
    # A ROLL THAT ONLY A PERSON CAN REFRESH MUST SAY HOW OLD IT IS.
    # WCMD stamps its export with the day it was drawn, in three columns, on
    # every row. Read back rather than trusted to a filename or a comment, and
    # printed by the run, because a national list with no fetch URL cannot go
    # stale loudly on its own.
    hdr = [re.sub(r"\s+", " ", (c or "").strip().lower()) for c in rows[head]]
    part, spread = {}, {}
    for i, h in enumerate(hdr):
        for want in ("year", "month", "day"):
            if h.startswith(want) and "ingest" in h:
                vals = sorted({r[i].strip() for r in rows[head + 1:]
                               if len(r) > i and r[i].strip()})
                if len(vals) == 1:
                    part[want] = vals[0]
                elif vals:
                    # AND IT MUST NOT FAIL OPEN. Written first as "record the
                    # date only when all three columns agree", which on an
                    # export drawn across two days would have recorded no date
                    # at all — no key, no warning, and the one staleness signal
                    # a hand-pulled roll has, gone in exactly the case where
                    # the file is odd. The spread is reported instead.
                    spread[want] = vals[:6]
    if len(part) == 3:
        diag["ingested"] = "%s %s %s" % (part["day"], part["month"], part["year"])
    if spread:
        diag["ingestSpans"] = spread
        diag.setdefault("errors", []).append(
            "the export does not carry one ingest date: %s" % spread)
    diag["csvColumns"] = rows[head][:14]
    diag["rowsSeen"] = len(rows) - head - 1
    return rows_to_records(rows[head], rows[head + 1:], diag, columns)


def read_xls(raw, diag, columns=None):
    """A legacy .xls, which is what Texas publishes, into the same rows the CSV
    route hands to rows_to_records().

    TEXAS HIDES ITS LIST ONE CLICK DOWN AND THEN SERVES IT AS A SPREADSHEET.
    The programme page at texasagriculture.gov is a page of FORMS -- the
    survey's own row count called its 36 <tr> a table and was wrong. The list
    is behind "Click here for a list of grain warehouses licensed by TDA":

        /Portals/0/Reports/PIR/grain_warehouse.xls?ver=8h5xCiF7GXX...

    READ 2026-09-04 from the copy the survey kept: ONE sheet, 139 data rows,
    fourteen columns. Texas carries 8 rows in this repository's directory
    today.

        ACCT_NUM  EXPIRE_DT  CLI_NUM  CLI_LEGAL_NAME  CLI_DBA
        CONTACT_NAME_*  ATTN_NAME  FACILITY_NAME  COUNTY_NAME

    NO CITY AND NO STREET ADDRESS. County only, which the directory already
    models -- 71 rows sit at county precision. A Texas record is an operator,
    a facility and a county, and it must not pretend to be more than that.

    Nothing is parsed here that the CSV route does not already parse: this
    turns a sheet into a header and rows and hands them straight over, so the
    column mapping, the header-row detection and every guard downstream are
    the same code Ohio goes through."""
    try:
        import xlrd
    except ImportError:
        diag.setdefault("errors", []).append(
            "this source needs xlrd (pip install xlrd) to read a legacy .xls")
        return [], ""
    try:
        book = xlrd.open_workbook(file_contents=raw)
    except Exception as ex:
        diag.setdefault("errors", []).append("xlrd: %s: %s" % (type(ex).__name__, str(ex)[:110]))
        return [], ""
    sheet = book.sheet_by_index(0)
    diag["sheet"] = {"name": sheet.name, "rows": sheet.nrows, "cols": sheet.ncols,
                     "of": book.nsheets}
    if sheet.nrows < 2:
        diag.setdefault("errors", []).append("the sheet has %d row(s)" % sheet.nrows)
        return [], ""
    grid = [[("" if sheet.cell_value(r, c) is None else str(sheet.cell_value(r, c))).strip()
             for c in range(sheet.ncols)] for r in range(sheet.nrows)]
    diag["xlsColumns"] = grid[0][:14]
    diag["rowsSeen"] = len(grid) - 1
    recs = rows_to_records(grid[0], grid[1:], diag, columns)
    # The text kept beside the run, so the next person reads the sheet and not
    # a description of it.
    text = "\n".join(",".join(('"%s"' % c.replace('"', '""')) for c in row) for row in grid)
    return recs, text


def xlsx_grid(raw):
    """The first worksheet of an .xlsx as a list of rows of strings.

    An .xlsx is a zip of XML parts, so the standard library reads it: the
    workbook names its sheets in order, the workbook's relationships say which
    part each one is, and text cells point into one shared-strings table. No
    third-party reader is added for one state's list. Raises on a file that is
    not a workbook; the caller turns that into a diagnostic."""
    import io
    import posixpath
    import zipfile
    import xml.etree.ElementTree as ET
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
          "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
          "p": "http://schemas.openxmlformats.org/package/2006/relationships"}
    z = zipfile.ZipFile(io.BytesIO(raw))
    names = set(z.namelist())
    book = ET.fromstring(z.read("xl/workbook.xml"))
    first = book.find("m:sheets/m:sheet", ns)
    if first is None:
        raise ValueError("the workbook names no sheet")
    rid = first.get("{%s}id" % ns["r"])
    target = None
    if "xl/_rels/workbook.xml.rels" in names:
        for rel in ET.fromstring(z.read("xl/_rels/workbook.xml.rels")).findall("p:Relationship", ns):
            if rel.get("Id") == rid:
                target = rel.get("Target")
    if not target:
        raise ValueError("the workbook does not say where its first sheet is")
    part = target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join("xl", target))
    shared = []
    if "xl/sharedStrings.xml" in names:
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", ns):
            shared.append("".join(t.text or "" for t in si.iter("{%s}t" % ns["m"])))
    def col(ref):
        n = 0
        for ch in re.match(r"[A-Z]+", ref).group(0):
            n = n * 26 + (ord(ch) - 64)
        return n - 1
    grid = []
    for row in ET.fromstring(z.read(part)).iter("{%s}row" % ns["m"]):
        cells = {}
        for i, c in enumerate(row.findall("m:c", ns)):
            ref, kind = c.get("r"), c.get("t")
            v = c.find("m:v", ns)
            if kind == "inlineStr":
                val = "".join(t.text or "" for t in c.iter("{%s}t" % ns["m"]))
            elif v is None or v.text is None:
                val = ""
            elif kind == "s":
                val = shared[int(v.text)]
            elif kind == "b":
                val = "TRUE" if v.text == "1" else "FALSE"
            elif kind in ("str", "e"):
                val = v.text
            else:
                val = v.text
                # a whole number stored as 72401.0 is still the ZIP 72401
                if re.fullmatch(r"-?\d+\.0+", val):
                    val = val.split(".")[0]
            cells[col(ref) if ref else i] = val.strip()
        if cells:
            grid.append([cells.get(k, "") for k in range(max(cells) + 1)])
    return grid


def read_xlsx(raw, diag, columns=None):
    """An .xlsx, which is what Arkansas publishes since Dec 5, 2026, into the
    rows the CSV route reads. The sheet is turned into CSV text and handed to
    read_csv(), so the header-row search (a title row above the header is
    common in a workbook), the column mapping and every guard after it are the
    code Ohio and Texas already go through. Returns (records, text)."""
    import csv as _csv
    import io
    try:
        grid = xlsx_grid(raw)
    except Exception as ex:
        diag.setdefault("errors", []).append("xlsx: %s: %s" % (type(ex).__name__, str(ex)[:110]))
        return [], ""
    grid = [r for r in grid if any(c for c in r)]
    diag["sheet"] = {"rows": len(grid), "cols": max((len(r) for r in grid), default=0)}
    if len(grid) < 2:
        diag.setdefault("errors", []).append("the sheet has %d row(s)" % len(grid))
        return [], ""
    buf = io.StringIO()
    _csv.writer(buf, lineterminator="\n").writerows(grid)
    text = buf.getvalue()
    recs = read_csv(text, diag, columns)
    # ARKANSAS COUNTS ITS OWN LIST above the header: "Fiscal year 2027 |
    # Current count: 32 | Generated: 2026-12-04 15:29 UTC". A parse short of
    # that is said, every run, as the PDF route says it.
    told = XLSX_COUNT.search("\n".join(" ".join(r) for r in grid[:diag.get("headerRow", 0) + 1]))
    if told:
        diag["statedTotal"] = {"total": int(told.group(1))}
        if len(recs) < int(told.group(1)):
            diag["INCOMPLETE"] = ("the workbook says %s and this parse found %d" % (told.group(1), len(recs)))
    return recs, text


XLSX_COUNT = re.compile(r"\bcurrent count:\s*(\d{1,5})\b", re.I)


def pdf_text(raw, diag):
    """Text out of a PDF, or None with the reason recorded.

    pypdf is a pure-python wheel and installs anywhere; if it is missing the
    run degrades to "this source needs pypdf" rather than failing the state.
    """
    try:
        import io
        from pypdf import PdfReader
    except Exception as ex:
        diag.setdefault("errors", []).append("pdf: pypdf unavailable (%s)" % type(ex).__name__)
        return None
    try:
        r = PdfReader(io.BytesIO(raw))
        diag["pdfPages"] = len(r.pages)
        return "\n".join((p.extract_text() or "") for p in r.pages)
    except Exception as ex:
        diag.setdefault("errors", []).append("pdf: %s" % type(ex).__name__)
        return None


def _pdf_rec(m, citystrip=None):
    """One match of a document's record pattern -> a record: its named groups,
    the line number, class and status dropped, a foreign town kept as the town
    and the facility number taken off the town."""
    rec = {k: (v or "").strip() for k, v in m.groupdict().items() if v}
    rec.pop("no", None); rec.pop("cls", None); rec.pop("status", None)
    # A LICENSEE THE STATE LISTS OUTSIDE THE UNITED STATES.
    # A pattern may capture that town as `fcity` — a branch that
    # matched a foreign location and so set no `st`. It becomes the
    # city, and the missing state is the truth about the record, not a
    # gap to fill: this file already carries 31 businesses a state
    # licenses and its own list places somewhere else.
    if "fcity" in rec and not rec.get("city"):
        rec["city"] = rec.pop("fcity")
    rec.pop("fcity", None)
    # AND A TWO-LETTER CODE THAT IS NOT A US STATE IS NOT A STATE.
    #
    # Nebraska and South Dakota both license C.B. Constantini Ltd of
    # Vancouver, and the committed run filed it three times over:
    #
    #     "BC"  C.B. CONSTANTINI LTD            VANCOUVER
    #     "ON"  SURESOURCE COMMODITIES LLC      PETROLIA
    #     "CN"  C.B. CONSTANTINI LTD BVANCOUVER,  city "C"
    #
    # The first two are real businesses in the wrong column: the
    # US branch matched "VANCOUVER, BC" and swallowed the trailing
    # CANADA as the optional word after a state code. The third is
    # South Dakota's glued permit letter making a company called
    # "...BVANCOUVER," in a town called "C" — an invented town, which
    # is the one thing this file must never produce.
    #
    # Anchoring one state's regex on CANADA fixes one document. The
    # rule belongs here: US_STATES is the list of things that ARE
    # states, and a code outside it means the location is foreign, so
    # the record keeps its town, loses its state, and joins the
    # businesses a state licenses and places somewhere else. Nothing
    # is invented to fill the gap.
    if rec.get("st") and rec["st"] not in US_STATES:
        rec["outOfCountry"] = rec.pop("st")
    # Agtegra's locations carry a facility number — "ALPENA-098",
    # "ANDOVER-064". The town is the part a gazetteer has heard of.
    if citystrip and rec.get("city"):
        rec["city"] = re.sub(citystrip, "", rec["city"]).strip()
    return rec


def pdf_records(text, diag, pattern=None, cont=None, citystrip=None, carry=None, state=None):
    """With a pattern, read the document's own shape; without one, fall back to
    lines carrying a phone.

    THE PATTERN BELONGS TO THE DOCUMENT, NOT TO THIS FUNCTION. Three states,
    three completely different line shapes:

        NE  ADVANCED SUNFLOWER, LLC 3070 35,000 HURON, SD
        SD  ADVANCED SUNFLOWER LLC BHURON A+VCS        <- permit letter GLUED on
        IN  1 Berne Hi-Way Hatchery, Inc. Berne Adams Active

    Each is written against the text the run committed and measured against it
    before it ships. The name is GREEDY in all three: non-greedy found the "S"
    of SUNFLOWER as South Dakota's permit letter and read the company as
    "ADVANCED", and it split "Berne Hi-Way Hatchery, Inc." into a name and a
    city called "Inc. Berne".
    """
    lines = [re.sub(r"\s+", " ", l.strip()) for l in (text or "").splitlines() if l.strip()]
    # A RECORD THAT WRAPS ONTO A SECOND LINE IS STILL ONE RECORD.
    # South Dakota's PDF wraps long licensee names, so the document holds
    #     FREDERICK FARMERS ELEVATOR
    #     BHARROLD A+VCS
    # — a name with no location, and a location with no name. Matched one line at
    # a time that produced garbage that LOOKED like data: a company called
    # "FREDERICK" in a town called "ARMERS". Thirty-one of South Dakota's
    # records were shapes like that, and a wrong town is worse than a missing
    # one because it puts a pin somewhere real.
    #
    # AND A LINE THAT IS ALREADY A RECORD IS NEVER A CONTINUATION.
    # The fragment "BHARROLD A+VCS" and the record "BS GRAIN, LLC BGETTYSBURG B"
    # have the same shape, because plenty of companies begin with B, F, S or W.
    # Joining on shape alone glued 63 of South Dakota's own records onto the
    # line above them, and since the join is sequential a run of them collapsed
    # into one: the worst was 296 characters, named eight businesses across four
    # states, and carried a single town in Indiana into the geocoder. The record
    # pattern is the only thing in this file that can tell them apart, so it
    # decides. A genuine wrap has no company name and cannot match it.
    if cont:
        rxc, joined = re.compile(cont), []
        rxr = re.compile(pattern) if pattern else None
        for l in lines:
            if rxc.match(l) and joined and not (rxr and rxr.match(l)):
                joined[-1] += " " + l
            else:
                joined.append(l)
        diag["pdfLinesJoined"] = len(lines) - len(joined)
        lines = joined
    diag["pdfLines"] = len(lines)
    if pattern:
        rx = re.compile(pattern)
        # A DOCUMENT THAT NAMES THE COMPANY ONCE AND THE PLACES UNDER IT.
        #
        # Washington's licence book is the first source that is not one record
        # per line. It is a block per company, and the locations are the point:
        #
        #     *Almota Elevator Company, Inc. 509/397-3456 185A Port Almota/Whitman 2,703,000
        #     Dan Hart, Mgr. 509/397-3459 (Fax)           185B Union Center/Whitman  426,000
        #     P.O. Box 617                                185C Mockonema/Whitman     457,000
        #     Colfax, WA 99111
        #
        # Three elevators, and the company's name appears on the first line
        # only. The other two lines carry a manager and a PO box, so reading
        # each line on its own gives an elevator run by "Dan Hart, Mgr." in
        # Union Center — a real town filed under a person.
        #
        # `carry` names the line that starts a block; `pattern` names a
        # location. A line can be both, and the first line of every block is.
        # The marker is the DOCUMENT'S OWN: its key page says "* =
        # Warehouse/Dealer License", and every company header carries it while
        # no manager or address line does. Matching on "has a phone" instead
        # picked up the Fax line under it and 10 records came out named after a
        # PO box.
        #
        # A location before any header is dropped rather than guessed at.
        rxcarry = re.compile(carry) if carry else None
        carried = None
        out = []
        for l in lines:
            if rxcarry:
                mc = rxcarry.match(l)
                if mc:
                    carried = re.sub(r"\s+", " ", mc.group("name")).strip().rstrip(",")
            # THE TOTALS LINE IS NOT A BUSINESS. Nebraska's own
            # "TOTAL LICENSED GRAIN WAREHOUSES 44" — the line the completeness
            # check reads — matched the record pattern and came out as a company
            # called "TOTAL" in a town called "GRAIN".
            if stated_total(l):
                continue
            m = rx.match(l)
            if not m:
                continue
            rec = _pdf_rec(m, citystrip)
            if rxcarry:
                if not carried:
                    continue          # a location above its own company header
                rec["name"] = carried
            # THE SPLIT BETWEEN NAME AND TOWN, CHECKED AGAINST REAL PLACES.
            # The name is greedy, so it runs up to the LAST place the town could
            # start. South Dakota glues a permit letter onto the town and that
            # letter is B, F, S or W, so any town with a later word starting
            # with one of them was cut there:
            #     POET GRAIN, LLC BBIG STONE CITY A+VCS
            #       -> "POET GRAIN, LLC BBIG" in "TONE CITY"
            # and Indiana's two-word towns and counties lost their first word to
            # the name: "Ag Plus, Inc. Columbia" in "City", county Whitley.
            # When the town read that way is no place in its state, every other
            # split of the same line is tried and the first, longest name
            # first, whose town is a real place there is kept. The place list
            # is the ZIP table the geocoder already uses; a line with no split
            # that names a known place keeps the greedy reading, unchanged.
            fixed = False
            if state and not rxcarry and not _split_is_placed(rec, state):
                alt = _resolve_split(pattern, l, citystrip, state)
                if alt is not None:
                    rec, fixed = alt, True
            # NOT WHEN THE NAME CAME FROM ANOTHER LINE. _two_word_city guesses
            # that the last word of the company name might be the first word of
            # the town, and that guess is only meaningful where the two ran
            # together on ONE line with nothing between them. Under `carry` the
            # name is from a header line and the town is delimited by the
            # document's own "/" — so it fired on "United Grain Corporation of
            # Oregon" + "Vancouver" and offered a town called "Oregon Vancouver".
            if not rxcarry and not fixed:
                _two_word_city(rec)
                # Idaho and Nebraska print a one-word town slot, so a two-word
                # town can only come back through the alternative reading. When
                # the town as read is no place in its state and the alternative
                # is one, the alternative is the record ("Twin" + "Falls" ->
                # Twin Falls, ID; "Guide" + "Rock" -> Guide Rock, NE).
                if (state and rec.get("cityAlt") and not _split_is_placed(rec, state)
                        and _split_is_placed(dict(rec, city=rec["cityAlt"]), state, prefix=False)):
                    rec["name"], rec["city"] = rec.pop("nameAlt"), rec.pop("cityAlt")
                    fixed = True
            if fixed:
                diag["pdfSplitsFixed"] = diag.get("pdfSplitsFixed", 0) + 1
            if len(rec.get("name", "")) > 2:
                out.append(rec)
        diag["pdfLinesMatched"] = len(out)
        return out
    return _pdf_phone_lines(text, diag)


# Every US state a grain registry names, for the run-together test below.
_STATE_RX = re.compile(r"\b(A[LKZR]|C[AOT]|D[EC]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]"
                       r"|N[CDEHJMVY]|O[HKR]|P[AR]|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\b,?")
_NAME_MAX = 90


def _run_together(name):
    """True when a record is several licensees the PDF ran onto one line.

    Two independent signs, either is enough: a name longer than any real one,
    or a name that mentions two states — which happens when the next row's
    "CITY, ST" got glued to this row's name.
    """
    n = (name or "").strip()
    return len(n) > _NAME_MAX or len(_STATE_RX.findall(n)) >= 2


# Words a company name genuinely ends in. Anything else at the end of a name,
# sitting immediately before a one-word city, is more likely the first half of a
# two-word town.
NAME_TAILS = {"INC", "INC.", "LLC", "L.L.C.", "LC", "CO", "CO.", "COMPANY", "CORP",
              "CORP.", "COOP", "CO-OP", "COOPERATIVE", "NON-STOCK", "NONSTOCK",
              "LP", "L.P.", "LTD", "LTD.", "PARTNERSHIP", "ASSOCIATION", "FARMS",
              "GRAIN", "MILLING", "ELEVATOR", "SEED", "FEED", "ENERGY", "AG"}


def _two_word_city(rec):
    """Nebraska's warehouse list is NAME CITY COUNTY with nothing between them,
    so a two-word town is split by whitespace alone and its first word is read
    as the end of the company name:

        ELYS INCORPORATED GUIDE   ROCK    WEBSTER     -> Guide Rock
        ...COOPERATIVE, NON-STOCK BATTLE  CREEK       -> Battle Creek
        RICHARDSON MILLING INC. SO SIOUX  CITY        -> South Sioux City

    Three of forty-four. Nothing here KNOWS which is right — a fixed list of
    Nebraska towns would be inventing data — so both readings are carried and
    the geocoder decides on evidence: "ROCK, NE" does not resolve and "GUIDE
    ROCK, NE" does. Guessing here would put a pin in the wrong county; carrying
    the alternative costs one field.
    """
    name, city = rec.get("name", ""), rec.get("city", "")
    if not name or not city or " " in city:
        return
    tail = name.rsplit(" ", 1)[-1]
    if len(tail) < 2 or tail.upper() in NAME_TAILS or not tail[0].isalpha():
        return
    rec["cityAlt"] = tail + " " + city
    rec["nameAlt"] = name[: -len(tail)].strip()


# THE PLACES A TOWN IS CHECKED AGAINST: the ZIP table (geocodes/zip-towns.json,
# the `zipcodes` package's primary city per ZIP, the table the geocoder and
# merge_bids.mjs already read) and, for a county column, the Census county
# outlines in vendor/census-counties/. A town missing from them is not wrong;
# it only means no split of that line is changed on its account.
_PLACES = None


def _place_key(s):
    s = re.sub(r"\s+county$", "", (s or "").strip(), flags=re.I).upper().replace(".", " ")
    s = re.sub(r"\bST\b", "SAINT", s)
    s = re.sub(r"\bMT\b", "MOUNT", s)
    s = re.sub(r"\bFT\b", "FORT", s)
    return re.sub(r"[^A-Z]", "", s)


def _places():
    global _PLACES
    if _PLACES is None:
        towns, counties = {}, {}
        try:
            zips = json.loads((ROOT / "geocodes" / "zip-towns.json").read_text("utf-8"))["zips"]
            for city, st in zips.values():
                towns.setdefault(st, set()).add(_place_key(city))
        except (OSError, ValueError, KeyError, TypeError):
            towns = {}
        try:
            geo = json.loads((ROOT / "vendor" / "census-counties" / "counties.geo.json").read_text("utf-8"))
            for ft in geo.get("features") or []:
                pr = ft.get("properties") or {}
                if pr.get("st") and pr.get("name"):
                    counties.setdefault(pr["st"], set()).add(_place_key(pr["name"]))
        except (OSError, ValueError, AttributeError):
            counties = {}
        _PLACES = (towns, counties)
    return _PLACES


def _split_is_placed(rec, state, prefix=True):
    """True when the record's town is a place in its state (with `prefix`, when
    its first words are: "HARROLD WEST" and "HECLA CORN" are sites at a town),
    and its county, when it has one, is a county of that state. A foreign
    record, a record with no town and a state the tables do not cover are taken
    as read: there is nothing to check them against."""
    if rec.get("outOfCountry") or not rec.get("city"):
        return True
    st = rec.get("st") or state
    towns, counties = _places()
    have = towns.get(st)
    if not have:
        return True
    if rec.get("county") and counties.get(st) and _place_key(rec["county"]) not in counties[st]:
        return False
    words = rec["city"].replace("-", " ").split()
    spans = range(1, len(words) + 1) if prefix else [len(words)]
    return any(_place_key(" ".join(words[:k])) in have for k in spans)


@functools.lru_cache(maxsize=4096)
def _split_rx(pattern, n, lazy):
    p = pattern.replace("(?P<name>.+)", "(?P<name>.{%d})" % n, 1)
    if lazy:
        p = re.sub(r"\)\?(?![?:=!<P])", ")??", p)
    return re.compile(p)


def _resolve_split(pattern, line, citystrip, state):
    """Every other reading of the line: the name cut at each length, longest
    first, with the optional town and county words taken greedily and then
    lazily. The first reading whose whole town is a place in its state (and
    county a county of it) wins; failing that, the first whose town starts with
    one. None when no reading names a place, and the greedy reading stands."""
    if "(?P<name>.+)" not in (pattern or ""):
        return None
    prefixed = None
    for n in range(len(line) - 1, 2, -1):
        for lazy in (False, True):
            m = _split_rx(pattern, n, lazy).match(line)
            if not m:
                continue
            rec = _pdf_rec(m, citystrip)
            if len(rec.get("name", "")) <= 2:
                continue
            if _split_is_placed(rec, state, prefix=False):
                return rec
            if prefixed is None and _split_is_placed(rec, state):
                prefixed = rec
    return prefixed


def _pdf_phone_lines(text, diag):
    """One record per line that carries a phone, which is the only field these
    documents reliably share. THE FIELD MAPPING IS NOT GUESSED HERE — the text
    is dumped alongside the run (debug/registries/*.txt) so the next pass writes
    it against the real document. Ten states publish this way; getting it right
    once is worth more than getting it approximately right eight times."""
    out = []
    for line in (text or "").splitlines():
        line = re.sub(r"\s{2,}", "  ", line.strip())
        if not line or not PHONE.search(line):
            continue
        m = PHONE.search(line)
        before, after = line[:m.start()].strip(" ,-"), line[m.end():].strip(" ,-")
        # "Name  City ST  Zip" is the usual left-hand shape.
        st = re.search(r"\b([A-Z]{2})\b[\s,]*(\d{5})?\s*$", before)
        rec = {"name": before, "phone": m.group(0)}
        if st:
            rec["st"] = st.group(1)
            if st.group(2):
                rec["zip"] = st.group(2)
            rec["name"] = before[:st.start()].strip(" ,-")
        parts = re.split(r"\s{2,}", rec["name"])
        if len(parts) >= 2:
            rec["name"], rec["city"] = parts[0].strip(), parts[-1].strip()
        if after and len(after) < 40:
            rec["county"] = after
        if len(rec["name"]) > 2:
            out.append(rec)
    diag["pdfLinesWithPhone"] = len(out)
    return out


def discover_pdf(page_url, pattern, timeout, diag):
    """Nebraska puts the refresh date in the filename, so the URL changes every
    time the list is republished. Hard-coding it is a scraper with an expiry
    date. Find the link on the programme page instead."""
    try:
        _, body = fetch(page_url, timeout)
    except Exception as ex:
        diag.setdefault("errors", []).append("discover: %s" % type(ex).__name__)
        return None
    hits = re.findall(r'href="([^"]+)"', body)
    rx = re.compile(pattern, re.I)
    for h in hits:
        if rx.search(h):
            u = urllib.parse.urljoin(page_url, unescape(h))
            diag["discovered"] = u
            return u
    diag.setdefault("errors", []).append("discover: nothing on %s matched %s" % (page_url, pattern))
    return None


def mark_incomplete_if_empty(recs, diag):
    """KEPT NOTHING IS INCOMPLETE.

    A source that fetched nothing at all — no rows, an error, kept 0 — used to
    sail past the INCOMPLETE list, which was only ever set when a document
    published its own total and the parse fell short of it. So
    data/registries.json shipped "incompleteSources": [] while Wisconsin
    contributed zero records, on both runs of 2026-09-06.

    Applied once, to every source, rather than inside each route — a timeout, a
    403, a shape that changed and a document that emptied are four different
    causes and one symptom, and a branch that has to remember is a branch that
    will not.

    A NAMED FUNCTION AND NOT AN `if` INSIDE main(), so a test can call the
    shipped code. The first version of test/registry-zero-kept.test.py
    reimplemented this rule to test it, and deleting the real one left the test
    green — a guard reading its own copy, which is the failure this repository
    keeps a skill about."""
    if recs or diag.get("INCOMPLETE"):
        return diag
    why = "; ".join(diag.get("errors") or []) or "no error was raised and no record came back"
    diag["INCOMPLETE"] = "kept 0 records: %s" % why
    return diag


def fetch_file(src, timeout, diag, dump):
    """A CSV or a PDF: one request, no pagination, and the RAW TEXT IS KEPT.

    Ten of the twenty-two states checked publish a PDF and one publishes a CSV.
    Neither can be parsed well from a guess about its layout, and none of these
    hosts is reachable from the machine this parser is written on — the same
    trap that cost four blind runs on Iowa. So the extracted text is committed
    next to the run and the field mapping is written against the document."""
    url = src["url"]
    # A COMMITTED DOCUMENT IS NOT A FALLBACK — see the WCMD row in SOURCES.
    #
    # `snapshot` means "the live fetch failed and this is the copy we kept", and
    # it marks the run INCOMPLETE for exactly that reason. `file` means the
    # document has no fetchable URL at all: USDA's WCMD export comes out of a
    # Tableau session download that no runner can drive. Marking that INCOMPLETE
    # every single run would make the word meaningless on the sources where it
    # is a real alarm.
    #
    # What IS reported is the age of the roll: the file states its own ingest
    # date and read_csv puts it in the diagnostic, so a stale national list is
    # visible rather than assumed. `url` stays the dashboard the file came off,
    # because a provenance nobody can follow is not a provenance.
    local = src.get("file")
    if local:
        path = ROOT / local
        if not path.exists():
            diag.setdefault("errors", []).append("the committed file %s is missing" % local)
            return []
        raw = path.read_bytes()
        diag["committedFile"] = {"path": local, "bytes": len(raw)}
        diag["pages"] = [{"url": url, "status": None, "bytes": len(raw)}]
        text = raw.decode("utf-8-sig", "replace")
        recs = read_csv(text, diag, src.get("columns"))
        recs = require_us_state(recs, diag)
        if src.get("units") == "functional":
            recs = roll_up_units(recs, diag)
        return licence_from_row(recs, src, diag)
    if src.get("discover"):
        url = discover_pdf(url, src["discover"], timeout, diag) or ""
        if not url:
            return []
    # ONE SLOWER SECOND ASK, AND ONLY FOR A TIMEOUT. Wisconsin publishes its
    # 210 licensees as a 3 MB .xls and answered in more than 45 seconds:
    # "URLError: <urlopen error timed out>", kept 0. The document was fine and
    # the reader was fine; the machine gave up. A 403 or a 404 is an answer and
    # is not retried — only silence is, once, at three times the patience.
    raw = status = None
    for attempt, mult in ((1, 1), (2, 3)):
        try:
            # A SOURCE MAY NAME ITS OWN AGENT, and only an honest one (B16):
            # Arkansas's row sends "AGSIST/1.0 (+https://agsist.com)".
            req = urllib.request.Request(url, headers={"User-Agent": src.get("ua") or UA})
            with urllib.request.urlopen(req, timeout=timeout * mult) as r:
                raw, status = r.read(), r.status
            if attempt > 1:
                diag["slowRetry"] = "answered on the second attempt, at %ds" % (timeout * mult)
            break
        except Exception as ex:
            msg = "%s: %s" % (type(ex).__name__, str(ex)[:120])
            timed_out = "timed out" in msg or "timeout" in msg.lower()
            if attempt == 1 and timed_out:
                continue
            diag.setdefault("errors", []).append(msg)
            break
    if raw is None:
        # THE STATE'S SERVER IS NOT THE ONLY COPY — 2026-09-07.
        #
        # Wisconsin's .xls answered on 2026-09-05 and timed out on both runs of
        # 2026-09-06, twice each, at 45 seconds and then at 135. The document
        # was fine and the reader was fine; datcp.wi.gov was slow, and 210
        # licensed Wisconsin grain dealers and warehouse keepers — the only
        # roster in the country that gives a STREET ADDRESS — fell off the map
        # for it.
        #
        # A licence roster is not a price. It changes when a state reissues
        # licences, which is annual, and Wisconsin's own sheet is NAMED with the
        # date it was drawn: its tab reads "as of May 4, 2026". So a committed
        # copy is a real answer to a slow server, on two conditions that are
        # enforced rather than hoped for:
        #
        #   - the record says where it came from. Every row gets `via:
        #     "snapshot"` and the run prints it, so a stale roster can never be
        #     mistaken for a live read.
        #   - the source stays INCOMPLETE, so it appears in the summary and in
        #     counts.incompleteSources every single run until the live fetch
        #     works again. A fallback that makes a run look green is worse than
        #     the failure.
        snap = src.get("snapshot")
        path = (ROOT / snap) if snap else None
        if not path or not path.exists():
            return []
        raw = path.read_bytes()
        diag["usedSnapshot"] = {"path": snap, "bytes": len(raw)}
        diag["INCOMPLETE"] = ("the live fetch failed (%s) and this run read the committed "
                              "snapshot %s instead" % ("; ".join(diag.get("errors") or []), snap))
        status = None
    diag["pages"] = [{"url": url, "status": status, "bytes": len(raw)}]

    if src["route"] == "csv":
        text = raw.decode("utf-8-sig", "replace")
        recs = read_csv(text, diag, src.get("columns"))
    elif src["route"] == "xls":
        recs, text = read_xls(raw, diag, src.get("columns"))
        if not text:
            return []
    elif src["route"] == "xlsx":
        recs, text = read_xlsx(raw, diag, src.get("columns"))
        if not text:
            return []
    else:
        text = pdf_text(raw, diag)
        if text is None:
            return []
        recs = pdf_records(text, diag, src.get("pattern"),
                           src.get("continuation"), src.get("cityStrip"),
                           src.get("carry"), state=src.get("state"))
        told = stated_total(text)
        if told and told[1]:
            diag["statedTotal"] = {"total": told[1]}
            if len(recs) < told[1]:
                diag["INCOMPLETE"] = ("the document says %d and this parse found %d"
                                      % (told[1], len(recs)))

    if dump is not None:
        try:
            dump.mkdir(parents=True, exist_ok=True)
            (dump / (slug(url) + (".csv" if src["route"] in ("csv", "xls", "xlsx") else ".txt"))
             ).write_text(redact_emails(text[:DUMP_CAP])[0], "utf-8")
            # THE WORKBOOK ITSELF IS KEPT TOO, so a test can read the file the
            # state published and not only the text this reader made of it.
            if src.get("route") == "xlsx" and status is not None and len(raw) <= 5_000_000:
                (dump / (slug(url) + ".xlsx")).write_bytes(raw)
        except Exception as ex:
            diag.setdefault("errors", []).append("dump: %s" % type(ex).__name__)
    return recs


# fetch_file() WAS DEFINED HERE A SECOND TIME, BYTE FOR BYTE.
#
# The second copy shadowed the first, so every edit to the first was dead code
# the moment it was written. That is how "xls" came to be handled in a function
# nobody called. It survived because test/registries.test.mjs asserted that
# each route had TWO branches — a guard that required the duplication instead
# of catching it. One fetcher now; test/xls-route.test.py counts the defs.


def require_us_state(recs, diag):
    """A row that does not say which state it is in is refused, not filed.

    Every state roll above stamps its own code onto its records, so a blank
    state there means "the state this list belongs to". The national list has no
    such default: `src["state"]` is the string WCMD, and a row that reached
    main() with an empty `st` would be filed in a state called WCMD and counted
    as one. Measured on the committed export: 4,801 of 4,801 rows carry a valid
    two-letter state, so this refuses nothing today and is the guard for the day
    a re-pull changes that."""
    keep, bad = [], []
    for r in recs:
        st = (r.get("st") or "").strip().upper()
        if st in US_STATES:
            r["st"] = st
            keep.append(r)
        else:
            bad.append("%s / %s" % (r.get("name") or "?", r.get("city") or "?"))
    if bad:
        diag["refusedNoState"] = {"rows": len(bad), "examples": bad[:5]}
        diag.setdefault("errors", []).append(
            "%d row(s) carry no US state and were refused" % len(bad))
    return keep


# A capacity is printed "2,673,000" by every source that prints one at all, and
# it is stored as the document wrote it. Summing has to go through digits and
# come back in the same shape, or one source's capacities stop sorting with
# another's.
def _bushels(v):
    d = re.sub(r"[^0-9]", "", str(v or ""))
    return int(d) if d else None


def roll_up_units(recs, diag):
    """One row per functional unit becomes one row per site, capacity summed.

    WCMD numbers the units inside a licence 1..63, and each unit carries its own
    town and its own bushels:

        River Country Co-op  Boyd WI        unit 2    493,000
        River Country Co-op  Dorchester WI  unit 3  2,263,000
        River Country Co-op  OWEN WI        unit 7    135,000

    Different towns, so those are three sites and stay three rows. But 153 sites
    hold MORE THAN ONE unit in the same town under the same operator, and there
    the first unit's bushels are not the site's bushels. main() would have
    merged those rows anyway and kept the first capacity it saw — a number that
    is real, printed by USDA, and wrong about the yard it would be attached to.

    THE KEY IS THE ONE main() MERGES ON, deliberately: state, then the name and
    town under the same slugs. Anything this leaves behind, main() would collapse
    a second time, and the sum would be lost. Measured on the committed export:
    4,801 rows in, 4,613 sites out, 188 rows folded.

    Where a site's units carry two different warehouse names — ten of them —
    both names are kept, joined, because the document printed both and neither
    is the other's spelling. Two of those ten are two SEPARATE federal licences
    in one town (CHS at Winona MN holds 3-9545 and 3-6417); this file's record
    grain is one business per town per state, set long before this source
    existed, so they are one record whose capacity is the sum of both.

    THE JOIN IS AMBIGUOUS AND THAT IS KNOWN. One USDA value already contains
    " / " on its own — CARGILL OILSEED PROCESSING PLANT / ELEVATOR at
    Guntersville, Alabama — so eleven records carry the separator and only ten
    of them are joins. Nothing downstream splits on it."""
    order, sites = [], {}
    for r in recs:
        k = ((r.get("st") or "").upper(),
             re.sub(r"[^a-z0-9]", "", (r.get("name") or "").lower()),
             re.sub(r"[^a-z]", "", (r.get("city") or "").lower()))
        if k not in sites:
            sites[k] = dict(r)
            sites[k]["_units"] = 1
            sites[k]["_bu"] = _bushels(r.get("capacity"))
            sites[k]["_blank"] = 1 if _bushels(r.get("capacity")) is None else 0
            sites[k]["_facilities"] = [r["facility"]] if r.get("facility") else []
            order.append(k)
            continue
        e = sites[k]
        e["_units"] += 1
        bu = _bushels(r.get("capacity"))
        if bu is None:
            e["_blank"] += 1
        else:
            e["_bu"] = bu if e["_bu"] is None else e["_bu"] + bu
        f = r.get("facility")
        if f and f not in e["_facilities"]:
            e["_facilities"].append(f)
        for fld in ("county", "licence", "status", "phone", "address"):
            if not e.get(fld) and r.get(fld):
                e[fld] = r[fld]
    out, folded, multi, partial = [], 0, 0, 0
    for k in order:
        e = sites[k]
        if e["_units"] > 1:
            multi += 1
            folded += e["_units"] - 1
            # A SUM THAT IS MISSING ONE OF ITS PARTS. Three sites — The Arthur
            # Companies at Anamoose and Harvey, CenDak at Hamberg — hold a unit
            # the export gives no capacity for. The sum of the rest is still
            # the best figure available and it is still not the whole yard, so
            # it is counted here rather than presented as complete.
            if e["_blank"] and e["_bu"] is not None:
                partial += 1
        e["capacity"] = "{:,}".format(e["_bu"]) if e["_bu"] is not None else ""
        if e["_facilities"]:
            e["facility"] = " / ".join(e["_facilities"])
        for tmp in ("_units", "_bu", "_facilities", "_blank"):
            e.pop(tmp, None)
        out.append(e)
    diag["functionalUnits"] = {"rowsIn": len(recs), "sites": len(out),
                               "rowsFolded": folded, "sitesWithSeveralUnits": multi,
                               "sitesSummedOverABlankUnit": partial}
    return out


def licence_from_row(recs, src, diag):
    """The kind of licence THIS ROW holds, where the document prints one.

    USDA's export carries License Type per warehouse: Federal 2,387, State
    2,362, and UNLICENSED 52 — the last with an empty licence number. A source
    declares `kind` for the roll, which is right when a roll is one kind; here
    it would have filed 50 unlicensed facilities as holding a warehouse
    licence, which the document says in as many words that they do not.

    They are kept. An unlicensed warehouse is still a building with grain in
    it, and this is a directory of elevators rather than of licences. What it
    may not do is claim a licence, so its `kind` is empty and nothing
    downstream turns it into one."""
    n = 0
    for r in recs:
        if (r.get("licence") or "").strip().lower() == "unlicensed":
            r["kind"] = ""
            n += 1
        else:
            r["kind"] = src["kind"]
    if n:
        diag["unlicensed"] = n
    return recs


def slug(url):
    return re.sub(r"[^a-z0-9]+", "-", url.lower()).strip("-")[:80]


def dump_page(dump, url, body, diag, n):
    if dump is None or n >= DUMP_PAGES:
        return
    try:
        dump.mkdir(parents=True, exist_ok=True)
        (dump / (slug(url) + ".html")).write_text(redact_emails(body[:DUMP_CAP])[0], "utf-8")
    except Exception as ex:
        diag.setdefault("errors", []).append("dump: %s" % type(ex).__name__)


STATED_TOTAL = re.compile(r"\b(\d+)\s+out of\s+(\d+)\b", re.I)

# Nebraska prints it on the document instead: "TOTAL LICENSED GRAIN DEALERS 116".
_KINDS = r"(?:DEALERS?|WAREHOUSES?|LICENSEES?|FACILITIES)"
STATED_TOTAL_2 = re.compile(
    r"\bTOTAL\s+(?:NUMBER\s+OF\s+)?(?:LICENSED\s+)?[A-Z ]{0,30}?"
    + _KINDS + r"\s*[:\-]?\s*(\d{1,5})\b", re.I)
# AND WITH THE NUMBER IN FRONT. Nebraska's dealer list says
# "TOTAL LICENSED GRAIN DEALERS 116"; its warehouse list, from the same agency,
# says "43 TOTAL LICENSED GRAIN WAREHOUSES". The second spelling was invisible
# to the check — so that document had no completeness guard at all, AND the
# line parsed as a business called "TOTAL LICENSED" in a town called "GRAIN".
STATED_TOTAL_3 = re.compile(
    r"^\s*(\d{1,5})\s+TOTAL\s+(?:NUMBER\s+OF\s+)?(?:LICENSED\s+)?[A-Z ]{0,30}?"
    + _KINDS + r"\b", re.I | re.M)


def stated_total(body):
    """A source that says how many rows it has is a completeness check for free,
    and the only reason 25-of-251 ever looked like a success is that nobody read
    it. Iowa prints "25 out of 251" under its table; Nebraska prints "TOTAL
    LICENSED GRAIN DEALERS 116" on the PDF. Same guard, two spellings."""
    m = STATED_TOTAL.search(body)
    if m:
        return (int(m.group(1)), int(m.group(2)))
    m = STATED_TOTAL_2.search(body)
    if m:
        return (0, int(m.group(1)))
    m = STATED_TOTAL_3.search(body)
    return (0, int(m.group(1))) if m else None


def post(url, fields, jar, timeout=45):
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    data = urllib.parse.urlencode(fields).encode()
    req = urllib.request.Request(url, data=data, headers={
        "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded"})
    with op.open(req, timeout=timeout) as r:
        return r.status, r.read().decode("utf-8", "replace")


def get_with(url, jar, timeout=45):
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with op.open(req, timeout=timeout) as r:
        return r.status, r.read().decode("utf-8", "replace")


def walk_post(src, pages, timeout, diag, dump):
    """Iowa's licensing lists page by POSTING A RELATIVE OFFSET IN A SESSION.

    Twelve GET spellings were tried against these two lists and every one was
    refused, and the run took 25 of 251 dealers and 25 of 102 warehouses while
    reporting success three times. The page itself says why:

        <form method="post" action="/licensing_lists/graindealers/">
          <input type="hidden" name="offset" id="offset">
        $('#next').click(function() { $('#offset').val(25);  $('#filterBtn').click(); });
        $('#prev').click(function() { $('#offset').val(-25); $('#filterBtn').click(); });

    Next posts +25 and previous posts -25 — a DELTA, not a position. The server
    holds where you are in the session, so the walk needs a cookie jar and a
    POST per page, and no URL will ever produce page two. That is not a
    parameter this project failed to guess; it is a shape it did not have.

    Some servers written this way read the offset as absolute instead. Both are
    tried: if the second POST returns businesses already seen, the walk switches
    to absolute positions and says so in the diagnostic.
    """
    import http.cookiejar
    jar = http.cookiejar.CookieJar()
    spec = src["post"]
    delta = int(spec.get("delta", 25))
    field = spec.get("offsetField", "offset")

    try:
        status, body = get_with(src["url"], jar, timeout)
    except Exception as ex:
        diag.setdefault("errors", []).append("post-walk open: %s" % type(ex).__name__)
        return []
    diag.setdefault("pages", []).append({"url": src["url"], "status": status, "bytes": len(body)})
    dump_page(dump, src["url"], body, diag, 0)

    told = stated_total(body)
    if told:
        diag["statedTotal"] = {"shown": told[0], "total": told[1]}

    recs, seen, covered = [], set(), 0
    first_page = keyset(extract(body))       # what "the server ignored the offset" looks like
    for r in extract(body, diag):
        k = (r.get("name", "").lower(), r.get("city", "").lower())
        if k not in seen:
            seen.add(k); recs.append(r)
    diag.setdefault("newPerPage", []).append(len(recs))

    # DELTA FIRST, ABSOLUTE ON THE FIRST STALL — whenever it comes.
    # An earlier version only tried absolute if the FIRST post returned nothing,
    # which a server reading the offset as a position passes: it serves rows
    # 25-49 quite happily and then repeats them forever, because the walk keeps
    # posting the same +25. The switch has to arm on the first stall at any
    # page, and in absolute mode the offset is simply how many rows are already
    # held, which is self-correcting.
    # THE CURSOR IS WHERE THE WALK HAS READ TO, NOT HOW MANY IT KEPT.
    # It was len(recs) — the DEDUPED count — so every repeated row made the
    # offset lag one behind the walk's real position, the next page re-read a
    # row it already had, and the lag compounded. Iowa's dealers came back 24 at
    # a time instead of 25 for eight pages running and the walk finished one row
    # short of the tail: 250 of a stated 251. Advancing by the rows the server
    # actually RETURNED cannot skip a row whether its offset is 0- or 1-based.
    mode, tried_absolute, cursor = "delta", False, 0
    for i in range(1, max(1, pages)):
        fields = dict(spec.get("fields") or {})
        fields[field] = str(delta if mode == "delta" else cursor)
        fields.setdefault("submit", "filter")
        try:
            status, body = post(src["url"], fields, jar, timeout)
        except Exception as ex:
            diag.setdefault("errors", []).append("post %d: %s" % (i, type(ex).__name__))
            break
        diag["pages"].append({"url": "POST %s=%s" % (field, fields[field]),
                              "status": status, "bytes": len(body)})
        dump_page(dump, src["url"] + "-post%d" % i, body, diag, i)
        rows = extract(body, diag)
        # THE ECHO IS RECORDED BEFORE THE LOOP CAN BREAK ON IT.
        # A page identical to the first one is how a server says it is ignoring
        # the offset, and it also yields nothing new — so checking it after the
        # zero-new break meant the flag was never once set on the case it was
        # written for.
        if i > 1 and keyset(rows) == first_page:
            diag.setdefault("offsetIgnoredFrom", fields[field])
        new = 0
        for r in rows:
            k = (r.get("name", "").lower(), r.get("city", "").lower())
            if k in seen:
                continue
            seen.add(k); recs.append(r); new += 1
        diag["newPerPage"].append(new)
        if new == 0:
            if mode == "delta" and not tried_absolute:
                mode, tried_absolute = "absolute", True
                diag["offsetMode"] = "absolute"
                cursor = len(recs)          # first absolute ask: where we are
                continue
            break
        if mode == "absolute":
            cursor += len(rows)
        else:
            cursor = len(recs)
        # COVERAGE IS EVIDENCE, NOT ARITHMETIC. A server that ignores the offset
        # hands back page one forever, and counting those rows as ground covered
        # produced a FALSE ALL-CLEAR on a fixture that truncated at row 150: 173
        # of 251, reported as "the walk read every row". A page identical to the
        # first one is proof of nothing.
        if "offsetIgnoredFrom" not in diag:
            covered = max(covered, cursor)
        if told and covered >= told[1]:
            break
        time.sleep(0.4)
    diag.setdefault("offsetMode", mode)

    # SHORT OF THE STATED TOTAL? ASK FOR THE TAIL DIRECTLY.
    # Walking forward can stall one page from the end for reasons this code
    # cannot see from here. The last page has a known offset, so ask for it
    # rather than giving up: two requests, bounded, and it either finds the
    # missing rows or proves they are not missing.
    if told and len(recs) < told[1] and mode == "absolute":
        for off in (max(0, told[1] - delta), max(0, told[1] - 1)):
            try:
                f = dict(spec.get("fields") or {})
                f[field] = str(off); f.setdefault("submit", "filter")
                _, body = post(src["url"], f, jar, timeout)
            except Exception:
                break
            got = 0
            for r in extract(body, diag):
                k = (r.get("name", "").lower(), r.get("city", "").lower())
                if k in seen:
                    continue
                seen.add(k); recs.append(r); got += 1
            tail = keyset(extract(body))
            echoed = tail == first_page
            diag.setdefault("tailSweep", []).append(
                {"offset": off, "new": got, "gotPageOneBack": echoed})
            if not echoed and tail:
                # The server honoured an offset at the end of the list, so the
                # tail exists and was read.
                covered = max(covered, told[1])
            if len(recs) >= told[1]:
                break
            time.sleep(0.4)
    diag["covered"] = covered
    if told and len(recs) < told[1]:
        # TWO DIFFERENT FAILURES, AND ONLY ONE OF THEM IS A FAILURE.
        # If the walk read past the stated total and still holds fewer unique
        # businesses, no row was missed — two licensees share a name and a town
        # and collapsed on the dedup key. If it never got that far, rows were
        # genuinely lost. Reporting both as "INCOMPLETE" would cry wolf until
        # nobody reads it.
        if covered >= told[1]:
            diag["shortButCovered"] = (
                "the page says %d and %d unique businesses came back; the walk read "
                "every row, so the difference is names repeating in the same town"
                % (told[1], len(recs)))
        else:
            diag["INCOMPLETE"] = ("the page says %d, this walk took %d and only read as "
                                  "far as row %d" % (told[1], len(recs), covered))
    return recs


def keyset(records):
    return {(r.get("name", "").strip().lower(), r.get("city", "").strip().lower())
            for r in records if r.get("name")}


def probe_pagination(url, timeout, diag):
    """Return (url_format, step, base) for whatever actually turns the page.

    A parameter that changes nothing is worse than no parameter: it produces a
    confident run that quietly holds a tenth of the data.

    IT COMPARES THE BUSINESSES, NOT THE BYTES. Missouri answered yes to the
    FIRST spelling offered and the diagnostic recorded `?page=` as working —
    because Incapsula stamps a fresh `cb=` nonce into one script tag on every
    response, so every page differs from every other page and any parameter
    "works". The page has 304 rows, one table and no pager anywhere in it. A
    nonce, a timestamp, a CSRF token or an analytics id defeats a byte
    comparison outright; the set of names and towns does not.
    """
    try:
        _, first = fetch(url, timeout)
    except Exception as ex:
        diag.setdefault("errors", []).append("probe: %s" % type(ex).__name__)
        return None
    firstkeys = keyset(extract(first))
    tried = []
    for tmpl, step, base in PAGE_PARAMS:
        fmt = tmpl.replace("{u}", url)
        try:
            _, second = fetch(fmt % (base + step), timeout)
        except Exception as ex:
            tried.append({"param": fmt, "error": type(ex).__name__})
            continue
        fresh = keyset(extract(second)) - firstkeys
        moved = bool(fresh)
        tried.append({"param": fmt % (base + step), "bytes": len(second),
                      "bytesDiffer": second != first, "newBusinesses": len(fresh),
                      "changed": moved})
        if moved:
            diag["pagination"] = {"works": fmt, "step": step, "base": base, "tried": tried}
            return fmt, step, base
        time.sleep(0.3)
    diag["pagination"] = {"works": None, "tried": tried,
                          "note": "nothing turned the page; only the first page was read"}
    return None


COUNTY_TAIL = re.compile(r",\s*[A-Za-z]{2}\.?\s*$")


OUT_OF_STATE = re.compile(r"^\s*out[\s-]*of[\s-]*state\s*$", re.I)


def mark_out_of_state(rec):
    """A state's list is who it LICENSES, not who is inside its borders.

    Iowa writes "out-of-state" in the county column for a business licensed to
    buy Iowa grain from somewhere else, and thirty-one of them were being
    counted as Iowa elevators and looked for in the Iowa gazetteer: Lighthouse
    Commodities of Bismarck (701 = North Dakota), Viserion of Boulder, Bunge of
    Chesterfield (314 = Missouri). They never resolved, which is the right
    outcome for the wrong reason — the town is fine, it is simply not in Iowa.

    So the licensing state is kept as `licensedBy` and `state` is emptied rather
    than guessed. Nothing here knows where Boulder is; the phone's area code is
    a hint, not an address. An unplaced pin is honest. A pin in the wrong state
    is not, and neither is a state count inflated by thirty-one businesses that
    are somewhere else.
    """
    if OUT_OF_STATE.match(str(rec.get("county") or "")):
        rec["outOfState"] = True
        rec["licensedBy"] = rec.get("state") or rec.get("licensedBy")
        rec["county"] = None
        rec["st"] = ""                       # do not claim the licensing state
    return rec


def clean_county(v):
    """Missouri writes the county as "Clinton, MO". The state is already its
    own column; repeating it inside the county turns every county key into a
    string no other state's list will ever match."""
    return COUNTY_TAIL.sub("", (v or "").strip()).strip(" ,")


def mark_truncation(recs, diag):
    """Missouri cuts every company name at forty characters.

    Twenty-six names sit at EXACTLY forty and not one exceeds it, and the cuts
    land mid-word — "Consolidated Grain & Barge Co. - Cottonw". What gets lost
    is the town suffix, which is the only thing separating six sibling
    facilities of the same company, so a name key built from this field silently
    collapses them.

    Where the cut tail is a prefix of the city we already hold, the name is
    completed from that city and stamped `nameRepaired`. Where it is not —
    "Cottonw" against a city of Caruthersville, because the facility is
    Cottonwood Point — nothing is guessed. It stays truncated and flagged, and
    the flag is what stops the dedup from trusting it.
    """
    if not recs:
        return
    widest = max(len(r.get("name") or "") for r in recs)
    atmax = [r for r in recs if len(r.get("name") or "") == widest]
    if widest < 20 or len(atmax) < 5:
        return                                  # a long name, not a cut column
    diag["nameTruncatedAt"] = widest
    diag["namesAtWidth"] = len(atmax)
    repaired = 0
    for r in atmax:
        r["nameTruncated"] = True
        name, city = r.get("name") or "", (r.get("city") or "").strip()
        if not city:
            continue
        # The separator is not always a dash: "Farmers Elevator & Supply Co. of
        # Hawk Po" is cut after a plain "of". So take the LONGEST suffix of the
        # name that is a proper prefix of the city and begins at a word break.
        cut = None
        for k in range(len(name), 2, -1):
            tail = name[-k:]
            if not city.lower().startswith(tail.lower()) or len(city) <= len(tail):
                continue
            before = name[-k - 1] if len(name) > k else ""
            if before and not (before.isspace() or before in "-,.&/"):
                continue
            cut = k
            break
        if cut:
            r["name"] = name[: len(name) - cut] + city
            r["nameRepaired"] = "city"
            r.pop("nameTruncated", None)
            repaired += 1
    diag["namesRepairedFromCity"] = repaired


def extract(body, diag=None):
    """Every record this page yields, by whichever route reads more of it.

    Factored out of the fetch loop so the PAGINATION PROBE can call it. The
    probe used to ask whether the body changed, and agriculture.mo.gov answered
    yes to every spelling it was offered — because Incapsula stamps a fresh
    `cb=` nonce into one script tag on every response. A page with a nonce, a
    timestamp, a CSRF token or an analytics id defeats a byte comparison
    outright, and the first parameter tried wins by accident. Records are the
    only honest signal: if page two holds the same businesses, it is page one.
    """
    diag = {} if diag is None else diag
    p = Tables()
    try:
        p.feed(body)
    except Exception as ex:
        diag.setdefault("errors", []).append("parse: %s" % type(ex).__name__)
    diag["tables"] = p.tables
    diag["headerCells"] = p.headers[:12]
    diag["rowsSeen"] = diag.get("rowsSeen", 0) + len(p.rows)

    got = []
    # EACH TABLE ON ITS OWN. A page can be one data table wrapped in eight
    # layout tables, and treating them as a single pile of rows is what
    # turned three hundred Iowa warehouses into eight.
    groups = [g for g in (p.per_table or []) if g] or ([p.rows] if p.rows else [])
    maps = []
    for g in groups:
        idx = columns_of(p.headers, g)
        # A PHONE IS THE BEST KEY, NOT AN ENTRY REQUIREMENT.
        # This said `if "phone" not in idx: continue`, written when the only two
        # states in the table were Iowa and Missouri, which both publish one.
        # Most states do not. North Dakota's register parsed perfectly — 286
        # rows, name/county/city/zip all mapped — and every record was thrown
        # away for want of a column North Dakota does not have. Arkansas too,
        # and Ohio, and all three PDFs: five of six new states returned zero for
        # this one reason.
        if "name" not in idx or not ({"city", "county", "address"} & set(idx)):
            continue                            # not the data table
        # ONE CELL PER ROW IS NOT A TABLE. When the phone column and the
        # name column are the same index, every "record" is the entire line
        # — "Name: ADM Grain Company City Clinton Phone: ..." — and the
        # business name comes out as the whole sentence. That parsed as
        # seven confident records on the Iowa report fixture, which is
        # exactly the kind of success that hides a failure.
        if "phone" in idx and idx.get("phone") == idx.get("name"):
            continue
        maps.append({"rows": len(g), "map": idx})
        for r in g:
            if "phone" in idx and len(r) > idx["phone"] and not PHONE.search(
                    r[idx["phone"]] or ""):
                continue                        # header or spacer row
            rec = {k: (r[i].strip() if len(r) > i else "") for k, i in idx.items()}
            # "Phone:" arrived as a business name from a header row that
            # happened to carry a phone-shaped cell. A name that is a bare
            # label, or two characters long, is not a business.
            nm = (rec.get("name") or "").strip()
            # With no phone to prove a row is data, the header row walks straight
            # through as a business called "Company Name".
            if nm.lower() in {(h or "").strip().lower() for h in p.headers}:
                continue
            if nm and len(nm) > 2 and not nm.rstrip(":").lower() in (
                    "name", "phone", "city", "county", "company", "address", "state",
                    "zip", "licensee", "license no", "license number", "company name",
                    "office city", "grain licensee name", "status", "no."):
                got.append(rec)
    diag["columnMap"] = maps or columns_of(p.headers, p.rows)
    diag["tablesWithData"] = len(maps)
    p_rows_seen = len(p.rows)
    # A TABLE ROUTE THAT "SUCCEEDS" WITH ALMOST NOTHING IS STILL A FAILURE.
    # The Iowa directory report has 561 rows in its data table and the
    # table route kept TWO of them, because the rows are not cells of a
    # record — they are lines of "Name: X City Y Phone: Z County: W". Two
    # is non-zero, so the fallback never ran and the run reported success
    # while holding 0.4% of the state. Whichever route reads more of the
    # page wins.
    pairs = pairs_route(groups)
    if len(pairs) > len(got):
        diag["parsedVia"] = "label/value pairs (%d) beat the table route (%d)" % (len(pairs), len(got))
        got = pairs

    flat = None
    if len(got) < max(5, p_rows_seen // 5):
        flat = label_split(re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", body))))
    if flat is not None and len(flat) > len(got):
        diag["parsedVia"] = "labelled text (%d) beat the table route (%d)" % (len(flat), len(got))
        got = flat
    elif got:
        diag.setdefault("parsedVia", "table")
    elif flat:
        got = flat
        diag["parsedVia"] = "labelled text, not a table"
    if not got:
        diag["firstRowRaw"] = (p.rows[0] if p.rows else body[:400])
    return got


def scrape(src, pages, timeout, verbose, dump=None):
    """Returns (records, diagnostic). Never raises: one dead list must not cost
    the other two."""
    diag = {"url": src["url"], "kind": src["kind"], "note": src["note"],
            "route": src.get("route", "html")}

    # EVERY NON-HTML ROUTE MUST BE NAMED HERE. Texas fetched its .xls
    # perfectly — status 200, 63,998 bytes — and was read as HTML, because
    # "xls" had to be written in three places and this was the one I missed:
    # the fetcher had the branch, the dump had the extension, and the line
    # that CHOOSES the fetcher did not. tables: 0, rowsSeen: 0, and a
    # firstRowRaw that was a wall of U+FFFD. The guard in
    # test/registries.test.mjs now derives this tuple from ROUTES.
    if src.get("route") in ("csv", "pdf", "xls", "xlsx"):
        recs = fetch_file(src, timeout, diag, dump)
        for r in recs:
            # A READER THAT READ THE LICENCE OFF THE ROW KEEPS WHAT IT READ.
            # `kind` is the source's declaration — "this roll is warehouses" —
            # and for every state roll that is the whole truth. USDA's list
            # prints a licence type per row and 52 of them say Unlicensed;
            # stamping the source's kind over that published a warehouse
            # licence the document denies. Only set what is not already there.
            if "kind" not in r:
                r["kind"] = src["kind"]
            if r.get("county"):
                r["county"] = clean_county(r["county"])
        mark_truncation(recs, diag)
        diag["kept"] = len(recs)
        if verbose and recs:
            diag["sample"] = recs[:3]
        return recs, diag

    if src.get("post"):
        recs = walk_post(src, pages, timeout, diag, dump)
        for r in recs:
            r["kind"] = src["kind"]
            if r.get("county"):
                r["county"] = clean_county(r["county"])
        mark_truncation(recs, diag)
        diag["kept"] = len(recs)
        if verbose and recs:
            diag["sample"] = recs[:3]
        return recs, diag
    urls = [src["url"]]
    if src.get("paginate"):
        # PROBE THE PARAMETER, DO NOT ASSUME IT. `?page=2` returned a
        # byte-identical page — 10,918 bytes both times — so it was being
        # ignored outright, and the run took 25 of Iowa's 251 dealers while
        # reporting success. Ask for page two under several spellings, keep the
        # first that changes the body, and say in the diagnostic which one won
        # so the next state starts from evidence.
        param = probe_pagination(src["url"], timeout, diag)
        if param:
            # START WHERE THE PROBE PROVED IT MOVED, NOT AT ONE.
            # Missouri's `?page=2` was measured as a different page and then
            # never fetched: the loop began at `?page=1`, which IS the base
            # page, contributed nothing new, and the zero-new guard broke out
            # before page two was ever asked for. The probe reads
            # `base + step`; so does the first URL after it.
            fmt, step, base = param
            urls += [fmt % (base + step * i) for i in range(1, pages)]

    seen, recs, dumped = set(), [], 0
    for u in urls:
        try:
            status, body = fetch(u, timeout)
        except Exception as ex:
            diag.setdefault("errors", []).append("%s: %s" % (type(ex).__name__, str(ex)[:120]))
            break
        diag.setdefault("pages", []).append({"url": u, "status": status, "bytes": len(body)})
        if True:
            # THE HOSTS ARE UNREACHABLE FROM WHERE THIS PARSER IS WRITTEN.
            # idalsdata.org, data.iowaagriculture.gov and agriculture.mo.gov
            # are all blocked from the machine that writes this file, so every
            # parser fix has been a guess posted into CI and read back from a
            # log. Committing the page itself turns that into a fixture: one
            # run, then the markup can be read directly and the next fix is
            # measured before it ships. Public pages, no key, no header.
            dump_page(dump, u, body, diag, dumped)
            dumped += 1
        got = extract(body, diag)
        new = 0
        for g in got:
            key = (g.get("name", "").lower(), g.get("city", "").lower())
            if key in seen:
                continue
            seen.add(key)
            g["kind"] = src["kind"]
            recs.append(g)
            new += 1
        diag.setdefault("newPerPage", []).append(new)
        if src.get("paginate") and new == 0 and len(diag["newPerPage"]) > 1:
            break                                   # pagination is not working; stop asking
        time.sleep(0.4)
    for r in recs:
        if r.get("county"):
            r["county"] = clean_county(r["county"])
    mark_truncation(recs, diag)
    diag["kept"] = len(recs)
    if verbose and recs:
        diag["sample"] = recs[:3]
    return recs, diag


def source_state(rec):
    """WHICH STATE'S ROLL PRODUCED THIS RECORD -- not where the business sits.

    A record's "state" is its location. Its "source" is the roster it came off,
    written as registry-<code>. Wisconsin's roll of 210 carries businesses in
    CO, GA, IA, IL, KS, MI, MN, MO, ND, NE, OH and VT: they hold a Wisconsin
    licence and live elsewhere. Keying a merge on "state" would drop those
    twelve states' worth of Wisconsin licensees the next time somebody ran
    --states MN. Keying on "source" cannot: it says who published the row."""
    src = (rec or {}).get("source") or ""
    if not src.startswith("registry-"):
        return None
    return src[len("registry-"):].upper() or None


def failed_states(diags):
    """States where every source this run asked kept 0 records (mark_incomplete_if_empty
    flagged each one "kept 0 records: ..."). One source keeping anything means the
    state answered."""
    by = {}
    for d in diags:
        st = (d.get("state") or "").upper()
        if st:
            # kept 0 either way: mark_incomplete_if_empty's "kept 0 records", or a document that states
            # its own total and parsed 0 ("the document says N and this parse found 0")
            by.setdefault(st, []).append(d.get("kept") == 0 or str(d.get("INCOMPLETE") or "").startswith("kept 0 records"))
    return {st for st, zs in by.items() if zs and all(zs)}


def mark_carried(diags, failed, keep):
    """each failed state's diagnostics say how many committed rows it carried"""
    for d in diags:
        st = (d.get("state") or "").upper()
        if st in failed:
            d["carriedFromCommitted"] = sum(1 for b in keep if source_state(b) == st)


def merge_with_committed(out, diags, want, path):
    """--states NARROWED THE FILE INSTEAD OF UPDATING PART OF IT.

    Measured 2026-09-07, run at 20:46. The workflow ran

        python scripts/fetch_registries.py --pages 20 --states "WI"

    and committed

        [main 6fb1f95] registries: 210 businesses, plus the state survey
         5 files changed, 40628 insertions(+), 173521 deletions(-)

    One state was asked. The whole file was rewritten from that one state's
    answer, and eleven states' rolls -- already harvested, already committed,
    nothing wrong with them -- left the repository in that commit. Nothing
    caught it, because every guard in this file asks whether a SOURCE came
    back short. None of them asked whether the FILE came back short.

    So: a run that asks for some states merges into the states it did not ask
    for. A run that asks for all of them (want empty) is authoritative, except
    for a state whose every source kept 0 records: a timeout is not an answer,
    so that state keeps its committed rows and stays flagged INCOMPLETE. Returns (businesses, diagnostics, carried) where carried
    is the number of records kept from the committed file.

    A NAMED FUNCTION, not an `if` inside main(), so a test can call the code
    that actually ships -- the same reason mark_incomplete_if_empty is one."""
    if not want:
        # ...EXCEPT A STATE WHOSE EVERY SOURCE KEPT NOTHING. 2026-11-05 and
        # 11-06: South Dakota's one PDF timed out on two all-states runs in a
        # row ("kept 0 records: TimeoutError: timed out") and each run deleted
        # 358 committed South Dakota records, so the diagnosis and the damage
        # shipped in the same file. A timeout is not South Dakota answering
        # "no licensees". Such a state keeps its committed rows, stays in
        # incompleteSources, and its diagnostic says how many were carried.
        # A state where any source kept a record is answered by this run.
        failed = failed_states(diags)
        if not failed:
            return out, diags, 0
        want = None
    try:
        old = json.loads(Path(path).read_text())
    except Exception:
        # No committed file, or an unreadable one. Nothing to carry, and the
        # run is not wrong -- but it is not a merge either, and saying zero is
        # the honest answer.
        return out, diags, 0
    if want is None:
        keep = [b for b in old.get("businesses") or [] if source_state(b) in failed]
        mark_carried(diags, failed, keep)
        return out + keep, diags, len(keep)
    # a state this run asked for whose every source kept 0 is carried the same way: a timed-out
    # --states SD must not delete South Dakota either
    failed = failed_states(diags) & want
    keep = [b for b in old.get("businesses") or []
            if source_state(b) not in want or source_state(b) in failed]
    mark_carried(diags, failed, keep)
    keepdiag = [d for d in old.get("diagnostics") or []
                if (d.get("state") or "").upper() not in want]
    return out + keep, diags + keepdiag, len(keep)


def merge_records(allrecs):
    """One record per business per town per state, and A TEST CAN CALL IT.

    Lifted out of main() on 2026-09-09 for the reason merge_with_committed and
    mark_incomplete_if_empty were: the national list made this key wrong — it
    was (roll, name, town), and USDA's roll spans 38 states — and a rule that
    can only be exercised by running main() against sixteen live hosts is a rule
    nobody checks. Same code, same order, called from the same line.
    """
    # One record per business per town per state. A business appears once even
    # when it holds both licences, and the licences it holds are remembered —
    # that pairing is the closest thing these lists carry to "is this an
    # elevator", short of going and looking.
    merged = {}
    for r in allrecs:
        # THE ROW'S OWN STATE IS PART OF THE KEY, not just the roll it came off.
        #
        # This was (roll, name, town), which is one key per state roll and was
        # therefore safe while every source was one state. The national list is
        # not: its roll is "WCMD" and it spans 38 states, so CHS Inc. at Morris
        # ILLINOIS and CHS Inc. at Morris MINNESOTA hashed to one record and one
        # of the two elevators disappeared. FIVE real pairs do this in the
        # committed export — CHS at Morris IL and MN, Bunge USA Grain at St
        # Paul MN and St. Paul NE, Bunge North America at Decatur IN and AL,
        # ADM at Columbus OH and NE, Bartlett at Kansas City KS and MO. The
        # fifth was missed on the first count because the two towns are spelt
        # "ST PAUL" and "ST. PAUL"; the key strips the stop, which is what it
        # is for.
        #
        # Adding a field to a key can only SPLIT groups, never merge them, so no
        # state roll's records move: within one roll the `st` is the same value
        # it always was.
        k = (r.get("state"),
             (r.get("st") or "").upper(),
             re.sub(r"[^a-z0-9]", "", (r.get("name") or "").lower()),
             re.sub(r"[^a-z]", "", (r.get("city") or "").lower()))
        e = merged.setdefault(k, {"name": r.get("name"), "city": r.get("city"),
                                  "county": r.get("county"), "phone": r.get("phone"),
                                  # A state that names its own state column beats
                                  # the one we inferred from which list we asked.
                                  # `or` fell through an empty st straight back to
                                  # the licensing state, which is the thing being
                                  # corrected. None means "we do not know", and it
                                  # has to survive the chain.
                                  "state": (None if r.get("outOfState")
                                            else (r.get("st") or r.get("state") or "").upper()),
                                  "address": r.get("address") or None,
                                  "zip": (str(r.get("zip") or "")[:5] or None),
                                  "capacity": r.get("capacity") or None,
                                  "licenceClass": r.get("licence") or None,
                                  "licenceStatus": r.get("status") or None,
                                  "nameTruncated": bool(r.get("nameTruncated")) or None,
                                  "nameRepaired": r.get("nameRepaired"),
                                  # COMPUTED AND THEN DROPPED. cityAlt was being
                                  # worked out correctly and left behind here, so
                                  # every record reached the geocoder with alt=None
                                  # and 42 elevators in two-word towns got no pin.
                                  # The same shape of bug as nameTruncated: a field
                                  # list that has to be edited in two places.
                                  "outOfState": r.get("outOfState") or None,
                                  "licensedBy": r.get("licensedBy"),
                                  "cityAlt": r.get("cityAlt"),
                                  "nameAlt": r.get("nameAlt"),
                                  # The yard's own name where the source gives
                                  # one. Computed by the reader and then dropped
                                  # here is the bug nameTruncated and cityAlt
                                  # have each had once already.
                                  "facility": r.get("facility") or None,
                                  "licences": [],
                                  "source": "registry-%s" % (r.get("state") or "").lower()})
        for lic in str(r.get("kind") or "").split("+"):
            if lic and lic not in e["licences"]:
                e["licences"].append(lic)
        for f in ("phone", "county", "address", "capacity", "facility"):
            if not e.get(f) and r.get(f):
                e[f] = r[f]

    out = sorted(merged.values(),
                 key=lambda e: (e.get("state") or "", e.get("city") or "", e.get("name") or ""))
    # ── A RUN-TOGETHER RECORD IS NOT A BUSINESS, AND IT IS NOT DROPPED EITHER
    #
    # The joiner fix above closes the way these were made — the eleven known
    # mashed names all disappear at the source. This stays as a BACKSTOP,
    # because a PDF that changes shape can make new ones and nothing downstream
    # can tell a mashed name from a merely long one.
    #
    # THE THRESHOLD IS MEASURED, NOT PICKED. Operator-name length across the
    # 1,832 geocoded registry records runs 24 at the median, 36 at the ninetieth
    # and 61 at the ninety-ninth — and 395 at the top. Past ninety characters, or
    # naming two states at once, is nowhere near an honest licensee name. On the
    # committed South Dakota page it now catches nothing, which is what a
    # backstop behind a working fix is supposed to do.
    #
    # They are REPORTED, not silently discarded: a quiet drop tells the next
    # reader the registry is smaller than it is.
    # AND IT IS SCOPED TO THE ROUTE THAT CAN PRODUCE ONE — 2026-09-09.
    #
    # The first WCMD run refused "HI LINE FARMERS UNION GRAIN CO" of Peak,
    # North Dakota. A real licensee, one cell of one row of a CSV, thrown away
    # because _run_together counts state abbreviations and this name contains
    # two of them: HI at the front and CO at the end.
    #
    # The mashing this backstop exists for is done by pdf_records()'s
    # continuation joiner, which decides for itself where one record ends
    # because a PDF has no field boundaries. A CSV, an .xls and an HTML table
    # all state their own: a cell is a cell. So a name from those routes cannot
    # be two licensees run together, and a heuristic that says otherwise is
    # guessing against evidence the file already gave us.
    #
    # The rule itself is unchanged and still tested against all eleven real
    # mangled names — test/registry-run-together.test.py — and it still runs on
    # every roll that is read line by line.
    LINE_ROLLS = {s["state"] for s in SOURCES if s.get("route") == "pdf"}
    mashable = lambda e: source_state(e) in LINE_ROLLS and _run_together(e.get("name"))
    mashed = [e for e in out if mashable(e)]
    if mashed:
        out = [e for e in out if not mashable(e)]
        print("\n%d REGISTRY ROWS ARRIVED WITH SEVERAL LICENSEES RUN TOGETHER "
              "and were not written:" % len(mashed))
        for e in mashed:
            print("   %-4s %s…" % (e.get("licensedBy") or e.get("state") or "?",
                                   (e.get("name") or "")[:88]))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pages", type=int, default=20, help="pagination attempts per paginated list")
    ap.add_argument("--timeout", type=int, default=45)
    ap.add_argument("--states", default="", help="comma-separated, e.g. IA,MO (blank = all)")
    ap.add_argument("--fixture", help="parse this local HTML file instead of the network")
    ap.add_argument("--dump-dir", default="", help="write each fetched page here as a fixture")
    ap.add_argument("--post-walk", action="store_true",
                    help="with --probe-url, page by POSTing an offset in a session")
    ap.add_argument("--probe-url", default="",
                    help="scrape this one URL and print {records, diagnostic} as JSON; "
                         "how the pagination behaviour is tested against a real server")
    a = ap.parse_args()

    if a.fixture:
        # IT CALLS extract(), NOT A COPY OF IT. This branch used to re-implement
        # the route selection, so it could — and did — report a different winner
        # than the run it was meant to predict. One code path, one answer.
        body = Path(a.fixture).read_text(errors="replace")
        p = Tables()
        p.feed(body)
        diag = {}
        recs = extract(body, diag)
        print("fixture: %d tables, %d rows, headers %s"
              % (p.tables, len(p.rows), p.headers[:8]))
        print("   route: %s" % diag.get("parsedVia", "nothing parsed"))
        print("   column map: %s" % json.dumps(diag.get("columnMap"))[:200])
        told = stated_total(body)
        if told:
            print("   the page says: %d out of %d" % told)
        print("   %d records" % len(recs))
        for r in recs[:3]:
            print("      %s" % r)
        return 0

    dump = Path(a.dump_dir) if a.dump_dir else None
    if dump and not dump.is_absolute():
        dump = ROOT / a.dump_dir

    if a.probe_url:
        probe_src = {"state": "XX", "kind": "dealer", "note": "probe", "url": a.probe_url}
        if a.post_walk:
            probe_src["post"] = {"fields": {"name": "", "location": "", "county": "All",
                                            "submit": "filter"},
                                 "offsetField": "offset", "delta": 25}
        else:
            probe_src["paginate"] = True
        recs, diag = scrape(probe_src,
                            a.pages, a.timeout, verbose=False, dump=dump)
        print(json.dumps({"records": len(recs), "diagnostic": diag}))
        return 0
    want = {x.strip().upper() for x in a.states.split(",") if x.strip()}
    allrecs, diags = [], []
    for src in SOURCES:
        if want and src["state"] not in want:
            continue
        recs, diag = scrape(src, a.pages, a.timeout, verbose=True, dump=dump)
        diag["state"] = src["state"]
        mark_incomplete_if_empty(recs, diag)
        diags.append(diag)
        note = ""
        if not recs:
            note = "   ** nothing parsed, see the diagnostic **"
        elif diag.get("INCOMPLETE"):
            # THE FAILURE THAT LOOKED LIKE A SUCCESS FOR THREE RUNS.
            # 25 of 251 printed as "-> 25 records" and nothing else. A source
            # that publishes its own total is checked against it, out loud.
            note = "   ** INCOMPLETE: %s **" % diag["INCOMPLETE"]
        print("%-3s %-16s %-52s -> %d records%s"
              % (src["state"], src["kind"], src["url"][:52], len(recs), note))
        for r in recs:
            r["state"] = src["state"]
            # A ROW FROM A COMMITTED COPY SAYS SO, ON THE ROW. The diagnostic
            # says it too, but a diagnostic is read once and a record is read
            # for months. Without this a dated roster is indistinguishable from
            # a live one downstream, which is the whole objection to a fallback.
            if diag.get("usedSnapshot"):
                r["via"] = "snapshot"
                r["snapshot"] = diag["usedSnapshot"]["path"]
            # AFTER the state is stamped, not before. Called from scrape() this
            # read r["state"] before main() had put it there, so licensedBy came
            # out null on all 31 records and the state stayed "IA" — the flag was
            # set and neither thing it was for actually happened. Shipped and
            # ineffective, which is worse than not shipped: the count looked
            # corrected and was not.
            mark_out_of_state(r)
        allrecs += recs

    out = merge_records(allrecs)
    # A COUNT WITH A KEY CALLED "null" IS A COUNT NOBODY CAN READ.
    # Emptying the state on an out-of-state licensee was right; letting the
    # tally print {"null": 31} alongside real state codes was not. They are
    # counted apart, under a name that says what they are.
    # CARRY THE STATES THIS RUN DID NOT ASK FOR. See merge_with_committed.
    out, diags, carried = merge_with_committed(out, diags, want, OUT)
    if carried and want:
        print("\ncarried %d record(s) from %s for the %d state(s) this run did not ask"
              % (carried, OUT, len({source_state(b) for b in out} - want - {None})))
    if carried:
        held = sorted({(d.get("state") or "").upper() for d in diags if d.get("carriedFromCommitted")})
        if held:
            print("carried committed record(s) for %s: every source there kept 0 this run" % ", ".join(held))

    per_state, no_state = {}, 0
    for e in out:
        if not e.get("state"):
            no_state += 1
            continue
        per_state[e["state"]] = per_state.get(e["state"], 0) + 1
    counts = {"businesses": len(out),
              # WHICH STATES THIS RUN ACTUALLY ASKED. A file rebuilt from one
              # state used to look exactly like a file rebuilt from twenty.
              "statesAsked": sorted(want) if want else "all",
              "carriedFromCommitted": carried,
              # Licensed by a state, located somewhere else, and the state's own
              # list says so. Not in byState, because they are not in that state.
              "licensedButLocatedElsewhere": no_state,
              # A SOURCE THAT KEPT NOTHING IS INCOMPLETE, AND FOR TWO RUNS IT
              # WAS NOT — 2026-09-07.
              #
              # INCOMPLETE was only ever set when a document published its own
              # total and the parse fell short of it. So a source that fetched
              # NOTHING AT ALL — no rows, an error, kept 0 — sailed past this
              # list, and data/registries.json shipped "incompleteSources": []
              # while Wisconsin contributed zero records.
              #
              # It was not a one-off. The runs of 2026-09-06 at 02:18 and at
              # 07:43 BOTH recorded
              #     {"state": "WI", "errors": ["URLError: <urlopen error timed
              #      out>"], "kept": 0}
              # and both summaries said nothing was incomplete. Wisconsin is
              # Sig's own state and its roster is 210 licensees WITH STREET
              # ADDRESSES, which no other state gives.
              #
              # Zero is the loudest possible signal that a source did not work,
              # and it was the one shape this list could not see.
              "incompleteSources": [{"url": d["url"], "state": d.get("state"),
                                     "why": d["INCOMPLETE"]} for d in diags
                                    if d.get("INCOMPLETE")],
              "byState": per_state,
              "both_licences": sum(1 for e in out if len(e["licences"]) > 1),
              "with_phone": sum(1 for e in out if e.get("phone"))}

    OUT.write_text(json.dumps({
        "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "note": ("Licensed grain dealers and warehouses as each state publishes them. Name, "
                 "city, county and phone — no street address, so anything mapped from here is "
                 "a town centroid. A dealer licence is not proof a farmer can sell there."),
        "counts": counts,
        "diagnostics": diags,
        "businesses": out,
    }, indent=1) + "\n")

    short = [d for d in diags if d.get("INCOMPLETE")]
    if short:
        print("\nINCOMPLETE SOURCES — each of these publishes a total this run did not reach:")
        for d in short:
            print("   %-3s %-58s %s" % (d.get("state"), d["url"][:58], d["INCOMPLETE"]))

    print("\n%d businesses  %s" % (len(out), json.dumps(per_state)))
    if no_state:
        print("   plus %d licensed by a state but located elsewhere — their own "
              "list says so, so they are not counted in any state" % no_state)
    print("   %d hold both licences, %d carry a phone" % (counts["both_licences"], counts["with_phone"]))
    if not out:
        print("\nNOTHING PARSED ANYWHERE. The diagnostics say what came back:")
        for d in diags:
            print("   %s" % json.dumps({k: v for k, v in d.items() if k != "sample"})[:500])
        return 1
    print("wrote %s" % OUT)
    return 0


if __name__ == "__main__":
    sys.exit(main())
