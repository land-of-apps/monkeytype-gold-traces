# monkeytype gold trace examples

<!-- cover:start -->
## The issues in this repository

Each issue has its own folder with its own README and `reproduce.sh`. Pick one, open its folder, and follow "Reproduce it". The pictures are drawn from the recordings in that folder.

### [Monkeytype: deleting an account never tells the Discord bot to drop the link](controls/monkeytype-deleted-account-keeps-discord-link/)

Monkeytype can link an account to Discord, where a bot called George gives the user roles. On BASE, deleting the account removed it from every database collection but never told George to drop the Discord link, so the deleted user kept their Discord roles. PR 8166 queues the unlink task. **Data cleanup, other I/O, privacy.** Control case: the defect is on BASE and HEAD fixes it.

[![What goes wrong](controls/monkeytype-deleted-account-keeps-discord-link/diagrams/issue-flow.svg)](controls/monkeytype-deleted-account-keeps-discord-link/)

<details><summary>Show the before and after traces</summary>

**Before** (BASE `45808f48b`): the deletion clears the user's data and leaderboards and stops; no queue job. The test fails.

![sequence-base](controls/monkeytype-deleted-account-keeps-discord-link/diagrams/sequence-base.png)

**After** (HEAD `ee2438fe5`): after the purges, `unlinkDiscord` builds a George task to drop the link.

![sequence-head](controls/monkeytype-deleted-account-keeps-discord-link/diagrams/sequence-head.png)

</details>

Reproduce: [controls/monkeytype-deleted-account-keeps-discord-link/](controls/monkeytype-deleted-account-keeps-discord-link/) (see its README).

### [Monkeytype: a moderator-edited quote is stored with the original text's length](controls/monkeytype-edited-quote-keeps-original-length/)

Monkeytype users submit quotes that moderators approve, sometimes after editing the text. On BASE, an edited quote was saved with the length of the original submission rather than of the edited text (58 characters recorded for a 226-character quote), so length filters and quote groups put it in the wrong place. PR 8274 measures the text that is actually stored. **Data correctness.** Control case: the defect is on BASE and HEAD fixes it.

[![What goes wrong](controls/monkeytype-edited-quote-keeps-original-length/diagrams/issue-flow.svg)](controls/monkeytype-edited-quote-keeps-original-length/)

<details><summary>Show the before and after traces</summary>

**Before** (BASE `b9e6b7ed2`): `approve` reads the submission, deletes it, and returns the quote with the original text's length (58). The test fails.

![sequence-base](controls/monkeytype-edited-quote-keeps-original-length/diagrams/sequence-base.png)

**After** (HEAD `3fe152037`): the same calls, but the length is taken from the edited text (226).

![sequence-head](controls/monkeytype-edited-quote-keeps-original-length/diagrams/sequence-head.png)

</details>

Reproduce: [controls/monkeytype-edited-quote-keeps-original-length/](controls/monkeytype-edited-quote-keeps-original-length/) (see its README).

### [Monkeytype: an IPv6 client gets a fresh rate-limit window with every address it owns](controls/monkeytype-ipv6-client-escapes-rate-limit/)

Monkeytype limits how many requests one client can make. The limit was keyed on the client's full IP address. A home or cloud IPv6 connection owns billions of addresses, so a client that hit the limit could simply switch to the next address and get a fresh allowance. PR 8087 keys IPv6 clients on their network block (/56) instead. **Security, resiliency, web requests.** Control case: the defect is on BASE and HEAD fixes it.

[![What goes wrong](controls/monkeytype-ipv6-client-escapes-rate-limit/diagrams/issue-flow.svg)](controls/monkeytype-ipv6-client-escapes-rate-limit/)

<details><summary>Show the before and after traces</summary>

**Before** (BASE `cef0297ac`, requests 11 and 12 of the recording): the 11th request from `::1` is refused, but the key is the full address, so the 12th from `::2` gets a fresh allowance and is served (200). The test fails.

![sequence-base](controls/monkeytype-ipv6-client-escapes-rate-limit/diagrams/sequence-base.png)

**After** (HEAD `018e17198`, requests 11 and 12 of the recording): both requests are keyed `2001:db8:b::/56`, so the 12th request from the second address is refused too (429).

![sequence-head](controls/monkeytype-ipv6-client-escapes-rate-limit/diagrams/sequence-head.png)

</details>

Reproduce: [controls/monkeytype-ipv6-client-escapes-rate-limit/](controls/monkeytype-ipv6-client-escapes-rate-limit/) (see its README).

### [Monkeytype: a player with no friends is missing from their own friends leaderboard](monkeytype-friendless-player-missing-from-own-friends-leaderboard/)

Monkeytype (a typing-test site) has a friends-only leaderboard meant to show the player and their accepted friends. Its database query starts from the player's friend rows and adds the player's own id later. A player with no friends matches no row, so their own id is never added: they vanish from their own friends leaderboard (count 0, empty list, no rank), though they are on the all-time board. PR 7837 changed the end of this query and left the start as it was. **Data correctness, database queries.** Novel, latent on BASE and unchanged by HEAD.

[![What goes wrong](monkeytype-friendless-player-missing-from-own-friends-leaderboard/diagrams/issue-flow.svg)](monkeytype-friendless-player-missing-from-own-friends-leaderboard/)

<details><summary>Show the before and after traces</summary>

**No friends** (HEAD `2f7b439c2`): `aggregateWithAcceptedConnections` finds no friend rows, so the pipeline returns nothing and `getCount` returns 0. The test fails.

![sequence-no-friends](monkeytype-friendless-player-missing-from-own-friends-leaderboard/diagrams/sequence-no-friends.png)

**One friend** (HEAD `2f7b439c2`): the same pipeline now has a friend row to start from, adds the player, and returns two entries.

![sequence-one-friend](monkeytype-friendless-player-missing-from-own-friends-leaderboard/diagrams/sequence-one-friend.png)

</details>

Reproduce: [monkeytype-friendless-player-missing-from-own-friends-leaderboard/](monkeytype-friendless-player-missing-from-own-friends-leaderboard/) (see its README).
<!-- cover:end -->

AppMap gold trace review cases for monkeytype: each case folder holds the setup files Devin wrote (appmap.yml, the gold trace manifest, focused tests, setup scripts), the recordings, the review, and a `reproduce.sh` that rebuilds it.

How every case is built is in [PROTOCOL.md](PROTOCOL.md). Folder layout is the same as the original `evlawler/goldtrace-examples` repository, so relative paths in the scripts still work.

## Cases

- [`controls/monkeytype-deleted-account-keeps-discord-link`](controls/monkeytype-deleted-account-keeps-discord-link) — from `main`
- [`controls/monkeytype-edited-quote-keeps-original-length`](controls/monkeytype-edited-quote-keeps-original-length) — from `main`
- [`monkeytype-friendless-player-missing-from-own-friends-leaderboard`](monkeytype-friendless-player-missing-from-own-friends-leaderboard) — from `main`
- [`controls/monkeytype-ipv6-client-escapes-rate-limit`](controls/monkeytype-ipv6-client-escapes-rate-limit) — from `main`

Copied from `evlawler/goldtrace-examples` on 2026-11-23. That repository is unchanged and still holds the full history and Devin's original branches.
