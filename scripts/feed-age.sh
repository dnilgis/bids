#!/usr/bin/env bash
# HOW LONG MAIN HAS GONE WITHOUT A COMPLETED READER PASS, IN MINUTES.
#
#   bash scripts/feed-age.sh            prints key=value lines:
#     gen=<data/index.json generated on main>   age=<minutes>
#     behind=true|false   (age >= RECOVER_AFTER_MIN, default 20)
#     stale=true|false    (age >  STALE_AFTER_MIN,   default 90)
#
# WHY THIS DECIDES THE ALERT, 2026-12-15. poll.yml went red and emailed the
# owner, and commented on the "read boyceville is failing" issue, on four runs
# that day (49444476079, 49485572225, 49496333276, 49570032752) while main took
# a bids commit about every ten minutes. A red pass is a fact about one runner.
# What a reader of the feed cares about is whether the feed on main is old, and
# that is one number: data/index.json `generated`, which poll.mjs rewrites on
# every pass and one-pass.sh commits on every pass (watchdog.yml reads the same
# stamp for the same reason).
#
# 90 MINUTES. The Emmert sites hold a price for 14 hours before they show "Call
# for today's price". Ninety minutes is nine missed ten-minute reads, past any
# scheduler gap measured in this repository (the worst ordinary one was 36
# minutes, poll.yml's cron notes), and leaves more than twelve hours to act.
#
# It reads MAIN AS IT IS NOW, fetched, not the commit this run checked out:
# another run, the watchdog or this job's own recovery may have pushed since.
# If the fetch fails it falls back to the checkout, which is older, so a failed
# fetch can only make the answer more alarmed, never less.
set -uo pipefail

STALE_AFTER_MIN="${STALE_AFTER_MIN:-90}"
RECOVER_AFTER_MIN="${RECOVER_AFTER_MIN:-20}"
NOW="${FEED_AGE_NOW:-$(date -u +%s)}"     # a test sets the clock

index=""
branch="${FEED_BRANCH:-main}"
if timeout "${NET_TIMEOUT:-60}" git fetch --quiet --depth=1 origin "$branch" 2>/dev/null; then
  index="$(git show FETCH_HEAD:data/index.json 2>/dev/null)"
fi
if [ -z "$index" ]; then
  echo "::warning title=feed age::could not read data/index.json from origin/$branch; using this checkout's copy, which can only be older" >&2
  index="$(cat data/index.json 2>/dev/null)"
fi

gen="$(printf '%s' "$index" | node -e '
  let t = ""; process.stdin.on("data", (d) => t += d).on("end", () => {
    try { process.stdout.write(String(JSON.parse(t).generated || "")); } catch { /* none */ }
  });')"

if [ -z "$gen" ] || ! then_s="$(date -u -d "$gen" +%s 2>/dev/null)"; then
  # No stamp is not a fresh stamp.
  age=99999
else
  age=$(( (NOW - then_s) / 60 ))
fi

behind=false; [ "$age" -ge "$RECOVER_AFTER_MIN" ] && behind=true
stale=false;  [ "$age" -gt "$STALE_AFTER_MIN" ] && stale=true

echo "gen=$gen"
echo "age=$age"
echo "behind=$behind"
echo "stale=$stale"
