import { z } from "zod";

/**
 * The API contract shared by the Worker and the browser.
 *
 * Money is always an integer number of cents. Sign convention everywhere:
 * positive = money in / something owned, negative = money out / something owed.
 * (Plaid uses the opposite sign for transactions; its adapter flips it.)
 * Dates are calendar dates, "YYYY-MM-DD"; months are "YYYY-MM".
 */
export const cents = z.number().int();
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const isoMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const accountType = z.enum(["depository", "credit", "loan", "investment", "other"]);
export type AccountType = z.infer<typeof accountType>;

export const categoryKind = z.enum(["income", "expense", "transfer"]);
export type CategoryKind = z.infer<typeof categoryKind>;

/** GET /api/meta */
export const metaDto = z.object({
	mode: z.enum(["demo", "private"]),
	readOnly: z.boolean(),
	userEmail: z.string().nullable(),
	/** Today in the app's configured timezone. */
	today: isoDate,
	lastSyncedAt: z.string().nullable(),
});
export type MetaDto = z.infer<typeof metaDto>;

/** GET /api/accounts */
export const accountDto = z.object({
	id: z.string(),
	connectionId: z.string(),
	institutionName: z.string(),
	name: z.string(),
	mask: z.string().nullable(),
	type: accountType,
	subtype: z.string().nullable(),
	currency: z.string(),
	/** Signed: credit and loan balances are negative. */
	balanceCents: cents,
	availableCents: cents.nullable(),
	/** The first day with a recorded balance. Net worth doesn't include the account before it. */
	trackedSince: isoDate.nullable(),
});
export type AccountDto = z.infer<typeof accountDto>;

/** GET /api/categories */
export const categoryDto = z.object({
	id: z.string(),
	name: z.string(),
	kind: categoryKind,
});
export type CategoryDto = z.infer<typeof categoryDto>;

/** GET /api/summary?month=YYYY-MM (defaults to the current month) */
const monthTotals = z.object({
	month: isoMonth,
	incomeCents: cents,
	/** Positive magnitude. Refunds reduce it; transfers never count. */
	spendingCents: cents,
	netCents: cents,
});
export const summaryDto = z.object({
	current: monthTotals,
	/** Previous month up to the same day when `current` is in progress, else in full. */
	previous: monthTotals,
	netWorthCents: cents,
	assetsCents: cents,
	/** Zero or negative. */
	liabilitiesCents: cents,
});
export type SummaryDto = z.infer<typeof summaryDto>;

/** GET /api/spending?month=YYYY-MM, sorted by amount descending */
export const spendingDto = z.object({
	month: isoMonth,
	totalCents: cents,
	categories: z.array(
		z.object({
			categoryId: z.string(),
			amountCents: cents,
			/** Same comparison window as summary.previous. */
			previousCents: cents,
			transactionCount: z.number().int(),
		}),
	),
});
export type SpendingDto = z.infer<typeof spendingDto>;

/** GET /api/cash-flow?months=12, oldest first, months with no activity included as zeros */
export const cashFlowDto = z.array(monthTotals);
export type CashFlowDto = z.infer<typeof cashFlowDto>;

/** GET /api/net-worth?range=, oldest first */
export const netWorthRange = z.enum(["30d", "90d", "1y", "all"]);
export type NetWorthRange = z.infer<typeof netWorthRange>;
export const netWorthDto = z.array(
	z.object({
		date: isoDate,
		assetsCents: cents,
		liabilitiesCents: cents,
		netWorthCents: cents,
	}),
);
export type NetWorthDto = z.infer<typeof netWorthDto>;

/** GET /api/recurring, sorted by nextDate */
export const recurringDto = z.array(
	z.object({
		id: z.string(),
		merchant: z.string(),
		categoryId: z.string(),
		cadence: z.enum(["weekly", "biweekly", "monthly", "quarterly", "yearly"]),
		/** Signed, so recurring income is positive. */
		lastCents: cents,
		/** The median of the few payments before the last, which `status` compares the last with. */
		usualCents: cents,
		lastDate: isoDate,
		nextDate: isoDate,
		occurrences: z.number().int(),
		/** "changed" = last amount differs notably from the usual; "missed" = overdue. */
		status: z.enum(["active", "changed", "missed"]),
	}),
);
export type RecurringDto = z.infer<typeof recurringDto>;

/** GET /api/transactions */
export const transactionsQuery = z.object({
	cursor: z.string().optional(),
	limit: z.coerce.number().int().min(1).max(100).default(50),
	accountId: z.string().optional(),
	categoryId: z.string().optional(),
	month: isoMonth.optional(),
	search: z.string().trim().max(100).optional(),
});
export type TransactionsQuery = z.input<typeof transactionsQuery>;
export const transactionDto = z.object({
	id: z.string(),
	accountId: z.string(),
	date: isoDate,
	amountCents: cents,
	currency: z.string(),
	merchant: z.string(),
	description: z.string(),
	pending: z.boolean(),
	/** The effective category: override, then rule, then provider mapping. */
	categoryId: z.string(),
	categorySource: z.enum(["override", "rule", "provider"]),
	note: z.string().nullable(),
	/** Excluded transactions stay visible but count towards nothing. */
	excluded: z.boolean(),
});
export type TransactionDto = z.infer<typeof transactionDto>;
export const transactionsPageDto = z.object({
	items: z.array(transactionDto),
	nextCursor: z.string().nullable(),
	/** Of everything that matches, not only this page. Only on the first page of a filtered list. */
	totals: z
		.object({
			count: z.number().int(),
			/** These follow the same rules as the monthly totals, so transfers only add to `count`. */
			incomeCents: cents,
			spendingCents: cents,
		})
		.optional(),
});
export type TransactionsPageDto = z.infer<typeof transactionsPageDto>;

/** PATCH /api/transactions/:id. `categoryId: null` clears the override. Returns transactionDto. */
export const transactionPatch = z
	.object({
		categoryId: z.string().nullable(),
		note: z.string().trim().max(500).nullable(),
		excluded: z.boolean(),
	})
	.partial();
export type TransactionPatch = z.infer<typeof transactionPatch>;

/**
 * GET /api/rules, POST /api/rules (body: ruleInput), DELETE /api/rules/:id (204). A new rule replaces
 * any with the same match type and pattern, ignoring case.
 */
export const ruleInput = z.object({
	matchType: z.enum(["exact", "contains"]),
	pattern: z.string().trim().min(2).max(100),
	categoryId: z.string(),
});
export type RuleInput = z.infer<typeof ruleInput>;
export const ruleDto = ruleInput.extend({ id: z.string() });
export type RuleDto = z.infer<typeof ruleDto>;

/**
 * GET /api/budgets, PUT /api/budgets/:categoryId (body: budgetInput, returns budgetDto),
 * DELETE /api/budgets/:categoryId (204, also when there was none). One standing monthly amount per
 * expense category; compare it with /api/spending for progress.
 */
export const budgetInput = z.object({
	/** At most $1,000,000. */
	amountCents: cents.positive().max(100_000_000),
});
export type BudgetInput = z.infer<typeof budgetInput>;
export const budgetDto = budgetInput.extend({ categoryId: z.string() });
export type BudgetDto = z.infer<typeof budgetDto>;

/**
 * GET /api/connections; DELETE /api/connections/:id (204). Deleting revokes the bank's access first
 * and fails if it can't. `?force=true` deletes anyway, for a token that is unreadable or invalid.
 */
export const connectionDto = z.object({
	id: z.string(),
	provider: z.enum(["fake", "plaid"]),
	institutionName: z.string(),
	status: z.enum(["active", "needs_reauth", "error"]),
	lastSyncedAt: z.string().nullable(),
	lastError: z.string().nullable(),
	/** Transactions are still being fetched, a part at a time. */
	importing: z.boolean(),
	accountCount: z.number().int(),
});
export type ConnectionDto = z.infer<typeof connectionDto>;

/**
 * POST /api/connections/link-token. "investments" is separate because brokerages
 * such as Schwab may not offer the transactions product. With connectionId, repairs
 * an existing connection instead of spending a new one.
 */
export const linkTokenInput = z.object({
	kind: z.enum(["banking", "investments"]).default("banking"),
	connectionId: z.string().optional(),
});
export type LinkTokenInput = z.input<typeof linkTokenInput>;
export const linkTokenDto = z.object({ linkToken: z.string() });

/**
 * POST /api/connections/exchange. Returns connectionDto (201) without syncing; sync it next.
 * Fails with already_connected if the institution has a connection, unless `allowDuplicate` is set:
 * the same login twice counts everything twice, but two different logins are legitimate.
 */
export const exchangeInput = z.object({
	publicToken: z.string().min(1),
	institutionId: z.string().nullable(),
	institutionName: z.string().min(1),
	allowDuplicate: z.boolean().default(false),
});
export type ExchangeInput = z.input<typeof exchangeInput>;

/** POST /api/connections/:id/sync. One connection per request, as each needs its own CPU allowance. */
export const syncResultDto = z.object({
	results: z.array(
		z.object({
			connectionId: z.string(),
			status: z.enum(["ok", "partial", "skipped", "error"]),
			added: z.number().int(),
			modified: z.number().int(),
			removed: z.number().int(),
			error: z.string().nullable(),
		}),
	),
});
export type SyncResultDto = z.infer<typeof syncResultDto>;

/** Every non-2xx API response. `message` is safe to show to the user. */
export const errorDto = z.object({
	error: z.object({
		code: z.enum([
			"bad_request",
			"unauthorized",
			"forbidden",
			"not_found",
			"already_connected",
			"demo_read_only",
			"provider_error",
			"internal",
		]),
		message: z.string(),
	}),
});
export type ErrorDto = z.infer<typeof errorDto>;
