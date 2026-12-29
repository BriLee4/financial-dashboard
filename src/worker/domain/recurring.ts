import type { RecurringDto } from "../../shared/contract.ts";
import { addDays, daysBetween, shiftMonths } from "../dates.ts";

export interface RecurringCandidate {
	date: string;
	merchant: string;
	amountCents: number;
	categoryId: string;
}

type RecurringItem = RecurringDto[number];

/** `jitter` is how many days a payment may drift. The resulting intervals must not overlap. */
const CADENCES: Array<{
	name: RecurringItem["cadence"];
	days: number;
	jitter: number;
	next: (date: string) => string;
}> = [
	{ name: "weekly", days: 7, jitter: 2, next: (date) => addDays(date, 7) },
	{ name: "biweekly", days: 14, jitter: 3, next: (date) => addDays(date, 14) },
	{ name: "monthly", days: 30, jitter: 5, next: (date) => shiftMonths(date, 1) },
	{ name: "quarterly", days: 91, jitter: 8, next: (date) => shiftMonths(date, 3) },
	{ name: "yearly", days: 365, jitter: 15, next: (date) => shiftMonths(date, 12) },
];

/** Allows one odd payment in four, so a skipped month doesn't hide a long-running bill. */
const REGULAR_SHARE = 0.75;

/**
 * Finds payments and income that repeat on a schedule, soonest next date first.
 * `transactions` must be oldest first.
 */
export function detectRecurring(
	transactions: Array<RecurringCandidate>,
	today: string,
): RecurringDto {
	// Merchants repeat a lot and CPU time is tight, so normalise each spelling once.
	const names = new Map<string, string>();
	const byMerchant = Map.groupBy(transactions, ({ merchant, amountCents }) => {
		const name = names.get(merchant) ?? normaliseMerchant(merchant);
		names.set(merchant, name);
		return `${name}:${amountCents > 0 ? "in" : "out"}`;
	});

	const items: RecurringDto = [];
	for (const [key, group] of byMerchant) {
		const whole = detectSeries(key, group, today);
		if (whole) {
			items.push(whole);
			continue;
		}
		// A subscription can hide among other purchases, e.g. Prime among Amazon orders.
		for (const [amount, sameAmount] of Map.groupBy(group, (t) => t.amountCents)) {
			const series =
				sameAmount.length >= 3 && detectSeries(`${key}:${Math.abs(amount)}`, sameAmount, today);
			if (series) {
				items.push(series);
			}
		}
	}
	return items.toSorted((a, b) => daysBetween(b.nextDate, a.nextDate));
}

/** Ignores case, punctuation, a ".com" and long reference numbers. */
function normaliseMerchant(merchant: string): string {
	const lower = merchant.toLowerCase();
	const words = lower
		.replaceAll(/\.com\b/g, "")
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word && !/^\d{3,}$/.test(word));
	return words.join(" ") || lower;
}

function detectSeries(
	id: string,
	group: Array<RecurringCandidate>,
	today: string,
): RecurringItem | null {
	const last = group.at(-1);
	if (!last || group.length < 2) {
		return null;
	}

	const intervals = group.slice(1).map((t, i) => daysBetween(group[i]?.date ?? t.date, t.date));
	const cadence = CADENCES.find(({ days, jitter }) =>
		mostly(intervals, (interval) => Math.abs(interval - days) <= jitter),
	);
	if (!cadence || (group.length < 3 && cadence.name !== "yearly")) {
		return null;
	}

	// Pay and established bills vary. Weekly spending must be nearly fixed, or groceries and fuel match.
	const isFrequent = cadence.days < 30;
	const isVariable = last.amountCents > 0 || (!isFrequent && group.length >= 4);
	const amounts = group.map((t) => t.amountCents);
	const usual = median(amounts);
	// Two similar payments a year apart prove little, such as two dinners. Two equal ones do.
	const share = group.length < 3 ? 0 : isVariable ? 0.5 : isFrequent ? 0.05 : 0.2;
	const tolerance = Math.abs(usual) * share;
	if (!mostly(amounts, (amount) => Math.abs(amount - usual) <= tolerance)) {
		return null;
	}

	const nextDate = cadence.next(last.date);
	if (daysBetween(cadence.next(nextDate), today) > cadence.jitter) {
		return null; // Two payments missed: it has ended.
	}

	return {
		id: `${id}:${cadence.name}`,
		merchant: last.merchant,
		categoryId: last.categoryId,
		cadence: cadence.name,
		averageCents: Math.round(mean(amounts)),
		lastCents: last.amountCents,
		lastDate: last.date,
		nextDate,
		occurrences: group.length,
		status: getStatus(last.amountCents, amounts, daysBetween(nextDate, today) > cadence.jitter),
	};
}

function getStatus(
	lastAmount: number,
	amounts: Array<number>,
	isOverdue: boolean,
): RecurringItem["status"] {
	if (isOverdue) {
		return "missed";
	}
	// Judged against recent payments, so a new price stops being news after a few cycles, and
	// against their usual spread, so a utility bill isn't flagged every month.
	const recent = amounts.slice(-6, -1);
	const usual = median(recent);
	const spread = median(recent.map((amount) => Math.abs(amount - usual)));
	const threshold = Math.max(Math.abs(usual) * 0.05, spread * 3);
	return Math.abs(lastAmount - usual) > threshold ? "changed" : "active";
}

function mostly(values: Array<number>, test: (value: number) => boolean): boolean {
	return values.filter(test).length >= values.length * REGULAR_SHARE;
}

function mean(values: Array<number>): number {
	return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values: Array<number>): number {
	const middle = values.length / 2;
	const sorted = values.toSorted((a, b) => a - b);
	return mean(sorted.slice(Math.ceil(middle) - 1, Math.floor(middle) + 1));
}
