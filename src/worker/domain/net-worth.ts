import type { NetWorthDto } from "../../shared/contract.ts";
import { addDays } from "../dates.ts";

export interface BalanceTotals {
	assetsCents: number;
	/** Zero or negative. */
	liabilitiesCents: number;
}

/** How far the totals moved on a date. The first change carries the opening balances. */
export interface BalanceChange extends BalanceTotals {
	date: string;
}

/**
 * One point per day from the first change until today. Days without a change repeat the last known
 * totals, and today always shows the live balances.
 *
 * `changes` must be oldest first, one per date, and all before `today`.
 */
export function netWorthSeries(
	changes: Array<BalanceChange>,
	live: BalanceTotals,
	today: string,
): NetWorthDto {
	const series: NetWorthDto = [];
	let assetsCents = 0;
	let liabilitiesCents = 0;
	let next = 0;

	for (let date = changes[0]?.date ?? today; date < today; date = addDays(date, 1)) {
		const change = changes[next];
		if (change?.date === date) {
			assetsCents += change.assetsCents;
			liabilitiesCents += change.liabilitiesCents;
			next++;
		}
		series.push({
			date,
			assetsCents,
			liabilitiesCents,
			netWorthCents: assetsCents + liabilitiesCents,
		});
	}

	series.push({ date: today, ...live, netWorthCents: live.assetsCents + live.liabilitiesCents });
	return series;
}
