import { Hono } from "hono";
import { describe, expect, it, vi } from "vite-plus/test";
import { app as worker } from "../../src/worker/app.ts";
import { securityHeaders } from "../../src/worker/security/headers.ts";
import { accessToken, mockNetwork, privateEnv } from "../helpers/private-app.ts";

async function csp(dev: boolean): Promise<string> {
	const app = new Hono().use(securityHeaders({ dev })).get("/", (c) => c.text("ok"));
	const { headers } = await app.request("/");
	expect(headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin-allow-popups");
	expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
	return headers.get("Content-Security-Policy") ?? "";
}

describe("security headers", () => {
	it("allow Plaid Link and no inline scripts", async () => {
		const policy = await csp(false);
		expect(policy).toContain("script-src 'self' https://cdn.plaid.com;");
		expect(policy).toContain("frame-src https://cdn.plaid.com;");
		expect(policy).toContain("connect-src 'self' https://*.plaid.com;");
		expect(policy).toContain("frame-ancestors 'none'");
	});

	it("allow Vite's inline scripts in development only", async () => {
		expect(await csp(true)).toContain("script-src 'self' https://cdn.plaid.com 'unsafe-inline'");
	});

	it("replace the stricter demo policy that public/_headers adds to static files", async () => {
		mockNetwork();
		const demoHeaders = { "Content-Security-Policy": "default-src 'self'; script-src 'self'" };
		const ASSETS = { fetch: async () => new Response("<html>", { headers: demoHeaders }) };
		const response = await worker.request(
			"https://finance.example.com/accounts",
			{ headers: { "Cf-Access-Jwt-Assertion": await accessToken() } },
			{ ...privateEnv, ASSETS },
		);
		vi.restoreAllMocks();
		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Security-Policy")).toContain("https://cdn.plaid.com");
	});
});
