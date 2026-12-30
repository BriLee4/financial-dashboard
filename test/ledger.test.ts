import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { CATEGORIES } from "../src/shared/categories.ts";
import {
	accountDto,
	categoryDto,
	ruleDto,
	transactionDto,
	transactionsPageDto,
} from "../src/shared/contract.ts";
import type { RuleInput } from "../src/shared/contract.ts";
import { transactionOverrides, transactions } from "../src/worker/db/schema.ts";
import { applyRules } from "../src/worker/domain/rules.ts";
import {
	db,
	get,
	getErrorCode,
	readErrorCode,
	resetLedger,
	seedAccount,
	seedConnection,
	seedSnapshots,
	seedTransactions,
	write,
} from "./helpers/ledger-fixtures.ts";

beforeEach(resetLedger);

async function listIds(query = ""): Promise<Array<string>> {
	const page = await get(`/api/transactions${query}`, transactionsPageDto);
	return page.items.map((item) => item.id);
}

async function totalsOf(query: string) {
	return (await get(`/api/transactions?${query}`, transactionsPageDto)).totals;
}

async function patch(body: unknown) {
	const res = await write("PATCH", "/api/transactions/t", body);
	expect(res.status).toBe(200);
	return transactionDto.parse(await res.json());
}

async function createRule(rule: RuleInput) {
	const res = await write("POST", "/api/rules", rule);
	expect(res.status).toBe(201);
	return ruleDto.parse(await res.json());
}

async function ruleCategories() {
	const rows = await db
		.select({ id: transactions.id, categoryId: transactions.ruleCategoryId })
		.from(transactions);
	return Object.fromEntries(rows.map((row) => [row.id, row.categoryId]));
}

describe("no data yet", () => {
	it("returns empty lists", async () => {
		await seedConnection();
		expect(await get("/api/accounts", z.array(accountDto))).toEqual([]);
		expect(await get("/api/rules", z.array(ruleDto))).toEqual([]);
		expect(await get("/api/transactions", transactionsPageDto)).toEqual({
			items: [],
			nextCursor: null,
		});
	});
});

describe("GET /api/accounts and /api/categories", () => {
	it("includes the institution and when tracking began", async () => {
		await seedAccount("card", { type: "credit", mask: "1234", balanceCents: -500 });
		await seedAccount("untracked");
		await seedSnapshots("card", { "2026-03-02": -300, "2026-02-27": 0, "2026-03-09": -500 });
		expect(await get("/api/accounts", z.array(accountDto))).toEqual([
			{
				id: "card",
				connectionId: "bank",
				institutionName: "Test Bank",
				name: "card",
				mask: "1234",
				type: "credit",
				subtype: null,
				currency: "USD",
				balanceCents: -500,
				availableCents: null,
				trackedSince: "2026-02-27",
			},
			expect.objectContaining({ id: "untracked", trackedSince: null }),
		]);
	});

	it("lists categories in display order", async () => {
		expect(await get("/api/categories", z.array(categoryDto))).toEqual(CATEGORIES);
	});
});

describe("GET /api/transactions", () => {
	beforeEach(() => seedAccount("checking"));

	it("reports the effective category and where it came from", async () => {
		await seedTransactions([
			{ id: "c", date: "2026-03-01", amount: -1, rule: "dining", override: "travel", note: "hi" },
			{ id: "b", date: "2026-03-01", amount: -1, rule: "dining" },
			{ id: "a", date: "2026-03-01", amount: -1, excluded: true },
		]);
		const { items } = await get("/api/transactions", transactionsPageDto);
		expect(items).toMatchObject([
			{ categoryId: "travel", categorySource: "override", note: "hi", excluded: false },
			{ categoryId: "dining", categorySource: "rule", note: null, excluded: false },
			{ categoryId: "shopping", categorySource: "provider", note: null, excluded: true },
		]);
		expect(await listIds("?categoryId=dining")).toEqual(["b"]);
	});

	it("pages through ties on the same date without gaps or repeats", async () => {
		await seedTransactions([
			{ id: "a", date: "2026-03-02", amount: -1 },
			{ id: "b", date: "2026-03-01", amount: -1 },
			{ id: "c", date: "2026-03-01", amount: -1 },
			{ id: "d", date: "2026-03-01", amount: -1 },
			{ id: "e", date: "2026-02-28", amount: -1 },
			{ id: "f", date: "2026-02-27", amount: -1 },
		]);
		const pages: Array<string> = [];
		let cursor: string | null = "";
		while (cursor !== null) {
			const query: string = cursor && `&cursor=${encodeURIComponent(cursor)}`;
			const page = await get(`/api/transactions?limit=2${query}`, transactionsPageDto);
			pages.push(page.items.map((item) => item.id).join(""));
			cursor = page.nextCursor;
		}
		expect(pages).toEqual(["ad", "cb", "ef"]);
	});

	it("filters by month edges and account", async () => {
		await seedAccount("savings");
		await seedTransactions([
			{ id: "jan", date: "2026-01-31", amount: -1 },
			{ id: "first", date: "2026-02-01", amount: -1 },
			{ id: "last", date: "2026-02-28", amount: -1, accountId: "savings" },
			{ id: "mar", date: "2026-03-01", amount: -1 },
		]);
		expect(await listIds("?month=2026-02")).toEqual(["last", "first"]);
		expect(await listIds("?month=2026-02&accountId=savings")).toEqual(["last"]);
	});

	it("searches merchant and description, taking wildcards literally", async () => {
		await seedTransactions([
			{ id: "a", date: "2026-03-01", amount: -1, merchant: "100% Juice" },
			{ id: "b", date: "2026-03-01", amount: -1, merchant: "1000 Juices" },
			{ id: "c", date: "2026-03-01", amount: -1, description: "SQ_JUICE BAR" },
		]);
		expect(await listIds("?search=juice")).toEqual(["c", "b", "a"]);
		expect(await listIds("?search=100%25")).toEqual(["a"]);
		expect(await listIds("?search=sq_j")).toEqual(["c"]);
		expect(await listIds("?search=_")).toEqual(["c"]);
		// Longer than D1 accepts in a LIKE pattern.
		expect(await listIds(`?search=${"x".repeat(100)}`)).toEqual([]);
	});

	it("adds up everything that matches a filter, counting like the monthly totals", async () => {
		await seedTransactions([
			{ id: "a", date: "2026-03-01", amount: -500, provider: "dining" },
			{ id: "b", date: "2026-03-02", amount: -300, provider: "dining" },
			{ id: "refund", date: "2026-03-03", amount: 100, provider: "dining" },
			{ id: "excluded", date: "2026-03-04", amount: -40, excluded: true },
			{ id: "euro", date: "2026-03-05", amount: -40, currency: "EUR" },
			{ id: "pay", date: "2026-03-06", amount: 9000, provider: "income" },
			{ id: "move", date: "2026-03-07", amount: -7000, provider: "transfer" },
			{ id: "earlier", date: "2026-02-07", amount: -20, provider: "dining" },
		]);
		expect(await totalsOf("month=2026-03&limit=1")).toEqual({
			count: 7,
			incomeCents: 9000,
			spendingCents: 700,
		});
		expect(await totalsOf("categoryId=dining")).toMatchObject({ count: 4, spendingCents: 720 });
		expect(await totalsOf("search=nothing")).toEqual({
			count: 0,
			incomeCents: 0,
			spendingCents: 0,
		});

		const first = await get("/api/transactions?month=2026-03&limit=1", transactionsPageDto);
		expect(await totalsOf(`month=2026-03&cursor=${first.nextCursor}`)).toBeUndefined();
		expect(await totalsOf("limit=1")).toBeUndefined();
	});

	it.each([
		"cursor=",
		"cursor=!!!",
		`cursor=${btoa("nonsense")}`,
		`cursor=${btoa("2026-03-01|")}`,
		"limit=0",
		"limit=101",
		"month=2026-3",
	])("rejects %s", async (query) => {
		expect(await getErrorCode(`/api/transactions?${query}`)).toBe("bad_request");
	});
});

describe("PATCH /api/transactions/:id", () => {
	beforeEach(async () => {
		await seedAccount("checking");
		await seedTransactions([{ id: "t", date: "2026-03-01", amount: -1, rule: "dining" }]);
	});

	it("changes only the fields it is given", async () => {
		expect(await patch({ categoryId: "travel" })).toMatchObject({
			categoryId: "travel",
			categorySource: "override",
		});
		await patch({ note: "  Lisbon  " });
		expect(await patch({ excluded: true })).toMatchObject({
			categoryId: "travel",
			note: "Lisbon",
			excluded: true,
		});
		expect(await patch({ categoryId: null })).toMatchObject({
			categoryId: "dining",
			categorySource: "rule",
			note: "Lisbon",
			excluded: true,
		});
	});

	it("leaves no override row once nothing is left in it", async () => {
		await patch({ categoryId: "travel", note: "x", excluded: true });
		await patch({ categoryId: null, note: "" });
		expect(await db.select().from(transactionOverrides)).toHaveLength(1);
		await patch({ excluded: false });
		expect(await db.select().from(transactionOverrides)).toEqual([]);
		await patch({});
		expect(await db.select().from(transactionOverrides)).toEqual([]);
	});

	it("rejects unknown transactions, unknown categories and invalid bodies", async () => {
		const missing = await write("PATCH", "/api/transactions/nope", { note: "x" });
		expect(missing.status).toBe(404);
		expect(await readErrorCode(missing)).toBe("not_found");

		for (const body of [{ categoryId: "nope" }, { excluded: "yes" }, { note: "x".repeat(501) }]) {
			const res = await write("PATCH", "/api/transactions/t", body);
			expect(res.status).toBe(400);
			expect(await readErrorCode(res)).toBe("bad_request");
		}
		expect(await db.select().from(transactionOverrides)).toEqual([]);
	});
});

describe("rules", () => {
	beforeEach(async () => {
		await seedAccount("checking");
		await seedTransactions([
			{ id: "eats", date: "2026-03-01", amount: -1, merchant: "Uber Eats" },
			{ id: "ride", date: "2026-03-01", amount: -1, merchant: "UBER" },
			{ id: "other", date: "2026-03-01", amount: -1, merchant: "100% Juice" },
		]);
	});

	it("applies exact over contains, then the newest, ignoring case", async () => {
		await createRule({ matchType: "exact", pattern: "uber", categoryId: "transport" });
		await createRule({ matchType: "contains", pattern: "Uber", categoryId: "travel" });
		expect(await ruleCategories()).toEqual({ eats: "travel", ride: "transport", other: null });

		const newest = await createRule({
			matchType: "contains",
			pattern: "EATS",
			categoryId: "dining",
		});
		expect(await ruleCategories()).toEqual({ eats: "dining", ride: "transport", other: null });

		const listed = await get("/api/rules", z.array(ruleDto));
		expect(listed).toHaveLength(3);
		expect(listed[0]).toEqual(newest);
	});

	it("replaces a rule for the same text, ignoring case", async () => {
		await createRule({ matchType: "contains", pattern: "uber", categoryId: "travel" });
		await createRule({ matchType: "exact", pattern: "Uber", categoryId: "transport" });
		const latest = await createRule({ matchType: "exact", pattern: "UBER", categoryId: "dining" });

		const listed = await get("/api/rules", z.array(ruleDto));
		expect(listed.map((rule) => [rule.matchType, rule.pattern])).toEqual([
			["exact", "UBER"],
			["contains", "uber"],
		]);
		expect(await ruleCategories()).toEqual({ eats: "travel", ride: "dining", other: null });
		// With the older rule gone, deleting this one doesn't bring its category back.
		await write("DELETE", `/api/rules/${latest.id}`);
		expect(await ruleCategories()).toEqual({ eats: "travel", ride: "travel", other: null });
	});

	it("falls back when a rule is deleted", async () => {
		const older = await createRule({
			matchType: "contains",
			pattern: "uber",
			categoryId: "travel",
		});
		const newer = await createRule({
			matchType: "contains",
			pattern: "eats",
			categoryId: "dining",
		});

		expect((await write("DELETE", `/api/rules/${newer.id}`)).status).toBe(204);
		expect(await ruleCategories()).toEqual({ eats: "travel", ride: "travel", other: null });
		await write("DELETE", `/api/rules/${older.id}`);
		expect(await ruleCategories()).toEqual({ eats: null, ride: null, other: null });

		const again = await write("DELETE", `/api/rules/${newer.id}`);
		expect(again.status).toBe(404);
		expect(await readErrorCode(again)).toBe("not_found");
	});

	it("treats wildcards in patterns literally", async () => {
		await createRule({ matchType: "contains", pattern: "0% j", categoryId: "groceries" });
		await createRule({ matchType: "contains", pattern: "u%r", categoryId: "travel" });
		expect(await ruleCategories()).toEqual({ eats: null, ride: null, other: "groceries" });
	});

	it("keeps a user's override above a new rule", async () => {
		await write("PATCH", "/api/transactions/ride", { categoryId: "services" });
		await createRule({ matchType: "exact", pattern: "uber", categoryId: "transport" });
		expect(await listIds("?categoryId=services")).toEqual(["ride"]);
	});

	it("recomputes only the transactions in scope, however many there are", async () => {
		await createRule({ matchType: "contains", pattern: "uber", categoryId: "travel" });
		await db
			.update(transactions)
			.set({ ruleCategoryId: null })
			.where(eq(transactions.accountId, "checking"));

		const unknown = Array.from({ length: 500 }, (_, i) => `unknown-${i}`);
		await applyRules(db, { transactionExternalIds: [...unknown, "eats-ext"] });
		expect(await ruleCategories()).toEqual({ eats: "travel", ride: null, other: null });

		await applyRules(db, { transactionExternalIds: [] });
		expect(await ruleCategories()).toEqual({ eats: "travel", ride: null, other: null });
	});

	it.each([
		{ matchType: "exact", pattern: "uber", categoryId: "nope" },
		{ matchType: "exact", pattern: " u ", categoryId: "travel" },
		{ matchType: "regex", pattern: "uber", categoryId: "travel" },
	])("rejects %o", async (rule) => {
		const res = await write("POST", "/api/rules", rule);
		expect(res.status).toBe(400);
		expect(await readErrorCode(res)).toBe("bad_request");
	});
});
