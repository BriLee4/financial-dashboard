import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type {
	AccountDto,
	NetWorthDto,
	SummaryDto,
	TransactionDto,
	TransactionsPageDto,
} from "../src/shared/contract.ts";
import {
	connection,
	failure,
	openPrivate,
	stubPlaidLink,
	syncResult,
} from "./helpers/private-app.ts";
import type { ApiReply, ApiRequest } from "./helpers/private-app.ts";

// This is the demo build, whose CSP rightly has no exception for Plaid. The private app's does.
test.use({ bypassCSP: true });

const FIRST = connection("c1", "First Bank");
const SECOND = connection("c2", "Second Bank");

/** Moves within the app, unlike page.goto, which would start it over. */
const follow = (page: Page, name: string) =>
	page.getByRole("link", { name, exact: true }).first().click();

/** What the browser does when the user returns to the tab. */
const returnToTab = (page: Page) =>
	page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));

/** A reply that waits until the test lets it go. */
class Gate {
	open!: () => void;
	readonly opened = new Promise<void>((resolve) => {
		this.open = resolve;
	});
}

/** First Bank is connected already, and Plaid Link signs in to it again. */
const openAccounts = async (page: Page) => {
	await stubPlaidLink(page, "First Bank");
	return openPrivate(page, "/accounts", ({ method, path, body }) => {
		if (path === "/connections/link-token") {
			return { json: { linkToken: "link-1" } };
		}
		if (path === "/connections/exchange") {
			return body?.["allowDuplicate"]
				? { status: 201, json: { ...FIRST, id: "c2" } }
				: failure(409, "already_connected", "First Bank is already connected.");
		}
		if (path === "/connections/c2/sync") {
			return { json: { results: [syncResult("c2", "ok", 3)] } };
		}
		return method === "GET" && path === "/connections" ? { json: [FIRST] } : undefined;
	});
};

test.describe("connecting", () => {
	test("adding a bank twice needs confirmation, then syncs it", async ({ page }) => {
		const writes = await openAccounts(page);
		await page.getByRole("button", { name: "Bank or card" }).click();
		const dialog = page.getByRole("dialog", { name: "Add First Bank again?" });
		await dialog.getByRole("button", { name: "Add anyway" }).click();
		await expect(page.getByText("First Bank is connected and up to date.")).toBeVisible();
		await expect(dialog).toBeHidden();
		expect(writes.at(-1)).toBe("POST /connections/c2/sync");
	});

	test("declining a duplicate adds nothing", async ({ page }) => {
		const writes = await openAccounts(page);
		await page.getByRole("button", { name: "Bank or card" }).click();
		const dialog = page.getByRole("dialog", { name: "Add First Bank again?" });
		await dialog.getByRole("button", { name: "Don’t add" }).click();
		await expect(dialog).toBeHidden();
		await expect(page.getByRole("button", { name: "Bank or card" })).toBeEnabled();
		expect(writes.filter((write) => write.includes("exchange"))).toHaveLength(1);
	});

	test("the question about a duplicate follows the user to another page", async ({ page }) => {
		const exchange = new Gate();
		const writes = await openAccounts(page);
		await page.route("**/api/connections/exchange", async (route) => {
			await exchange.opened;
			await route.fallback();
		});
		await page.getByRole("button", { name: "Bank or card" }).click();
		await expect.poll(() => writes.some((write) => write.includes("link-token"))).toBe(true);
		await follow(page, "Recurring");
		await expect(page.getByRole("heading", { level: 1, name: "Recurring" })).toBeVisible();
		exchange.open();
		await page
			.getByRole("dialog", { name: "Add First Bank again?" })
			.getByRole("button", { name: "Add anyway" })
			.click();
		await expect(page.getByText("First Bank is connected and up to date.")).toBeVisible();
	});
});

test.describe("syncing", () => {
	test("carries on across pages, past a bank that fails, and refreshes the data", async ({
		page,
	}) => {
		const firstBank = new Gate();
		const rounds = { c1: 0, c2: 0 };
		let accountRequests = 0;
		await openPrivate(page, "/accounts", async ({ path }): Promise<ApiReply | undefined> => {
			switch (path) {
				case "/connections":
					return { json: [FIRST, SECOND] };
				case "/accounts":
					accountRequests++;
					return { json: [] };
				case "/connections/c1/sync":
					if (rounds.c1++ === 0) {
						return { json: { results: [syncResult("c1", "partial", 800)] } };
					}
					await firstBank.opened;
					return "offline";
				case "/connections/c2/sync":
					return {
						json: {
							results: [
								rounds.c2++ === 0 ? syncResult("c2", "partial", 700) : syncResult("c2", "ok", 5),
							],
						},
					};
				default:
					return undefined;
			}
		});
		await page.getByRole("button", { name: "Sync all" }).click();
		const bank = page.getByRole("region", { name: "First Bank" });
		await expect(bank).toContainText("800 transactions so far");
		await follow(page, "Settings");
		await follow(page, "Accounts");
		await expect(bank).toContainText("800 transactions so far");
		await expect(bank.getByRole("button", { name: "Disconnect First Bank" })).toBeDisabled();

		const before = accountRequests;
		firstBank.open();
		await expect(
			page.getByText("Added 1,505 transactions. First Bank: Couldn't reach the server."),
		).toBeVisible();
		await expect(bank.getByRole("button", { name: "Disconnect First Bank" })).toBeEnabled();
		expect(accountRequests).toBeGreaterThan(before);
	});

	test("one bank finishing leaves another's progress alone", async ({ page }) => {
		const all = new Gate();
		const added = connection("c2", "Second Bank", { lastSyncedAt: null });
		let isAdded = false;
		await stubPlaidLink(page, "Second Bank");
		await openPrivate(page, "/accounts", async ({ path }): Promise<ApiReply | undefined> => {
			switch (path) {
				case "/connections":
					return { json: isAdded ? [FIRST, added] : [FIRST] };
				case "/connections/link-token":
					return { json: { linkToken: "link-1" } };
				case "/connections/exchange":
					isAdded = true;
					return { status: 201, json: added };
				case "/connections/c2/sync":
					// Nothing yet, so the app waits before asking again.
					return { json: { results: [syncResult("c2", "partial")] } };
				case "/connections/c1/sync":
					await all.opened;
					return { json: { results: [syncResult("c1", "ok", 1)] } };
				default:
					return undefined;
			}
		});
		await page.getByRole("button", { name: "Sync all" }).click();
		await page.getByRole("button", { name: "Bank or card" }).click();
		const bank = page.getByRole("region", { name: "Second Bank" });
		await expect(bank).toContainText("Waiting for the bank");
		all.open();
		await expect(page.getByText("Added 1 transaction.")).toBeVisible();
		await expect(bank).toContainText("Waiting for the bank");
		await expect(bank.getByRole("button", { name: "Sync now" })).toBeDisabled();
	});

	test("a slow bank doesn't hold up the others", async ({ page }) => {
		const slow = new Gate();
		const finished: Array<string> = [];
		await openPrivate(page, "/accounts", async ({ path }): Promise<ApiReply | undefined> => {
			switch (path) {
				case "/connections":
					return { json: [FIRST, SECOND] };
				case "/connections/c1/sync":
					await slow.opened;
					return { json: { results: [syncResult("c1", "ok", 1)] } };
				case "/connections/c2/sync":
					finished.push("c2");
					return { json: { results: [syncResult("c2", "ok", 2)] } };
				default:
					return undefined;
			}
		});
		await page.getByRole("button", { name: "Sync all" }).click();
		await expect.poll(() => finished).toEqual(["c2"]);
		slow.open();
		await expect(page.getByText("Added 3 transactions.")).toBeVisible();
	});

	test("waits for a sync the schedule already started", async ({ page }) => {
		await page.clock.install();
		const statuses = ["skipped", "partial", "ok"] as const;
		let round = 0;
		await openPrivate(page, "/accounts", ({ path }) => {
			if (path === "/connections/c1/sync") {
				const status = statuses[round++] ?? "ok";
				return { json: { results: [syncResult("c1", status, status === "skipped" ? 0 : 200)] } };
			}
			return path === "/connections" ? { json: [FIRST] } : undefined;
		});
		await page.getByRole("button", { name: "Sync all" }).click();
		await expect(page.getByRole("region", { name: "First Bank" })).toContainText("Waiting");
		await page.clock.runFor(10_000);
		await expect(page.getByText("Added 400 transactions.")).toBeVisible();
	});

	test("says that an import carries on by itself", async ({ page }) => {
		await openPrivate(page, "/accounts", ({ path }) =>
			path === "/connections" ? { json: [{ ...FIRST, importing: true }] } : undefined,
		);
		await expect(page.getByRole("region", { name: "First Bank" })).toContainText(
			"Still fetching transactions. This carries on by itself",
		);
	});
});

const disconnect = async (page: Page, reply: ApiReply) => {
	const writes = await openPrivate(page, "/accounts", ({ method, path, query }) => {
		if (method === "DELETE") {
			return query.has("force") ? { status: 204 } : reply;
		}
		return path === "/connections" ? { json: [FIRST] } : undefined;
	});
	await page.getByRole("button", { name: "Disconnect First Bank" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("button", { name: "Disconnect", exact: true }).click();
	return { writes, dialog };
};

test.describe("disconnecting", () => {
	test("a connection that can't be revoked can still be removed", async ({ page }) => {
		const { writes, dialog } = await disconnect(
			page,
			failure(502, "provider_error", "The bank connection failed."),
		);
		await expect(dialog.getByRole("alert")).toContainText("The bank connection failed.");
		await dialog.getByRole("button", { name: "Remove without ending access" }).click();
		await expect(dialog).toBeHidden();
		expect(writes).toEqual(["DELETE /connections/c1", "DELETE /connections/c1?force=true"]);
	});

	test("being offline is no reason to leave the bank's access in place", async ({ page }) => {
		const { dialog } = await disconnect(page, "offline");
		await expect(dialog.getByRole("alert")).toContainText("Couldn't reach the server.");
		await expect(dialog.getByRole("button", { name: /Remove without/ })).toHaveCount(0);
	});

	test("a connection that's already gone counts as disconnected", async ({ page }) => {
		const { dialog } = await disconnect(page, failure(404, "not_found", "No such connection."));
		await expect(dialog).toBeHidden();
		await expect(page.getByText("First Bank disconnected.")).toBeVisible();
	});
});

test("a bank that stopped syncing is mentioned on every page", async ({ page }) => {
	await openPrivate(page, "/settings", ({ path }) =>
		path === "/connections"
			? {
					json: [
						FIRST,
						connection("c2", "Second Bank", { status: "needs_reauth" }),
						connection("c3", "Third Bank", { status: "error" }),
					],
				}
			: undefined,
	);
	await page.getByRole("link", { name: "2 banks need attention" }).click();
	await expect(page).toHaveURL(/\/accounts$/);
});

/** Loads the overview, then answers every further request with `reply` once the data is old. */
const refreshOverview = async (page: Page, reply: ApiReply) => {
	let loaded = false;
	await page.clock.install();
	await openPrivate(page, "/", () => (loaded ? reply : undefined));
	await expect(page.getByRole("region", { name: "Accounts" })).toContainText("Assets");
	await page.waitForLoadState("networkidle");
	loaded = true;
	await page.clock.fastForward("01:00:00");
	await returnToTab(page);
};

test.describe("stale data", () => {
	test("an expired session is announced once, with a way to sign in", async ({ page }) => {
		await refreshOverview(page, failure(401, "unauthorized", "Sign in to continue."));
		await expect(page.getByRole("alert")).toHaveCount(1);
		await expect(page.getByRole("alert")).toContainText("Your session has expired.");
		await expect(page.getByRole("alert").getByRole("button", { name: "Reload" })).toBeVisible();
		await expect(page.getByText("Couldn’t refresh")).toHaveCount(0);
	});

	test("a failed refresh is noted next to the old data", async ({ page }) => {
		await refreshOverview(page, failure(400, "bad_request", "No."));
		const panel = page.getByRole("region", { name: "Accounts" });
		await expect(panel).toContainText("Couldn’t refresh");
		await expect(panel).toContainText("Assets");
		await expect(page.getByRole("alert")).toHaveCount(0);
	});
});

const COFFEE: TransactionDto = {
	id: "t1",
	accountId: "a1",
	date: "2026-12-09",
	amountCents: -450,
	currency: "USD",
	merchant: "Tidepool Coffee",
	description: "TIDEPOOL",
	pending: false,
	categoryId: "dining",
	categorySource: "provider",
	note: null,
	excluded: false,
};

/** One transaction, which can be edited, filtered by category as the API does. */
const coffeeShop = () => {
	let coffee = COFFEE;
	return ({ method, path, query, body }: ApiRequest): ApiReply | undefined => {
		if (method === "PATCH") {
			coffee = { ...coffee, ...body, categorySource: "override" };
			return { json: coffee };
		}
		if (path === "/rules" && method === "POST") {
			return { status: 201, json: { id: "r1", ...body } };
		}
		if (path === "/transactions") {
			const matches = [null, coffee.categoryId].includes(query.get("categoryId"));
			return {
				json: { items: matches ? [coffee] : [], nextCursor: null } satisfies TransactionsPageDto,
			};
		}
		return undefined;
	};
};

const openSheet = async (page: Page) => {
	await page.getByRole("button", { name: /Tidepool Coffee/ }).click();
	return page.getByRole("dialog");
};

test.describe("transactions", () => {
	test("the sheet shows an edit that moved its transaction out of the list", async ({ page }) => {
		const writes = await openPrivate(page, "/transactions?category=dining", coffeeShop());
		const sheet = await openSheet(page);
		await sheet.getByLabel("Category").selectOption("groceries");
		await expect(page.getByText("No transactions match these filters.")).toBeAttached();
		await expect(sheet.getByLabel("Category")).toHaveValue("groceries");
		await expect(sheet).toContainText("You set this category.");
		const always = sheet.getByRole("button", { name: /^Always categorize/ });
		await always.click();
		await expect(sheet.getByRole("status")).toContainText("Rule saved.");
		await expect(always).toBeDisabled();
		expect(writes.at(-1)).toBe(
			'POST /rules {"matchType":"exact","pattern":"Tidepool Coffee","categoryId":"groceries"}',
		);
	});

	test("a note that fails to save after the sheet was closed is reported", async ({ page }) => {
		const save = new Gate();
		const reply = coffeeShop();
		await openPrivate(page, "/transactions", async (request) => {
			if (request.method === "PATCH") {
				await save.opened;
				return failure(500, "internal", "Something went wrong.");
			}
			return reply(request);
		});
		const sheet = await openSheet(page);
		await sheet.getByLabel("Note").fill("Tax deductible");
		await sheet.getByRole("button", { name: "Save note" }).click();
		await page.keyboard.press("Escape");
		await expect(sheet).toBeHidden();
		save.open();
		await expect(page.getByText("Something went wrong.")).toHaveCount(1);
	});

	test("selecting text past the edge of the sheet doesn't close it", async ({ page, isMobile }) => {
		test.skip(isMobile, "Needs a mouse.");
		await openPrivate(page, "/transactions", coffeeShop());
		const sheet = await openSheet(page);
		const note = sheet.getByLabel("Note");
		await note.fill("A long note");
		const box = await note.boundingBox();
		if (!box) {
			throw new Error("The note has no box");
		}
		await page.mouse.move(box.x + 60, box.y + 15);
		await page.mouse.down();
		await page.mouse.move(box.x - 200, box.y + 15, { steps: 4 });
		await page.mouse.up();
		await expect(note).toHaveValue("A long note");
		await page.mouse.click(box.x - 200, box.y);
		await expect(sheet).toBeHidden();
	});

	test("a search being typed keeps filters changed meanwhile", async ({ page }) => {
		await page.clock.install();
		await openPrivate(page, "/transactions?category=dining", coffeeShop());
		const search = page.getByRole("searchbox");
		await search.fill("cof");
		await page.getByRole("combobox", { name: "Month" }).selectOption("2026-11");
		await expect(page).toHaveURL(/month=2026-11/);
		await page.clock.runFor(1000);
		await expect(page).toHaveURL(/category=dining&month=2026-11&search=cof/);

		await search.fill("coffee");
		await page.getByRole("button", { name: "Clear filters" }).click();
		await expect(search).toHaveValue("");
		await page.clock.runFor(1000);
		await expect(page).toHaveURL(/\/transactions$/);
	});
});

const summary = (month: string, spendingCents: number): SummaryDto => ({
	current: { month, incomeCents: 0, spendingCents, netCents: -spendingCents },
	previous: { month: "2026-10", incomeCents: 0, spendingCents: 100, netCents: -100 },
	netWorthCents: 0,
	assetsCents: 0,
	liabilitiesCents: 0,
});

test("a new month never shows the previous month's figures", async ({ page }) => {
	const november = new Gate();
	const amounts = new Map([
		["2026-12", 123_400],
		["2026-11", 567_800],
	]);
	await openPrivate(page, "/spending", async ({ path, query }): Promise<ApiReply | undefined> => {
		const month = query.get("month") ?? "";
		const cents = amounts.get(month);
		if (cents === undefined) {
			return path === "/budgets" ? { json: [] } : undefined;
		}
		if (month === "2026-11") {
			await november.opened;
		}
		if (path === "/summary") {
			return { json: summary(month, cents) };
		}
		if (path === "/spending") {
			const row = { categoryId: "travel", amountCents: cents, previousCents: 0 };
			return {
				json: { month, totalCents: cents, categories: [{ ...row, transactionCount: 1 }] },
			};
		}
		return { json: { items: [], nextCursor: null } };
	});
	const main = page.getByRole("main");
	const categories = page.getByRole("region", { name: "By category" });
	await expect(categories.getByText("$1,234.00")).toBeVisible();
	// Not visible on a phone, which shows this list only once a category is picked.
	await expect(main.getByText("No transactions in December 2026.")).toBeAttached();

	await page.getByRole("button", { name: "Previous month" }).click();
	await expect(main.getByText("November 2026").first()).toBeVisible();
	// innerText leaves out what's hidden.
	expect(await main.innerText()).not.toMatch(/1,234|No transactions/);
	november.open();
	await expect(categories.getByText("$5,678.00")).toBeVisible();
	expect(await main.innerText()).not.toContain("1,234");
});

const account = (id: string, institutionName: string, trackedSince: string): AccountDto => ({
	id,
	connectionId: institutionName,
	institutionName,
	name: id,
	mask: null,
	type: "investment",
	subtype: null,
	currency: "USD",
	balanceCents: 0,
	availableCents: null,
	trackedSince,
});

const point = (date: string, assetsCents: number): NetWorthDto[number] => ({
	date,
	assetsCents,
	liabilitiesCents: 0,
	netWorthCents: assetsCents,
});

test("a bank connected later doesn't count as growth", async ({ page }) => {
	const accounts = [
		account("Checking", "First Bank", "2026-12-01"),
		account("Brokerage", "Schwab", "2026-12-05"),
	];
	await openPrivate(page, "/", ({ path }) => {
		if (path === "/accounts") {
			return { json: accounts };
		}
		return path === "/net-worth"
			? {
					json: [
						point("2026-12-01", 400_000),
						point("2026-12-05", 100_400_000),
						point("2026-12-10", 101_400_000),
					],
				}
			: undefined;
	});
	const panel = page.getByRole("region", { name: "Net worth" });
	await expect(panel).toContainText("Up $10,000 (1.0%) since Dec 5, when Schwab was added");

	accounts.push(account("Savings", "First Bank", "2026-12-10"));
	await page.reload();
	await expect(panel).toContainText("No comparison yet, because Savings was just added.");
	await expect(panel).not.toContainText("%");
});
