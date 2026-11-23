#!/usr/bin/env bash
# Reproduce the base/head recordings for monkeytype/monkeytype PR #8166 (deleting an account
# linked to Discord never enqueues the unlink job for the bot).
# Needs: Node 24, pnpm (corepack), Docker (the suite starts MongoDB and Redis Testcontainers), git.
# About 10 minutes, most of it pnpm install and two builds.
set -euo pipefail

WORK=${WORK:-$HOME/work/mt-8166}
BASE=45808f48b93dfff1a667f511555dfd78fdca8f08
HEAD=ee2438fe5bbfd807d8c6befb6acaf90afdb2c430
HERE=$(cd "$(dirname "$0")" && pwd)
AGENT=${AGENT:-1}   # AGENT=0 runs the same probe with no appmap-node (the no-agent control)
PROBE=__tests__/__integration__/api/user-delete-unlinks-discord.spec.ts

"$HERE/bin/preflight.sh"
mkdir -p "$WORK" && cd "$WORK"
[ -d monkeytype/.git ] || git clone -q https://github.com/monkeytype/monkeytype.git monkeytype

run_side() { # <name> <sha>
  local name=$1 sha=$2 dir="$WORK/mt-8166-$1"
  echo "== $name $sha"
  [ -d "$dir" ] || git -C monkeytype worktree add -q "$dir" "$sha"
  cd "$dir"
  pnpm install --frozen-lockfile >/dev/null 2>&1 || pnpm install --frozen-lockfile
  pnpm turbo run build --filter=@monkeytype/backend... >/dev/null
  cp "$HERE/files/appmap.yml" backend/appmap.yml
  mkdir -p backend/__tests__/__integration__/api
  cp "$HERE/files/user-delete-unlinks-discord.spec.ts" backend/$PROBE
  cd backend && rm -rf tmp/appmap
  # step 0 on this side: the project's own integration test, real containers, before any recording
  pnpm vitest run --project=integration __tests__/__integration__/dal/config.spec.ts 2>&1 | grep -E "Test Files|Tests " || true
  if [ "$AGENT" = 1 ]; then
    npx appmap-node@2.27.0 pnpm vitest run --project=integration $PROBE 2>&1 \
      | tee "$WORK/probe-$name.log" | grep -E "✓|×|Tests |expected" || true
    mkdir -p "$WORK/traces/$name" && cp tmp/appmap/vitest/*.appmap.json "$WORK/traces/$name/"
    for f in "$WORK/traces/$name"/*.appmap.json; do python3 "$HERE/files/tree.py" "$f" | grep -E "appmap.json|DELETE|GeorgeQueue|MonkeyQueue|enqueued|user.deleteUser"; done
  else
    pnpm vitest run --project=integration $PROBE 2>&1 | tee "$WORK/probe-$name-noagent.log" | grep -E "✓|×|Tests |expected" || true
    [ -d tmp/appmap ] && echo "unexpected: recordings written without the agent" || echo "no recordings written (no agent)"
  fi
  cd "$WORK"
}

run_side base $BASE
run_side head $HEAD
echo "done. traces under $WORK/traces/{base,head}, logs under $WORK/probe-*.log"
