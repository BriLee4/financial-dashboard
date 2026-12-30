# Financial Dashboard

A personal finance dashboard that syncs bank accounts through Plaid and shows net worth, spending against budgets, cash flow and recurring bills. It runs on a single Cloudflare Worker, designed to fit the free plan.

![Overview page showing net worth, cash flow and spending by category](docs/images/overview-light.png)

The same code is deployed twice:

|         | Public demo               | Private app                           |
| ------- | ------------------------- | ------------------------------------- |
| Data    | Generated, always current | Real accounts, through Plaid          |
| Access  | Anyone, read-only         | One person, through Cloudflare Access |
| Secrets | None                      | Plaid keys, token encryption key      |

## How it works

```mermaid
flowchart LR
    Browser["React app"] --> Access["Cloudflare Access<br/>(private app only)"]
    Access --> Worker["Hono API<br/>on a Worker"]
    Cron["Schedule"] --> Worker
    Worker --> D1[("D1 database")]
    Worker --> Provider{"BankProvider"}
    Provider --> Plaid["Plaid"]
    Provider --> Fake["Demo generator"]
```

| Layer     | Choice                                                                     |
| --------- | -------------------------------------------------------------------------- |
| Interface | React, TanStack Query, Tailwind, Recharts                                  |
| API       | Hono, with Zod schemas shared by server and browser                        |
| Data      | Cloudflare D1 (SQLite) and Drizzle                                         |
| Tests     | Vitest inside the Workers runtime, Playwright against the production build |

## Decisions worth explaining

**Interrupted syncs can't lose or duplicate transactions.** Each page of bank data is saved in the same database transaction as the marker for how far the sync got. A crash means repeating a page, and repeating a page changes nothing.

**Your edits are stored apart from the bank's data.** Banks replace a pending transaction with a new one when it posts. Notes and categories follow it across, in whichever order the bank reports the change.

**Transfers aren't spending.** Paying a credit card moves money between your own accounts. Counting both the purchase and the payment would double it, so transfers count towards nothing, and refunds reduce spending instead of appearing as income.

**Money is whole cents.** Floating-point dollars pick up rounding errors. Amounts are converted once, where they enter from the bank.

**The private app doesn't rely on Access alone.** The Worker verifies the signed Access token on every request, including static files, and checks the email address itself. Missing or wrong configuration means nothing is served. Bank tokens are encrypted with AES-GCM and tied to their own connection, so they can't be swapped between rows.

**The free plan shapes the code.** Workers Free allows 10 ms of CPU per request, so totals are computed in SQL, rows are written as one JSON parameter per statement, and each bank syncs in its own run, a page or two at a time.

## Continuous integration

Every pull request runs formatting, lint, type and server checks, confirms that schema changes come with a migration, and tests the production build in a browser on desktop and phone layouts. On `main`, the build that passed can deploy to the demo, followed by a check of the live site.

The private app is never deployed from GitHub, because the token for it would be a way to the bank data.

## Trade-offs

- **D1 instead of Postgres:** one provider and no connection management, in exchange for SQLite's simpler types.
- **Cloudflare Access instead of a login system:** far less security code to own, but supporting more users would mean adding accounts.
- **A schedule instead of Plaid webhooks:** no public endpoint into the private app, but new transactions can take six hours longer to appear unless you sync by hand. [docs/bank-sync.md](docs/bank-sync.md) covers the limits and alternatives.
- **US dollars only:** accounts in other currencies are listed but left out of totals.

## Running it

Needs Node 22.19 or later. The demo needs no accounts or keys.

```bash
npm install
```

```bash
npm run dev
```

| Command            | Purpose                                     |
| ------------------ | ------------------------------------------- |
| `npm run check`    | Formatting, lint and types                  |
| `npm test`         | Server tests                                |
| `npm run test:e2e` | Browser tests, on desktop and phone layouts |

To deploy your own, follow [docs/deploy.md](docs/deploy.md).

## Status

The demo is complete. The Plaid integration is tested against scripted responses but hasn't yet been run against Plaid's live service.
