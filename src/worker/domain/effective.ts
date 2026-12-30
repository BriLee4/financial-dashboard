import { and, eq, inArray, sql } from "drizzle-orm";
import { CATEGORIES } from "../../shared/categories.ts";
import type { CategoryKind } from "../../shared/contract.ts";
import { transactionOverrides as overrides, transactions } from "../db/schema.ts";

/** These expect `transactions` left-joined with `transaction_overrides`. */

export const effectiveCategoryId = sql<string>`coalesce(${overrides.categoryId}, ${transactions.ruleCategoryId}, ${transactions.providerCategoryId})`;

export const isExcluded = sql<boolean>`coalesce(${overrides.excluded}, 0)`.mapWith(Boolean);

/** What may count towards totals. Transfers still need ruling out by category kind. */
export const isCountable = and(eq(transactions.currency, "USD"), sql`${isExcluded} = 0`);

/** Not a join with `categories`, which D1 would bill as another row read per transaction. */
export function isKind(kind: CategoryKind) {
	const ids = CATEGORIES.filter((category) => category.kind === kind).map(({ id }) => id);
	return inArray(effectiveCategoryId, ids);
}
