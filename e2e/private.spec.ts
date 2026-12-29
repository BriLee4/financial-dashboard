import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { ConnectionDto, ErrorDto, SyncResultDto } from "../src/shared/contract.ts";

/**
 * The private app's screens against a scripted API and Plaid Link, because the real ones need a
 * Cloudflare Access sign-in and a bank. The API itself is tested in test/connections.test.ts.
 */

// This is the demo build, whose CSP rightly has no exception for Plaid. The private app's does.
test.use({ bypassCSP: true });

const CONNECTION: ConnectionDto = {
	id: "c1",
	provider: "plaid",
	institutionName: "First Bank",
	status: "active",
	lastSyncedAt: "2026-12-01T12:00:00.000Z",
	lastError: null,
	accountCount: 1,
};

/** Stands in for Plaid's script: the user immediately finishes signing in to First Bank. */
const PLAID_STUB = `window.Plaid = { create: (config) => ({
	open: () => config.onSuccess("public-token", { institution: { name: "First Bank", institution_id: "ins_1" } }),
	destroy() {},
}) };`;

const error = (code: ErrorDto["error"]["code"], message: string) => ({ error: { code, message } });

/** Returns the writes the page makes, as "METHOD path body". */
async function openAccounts(page: Page): Promise<Array<string>> {
	const writes: Array<string> = [];
	await page.route("https://cdn.plaid.com/**", (route) =>
		route.fulfill({ contentType: "text/javascript", body: PLAID_STUB }),
	);
	await page.route("**/api/**", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const path = url.pathname.replace("/api", "") + url.search;
		if (request.method() === "GET") {
			const replies = new Map<string, object>(
				Object.entries({
					"/meta": {
						mode: "private",
						readOnly: false,
						userEmail: "owner@example.com",
						today: "2026-12-10",
						lastSyncedAt: CONNECTION.lastSyncedAt,
					},
					"/connections": [CONNECTION],
					"/accounts": [],
				}),
			);
			return route.fulfill({ json: replies.get(path) });
		}

		writes.push(`${request.method()} ${path} ${request.postData() ?? ""}`.trim());
		if (path === "/connections/link-token") {
			return route.fulfill({ json: { linkToken: "link-1" } });
		}
		if (path === "/connections/exchange") {
			return request.postDataJSON().allowDuplicate
				? route.fulfill({ status: 201, json: { ...CONNECTION, id: "c2" } })
				: route.fulfill({
						status: 409,
						json: error("already_connected", "First Bank is already connected."),
					});
		}
		if (path === "/connections/c1") {
			return route.fulfill({
				status: 502,
				json: error("provider_error", "The bank connection failed."),
			});
		}
		if (request.method() === "DELETE") {
			return route.fulfill({ status: 204 });
		}
		const result: SyncResultDto["results"][number] = {
			connectionId: "c2",
			status: "ok",
			added: 3,
			modified: 0,
			removed: 0,
			error: null,
		};
		return route.fulfill({ json: { results: [result] } });
	});
	await page.goto("/accounts");
	return writes;
}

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

test("a connection that can't be revoked can still be removed", async ({ page }) => {
	const writes = await openAccounts(page);
	await page.getByRole("button", { name: "Disconnect First Bank" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("button", { name: "Disconnect", exact: true }).click();
	await expect(dialog.getByRole("alert")).toContainText("The bank connection failed.");
	await dialog.getByRole("button", { name: "Remove without ending access" }).click();
	await expect(dialog).toBeHidden();
	expect(writes).toEqual(["DELETE /connections/c1", "DELETE /connections/c1?force=true"]);
});
