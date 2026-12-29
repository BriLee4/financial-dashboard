import type { BudgetDto, SpendingDto } from "../../shared/contract.ts";

export type CategoryRow = SpendingDto["categories"][number];
export type BudgetRow = CategoryRow & { budgetCents: number };

/** Splits spending into categories with a budget, including those without spending, and the rest. */
export function splitByBudget(
	categories: Array<CategoryRow>,
	budgets: Array<BudgetDto>,
): { budgeted: Array<BudgetRow>; rest: Array<CategoryRow> } {
	const spent = new Map(categories.map((row) => [row.categoryId, row]));
	const budgeted = budgets.map(({ categoryId, amountCents: budgetCents }) => {
		const none = { categoryId, amountCents: 0, previousCents: 0, transactionCount: 0 };
		return { ...(spent.get(categoryId) ?? none), budgetCents };
	});
	const hasBudget = new Set(budgets.map((budget) => budget.categoryId));
	return {
		budgeted: budgeted.toSorted((a, b) => b.amountCents - a.amountCents),
		rest: categories.filter((row) => !hasBudget.has(row.categoryId)),
	};
}

export const isOverBudget = (row: BudgetRow) => row.amountCents > row.budgetCents;

/**
 * Cents from a typed amount such as "250", "$1,250.50" or ".5", or null if it isn't one. The digits
 * are read as whole numbers, because 1.15 * 100 isn't 115 in floating point.
 */
export function parseDollars(text: string): number | null {
	const match = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d{0,2}))?$/.exec(text.trim());
	const [, dollars = "", decimals = ""] = match ?? [];
	if (dollars === "" && decimals === "") {
		return null;
	}
	const cents = Number(dollars.replaceAll(",", "") + decimals.padEnd(2, "0"));
	return Number.isSafeInteger(cents) ? cents : null;
}
