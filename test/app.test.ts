import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";
import { errorDto } from "../src/shared/contract.ts";
import { CATEGORIES } from "../src/shared/categories.ts";
import { app } from "../src/worker/app.ts";
import type { AppEnv } from "../src/worker/env.ts";

const demo = env as AppEnv;

async function errorCode(res: Response): Promise<string> {
	return errorDto.parse(await res.json()).error.code;
}

describe("app shell", () => {
	it("rejects writes in demo mode", async () => {
		const res = await app.request("/api/sync", { method: "POST" }, demo);
		expect(res.status).toBe(403);
		expect(await errorCode(res)).toBe("demo_read_only");
	});

	it("returns JSON for unknown API routes", async () => {
		const res = await app.request("/api/nope", {}, demo);
		expect(res.status).toBe(404);
		expect(await errorCode(res)).toBe("not_found");
	});

	it("fails closed in private mode without a verified identity", async () => {
		const res = await app.request("/api/meta", {}, { ...demo, APP_MODE: "private" });
		expect(res.status).toBe(401);
	});

	it("seeds exactly the shared category list", async () => {
		const { results } = await env.DB.prepare(
			"SELECT id, name, kind FROM categories ORDER BY sort_order",
		).all();
		expect(results).toEqual(CATEGORIES.map((c) => ({ ...c })));
	});
});
