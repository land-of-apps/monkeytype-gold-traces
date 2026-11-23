# Monkeytype PR #8274, reviewed from its runtime behavior

**Verdict: the PR fixes a latent data defect that was live on base, does what it says, and
the recordings show nothing else on the approval path changed.** ⚫→✅ on the one finding,
no 🔴. One coverage gap named below.

| | |
| --- | --- |
| Upstream | [monkeytype/monkeytype#8274](https://github.com/monkeytype/monkeytype/pull/8274) "fix(quotes): prevent wrong quote length when moderator edits quote", squash-merged 2026-08-14 12:10 UTC |
| Base (2026-08-14 12:07 UTC) | `b9e6b7ed21f451bfd1943e8cd16d48aaa0c083a6`, master before the PR |
| Head (2026-08-14 12:10 UTC) | `3fe152037fb8f877faf54150ee9fcc8f307b0a13`, master after the PR |
| Recorded on | 2026-09-22, both revisions on the same machine, same MongoDB 5.0.13 and Redis 6.2.6 containers, same agent, once with the agent and once without per side |
| Diff | 1 file, +4/-2: `backend/src/dal/new-quotes.ts`, `approve()` |
| Stack | TypeScript, Express, MongoDB (Node driver), simple-git, vitest with Testcontainers, Node 24, pnpm 11, appmap-node 2.27.0 |
| Recorded | the data-access function the approval endpoint calls, driven by an integration test against the suite's real MongoDB container and a real git clone of the quotes repository. The only mocks are the project's own for the logger, swagger-stats and firebase-admin |

## The finding in one paragraph

A user submits a quote for a language; it waits in the `new-quotes` collection until a
moderator approves it, optionally editing the text and the source. Approval appends the quote
to `frontend/static/quotes/<language>.json` in the quotes repository, commits and pushes, and
removes the submission. Each stored quote carries a `length` field, and the client buckets
quotes into the four length groups (short, medium, long, thicc) by that field, not by the text.
On base, when the moderator edits the text, `approve()` stores the edited text with **the
original text's length**: a 58-character submission edited into a 226-character quote is
committed as `length: 58` and served to players who asked for a short quote. Head measures
the text it actually stores. Nothing later corrects the file: the length is written once, in
this function, and the repository is the source of truth the client downloads.

## Base 2026-08-14 12:07 UTC ⚫ defect present, head 2026-08-14 12:10 UTC ✅ fixed

### What the trace shows (`approve(quoteId, editQuote, editSource, name)`)

Same tree on both sides (`files/evidence/{base,head}-approve-edited-tree.txt`):

```
new-quotes.approve(quoteId, editQuote='Simplicity is prerequisite for reliability, Edsger Dijkstra wrote in 1975, ...' (226 chars), editSource='Edsger W. Dijkstra', name='moderator')
  new-quotes.getNewQuoteCollection()
  mongodb findOne({ _id })                       the submission, text 58 chars
  json.parseWithSchema(english.json)             read the quotes file after git pull upstream master
  new-quotes.getNewQuoteCollection()
  mongodb deleteOne({ _id })                     the submission is gone
```

The difference is in the value the function returns and writes, captured in the recording's
return event:

| | text stored | `length` stored | group the client puts it in |
| --- | --- | --- | --- |
| base | the 226-character edit | **58** | 0, short (0 to 100) |
| head | the 226-character edit | 226 | 1, medium (101 to 300) |

`files/evidence/base-english-json-lengths.txt` is the quotes file after the base run, read
back from the clone that `approve()` committed to: `(3, 58, 226)`, id 3 with a `length` of 58
and a text of 226 characters. The two seeded quotes keep matching lengths (44/44, 170/170).

### How it surfaces

The intended behaviour, written as an integration test in the project's own vitest
integration project (`files/new-quotes-approve.spec.ts`), asserts that the persisted
`length` equals the persisted text's length and lands the quote in the group its text belongs
to. On base:

```
× approve with an edited text stores the edited text's length
AssertionError: expected 58 to be 226
Tests  1 failed | 1 passed (2)
```

On head both pass, with the agent and without it (`files/evidence/head-probe-result.txt`,
`no-agent-control-{base,head}-2026-09-22.log`).

Consequence on base: every moderator edit that changes the text length mislabels the quote for
as long as it exists in the quotes file. The client's `quotes-controller` filters by the
`length` field into the groups the file declares, so a quote shortened below a boundary
disappears from the group it belongs to and one lengthened past a boundary is served to
players who chose a shorter test. The quotes file is data shipped to every client, so the
error is not confined to the moderator's session. Quotes approved before the fix with an
edited text keep their wrong `length` until someone recomputes them; the PR does not do that.

## Intended, confirmed by a recording ✅

- The change is confined to `approve()`. The control test (approve with no edit,
  `approve_no_edit` traces) returns `length: 58` for a 58-character text on both sides with
  the same 30-event tree, and passes on both.
- Source editing is unaffected: `editSource` is stored as given on both sides.
- The submission is removed from `new-quotes` on both sides (`deleteOne`, then `findOne`
  returns null in the test).

## Unintended 🔴

None. One file changed, one expression, and the two trees are the same shape on both sides.

## Security

Nothing on the path is an authn/authz decision. Moderator status is checked by the contract's
`requirePermission: "quoteMod"` on `POST /quotes/approve` before the controller calls this
function, and that layer is outside the recording (see limits).

## Coverage and limits

- Recorded at the data-access layer, not through HTTP. The route needs a Firebase-authenticated
  moderator, and the project's integration project binds `src/init/db` to the test database
  and tests DAL and service functions directly. The controller
  (`QuoteController.approveQuote`) does nothing to `length` between the request and this
  call, but the recording does not show that.
- The git side of `approve()` (pull, add, commit, push through `simple-git`) ran against a
  local bare repository standing in for `monkeytype-new-quotes`. It is real git, but the
  shallow `simple-git` module hook recorded no events, so the commit is evidenced by the file
  read back from the clone, not by the trace.
- The MongoDB hook records the driver calls (`findOne`, `find`, `insertOne`, `deleteOne`) but
  attributes them to the calling file (`mongodb/new-quotes`), not to a collection class.
- Run-to-run stability: 24 events on the failed base run, 30 on the passing head run (the
  extra six are the test's own follow-up `findOne` after the assertion that fails on base).
  The control test is 30 events on both sides.
- None of the project's 191 integration tests reaches `approve()`
  (`files/evidence/base-changed-symbol-coverage.txt`), so a gold-trace compare over the
  project's own suite says "0 changed" for this PR. The probe stands as the gold trace for
  this path (`files/manifest.yaml`).

## Reproduce

`reproduce.sh` in this directory: local quotes repository, two worktrees, install, build, the
project's own integration test as step 0 on each side, then the probe under `appmap-node`,
the trees and the quotes file read back. `AGENT=0 ./reproduce.sh` is the no-agent control.
Recordings for both sides are under `files/traces/`.

Copyright 2026 Elizabeth Lawler. CC BY 4.0.
