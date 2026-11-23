# Monkeytype PR #8166, reviewed from its runtime behavior

**Verdict: the PR closes a latent gap that was live on base, does what it says, and the
recordings show the rest of the deletion path unchanged.** ⚫→✅ on the one finding, no 🔴.
One coverage gap named below.

| | |
| --- | --- |
| Upstream | [monkeytype/monkeytype#8166](https://github.com/monkeytype/monkeytype/pull/8166) "fix: unlink users on deletion", squash-merged 2026-06-29 11:08 UTC |
| Base (2026-06-29 11:07 UTC) | `45808f48b93dfff1a667f511555dfd78fdca8f08`, master before the PR |
| Head (2026-06-29 11:08 UTC) | `ee2438fe5bbfd807d8c6befb6acaf90afdb2c430`, master after the PR |
| Recorded on | 2026-09-22, both revisions on the same machine, same MongoDB 5.0.13 and Redis 6.2.6 containers, same agent, once with the agent and once without per side |
| Diff | 2 files: `backend/src/api/controllers/user.ts` (+14/-13 in `deleteUser()`), its unit test |
| Stack | TypeScript, Express (ts-rest), MongoDB (Node driver), Redis with BullMQ, vitest with Testcontainers, Node 24, pnpm 11, appmap-node 2.27.0 |
| Recorded | the real route `DELETE /users` through the real Express app, its auth middleware, the controller, the DALs against the suite's MongoDB container and the `george-tasks` BullMQ queue bound to the suite's Redis container. Firebase (token verification, account deletion) is replaced, as in every controller test the project has |

## The finding in one paragraph

A player can link their Monkeytype account to a Discord account. The link is stored as
`discordId` on the user document, and a separate process, the Discord bot "George", is driven
by jobs the backend puts on the `george-tasks` Redis queue (`linkDiscord`, `updateRole`,
`unlinkDiscord`, and so on). Linking enqueues `linkDiscord`, unlinking through
`POST /users/discord/unlink` enqueues `unlinkDiscord`. Deleting the account
(`DELETE /users`) removes the user document with its `discordId`, the results, presets,
configuration, API keys, logs, leaderboard entries and connections, and the Firebase account.
On base it enqueues nothing for George: the bot is never told the link is gone, so whatever
George holds for that Discord account (roles granted for the link, its own record of the
linked uid) survives an account that no longer exists. Head adds the `unlinkDiscord` job to
the deletion when the user had a `discordId`, and only then.

## Base 2026-06-29 11:07 UTC ⚫ defect present, head 2026-06-29 11:08 UTC ✅ fixed

### What the trace shows (`DELETE /users`, bearer token of a user linked to Discord)

Both sides, in order (`files/evidence/{base,head}-delete-linked-user-tree.txt`):

```
DELETE /users
  compatibilityCheck, context, rate-limit, configuration.getCachedConfiguration
  auth.authenticateWithAuthHeader → authenticateWithBearerToken
  permission.getRequiredPermissionIds
  ts-rest-adapter.callController → user.deleteUser (controller)
    user.getPartialUser            users.findOne   (banned, name, email, discordId)
    user.deleteUser (DAL)          users.deleteOne
    logs.deleteUserLogs            logs.deleteMany
    ape-keys.deleteAllApeKeys      ape-keys.deleteMany
    preset.deleteAllPresets        presets.deleteMany
    config.deleteConfig            configs.deleteOne
    result.deleteAll               results.deleteMany
    daily-leaderboards.purgeUserFromDailyLeaderboards    redis
    weekly-xp-leaderboard.purgeUserFromXpLeaderboards    redis
    connections.deleteByUid        connections.deleteMany
    [head only] GeorgeQueue.unlinkDiscord → george-queue.buildGeorgeTask → MonkeyQueue.add
    logs.addImportantLog           logs.insertOne   user_deleted
  200 "User deleted"
```

The three head-only calls are the whole difference between the two recordings (770 events on
base, 776 on head). The recorded arguments of `MonkeyQueue.add` on head:

```
add('unlinkDiscord', { name: 'unlinkDiscord', args: [ '123456789012345678', '<uid>' ] })
```

### How it surfaces

The intended behaviour, written as an integration test in the project's own vitest
integration project (`files/user-delete-unlinks-discord.spec.ts`), inserts a user, links it to
a Discord id through the project's own `UserDAL.linkDiscord`, sends `DELETE /users` with that
user's bearer token, and reads the `george-tasks` queue back from Redis with a BullMQ client.
On base:

```
× tells George to unlink the Discord account
AssertionError: expected [] to deep equally contain { name: 'unlinkDiscord', …(1) }
Tests  1 failed | 2 passed (3)
```

The user document is gone (`removes the user from the database` passes on both sides) and the
queue is empty. On head all three pass, with the agent and without it
(`files/evidence/probe-head-2026-09-22.log`, `no-agent-control-{base,head}-2026-09-22.log`).

Consequence on base: the backend's own record of the link is deleted with the user, so
Monkeytype forgets the Discord account, but the process that acts on Discord is never told.
George is a separate service and outside this recording, so what exactly it keeps (roles it
granted on `linkDiscord`, a stored mapping to the deleted uid) is read from the job names,
not observed. The backend treats unlinking as George's job in every other path
(`POST /users/discord/unlink` enqueues the same task), so the deletion path on base is the one
place the link was dropped on one side only.

## Intended, confirmed by a recording ✅

- With `discordId` set, head enqueues exactly one `unlinkDiscord` job with `[discordId, uid]`,
  read back from Redis.
- Without `discordId` (the user unlinked first), head enqueues nothing: identical trees on
  both sides (`{base,head}-delete-unlinked-user-tree.txt`, 72 lines each), queue empty, test
  passes on both.
- The nine collection deletes, the two Redis leaderboard purges, the Firebase delete and the
  `user_deleted` log are the same calls in the same order on both sides. The PR moved them
  into a `tasks` array and pushes the queue job onto it before `Promise.all`; the recordings
  show that reordering changed nothing observable.

## Unintended 🔴

None found on this path.

## Security

The route is authenticated (`authenticateWithBearerToken`, `requireFreshToken`) and acts on
the caller's own uid on both sides. Nothing in the change touches that decision.

## Coverage and limits

- Firebase is replaced: `AuthUtils.verifyIdToken` returns the probe's uid with a fresh `iat`,
  and `AuthUtils.deleteUser` resolves. Both are the project's own seams for controller tests.
  Everything else in the tree is the real code against real MongoDB and Redis.
- The job is observed in Redis, not consumed. George is not part of this repository and its
  clone was refused from this machine, so its handling of `unlinkDiscord` is not recorded.
- None of the project's 178 recorded integration tests reaches the controller's `deleteUser`
  (`files/evidence/8166-base-changed-symbol-coverage.txt`), so a gold-trace compare over the
  project's own suite says "0 changed" for this PR. The PR's own unit test asserts the new
  call with `vi.spyOn(GeorgeQueue, "unlinkDiscord")` over mocked DALs, so it does not show a
  job reaching the queue either. The probe stands as the gold trace for this path
  (`files/manifest.yaml`).
- `MonkeyQueue.add` returns silently when the queue was never initialized. The probe calls
  `GeorgeQueue.init(redis)` as `server.ts` does at boot, so the job is real. A deployment that
  starts without Redis would drop the job on head as well as base, by design of that class.

## Reproduce

`reproduce.sh` in this directory: two worktrees, install, build, the project's own
integration test as step 0 on each side, then the probe under `appmap-node`, the trees and the
queue contents. `AGENT=0 ./reproduce.sh` is the no-agent control. Recordings for both sides are
under `files/traces/`.

Copyright 2026 Elizabeth Lawler. CC BY 4.0.
