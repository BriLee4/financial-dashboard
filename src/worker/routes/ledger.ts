import { and, asc, between, desc, eq, isNull, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { decodeBase64Url, encodeBase64Url } from "hono/utils/encode";
import { CATEGORIES } from "../../shared/categories.ts";
import {
	budgetInput,
	isoDate,
	ruleInput,
	transactionPatch,
	transactionsQuery,
} from "../../shared/contract.ts";
import type {
	AccountDto,
	BudgetDto,
	CategoryDto,
	RuleDto,
	TransactionDto,
	TransactionsPageDto,
} from "../../shared/contract.ts";
import { createDb } from "../db/client.ts";
import type { Db } from "../db/client.ts";
import {
	accounts,
	balanceSnapshots as snapshots,
	budgets,
	categories,
	categoryRules,
	connections,
	transactionOverrides as overrides,
	transactions,
} from "../db/schema.ts";
import { effectiveCategoryId, isCountable, isExcluded } from "../domain/effective.ts";
import { monthRange } from "../domain/periods.ts";
import { applyAllRulesStatement } from "../domain/rules.ts";
import type { HonoEnv } from "../env.ts";
import { ApiError } from "../http.ts";
import { validate } from "./validate.ts";

export const ledgerRoutes = new Hono<HonoEnv>();

ledgerRoutes.get("/accounts", async (c) => {
	const rows = await createDb(c.env.DB)
		.select({
			id: accounts.id,
			connectionId: accounts.connectionId,
			institutionName: connections.institutionName,
			name: accounts.name,
			mask: accounts.mask,
			type: accounts.type,
			subtype: accounts.subtype,
			currency: accounts.currency,
			balanceCents: accounts.balanceCents,
			availableCents: accounts.availableCents,
			trackedSince: sql<
				string | null
			>`(SELECT min(${snapshots.date}) FROM ${snapshots} WHERE ${snapshots.accountId} = ${accounts.id})`,
		})
		.from(accounts)
		.innerJoin(connections, eq(connections.id, accounts.connectionId))
		.orderBy(asc(connections.institutionName), asc(accounts.name), asc(accounts.id));
	return c.json<Array<AccountDto>>(rows);
});

ledgerRoutes.get("/categories", async (c) => {
	const rows = await createDb(c.env.DB)
		.select({ id: categories.id, name: categories.name, kind: categories.kind })
		.from(categories)
		.orderBy(asc(categories.sortOrder));
	return c.json<Array<CategoryDto>>(rows);
});

ledgerRoutes.get("/transactions", validate("query", transactionsQuery), async (c) => {
	const { cursor, limit, accountId, categoryId, month, search } = c.req.valid("query");
	const range = month && monthRange(month);

	const db = createDb(c.env.DB);

	const matches = and(
		accountId ? eq(transactions.accountId, accountId) : undefined,
		categoryId ? eq(effectiveCategoryId, categoryId) : undefined,
		range ? between(transactions.date, range.from, range.to) : undefined,
		search
			? or(contains(transactions.merchant, search), contains(transactions.description, search))
			: undefined,
	);
	const page = selectTransactions(db)
		.where(and(cursor === undefined ? undefined : isAfterCursor(cursor), matches))
		.orderBy(desc(transactions.date), desc(transactions.id))
		.limit(limit + 1);
	// Without a filter, this would read the whole history to say something nobody asked.
	const [rows, [totals]] =
		matches && cursor === undefined
			? await db.batch([page, selectTotals(db).where(matches)])
			: [await page, []];

	const items = rows.slice(0, limit);
	const last = items.at(-1);
	return c.json<TransactionsPageDto>({
		items,
		nextCursor: rows.length > limit && last ? encodeCursor(last) : null,
		totals,
	});
});

ledgerRoutes.patch("/transactions/:id", validate("json", transactionPatch), async (c) => {
	const db = createDb(c.env.DB);
	const id = c.req.param("id");
	const patch = c.req.valid("json");
	if (patch.categoryId) {
		findCategory(patch.categoryId);
	}
	const { categoryId = null, excluded = false } = patch;
	const note = patch.note || null;

	const [, , [updated]] = await db.batch([
		// Selecting from transactions makes this a no-op, not an error, if a sync just removed the row.
		db
			.insert(overrides)
			.select(
				db
					.select({
						transactionId: transactions.id,
						categoryId: sql<string | null>`${categoryId}`.as("category_id"),
						note: sql<string | null>`${note}`.as("note"),
						excluded: sql<boolean>`${excluded ? 1 : 0}`.as("excluded"),
					})
					.from(transactions)
					.where(eq(transactions.id, id)),
			)
			.onConflictDoUpdate({
				target: overrides.transactionId,
				// Fields missing from the patch keep their stored value.
				set: {
					categoryId: patch.categoryId === undefined ? sql`${overrides.categoryId}` : categoryId,
					note: patch.note === undefined ? sql`${overrides.note}` : note,
					excluded: patch.excluded === undefined ? sql`${overrides.excluded}` : excluded,
				},
			}),
		db
			.delete(overrides)
			.where(
				and(
					eq(overrides.transactionId, id),
					isNull(overrides.categoryId),
					isNull(overrides.note),
					eq(overrides.excluded, false),
				),
			),
		selectTransactions(db).where(eq(transactions.id, id)),
	]);
	if (!updated) {
		throw new ApiError("not_found", "That transaction no longer exists.");
	}
	return c.json<TransactionDto>(updated);
});

const ruleColumns = {
	id: categoryRules.id,
	matchType: categoryRules.matchType,
	pattern: categoryRules.pattern,
	categoryId: categoryRules.categoryId,
};

ledgerRoutes.get("/rules", async (c) => {
	const rows = await createDb(c.env.DB)
		.select(ruleColumns)
		.from(categoryRules)
		.orderBy(desc(categoryRules.createdAt), sql`rowid DESC`);
	return c.json<Array<RuleDto>>(rows);
});

ledgerRoutes.post("/rules", validate("json", ruleInput), async (c) => {
	const db = createDb(c.env.DB);
	const rule: RuleDto = { id: crypto.randomUUID(), ...c.req.valid("json") };
	findCategory(rule.categoryId);
	await db.batch([
		// The older rule could never apply again. Compares like the matching in domain/rules.ts.
		db
			.delete(categoryRules)
			.where(
				and(
					eq(categoryRules.matchType, rule.matchType),
					sql`lower(${categoryRules.pattern}) = lower(${rule.pattern})`,
				),
			),
		db.insert(categoryRules).values({ ...rule, createdAt: new Date().toISOString() }),
		applyAllRulesStatement(db),
	]);
	return c.json<RuleDto>(rule, 201);
});

ledgerRoutes.delete("/rules/:id", async (c) => {
	const db = createDb(c.env.DB);
	const [deleted] = await db.batch([
		db
			.delete(categoryRules)
			.where(eq(categoryRules.id, c.req.param("id")))
			.returning({ id: categoryRules.id }),
		applyAllRulesStatement(db),
	]);
	if (deleted.length === 0) {
		throw new ApiError("not_found", "That rule no longer exists.");
	}
	return c.body(null, 204);
});

ledgerRoutes.get("/budgets", async (c) => {
	const rows = await createDb(c.env.DB)
		.select({ categoryId: budgets.categoryId, amountCents: budgets.amountCents })
		.from(budgets)
		.innerJoin(categories, eq(categories.id, budgets.categoryId))
		.orderBy(asc(categories.sortOrder));
	return c.json<Array<BudgetDto>>(rows);
});

ledgerRoutes.put("/budgets/:categoryId", validate("json", budgetInput), async (c) => {
	const { amountCents } = c.req.valid("json");
	const budget: BudgetDto = { categoryId: c.req.param("categoryId"), amountCents };
	if (findCategory(budget.categoryId).kind !== "expense") {
		throw new ApiError("bad_request", "Only spending categories can have a budget.");
	}
	await createDb(c.env.DB)
		.insert(budgets)
		.values(budget)
		.onConflictDoUpdate({ target: budgets.categoryId, set: { amountCents } });
	return c.json<BudgetDto>(budget);
});

ledgerRoutes.delete("/budgets/:categoryId", async (c) => {
	await createDb(c.env.DB)
		.delete(budgets)
		.where(eq(budgets.categoryId, c.req.param("categoryId")));
	return c.body(null, 204);
});

function selectTransactions(db: Db) {
	return db
		.select({
			id: transactions.id,
			accountId: transactions.accountId,
			date: transactions.date,
			amountCents: transactions.amountCents,
			currency: transactions.currency,
			merchant: transactions.merchant,
			description: transactions.description,
			pending: transactions.pending,
			categoryId: effectiveCategoryId,
			categorySource: sql<TransactionDto["categorySource"]>`CASE
				WHEN ${overrides.categoryId} IS NOT NULL THEN 'override'
				WHEN ${transactions.ruleCategoryId} IS NOT NULL THEN 'rule'
				ELSE 'provider' END`,
			note: overrides.note,
			excluded: isExcluded,
		})
		.from(transactions)
		.leftJoin(overrides, eq(overrides.transactionId, transactions.id))
		.$dynamic();
}

function selectTotals(db: Db) {
	const sumOf = (kind: CategoryDto["kind"]) =>
		sql`coalesce(sum(iif(${isCountable} AND ${categories.kind} = ${kind}, ${transactions.amountCents}, 0)), 0)`;
	return db
		.select({
			count: sql<number>`count(*)`,
			incomeCents: sql<number>`${sumOf("income")}`,
			spendingCents: sql<number>`-${sumOf("expense")}`,
		})
		.from(transactions)
		.leftJoin(overrides, eq(overrides.transactionId, transactions.id))
		.innerJoin(categories, eq(categories.id, effectiveCategoryId))
		.$dynamic();
}

/** Not LIKE: D1 caps its patterns at 50 bytes, and instr has no wildcards to escape. */
function contains(
	column: typeof transactions.merchant | typeof transactions.description,
	text: string,
) {
	return sql`instr(lower(${column}), lower(${text})) > 0`;
}

/** Throws if there's no such category. */
function findCategory(id: string): CategoryDto {
	const category = CATEGORIES.find((candidate) => candidate.id === id);
	if (!category) {
		throw new ApiError("bad_request", "Unknown category.");
	}
	return category;
}

/** The cursor is the sort key of the last row returned. */
function encodeCursor({ date, id }: { date: string; id: string }): string {
	return encodeBase64Url(new TextEncoder().encode(`${date}|${id}`).buffer);
}

function isAfterCursor(cursor: string) {
	let key = "";
	try {
		key = new TextDecoder().decode(decodeBase64Url(cursor));
	} catch {
		// Not base64; rejected below.
	}
	const date = key.slice(0, 10);
	const id = key.slice(11);
	if (!isoDate.safeParse(date).success || key[10] !== "|" || !id) {
		throw new ApiError("bad_request", "Invalid cursor.");
	}
	return sql`(${transactions.date}, ${transactions.id}) < (${date}, ${id})`;
}
