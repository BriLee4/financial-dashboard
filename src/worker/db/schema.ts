import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** ISO-8601 UTC timestamps are stored as text; calendar dates as "YYYY-MM-DD". */

export const categories = sqliteTable("categories", {
	id: text().primaryKey(),
	name: text().notNull(),
	kind: text({ enum: ["income", "expense", "transfer"] }).notNull(),
	sortOrder: integer("sort_order").notNull(),
});

export const connections = sqliteTable("connections", {
	id: text().primaryKey(),
	provider: text({ enum: ["fake", "plaid"] }).notNull(),
	/** The provider's ID for this connection (a Plaid Item ID). */
	externalId: text("external_id").notNull().unique(),
	institutionId: text("institution_id"),
	institutionName: text("institution_name").notNull(),
	/** AES-GCM ciphertext. Never select this into an API response. */
	accessTokenCiphertext: text("access_token_ciphertext"),
	status: text({ enum: ["active", "needs_reauth", "error"] })
		.notNull()
		.default("active"),
	/** Incremental sync position, advanced only together with the page it covers. */
	cursor: text(),
	/** Held while a sync runs so overlapping syncs skip instead of racing. */
	syncLockedUntil: text("sync_locked_until"),
	lastSyncedAt: text("last_synced_at"),
	/** When the schedule should sync this again. Null means as soon as possible, before any other. */
	nextSyncAt: text("next_sync_at"),
	lastError: text("last_error"),
	createdAt: text("created_at").notNull(),
});

export const accounts = sqliteTable(
	"accounts",
	{
		id: text().primaryKey(),
		connectionId: text("connection_id")
			.notNull()
			.references(() => connections.id, { onDelete: "cascade" }),
		externalId: text("external_id").notNull().unique(),
		name: text().notNull(),
		mask: text(),
		type: text({ enum: ["depository", "credit", "loan", "investment", "other"] }).notNull(),
		subtype: text(),
		currency: text().notNull().default("USD"),
		/** Signed: liabilities are negative. */
		balanceCents: integer("balance_cents").notNull(),
		availableCents: integer("available_cents"),
	},
	(t) => [index("accounts_connection_idx").on(t.connectionId)],
);

/** The provider's record, overwritten by every sync. User edits live in transactionOverrides. */
export const transactions = sqliteTable(
	"transactions",
	{
		id: text().primaryKey(),
		accountId: text("account_id")
			.notNull()
			.references(() => accounts.id, { onDelete: "cascade" }),
		externalId: text("external_id").notNull().unique(),
		date: text().notNull(),
		/** Signed: money out is negative. */
		amountCents: integer("amount_cents").notNull(),
		currency: text().notNull().default("USD"),
		merchant: text().notNull(),
		description: text().notNull(),
		pending: integer({ mode: "boolean" }).notNull().default(false),
		/** Our category, as mapped from the provider's by its adapter. */
		providerCategoryId: text("provider_category_id")
			.notNull()
			.references(() => categories.id),
		/** From the first matching rule; recomputed on sync and whenever rules change. */
		ruleCategoryId: text("rule_category_id").references(() => categories.id),
	},
	(t) => [
		index("transactions_date_idx").on(t.date, t.id),
		index("transactions_account_date_idx").on(t.accountId, t.date),
	],
);

export const transactionOverrides = sqliteTable("transaction_overrides", {
	transactionId: text("transaction_id")
		.primaryKey()
		.references(() => transactions.id, { onDelete: "cascade" }),
	categoryId: text("category_id").references(() => categories.id),
	note: text(),
	excluded: integer({ mode: "boolean" }).notNull().default(false),
});

export const categoryRules = sqliteTable("category_rules", {
	id: text().primaryKey(),
	matchType: text("match_type", { enum: ["exact", "contains"] }).notNull(),
	/** Matched case-insensitively against the merchant. Exact beats contains, then newest wins. */
	pattern: text().notNull(),
	categoryId: text("category_id")
		.notNull()
		.references(() => categories.id),
	createdAt: text("created_at").notNull(),
});

/** One standing monthly amount per category, not one per month. */
export const budgets = sqliteTable(
	"budgets",
	{
		categoryId: text("category_id")
			.primaryKey()
			.references(() => categories.id),
		amountCents: integer("amount_cents").notNull(),
	},
	(t) => [check("budgets_amount_positive", sql`${t.amountCents} > 0`)],
);

/** One balance per account per day. Past balances cannot be recovered later. */
export const balanceSnapshots = sqliteTable(
	"balance_snapshots",
	{
		accountId: text("account_id")
			.notNull()
			.references(() => accounts.id, { onDelete: "cascade" }),
		date: text().notNull(),
		balanceCents: integer("balance_cents").notNull(),
	},
	(t) => [primaryKey({ columns: [t.accountId, t.date] }), index("snapshots_date_idx").on(t.date)],
);
