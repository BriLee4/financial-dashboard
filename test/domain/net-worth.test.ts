import { describe, expect, it } from "vite-plus/test";
import { balanceChanges, netWorthSeries } from "../../src/worker/domain/net-worth.ts";

describe("netWorthSeries", () => {
	const live = { assetsCents: 900, liabilitiesCents: -100 };

	it("carries totals across days without a change", () => {
		const series = netWorthSeries(
			[
				{ date: "2026-02-27", assetsCents: 1000, liabilitiesCents: -200 },
				{ date: "2026-03-01", assetsCents: -300, liabilitiesCents: 50 },
			],
			live,
			"2026-03-03",
		);
		expect(series.map((p) => [p.date, p.assetsCents, p.liabilitiesCents, p.netWorthCents])).toEqual(
			[
				["2026-02-27", 1000, -200, 800],
				["2026-02-28", 1000, -200, 800],
				["2026-03-01", 700, -150, 550],
				["2026-03-02", 700, -150, 550],
				["2026-03-03", 900, -100, 800],
			],
		);
	});

	it("shows only today without any history", () => {
		expect(netWorthSeries([], live, "2026-03-03")).toEqual([
			{ date: "2026-03-03", ...live, netWorthCents: 800 },
		]);
	});
});

describe("balanceChanges", () => {
	it("measures each account from its own last balance, whatever order they come in", () => {
		// 20512 is 2026-02-28.
		const checking = [20_515, 300, 20_512, 1000, 20_513, -200];
		const card = [20_514, -400];
		expect(balanceChanges([checking, card], "")).toEqual([
			{ date: "2026-02-28", assetsCents: 1000, liabilitiesCents: 0 },
			{ date: "2026-03-01", assetsCents: -1000, liabilitiesCents: -200 },
			{ date: "2026-03-02", assetsCents: 0, liabilitiesCents: -400 },
			{ date: "2026-03-03", assetsCents: 300, liabilitiesCents: 200 },
		]);
	});

	it("opens with a balance from before the start, and skips days without one", () => {
		expect(balanceChanges([[20_480, 50, 20_514, 70], []], "2026-02-28")).toEqual([
			{ date: "2026-02-28", assetsCents: 50, liabilitiesCents: 0 },
			{ date: "2026-03-02", assetsCents: 20, liabilitiesCents: 0 },
		]);
	});

	it("has nothing to add up without a history", () => {
		expect(balanceChanges([], "")).toEqual([]);
	});
});
