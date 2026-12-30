import type { Page } from "@playwright/test";
import { z } from "zod";
import type { ConnectionDto, ErrorDto, MetaDto, SyncResultDto } from "../../src/shared/contract.ts";

/**
 * The private app's screens on a scripted API, because the real one needs a Cloudflare Access
 * sign-in and a bank. The API itself is tested in test/.
 */

const jsonObject = z.record(z.string(), z.unknown());

export interface ApiRequest {
	method: string;
	/** Without "/api" and the query. */
	path: string;
	query: URLSearchParams;
	/** The JSON body, or null. */
	body: z.infer<typeof jsonObject> | null;
}
export type ApiReply = { status?: number; json?: unknown } | "offline";

const META: MetaDto = {
	mode: "private",
	readOnly: false,
	userEmail: "owner@example.com",
	today: "2026-12-10",
	lastSyncedAt: "2026-12-10T12:00:00.000Z",
};

/**
 * Opens a page as the private app. Requests that `reply` leaves unanswered go to the demo's real
 * API. Returns the writes the page makes, as "METHOD path body".
 */
export async function openPrivate(
	page: Page,
	path: string,
	reply: (request: ApiRequest) => ApiReply | undefined | Promise<ApiReply | undefined>,
): Promise<Array<string>> {
	const writes: Array<string> = [];
	await page.route("**/api/**", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const apiPath = url.pathname.replace("/api", "");
		const method = request.method();
		if (method !== "GET") {
			writes.push(`${method} ${apiPath}${url.search} ${request.postData() ?? ""}`.trim());
		}
		const body = jsonObject.nullable().parse(JSON.parse(request.postData() ?? "null"));
		const answer =
			(await reply({ method, path: apiPath, query: url.searchParams, body })) ??
			(apiPath === "/meta" ? { json: META } : undefined);
		if (answer === "offline") {
			return route.abort();
		}
		return answer ? route.fulfill(answer) : route.continue();
	});
	await page.goto(path);
	return writes;
}

/** Stands in for Plaid's script: the user immediately finishes signing in to the given bank. */
export async function stubPlaidLink(page: Page, institutionName: string): Promise<void> {
	const metadata = { institution: { name: institutionName, institution_id: "ins_1" } };
	await page.route("https://cdn.plaid.com/**", (route) =>
		route.fulfill({
			contentType: "text/javascript",
			body: `window.Plaid = { create: (config) => ({
				open: () => config.onSuccess("public-token", ${JSON.stringify(metadata)}),
				destroy() {},
			}) };`,
		}),
	);
}

export function failure(
	status: number,
	code: ErrorDto["error"]["code"],
	message: string,
): ApiReply {
	return { status, json: { error: { code, message } } satisfies ErrorDto };
}

export function connection(
	id: string,
	institutionName: string,
	values: Partial<ConnectionDto> = {},
): ConnectionDto {
	return {
		id,
		provider: "plaid",
		institutionName,
		status: "active",
		lastSyncedAt: META.lastSyncedAt,
		lastError: null,
		importing: false,
		accountCount: 1,
		...values,
	};
}

type SyncResult = SyncResultDto["results"][number];

export function syncResult(
	connectionId: string,
	status: SyncResult["status"],
	added = 0,
): SyncResult {
	return { connectionId, status, added, modified: 0, removed: 0, error: null };
}
