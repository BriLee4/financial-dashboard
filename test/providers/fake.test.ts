import { describe, expect, it } from "vite-plus/test";
import { addDays } from "../../src/worker/dates.ts";
import {
	createFakeProvider,
	demoBalanceHistory,
	demoHistoryStart,
	FAKE_CONNECTIONS,
} from "../../src/worker/providers/fake.ts";
import type { ProviderTransaction } from "../../src/worker/providers/types.ts";

const TODAY = "2027-03-10";

/** The transactions stored after syncing on each of `days`, as the sync would leave them. */
async function syncOn(days: Array<string>): Promise<Array<ProviderTransaction>> {
	const stored = new Map<string, ProviderTransaction>();
	for (const { externalId } of FAKE_CONNECTIONS) {
		let cursor: string | null = null;
		for (const day of days) {
			const provider = createFakeProvider(day);
			if (!(await provider.getAccounts(externalId)).hasTransactions) {
				continue;
			}
			let hasMore = true;
			while (hasMore) {
				const page = await provider.syncTransactions(externalId, cursor);
				for (const id of page.removedExternalIds) {
					stored.delete(id);
				}
				for (const row of page.added) {
					stored.set(row.externalId, row);
				}
				({ nextCursor: cursor, hasMore } = page);
			}
		}
	}
	return [...stored.values()].toSorted((a, b) => (a.externalId < b.externalId ? -1 : 1));
}

const history = await syncOn([TODAY]);
const withoutLinks = (rows: Array<ProviderTransaction>) =>
	rows.map((row) => ({ ...row, replacesExternalId: null }));

function total(rows: Array<ProviderTransaction>): number {
	return rows.reduce((sum, row) => sum + row.amountCents, 0);
}

describe("fake bank data", () => {
	it("is the same whether synced once or day by day", async () => {
		const start = "2027-02-20";
		const days = Array.from({ length: 19 }, (_, i) => addDays(start, i));
		expect(days.at(-1)).toBe(TODAY);
		const daily = await syncOn(days);
		const recent = (rows: Array<ProviderTransaction>) =>
			withoutLinks(rows.filter((row) => row.date >= demoHistoryStart(TODAY)));
		expect(recent(daily)).toEqual(withoutLinks(history));
	});

	it("keeps past days unchanged as time passes", async () => {
		const later = await syncOn(["2027-04-15"]);
		const from = demoHistoryStart("2027-04-15");
		const settled = (rows: Array<ProviderTransaction>) =>
			rows.filter((row) => row.date >= from && row.date < "2027-03-09");
		expect(withoutLinks(settled(later))).toEqual(withoutLinks(settled(history)));
	});

	it("covers about 13 months and always has something pending", () => {
		const dates = history.map((row) => row.date).toSorted();
		expect(dates[0]).toBe("2026-02-01");
		expect(dates.at(-1)).toBe(TODAY);
		const pending = history.filter((row) => row.pending);
		expect(pending.length).toBeGreaterThan(0);
		for (const row of pending) {
			expect(row.date >= "2027-03-09").toBe(true);
		}
	});

	it("has balances that move by exactly each day's transactions", () => {
		const start = demoHistoryStart(TODAY);
		const balances = new Map(
			demoBalanceHistory(start, TODAY).map((row) => [
				`${row.accountExternalId} ${row.date}`,
				row.balanceCents,
			]),
		);
		for (const account of ["demo-checking", "demo-savings", "demo-copper", "demo-tallgrass"]) {
			const rows = history.filter((row) => row.accountExternalId === account);
			for (let date = addDays(start, 1); date <= TODAY; date = addDays(date, 1)) {
				const change =
					(balances.get(`${account} ${date}`) ?? Number.NaN) -
					(balances.get(`${account} ${addDays(date, -1)}`) ?? Number.NaN);
				expect(change, `${account} ${date}`).toBe(total(rows.filter((r) => r.date === date)));
			}
		}
	});

	it("reports the same current balances as the history", async () => {
		const latest = demoBalanceHistory(TODAY, TODAY);
		const provider = createFakeProvider(TODAY);
		for (const { externalId } of FAKE_CONNECTIONS) {
			for (const account of (await provider.getAccounts(externalId)).accounts) {
				const snapshot = latest.find((row) => row.accountExternalId === account.externalId);
				expect(snapshot?.balanceCents).toBe(account.balanceCents);
			}
		}
	});

	it("shows every card payment on both sides", () => {
		const payments = history.filter((row) => row.merchant.startsWith("Payment to"));
		const receipts = history.filter((row) => row.merchant === "Payment Received");
		expect(payments.length).toBeGreaterThan(20);
		expect(total(payments) + total(receipts)).toBe(0);
		for (const row of [...payments, ...receipts]) {
			expect(row.categoryId).toBe("transfer");
		}
	});

	it("stays plausible for years", () => {
		const start = demoHistoryStart("2030-06-15");
		for (const [from, to] of [
			[demoHistoryStart(TODAY), TODAY],
			[start, "2030-06-15"],
		] as const) {
			const rows = demoBalanceHistory(from, to);
			const netWorth = (date: string) =>
				rows.filter((row) => row.date === date).reduce((sum, row) => sum + row.balanceCents, 0);
			expect(netWorth(to)).toBeGreaterThan(netWorth(from));
			for (const row of rows) {
				if (row.accountExternalId === "demo-checking") {
					expect(row.balanceCents).toBeGreaterThan(0);
				}
			}
		}
	});

	it("spends a believable share of a $95k salary", () => {
		const year = history.filter((row) => row.date >= "2026-03-01" && row.date < "2027-03-01");
		const income = total(year.filter((row) => row.categoryId === "income"));
		const spending = -total(
			year.filter((row) => !["income", "interest", "transfer"].includes(row.categoryId)),
		);
		expect(income).toBeGreaterThan(6_500_000);
		expect(income).toBeLessThan(8_500_000);
		expect(spending / income).toBeGreaterThan(0.5);
		expect(spending / income).toBeLessThan(0.9);
	});

	it("includes a price rise, a trip and a refund", () => {
		const amounts = (merchant: string) =>
			new Set(history.filter((row) => row.merchant === merchant).map((row) => row.amountCents));
		expect(amounts("Ironwren Fitness").size).toBe(2);
		expect(history.some((row) => row.merchant === "Lanternquay Hotel")).toBe(true);
		expect([...amounts("Fernhill Outfitters")].some((amount) => amount > 0)).toBe(true);
	});
});
