import { addMonths, daysBetween } from "./format.ts";

const TARGET_TICKS = 5;

/** Axis dates between two calendar dates: month starts for long spans, even day steps for short. */
export function dateTicks(first: string, last: string): Array<string> {
	const span = daysBetween(first, last);
	if (span > 120) {
		const months: Array<string> = [];
		for (
			let month = addMonths(first.slice(0, 7), 1);
			`${month}-01` <= last;
			month = addMonths(month, 1)
		) {
			months.push(`${month}-01`);
		}
		const step = Math.ceil(months.length / 6);
		return months.filter((_, index) => index % step === 0);
	}
	const step = Math.max(1, Math.round(span / TARGET_TICKS));
	const ticks: Array<string> = [];
	for (let day = Math.floor(step / 2); day <= span; day += step) {
		ticks.push(addDays(first, day));
	}
	return ticks;
}

function addDays(date: string, days: number): string {
	return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
