import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { budgetInput } from "../src/shared/contract.ts";
import type { BudgetDto, SpendingDto } from "../src/shared/contract.ts";
import { openPrivate } from "./helpers/private-app.ts";

const spend = (categoryId: string, amountCents: number) => ({
	categoryId,
	amountCents,
	previousCents: 0,
	transactionCount: 1,
});

/** With budgets that can be changed, and spending to compare them with. */
async function openBudgets(page: Page, path: string): Promise<Array<string>> {
	const budgets = new Map([
		["dining", 40_000],
		["travel", 10_000],
	]);
	const spending: SpendingDto = {
		month: "2026-12",
		totalCents: 80_000,
		categories: [spend("dining", 45_000), spend("groceries", 35_000)],
	};
	return openPrivate(page, path, ({ method, path: apiPath, body }) => {
		const [, resource, id = ""] = apiPath.split("/");
		if (resource === "spending") {
			return { json: spending };
		}
		if (resource === "rules") {
			return method === "GET" ? { json: [] } : { status: 201, json: { id: "r1", ...body } };
		}
		if (resource !== "budgets") {
			return undefined;
		}
		if (method === "DELETE") {
			budgets.delete(id);
			return { status: 204 };
		}
		if (method === "PUT") {
			const { amountCents } = budgetInput.parse(body);
			budgets.set(id, amountCents);
			return { json: { categoryId: id, amountCents } satisfies BudgetDto };
		}
		return {
			json: Array.from(budgets, ([categoryId, amountCents]) => ({ categoryId, amountCents })),
		};
	});
}

test("budgets show progress, and can be changed with the keyboard", async ({ page }) => {
	const writes = await openBudgets(page, "/spending");
	const panel = page.getByRole("region", { name: "By category" });
	const list = panel.getByRole("list", { name: "Budgets" });
	await expect(list.getByRole("link", { name: /Dining/ })).toContainText("$50.00 over");
	await expect(list.getByRole("link", { name: /Travel/ })).toContainText("$100.00 left");
	await expect(list.getByRole("link", { name: /Groceries/ })).toHaveCount(0);
	await expect(panel).toContainText("Line marks Dec 10, day 10 of 31");
	await expect(panel).toContainText("$450.00 of $500");

	const edit = panel.getByRole("button", { name: "Edit budgets" });
	await edit.focus();
	await page.keyboard.press("Enter");
	const sheet = page.getByRole("dialog", { name: "Monthly budgets" });
	const dining = sheet.getByLabel("Dining");
	await expect(dining).toHaveValue("400");
	await sheet.getByLabel("Groceries").fill("$1,000.10");
	await sheet.getByLabel("Travel").fill("");
	await dining.fill("4.505");
	await dining.press("Enter");
	await expect(dining).toBeFocused();
	expect(writes).toEqual([]);

	await dining.fill("500");
	await dining.press("Enter");
	await expect(sheet).toBeHidden();
	await expect(edit).toBeFocused();
	expect(writes).toEqual([
		'PUT /budgets/dining {"amountCents":50000}',
		"DELETE /budgets/travel",
		'PUT /budgets/groceries {"amountCents":100010}',
	]);
	await expect(list.getByRole("link", { name: /Dining/ })).toContainText("$50.00 left");
	await expect(list.getByRole("link", { name: /Groceries/ })).toContainText("of $1,000.10");
	await expect(list.getByRole("link", { name: /Travel/ })).toHaveCount(0);
});

test("the demo has budgets and explains that changes aren't saved", async ({ page }) => {
	await page.goto("/spending");
	const panel = page.getByRole("region", { name: "By category" });
	await expect(panel.getByRole("list", { name: "Budgets" }).getByRole("link")).toHaveCount(5);
	await page.getByRole("button", { name: "Previous month" }).click();
	await expect(panel).toContainText("Against your current budgets");

	await panel.getByRole("button", { name: "Edit budgets" }).click();
	const sheet = page.getByRole("dialog");
	await sheet.getByLabel("Dining").fill("1");
	await sheet.getByRole("button", { name: "Save budgets" }).click();
	await expect(sheet.getByRole("status")).toContainText("read-only");
});

test("a rule can be added by hand", async ({ page }) => {
	const writes = await openBudgets(page, "/settings");
	const form = page.getByRole("form", { name: "Add a rule" });
	const text = form.getByLabel("Merchant text");
	await form.getByLabel("Match type").selectOption({ label: "is exactly" });
	await form.getByLabel("Category", { exact: true }).selectOption("dining");
	await text.fill(" a ");
	await text.press("Enter");
	await expect(text).toBeFocused();
	expect(writes).toEqual([]);
	await text.fill("Corner Fig");
	await text.press("Enter");
	await expect(page.getByText("Rule added: Corner Fig is now Dining.")).toBeVisible();
	await expect(text).toHaveValue("");
	expect(writes).toEqual([
		'POST /rules {"matchType":"exact","pattern":"Corner Fig","categoryId":"dining"}',
	]);
});
