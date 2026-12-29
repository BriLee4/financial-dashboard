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
