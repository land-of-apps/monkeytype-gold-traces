#!/usr/bin/env bash
# Reproduce the base/head recordings for monkeytype/monkeytype PR #8274 (a moderator edits a
# quote while approving it; the stored length is the original text's).
# Needs: Node 24, pnpm (corepack), Docker (the suite starts MongoDB and Redis Testcontainers), git.
# About 10 minutes, most of it pnpm install and two builds.
set -euo pipefail

WORK=${WORK:-$HOME/work/mt-8274}
BASE=b9e6b7ed21f451bfd1943e8cd16d48aaa0c083a6
HEAD=3fe152037fb8f877faf54150ee9fcc8f307b0a13
HERE=$(cd "$(dirname "$0")" && pwd)
AGENT=${AGENT:-1}   # AGENT=0 runs the same probe with no appmap-node (the no-agent control)

"$HERE/bin/preflight.sh"
mkdir -p "$WORK" && cd "$WORK"

# the quotes repository approve() pulls from and pushes to: a local bare repo standing in for
# monkeytype-new-quotes, seeded with two quotes and tagged `seed` so every test starts from it
rm -rf quotes-remote.git quotes-seed monkeytype-new-quotes
git init -q --bare -b master quotes-remote.git
git init -q -b master quotes-seed && mkdir -p quotes-seed/frontend/static/quotes
cp "$HERE/files/seed-english.json" quotes-seed/frontend/static/quotes/english.json
git -C quotes-seed -c user.email=seed@example.com -c user.name=seed add -A
git -C quotes-seed -c user.email=seed@example.com -c user.name=seed commit -qm seed
git -C quotes-seed push -q ../quotes-remote.git master
git -C quotes-remote.git tag seed master
git clone -q quotes-remote.git monkeytype-new-quotes
git -C monkeytype-new-quotes remote add upstream ../quotes-remote.git
git var GIT_COMMITTER_IDENT >/dev/null   # simple-git commits as the caller; a global identity is needed

[ -d monkeytype/.git ] || git clone -q https://github.com/monkeytype/monkeytype.git monkeytype

run_side() { # <name> <sha>
  local name=$1 sha=$2 dir="$WORK/mt-8274-$1"
  echo "== $name $sha"
  [ -d "$dir" ] || git -C monkeytype worktree add -q "$dir" "$sha"
  cd "$dir"
  pnpm install --frozen-lockfile >/dev/null 2>&1 || pnpm install --frozen-lockfile
  pnpm turbo run build --filter=@monkeytype/backend... >/dev/null
  cp "$HERE/files/appmap.yml" backend/appmap.yml
  cp "$HERE/files/new-quotes-approve.spec.ts" backend/__tests__/__integration__/dal/
  cd backend && rm -rf tmp/appmap
  # step 0 on this side: the project's own integration test, real containers, before any recording
  pnpm vitest run --project=integration __tests__/__integration__/dal/config.spec.ts 2>&1 | grep -E "Test Files|Tests " || true
  if [ "$AGENT" = 1 ]; then
    npx appmap-node@2.27.0 pnpm vitest run --project=integration \
      __tests__/__integration__/dal/new-quotes-approve.spec.ts 2>&1 | tee "$WORK/probe-$name.log" | grep -E "✓|×|Tests |expected|Wrote" || true
    mkdir -p "$WORK/traces/$name" && cp tmp/appmap/vitest/*.appmap.json "$WORK/traces/$name/"
    for f in "$WORK/traces/$name"/*.appmap.json; do python3 "$HERE/files/tree.py" "$f" | tail -14; done
  else
    pnpm vitest run --project=integration __tests__/__integration__/dal/new-quotes-approve.spec.ts 2>&1 | tee "$WORK/probe-$name-noagent.log" | grep -E "✓|×|Tests |expected" || true
    [ -d tmp/appmap ] && echo "unexpected: recordings written without the agent" || echo "no recordings written (no agent)"
  fi
  echo "english.json after the run (id, length field, measured text length):"
  python3 -c "import json;print([(q['id'],q['length'],len(q['text'])) for q in json.load(open('$WORK/monkeytype-new-quotes/frontend/static/quotes/english.json'))['quotes']])"
  cd "$WORK"
}

run_side base $BASE
run_side head $HEAD
echo "done. traces under $WORK/traces/{base,head}, logs under $WORK/probe-*.log"
