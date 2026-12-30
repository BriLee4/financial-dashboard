import { z } from "zod";
import type { CategoryId } from "../../shared/categories.ts";
import { accountType } from "../../shared/contract.ts";
import { ProviderError } from "./types.ts";
import type { BankProvider, ProviderAccount, ProviderTransaction } from "./types.ts";

const HISTORY_DAYS = 730;
/** Small enough to parse several pages within the 10 ms of CPU that Workers Free allows. */
const PAGE_SIZE = 200;
const TIMEOUT_MS = 20_000;

export interface PlaidConfig {
	environment: "sandbox" | "production";
	clientId: string;
	secret: string;
	/** Must be registered with Plaid, which rejects any other. */
	redirectUri: string | null;
}

// Only the fields we use. Zod drops the rest, so nothing else can leak further in.
const currencyFields = {
	iso_currency_code: z.string().nullish(),
	unofficial_currency_code: z.string().nullish(),
};
const plaidAccount = z.object({
	account_id: z.string(),
	name: z.string(),
	mask: z.string().nullish(),
	type: z.string(),
	subtype: z.string().nullish(),
	balances: z.object({
		current: z.number().nullable().default(null),
		available: z.number().nullable().default(null),
		...currencyFields,
	}),
});
const plaidTransaction = z.object({
	transaction_id: z.string(),
	pending_transaction_id: z.string().nullish(),
	account_id: z.string(),
	date: z.iso.date(),
	amount: z.number(),
	name: z.string().nullish(),
	merchant_name: z.string().nullish(),
	pending: z.boolean(),
	personal_finance_category: z
		.object({ primary: z.string().nullish(), detailed: z.string().nullish() })
		.nullish(),
	...currencyFields,
});
const accountsResponse = z.object({
	accounts: z.array(plaidAccount),
	item: z.object({
		products: z.array(z.string()),
		error: z.object({ error_code: z.string() }).nullish(),
	}),
});
const syncResponse = z.object({
	added: z.array(plaidTransaction),
	modified: z.array(plaidTransaction),
	removed: z.array(z.object({ transaction_id: z.string() })),
	next_cursor: z.string(),
	has_more: z.boolean(),
	transactions_update_status: z.string().nullish(),
});
const errorResponse = z.object({ error_code: z.string().regex(/^[A-Z0-9_]{1,80}$/) });

/** Dollars to integer cents. toFixed first absorbs binary noise (1.005 * 100 = 100.49999999999999). */
export function toCents(dollars: number): number {
	const cents = Math.round(Number((dollars * 100).toFixed(4)));
	if (!Number.isSafeInteger(cents)) {
		throw new ProviderError("fatal", "The bank reported an amount we can't store.");
	}
	return cents;
}

/** `|| 0` because negating zero gives -0. */
const negateCents = (dollars: number) => -toCents(dollars) || 0;

const PRIMARY_CATEGORIES: Record<string, CategoryId> = {
	INCOME: "income",
	TRANSFER_IN: "transfer",
	TRANSFER_OUT: "transfer",
	LOAN_DISBURSEMENTS: "transfer",
	BANK_FEES: "fees",
	ENTERTAINMENT: "entertainment",
	FOOD_AND_DRINK: "dining",
	GENERAL_MERCHANDISE: "shopping",
	HOME_IMPROVEMENT: "housing",
	MEDICAL: "health",
	PERSONAL_CARE: "health",
	GENERAL_SERVICES: "services",
	GOVERNMENT_AND_NON_PROFIT: "fees",
	TRANSPORTATION: "transport",
	TRAVEL: "travel",
	RENT_AND_UTILITIES: "utilities",
};

/** Exceptions, where the primary category is too coarse. */
const DETAILED_CATEGORIES: Record<string, CategoryId> = {
	INCOME_DIVIDENDS: "interest",
	INCOME_INTEREST_EARNED: "interest",
	// Cash is spent, not moved to another account.
	TRANSFER_OUT_WITHDRAWAL: "other",
	LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: "transfer",
	LOAN_PAYMENTS_MORTGAGE_PAYMENT: "housing",
	LOAN_PAYMENTS_CAR_PAYMENT: "transport",
	FOOD_AND_DRINK_GROCERIES: "groceries",
	GOVERNMENT_AND_NON_PROFIT_DONATIONS: "other",
	RENT_AND_UTILITIES_RENT: "housing",
};

export function toCategoryId(
	category: z.infer<typeof plaidTransaction>["personal_finance_category"],
): CategoryId {
	return (
		DETAILED_CATEGORIES[category?.detailed ?? ""] ??
		PRIMARY_CATEGORIES[category?.primary ?? ""] ??
		"other"
	);
}

const currencyOf = (value: {
	iso_currency_code?: string | null;
	unofficial_currency_code?: string | null;
}) => value.iso_currency_code ?? value.unofficial_currency_code ?? "USD";

function toAccount(account: z.infer<typeof plaidAccount>): ProviderAccount {
	const type = accountType.catch("other").parse(account.type);
	const { current, available } = account.balances;
	// Elsewhere "available" means something else: unused credit on a card, or only a brokerage's cash.
	const balance = current ?? (type === "depository" ? available : null);
	const isDebt = type === "credit" || type === "loan";
	return {
		externalId: account.account_id,
		name: account.name,
		mask: account.mask ?? null,
		type,
		subtype: account.subtype ?? null,
		currency: currencyOf(account.balances),
		// Plaid reports debt as positive.
		balanceCents: balance === null ? null : isDebt ? negateCents(balance) : toCents(balance),
		availableCents: available === null ? null : toCents(available),
	};
}

function toTransaction(transaction: z.infer<typeof plaidTransaction>): ProviderTransaction {
	const description = transaction.name || transaction.merchant_name || "Unknown";
	return {
		externalId: transaction.transaction_id,
		accountExternalId: transaction.account_id,
		date: transaction.date,
		// Plaid reports money leaving the account as positive.
		amountCents: negateCents(transaction.amount),
		currency: currencyOf(transaction),
		merchant: transaction.merchant_name || description,
		description,
		pending: transaction.pending,
		categoryId: toCategoryId(transaction.personal_finance_category),
		replacesExternalId: transaction.pending_transaction_id ?? null,
	};
}

const REAUTH_CODES = new Set([
	"ACCESS_NOT_GRANTED",
	"INSUFFICIENT_CREDENTIALS",
	"INVALID_CREDENTIALS",
	"INVALID_MFA",
	"INVALID_UPDATED_USERNAME",
	"ITEM_LOCKED",
	"ITEM_LOGIN_REQUIRED",
	"MFA_NOT_SUPPORTED",
	"NO_ACCOUNTS",
	"PASSWORD_RESET_REQUIRED",
	"USER_SETUP_REQUIRED",
]);
const RETRYABLE_CODES = new Set([
	"INSTITUTION_DOWN",
	"INSTITUTION_NOT_AVAILABLE",
	"INSTITUTION_NOT_RESPONDING",
	"INTERNAL_SERVER_ERROR",
	"PLANNED_MAINTENANCE",
]);

function toProviderError(status: number, code: string | null): ProviderError {
	if (code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION") {
		return new ProviderError("cursor_reset", "The bank's data changed during the sync.", code);
	}
	if (code === "PRODUCT_NOT_READY") {
		return new ProviderError("not_ready", "The bank is still preparing your data.", code);
	}
	if (code && REAUTH_CODES.has(code)) {
		return new ProviderError("needs_reauth", "The bank needs you to sign in again.", code);
	}
	if (status === 429 || status >= 500 || (code && RETRYABLE_CODES.has(code))) {
		return new ProviderError("retryable", "The bank connection is busy. Try again later.", code);
	}
	return new ProviderError("fatal", "The bank connection failed.", code);
}

/** Plaid over plain fetch. Response bodies hold financial data, so no error ever quotes one. */
export function createPlaidProvider(config: PlaidConfig): BankProvider {
	async function call<T>(path: string, body: object, schema: z.ZodType<T>): Promise<T> {
		let response: Response;
		let json: unknown;
		try {
			response = await fetch(`https://${config.environment}.plaid.com${path}`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"Plaid-Version": "2020-09-14",
					"PLAID-CLIENT-ID": config.clientId,
					"PLAID-SECRET": config.secret,
				},
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(TIMEOUT_MS),
			});
			json = await response.json().catch(() => null);
		} catch {
			throw new ProviderError("retryable", "Couldn't reach the bank connection. Try again later.");
		}
		if (!response.ok) {
			throw toProviderError(
				response.status,
				errorResponse.safeParse(json).data?.error_code ?? null,
			);
		}
		const parsed = schema.safeParse(json);
		if (!parsed.success) {
			throw new ProviderError(
				"retryable",
				"The bank connection sent an unexpected response.",
				"UNEXPECTED_RESPONSE",
			);
		}
		return parsed.data;
	}

	return {
		id: "plaid",

		async getAccounts(accessToken) {
			const { accounts, item } = await call(
				"/accounts/get",
				{ access_token: accessToken },
				accountsResponse,
			);
			// Plaid can answer with cached balances while the bank login itself is broken.
			if (item.error && REAUTH_CODES.has(item.error.error_code)) {
				throw toProviderError(200, item.error.error_code);
			}
			return {
				accounts: accounts.map(toAccount),
				// Asking for transactions on another kind of Item could add (and bill) that product.
				hasTransactions: item.products.includes("transactions"),
			};
		},

		async syncTransactions(accessToken, cursor) {
			const page = await call(
				"/transactions/sync",
				{ access_token: accessToken, count: PAGE_SIZE, ...(cursor && { cursor }) },
				syncResponse,
			);
			if (page.transactions_update_status === "NOT_READY") {
				throw toProviderError(200, "PRODUCT_NOT_READY");
			}
			return {
				added: page.added.map(toTransaction),
				modified: page.modified.map(toTransaction),
				removedExternalIds: page.removed.map((removed) => removed.transaction_id),
				nextCursor: page.next_cursor || null,
				hasMore: page.has_more,
				historyPending: page.transactions_update_status === "INITIAL_UPDATE_COMPLETE",
			};
		},

		async createLinkToken({ kind, accessToken }) {
			const newConnection =
				kind === "investments"
					? { products: ["investments"] }
					: { products: ["transactions"], transactions: { days_requested: HISTORY_DAYS } };
			const { link_token: linkToken } = await call(
				"/link/token/create",
				{
					client_name: "Financial Dashboard",
					language: "en",
					country_codes: ["US"],
					// Plaid asks for a stable ID without personal information. There is only one user.
					user: { client_user_id: "owner" },
					...(config.redirectUri && { redirect_uri: config.redirectUri }),
					...(accessToken ? { access_token: accessToken } : newConnection),
				},
				z.object({ link_token: z.string() }),
			);
			return linkToken;
		},

		async exchangePublicToken(publicToken) {
			const result = await call(
				"/item/public_token/exchange",
				{ public_token: publicToken },
				z.object({ access_token: z.string(), item_id: z.string() }),
			);
			return { accessToken: result.access_token, externalId: result.item_id };
		},

		async removeConnection(accessToken) {
			try {
				await call("/item/remove", { access_token: accessToken }, z.object({}));
			} catch (error) {
				const code = error instanceof ProviderError ? error.code : null;
				// An invalid token means "already removed" only if it belongs to this environment.
				const alreadyGone =
					code === "ITEM_NOT_FOUND" ||
					(code === "INVALID_ACCESS_TOKEN" &&
						accessToken.startsWith(`access-${config.environment}-`));
				if (!alreadyGone) {
					throw error;
				}
			}
		},
	};
}
