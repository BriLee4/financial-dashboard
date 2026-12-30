import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/worker/index.ts" with { type: "cf-worker" };

/**
 * Not secret. To deploy your own copy, replace them with the IDs `cf d1 create` prints. The private
 * one is still a placeholder: it works for local development, but deploying with it fails.
 * The demo's is repeated in package.json, for local migrations.
 */
const DATABASE_IDS = {
	demo: "533bb877-9437-4c92-84ae-7091f42278f3",
	private: "00000000-0000-4000-8000-000000000002",
};

/**
 * One codebase, two Workers:
 *   - default / production / development: the public demo (fake data, read-only, no secrets)
 *   - `--mode private`: the real app (Cloudflare Access + Plaid)
 */
export default defineConfig(({ mode }) => {
	const isPrivate = mode === "private";
	const name = isPrivate ? "financial-dashboard-private" : "financial-dashboard-demo";

	return {
		worker: {
			name,
			compatibilityDate: "2026-12-17",
			entrypoint,
			assets: {
				notFoundHandling: "single-page-application",
				// The private Worker authenticates every request, static files included.
				runWorkerFirst: isPrivate ? true : ["/api/*"],
			},
			// These run old versions against the live database, so a flaw fixed since would stay reachable.
			previewUrls: false,
			// Searches put merchant names in URLs, which must stay out of the logs.
			observability: { enabled: true, redactQueryString: true, logs: { enabled: true } },
			// The private app syncs one bank per run, and only when one is due: see docs/bank-sync.md.
			triggers: [triggers.scheduled({ schedule: isPrivate ? "*/2 * * * *" : "0 11 * * *" })],
			env: {
				APP_MODE: bindings.text(isPrivate ? "private" : "demo"),
				APP_TIMEZONE: bindings.text("America/New_York"),
				ASSETS: bindings.assets(),
				DB: bindings.d1({ name, id: isPrivate ? DATABASE_IDS.private : DATABASE_IDS.demo }),
				...(isPrivate && {
					PLAID_ENV: bindings.text("sandbox"),
					// "https://<private app>/accounts", once it is also registered in the Plaid dashboard.
					// Phones need it to return from a bank's own sign-in page.
					PLAID_REDIRECT_URI: bindings.text(""),
					PLAID_CLIENT_ID: bindings.secret(),
					PLAID_SECRET: bindings.secret(),
					TOKEN_ENCRYPTION_KEY: bindings.secret(),
					ACCESS_TEAM_DOMAIN: bindings.secret(),
					ACCESS_AUD: bindings.secret(),
					ACCESS_ALLOWED_EMAIL: bindings.secret(),
				}),
			},
		},
	};
});
