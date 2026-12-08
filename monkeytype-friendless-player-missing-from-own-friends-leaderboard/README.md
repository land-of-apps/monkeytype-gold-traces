# Monkeytype: a player with no friends is missing from their own friends leaderboard

<!-- cover:start -->
## At a glance

Monkeytype (a typing-test site) has a friends-only leaderboard meant to show the player and their accepted friends. Its database query starts from the player's friend rows and adds the player's own id later. A player with no friends matches no row, so their own id is never added: they vanish from their own friends leaderboard (count 0, empty list, no rank), though they are on the all-time board. PR 7837 changed the end of this query and left the start as it was. **Data correctness, database queries.** Novel, latent on BASE and unchanged by HEAD.

![What goes wrong](diagrams/issue-flow.svg)

## What the recordings show

Every call, query and exception below is from the AppMap recordings committed in this folder. The boxes quote the source line behind each step. Drawn with the `appmap-diagram` skill from getappmap/skills; the notes behind them are in [`diagrams/`](diagrams/), so they can be drawn again.

**No friends** (HEAD `2f7b439c2`): `aggregateWithAcceptedConnections` finds no friend rows, so the pipeline returns nothing and `getCount` returns 0. The test fails.

![sequence-no-friends](diagrams/sequence-no-friends.png)

**One friend** (HEAD `2f7b439c2`): the same pipeline now has a friend row to start from, adds the player, and returns two entries.

![sequence-one-friend](diagrams/sequence-one-friend.png)

## Reproduce it

```sh
./reproduce.sh            # rebuild both commits and compare the committed recordings
RECORD=1 ./reproduce.sh   # also re-run the tests and re-record
```

Full requirements and steps: [Reproduce the review](#reproduce-the-review).

---
<!-- cover:end -->

track          novel, latent on BASE and unchanged by HEAD; still on upstream master when reviewed
    upstream       monkeytype/monkeytype
    what it is     Typing test website: accounts, results, all-time leaderboards, and since 2026 a
                   "friends only" view of each leaderboard (the player and their accepted connections)
    stack          TypeScript, Express (ts-rest), MongoDB (Node driver, aggregation pipelines), Redis,
                   vitest with Testcontainers, Node 24, pnpm 11 monorepo (turbo)
    BASE           f5cb8e2c4   master before the change (committed 2026-05-11 14:29:35 UTC)
    HEAD           2f7b439c2   master after the change, the squash commit of pull request 7837 (2026-05-12 11:54:48 UTC)
    PR under review "fix(backend): optimize leaderboard counts and PB/log updates", a performance change:
                   count with $count instead of fetching ids, one updateOne for a personal best instead of two,
                   a debug console.log removed
    finding        latent on BASE, unchanged by HEAD, not the subject of the PR: the friends-only count,
                   page and rank are computed over the player's accepted connections, and a player with
                   none gets count 0, an empty page and no rank, though the code intends to include them
    queue          evlawler/appmap-rules, monkeytype row 7837

The review of HEAD against BASE is in [REVIEW.md](REVIEW.md), written as the review the pull
request would have received before merge. This README records how it was produced, one
section per stage of the [protocol](../PROTOCOL.md). The queue row expected the PR's own
optimisation to be checked; that is confirmed, and the probe written to check it found the
defect the PR walked past.

## What the application does

`GET /leaderboards?friendsOnly=true` and `GET /leaderboards/rank?friendsOnly=true` show a
signed-in player where they stand among their friends. `LeaderboardsDal.get`, `getCount` and
`getRank` all go through `connections.aggregateWithAcceptedConnections`, which starts from
the `connections` collection (accepted rows where the player is initiator or receiver),
projects the other party's uid, then, in the code's words, "we want to fetch the data for our
uid as well, add it to the list of documents", and looks the uids up in the leaderboard
collection.

## Stage 0: prerequisites, before AppMap

- Build: `pnpm install --frozen-lockfile`, then `pnpm turbo run build
  --filter=@monkeytype/backend...`. Green on both worktrees (6 tasks each,
  `files/evidence/step0-build.txt`).
- The project's own tests: `pnpm vitest run --project=integration-isolated`, the
  leaderboard DAL suite, starts `mongo:5.0.13` and `redis:6.2.6` through Testcontainers, 16
  tests pass (`baseline-isolated-base-2026-09-22.txt`).
- App starts and answers a real request: `node dist/server.js` with `BYPASS_FIREBASE=true`
  against a local MongoDB 7 and Redis, `GET /` 200, `GET /psas` 200,
  `GET /leaderboards?...&pageSize=10` 200 with `count: 0` (`step0-server-start-base.txt`).
- The recorded tests reach the code without mocks: the integration projects rebind
  `src/init/db` to the Testcontainers database and mock only the logger, swagger-stats and
  firebase-admin. The DALs and their aggregation pipelines run against real MongoDB.

All four held, so AppMap was set up.

## Stage 1: where the change is

Three files, all in `backend/src/dal`: `leaderboards.ts` (`getCount` with a friends uid
ends the pipeline with `$count: "total"` instead of `$project: {_id}` and `.length`),
`user.ts` (`checkIfPb` writes `personalBests` and `lbPersonalBests` in one `updateOne`),
`logs.ts` (a `console.log` removed). No test in the PR.

## Stage 2: the baseline on BASE

**Recording depth.** `appmap.yml` (`files/appmap.yml`, the one from the 8087 case) records
`backend/src` and `packages/util/src`, MongoDB driver shallow, the configuration
deep-merge leaves excluded.

**What was recorded.** Both of the project's integration projects on BASE: `integration`,
12 files, 191 tests, 192 recordings; `integration-isolated`, 1 file, 16 tests, 17 recordings
(`files/evidence/baseline-*-2026-09-22.txt`).

## Stage 3: apply the change

Same `appmap.yml`, same probe, same containers and agent on HEAD.

## Stage 4: review the drift and the coverage

Changed symbols reached (`files/evidence/7837-base-changed-symbol-coverage.txt`):
`leaderboards.getCount` in 2 of 209 recordings (both in the isolated leaderboard suite, one of
them the friends-only test with two accepted friends), `user.checkIfPb` in 0, `logs.addImportantLog`
in 6. The compare over `should_get_for_friends_only` shows the pipeline drift exactly:
`... $replaceRoot, $project` on BASE, `... $replaceRoot, $count` on HEAD, same value 3
(`files/traces/{base,head}/baseline_should_get_for_friends_only.appmap.json`). The PB write
had no coverage. Stage 5 was required for `checkIfPb`, and for the boundary of the count
that the existing test does not touch: a player with no connections.

## Stage 5: go deep on that area, on both branches

`files/leaderboard-friends-count.isolated.spec.ts`, placed in the project's
`integration-isolated` project, against the real DAL and the suite's MongoDB. Four scenarios:

1. two players on the board, no connections: `getCount(..., me.uid)` expected 1;
2. same setup: `get(..., friendsOnlyUid=me.uid)` and `getRank(..., friendsOnly)`: expected one entry, mine, and
   `friendsRank: 1` (rank asserted first);
3. three players, one accepted connection: `getCount` expected 2;
4. `checkIfPb` with a new 60s best: `personalBests` and `lbPersonalBests` both stored.

BASE: `2 failed | 2 passed`, scenarios 1 and 2, `expected +0 to deeply equal 1` and
`expected null to deeply equal ObjectContaining{…}`. HEAD: the same two fail the same way.
Same result without the agent on both sides
(`files/evidence/no-agent-control-{base,head}-2026-09-22.log`). Scenarios 3 and 4 pass on
both sides.

## Stage 6: compare and review

`files/tree.py` prints the DAL calls under review with their return values and the MongoDB
operations underneath (`files/evidence/{base,head}-*-tree.txt`). Scenario 1:

    BASE   leaderboards.getCount -> 0
             connections.aggregateWithAcceptedConnections -> []
               mongodb.aggregate [$match, $project, $group, $project, $unwind, $replaceRoot, $lookup, $match, $replaceRoot, $project]
    HEAD   leaderboards.getCount -> 0
             connections.aggregateWithAcceptedConnections -> []
               mongodb.aggregate [$match, $project, $group, $project, $unwind, $replaceRoot, $lookup, $match, $replaceRoot, $count]

The pipeline runs on `connections`. Its first stage `$match`es the player's accepted rows;
with none, nothing reaches the `$group` that is supposed to append the player's own uid, so
the `$lookup` into the leaderboard never happens and every friends-only query returns
nothing. With one connection (scenario 3) the group runs and the player is included, count 2.

Scenario 4 shows the PR's second change: `user.checkIfPb` issues two `updateOne` on BASE and
one on HEAD, same stored document.

The review is [REVIEW.md](REVIEW.md). One finding, latent on BASE, unchanged by HEAD, outside
the PR's diff but inside the function it optimises. Intended behaviour confirmed for the count
and the PB write. No unintended change.

**Which stage made the bug visible.** Stage 5. The project's only friends-only test gives the
player two friends. The probe asked the boundary the count's author did not, and the trace
shows why the answer is 0: the pipeline's own document count is zero before the step that adds
the player.

**Not an artifact of tracing.** The same probe under plain `pnpm vitest` gives the same
pass/fail on both sides.

## What the environment could not show

The HTTP layer. The probe is at the DAL, where the existing leaderboard suite lives; the
controller passes `friendsOnlyUid` straight through (`backend/src/api/controllers/leaderboard.ts`)
and was answered by the running server at step 0 but not recorded with a signed-in friendless
player. The frontend's handling of `count: 0, entries: []` was not observed.

## Tool limitations met

- The recordings carry no `parent_id` for nested calls, so `files/tree.py` nests by event
  order.
- Aggregation pipeline stages are recorded as `[Object]` past the first level, so the stage
  names are visible in the trace and their contents are read from the source.

## What is in this folder

    REVIEW.md                    the AppMap behavioral review, findings first
    reproduce.sh                 unattended: preflight, both worktrees built, step 0 integration test,
                                 probe under appmap-node, call tables per side (AGENT=0 for the no-agent control)
    bin/preflight.sh             dependency check run first by reproduce.sh
    files/appmap.yml             the recorder configuration
    files/leaderboard-friends-count.isolated.spec.ts   the stage 5 probe
    files/manifest.yaml          gold-trace entries for the four scenarios and the baseline test
    files/tree.py                DAL calls under review, return values, MongoDB operations
    files/traces/{base,head}/    the four probe recordings and baseline_should_get_for_friends_only
    files/evidence/              step 0 logs, baseline summaries, coverage count, call tables,
                                 probe output with and without the agent, dated 2026-09-22

Nothing here is sent to the upstream project. The probe and configuration are added on top
of two of its existing commits in local worktrees.

## Reproduce the review

Needs Linux x86_64 with Docker, Node 24, pnpm, git, python3, and network to github.com, the
npm registry and Docker Hub. About 10 minutes.

    git clone https://github.com/evlawler/goldtrace-examples
    cd goldtrace-examples/monkeytype-friendless-player-missing-from-own-friends-leaderboard
    ./reproduce.sh

Expected: `2 failed | 2 passed` on both sides, `getCount -> 0` and `get -> []` for the player
with no connections, one `updateOne` under `checkIfPb` on HEAD against two on BASE. Then
`AGENT=0 ./reproduce.sh` for the same pass/fail with no agent.

Repositories, commits and pull request numbers are named. The people who wrote them are not.

Copyright 2026 Elizabeth Lawler. CC BY 4.0.
