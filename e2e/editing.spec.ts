import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { TransactionDto, TransactionsPageDto } from "../src/shared/contract.ts";
import { failure, openPrivate } from "./helpers/private-app.ts";
import type { ApiReply } from "./helpers/private-app.ts";

const shop = (name: string): TransactionDto => ({
	id: name,
	accountId: "a1",
	date: "2026-12-09",
	amountCents: -450,
	currency: "USD",
	merchant: name,
	description: name.toUpperCase(),
	pending: false,
	categoryId: "dining",
	categorySource: "provider",
	note: null,
	excluded: false,
});

/** Four transactions that can be edited, in pages of three, filtered by category as the API does. */
const openShops = async (page: Page, path: string, refuse: () => boolean = () => false) => {
	let shops = ["Ash", "Birch", "Cedar", "Dogwood"].map(shop);
	return openPrivate(page, path, ({ method, path: apiPath, query, body }): ApiReply | undefined => {
		const [, resource, id] = apiPath.split("/");
		if (resource !== "transactions") {
			return undefined;
		}
		if (method === "PATCH") {
			if (refuse()) {
				return failure(500, "internal", "Something went wrong.");
			}
			shops = shops.map((item) =>
				item.id === id
					? {
							...item,
							...body,
							// The API falls back to its own category.
							...(body?.["categoryId"] === null && { categoryId: "dining" }),
						}
					: item,
			);
			return { json: shops.find((item) => item.id === id) };
		}
		const category = query.get("categoryId");
		const matches = shops.filter((item) => !category || item.categoryId === category);
		const start = Number(query.get("cursor") ?? 0);
		return {
			json: {
				items: matches.slice(start, start + 3),
				nextCursor: matches.length > start + 3 ? String(start + 3) : null,
			} satisfies TransactionsPageDto,
		};
	});
};

const row = (page: Page, name: string) =>
	page.getByRole("button", { name: new RegExp(`^${name}`) });
const PATCH_NOTE = 'PATCH /transactions/Ash {"note":"Lunch with Sam"}';

test("a category changed in the list can be undone", async ({ page, isMobile }) => {
	test.skip(isMobile, "A phone changes categories in the sheet.");
	const writes = await openShops(page, "/transactions");
	const category = page.getByLabel("Category for Birch");
	await category.selectOption("groceries");
	await expect(page.getByText("Moved to Groceries.")).toBeVisible();
	await page.getByRole("button", { name: "Undo" }).click();
	await expect(page.getByText("Moved back to Dining.")).toBeVisible();
	await expect(category).toHaveValue("dining");
	expect(writes).toEqual([
		'PATCH /transactions/Birch {"categoryId":"groceries"}',
		'PATCH /transactions/Birch {"categoryId":null}',
	]);
});

test("recategorizing with the keyboard keeps its place in the list", async ({ page, isMobile }) => {
	test.skip(isMobile, "Needs a keyboard.");
	await openShops(page, "/transactions?category=dining");
	const ash = page.getByLabel("Category for Ash");
	await ash.focus();
	await ash.selectOption("groceries");
	await expect(ash).toHaveCount(0);
	await expect(page.getByLabel("Category for Birch")).toBeFocused();
});

test("the arrow keys move through the list", async ({ page, isMobile }) => {
	test.skip(isMobile, "Needs a keyboard.");
	await openShops(page, "/transactions");
	await row(page, "Ash").focus();
	await page.keyboard.press("ArrowDown");
	await expect(row(page, "Birch")).toBeFocused();
	await page.keyboard.press("ArrowUp");
	await page.keyboard.press("ArrowUp");
	await expect(row(page, "Ash")).toBeFocused();
});

test("the sheet steps through the list, saving notes on the way", async ({ page }) => {
	const writes = await openShops(page, "/transactions");
	await row(page, "Ash").click();
	const sheet = page.getByRole("dialog");
	const next = sheet.getByRole("button", { name: "Next transaction" });
	const note = sheet.getByLabel("Note");
	await expect(sheet.getByRole("button", { name: "Previous transaction" })).toBeDisabled();

	await note.fill("Lunch with Sam");
	await next.click();
	await expect(sheet).toContainText("BIRCH");
	await expect(note).toHaveValue("");
	expect(writes).toEqual([PATCH_NOTE]);

	await next.click();
	// Past the end of what the list had loaded.
	await expect(sheet).toContainText("CEDAR");
	await next.click();
	await expect(sheet).toContainText("DOGWOOD");
	await expect(next).toBeDisabled();
	await expect(next).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(row(page, "Dogwood")).toBeFocused();
});

test("after an edit removes the transaction, the sheet carries on from its place", async ({
	page,
}) => {
	await openShops(page, "/transactions?category=dining");
	await row(page, "Ash").click();
	const sheet = page.getByRole("dialog");
	await sheet.getByLabel("Category").selectOption("groceries");
	await expect(row(page, "Ash")).toHaveCount(0);
	await sheet.getByRole("button", { name: "Next transaction" }).click();
	await expect(sheet).toContainText("BIRCH");
});

test("a note typed before closing the sheet is saved, and can be undone", async ({ page }) => {
	const writes = await openShops(page, "/transactions");
	await row(page, "Ash").click();
	await page.getByLabel("Note").fill("Lunch with Sam");
	await page.keyboard.press("Escape");
	await expect(page.getByText("Note saved.")).toBeVisible();
	await page.getByRole("button", { name: "Undo" }).click();
	await expect(page.getByText("Note restored.")).toBeVisible();
	expect(writes).toEqual([PATCH_NOTE, 'PATCH /transactions/Ash {"note":null}']);
});

test("a note that couldn't be saved isn't lost", async ({ page }) => {
	let isDown = true;
	const writes = await openShops(page, "/transactions", () => isDown);
	await row(page, "Ash").click();
	const sheet = page.getByRole("dialog");
	const note = sheet.getByLabel("Note");
	await note.fill("Lunch with Sam");
	await sheet.getByRole("button", { name: "Next transaction" }).click();
	await expect(sheet.getByRole("status")).toContainText("Something went wrong.");
	await expect(note).toHaveValue("Lunch with Sam");

	await page.keyboard.press("Escape");
	await expect(page.getByText("The note wasn’t saved.")).toBeVisible();
	isDown = false;
	await page.getByRole("button", { name: "Try again" }).click();
	await expect(page.getByText("Note saved.")).toBeVisible();
	expect(writes).toEqual([PATCH_NOTE, PATCH_NOTE, PATCH_NOTE]);
});

test("a merchant longer than a search allows can still be looked up", async ({ page }) => {
	const long = shop(`${"x".repeat(99)}\u{1F355} and more`);
	// The search itself goes to the real API, which refuses one that is too long.
	await openPrivate(page, "/transactions", ({ path, query }) =>
		path === "/transactions" && !query.has("search")
			? { json: { items: [long], nextCursor: null } satisfies TransactionsPageDto }
			: undefined,
	);
	await row(page, "xxx").click();
	await page.getByRole("link", { name: "All from this merchant" }).click();
	await expect(page.getByText("No transactions match these filters.")).toBeVisible();
});
