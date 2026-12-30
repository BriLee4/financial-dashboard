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
	/** Null when the bank didn't report one; the last known balance is kept. */
	balanceCents: number | null;
	availableCents: number | null;
}

export interface AccountList {
	accounts: Array<ProviderAccount>;
	/** False for investments-only connections, which must never ask for transactions. */
	hasTransactions: boolean;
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
	/** Null when there is no position to resume from yet. */
	nextCursor: string | null;
	hasMore: boolean;
	/** True while a new connection has only its recent transactions, and older ones are to come. */
	historyPending: boolean;
}

/**
 * - `needs_reauth`: the user has to sign in at the bank again
 * - `not_ready`: the provider is still collecting data; not a failure
 * - `cursor_reset`: data changed mid-pagination; restart from the first page's cursor
 */
export type ProviderErrorKind =
	| "needs_reauth"
	| "not_ready"
	| "retryable"
	| "cursor_reset"
	| "fatal";

/** `message` is shown to the user and `code` is logged, so neither may contain provider data. */
export class ProviderError extends Error {
	override readonly name = "ProviderError";
	constructor(
		readonly kind: ProviderErrorKind,
		message: string,
		readonly code: string | null = null,
	) {
		super(message);
	}
}

export interface BankProvider {
	readonly id: "fake" | "plaid";
	getAccounts(accessToken: string): Promise<AccountList>;
	/** `cursor: null` starts from the beginning of available history. */
	syncTransactions(accessToken: string, cursor: string | null): Promise<TransactionPage>;
	/** With `accessToken`, repairs that connection instead of creating a new one. */
	createLinkToken(input: {
		kind: NonNullable<LinkTokenInput["kind"]>;
		accessToken?: string;
	}): Promise<string>;
	exchangePublicToken(publicToken: string): Promise<{ accessToken: string; externalId: string }>;
	/** Revokes access at the provider. Succeeds if it was already revoked. */
	removeConnection(accessToken: string): Promise<void>;
}
