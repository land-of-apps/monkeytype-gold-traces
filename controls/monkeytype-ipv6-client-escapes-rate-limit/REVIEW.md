# Monkeytype PR #8087, reviewed from its runtime behavior

**Verdict: the PR is described as silencing a library warning; the recordings show it closes
a rate-limit bypass that was live on base for every IPv6 client.** ⚫→✅ on the one finding,
no 🔴. One coverage gap named below.

| | |
| --- | --- |
| Upstream | [monkeytype/monkeytype#8087](https://github.com/monkeytype/monkeytype/pull/8087) "fix: rate limit keyGenerator", squash-merged 2026-06-17 15:46 UTC |
| Base (2026-06-17 15:46:04 UTC) | `cef0297ac540f1765ee6d904b0b497d32407d43f`, master before the PR |
| Head (2026-06-17 15:46:50 UTC) | `018e17198ab342184ce46704475bf3edb3c74f8a`, master after the PR |
| Recorded on | 2026-09-22, both revisions on the same machine, same MongoDB 5.0.13 and Redis 6.2.6 containers, same agent, once with the agent and once without per side |
| Diff | 1 file: `backend/src/middlewares/rate-limit.ts` (+5/-3 in `getKey()`), no test |
| Stack | TypeScript, Express (ts-rest), express-rate-limit 8.5.2 with its memory store, MongoDB (Node driver), vitest with Testcontainers, Node 24, pnpm 11, appmap-node 2.27.0 |
| Recorded | the real public route `GET /users/checkName/:name` through the real Express app, its middleware chain, the rate limiter and store, the controller and the `users` lookup against the suite's MongoDB container. The client address arrives in `cf-connecting-ip`, as behind Cloudflare. One limit lowered from 60/min to 10/min for the probe |

## The finding in one paragraph

Unauthenticated requests are rate-limited per client, and the client is identified by the
address in `cf-connecting-ip`. On base that address is the key as received. For IPv4 that is
one client. For IPv6, an ISP hands a household a /64 or a /56, that is 2^64 or more addresses,
and a client may send from any of them; each one is a new key with an empty window. The
signup limit (2 per day), the name check (60 per minute) and every other per-address limit
in `packages/contracts/src/rate-limit` can be passed by changing the last bits of the address
between requests. Head keys IPv6 clients on their /56 network (the library's
`ipKeyGenerator`, its recommended default), so all addresses of one allocation share one
window. IPv4 is unchanged.

## Base 2026-06-17 15:46:04 UTC ⚫ defect present, head 2026-06-17 15:46:50 UTC ✅ fixed

### What the trace shows (`GET /users/checkName/ratelimitprobe`, limit 10 per minute)

One line per request, address sent, key `getKey` returned, status
(`files/evidence/{base,head}-keeps_refusing_a_second_address_in_the_same_-64_after_the_first_is_exhausted-tree.txt`):

```
base
  1..10  ip=2001:db8:b::1  key='2001:db8:b::1'    -> 200   users.findOne each
  11     ip=2001:db8:b::1  key='2001:db8:b::1'    -> 429   rate-limit.customHandler
  12     ip=2001:db8:b::2  key='2001:db8:b::2'    -> 200   users.findOne
head
  1..10  ip=2001:db8:b::1  key='2001:db8:b::/56'  -> 200   users.findOne each
  11     ip=2001:db8:b::1  key='2001:db8:b::/56'  -> 429   rate-limit.customHandler
  12     ip=2001:db8:b::2  key='2001:db8:b::/56'  -> 429   rate-limit.customHandler
```

Every request passes `compatibilityCheck`, `context`, `rate-limit.getKey`, the configuration
read and, when admitted, the controller and a `users.findOne`. The only difference between
the two recordings before request 12 is the string `getKey` returns; at request 12 base
admits the request and runs the query, head refuses it (784 events on base, 776 on head).

### How it surfaces

The intended behaviour, written as an integration test in the project's own vitest
integration project (`files/rate-limit-ipv6-subnet.spec.ts`), fills the window from one
address and then asks once from the next address of the same /64. On base:

```
× keeps refusing a second address in the same /64 after the first is exhausted
AssertionError: expected 200 to be 429
Tests  1 failed | 2 passed (3)
```

and, at start-up, the library's own validation:

```
ValidationError: Custom keyGenerator appears to use request IP without calling the
ipKeyGenerator helper function for IPv6 addresses. This could allow IPv6 users to bypass
limits.  code: 'ERR_ERL_KEY_GEN_IPV6'
```

On head all three pass and the validation error is gone, with the agent and without it
(`files/evidence/probe-head-2026-09-22.log`, `no-agent-control-{base,head}-2026-09-22.log`).

Consequence on base: the per-address limits do not bind an IPv6 client. The routes behind them
are the public ones, name availability, signup (2 per day, meant to slow account farming),
leaderboard and quote reads, and the bad-authentication limiter that slows credential
guessing. Each has a real cost on the server (a `users.findOne` per admitted request here)
and a purpose the limit exists for.

## Intended, confirmed by a recording ✅

- Ten requests from one address are admitted and the eleventh refused, on both sides
  (`stops_the_request_after_the_limit_from_one_address`).
- On head, a second address in the same /64 is refused once the first has filled the window;
  the store holds one window under `'2001:db8:b::/56'`.
- An address in another /56 is still served after a neighbour's window is full, on both
  sides (`still_serves_an_address_in_a_different_-56`), so the grouping is the library's /56,
  not the whole prefix.
- The middleware chain, the controller and the database call are the same on both sides for
  every admitted request; the change altered only the key.

## Unintended 🔴

None found on this path.

## Security

This is an authorization-adjacent control: the limiter is what stands between the public
routes and unlimited use. On base it does not apply to IPv6 clients that vary their address.
Head applies the library's default grouping. Nothing else in the middleware chain changed.

## Coverage and limits

- The suite runs with `MODE=dev`, which multiplies every limit by 100, so the probe lowers
  `userCheckName` from 60 to 10 per minute through the contracts module rather than sending
  6,001 requests. The key generator, the store and the handler are unmodified.
- The address comes from the `cf-connecting-ip` header set by the test. Behind Cloudflare the
  proxy sets it; the fallback to `x-forwarded-for` and the socket address is the same code on
  both sides and was not exercised separately.
- The /56 grouping is the library's default and also groups distinct customers of an ISP that
  hands out /64s from one /56. That is a policy choice the PR makes silently; it is noted, not
  counted as a finding.
- None of the project's 192 recorded integration tests reaches `rate-limit.getKey`
  (`files/evidence/8087-base-changed-symbol-coverage.txt`), and the PR adds no test, so a
  gold-trace compare over the project's own suite says "0 changed" for this PR. The probe
  stands as the gold trace for this path (`files/manifest.yaml`).

## Reproduce

`reproduce.sh` in this directory: two worktrees, install, build, the project's own
integration test as step 0 on each side, then the probe under `appmap-node` and the
per-request tables. `AGENT=0 ./reproduce.sh` is the no-agent control. Recordings for both
sides are under `files/traces/`.

Copyright 2026 Elizabeth Lawler. CC BY 4.0.
