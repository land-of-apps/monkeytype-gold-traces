# Monkeytype: an IPv6 client gets a fresh rate-limit window with every address it owns

<!-- cover:start -->
## At a glance

Monkeytype limits how many requests one client can make. The limit was keyed on the client's full IP address. A home or cloud IPv6 connection owns billions of addresses, so a client that hit the limit could simply switch to the next address and get a fresh allowance. PR 8087 keys IPv6 clients on their network block (/56) instead. **Security, resiliency, web requests.** Control case: the defect is on BASE and HEAD fixes it.

![What goes wrong](diagrams/issue-flow.svg)

## What the recordings show

Every call, query and exception below is from the AppMap recordings committed in this folder. The boxes quote the source line behind each step. Drawn with the `appmap-diagram` skill from getappmap/skills; the notes behind them are in [`diagrams/`](diagrams/), so they can be drawn again.

**Before** (BASE `cef0297ac`, requests 11 and 12 of the recording): the 11th request from `::1` is refused, but the key is the full address, so the 12th from `::2` gets a fresh allowance and is served (200). The test fails.

![sequence-base](diagrams/sequence-base.png)

**After** (HEAD `018e17198`, requests 11 and 12 of the recording): both requests are keyed `2001:db8:b::/56`, so the 12th request from the second address is refused too (429).

![sequence-head](diagrams/sequence-head.png)

## Reproduce it

```sh
./reproduce.sh            # rebuild both commits and compare the committed recordings
RECORD=1 ./reproduce.sh   # also re-run the tests and re-record
```

Full requirements and steps: [Reproduce the review](#reproduce-the-review).

---
<!-- cover:end -->

track          control, known defect, HEAD is the fix; the review found it blind on BASE
    upstream       monkeytype/monkeytype
    what it is     Typing test website: accounts, results, leaderboards, a public REST API with
                   per-client rate limits on every route (express-rate-limit, in-memory store)
    stack          TypeScript, Express (ts-rest), MongoDB (Node driver), Redis, vitest with
                   Testcontainers, Node 24, pnpm 11 monorepo (turbo)
    BASE           cef0297ac   master before the fix (committed 2026-06-17 15:46:04 UTC)
    HEAD           018e17198   master after the fix, the squash commit of pull request 8087 (15:46:50 UTC)
    bug documented 17 Jun 2026, as a library warning ("fix warning shown by express rate limit")
    bug fixed      17 Jun 2026, pull request 8087
    kind           per-client limit keyed on something the client chooses: the full IPv6 address,
                   of which one host has 2^64
    queue          evlawler/appmap-rules, monkeytype row 8087

The review of HEAD against BASE is in [REVIEW.md](REVIEW.md), written as the review the pull
request would have received before merge. This README records how it was produced, one
section per stage of the [protocol](../../PROTOCOL.md). The change under review is a fix, so
the defect is present on BASE and gone on HEAD. The pull request describes it as silencing a
warning; the recordings show what the warning was about.

## What the application does

Every API route carries a rate limit from `packages/contracts/src/rate-limit` (for example
`userCheckName`, 60 per minute, `userSignup`, 2 per day). Unauthenticated requests are
counted per client address, read from `cf-connecting-ip` (Cloudflare), then
`x-forwarded-for`, then the socket. Authenticated requests are counted per uid. When the
window is full the route answers 429 "Request limit reached".

## Stage 0: prerequisites, before AppMap

- Build: `pnpm install --frozen-lockfile`, then `pnpm turbo run build
  --filter=@monkeytype/backend...`. Green on both worktrees (6 tasks each,
  `files/evidence/step0-build.txt`).
- The project's own tests: `pnpm vitest run --project=integration
  __tests__/__integration__/dal/config.spec.ts` starts `mongo:5.0.13` and `redis:6.2.6`
  through Testcontainers and passes (`step0-integration-test-base.txt`).
- App starts and answers a real request: `node dist/server.js` with `BYPASS_FIREBASE=true`
  against a local MongoDB 7 and Redis, `GET /` 200, `GET /psas` 200, and the route the probe
  uses, `GET /users/checkName/ratelimitprobe` with a `cf-connecting-ip` header, 200
  (`step0-server-start-base.txt`).
- The recorded tests reach the code without mocks: the integration project rebinds
  `src/init/db` to the Testcontainers database and mocks only the logger, swagger-stats and
  firebase-admin. The middleware chain, the rate limiter and its store, the controller and the
  `users`/blocklist lookups run unmodified against real MongoDB.

All four held, so AppMap was set up.

## Stage 1: where the bug is

The diff is one function, `getKey` in `backend/src/middlewares/rate-limit.ts`: the client
address is now passed through express-rate-limit's `ipKeyGenerator`, which maps an IPv6
address to its /56 network and leaves IPv4 alone. The pull request says only "fix warning
shown by express rate limit" and links the library's `ERR_ERL_KEY_GEN_IPV6` page.

This knowledge chose BASE and HEAD and was used again only at stage 6 to judge the result.

## Stage 2: the baseline on BASE

**Recording depth.** `appmap.yml` (`files/appmap.yml`) records `backend/src` and
`packages/util/src`, with the MongoDB driver shallow so each collection call is one event.
Four leaves are excluded: the configuration deep-merge's `isPlainObject`, `identity`, `merge`
and `arrays.f`, which ran 3,800 times per recording before the exclusion (2.6 MB per
recording, 0.6 MB after) and are not on the path under review.

**What was recorded.** The project's whole integration project on BASE: 12 files, 191 tests,
all passed under the agent, 192 recordings (`files/evidence/baseline-base-2026-09-22.txt`).

## Stage 3: apply the change

Same `appmap.yml`, same probe, same containers and agent on HEAD.

## Stage 4: review the drift and the coverage

Changed symbol reached by the recordings: `rate-limit.getKey` in 0 of 192 baseline
recordings (`files/evidence/8087-base-changed-symbol-coverage.txt`). The project's
integration tests exercise the DALs, not the HTTP routes, so no recording passes through the
rate limiter. A compare of the two baselines would say "0 changed". Stage 5 was required.

## Stage 5: go deep on that area, on both branches

`files/rate-limit-ipv6-subnet.spec.ts`, placed in the project's integration project, sends
`GET /users/checkName/:name` (public, `userCheckName` limiter) to the real Express app with
a `cf-connecting-ip` header, the way requests arrive behind Cloudflare. The suite runs with
`MODE=dev`, which multiplies every limit by 100, so the probe lowers this one limit to 10 per
minute through the contracts module; the key generator is untouched. Three scenarios:

1. eleven requests from one address: ten 200s, then 429;
2. fill the window of `2001:db8:b::1`, then one request from `2001:db8:b::2`, the next address
   of the same /64, expected 429;
3. fill the window of `2001:db8:c::1`, then one request from `2001:db8:1c00::1`, another /56,
   expected 200.

BASE: `1 failed | 2 passed`, scenario 2, `expected 200 to be 429`. HEAD: `3 passed`. Same
result without the agent on both sides
(`files/evidence/no-agent-control-{base,head}-2026-09-22.log`). The BASE run also prints the
library's `ERR_ERL_KEY_GEN_IPV6` validation error at start-up; HEAD prints none.

## Stage 6: compare and review

`files/tree.py` prints one line per request with the address sent, the key `getKey`
returned (recorded as its return value) and the status. Scenario 2
(`files/evidence/{base,head}-keeps_refusing_..._-tree.txt`):

    BASE   1..10  ip=2001:db8:b::1  key='2001:db8:b::1'    -> 200
           11     ip=2001:db8:b::1  key='2001:db8:b::1'    -> 429  customHandler
           12     ip=2001:db8:b::2  key='2001:db8:b::2'    -> 200          test failed
    HEAD   1..10  ip=2001:db8:b::1  key='2001:db8:b::/56'  -> 200
           11     ip=2001:db8:b::1  key='2001:db8:b::/56'  -> 429  customHandler
           12     ip=2001:db8:b::2  key='2001:db8:b::/56'  -> 429  customHandler   test passed

Scenarios 1 and 3 have the same statuses on both sides, and differ only in the key string.

The review is [REVIEW.md](REVIEW.md). One finding, latent on BASE and fixed by the change.
Intended behaviour confirmed, including the negative case. No unintended change. One
coverage gap named.

**Which stage made the bug visible.** Stage 5. No project test reaches the rate limiter, and
the pull request adds none. The probe, asserting on the limiter's answer to a neighbouring
address, failed on BASE and passed on HEAD, and the trace shows the key each side stored the
client under.

**Not an artifact of tracing.** The same probe run under plain `pnpm vitest`, no
`appmap-node`, gives the same pass/fail on both sides.

## What the environment could not show

The limit at production size. The suite forces `MODE=dev` (the backend exits at start-up
without it unless the private anticheat module is present), so the probe lowers one limit
instead of sending 6,001 requests. The counting and the key are the same code at either
size. A real client behind Cloudflare, with the header set by the proxy rather than the test,
is also not recorded; the header is read by the same three-way fallback on both sides.

## Tool limitations met

- `exclude:` in `appmap-node` matches a function by bare name, so `merge` and `identity`
  are excluded wherever they appear under `backend/src`; both are only defined in the two
  utility files the exclusion was aimed at.
- The recordings carry no `parent_id` for nested calls, so `files/tree.py` groups calls by
  the HTTP request that precedes them in event order.
- The MongoDB hook attributes driver calls to the calling file (`users.findOne`), not to a
  collection class.

## What is in this folder

    REVIEW.md                    the AppMap behavioral review, findings first
    reproduce.sh                 unattended: preflight, both worktrees built, step 0 integration test,
                                 probe under appmap-node, per-request tables per side
                                 (AGENT=0 for the no-agent control)
    bin/preflight.sh             dependency check run first by reproduce.sh
    files/appmap.yml             the recorder configuration
    files/rate-limit-ipv6-subnet.spec.ts   the stage 5 probe
    files/manifest.yaml          gold-trace entries for the three scenarios
    files/tree.py                one line per request: address sent, key stored, status
    files/traces/{base,head}/    recordings: stops_the_request_after_the_limit_from_one_address,
                                 keeps_refusing_a_second_address_in_the_same_-64_after_the_first_is_exhausted,
                                 still_serves_an_address_in_a_different_-56
    files/evidence/              step 0 logs, baseline summary, coverage count, per-request tables,
                                 probe output with and without the agent, dated 2026-09-22

Nothing here is sent to the upstream project. The probe and configuration are added on top
of two of its existing commits in local worktrees.

## Reproduce the review

Needs Linux x86_64 with Docker, Node 24, pnpm, git, python3, and network to github.com, the
npm registry and Docker Hub. About 10 minutes.

    git clone https://github.com/evlawler/goldtrace-examples
    cd goldtrace-examples/monkeytype-ipv6-client-escapes-rate-limit
    ./reproduce.sh

Expected: BASE `1 failed | 2 passed` with request 12 of scenario 2 at 200 under its own
key; HEAD `3 passed` with request 12 at 429 under the `/56` key. Then `AGENT=0 ./reproduce.sh`
for the same pass/fail with no agent.

Repositories, commits and pull request numbers are named. The people who wrote them are not.

Copyright 2026 Elizabeth Lawler. CC BY 4.0.
