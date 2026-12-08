# Monkeytype: a moderator-edited quote is stored with the original text's length

<!-- cover:start -->
## At a glance

Monkeytype users submit quotes that moderators approve, sometimes after editing the text. On BASE, an edited quote was saved with the length of the original submission rather than of the edited text (58 characters recorded for a 226-character quote), so length filters and quote groups put it in the wrong place. PR 8274 measures the text that is actually stored. **Data correctness.** Control case: the defect is on BASE and HEAD fixes it.

![What goes wrong](diagrams/issue-flow.svg)

## What the recordings show

Every call, query and exception below is from the AppMap recordings committed in this folder. The boxes quote the source line behind each step. Drawn with the `appmap-diagram` skill from getappmap/skills; the notes behind them are in [`diagrams/`](diagrams/), so they can be drawn again.

**Before** (BASE `b9e6b7ed2`): `approve` reads the submission, deletes it, and returns the quote with the original text's length (58). The test fails.

![sequence-base](diagrams/sequence-base.png)

**After** (HEAD `3fe152037`): the same calls, but the length is taken from the edited text (226).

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
    what it is     Typing test website: accounts, results, leaderboards, and a moderated queue
                   of user-submitted quotes that ships to every client as JSON
    stack          TypeScript, Express, MongoDB (Node driver), Redis, simple-git, vitest with
                   Testcontainers, Node 24, pnpm 11 monorepo (turbo)
    BASE           b9e6b7ed2   master before the fix (committed 2026-08-14 12:07 UTC)
    HEAD           3fe152037   master after the fix, the squash commit of pull request 8274 (2026-08-14 12:10 UTC)
    bug documented 14 Aug 2026, in the pull request description
    bug fixed      14 Aug 2026, pull request 8274
    kind           incorrect persisted data: the `length` field written to the quotes file
                   describes the text the moderator replaced, so the quote is served in the
                   wrong length group to every client
    queue          evlawler/appmap-rules, monkeytype row 8274; evlawler/goldtrace-examples#22

The review of HEAD against BASE is in [REVIEW.md](REVIEW.md), written as the review the pull
request would have received before merge. This README records how it was produced, one
section per stage of the [protocol](../../PROTOCOL.md). The change under review is a fix, so
the defect is present on BASE and gone on HEAD. First Monkeytype case, first Node case with
the MongoDB hook.

## What the application does

A player submits a quote (`POST /quotes`); it is stored in the `new-quotes` collection with
`approved: false`. A moderator lists the queue and approves each entry, optionally editing the
text and the source. `NewQuotesDal.approve` pulls the quotes repository
(`monkeytype-new-quotes`, a sibling checkout), appends the quote to
`frontend/static/quotes/<language>.json` with the next id, commits, pushes, and deletes the
submission. Every quote in that file has a `length`, and the file declares four length groups
(`[0,100] [101,300] [301,600] [601,9999]`). The client (`quotes-controller.ts`) filters
quotes into those groups by the `length` field; a player who picks "short" is served group 0.

## Stage 0: prerequisites, before AppMap

- Build: `pnpm install --frozen-lockfile`, then `pnpm turbo run build
  --filter=@monkeytype/backend...` (the backend imports workspace packages that must be
  built first; a bare `tsc --build` of the backend alone passes and then fails at test time on
  `Cannot find package '@monkeytype/util/date-and-time'`). Green on both worktrees.
- The project's own tests: `pnpm vitest run --project=integration
  __tests__/__integration__/dal/config.spec.ts` starts `mongo:5.0.13` and `redis:6.2.6`
  through Testcontainers and passes (`files/evidence/step0-integration-test-base.txt`).
- App starts and answers a real request: `node dist/server.js` with `BYPASS_FIREBASE=true`
  against a local MongoDB 7 and Redis, `API server listening on port 5005`, `GET /psas` 200
  answered from the `psa` collection (`step0-server-start-base.txt`).
- The recorded tests reach the code without mocks: the integration project rebinds
  `src/init/db` to the Testcontainers database and mocks only the logger, swagger-stats and
  firebase-admin. The DAL under review runs unmodified against real MongoDB and real git.

All four held, so AppMap was set up. One environment fact that would have read as a finding
otherwise: the workspace build order above.

## Stage 1: where the bug is

The pull request description says it: when a moderator edits a quote, the length is
calculated from the original text instead of the edited one. The fix is one expression in
`approve()`: `length: targetQuote.text.length` becomes `length: approvedText.length` where
`approvedText = editQuote ?? targetQuote.text`.

This knowledge chose BASE and HEAD and was used again only at stage 6 to judge the result.

## Stage 2: the baseline on BASE

**Recording depth.** `appmap.yml` (`files/appmap.yml`) records `backend/src` and
`packages/util/src` in full, and the `mongodb` and `simple-git` modules shallow. Recording is
per test through `npx appmap-node pnpm vitest run --project=integration`.

**What was recorded.** The project's whole integration project on BASE: 191 recordings from
13 files (`files/evidence/baseline-base-2026-09-22.txt`). The first recording inspected
(`saveConfig`) contained the application functions `config.saveConfig`,
`config.getConfigCollection` and `config.getConfig`, not only framework calls. With the
`mongodb` module added, the driver calls (`findOne`, `insertOne`, `deleteOne`) appear too.

## Stage 3: apply the change

Same `appmap.yml`, same probe, same containers and agent on HEAD.

## Stage 4: review the drift and the coverage

The diff is +4/-2 in one function. Changed symbol reached by the recordings: `approve` in
0 of the project's 191 integration recordings (`files/evidence/base-changed-symbol-coverage.txt`).
A compare of the two baselines would say "0 changed" and mean nothing. Stage 5 was required.

## Stage 5: go deep on that area, on both branches

`files/new-quotes-approve.spec.ts`, placed in the project's integration project, drives
`approve()` twice against the suite's MongoDB and a local bare git repository standing in for
`monkeytype-new-quotes` (seeded with `files/seed-english.json`, reset to its `seed` tag before
each test): once with no edit (control), once replacing a 58-character submission with a
226-character text and a new source. It asserts the returned and persisted `length` equal the
persisted text's length and place the quote in the group its text belongs to.

BASE: `1 failed | 1 passed`, `expected 58 to be 226`. HEAD: `2 passed`. Same result without
the agent on both sides, and no recording written without it
(`files/evidence/no-agent-control-{base,head}-2026-09-22.log`).

The quotes file was read back from the clone after the BASE run
(`files/evidence/base-english-json-lengths.txt`): `(3, 58, 226)`, id 3 committed with
`length: 58` and a 226-character text.

## Stage 6: compare and review

The two edited-text trees (`files/evidence/{base,head}-approve-edited-tree.txt`) are the same
shape: `approve → getNewQuoteCollection → findOne → parseWithSchema(english.json) →
getNewQuoteCollection → deleteOne`. The difference is in the return value the recording
captured:

    BASE  approve returned  { text: <226 chars>, source: 'Edsger W. Dijkstra', length: 58,  id: 3 }   test failed
    HEAD  approve returned  { text: <226 chars>, source: 'Edsger W. Dijkstra', length: 226, id: 3 }   test passed

The control (no edit) returns `length: 58` for a 58-character text on both sides with the same
30-event tree.

The review is [REVIEW.md](REVIEW.md). One finding, latent on BASE and fixed by the change.
Intended behaviour confirmed. No unintended change. No security decision on the path. One
coverage gap named.

**Which stage made the bug visible.** Stage 5. No project test reaches `approve()`, so the
baseline and its compare are silent. The probe, asserting that stored data describes itself,
failed on BASE at the length and passed on HEAD, and the recorded return value shows the
wrong number next to the text it is supposed to measure.

**Not an artifact of tracing.** The same probe run under plain `pnpm vitest`, no
`appmap-node`, gives the same pass/fail on both sides and writes no recording.

## What the environment could not show

The HTTP route (`POST /quotes/approve`, `requirePermission: "quoteMod"`) was not recorded:
it needs a Firebase-authenticated moderator and the project's integration project tests the
DAL and service layers directly. The controller passes `editText` and `editSource` straight
through. The client-side bucketing was read in source, not recorded. How many quotes in the
live quotes file carry a wrong `length` from edits before the fix is not measured here.

## Tool limitations met

- `vitest run --project=integration --exclude <file>` did not exclude the probe from the
  baseline run; the two probe recordings were removed from the baseline count by hand.
- The shallow `simple-git` module hook recorded no events, so the git pull, commit and push
  inside `approve()` are evidenced by the file read back from the clone, not by the trace.
- The MongoDB hook attributes driver calls to the calling file (`mongodb/new-quotes`) rather
  than to a collection class, so the trees read `new-quotes.findOne` for a driver call.
- `appmap-node` also writes a `process/` recording of the vitest worker beside the per-test
  ones; only the per-test recordings are kept.

## What is in this folder

    REVIEW.md                    the AppMap behavioral review, findings first
    reproduce.sh                 unattended: preflight, local quotes repository, both worktrees built,
                                 step 0 integration test, probe under appmap-node, trees and the quotes file
                                 read back per side (AGENT=0 for the no-agent control)
    bin/preflight.sh             dependency check run first by reproduce.sh
    files/appmap.yml             the recorder configuration
    files/new-quotes-approve.spec.ts   the stage 5 probe
    files/seed-english.json      the quotes file the local quotes repository starts from
    files/manifest.yaml          gold-trace entries for the two approval scenarios
    files/tree.py                prints the call tree and the value approve() returned
    files/traces/{base,head}/    recordings: approve_no_edit, approve_edited_text
    files/evidence/              step 0 logs, baseline summary, coverage count, trees, the quotes file
                                 read back, probe output, the no-agent logs, dated 2026-09-22

Nothing here is sent to the upstream project. The probe and configuration are added on top
of two of its existing commits in local worktrees.

## Reproduce the review

Needs Linux x86_64 with Docker, Node 24, pnpm, git, python3, and network to github.com, the
npm registry and Docker Hub. About 10 minutes.

    git clone https://github.com/evlawler/goldtrace-examples
    cd goldtrace-examples/monkeytype-edited-quote-keeps-original-length
    ./reproduce.sh

Expected: BASE `expected 58 to be 226` and `(3, 58, 226)` in the quotes file; HEAD 2 passed
and `(3, 226, 226)`. Then `AGENT=0 ./reproduce.sh` for the same pass/fail with no agent.

Repositories, commits and pull request numbers are named. The people who wrote them are not.

Copyright 2026 Elizabeth Lawler. CC BY 4.0.
