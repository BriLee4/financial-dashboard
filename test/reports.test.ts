import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
	cashFlowDto,
	metaDto,
	netWorthDto,
	recurringDto,
	spendingDto,
	summaryDto,
} from "../src/shared/contract.ts";
import { addDays } from "../src/worker/dates.ts";
import { accounts } from "../src/worker/db/schema.ts";
import {
	db,
	get,
	getErrorCode,
	resetLedger,
	seedAccount,
	seedConnection,
	seedSnapshots,
	seedTransactions,
} from "./helpers/ledger-fixtures.ts";

function setNow(iso: string) {
	vi.setSystemTime(new Date(iso));
}

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ["Date"] });
	setNow("2026-03-10T16:00:00Z");
	await resetLedger();
});
afterEach(() => {
	vi.useRealTimers();
});

describe("no data yet", () => {
	it("answers every report", async () => {
		await seedConnection();
		const zero = { incomeCents: 0, spendingCents: 0, netCents: 0 };
		expect(await get("/api/meta", metaDto)).toEqual({
			mode: "demo",
			readOnly: true,
			userEmail: null,
			today: "2026-03-10",
			lastSyncedAt: null,
		});
		expect(await get("/api/summary", summaryDto)).toEqual({
			current: { month: "2026-03", ...zero },
			previous: { month: "2026-02", ...zero },
			netWorthCents: 0,
			assetsCents: 0,
			liabilitiesCents: 0,
		});
		expect(await get("/api/spending", spendingDto)).toEqual({
			month: "2026-03",
			totalCents: 0,
			categories: [],
		});
		expect(await get("/api/cash-flow", cashFlowDto)).toHaveLength(12);
		expect(await get("/api/net-worth", netWorthDto)).toEqual([]);
		expect(await get("/api/recurring", recurringDto)).toEqual([]);
	});
});

describe("GET /api/meta", () => {
	it("uses the app's timezone for today and reports the latest sync", async () => {
		await seedAccount("checking");
		setNow("2026-03-11T02:00:00Z"); // Still the 10th in New York.
		const meta = await get("/api/meta", metaDto);
		expect(meta.today).toBe("2026-03-10");
		expect(meta.lastSyncedAt).toBe("2026-03-10T11:00:00.000Z");
	});
});

describe("GET /api/summary", () => {
	beforeEach(() => seedAccount("checking"));

	it("reads a transaction at most twice", async () => {
		await seedTransactions(
			Array.from({ length: 30 }, () => ({ date: "2026-03-01", amount: -100 })),
		);
		const batch = vi.spyOn(env.DB, "batch");
		await get("/api/summary", summaryDto);
		const results = await batch.mock.results[0]?.value;
		batch.mockRestore();
		expect(results?.[0]?.meta.rows_read).toBeLessThan(30 * 2 + 5);
	});

	it("counts income and spending net of refunds, and nothing else", async () => {
		await seedTransactions([
			{ date: "2026-03-01", amount: 500_000, provider: "income" },
			{ date: "2026-03-02", amount: -10_000 },
			{ date: "2026-03-03", amount: 2500 }, // Refund.
			{ date: "2026-03-04", amount: -700, pending: true },
			{ date: "2026-03-05", amount: -90_000, provider: "transfer" },
			{ date: "2026-03-05", amount: 90_000, provider: "transfer" },
			{ date: "2026-03-06", amount: -40_000, excluded: true },
			{ date: "2026-03-07", amount: -60_000, currency: "EUR" },
		]);
		const { current } = await get("/api/summary", summaryDto);
		expect(current).toEqual({
			month: "2026-03",
			incomeCents: 500_000,
			spendingCents: 8200,
			netCents: 491_800,
		});
	});

	it("decides what counts by override, then rule, then provider", async () => {
		await seedTransactions([
			{ date: "2026-03-01", amount: -100, provider: "transfer", rule: "dining" },
			{ date: "2026-03-01", amount: -1000, provider: "dining", rule: "transfer" },
			{ date: "2026-03-01", amount: -10_000, rule: "transfer", override: "dining" },
			{ date: "2026-03-01", amount: -100_000, rule: "dining", override: "transfer" },
		]);
		const { current } = await get("/api/summary", summaryDto);
		expect(current.spendingCents).toBe(10_100);
	});

	it("compares an unfinished month with the same days of the previous one", async () => {
		await seedTransactions([
			{ date: "2026-01-31", amount: -1 },
			{ date: "2026-02-01", amount: -10 },
			{ date: "2026-02-10", amount: -100 },
			{ date: "2026-02-11", amount: -1000 },
			{ date: "2026-03-01", amount: -10_000 },
		]);
		const inProgress = await get("/api/summary", summaryDto);
		expect(inProgress.previous.spendingCents).toBe(110);
		expect(inProgress.current.spendingCents).toBe(10_000);

		const finished = await get("/api/summary?month=2026-02", summaryDto);
		expect(finished.previous.spendingCents).toBe(1);
		expect(finished.current.spendingCents).toBe(1110);
	});

	it("compares 31 March with all of February", async () => {
		setNow("2026-03-31T16:00:00Z");
		await seedTransactions([
			{ date: "2026-02-28", amount: -100 },
			{ date: "2026-03-01", amount: -10 },
			{ date: "2026-03-31", amount: -20 },
		]);
		const { current, previous } = await get("/api/summary", summaryDto);
		expect(previous.spendingCents).toBe(100);
		expect(current.spendingCents).toBe(30);
	});

	it("splits balances into assets and liabilities, in USD only", async () => {
		await seedAccount("savings", { balanceCents: 1000 });
		await seedAccount("card", { type: "credit", balanceCents: -300 });
		await seedAccount("euro", { balanceCents: 5000, currency: "EUR" });
		expect(await get("/api/summary", summaryDto)).toMatchObject({
			assetsCents: 1000,
			liabilitiesCents: -300,
			netWorthCents: 700,
		});
	});

	it("rejects an invalid month", async () => {
		expect(await getErrorCode("/api/summary?month=2026-13")).toBe("bad_request");
	});
});

describe("GET /api/spending", () => {
	it("breaks spending down by category, largest first", async () => {
		await seedAccount("checking");
		await seedTransactions([
			{ date: "2026-03-01", amount: -1000, provider: "dining" },
			{ date: "2026-03-02", amount: 200, provider: "dining" },
			{ date: "2026-03-02", amount: -5000, override: "groceries" },
			{ date: "2026-03-02", amount: -9000, provider: "transfer" },
			{ date: "2026-03-02", amount: 9000, provider: "income" },
			{ date: "2026-02-10", amount: -300, provider: "dining" },
			{ date: "2026-02-11", amount: -400, provider: "dining" },
			{ date: "2026-02-05", amount: -700, provider: "travel" },
		]);
		const spending = await get("/api/spending", spendingDto);
		expect(spending).toEqual({
			month: "2026-03",
			totalCents: 5800,
			categories: [
				{ categoryId: "groceries", amountCents: 5000, previousCents: 0, transactionCount: 1 },
				{ categoryId: "dining", amountCents: 800, previousCents: 300, transactionCount: 2 },
				{ categoryId: "travel", amountCents: 0, previousCents: 700, transactionCount: 0 },
			],
		});
		const summary = await get("/api/summary", summaryDto);
		expect(summary.current.spendingCents).toBe(spending.totalCents);
	});
});

describe("GET /api/cash-flow", () => {
	it("returns months oldest first, with zeros for quiet ones", async () => {
		await seedAccount("checking");
		await seedTransactions([
			{ date: "2025-12-31", amount: -1 },
			{ date: "2026-01-01", amount: 900, provider: "income" },
			{ date: "2026-01-31", amount: -100 },
			{ date: "2026-03-01", amount: -50 },
		]);
		expect(await get("/api/cash-flow?months=3", cashFlowDto)).toEqual([
			{ month: "2026-01", incomeCents: 900, spendingCents: 100, netCents: 800 },
			{ month: "2026-02", incomeCents: 0, spendingCents: 0, netCents: 0 },
			{ month: "2026-03", incomeCents: 0, spendingCents: 50, netCents: -50 },
		]);
	});

	it.each(["0", "61", "abc"])("rejects months=%s", async (months) => {
		expect(await getErrorCode(`/api/cash-flow?months=${months}`)).toBe("bad_request");
	});
});

describe("GET /api/net-worth", () => {
	it("carries each account's last balance across gaps and ends on live balances", async () => {
		await seedAccount("checking", { balanceCents: 1500 });
		await seedAccount("card", { type: "credit", balanceCents: -50 });
		await seedAccount("euro", { balanceCents: 9999, currency: "EUR" });
		await seedSnapshots("checking", { "2026-03-06": 1000, "2026-03-09": 1200, "2026-03-10": 1 });
		await seedSnapshots("card", { "2026-03-07": -400 });
		await seedSnapshots("euro", { "2026-03-01": 9999 });

		const series = await get("/api/net-worth?range=all", netWorthDto);
		expect(series.map((p) => [p.date, p.assetsCents, p.liabilitiesCents, p.netWorthCents])).toEqual(
			[
				["2026-03-06", 1000, 0, 1000],
				["2026-03-07", 1000, -400, 600],
				["2026-03-08", 1000, -400, 600],
				["2026-03-09", 1200, -400, 800],
				["2026-03-10", 1500, -50, 1450],
			],
		);
	});

	it("opens a range with balances last seen before it", async () => {
		await seedAccount("checking", { balanceCents: 700 });
		await seedSnapshots("checking", { "2025-06-01": 100, "2025-07-01": -200, "2026-03-01": 700 });

		const series = await get("/api/net-worth?range=30d", netWorthDto);
		expect(series).toHaveLength(31);
		expect(series[0]).toEqual({
			date: "2026-02-08",
			assetsCents: 0,
			liabilitiesCents: -200,
			netWorthCents: -200,
		});
		expect(series.find((p) => p.date === "2026-03-01")).toMatchObject({
			assetsCents: 700,
			liabilitiesCents: 0,
		});
	});

	it("reads only the days it shows, however long the history is", async () => {
		await seedAccount("checking", { balanceCents: 700 });
		await seedAccount("savings", { balanceCents: 50 });
		const history = Array.from({ length: 400 }, (_, i) => [addDays("2026-03-09", -i), i] as const);
		for (let i = 0; i < history.length; i += 30) {
			await seedSnapshots("checking", Object.fromEntries(history.slice(i, i + 30)));
		}
		await seedSnapshots("savings", { "2026-03-08": 50 });

		const batch = vi.spyOn(env.DB, "batch");
		const series = await get("/api/net-worth?range=30d", netWorthDto);
		const results = await batch.mock.results[0]?.value;
		batch.mockRestore();
		// One read per balance shown, and a few to find where each account's start.
		expect(results?.[0]?.meta.rows_read).toBeLessThan(40);
		// 29 days before the newest snapshot, whose balance is 0.
		expect(series[0]).toMatchObject({ date: "2026-02-08", assetsCents: 29 });
		expect(series.at(-2)).toMatchObject({ date: "2026-03-09", assetsCents: 50 });
	});

	it("shows today for an account that has no history yet", async () => {
		await seedAccount("checking", { balanceCents: 700 });
		expect(await get("/api/net-worth", netWorthDto)).toMatchObject([
			{ date: "2026-03-10", netWorthCents: 700 },
		]);
	});

	it("follows live balances between syncs", async () => {
		await seedAccount("checking", { balanceCents: 700 });
		await seedSnapshots("checking", { "2026-03-09": 700 });
		await db.update(accounts).set({ balanceCents: 650 }).where(eq(accounts.id, "checking"));
		const series = await get("/api/net-worth", netWorthDto);
		const summary = await get("/api/summary", summaryDto);
		expect(series.at(-1)?.netWorthCents).toBe(summary.netWorthCents);
	});

	it("rejects an unknown range", async () => {
		expect(await getErrorCode("/api/net-worth?range=2y")).toBe("bad_request");
	});
});

describe("GET /api/recurring", () => {
	it("detects from effective categories, without transfers, refunds or excluded rows", async () => {
		await seedAccount("checking");
		const dates = ["2026-01-05", "2026-02-05", "2026-03-05"];
		await seedTransactions([
			...dates.map((date, i) => ({
				id: `music-${i}`,
				date,
				amount: -1099,
				merchant: "Spotify",
				override: "entertainment" as const,
			})),
			...dates.map((date, i) => ({
				id: `card-${i}`,
				date,
				amount: -50_000,
				merchant: "Card payment",
				provider: "transfer" as const,
			})),
			...dates.map((date, i) => ({
				id: `refund-${i}`,
				date,
				amount: 2500,
				merchant: "Shoe shop",
			})),
			...dates.map((date, i) => ({
				id: `gym-${i}`,
				date,
				amount: -3000,
				merchant: "Gym",
				excluded: true,
			})),
		]);
		expect(await get("/api/recurring", recurringDto)).toMatchObject([
			{ merchant: "Spotify", categoryId: "entertainment", nextDate: "2026-04-05" },
		]);
	});
});
