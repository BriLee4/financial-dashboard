import { env } from "cloudflare:workers";
import { and, count, eq, gt, like, ne, sum } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { budgetDto, connectionDto } from "../../src/shared/contract.ts";
import { app } from "../../src/worker/app.ts";
import { createDb } from "../../src/worker/db/client.ts";
import {
	accounts,
	balanceSnapshots,
	budgets,
	connections,
	transactions,
} from "../../src/worker/db/schema.ts";
import type { AppEnv } from "../../src/worker/env.ts";
import worker from "../../src/worker/index.ts";
import { FAKE_CONNECTIONS } from "../../src/worker/providers/fake.ts";

const demo = env as AppEnv;
const db = createDb(env.DB);
const visit = () => app.request("/api/connections", {}, demo);

async function totals() {
	const [transactionCount] = await db.select({ n: count() }).from(transactions);
	const [snapshotCount] = await db.select({ n: count() }).from(balanceSnapshots);
	return { transactions: transactionCount?.n ?? 0, snapshots: snapshotCount?.n ?? 0 };
}

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

// These steps share one database and run in order.
describe("demo data", () => {
	it("is there for the first visitors, even when they arrive together", async () => {
		vi.useFakeTimers({ now: new Date("2027-01-15T17:00:00Z"), toFake: ["Date"] });
		const responses = await Promise.all([visit(), visit(), visit()]);
		for (const response of responses) {
			const list = connectionDto.array().parse(await response.json());
			expect(list).toHaveLength(FAKE_CONNECTIONS.length);
			expect(list.every((row) => row.accountCount > 0 && row.status === "active")).toBe(true);
		}
		const { transactions: rows, snapshots } = await totals();
		expect(rows).toBeGreaterThan(800);
		expect(snapshots).toBe(5 * (31 + 365 + 15));
	});

	it("isn't generated again for later requests", async () => {
		vi.useFakeTimers({ now: new Date("2027-01-15T18:00:00Z"), toFake: ["Date"] });
		const batch = vi.spyOn(env.DB, "batch");
		const prepare = vi.spyOn(env.DB, "prepare");
		await visit();
		expect(batch).not.toHaveBeenCalled();
		expect(prepare).toHaveBeenCalledTimes(1);
	});

	it("catches up after several days, settling what was pending", async () => {
		// As if this demo had been filled before budgets existed.
		await db.delete(budgets);
		vi.useFakeTimers({ now: new Date("2027-01-20T11:00:00Z"), toFake: ["Date"] });
		const before = await totals();
		await worker.scheduled({ cron: "", scheduledTime: 0, noRetry() {} }, demo);
		const after = await totals();
		expect(after.transactions).toBeGreaterThan(before.transactions);
		expect(after.snapshots).toBe(before.snapshots + 5 * 5);

		const pending = await db
			.select({ date: transactions.date })
			.from(transactions)
			.where(eq(transactions.pending, true));
		expect(pending.length).toBeGreaterThan(0);
		for (const { date } of pending) {
			expect(date >= "2027-01-19").toBe(true);
		}
		const [leftovers] = await db
			.select({ n: count() })
			.from(transactions)
			.where(like(transactions.externalId, "removed:%"));
		expect(leftovers?.n).toBe(0);

		const res = await app.request("/api/budgets", {}, demo);
		expect(budgetDto.array().parse(await res.json()).length).toBeGreaterThan(2);
	});

	it("keeps every balance equal to the first one plus the transactions since", async () => {
		const banked = await db.select().from(accounts).where(ne(accounts.type, "investment"));
		expect(banked).toHaveLength(4);
		for (const { id, balanceCents } of banked) {
			const [first] = await db
				.select()
				.from(balanceSnapshots)
				.where(eq(balanceSnapshots.accountId, id))
				.orderBy(balanceSnapshots.date)
				.limit(1);
			const [since] = await db
				.select({ total: sum(transactions.amountCents).mapWith(Number) })
				.from(transactions)
				.where(and(eq(transactions.accountId, id), gt(transactions.date, first?.date ?? "")));
			expect((first?.balanceCents ?? 0) + (since?.total ?? 0)).toBe(balanceCents);
		}
	});

	it("does nothing on the schedule when the mode is unknown", async () => {
		await db.delete(connections);
		await worker.scheduled(
			{ cron: "", scheduledTime: 0, noRetry() {} },
			// @ts-expect-error A mode that doesn't exist.
			{ ...demo, APP_MODE: "x" },
		);
		expect(await totals()).toEqual({ transactions: 0, snapshots: 0 });
	});
});
