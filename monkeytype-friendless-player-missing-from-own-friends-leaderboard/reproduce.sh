#!/usr/bin/env bash
# Reproduce the base/head recordings for monkeytype/monkeytype PR #7837 (a player with no friends is
# missing from their own friends leaderboard, latent on both sides).
# Needs: Node 24, pnpm (corepack), Docker (the suite starts MongoDB and Redis Testcontainers), git.
# About 10 minutes, most of it pnpm install and two builds.
set -euo pipefail

WORK=${WORK:-$HOME/work/mt-7837}
BASE=f5cb8e2c42147bae6ffa0f5cb02923c6fc24e8b5
HEAD=2f7b439c27fed85cacefc07710075171d1f74f4a
HERE=$(cd "$(dirname "$0")" && pwd)
AGENT=${AGENT:-1}   # AGENT=0 runs the same probe with no appmap-node (the no-agent control)
PROBE=__tests__/__integration__/dal/leaderboard-friends-count.isolated.spec.ts

"$HERE/bin/preflight.sh"
mkdir -p "$WORK" && cd "$WORK"
[ -d monkeytype/.git ] || git clone -q https://github.com/monkeytype/monkeytype.git monkeytype

run_side() { # <name> <sha>
  local name=$1 sha=$2 dir="$WORK/mt-7837-$1"
  echo "== $name $sha"
  [ -d "$dir" ] || git -C monkeytype worktree add -q "$dir" "$sha"
  cd "$dir"
  pnpm install --frozen-lockfile >/dev/null 2>&1 || pnpm install --frozen-lockfile
  pnpm turbo run build --filter=@monkeytype/backend... >/dev/null
  cp "$HERE/files/appmap.yml" backend/appmap.yml
  cp "$HERE/files/leaderboard-friends-count.isolated.spec.ts" backend/$PROBE
  cd backend && rm -rf tmp/appmap
  # step 0 on this side: the project's own integration test, real containers, before any recording
  pnpm vitest run --project=integration-isolated __tests__/__integration__/dal/leaderboards.isolated.spec.ts 2>&1 | grep -E "Test Files|Tests " || true
  if [ "$AGENT" = 1 ]; then
    npx appmap-node@2.27.0 pnpm vitest run --project=integration-isolated $PROBE 2>&1 \
      | tee "$WORK/probe-$name.log" | grep -E "✓|×|Tests |expected" || true
    mkdir -p "$WORK/traces/$name" && cp tmp/appmap/vitest/*.appmap.json "$WORK/traces/$name/"
    for f in "$WORK/traces/$name"/*.appmap.json; do python3 "$HERE/files/tree.py" "$f" | grep -E "appmap.json|leaderboards\.|user\.checkIfPb|connections\.|^ *mongodb.updateOne" ; done
  else
    pnpm vitest run --project=integration-isolated $PROBE 2>&1 | tee "$WORK/probe-$name-noagent.log" | grep -E "✓|×|Tests |expected" || true
    [ -d tmp/appmap ] && echo "unexpected: recordings written without the agent" || echo "no recordings written (no agent)"
  fi
  cd "$WORK"
}

run_side base $BASE
run_side head $HEAD
echo "done. traces under $WORK/traces/{base,head}, logs under $WORK/probe-*.log"
