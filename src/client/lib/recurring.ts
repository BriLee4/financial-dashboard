import type { RecurringDto } from "../../shared/contract.ts";

export type RecurringItem = RecurringDto[number];

const PER_YEAR = { weekly: 52, biweekly: 26, monthly: 12, quarterly: 4, yearly: 1 } as const;

export const CADENCE_LABELS = {
	weekly: "Weekly",
	biweekly: "Every 2 weeks",
	monthly: "Monthly",
	quarterly: "Quarterly",
	yearly: "Yearly",
} as const;

/** Assumes each payment repeats at its last amount. Spreads each item evenly over the year, so a yearly bill adds a twelfth. */
export function monthlyEstimate(items: Array<RecurringItem>): number {
	return items.reduce(
		(sum, item) => sum + Math.round((item.lastCents * PER_YEAR[item.cadence]) / 12),
		0,
	);
}
