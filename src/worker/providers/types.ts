import type { AccountType, LinkTokenInput } from "../../shared/contract.ts";
import type { CategoryId } from "../../shared/categories.ts";

/** Everything a provider returns is already in our conventions (signed cents, our categories). */
export interface ProviderAccount {
	externalId: string;
	name: string;
	mask: string | null;
	type: AccountType;
	subtype: string | null;
	currency: string;
	balanceCents: number;
	availableCents: number | null;
}

export interface ProviderTransaction {
	externalId: string;
	accountExternalId: string;
	date: string;
	amountCents: number;
	currency: string;
	merchant: string;
	description: string;
	pending: boolean;
	categoryId: CategoryId;
	/** Set when a posted transaction replaces a pending one, so user edits can follow it. */
	replacesExternalId: string | null;
}

export interface TransactionPage {
	added: Array<ProviderTransaction>;
	modified: Array<ProviderTransaction>;
	removedExternalIds: Array<string>;
	nextCursor: string;
	hasMore: boolean;
}

export class ProviderError extends Error {
	constructor(
		readonly kind: "needs_reauth" | "retryable" | "cursor_reset" | "fatal",
		message: string,
	) {
		super(message);
	}
}

export interface BankProvider {
	readonly id: "fake" | "plaid";
	getAccounts(accessToken: string): Promise<Array<ProviderAccount>>;
	/** `cursor: null` starts from the beginning of available history. */
	syncTransactions(accessToken: string, cursor: string | null): Promise<TransactionPage>;
	createLinkToken(input: {
		kind: NonNullable<LinkTokenInput["kind"]>;
		accessToken?: string;
	}): Promise<string>;
	exchangePublicToken(publicToken: string): Promise<{ accessToken: string; externalId: string }>;
	/** Revokes access at the provider. */
	removeConnection(accessToken: string): Promise<void>;
}
