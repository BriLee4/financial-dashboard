/** Bindings, narrowed by hand because the private-only values are absent in demo mode. */
export interface AppEnv {
	APP_MODE: "demo" | "private";
	APP_TIMEZONE: string;
	ASSETS: Fetcher;
	DB: D1Database;
	PLAID_ENV?: "sandbox" | "production";
	PLAID_REDIRECT_URI?: string;
	PLAID_CLIENT_ID?: string;
	PLAID_SECRET?: string;
	/** Base64-encoded 32-byte AES-GCM key, or "new,old" while replacing one. */
	TOKEN_ENCRYPTION_KEY?: string;
	/** e.g. "your-team.cloudflareaccess.com" */
	ACCESS_TEAM_DOMAIN?: string;
	ACCESS_AUD?: string;
	ACCESS_ALLOWED_EMAIL?: string;
}

export interface HonoEnv {
	Bindings: AppEnv;
	Variables: { userEmail: string | null };
}
