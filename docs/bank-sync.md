# Bank sync

## How it works

- **On a schedule.** Every two minutes the private app looks for one bank that is due and syncs it. If none is due, the run ends after one small query.
- **From the browser.** "Sync now" and "Sync all" send each bank its own requests, side by side, and repeat them until that bank is finished.

A run saves the bank's balances, then fetches changed transactions: up to two pages of 200 from the browser, one page on the schedule. Each page is saved together with the position it reached, so an interrupted run loses and duplicates nothing. A lock keeps two runs off the same bank.

| After a run that                             | the schedule tries again              |
| -------------------------------------------- | ------------------------------------- |
| finished                                     | in 6 hours                            |
| has more pages to fetch                      | at the next run, before other banks   |
| is waiting for a new bank to prepare data    | in 15 minutes, for the first day      |
| failed in a way that may pass, or was killed | in 15 minutes                         |
| needs you to sign in, or failed for good     | in 24 hours, or when you sync by hand |

The demo has no real banks. It syncs once a day, all in one run.

## Limits

- **CPU: 10 ms per run on Workers Free.** Starting cold costs about 9 ms before the first page, and each page of 200 adds 2 to 3 ms. That was measured locally, which only approximates Cloudflare's own accounting. It is why each bank gets its own run. Cloudflare tolerates occasional overruns; if the dashboard shows "exceeded CPU" often, lower `PAGE_SIZE`.
- **Freshness.** Plaid [checks each bank one to four times a day](https://plaid.com/docs/api/products/transactions/#transactionssync), so syncing more than every 6 hours finds little. Balances come from the same checks.
- **Balances need their own request.** The transactions response lists [only accounts that have transactions](https://plaid.com/docs/api/products/transactions/#transactionssync), so relying on it would zero the others. `/accounts/get` is [free](https://plaid.com/docs/api/accounts/#accountsget).
- **Connections.** The free Trial plan allows 10 in total, and [removing one doesn't free its slot](https://support.plaid.com/hc/en-us/articles/39994173227159-What-is-the-Plaid-Trial-plan). Nothing here reconnects a bank by itself.

## Options not built

| Option                                                                                                                                              | Benefit                                                                        | Cost                                                                                         | Risk                                                                                                                                                                                                                                       | Choose it when                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/)                                                                         | 30 s of CPU instead of 10 ms, so bigger pages and faster imports               | $5 a month                                                                                   | None to the data                                                                                                                                                                                                                           | Logs show runs exceeding their CPU     |
| [Plaid webhooks](https://plaid.com/docs/transactions/webhooks/)                                                                                     | New transactions within minutes of Plaid seeing them, instead of up to 6 hours | Free                                                                                         | A public way past Access. Keep it to its own Worker or one exact POST path, limit the body size, check Plaid's signature (ES256, under 5 minutes old, matching body hash), and let it do nothing but clear `next_sync_at` for a known bank | Hours matter to you                    |
| [`/transactions/refresh`](https://plaid.com/docs/api/products/transactions/#transactionsrefresh)                                                    | Makes Plaid check the bank now                                                 | [Billed per request](https://plaid.com/docs/account/billing/) outside the Trial plan         | Surprise bills if a schedule ever calls it                                                                                                                                                                                                 | You want a "check the bank now" button |
| [Investment holdings](https://plaid.com/docs/investments/)                                                                                          | Individual positions, not only the balance                                     | [Monthly fee per connection](https://plaid.com/docs/account/billing/) outside the Trial plan | More sensitive data stored                                                                                                                                                                                                                 | You want to see allocation             |
| [Queues](https://developers.cloudflare.com/queues/platform/pricing/) or [Workflows](https://developers.cloudflare.com/workflows/reference/pricing/) | Built-in retries, and imports without the two-minute wait                      | Free within daily limits                                                                     | More parts to run, for work one column now schedules                                                                                                                                                                                       | There are many more banks or users     |
