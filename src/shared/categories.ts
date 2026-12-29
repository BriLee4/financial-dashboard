import type { CategoryDto } from "./contract.ts";

/** Fixed category set, seeded into D1 by migration. IDs are stable; never reuse one. */
export const CATEGORIES = [
	{ id: "income", name: "Income", kind: "income" },
	{ id: "interest", name: "Interest & dividends", kind: "income" },
	{ id: "housing", name: "Housing", kind: "expense" },
	{ id: "utilities", name: "Utilities", kind: "expense" },
	{ id: "groceries", name: "Groceries", kind: "expense" },
	{ id: "dining", name: "Dining", kind: "expense" },
	{ id: "transport", name: "Transport", kind: "expense" },
	{ id: "travel", name: "Travel", kind: "expense" },
	{ id: "shopping", name: "Shopping", kind: "expense" },
	{ id: "entertainment", name: "Entertainment", kind: "expense" },
	{ id: "health", name: "Health", kind: "expense" },
	{ id: "services", name: "Services", kind: "expense" },
	{ id: "fees", name: "Fees & taxes", kind: "expense" },
	{ id: "other", name: "Uncategorized", kind: "expense" },
	{ id: "transfer", name: "Transfers", kind: "transfer" },
] as const satisfies ReadonlyArray<CategoryDto>;

export type CategoryId = (typeof CATEGORIES)[number]["id"];
