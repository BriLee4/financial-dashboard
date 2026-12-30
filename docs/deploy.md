# Deploying

There are two independent Workers built from the same code. Set up the demo first; it needs no secrets.

**Use a separate, free Cloudflare account for each if you can.** Workers Free limits are per account: 100,000 requests and 5 million database rows read a day. Anyone can use those up on a public demo with a simple script, and in a shared account that would also stop the private app until midnight UTC, including its scheduled syncs. A balance missed that day can't be recovered later. Sharing an account doesn't expose any bank data by itself.

## Demo

1. Sign in:

   ```bash
   npx cf auth login
   ```

2. Create the database and copy the `uuid` it prints into `DATABASE_IDS.demo` in `cloudflare.config.ts`:

   ```bash
   npx cf d1 create --name financial-dashboard-demo
   ```

3. Apply migrations, using that ID:

   ```bash
   npx cf d1 migrations apply <demo-database-id>
   ```

4. Deploy:

   ```bash
   npx cf deploy
   ```

5. Open `/api/meta` on the new address. The first request fills the empty database with fake data, which is the most work the demo ever does and close to the 10 ms of CPU that Workers Free allows. If it fails, reload; if it keeps failing, check the Worker's CPU time in the dashboard. A daily job keeps the data current afterwards.

### Automatic demo deploys

Off by default. **Turn this on only if the demo lives in a different Cloudflare account from the private app.** A token that can deploy the demo can bind any D1 database in its account to it, even when the token is limited to that one Worker, so in a shared account a leaked GitHub token could read your bank data.

Deploy the demo by hand once, as above, and commit its database ID. Then, in the GitHub repository settings:

1. Under **Environments**, create `demo` and limit its deployment branches to `main`.
2. Add these to that environment:

   | Kind     | Name                    | Value                                                                   |
   | -------- | ----------------------- | ----------------------------------------------------------------------- |
   | Secret   | `CLOUDFLARE_API_TOKEN`  | Token for the demo's account, limited to editing Workers scripts and D1 |
   | Secret   | `CLOUDFLARE_ACCOUNT_ID` | The demo's account ID                                                   |
   | Variable | `DEMO_D1_DATABASE_ID`   | The demo database ID                                                    |
   | Variable | `DEMO_URL`              | The demo's address, starting with `https://`                            |

3. Under **Secrets and variables** > **Actions** > **Variables**, add the repository variable `DEPLOY_DEMO` with the value `true`. It has to be a repository variable, because it decides whether the job starts at all.

Every push to `main` that passes all checks then applies new migrations, deploys the build the browser tests ran against, and checks the live address. Migrations run first, so each one must also work with the version still running: add a column in one release and remove the old one in a later release.

If the live check fails, the new version stays up. Roll back from the Worker's **Deployments** page in the Cloudflare dashboard, or revert the commit. Neither undoes a migration.

## Private app

The private app is only ever deployed by hand. Until Access is configured it rejects every request, so the order below never exposes anything.

If it has its own Cloudflare account, sign in to that one first with `npx cf auth login`. On the computer you deploy from, install packages with `npm ci --ignore-scripts`: a hijacked package's install script could otherwise read your keys.

1. Create a second database and put its ID in `DATABASE_IDS.private`. Never use the demo's:

   ```bash
   npx cf d1 create --name financial-dashboard-private
   ```

   ```bash
   npx cf d1 migrations apply <private-database-id>
   ```

2. Generate an encryption key. Keep a copy in a password manager. Without it, every bank must be removed and connected again, which uses up Plaid Trial connections.

   ```bash
   openssl rand -base64 32
   ```

3. Copy `.dev.vars.example` to `.dev.vars.private` and fill it in. Git ignores this file. For the first deploy, use any non-empty placeholder for `ACCESS_AUD`.

4. Deploy with those secrets:

   ```bash
   npx cf deploy --mode private --secrets-file .dev.vars.private
   ```

5. Turn on Zero Trust for your Cloudflare account if you haven't. Then open **Workers & Pages** > **financial-dashboard-private** > **Access** > **Protect this Worker behind Access**, choose **All traffic**, and choose the policy that allows members of your Cloudflare account. To narrow it, edit the application's policy in Zero Trust to include only your email address. The app also checks the address itself, so nobody else gets in either way.

6. Copy the application's audience tag (AUD) into `ACCESS_AUD` in `.dev.vars.private` and deploy again with the same command.

7. In Zero Trust, open the application's cookie settings. Turn on **HttpOnly**, so scripts can't read the sign-in cookie, and set **SameSite** to **Lax**, so other sites can't use it in the background. Both are off by default.

8. Check it: a private browser window should show the Access sign-in page, and signing in should open the app.

### Replacing the encryption key

Do this if `.dev.vars.private` may have been seen by someone else.

1. Generate a new key and set `TOKEN_ENCRYPTION_KEY` to `<new key>,<old key>`, with no spaces. Deploy.
2. Press **Sync all** on the Accounts page. Every bank it reaches is saved again under the new key, including those that need you to sign in again.
3. Remove the comma and the old key, deploy, and sync again. If a bank now says its credential can't be read, put the old key back and repeat step 2.

Keep the old key in your password manager until every bank has synced without it. If that file was seen, replace the Plaid secret in the Plaid dashboard too. If someone may also have a copy of the database, a new key isn't enough, because they can already read the bank tokens: disconnect every bank.

## Plaid

1. Start with `PLAID_ENV` set to `sandbox` in `cloudflare.config.ts` and your Sandbox secret. Plaid's test login is `user_good` / `pass_good`.
2. In the Plaid dashboard, add `https://<private app>/accounts` as an allowed redirect URI, put the same URL in `PLAID_REDIRECT_URI` in `cloudflare.config.ts` and deploy. Phones need it to return from a bank's own sign-in page; Chase, Wells Fargo, Capital One and Schwab all use one.
3. Before switching to real accounts, disconnect every Sandbox bank in the app. Afterwards their tokens no longer work, and their fake balances would count towards your net worth.
4. Confirm the dashboard offers the free Trial plan. It allows 10 connections in total, and removing one does not free its slot. Then change `PLAID_ENV` to `production`, update `PLAID_SECRET` and deploy.
5. Connect one bank first and check its balances and transactions before adding the others.
