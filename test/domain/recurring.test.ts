import { describe, expect, it } from "vite-plus/test";
import { detectRecurring } from "../../src/worker/domain/recurring.ts";
import type { RecurringCandidate } from "../../src/worker/domain/recurring.ts";

const TODAY = "2026-06-10";

function series(merchant: string, payments: Record<string, number>, categoryId = "services") {
	return Object.entries(payments).map(([date, amountCents]) => ({
		date,
		merchant,
		amountCents,
		categoryId,
	}));
}

/** The same amount on each date. */
function flat(merchant: string, amountCents: number, dates: Array<string>) {
	return series(merchant, Object.fromEntries(dates.map((date) => [date, amountCents])));
}

/** Sorts by date first, as the query does. */
function detect(transactions: Array<RecurringCandidate>, today: string) {
	return detectRecurring(
		transactions.toSorted((a, b) => a.date.localeCompare(b.date)),
		today,
	);
}

describe("detectRecurring", () => {
	it("finds a monthly subscription despite jitter and merchant noise", () => {
		const items = detect(
			[
				...flat("NETFLIX.COM", -1549, ["2026-03-05", "2026-04-07"]),
				...flat("Netflix 884213", -1549, ["2026-05-05"]),
				...flat("Netflix", -1549, ["2026-06-04"]),
			],
			TODAY,
		);
		expect(items).toEqual([
			{
				id: "netflix:out:monthly",
				merchant: "Netflix",
				categoryId: "services",
				cadence: "monthly",
				lastCents: -1549,
				usualCents: -1549,
				lastDate: "2026-06-04",
				nextDate: "2026-07-04",
				occurrences: 4,
				status: "active",
			},
		]);
	});

	it.each([
		["weekly", ["2026-05-20", "2026-05-27", "2026-06-03"], "2026-06-10"],
		["biweekly", ["2026-05-01", "2026-05-15", "2026-05-29"], "2026-06-12"],
		["monthly", ["2026-03-31", "2026-04-30", "2026-05-31"], "2026-06-30"],
		["quarterly", ["2025-11-15", "2026-02-15", "2026-05-15"], "2026-08-15"],
		["yearly", ["2025-05-20", "2026-05-21"], "2027-05-21"],
	])("recognises a %s cadence", (cadence, dates, nextDate) => {
		expect(detect(flat("Gym", -2000, dates), TODAY)).toMatchObject([{ cadence, nextDate }]);
	});

	it("needs three payments unless yearly", () => {
		expect(detect(flat("Gym", -2000, ["2026-04-20", "2026-05-20"]), TODAY)).toEqual([]);
	});

	it("doesn't take two similar purchases a year apart for a subscription", () => {
		const dinners = series("Steakhouse", { "2025-05-20": -8000, "2026-05-21": -9000 });
		expect(detect(dinners, TODAY)).toEqual([]);
	});

	it("accepts pay that varies, and keeps refunds from the same merchant apart", () => {
		const items = detect(
			[
				...series(
					"Acme",
					{ "2026-04-30": 300_000, "2026-05-14": 390_000, "2026-05-28": 310_000 },
					"income",
				),
				...flat("Acme", -500, ["2026-05-02"]),
			],
			TODAY,
		);
		expect(items).toMatchObject([
			{ id: "acme:in:biweekly", lastCents: 310_000, usualCents: 345_000, categoryId: "income" },
		]);
	});

	it("ignores frequent shopping", () => {
		const coffee = flat("Cafe", -450, [
			"2026-05-01",
			"2026-05-02",
			"2026-05-05",
			"2026-05-06",
			"2026-05-09",
			"2026-05-14",
			"2026-05-15",
		]);
		const groceries = series("Safeway", {
			"2026-05-02": -8210,
			"2026-05-09": -14_355,
			"2026-05-16": -4020,
			"2026-05-23": -11_790,
			"2026-05-30": -6645,
		});
		const fuel = series("Fuel stop", {
			"2026-05-09": -4000,
			"2026-05-16": -4400,
			"2026-05-23": -3700,
			"2026-05-30": -4100,
		});
		expect(detect([...coffee, ...groceries, ...fuel], TODAY)).toEqual([]);
	});

	it("finds a subscription among other purchases from the same merchant", () => {
		const items = detect(
			[
				...flat("Amazon", -1499, ["2026-03-12", "2026-04-12", "2026-05-12"]),
				...series("Amazon", { "2026-03-20": -4312, "2026-04-14": -899, "2026-05-13": -12_050 }),
			],
			TODAY,
		);
		expect(items).toMatchObject([{ id: "amazon:out:1499:monthly", occurrences: 3 }]);
	});

	it("flags a price rise but not a bill that always varies", () => {
		const items = detect(
			[
				...series("Spotify", { "2026-04-03": -1099, "2026-05-03": -1099, "2026-06-03": -1299 }),
				...series("Electric", {
					"2026-02-04": -9000,
					"2026-03-04": -7000,
					"2026-04-04": -8200,
					"2026-05-04": -6500,
					"2026-06-04": -8800,
				}),
			],
			TODAY,
		);
		expect(items.map((item) => [item.merchant, item.status, item.usualCents])).toEqual([
			["Spotify", "changed", -1099],
			["Electric", "active", -7600],
		]);
	});

	it("reports an overdue payment as missed, then drops it", () => {
		const gym = flat("Gym", -2000, ["2026-02-20", "2026-03-20", "2026-04-20"]);
		expect(detect(gym, "2026-05-25")).toMatchObject([{ status: "active" }]);
		expect(detect(gym, "2026-05-26")).toMatchObject([{ status: "missed", nextDate: "2026-05-20" }]);
		expect(detect(gym, "2026-07-01")).toEqual([]);
	});

	it("survives one skipped month in a long series", () => {
		const dates = [
			"2025-12-01",
			"2026-01-01",
			"2026-03-01",
			"2026-04-01",
			"2026-05-01",
			"2026-06-01",
		];
		expect(detect(flat("Gym", -2000, dates), TODAY)).toMatchObject([
			{ cadence: "monthly", occurrences: 6 },
		]);
	});
});
