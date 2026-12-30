import { expect, test as base } from "@playwright/test";

/** Every test also fails on browser errors, including anything the CSP blocks. */
const test = base.extend<{ noBrowserErrors: void }>({
	noBrowserErrors: [
		async ({ page }, use) => {
			const errors: Array<string> = [];
			page.on("pageerror", (error) => errors.push(error.message));
			page.on("console", (message) => {
				if (message.type() === "error") {
					errors.push(message.text());
				}
			});
			await use();
			expect(errors).toEqual([]);
		},
		{ auto: true },
	],
});

for (const [path, heading] of [
	["/", "Overview"],
	["/transactions", "Transactions"],
	["/spending", "Spending"],
	["/recurring", "Recurring"],
	["/accounts", "Accounts"],
	["/settings", "Settings"],
] as const) {
	test(`${heading} loads directly and fits the screen`, async ({ page }) => {
		await page.goto(path);
		await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
		await page.waitForLoadState("networkidle");
		await expect(page.getByRole("alert")).toHaveCount(0);
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
		);
		// Negative when space is reserved for a scrollbar.
		expect(overflow).toBeLessThanOrEqual(0);
	});
}

test("the overview shows net worth and both charts", async ({ page }) => {
	await page.goto("/");
	const netWorth = page.getByRole("region", { name: "Net worth" });
	await expect(netWorth).toContainText(/\$\d{2,3},\d{3}/);
	await expect(netWorth.locator("svg.recharts-surface").first()).toBeVisible();
	await expect(
		page.getByRole("region", { name: "Cash flow" }).locator("svg.recharts-surface").first(),
	).toBeVisible();
});

test("transaction filters narrow the list and survive a reload", async ({ page }) => {
	await page.goto("/transactions");
	await page.getByRole("combobox", { name: "Category" }).first().selectOption("groceries");
	await page.getByRole("searchbox").fill("marrowood");
	await expect(page).toHaveURL(/category=groceries/);
	await expect(page).toHaveURL(/search=marrowood/);

	const results = page.getByRole("region", { name: "Results" });
	await expect(results).toContainText("Marrowood Market");
	await expect(results).not.toContainText("Greenbarrow Grocer");
	await page.reload();
	await expect(results).toContainText("Marrowood Market");
	await expect(results).not.toContainText("Greenbarrow Grocer");
});

test("the demo explains that edits aren't saved", async ({ page }) => {
	await page.goto("/transactions?search=marrowood");
	await page
		.getByRole("button", { name: /Marrowood Market/ })
		.first()
		.click();
	const sheet = page.getByRole("dialog");
	await sheet.getByRole("combobox", { name: "Category" }).selectOption("dining");
	await expect(page.getByText(/read-only/i).first()).toBeVisible();
});

test("the API refuses writes", async ({ request }) => {
	const response = await request.post("/api/sync");
	expect(response.status()).toBe(403);
	expect(await response.json()).toMatchObject({ error: { code: "demo_read_only" } });
});

test("a chosen theme is remembered", async ({ page, isMobile }) => {
	test.skip(isMobile, "The phone layout uses a single cycling button.");
	await page.goto("/");
	const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
	await page
		.getByRole("radio", { name: "Light theme" })
		.or(page.getByRole("button", { name: "Light theme" }))
		.first()
		.click({ force: true });
	const light = await background();
	await page
		.getByRole("radio", { name: "Dark theme" })
		.or(page.getByRole("button", { name: "Dark theme" }))
		.first()
		.click({ force: true });
	await expect.poll(background).not.toBe(light);
	const dark = await background();
	await page.reload();
	expect(await background()).toBe(dark);
});

test("the slash key starts a search, but still types a slash in a field", async ({ page }) => {
	await page.goto("/transactions");
	const search = page.getByRole("searchbox");
	await expect(search).toBeVisible();
	await page.keyboard.press("/");
	await expect(search).toBeFocused();
	await expect(search).toHaveValue("");
	await page.keyboard.press("/");
	await expect(search).toHaveValue("/");
});

test("day headings stay in view while scrolling", async ({ page }) => {
	await page.goto("/transactions");
	const heading = page.getByRole("heading", { level: 3 }).nth(3);
	await heading.evaluate((element) => {
		const section = element.parentElement;
		window.scrollTo(0, window.scrollY + (section?.getBoundingClientRect().top ?? 0) + 20);
	});
	await expect(heading).toBeInViewport({ ratio: 1 });
});

test("an earlier month offers a way back to this one", async ({ page, isMobile }) => {
	test.skip(isMobile, "A phone goes back with the bars instead.");
	await page.goto("/spending");
	const back = page.getByRole("button", { name: "This month" });
	await expect(page.getByRole("button", { name: "Previous month" })).toBeVisible();
	await expect(back).toHaveCount(0);
	await page.getByRole("button", { name: "Previous month" }).click();
	await expect(page).toHaveURL(/month=/);
	await back.click();
	await expect(page).not.toHaveURL(/month=/);
});

test("a filtered list says what it adds up to, like the spending page does", async ({ page }) => {
	await page.goto("/transactions");
	const results = page.getByRole("region", { name: "Results" });
	await expect(results.getByRole("listitem").first()).toBeVisible();
	await expect(results.getByRole("status")).toHaveCount(0);
	await page.goto("/spending?category=groceries");
	const total = page.getByRole("region", { name: "Groceries" }).getByRole("status");
	await expect(total).toContainText(/\d transactions/);
	const spent = /\$[\d,.]+/.exec(await total.innerText())?.[0] ?? "";
	await page.getByRole("link", { name: "Open in Transactions" }).click();
	await expect(results.getByRole("status")).toContainText(spent);
	await page.goto("/spending");
	await expect(
		page.getByRole("region", { name: "By category" }).getByRole("link", { name: /Groceries/ }),
	).toContainText(spent);
});

test("a cash flow month opens its spending", async ({ page, isMobile }) => {
	await page.goto("/");
	const panel = page.getByRole("region", { name: "Cash flow" });
	const chart = panel.getByRole("application");
	const position = { x: 200, y: 150 };
	if (isMobile) {
		await chart.tap({ position });
		await expect(panel.getByText("Tap again for details")).toBeVisible();
		await expect(page).toHaveURL(/\/$/);
		await chart.tap({ position });
	} else {
		await chart.click({ position });
	}
	await expect(page).toHaveURL(/\/spending\?month=\d{4}-\d{2}$/);
});

test("cash flow months open from the keyboard and from the table", async ({ page, isMobile }) => {
	test.skip(isMobile, "Needs a keyboard.");
	await page.goto("/");
	const panel = page.getByRole("region", { name: "Cash flow" });
	await panel.getByRole("application").focus();
	await page.keyboard.press("ArrowRight");
	await expect(panel.getByText("Click for details")).toBeVisible();
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/spending\?month=/);

	await page.goBack();
	await panel.getByRole("button", { name: "Show cash flow as a table" }).click();
	await panel.getByRole("link").nth(1).click();
	await expect(page).toHaveURL(/\/spending\?month=/);
});

test("the net worth range is remembered", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("radio", { name: "Last year" }).check({ force: true });
	await page.reload();
	await expect(page.getByRole("radio", { name: "Last year" })).toBeChecked();
});

test("a category can be left again on a wide screen", async ({ page, isMobile }) => {
	test.skip(isMobile, "A phone has its own link back.");
	await page.goto("/spending?month=2026-11&category=dining");
	await page
		.getByRole("region", { name: "Dining" })
		.getByRole("link", { name: "All categories" })
		.click();
	await expect(page).toHaveURL(/\/spending\?month=2026-11$/);
	await expect(page.getByRole("region", { name: "All transactions" })).toBeVisible();
});
