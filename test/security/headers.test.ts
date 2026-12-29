import { Hono } from "hono";
import { describe, expect, it } from "vite-plus/test";
import { securityHeaders } from "../../src/worker/security/headers.ts";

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
});
