# End-to-end tests

They run the real API against a throwaway local Postgres, the staging Privy app
(test users are created and deleted), live 0x and live Base, and cover every
private endpoint: login, wallets, swaps, withdrawals, PnL, cards, portfolio,
the cron jobs and the Privy webhook. Nothing is signed or sent on Base: real
recent transactions by other people (public data) stand in for the user's.

They refuse any database that isn't local with a name ending in `_test`, and
the production Privy app. Keys, data and images go to `scripts/e2e/.out/`
(not in git). They need the staging `.env` (Privy staging app, 0x staging key).

```bash
npm i --prefix scripts/e2e/.out --no-save embedded-postgres   # once
npm run e2e:db          # terminal 1: Postgres on port 54329, keep it running
npm run e2e:prepare     # finds real transactions (a few minutes; kept 12 hours)
DATABASE_URL=postgresql://raptorx_test:local-test-only@127.0.0.1:54329/raptorx_test \
  npx prisma db push --skip-generate                          # once per schema change
npm run e2e:server      # terminal 2: backend on port 3217
npm run e2e             # terminal 3
```

Two runs within a minute of each other can hit the API's own rate limits.
If `next dev` stops by itself after the first request, start it again. It may
also write an `AGENTS.md` in the repo: delete it.
