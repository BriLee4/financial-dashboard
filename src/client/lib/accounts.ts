import type { AccountDto } from "../../shared/contract.ts";

/** "Total Checking ••4821" */
export function accountLabel(account: Pick<AccountDto, "name" | "mask">): string {
	return account.mask ? `${account.name} \u2022\u2022${account.mask}` : account.name;
}

const TYPE_LABELS = {
	depository: "Cash",
	investment: "Investments",
	other: "Other",
	credit: "Credit cards",
	loan: "Loans",
} as const;

export interface AccountGroup {
	type: AccountDto["type"];
	label: string;
	totalCents: number;
	accounts: Array<AccountDto>;
}

const TYPE_ORDER = ["depository", "investment", "credit", "loan", "other"] as const;

const size = (account: AccountDto) => Math.abs(account.balanceCents);

function groupByType(accounts: Array<AccountDto>) {
	return TYPE_ORDER.flatMap((type): Array<AccountGroup> => {
		const matching = accounts.filter((account) => account.type === type);
		if (matching.length === 0) {
			return [];
		}
		return [
			{
				type,
				label: TYPE_LABELS[type],
				// Like the API's net worth, totals leave out other currencies.
				totalCents: matching
					.filter((account) => account.currency === "USD")
					.reduce((sum, account) => sum + account.balanceCents, 0),
				accounts: matching.toSorted((a, b) => size(b) - size(a)),
			},
		];
	});
}

/** Split by sign, as the API does, so an overdrawn account is a debt. */
function isDebt({ type, balanceCents }: AccountDto): boolean {
	return balanceCents < 0 || (balanceCents === 0 && (type === "credit" || type === "loan"));
}

export function groupAccounts(accounts: Array<AccountDto>) {
	return {
		assets: groupByType(accounts.filter((account) => !isDebt(account))),
		debts: groupByType(accounts.filter(isDebt)),
	};
}
