# Monkeytype PR #7837, reviewed from its runtime behavior

**Verdict: the PR's optimisations do what they say, and the function it optimises has a
defect it leaves in place: a player with no accepted friends is absent from their own
friends-only leaderboard (count 0, no entries, no rank).** ⚫ on base, ⚫ on head, not
introduced by this PR and not its subject. No 🔴. One coverage gap named below.

| | |
| --- | --- |
| Upstream | [monkeytype/monkeytype#7837](https://github.com/monkeytype/monkeytype/pull/7837) "fix(backend): optimize leaderboard counts and PB/log updates", squash-merged 2026-05-12 11:54 UTC |
| Base (2026-05-11 14:29:35 UTC) | `f5cb8e2c42147bae6ffa0f5cb02923c6fc24e8b5`, master before the PR |
| Head (2026-05-12 11:54:48 UTC) | `2f7b439c27fed85cacefc07710075171d1f74f4a`, master after the PR |
| Recorded on | 2026-09-22, both revisions on the same machine, same MongoDB 5.0.13 and Redis 6.2.6 containers, same agent, once with the agent and once without per side |
| Diff | 3 files in `backend/src/dal`: `leaderboards.ts` (+9/-8 in `getCount`), `user.ts` (+8/-11 in `checkIfPb`), `logs.ts` (-1), no test |
| Stack | TypeScript, Express (ts-rest), MongoDB (Node driver, aggregation pipelines), vitest with Testcontainers, Node 24, pnpm 11, appmap-node 2.27.0 |
| Recorded | the leaderboard and user DALs against the suite's MongoDB container: `LeaderboardsDal.update/get/getCount/getRank`, `connections.aggregateWithAcceptedConnections`, `UserDal.checkIfPb`, every driver call underneath |

## The finding in one paragraph

The friends-only leaderboard is meant to show the player and their accepted connections.
All three friends-only reads (`get`, `getCount`, `getRank`) run
`connections.aggregateWithAcceptedConnections`, a pipeline over the `connections` collection
whose first stage matches the player's accepted rows, whose `$group` stage then appends the
player's own uid ("we want to fetch the data for our uid as well"), and whose `$lookup` joins
the leaderboard. A player with no accepted connections matches no row, so the `$group` has
no input and produces no document, the player's uid is never appended, and the lookup never
runs: `getCount` returns 0, `get` returns `[]`, `getRank` returns null. The player has a
leaderboard entry (the all-time view shows it) and disappears the moment the filter is
switched to friends. With one connection the group runs and the player is included. The PR
under review rewrote the tail of this pipeline for `getCount` and did not reach its head; the
behaviour is identical on both sides.

## Base 2026-05-11 ⚫ defect present, head 2026-05-12 ⚫ unchanged

### What the trace shows

`files/tree.py` on `counts_a_player_with_no_friends_as_one_entry_on_their_own_friends_leaderboard`
(`files/evidence/{base,head}-counts_a_player_with_no_friends_..._-tree.txt`), two players on
the board, no connections:

```
base
  leaderboards.getCount -> Promise { 0 }
    connections.aggregateWithAcceptedConnections -> Promise { [] }
      mongodb.aggregate [ $match, $project, $group, $project, $unwind, $replaceRoot, $lookup, $match, $replaceRoot, $project ]
head
  leaderboards.getCount -> Promise { 0 }
    connections.aggregateWithAcceptedConnections -> Promise { [] }
      mongodb.aggregate [ $match, $project, $group, $project, $unwind, $replaceRoot, $lookup, $match, $replaceRoot, $count ]
```

and on `lists_and_ranks_a_player_with_no_friends_...`, same setup: `leaderboards.get -> []`,
`leaderboards.getRank -> null`, one aggregate each returning nothing. With one accepted
connection (`counts_the_player_and_one_accepted_friend_as_two`), the same pipeline returns
two documents, the friend and the player, on both sides.

### How it surfaces

The intended behaviour, written as a test in the project's own `integration-isolated` vitest
project (`files/leaderboard-friends-count.isolated.spec.ts`):

```
× counts a player with no friends as one entry on their own friends leaderboard
AssertionError: expected +0 to deeply equal 1
× lists and ranks a player with no friends on their own friends leaderboard
AssertionError: expected null to deeply equal ObjectContaining{…}
Tests  2 failed | 2 passed (4)
```

identical on base and head, with the agent and without it
(`files/evidence/probe-{base,head}-2026-09-22.log`, `no-agent-control-{base,head}-2026-09-22.log`).

Consequence: `GET /leaderboards?friendsOnly=true` answers `count: 0, entries: []` and
`GET /leaderboards/rank?friendsOnly=true` answers `null` for every signed-in player whose
connections list is empty or entirely pending, although they hold a place on the board. The
controller passes the uid through unchanged (`backend/src/api/controllers/leaderboard.ts`),
so the HTTP answer is the DAL's answer. The same helper serves `user.ts` profile ranks with
the friends flag.

## Intended, confirmed by a recording ✅

- `getCount` with a friends uid returns the same number on both sides (3 in the project's own
  `should_get_for_friends_only`, 2 in the probe's one-friend scenario); the pipeline ends in
  `$count` on head where base fetched projected ids and took `.length`.
- `checkIfPb` with a new best stores `personalBests` and `lbPersonalBests` with one
  `updateOne` on head where base issued two; the stored document is the same
  (`stores_the_new_personal_best_and_its_leaderboard_entry_together`).
- Every other call in the recordings (`addUser`, `getUser`, `update`, the `$bucket`/`$merge`
  leaderboard build) is the same on both sides.

## Unintended 🔴

None found.

## Security

None. The friends filter is a view, not an authorization boundary, and the missing player is
the caller.

## Coverage and limits

- The project's one friends-only test gives the player two friends, so the pipeline's empty
  input is never exercised by the suite; `getCount` is reached by 2 of 209 baseline recordings
  and `checkIfPb` by none (`files/evidence/7837-base-changed-symbol-coverage.txt`). The PR
  adds no test. A gold-trace compare over the suite shows the `$project` to `$count` drift and
  nothing else.
- The probe is at the DAL, where the existing leaderboard suite lives; the HTTP routes were
  not recorded with a signed-in friendless player, and the frontend's rendering of an empty
  friends board was not observed.
- The `checkIfPb` scenario asserts the stored document, not atomicity under a concurrent
  reader, which the one-write change is meant to protect.

## Reproduce

`reproduce.sh` in this directory: two worktrees, install, build, the project's own isolated
leaderboard suite as step 0 on each side, then the probe under `appmap-node` and the call
tables. `AGENT=0 ./reproduce.sh` is the no-agent control. Recordings for both sides are
under `files/traces/`.

Copyright 2026 Elizabeth Lawler. CC BY 4.0.
