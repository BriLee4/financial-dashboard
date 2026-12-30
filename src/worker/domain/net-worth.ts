import type { NetWorthDto } from "../../shared/contract.ts";
import { addDays, daysBetween } from "../dates.ts";

const EPOCH = "1970-01-01";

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
 * One account's recorded balances, as [day, cents, day, cents...] in any order. Days count from
 * 1970-01-01. Flat, because years of balances have to be read within a few milliseconds.
 */
export type BalanceHistory = Array<number>;

/**
 * How the totals of all accounts moved, by day. An account keeps its last balance until its next
 * one. A balance from before `start` counts as the opening balance there; pass at most one each.
 */
export function balanceChanges(
	histories: Array<BalanceHistory>,
	start: string,
): Array<BalanceChange> {
	let firstDay = start ? daysBetween(EPOCH, start) : Infinity;
	for (const history of start ? [] : histories) {
		for (let i = 0; i < history.length; i += 2) {
			firstDay = Math.min(firstDay, history[i] ?? firstDay);
		}
	}

	const changes: Array<BalanceChange> = [];
	for (const history of histories) {
		const balances: Array<number> = [];
		for (let i = 0; i < history.length; i += 2) {
			balances[Math.max((history[i] ?? 0) - firstDay, 0)] = history[i + 1] ?? 0;
		}
		let before = 0;
		// Unlike a loop, this skips the days without a balance.
		balances.forEach((balance, day) => {
			const change = (changes[day] ??= {
				date: addDays(EPOCH, firstDay + day),
				assetsCents: 0,
				liabilitiesCents: 0,
			});
			change.assetsCents += Math.max(balance, 0) - Math.max(before, 0);
			change.liabilitiesCents += Math.min(balance, 0) - Math.min(before, 0);
			before = balance;
		});
	}
	// Drops the days on which no account has a balance.
	return changes.filter(() => true);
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
