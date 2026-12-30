import { generateKeyPair, SignJWT, UnsecuredJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { errorDto } from "../../src/shared/contract.ts";
import { app } from "../../src/worker/app.ts";
import type { AppEnv } from "../../src/worker/env.ts";
import {
	accessToken,
	AUDIENCE,
	EMAIL,
	mockNetwork,
	privateEnv,
	TEAM,
} from "../helpers/private-app.ts";

const assets: Fetcher = {
	fetch: async () => new Response("<html>app</html>"),
	connect() {
		throw new Error("unused");
	},
};

async function visit(token: string | null, env: Partial<AppEnv> = {}, path = "/api/connections") {
	return app.request(
		path,
		{ headers: token === null ? {} : { "Cf-Access-Jwt-Assertion": token } },
		{ ...privateEnv, ASSETS: assets, ...env },
	);
}

async function read(path: string, site: string, mode: AppEnv["APP_MODE"] = "private") {
	const headers = { "Cf-Access-Jwt-Assertion": await accessToken(), "Sec-Fetch-Site": site };
	const response = await app.request(
		path,
		{ headers },
		{ ...privateEnv, APP_MODE: mode, ASSETS: assets },
	);
	return response.status;
}

async function writeBudget(headers: Record<string, string>) {
	return app.request(
		"https://finance.example.com/api/budgets/dining",
		{
			method: "PUT",
			headers: {
				"Cf-Access-Jwt-Assertion": await accessToken(),
				"Content-Type": "application/json",
				...headers,
			},
			body: JSON.stringify({ amountCents: 100 }),
		},
		privateEnv,
	);
}

beforeEach(() => {
	mockNetwork();
	vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
	vi.restoreAllMocks();
});

describe("Cloudflare Access", () => {
	it("accepts a valid token, whatever the case of the email", async () => {
		expect((await visit(await accessToken())).status).toBe(200);
		expect((await visit(await accessToken({ email: "Owner@Example.COM" }))).status).toBe(200);
	});

	it.each([
		["another app's audience", { audience: "other-app" }],
		["another team's issuer", { issuer: "https://evil.cloudflareaccess.com" }],
		["another user", { email: "someone@example.com" }],
		["no email, as with a service token", { email: null }],
		["an expired token", { expires: "-1h" }],
		["a token that never expires", { expires: null }],
	])("rejects %s", async (_name, options) => {
		expect((await visit(await accessToken(options))).status).toBe(401);
	});

	it("rejects a token signed with another key", async () => {
		const { privateKey } = await generateKeyPair("RS256");
		expect((await visit(await accessToken({ key: privateKey }))).status).toBe(401);
	});

	it("rejects unsigned tokens and unexpected algorithms", async () => {
		const claims = { email: EMAIL };
		const unsigned = new UnsecuredJWT(claims)
			.setIssuer(`https://${TEAM}`)
			.setAudience(AUDIENCE)
			.setExpirationTime("1h")
			.encode();
		const hmac = await new SignJWT(claims)
			.setProtectedHeader({ alg: "HS256", kid: "test-key" })
			.setIssuer(`https://${TEAM}`)
			.setAudience(AUDIENCE)
			.setExpirationTime("1h")
			.sign(new TextEncoder().encode("a shared secret that is long enough"));
		for (const token of [unsigned, hmac, "not a token", ""]) {
			expect((await visit(token)).status).toBe(401);
		}
	});

	it("rejects a missing header without saying why", async () => {
		const missing = await visit(null);
		const expired = await visit(await accessToken({ expires: "-1h" }));
		expect(missing.status).toBe(401);
		expect(errorDto.parse(await missing.json())).toEqual(errorDto.parse(await expired.json()));
	});

	it.each(["ACCESS_TEAM_DOMAIN", "ACCESS_AUD", "ACCESS_ALLOWED_EMAIL"] as const)(
		"rejects everyone when %s is missing or empty",
		async (name) => {
			const token = await accessToken();
			expect((await visit(token, { [name]: undefined })).status).toBe(401);
			expect((await visit(token, { [name]: "" })).status).toBe(401);
		},
	);

	it("rejects an unknown mode and a team domain outside Access", async () => {
		const token = await accessToken();
		// @ts-expect-error A mode that doesn't exist.
		expect((await visit(token, { APP_MODE: "staging" })).status).toBe(401);
		expect((await visit(token, { ACCESS_TEAM_DOMAIN: "evil.example.com" })).status).toBe(401);
	});

	it("protects static files too", async () => {
		expect((await visit(null, {}, "/")).status).toBe(401);
		const res = await visit(await accessToken(), {}, "/");
		expect(await res.text()).toBe("<html>app</html>");
	});

	it("adds security headers to responses whose own headers are read-only", async () => {
		// Real asset responses are immutable. A redirect is the one kind a test can make.
		vi.spyOn(assets, "fetch").mockResolvedValue(Response.redirect("https://example.com/"));
		const res = await visit(await accessToken(), {}, "/");
		expect(res.status).toBe(302);
		expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
	});
});

describe("cross-site requests", () => {
	it.each([
		["another site", { "Sec-Fetch-Site": "cross-site" }],
		["a sibling subdomain", { "Sec-Fetch-Site": "same-site" }],
		["another origin", { Origin: "https://evil.example.com" }],
		[
			"a forged origin with the wrong site",
			{ "Sec-Fetch-Site": "cross-site", Origin: "https://finance.example.com" },
		],
		["an unlabelled client", {}],
	])("refuses writes from %s", async (_name, headers) => {
		expect((await writeBudget(headers)).status).toBe(403);
	});

	it("refuses private reads by other sites, but not links to the app", async () => {
		for (const site of ["cross-site", "same-site"]) {
			expect(await read("/api/transactions?search=clinic", site)).toBe(403);
			expect(await read("/accounts?oauth_state_id=1", site)).toBe(200);
		}
		expect(await read("/api/connections", "same-origin")).toBe(200);
		expect(await read("/api/connections", "none")).toBe(200);
		// The demo has nothing to hide, and people may link to its API.
		expect(await read("/api/meta", "cross-site", "demo")).toBe(200);
	});

	it("allows writes from the app itself", async () => {
		expect((await writeBudget({ "Sec-Fetch-Site": "same-origin" })).status).toBe(200);
		expect((await writeBudget({ Origin: "https://finance.example.com" })).status).toBe(200);
	});
});
