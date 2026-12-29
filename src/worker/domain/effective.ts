import { and, eq, sql } from "drizzle-orm";
import { transactionOverrides as overrides, transactions } from "../db/schema.ts";

/** These expect `transactions` left-joined with `transaction_overrides`. */

export const effectiveCategoryId = sql<string>`coalesce(${overrides.categoryId}, ${transactions.ruleCategoryId}, ${transactions.providerCategoryId})`;

export const isExcluded = sql<boolean>`coalesce(${overrides.excluded}, 0)`.mapWith(Boolean);

/** What may count towards totals. Transfers still need ruling out by category kind. */
export const isCountable = and(eq(transactions.currency, "USD"), sql`${isExcluded} = 0`);
