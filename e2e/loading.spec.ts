import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/** The API requests a page makes from here on, in order. */
function recordApi(page: Page): Array<string> {
	const requests: Array<string> = [];
	page.on("request", (request) => {
		const url = new URL(request.url());
		if (url.pathname.startsWith("/api/")) {
			requests.push(url.pathname + url.search);
		}
	});
	return requests;
}

for (const [path, chunk, data] of [
	["/", "overview", "/api/net-worth?range=90d"],
	["/transactions", "transactions", "/api/transactions?limit=50"],
	["/spending", "spending", "/api/cash-flow?months=12"],
	["/recurring", "recurring", "/api/recurring"],
	["/accounts", "accounts", "/api/connections"],
	["/settings", "settings", "/api/rules"],
] as const) {
	test(`${path} asks for its data without waiting for its code, and only once`, async ({
		page,
	}) => {
		const requests = recordApi(page);
		let loadCode!: () => void;
		const held = new Promise<void>((resolve) => {
			loadCode = resolve;
		});
		await page.route(`**/assets/${chunk}-*.js`, async (route) => {
			await held;
			await route.continue();
		});
		await page.goto(path);
		await expect.poll(() => requests).toContain(data);
		// The navigation is there from the start, too.
		await expect(page.getByRole("navigation", { name: "Main" }).first()).toBeAttached();
		await expect(page.getByRole("heading", { level: 1 })).toHaveCount(0);

		loadCode();
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.waitForLoadState("networkidle");
		expect(requests.filter((request, i) => requests.indexOf(request) !== i)).toEqual([]);
	});
}

test("pointing at a link loads its page before the click", async ({ page, isMobile }) => {
	test.skip(isMobile, "Nothing hovers on a phone.");
	await page.goto("/settings");
	await page.waitForLoadState("networkidle");
	const requests = recordApi(page);
	await page.getByRole("link", { name: "Recurring" }).first().hover();
	await expect.poll(() => requests).toEqual(["/api/recurring"]);
	await page.waitForLoadState("networkidle");
	await page.getByRole("link", { name: "Recurring" }).first().click();
	await expect(page.getByRole("heading", { level: 1, name: "Recurring" })).toBeVisible();
	expect(requests).toEqual(["/api/recurring"]);
});

test("returning visitors reuse the app's files, but not its page or data", async ({ request }) => {
	const cacheControl = async (path: string) =>
		(await request.get(path)).headers()["cache-control"] ?? "";
	const html = await (await request.get("/")).text();
	const script = /\/assets\/index-[^"]+\.js/.exec(html)?.[0] ?? "";
	expect(await cacheControl(script)).toContain("max-age=3600");
	expect(await cacheControl("/theme.js")).toContain("max-age=3600");
	expect(await cacheControl("/")).toContain("max-age=0");
	expect(await cacheControl("/transactions")).toContain("max-age=0");
	expect(await cacheControl("/api/accounts")).toBe("no-store");
});
