import type { AccountDto, NetWorthDto } from "../../shared/contract.ts";
import { accountLabel } from "./accounts.ts";

export interface Comparison {
	/** The first day that covers every account, or null if that's only the latest day. */
	from: NetWorthDto[number] | null;
	/** What was added on that day, or null if every account was there from the start. */
	added: string | null;
}

/**
 * An account's whole balance enters net worth on the day it's connected. That isn't growth, so
 * changes are only measured from the day the last account was added.
 */
export function comparisonStart(
	series: NetWorthDto,
	accounts: Array<AccountDto>,
): Comparison | null {
	const first = series[0];
	const last = series.at(-1);
	if (!first || !last || first.date === last.date) {
		return null;
	}
	const since = (account: AccountDto) => account.trackedSince ?? last.date;
	const counted = accounts.filter((account) => account.currency === "USD");
	const latest = counted.map(since).toSorted().at(-1);
	if (latest === undefined || latest <= first.date) {
		return { from: first, added: null };
	}
	return {
		from: series.find((point) => point.date >= latest && point.date < last.date) ?? null,
		added: describeAdded(
			counted.filter((account) => since(account) === latest),
			counted.filter((account) => since(account) !== latest),
		),
	};
}

/** The bank's name when it's new as a whole, not when only another of its accounts is. */
function describeAdded(added: Array<AccountDto>, others: Array<AccountDto>): string {
	const [account, ...rest] = added;
	if (account && added.every((other) => other.connectionId === account.connectionId)) {
		if (!others.some((other) => other.connectionId === account.connectionId)) {
			return `${account.institutionName} was`;
		}
		if (rest.length === 0) {
			return `${accountLabel(account)} was`;
		}
	}
	return "more accounts were";
}
