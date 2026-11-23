# monkeytype gold trace examples

AppMap gold trace review cases for monkeytype: each case folder holds the setup files Devin wrote (appmap.yml, the gold trace manifest, focused tests, setup scripts), the recordings, the review, and a `reproduce.sh` that rebuilds it.

How every case is built is in [PROTOCOL.md](PROTOCOL.md). Folder layout is the same as the original `evlawler/goldtrace-examples` repository, so relative paths in the scripts still work.

## Cases

- [`controls/monkeytype-deleted-account-keeps-discord-link`](controls/monkeytype-deleted-account-keeps-discord-link) — from `main`
- [`controls/monkeytype-edited-quote-keeps-original-length`](controls/monkeytype-edited-quote-keeps-original-length) — from `main`
- [`monkeytype-friendless-player-missing-from-own-friends-leaderboard`](monkeytype-friendless-player-missing-from-own-friends-leaderboard) — from `main`
- [`controls/monkeytype-ipv6-client-escapes-rate-limit`](controls/monkeytype-ipv6-client-escapes-rate-limit) — from `main`

Copied from `evlawler/goldtrace-examples` on 2026-11-23. That repository is unchanged and still holds the full history and Devin's original branches.
