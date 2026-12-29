import { env } from "cloudflare:workers";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { vi } from "vite-plus/test";
import { z } from "zod";
import { app } from "../../src/worker/app.ts";
import type { AppEnv } from "../../src/worker/env.ts";

export const TEAM = "test-team.cloudflareaccess.com";
export const AUDIENCE = "test-audience";
export const EMAIL = "owner@example.com";
export const ENCRYPTION_KEY = btoa("0123456789abcdef0123456789abcdef");

export const privateEnv: AppEnv = {
	...(env as AppEnv),
	APP_MODE: "private",
	PLAID_ENV: "sandbox",
	PLAID_CLIENT_ID: "client-id",
	PLAID_SECRET: "plaid-secret-value",
	TOKEN_ENCRYPTION_KEY: ENCRYPTION_KEY,
	ACCESS_TEAM_DOMAIN: TEAM,
	ACCESS_AUD: AUDIENCE,
	ACCESS_ALLOWED_EMAIL: EMAIL,
};

const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
export const signingKey = privateKey;

export interface TokenOptions {
	issuer?: string;
	audience?: string;
	email?: string | null;
	expires?: string | null;
	key?: CryptoKey;
}

/** What Cloudflare Access would send, with any part changed. */
export async function accessToken(options: TokenOptions = {}): Promise<string> {
	const { issuer = `https://${TEAM}`, audience = AUDIENCE, email = EMAIL } = options;
	const { expires = "1h", key = signingKey } = options;
	const jwt = new SignJWT(email === null ? {} : { email })
		.setProtectedHeader({ alg: "RS256", kid: "test-key" })
		.setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
		.setIssuer(issuer)
		.setAudience([audience]);
	if (expires !== null) {
		jwt.setExpirationTime(expires);
	}
	return jwt.sign(key);
}

const plaidRequest = z.looseObject({ access_token: z.string().optional() });
export interface PlaidCall {
	path: string;
	body: z.infer<typeof plaidRequest>;
}
type PlaidReply = (call: PlaidCall) => { status?: number; body: unknown };

/** Replaces the network: serves the Access signing keys, and Plaid through `plaid`. */
export function mockNetwork(plaid?: PlaidReply): Array<PlaidCall> {
	const calls: Array<PlaidCall> = [];
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const request = new Request(input, init);
		const url = new URL(request.url);
		if (url.href === `https://${TEAM}/cdn-cgi/access/certs`) {
			const jwk = await exportJWK(publicKey);
			return Response.json({ keys: [{ ...jwk, kid: "test-key", alg: "RS256", use: "sig" }] });
		}
		if (url.origin === "https://sandbox.plaid.com" && plaid) {
			const call = {
				path: url.pathname,
				body: plaidRequest.parse(await request.json()),
			};
			calls.push(call);
			const { status = 200, body } = plaid(call);
			return Response.json(body, { status });
		}
		throw new Error(`Unexpected request to ${url.origin}${url.pathname}`);
	});
	return calls;
}

/** A request from the signed-in user's own browser. */
export async function signedIn(method: string, path: string, body?: unknown): Promise<Response> {
	return app.request(
		`https://finance.example.com${path}`,
		{
			method,
			headers: {
				"Cf-Access-Jwt-Assertion": await accessToken(),
				"Sec-Fetch-Site": "same-origin",
				"Content-Type": "application/json",
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		},
		privateEnv,
	);
}
