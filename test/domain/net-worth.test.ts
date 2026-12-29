import { describe, expect, it } from "vite-plus/test";
import { netWorthSeries } from "../../src/worker/domain/net-worth.ts";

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
