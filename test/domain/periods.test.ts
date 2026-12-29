import { describe, expect, it } from "vite-plus/test";
import { shiftMonths } from "../../src/worker/dates.ts";
import { comparisonWindows, monthRange } from "../../src/worker/domain/periods.ts";

describe("monthRange", () => {
	it("knows month lengths, including leap years", () => {
		expect(monthRange("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
		expect(monthRange("2028-02").to).toBe("2028-02-29");
		expect(monthRange("2026-12").to).toBe("2026-12-31");
	});
});

describe("shiftMonths", () => {
	it("clamps to the end of shorter months", () => {
		expect(shiftMonths("2026-01-31", 1)).toBe("2026-02-28");
		expect(shiftMonths("2028-02-29", 12)).toBe("2029-02-28");
		expect(shiftMonths("2026-01-15", -2)).toBe("2025-11-15");
	});
});

describe("comparisonWindows", () => {
	it("compares a month in progress with the same days of the previous month", () => {
		expect(comparisonWindows("2026-03", "2026-03-10")).toEqual({
			current: { from: "2026-03-01", to: "2026-03-31" },
			previous: { from: "2026-02-01", to: "2026-02-10" },
		});
	});

	it("clamps to the end of February", () => {
		expect(comparisonWindows("2026-03", "2026-03-31").previous.to).toBe("2026-02-28");
	});

	it("compares a finished month with the whole previous month", () => {
		expect(comparisonWindows("2026-02", "2026-03-10").previous).toEqual({
			from: "2026-01-01",
			to: "2026-01-31",
		});
	});

	it("crosses the year boundary", () => {
		expect(comparisonWindows("2026-01", "2026-01-05").previous).toEqual({
			from: "2025-12-01",
			to: "2025-12-05",
		});
	});
});
