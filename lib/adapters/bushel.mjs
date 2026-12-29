/* ADAPTER — Bushel's cash-bid board, the `GetBidsList` aggregator.
 *
 * TEN OPERATORS BEHIND ONE SHAPE, AND SEVEN OF THEM ARE CHS REGIONS.
 * Found 2026-08-21 by scripts/discover.mjs across ten Bushel customers:
 *
 *     GET https://api.bushelpowered.com/api/markets/aggregator/bids/v1/GetBidsList
 *
 * IT TOOK FOUR RUNS TO SEE IT, AND THE REASON IS WORTH KEEPING. The signature
 * matched Bushel by HOSTNAME and its `id()` returned {}, so every Bushel
 * response on a page collapsed into one in discover's dedupe -- which keys on
 * the platform plus its identifying facts. All ten pages reported a single
 * "feed": an 899-byte GetMarketsConfig carrying a CME logo and the sentence
 * "Quotes delayed a minimum of ten minutes". The board -- eighty kilobytes of
 * it from CHS Illinois -- was a sibling response that deduped away in silence.
 * Recognising the wrong thing is worse than recognising nothing, because it
 * suppresses the evidence.
 *
 * THE SHAPE — three levels, and the unit lives on the middle one:
 *
 *   { type, meta: { lastUpdated },
 *     locations: [ { id, name,
 *       groups: [ { id, displayName, bidPriceUoM, bidPriceCurrency,
 *         bids: [ { id, bidType, description, bidPrice, basisPrice,
 *                   futuresPrice, futuresSymbol, futuresChange,
 *                   futuresChangeSign, operations } ] } ] } ] }
 *
 * EVERY PRICE IS A STRING. "4.31", "-0.45", "4.7625". They are parsed here and
 * nowhere else.
 *
 * FUTURES ARE CARRIED IN CENTS, because that is what board.mjs's identity
 * check expects: cash(cents) === basis(cents) + futuresPrice. Bushel quotes
 * dollars, so it is multiplied here, once.
 *
 * THEIR CASH IS FLOORED TO THE CENT, MEASURED NOT ASSUMED. Across the 24 rows
 * of CHS Farmers Alliance captured live on 2026-08-21:
 *
 *     cash == basis + futures exactly    12 of 24
 *     cash == ROUND(basis + futures)     18 of 24
 *     cash == FLOOR(basis + futures)     24 of 24
 *
 * residuals {0, 0.25, 0.5, 0.75} -- the eighths remainder and nothing else,
 * the same signature Ag Partners shows. A source on this platform may declare
 * "cashRounding": "floor-cent". ONE BOARD IS NOT EVERY BOARD: measure each
 * operator, and confirm on a second day's prices before enabling. Four Country
 * Partners locations read round-cent at 20:59 and floor-cent at 21:21 on
 * 2026-08-20 from identical row counts.
 *
 * A SECOND, OLDER GENERATION EXISTS AND IS NOT HANDLED HERE.
 * futures.bushelops.com/api/v1/cash-bids serves the same board in snake_case
 * -- current_bid, basis_price, futures_price, symbol, plus real delivery_start
 * and delivery_end dates. Two of the ten use it. No body of it has been
 * captured, so no code is written for it: an adapter for a shape nobody has
 * read is a guess with tests around it.
 *
 * IT IS HANDLED NOW — 2026-08-29, run 90133552278, and only because a WHOLE
 * body was read first. Run 90064858519 got 200 characters of Riceland: one
 * location's opening brace, no `crops`, nothing to write code from. With the
 * dump turned up to 6000, Inco Grain came back COMPLETE at 2951 characters,
 * closing `"meta":{"last_updated":"2026-08-29T14:50:40Z"}` and all. That whole
 * document is fixtures/bushel-incograin-gen2.json and every field name below
 * was read off it. Nothing here is inferred from a field name.
 *
 * THE SECOND SHAPE — nests under `data`, and it is snake_case throughout:
 *
 *   { data: [ { location_id, bushel_location_id, location_name,
 *               sales_series_id,
 *       crops: [ { id, name, market_tick_size,
 *         bids: [ { id, description, symbol, client_group_id,
 *                   delivery_start, delivery_end, expiration_date,
 *                   current_bid, basis_price, futures_price,
 *                   futures_change, futures_change_sign,
 *                   unit_of_measure, futures_unit_of_measure,
 *                   unit_conversion_factor, currency_conversion_rate,
 *                   basis_unit_of_measure, currency, basis_currency,
 *                   futures_currency, premium_percent,
 *                   make_offer_enabled } ] } ] } ],
 *     meta: { last_updated } }
 *
 * `bushel_location_id` IS THE ONE A MANIFEST CARRIES, not `location_id`. Both
 * are in the payload -- 755bf688-2cbd-4824-954b-1f078bd23e35 and 590558 -- and
 * the UUID is the one that matches what the first generation emits and what
 * filterLocation compares against. Read what consumes the value (rule 17).
 *
 * IT CARRIES A FUTURES UNIT, WHICH THE FIRST GENERATION DOES NOT, and that
 * turns out to matter more than anything else here -- see IDENTITY below.
 *
 * MEASURED, NOT ASSUMED: Inco Grain's four rows floor to the cent. Residuals
 * -0.5c, -0.5c, 0c, 0c. Prices are strings in this shape too, and futures are
 * quoted in DOLLARS ("5.3650"), the same as the first generation, so they are
 * multiplied to cents here and nowhere else.
 */

import { BushelRefused } from "./bushel-refused.mjs";
import { rootsFor, MAX_FIT_CENTS, MAX_IMPLIED_SPREAD_CENTS, quoteSourceOf } from "./agricharts.mjs";

/* ── THE 8.0.0 FRONT END: GetPublicBidsList, AND NO FUTURES PRICE — 2026-12-28 ──
 *
 * From 2026-12-23 (first seen in the 15:00 UTC pass) the CHS regions' and
 * Michigan Ag's pages load Bushel's 8.0.0 front end, and it no longer asks
 * GetBidsList. The poll's request lists (run 52372529341, Dec 28) show those
 * pages asking, beside the same GetMarketsConfig:
 *
 *     https://api.bushelpowered.com/api/markets/aggregator/bids/v1/GetPublicBidsList
 *
 * Nothing refused us and nobody blocked us: our reader waited 45 seconds a page
 * for an address the page no longer asks, and on Dec 28 139 boards (CHS and
 * Michigan Ag) were broken. Not every first-generation customer moved: River
 * Country, Synergy, Northside and Meyer Brothers still read on GetBidsList with
 * priced rows on Dec 28 (16 boards, verified at 20:20 UTC), and no request list
 * of theirs has shown the 8.0.0 front end. Both addresses are listened for.
 *
 * THE BODY WAS READ BEFORE THIS WAS WRITTEN. bushel probe run 52407689647
 * (Dec 28, CHS Texoma's page) printed its shape with every value taken out:
 * the same three levels as GetBidsList, key for key, and on every bid
 *
 *     futuresPrice: null, futuresChange: null, futuresChangeSign: null
 *
 * while bidPrice, basisPrice and futuresSymbol ("ZCH27"-style) are still
 * there. The public list names the contract and does not price it. So the
 * check board.mjs runs, cash - basis = futures, has nothing to run on, and a
 * price derived from cash and basis would pass it by construction.
 *
 * THE CHECK IT GETS INSTEAD is the named-contract one StoneHedge and Heartland
 * already use (lib/adapters/stonehedge.mjs, "NAMED CONTRACT, NO PRICE"):
 *   1. the row is per bushel and in US dollars, the units the quotes are in;
 *   2. the symbol's exchange root is one the commodity belongs to (corn ZC,
 *      soybeans ZS, wheat ZW, KE or MW), so a moved column cannot pair corn
 *      cash with a soybean contract;
 *   3. that exact contract is priced in this pass's shared CBOT quotes, and
 *      cash - basis lands within MAX_FIT_CENTS of it;
 *   4. rows on one contract agree with each other within
 *      MAX_IMPLIED_SPREAD_CENTS, since Bushel prices every location off one
 *      futures figure.
 * A minority of failing rows is refused row by row; a majority refuses the
 * board, because a moved column breaks every row. Rows that pass carry
 * VERIFIED_NAMED, which the manifest declares as its identityAlternative.
 * futuresPrice stays null: there is no quote of theirs to carry, and none of
 * ours is put in its place.
 *
 * A row that DOES carry a futures price is untouched by all of this and goes to
 * board.mjs's own identity check, as before. */
export const VERIFIED_NAMED = "bushel:contract-named+quotes-agree";

/* "ZCH27" -> { root: "ZC", code: "H", yy: "27" }. A symbol in any other form
   is not a contract this check can name, and the row is refused by name. */
const SYMBOL = /^([A-Z]{2})([FGHJKMNQUVXZ])(\d{2})$/;
export const parseSymbol = (s) => {
  const m = String(s ?? "").trim().toUpperCase().match(SYMBOL);
  return m ? { root: m[1], code: m[2], yy: m[3], symbol: `${m[1]}${m[2]}${m[3]}` } : null;
};

/* HOW MUCH OF THE BODY TO SHOW. 200 characters is the right default for a
   refusal in a poll log -- enough to recognise what came back, small enough
   that a broken feed cannot bury a run. It is NOT enough to write an adapter
   from, which is what the second generation now needs, so the probe workflow
   can turn it up for one run. The default is unchanged, so nothing that reads
   these messages today reads anything different. */
const DESCRIBE_CHARS = (() => {
  const n = Number(process.env.BUSHEL_DESCRIBE_CHARS);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 200000) : 200;
})();

const describe = (body) => {
  const s = String(body ?? "").trim();
  return `Body was ${s.length} character(s) starting: ${JSON.stringify(s.slice(0, DESCRIBE_CHARS))}`;
};

/* A price is a STRING on this board and an empty one is not zero. */
const num = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

const BUSHELS = "bu";

/* TWO SHAPES, ONE ADAPTER, AND THE CHOICE IS MADE BY WHAT IS THERE.
   Not by the URL: `futures.bushelops.com/api/v1/cash-bids` is where the second
   generation was measured, but the probe reaches both addresses on every page
   and a customer can move between them without telling anybody. The body says
   which it is. */
export function extract(body, sourceUrl, shared = null) {
  let data;
  try { data = JSON.parse(String(body)); }
  catch (e) { throw new BushelRefused(`the response is not JSON (${e.message}). ${describe(body)}`); }

  if (Array.isArray(data?.locations)) return fromGetBidsList(data, body, sourceUrl, shared);
  if (Array.isArray(data?.data)) return fromBushelOps(data, body, sourceUrl);

  throw new BushelRefused(
    `neither Bushel shape: no "locations" array (GetBidsList) and no "data" ` +
    `array (the bushelops cash-bids shape). ${describe(body)}`);
}

/* ---- generation one: api.bushelpowered.com .../GetBidsList --------------- */

function fromGetBidsList(data, body, sourceUrl, shared = null) {
  const locations = data.locations;
  if (!locations.length)
    throw new BushelRefused(`"locations" is empty — this customer returned no board at all. ${describe(body)}`);

  const out = [];
  const unpriced = [];
  let seq = 0, skipped = 0;

  for (const loc of locations) {
    const location = String(loc?.name ?? "").trim();
    const locationId = loc?.id;
    for (const g of loc?.groups ?? []) {
      const commodity = String(g?.displayName ?? "").trim();
      const unit = String(g?.bidPriceUoM ?? "").trim();
      /* Stated per group, beside the unit, and read for the same reason. */
      const currency = String(g?.bidPriceCurrency ?? "").trim() || null;
      /* A row that is not per-bushel must not be able to match a per-bushel
         band by accident. Same rule as dtn-cs: fold the unit into the name so
         DEFAULT_BANDS cannot match it and board.mjs withholds it by name. */
      const perBushel = unit.toLowerCase() === BUSHELS;

      for (const b of g?.bids ?? []) {
        const cash = num(b?.bidPrice);
        const basis = num(b?.basisPrice);
        const fut = num(b?.futuresPrice);
        const delivery = String(b?.description ?? "").trim();
        if (cash == null || basis == null || !delivery || !location || !commodity) {
          skipped++;
          continue;
        }
        /* NO PRICE, A NAMED CONTRACT: the 8.0.0 public list (see the top of
           this file). Held for the named check below; without a symbol there
           is nothing to name, and the row is incomplete as it always was. */
        const symbol = String(b?.futuresSymbol ?? "").trim() || null;
        if (fut == null) {
          if (!symbol) { skipped++; continue; }
          unpriced.push({
            seq: seq++,
            location,
            locationId: locationId == null ? null : String(locationId),
            commodity: perBushel ? commodity : `${commodity} (${unit || "unit unstated"})`,
            delivery,
            cash: Math.round(cash * 10000) / 10000,
            basis: Math.round(basis * 10000) / 10000,
            basisCents: Math.round(basis * 100),
            impliedFuturesCents: Math.round((cash - basis) * 100 * 10000) / 10000,
            currency,
            futures: symbol,
            futuresPrice: null,
            futuresAt: typeof data?.meta?.lastUpdated === "string" ? data.meta.lastUpdated : null,
            futuresFlag: null,
            change: null,
            perBushel,
            identityCheckable: perBushel,
            source: sourceUrl,
            raw: `${location} ${commodity} ${delivery} ${symbol}`,
          });
          continue;
        }
        out.push({
          seq: seq++,
          location,
          locationId: locationId == null ? null : String(locationId),
          commodity: perBushel ? commodity : `${commodity} (${unit || "unit unstated"})`,
          delivery,
          cash: Math.round(cash * 10000) / 10000,
          basis: Math.round(basis * 10000) / 10000,
          basisCents: Math.round(basis * 100),
          currency,
          /* Their CME-style symbol is the only contract identifier the payload
             carries, and it is theirs, not ours. */
          futures: String(b?.futuresSymbol ?? "").trim() || null,
          /* CENTS. board.mjs checks cash === basis + futuresPrice in cents. */
          futuresPrice: Math.round(fut * 100 * 10000) / 10000,
          futuresAt: typeof data?.meta?.lastUpdated === "string" ? data.meta.lastUpdated : null,
          futuresFlag: null,
          change: num(b?.futuresChange) == null ? null
                : Math.round(num(b.futuresChange) * 100 * 10000) / 10000,
          perBushel,
          /* THIS SHAPE CARRIES NO FUTURES UNIT, so the only thing that can be
             said is whether the CASH cell is per bushel. See IDENTITY in the
             second generation below for why the distinction matters. */
          identityCheckable: perBushel,
          source: sourceUrl,
          raw: `${location} ${commodity} ${delivery} ${b?.futuresSymbol ?? ""}`,
        });
      }
    }
  }

  if (unpriced.length) {
    /* A board with priced rows as well publishes those on its own identity
       check when there are no quotes this pass; only the unpriced rows wait. */
    const quotes = shared?.contracts ?? null;
    if (out.length && !(Array.isArray(quotes) && quotes.length)) {
      const unreconciled = unpriced.map((r) => ({ location: r.location, commodity: r.commodity, delivery: r.delivery,
        why: `names ${r.futures} and prints no futures price, and no CBOT quotes were supplied to check it against` }));
      Object.defineProperty(out, "unreconciled", { value: unreconciled, enumerable: false });
    } else {
      const named = checkNamed(unpriced, quotes, { priced: out.length });
      out.push(...named);
      if (named.unreconciled.length)
        Object.defineProperty(out, "unreconciled", { value: named.unreconciled, enumerable: false });
    }
  }
  return finish(out, locations.length, skipped, body);
}

/* THE NAMED-CONTRACT CHECK, for rows that name a contract and print no price.
   Pure: rows and the pass's shared quotes in, the rows that passed out (each
   stamped VERIFIED_NAMED), with the refused ones on `.unreconciled`. Throws
   when there are no quotes, or when most of the BOARD's rows fail: `priced` is
   how many rows of the same board carry a futures price and go to board.mjs's
   own check, so one bad unpriced row on a priced board is refused by itself
   and cannot take the board down with it. Exported for its test. */
export function checkNamed(rows, contracts, { priced = 0 } = {}) {
  if (!Array.isArray(contracts) || !contracts.length)
    throw new BushelRefused(`read ${rows.length} row(s) that name a futures contract and print no futures price `
      + `(Bushel's public bid list), and no CBOT quotes were supplied. cash - basis = futures cannot run on `
      + `them, and a price derived from cash and basis would pass it by construction. The poller reads the `
      + `quote pages once per pass; without them these rows wait.`);
  const bySymbol = new Map(contracts.filter((c) => c?.priced && c.symbol && c.lastCents != null)
    .map((c) => [c.symbol, c]));
  const bad = new Set(), unreconciled = [];
  const refuse = (r, why) => {
    if (bad.has(r)) return;
    bad.add(r);
    unreconciled.push({ location: r.location, commodity: r.commodity, delivery: r.delivery, why });
  };
  for (const r of rows) {
    if (!r.perBushel) { refuse(r, `"${r.commodity}" is not bid per bushel, and the quotes are per bushel`); continue; }
    /* STATED, NOT ASSUMED: the public list states bidPriceCurrency on every
       group (probe run 52407689647). A row that states none is not taken to
       be in dollars. */
    if (!r.currency) { refuse(r, `no currency is stated for this row, and the quotes are in US dollars`); continue; }
    if (r.currency.toUpperCase() !== "USD") { refuse(r, `bid in ${r.currency}, and the quotes are in US dollars`); continue; }
    if (!(r.cash > 0)) { refuse(r, `cash ${r.cash} is not a bid`); continue; }
    const sym = parseSymbol(r.futures);
    if (!sym) { refuse(r, `the contract "${r.futures}" is not a symbol this check can read`); continue; }
    const roots = rootsFor(r.commodity);
    if (!roots) { refuse(r, `no exchange root is known for "${r.commodity}", so its contract cannot be checked`); continue; }
    if (!roots.includes(sym.root)) { refuse(r, `"${r.commodity}" names ${sym.symbol}, which is not a ${roots.join("/")} contract`); continue; }
    const q = bySymbol.get(sym.symbol);
    if (!q) { refuse(r, `the board names ${sym.symbol}, which this pass's quotes do not price`); continue; }
    const d = Math.abs(q.lastCents - r.impliedFuturesCents);
    /* The distance is said in words, not figures: the run log is public and
       carries no exchange futures price (lib/ds45.mjs). */
    if (d > MAX_FIT_CENTS) { refuse(r, `cash minus basis does not land within ${MAX_FIT_CENTS}c of ${sym.symbol} as quoted`); continue; }
    r._quote = q;
  }
  /* Rows on one contract agree with each other: one futures figure prices them all. */
  const byContract = new Map();
  for (const r of rows) if (!bad.has(r)) (byContract.get(r.futures) ?? byContract.set(r.futures, []).get(r.futures)).push(r);
  for (const [symbol, g] of byContract) {
    const v = g.map((r) => r.impliedFuturesCents).sort((a, b) => a - b);
    const mid = v[Math.floor(v.length / 2)];
    for (const r of g) if (Math.abs(r.impliedFuturesCents - mid) > MAX_IMPLIED_SPREAD_CENTS)
      refuse(r, `cash minus basis disagrees with the other ${g.length - 1} row(s) on ${symbol} by more than ${MAX_IMPLIED_SPREAD_CENTS}c`);
  }
  /* A MINORITY OF BAD ROWS IS BAD ROWS; A MAJORITY IS A BAD PARSE. */
  if (bad.size && bad.size * 2 >= rows.length + priced)
    throw new BushelRefused(`${bad.size} of ${rows.length + priced} row(s) on this board (${rows.length} that name a contract `
      + `and print no price) do not fit the CBOT quotes `
      + `(${[...new Set(unreconciled.map((u) => u.why))].slice(0, 3).join("; ")}). A moved column breaks every `
      + `row, so the board is refused.`);
  const kept = rows.filter((r) => !bad.has(r)).map(({ _quote, ...r }) => ({
    ...r, verifiedBy: VERIFIED_NAMED, quoteSource: quoteSourceOf(_quote) }));
  Object.defineProperty(kept, "unreconciled", { value: unreconciled, enumerable: false });
  return kept;
}

/* ---- generation two: futures.bushelops.com/api/v1/cash-bids -------------- */

function fromBushelOps(data, body, sourceUrl) {
  const locations = data.data;
  if (!locations.length)
    throw new BushelRefused(`"data" is empty — this customer returned no board at all. ${describe(body)}`);

  const out = [];
  let seq = 0, skipped = 0;
  const lastUpdated = typeof data?.meta?.last_updated === "string" ? data.meta.last_updated : null;

  for (const loc of locations) {
    const location = String(loc?.location_name ?? "").trim();
    /* THE UUID, NOT THE INTEGER. Both are here; the UUID is what the other
       generation emits and what a manifest is compared against. */
    const locationId = loc?.bushel_location_id;

    for (const c of loc?.crops ?? []) {
      const commodity = String(c?.name ?? "").trim();
      /* `bids: []` is the normal state of a crop that is not being bid on --
         Riceland carries fifteen such crops per location, back to 2022. Not a
         fault and not worth counting as a skip. */
      for (const b of c?.bids ?? []) {
        const cash = num(b?.current_bid);
        const basis = num(b?.basis_price);
        const fut = num(b?.futures_price);
        const delivery = String(b?.description ?? "").trim();
        if (cash == null || basis == null || fut == null || !delivery || !location || !commodity) {
          skipped++;
          continue;
        }

        const unit = String(b?.unit_of_measure ?? "").trim();
        const futUnit = String(b?.futures_unit_of_measure ?? "").trim();
        const perBushel = unit.toLowerCase() === BUSHELS;

        /* IDENTITY — the thing this generation can say and the other cannot.
           `cash === basis + futures` only holds when the two sides are quoted
           in the SAME unit. Riceland's rice is bid per bushel against a futures
           contract quoted per CWT, with unit_conversion_factor 0.450000:
           15.5450 x 0.45 = 6.995, and 5.98 - (-1.02) = 7.00. The identity is
           fine; it just is not an identity between the two printed numbers.
           NO CONVERSION IS APPLIED HERE. One example is not a rule, and a
           conversion invented from a single row would be a guess with a source
           file built on top of it. The row is marked instead, so board.mjs
           withholds it and the probe leaves it out of the rounding evidence
           rather than reporting a 695-dollar residual. */
        const identityCheckable = perBushel && futUnit.toLowerCase() === BUSHELS;

        /* THREE CURRENCY FIELDS, AND THEY HAVE TO AGREE -- 2026-09-06.
           This shape states the currency of the cash, of the basis and of the
           futures separately. A row where they differ is the same shape of
           problem as Riceland's per-CWT futures against a per-bushel cash: the
           subtraction is not between two numbers in the same thing. It is
           marked unreadable rather than guessed at, and `currency` is left null
           so resolveCurrency refuses the board rather than picking one. */
        const cashCur = String(b?.currency ?? "").trim().toUpperCase() || null;
        const basisCur = String(b?.basis_currency ?? "").trim().toUpperCase() || null;
        const futCur = String(b?.futures_currency ?? "").trim().toUpperCase() || null;
        const oneMoney = [basisCur, futCur].every((c) => c == null || c === cashCur);
        const currency = oneMoney ? cashCur : null;

        /* The sign is its own field in this shape. Applied here because it is
           in the payload -- not inferred.
           WORTH A LOOK ONE DAY: generation one has a futuresChangeSign too and
           fromGetBidsList above ignores it. Nobody has captured a DOWN day on
           either shape, so there is nothing to measure yet and nothing is being
           changed on the strength of a hunch. */
        const chg = num(b?.futures_change);
        const sign = Number(b?.futures_change_sign);
        const change = chg == null ? null
          : Math.round(chg * (Number.isFinite(sign) && sign < 0 ? -1 : 1) * 100 * 10000) / 10000;

        out.push({
          seq: seq++,
          location,
          locationId: locationId == null ? null : String(locationId),
          commodity: perBushel ? commodity : `${commodity} (${unit || "unit unstated"})`,
          delivery,
          cash: Math.round(cash * 10000) / 10000,
          basis: Math.round(basis * 10000) / 10000,
          basisCents: Math.round(basis * 100),
          currency,
          futures: String(b?.symbol ?? "").trim() || null,
          futuresPrice: Math.round(fut * 100 * 10000) / 10000,
          futuresAt: lastUpdated,
          futuresFlag: null,
          change,
          perBushel,
          identityCheckable,
          source: sourceUrl,
          raw: `${location} ${commodity} ${delivery} ${b?.symbol ?? ""}`,
        });
      }
    }
  }

  return finish(out, locations.length, skipped, body);
}

function finish(out, locationCount, skipped, body) {
  if (!out.length)
    throw new BushelRefused(
      `${locationCount} location(s) came back but no row carried a location, a commodity, ` +
      `a delivery description, a bid price, a basis and a futures price together ` +
      `(${skipped} incomplete). ${describe(body)}`);
  return out;
}
