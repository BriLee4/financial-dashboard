import { addDays, addMonths, shiftMonths } from "../dates.ts";

/** Calendar dates, both ends inclusive. */
export interface DateRange {
	from: string;
	to: string;
}

export function monthRange(month: string): DateRange {
	return { from: `${month}-01`, to: addDays(`${addMonths(month, 1)}-01`, -1) };
}

/**
 * The month and what to compare it with: the previous month in full, or only up to the same day
 * while `month` is still in progress.
 */
export function comparisonWindows(
	month: string,
	today: string,
): { current: DateRange; previous: DateRange } {
	const previous = monthRange(addMonths(month, -1));
	if (month === today.slice(0, 7)) {
		previous.to = shiftMonths(today, -1);
	}
	return { current: monthRange(month), previous };
}
