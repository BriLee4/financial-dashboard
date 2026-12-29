# Financial dashboard

Personal finance dashboard: React SPA + Hono API on one Cloudflare Worker, D1 via Drizzle, Plaid for bank sync. Deployed twice from the same code: a public read-only **demo** with fake data, and a **private** app behind Cloudflare Access (`--mode private`).

## Commands

- `npm run dev` – applies local migrations, then `cf dev`
- `npm run check` – formatting, lint, types. `npx vp check --fix` fixes most issues
- `npm test` – tests run inside the Workers runtime against a real local D1
- `npm run db:generate` – migration from `src/worker/db/schema.ts`. Never edit an applied migration

This project uses the `cf` CLI. Don't add Wrangler or a `wrangler.*` file.

## Layout

- `src/shared/contract.ts` – the API contract (zod). Change it first; server and client both follow it
- `src/worker/domain/` – pure money and date logic, no I/O
- `src/worker/providers/` – bank data sources behind `BankProvider`
- `src/worker/sync/` – moves provider data into D1
- `src/worker/routes/` – HTTP handlers; `src/client/` – the browser app

## Rules

- Money is integer cents. Positive = in/owned, negative = out/owed. Convert at the provider boundary only.
- Sync overwrites `transactions`; user edits live in `transaction_overrides` and must survive any sync.
- Effective category = override, then rule, then provider. Transfers and excluded transactions never count as spending or income.
- Access tokens are encrypted at rest and never logged or returned. Don't log merchant names, amounts or balances.
- Private mode fails closed. Demo mode rejects every write.
- Workers Free allows 10 ms CPU, 50 subrequests and 1,000 D1 queries per request: use `db.batch`, aggregate in SQL, bound work per sync.
- D1 allows 100 bound parameters per statement, so chunk multi-row inserts.
