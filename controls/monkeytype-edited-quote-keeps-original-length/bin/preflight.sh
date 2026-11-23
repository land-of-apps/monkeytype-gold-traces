#!/usr/bin/env bash
# Check every dependency by name before anything runs, so a missing tool is never read as a finding.
set -u
fail=0
need() { command -v "$1" >/dev/null 2>&1 || { echo "missing: $1"; fail=1; }; }
need git; need docker; need curl; need python3; need node; need pnpm; need npx
if command -v node >/dev/null 2>&1; then
  v=$(node -v | sed 's/^v//'); case $v in 24.*) ;; *) echo "node 24.x required, found $v (nvm use 24)"; fail=1;; esac
fi
docker info >/dev/null 2>&1 || { echo "docker daemon not reachable (Testcontainers needs it)"; fail=1; }
[ $fail = 0 ] && echo "preflight ok: $(node -v), docker $(docker version --format '{{.Server.Version}}' 2>/dev/null)"
exit $fail
