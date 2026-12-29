import { todayIn } from "../dates.ts";
import type { AppEnv } from "../env.ts";
import { createFakeProvider } from "./fake.ts";
import { createPlaidProvider } from "./plaid.ts";
import { ProviderError } from "./types.ts";
import type { BankProvider } from "./types.ts";

export function getProvider(env: AppEnv, id: BankProvider["id"]): BankProvider {
	if (id === "fake") {
		return createFakeProvider(todayIn(env.APP_TIMEZONE));
	}
	const { PLAID_ENV: environment, PLAID_CLIENT_ID: clientId, PLAID_SECRET: secret } = env;
	if (!clientId || !secret || (environment !== "sandbox" && environment !== "production")) {
		throw new ProviderError("fatal", "Plaid isn't configured.");
	}
	return createPlaidProvider({
		environment,
		clientId,
		secret,
		redirectUri: env.PLAID_REDIRECT_URI || null,
	});
}
