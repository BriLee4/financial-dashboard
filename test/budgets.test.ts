import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { parseDollars, splitByBudget } from "../src/client/lib/budgets.ts";
import { budgetDto } from "../src/shared/contract.ts";
import { app } from "../src/worker/app.ts";
import { budgets } from "../src/worker/db/schema.ts";
import { db, readErrorCode } from "./helpers/ledger-fixtures.ts";
import { mockNetwork, signedIn } from "./helpers/private-app.ts";

beforeEach(async () => {
	mockNetwork();
	await db.delete(budgets);
});
afterEach(() => {
	vi.restoreAllMocks();
});

async function list() {
	const res = await signedIn("GET", "/api/budgets");
	expect(res.status).toBe(200);
	return budgetDto.array().parse(await res.json());
}
const put = (categoryId: string, amountCents: unknown) =>
	signedIn("PUT", `/api/budgets/${categoryId}`, { amountCents });

describe("budgets API", () => {
	it("sets, replaces and removes one amount per category", async () => {
		expect(await list()).toEqual([]);
		await put("dining", 40_000);
		await put("groceries", 55_000);
		const replaced = await put("dining", 45_050);
		expect(replaced.status).toBe(200);
		expect(await replaced.json()).toEqual({ categoryId: "dining", amountCents: 45_050 });
		expect(await list()).toEqual([
			{ categoryId: "groceries", amountCents: 55_000 },
			{ categoryId: "dining", amountCents: 45_050 },
		]);

		expect((await signedIn("DELETE", "/api/budgets/dining")).status).toBe(204);
		expect((await signedIn("DELETE", "/api/budgets/dining")).status).toBe(204);
		expect(await list()).toEqual([{ categoryId: "groceries", amountCents: 55_000 }]);
	});

	it.each([
		["income", 1000],
		["transfer", 1000],
		["nope", 1000],
		["dining", 0],
		["dining", -1],
		["dining", 10.5],
		["dining", 100_000_001],
		["dining", "1000"],
	])("rejects %s with %s", async (categoryId, amountCents) => {
		const res = await put(categoryId, amountCents);
		expect(res.status).toBe(400);
		expect(await readErrorCode(res)).toBe("bad_request");
		expect(await list()).toEqual([]);
	});

	it.each(["PUT", "DELETE"])("rejects %s in the demo", async (method) => {
		await put("dining", 40_000);
		const res = await app.request(
			"/api/budgets/dining",
			{
				method,
				headers: { "Content-Type": "application/json" },
				body: method === "PUT" ? JSON.stringify({ amountCents: 1 }) : undefined,
			},
			env,
		);
		expect(res.status).toBe(403);
		expect(await readErrorCode(res)).toBe("demo_read_only");
		expect(await list()).toEqual([{ categoryId: "dining", amountCents: 40_000 }]);
	});
});

const row = (categoryId: string, amountCents: number) => ({
	categoryId,
	amountCents,
	previousCents: 0,
	transactionCount: 1,
});

describe("budget progress", () => {
	it("keeps budgeted categories without spending, and the rest apart", () => {
		const { budgeted, rest } = splitByBudget(
			[row("housing", 900), row("dining", 500)],
			[
				{ categoryId: "travel", amountCents: 100 },
				{ categoryId: "dining", amountCents: 400 },
			],
		);
		expect(budgeted).toEqual([
			{ ...row("dining", 500), budgetCents: 400 },
			{ ...row("travel", 0), transactionCount: 0, budgetCents: 100 },
		]);
		expect(rest).toEqual([row("housing", 900)]);
	});
});

describe("parseDollars", () => {
	it.each([
		["250", 25_000],
		[" $1,250.50 ", 125_050],
		["1234567.8", 123_456_780],
		[".5", 50],
		["12.", 1200],
		// These lose a cent when multiplied by 100 and truncated.
		["1.15", 115],
		["8.29", 829],
		["0", 0],
	])("reads %j as %i cents", (text, cents) => {
		expect(parseDollars(text)).toBe(cents);
	});

	it.each(["", " ", ".", "$", "-5", "1.234", "1,23", "12,34.50", "1e3", "abc", "9".repeat(20)])(
		"rejects %j",
		(text) => {
			expect(parseDollars(text)).toBeNull();
		},
	);
});
