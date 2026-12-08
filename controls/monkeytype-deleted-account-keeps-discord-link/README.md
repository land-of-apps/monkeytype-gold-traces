# Monkeytype: deleting an account never tells the Discord bot to drop the link

<!-- cover:start -->
## At a glance

Monkeytype can link an account to Discord, where a bot called George gives the user roles. On BASE, deleting the account removed it from every database collection but never told George to drop the Discord link, so the deleted user kept their Discord roles. PR 8166 queues the unlink task. **Data cleanup, other I/O, privacy.** Control case: the defect is on BASE and HEAD fixes it.

![What goes wrong](diagrams/issue-flow.svg)

## What the recordings show

Every call, query and exception below is from the AppMap recordings committed in this folder. The boxes quote the source line behind each step. Drawn with the `appmap-diagram` skill from getappmap/skills; the notes behind them are in [`diagrams/`](diagrams/), so they can be drawn again.

**Before** (BASE `45808f48b`): the deletion clears the user's data and leaderboards and stops; no queue job. The test fails.

![sequence-base](diagrams/sequence-base.png)

**After** (HEAD `ee2438fe5`): after the purges, `unlinkDiscord` builds a George task to drop the link.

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
    what it is     Typing test website: accounts, results, leaderboards, optional link between a
                   Monkeytype account and a Discord account, acted on by a separate bot ("George")
                   through a Redis job queue
    stack          TypeScript, Express (ts-rest), MongoDB (Node driver), Redis with BullMQ, vitest
                   with Testcontainers, Node 24, pnpm 11 monorepo (turbo)
    BASE           45808f48b   master before the fix (committed 2026-06-29 11:07 UTC)
    HEAD           ee2438fe5   master after the fix, the squash commit of pull request 8166 (2026-06-29 11:08 UTC)
    bug documented 29 Jun 2026, in the pull request title
    bug fixed      29 Jun 2026, pull request 8166
    kind           missing side effect on a multi-service path: the account deletion removes the
                   link on the backend's side and never enqueues the job that removes it on the
                   bot's side
    queue          evlawler/appmap-rules, monkeytype row 8166

The review of HEAD against BASE is in [REVIEW.md](REVIEW.md), written as the review the pull
request would have received before merge. This README records how it was produced, one
section per stage of the [protocol](../../PROTOCOL.md). The change under review is a fix, so
the defect is present on BASE and gone on HEAD. Second Monkeytype case, the first recorded
through the HTTP route rather than at the DAL.

## What the application does

A player links their account to Discord (`POST /users/discord/link`). The backend stores
`discordId` on the user document and puts a `linkDiscord` job on the `george-tasks` BullMQ
queue in Redis; the bot consumes it and grants roles. Unlinking (`POST /users/discord/unlink`)
clears the field and enqueues `unlinkDiscord`. Deleting the account (`DELETE /users`) removes
the user document and every collection keyed by the uid, purges the Redis leaderboards, and
deletes the Firebase account.

## Stage 0: prerequisites, before AppMap

- Build: `pnpm install --frozen-lockfile`, then `pnpm turbo run build
  --filter=@monkeytype/backend...`. Green on both worktrees (6 tasks each).
- The project's own tests: `pnpm vitest run --project=integration
  __tests__/__integration__/dal/config.spec.ts` starts `mongo:5.0.13` and `redis:6.2.6`
  through Testcontainers and passes (`files/evidence/step0-integration-test-base.txt`).
- App starts and answers a real request: `node dist/server.js` with `BYPASS_FIREBASE=true`
  against a local MongoDB 7 and Redis, `GET /` 200, `GET /psas` 200 answered from the `psa`
  collection (`step0-server-start-base.txt`).
- The recorded tests reach the code without mocks: the integration project rebinds
  `src/init/db` to the Testcontainers database and mocks only the logger, swagger-stats and
  firebase-admin. The route, controller, DALs and queue under review run unmodified against
  real MongoDB and real Redis.

All four held, so AppMap was set up.

## Stage 1: where the bug is

The pull request title says it: "unlink users on deletion". The diff adds `discordId` to the
fields the controller fetches, collects the deletion promises into a `tasks` array, and pushes
`GeorgeQueue.unlinkDiscord(discordId, uid)` onto it when the user had one.

This knowledge chose BASE and HEAD and was used again only at stage 6 to judge the result.

## Stage 2: the baseline on BASE

**Recording depth.** `appmap.yml` (`files/appmap.yml`) records `backend/src` and
`packages/util/src` in full and the `mongodb` module shallow. Recording is per test through
`npx appmap-node pnpm vitest run --project=integration`.

**What was recorded.** The project's whole integration project on BASE: 178 tests, 75 per-test
recordings from 11 files (`files/evidence/baseline-base-2026-09-22.txt`). Recordings contain
application functions (`config.saveConfig`, `user.addUser`, the driver's `updateOne`), not
only framework calls. One file, `weekly-xp-leaderboard.spec.ts`, failed under the agent in
`appmap-node`'s own `Recording.abandon` (ENOENT on a `.part` file from the parallel
process recording), a harness fault, not the application; the same file passes without the
agent.

## Stage 3: apply the change

Same `appmap.yml`, same probe, same containers and agent on HEAD.

## Stage 4: review the drift and the coverage

The production diff is one function. Changed symbol reached by the recordings: the controller's
`deleteUser` in 0 of 75 baseline recordings
(`files/evidence/8166-base-changed-symbol-coverage.txt`). A compare of the two baselines would
say "0 changed" and mean nothing. Stage 5 was required.

## Stage 5: go deep on that area, on both branches

`files/user-delete-unlinks-discord.spec.ts`, placed in the project's integration project,
binds the George queue to the suite's Redis exactly as `server.ts` does, inserts a user with
the project's own `UserDAL.addUser` and `UserDAL.linkDiscord`, and sends `DELETE /users` to the
real Express app with that user's bearer token (Firebase token verification and account
deletion replaced, the project's own seams). It asserts three things: the user document is
gone, the `george-tasks` queue in Redis holds one `unlinkDiscord` job with `[discordId, uid]`,
and a user without `discordId` produces no such job.

BASE: `1 failed | 2 passed`, `expected [] to deep equally contain { name: 'unlinkDiscord' }`.
HEAD: `3 passed`. Same result without the agent on both sides
(`files/evidence/no-agent-control-{base,head}-2026-09-22.log`).

## Stage 6: compare and review

The linked-user trees (`files/evidence/{base,head}-delete-linked-user-tree.txt`) differ by
exactly three calls, `GeorgeQueue.unlinkDiscord → buildGeorgeTask → MonkeyQueue.add`, placed
after `connections.deleteByUid` and before the `user_deleted` log on HEAD, and by the recorded
arguments of that `add`. The unlinked-user trees are identical.

    BASE  DELETE /users  200  nine collection deletes, two Redis purges, no queue job   test failed
    HEAD  DELETE /users  200  the same, plus add('unlinkDiscord', [discordId, uid])     test passed

The review is [REVIEW.md](REVIEW.md). One finding, latent on BASE and fixed by the change.
Intended behaviour confirmed, including the negative case. No unintended change. No security
decision touched. One coverage gap named.

**Which stage made the bug visible.** Stage 5. No project integration test reaches the
deletion route, and the PR's own unit test spies on the queue method over mocked DALs. The
probe, asserting on the queue contents in Redis, failed on BASE and passed on HEAD, and the
trace places the missing call.

**Not an artifact of tracing.** The same probe run under plain `pnpm vitest`, no
`appmap-node`, gives the same pass/fail on both sides.

## What the environment could not show

The consumer. George is a separate repository, and cloning it was refused from this machine
(HTTP 403 through the git proxy), so what it does on `unlinkDiscord`, and therefore what
exactly is left behind on BASE, is read from the job name and the link path, not recorded.
Firebase is replaced at the project's seams, so the Firebase account deletion is a resolved
mock on both sides.

## Tool limitations met

- `appmap-node` writes a `process/` recording of each vitest worker beside the per-test ones,
  and abandoning it raced with a second worker in one baseline file (ENOENT in
  `Recording.abandon`), which vitest reports as a failed suite. Only the per-test recordings
  are kept.
- The recordings carry no `parent_id` for nested calls, so `files/tree.py` prints a flat
  ordered list and drops the configuration deep-merge's few hundred `isPlainObject`/`identity`
  calls that come before the auth middleware on every first request.
- The MongoDB hook attributes driver calls to the calling file (`users.deleteOne`), not to a
  collection class.

## What is in this folder

    REVIEW.md                    the AppMap behavioral review, findings first
    reproduce.sh                 unattended: preflight, both worktrees built, step 0 integration test,
                                 probe under appmap-node, trees per side (AGENT=0 for the no-agent control)
    bin/preflight.sh             dependency check run first by reproduce.sh
    files/appmap.yml             the recorder configuration
    files/user-delete-unlinks-discord.spec.ts   the stage 5 probe
    files/manifest.yaml          gold-trace entries for the three deletion scenarios
    files/tree.py                prints the application calls of a recording and the queue jobs it added
    files/traces/{base,head}/    recordings: removes_the_user_from_the_database,
                                 tells_George_to_unlink_the_Discord_account,
                                 sends_no_unlink_task_for_an_account_that_was_never_linked
    files/evidence/              step 0 logs, baseline summary, coverage count, trees, probe output
                                 with and without the agent, dated 2026-09-22

Nothing here is sent to the upstream project. The probe and configuration are added on top
of two of its existing commits in local worktrees.

## Reproduce the review

Needs Linux x86_64 with Docker, Node 24, pnpm, git, python3, and network to github.com, the
npm registry and Docker Hub. About 10 minutes.

    git clone https://github.com/evlawler/goldtrace-examples
    cd goldtrace-examples/monkeytype-deleted-account-keeps-discord-link
    ./reproduce.sh

Expected: BASE `1 failed | 2 passed` with an empty queue; HEAD `3 passed` and
`enqueued: ['unlinkDiscord', ...]` in the tree. Then `AGENT=0 ./reproduce.sh` for the same
pass/fail with no agent.

Repositories, commits and pull request numbers are named. The people who wrote them are not.

Copyright 2026 Elizabeth Lawler. CC BY 4.0.
