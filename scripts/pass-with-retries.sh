#!/usr/bin/env bash
# ONE PASS OF THE READER, RETRIED ONLY WHEN A RETRY CAN HELP, AND ONLY WHEN IT
# FITS.
#
#   bash scripts/pass-with-retries.sh <label> <seconds this caller can spend>
#
# Exit: 0 the pass published
#       1 reading failed on every attempt that fitted
#       3 the pass read the boards but the push was refused
#
# There was a 4 -- "published, but the Emmert sites were not told" -- until
# 2026-09-21, when the pass stopped telling them at all. See the tail of
# scripts/one-pass.sh.
#
# WHY THIS FILE EXISTS, 2026-09-20.
#
# The same three-attempt loop was written out three times -- the read job and
# the backup job in poll.yml, and the watchdog -- and all three had the same two
# faults, which between them turned every failed pass into a 33-minute red run.
#
# 1. THE ATTEMPTS DID NOT FIT THEIR OWN CEILINGS. Three attempts of `timeout 8m`
#    is 24 minutes of attempts. The read job's ceiling is 20, the backup's and
#    the watchdog's are 12. So the last attempt could never finish, GitHub
#    killed the job instead, and a job killed by its ceiling runs none of its
#    remaining steps. The backup job's email and its "Say so, out loud" issue
#    come after its recovery step: on every one of the ~20 red runs a day since
#    09-07 the backup was killed at 12m0s first, so neither ever fired. Measured
#    from the run pages: read 15m18s-19m21s, then backup 12m14s-12m17s,
#    "The job has exceeded the maximum execution time of 12m0s", every time.
#
# 2. EVERY FAILURE WAS TREATED AS A FAILED READ. A pass reads 1,094 boards in
#    about six minutes (median 6.6 minutes start to commit over 174 passes,
#    09-19 to 09-20), then commits and pushes. When the PUSH was refused -- a
#    rebase conflict, which is deterministic -- the loop threw the committed
#    work away and read all 1,094 boards again, to hit the same conflict again.
#    Every red run in the two days to 09-20 was that: "rebase failed", three
#    times, then the ceiling. Re-reading other people's boards cannot fix a
#    conflict in our own repository.
#
# So this asks two questions before every attempt: did the last one fail in a
# way another attempt can fix, and is there time for a whole one. A read failure
# (a hang, a network fault) is retried, immediately the first time. A publish
# failure is not. And an attempt that cannot finish inside the caller's budget
# is not started, so the caller always gets its remaining steps back.
set -uo pipefail

# PASS_TIMEOUT WAS 480 (8 MINUTES) AND THE FLEET HAS GROWN PAST IT -- 2026-09-29.
# The 6.5-to-7.3-minute measurement above is from 09-19/09-20, over 1,094
# boards, before rounding_audit.mjs, the directory/coverage bake, and
# merged-all.json existed. The directory is 8,559 elevators over 1,203 sources
# now. Every backup run on 2026-09-29 shows the same shape: poll.mjs finishes
# (the read succeeds, e.g. "1105 ok, 9 refused, 17 broken | wrote 1105"),
# status.mjs/build_directory.mjs/coverage.mjs all run and finish, and then
# `timeout 480s` fires -- at exactly 8:00 from the pass's own start line --
# mid commit-and-push, which throws the whole pass away. It is reported and
# alerted as "the feed is down, not flaky" and reopens the "read X is
# failing" issue, but the read never failed; the wall clock ran out after it.
# Raised with headroom rather than to the exact observed ceiling, because the
# fleet is still growing and the failure mode (silently discarding a pass
# that succeeded) is worse than a slightly longer one that finishes.
label="${1:-pass}"
available="${2:?seconds available is required}"
PASS_TIMEOUT="${PASS_TIMEOUT:-600}"   # 10 minutes: see 2026-09-29 note above
SLACK="${PASS_SLACK:-30}"             # what `timeout` and a clean exit need
here="$(cd "$(dirname "$0")" && pwd)"

deadline=$(( $(date +%s) + available ))

# A PASS KILLED AFTER IT COMMITTED IS NOT A FAILED READ. 2026-12-15.
#
# Every red run that day had one shape, read off the job logs (runs 49444476079,
# 49485572225, 49496333276, 49570032752, read and backup jobs alike): the read
# ended at the 360s wall, the rounding worklist took 185-196s, the commit landed
# at +552s to +564s, the push lost the race to another writer, the rebase took
# 29-41s, and `timeout` fired at 600s. In seven of those eight passes the push
# had in fact landed: the rebased commit is on main, stamped seconds before the
# kill. The run still went red, the backup read 2,000 boards again for nothing,
# and a person was emailed about a feed that was fine.
#
# So after a timeout this asks git, not the exit code: did the pass make a
# commit, and is that commit on the remote? If it is, the pass published. If it
# is not, the push it was owed is made now, with what is left of the caller's
# budget, and only if that also fails does the attempt count as a failed read.
REMOTE_TIMEOUT="${NET_TIMEOUT:-60}"
rescue() {
  # $1: the HEAD the attempt started from. Returns 0 when the pass's commit is
  # on the remote, whether it got there before the kill or now.
  local before="$1" after branch left
  [ -n "$before" ] || return 1
  # A git command killed mid-write leaves its lock behind, and nothing else is
  # running in this checkout now that the pass is gone.
  rm -f "$(git rev-parse --git-path index.lock 2>/dev/null)" 2>/dev/null || true
  # Killed mid-rebase: put the branch back on the pass's own commit first.
  if [ -d "$(git rev-parse --git-path rebase-merge 2>/dev/null)" ] ||
     [ -d "$(git rev-parse --git-path rebase-apply 2>/dev/null)" ]; then
    git rebase --abort 2>/dev/null || true
  fi
  after="$(git rev-parse HEAD 2>/dev/null)" || return 1
  [ "$after" != "$before" ] || return 1          # nothing was committed: a real failed read
  branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null)"
  if timeout "$REMOTE_TIMEOUT" git fetch --quiet origin "$branch" 2>/dev/null &&
     git merge-base --is-ancestor HEAD FETCH_HEAD 2>/dev/null; then
    echo "::notice title=$label published before the kill::the pass was stopped at ${PASS_TIMEOUT}s after its commit reached the remote; nothing was lost"
    return 0
  fi
  left=$(( deadline - $(date +%s) - SLACK ))
  [ "$left" -gt 180 ] && left=180
  if [ "$left" -lt 20 ]; then
    echo "::warning title=$label commit not pushed::the pass committed and was stopped before its push, and ${left}s is too little to push it now"
    return 1
  fi
  echo "the pass committed and was stopped before its push landed; pushing it now (${left}s)"
  if timeout "${left}s" bash "$here/commit-and-push.sh" --push-only; then
    echo "::notice title=$label published after the kill::the commit the pass made was pushed after the pass was stopped"
    return 0
  fi
  echo "::warning title=$label commit not pushed::the pass committed, was stopped, and the push after it failed too"
  return 1
}

rc=1
for attempt in 1 2 3; do
  left=$(( deadline - $(date +%s) ))
  if [ "$left" -lt $(( PASS_TIMEOUT + SLACK )) ]; then
    if [ "$attempt" -eq 1 ]; then
      echo "::error title=$label not started::${left}s available and a pass is allowed ${PASS_TIMEOUT}s; the caller's budget is too small to read at all"
    else
      echo "::warning title=$label attempt $attempt not started::${left}s left and a pass is allowed ${PASS_TIMEOUT}s; stopping here so the steps after this one still run"
    fi
    break
  fi

  started_at="$(git rev-parse HEAD 2>/dev/null || true)"
  timeout "${PASS_TIMEOUT}s" bash "$here/one-pass.sh"
  rc=$?
  if [ "$rc" -eq 124 ] && rescue "$started_at"; then
    rc=0
  fi

  case "$rc" in
    0)
      [ "$attempt" -gt 1 ] && echo "$label recovered on attempt $attempt"
      exit 0 ;;
    3)
      echo "::error title=$label published nothing::the boards were read, but the push was refused. Not retried: reading 1,094 boards again cannot fix a refusal in this repository. commit-and-push.sh said why, in the annotation above this one."
      exit 3 ;;
    124)
      echo "::warning title=$label attempt $attempt timed out::killed at ${PASS_TIMEOUT}s" ;;
    *)
      echo "::warning title=$label attempt $attempt failed::exit $rc" ;;
  esac

  if [ "$attempt" -lt 3 ]; then
    # IMMEDIATELY on the first retry. That is the whole point of it.
    back=$(( (attempt - 1) * 20 ))
    [ "$back" -gt 0 ] && sleep "$back"
  fi
done

exit 1
