import { env } from "cloudflare:workers";
import type { MockInstance } from "vite-plus/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
	connectionDto,
	errorDto,
	linkTokenDto,
	syncResultDto,
	transactionDto,
	transactionsPageDto,
} from "../src/shared/contract.ts";
import type { ConnectionDto } from "../src/shared/contract.ts";
import { createDb } from "../src/worker/db/client.ts";
import { connections, transactions } from "../src/worker/db/schema.ts";
import { decryptToken } from "../src/worker/security/crypto.ts";
import { app } from "../src/worker/app.ts";
import worker from "../src/worker/index.ts";
import { createSyncContext, syncAll } from "../src/worker/sync/sync.ts";
import {
	accessToken,
	ENCRYPTION_KEY,
	mockNetwork,
	privateEnv,
	signedIn,
} from "./helpers/private-app.ts";
import type { PlaidCall } from "./helpers/private-app.ts";

const db = createDb(env.DB);
const BANK_TOKEN = "access-sandbox-secret-token";
const EXCHANGE = { publicToken: "public-1", institutionId: "ins_1", institutionName: "First Bank" };

const RESPONSES = {
	"/link/token/create": { link_token: "link-1" },
	"/item/public_token/exchange": { access_token: BANK_TOKEN, item_id: "item-1" },
	"/item/remove": {},
	"/accounts/get": {
		item: { products: ["transactions"] },
		accounts: [
			{
				account_id: "a1",
				name: "Checking",
				type: "depository",
				balances: { current: 100, available: 90 },
			},
		],
	},
	"/transactions/sync": {
		added: [
			{
				transaction_id: "t1",
				account_id: "a1",
				date: "2026-12-01",
				amount: 5,
				name: "Corner Shop",
				pending: false,
			},
		],
		modified: [],
		removed: [],
		next_cursor: "c1",
		has_more: false,
	},
};

/** Plaid answering normally, except on the given path. */
function mockPlaid(failingPath?: string, errorCode = "INTERNAL_SERVER_ERROR") {
	return mockNetwork(({ path }: PlaidCall) =>
		path === failingPath
			? { status: 400, body: { error_code: errorCode, error_message: `for ${BANK_TOKEN}` } }
			: { body: Object.entries(RESPONSES).find(([known]) => known === path)?.[1] },
	);
}

async function exchange(input: object = {}): Promise<Response> {
	return signedIn("POST", "/api/connections/exchange", { ...EXCHANGE, ...input });
}

/** Connects a bank and syncs it, as the client does. */
async function connect(input: object = {}): Promise<ConnectionDto> {
	const response = await exchange(input);
	expect(response.status).toBe(201);
	const connection = connectionDto.parse(await response.json());
	await signedIn("POST", `/api/connections/${connection.id}/sync`);
	return connection;
}

async function syncWith(encryptionKey: string) {
	return syncAll(createSyncContext({ ...privateEnv, TOKEN_ENCRYPTION_KEY: encryptionKey }));
}

async function errorCode(response: Response): Promise<string> {
	return errorDto.parse(await response.json()).error.code;
}

async function listTransactions() {
	const response = await signedIn("GET", "/api/transactions");
	return transactionsPageDto.parse(await response.json()).items;
}

const isImporting = async () => {
	const list = await signedIn("GET", "/api/connections");
	return connectionDto.array().parse(await list.json())[0]?.importing;
};

let logged: MockInstance<typeof console.error>;

beforeEach(async () => {
	await db.delete(connections);
	logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
	vi.restoreAllMocks();
});

describe("connecting a bank", () => {
	it("stores the token encrypted, without syncing yet", async () => {
		const calls = mockPlaid();
		const connection = connectionDto.parse(await (await exchange()).json());
		expect(connection.importing).toBe(false);
		expect(calls.map((call) => call.path)).toEqual(["/item/public_token/exchange"]);
		expect(connection).toMatchObject({
			provider: "plaid",
			institutionName: "First Bank",
			status: "active",
			accountCount: 0,
			lastSyncedAt: null,
		});
		const [row] = await db.select().from(connections);
		expect(row?.accessTokenCiphertext).not.toContain(BANK_TOKEN);
		expect(
			await decryptToken(row?.accessTokenCiphertext ?? "", connection.id, ENCRYPTION_KEY),
		).toBe(BANK_TOKEN);
	});

	it("asks before connecting the same institution twice", async () => {
		mockPlaid();
		await connect();
		const calls = mockPlaid();
		const response = await exchange();
		expect(response.status).toBe(409);
		expect(await errorCode(response)).toBe("already_connected");
		expect(calls).toEqual([]);
		expect((await exchange({ allowDuplicate: true })).status).toBe(201);
	});

	it("recovers when the first sync fails", async () => {
		mockPlaid("/accounts/get");
		const { id } = await connect();
		mockPlaid();
		const response = await signedIn("POST", `/api/connections/${id}/sync`);
		expect(syncResultDto.parse(await response.json()).results).toMatchObject([
			{ status: "ok", added: 1 },
		]);
	});

	it("keeps one connection when the same Item is exchanged again", async () => {
		mockPlaid();
		const first = await connect();
		expect((await connect({ allowDuplicate: true })).id).toBe(first.id);
		expect(await db.select().from(connections)).toHaveLength(1);
		expect(await db.select().from(transactions)).toHaveLength(1);
	});

	it("revokes the new access if it can't be stored", async () => {
		const calls = mockPlaid();
		const response = await app.request(
			"https://finance.example.com/api/connections/exchange",
			{
				method: "POST",
				headers: {
					"Cf-Access-Jwt-Assertion": await accessToken(),
					"Sec-Fetch-Site": "same-origin",
					"Content-Type": "application/json",
				},
				body: JSON.stringify(EXCHANGE),
			},
			{ ...privateEnv, TOKEN_ENCRYPTION_KEY: "wrong" },
		);
		expect(response.status).toBe(500);
		expect(calls.at(-1)).toMatchObject({
			path: "/item/remove",
			body: { access_token: BANK_TOKEN },
		});
		expect(await db.select().from(connections)).toEqual([]);
	});

	it("creates a link token, or one that repairs an existing connection", async () => {
		const calls = mockPlaid();
		const { id } = await connect();
		const response = await signedIn("POST", "/api/connections/link-token", {});
		expect(linkTokenDto.parse(await response.json())).toEqual({ linkToken: "link-1" });
		expect(calls.at(-1)?.body).toHaveProperty("products");
		await signedIn("POST", "/api/connections/link-token", { connectionId: id });
		expect(calls.at(-1)?.body).toHaveProperty("access_token", BANK_TOKEN);
	});

	it("reports provider failures without details", async () => {
		mockPlaid("/link/token/create", "INVALID_API_KEYS");
		const response = await signedIn("POST", "/api/connections/link-token", {});
		expect(response.status).toBe(502);
		expect(await response.text()).not.toMatch(/INVALID_API_KEYS|access-/);
	});
});

describe("managing connections", () => {
	it("says when a connection is still importing", async () => {
		mockNetwork(({ path }) => ({
			body: Object.entries({
				...RESPONSES,
				"/transactions/sync": { ...RESPONSES["/transactions/sync"], has_more: true },
			}).find(([known]) => known === path)?.[1],
		}));
		await connect();
		expect(await isImporting()).toBe(true);
		await db.update(connections).set({ cursor: "c1" });
		expect(await isImporting()).toBe(false);
	});

	it("is synced by the schedule, one bank per run", async () => {
		let items = 0;
		const calls = mockNetwork(({ path }) => ({
			body:
				path === "/item/public_token/exchange"
					? { access_token: `${BANK_TOKEN}-${++items}`, item_id: `item-${items}` }
					: Object.entries(RESPONSES).find(([known]) => known === path)?.[1],
		}));
		await exchange();
		await exchange({ allowDuplicate: true });
		calls.length = 0;
		await worker.scheduled({ cron: "", scheduledTime: 0, noRetry() {} }, privateEnv);
		expect(calls.map(({ path }) => path)).toEqual(["/accounts/get", "/transactions/sync"]);
	});

	it("syncs one, and reports a login that needs repair", async () => {
		mockPlaid();
		const { id } = await connect();
		mockPlaid("/transactions/sync", "ITEM_LOGIN_REQUIRED");
		const response = await signedIn("POST", `/api/connections/${id}/sync`);
		expect(syncResultDto.parse(await response.json()).results).toMatchObject([{ status: "error" }]);
		const list = await signedIn("GET", "/api/connections");
		expect(connectionDto.array().parse(await list.json())).toMatchObject([
			{ status: "needs_reauth" },
		]);
	});

	it("revokes, then deletes everything", async () => {
		const calls = mockPlaid();
		const { id } = await connect();
		expect((await signedIn("DELETE", `/api/connections/${id}`)).status).toBe(204);
		expect(calls.at(-1)?.path).toBe("/item/remove");
		expect(await db.select().from(connections)).toEqual([]);
		expect(await db.select().from(transactions)).toEqual([]);
	});

	it("deletes a connection already gone at the provider, but not one it couldn't revoke", async () => {
		mockPlaid();
		const { id } = await connect();
		mockPlaid("/item/remove");
		expect((await signedIn("DELETE", `/api/connections/${id}`)).status).toBe(502);
		expect(await db.select().from(connections)).toHaveLength(1);
		mockPlaid("/item/remove", "ITEM_NOT_FOUND");
		expect((await signedIn("DELETE", `/api/connections/${id}`)).status).toBe(204);
		expect(await db.select().from(connections)).toEqual([]);
	});

	it("can be forced to delete a connection whose token no longer works", async () => {
		mockPlaid();
		const { id } = await connect();
		vi.spyOn(console, "warn").mockImplementation(() => {});
		await db.update(connections).set({ accessTokenCiphertext: "unreadable" });
		expect((await signedIn("DELETE", `/api/connections/${id}`)).status).toBe(502);
		expect((await signedIn("DELETE", `/api/connections/${id}?force=true`)).status).toBe(204);
		expect(await db.select().from(transactions)).toEqual([]);
	});

	it("is never served by a demo that was given this database", async () => {
		mockPlaid();
		await connect();
		const response = await app.request("https://demo.example.com/api/transactions", {}, env);
		expect(response.status).toBe(500);
		expect(await response.text()).not.toContain("Corner Shop");
	});

	it("returns not_found for unknown connections", async () => {
		mockPlaid();
		for (const [method, path, body] of [
			["DELETE", "/api/connections/nope"],
			["POST", "/api/connections/nope/sync"],
			["POST", "/api/connections/link-token", { connectionId: "nope" }],
		] as const) {
			const response = await signedIn(method, path, body);
			expect(response.status).toBe(404);
			expect(await errorCode(response)).toBe("not_found");
		}
	});
});

describe("private mode, end to end", () => {
	it("never returns or logs a secret", async () => {
		mockPlaid();
		const { id } = await connect();
		const [row] = await db.select().from(connections);
		const responses = [
			await signedIn("GET", "/api/connections"),
			await signedIn("GET", "/api/accounts"),
			await signedIn("GET", "/api/meta"),
			await signedIn("GET", "/api/transactions"),
			await signedIn("POST", `/api/connections/${id}/sync`),
			await signedIn("POST", "/api/connections/exchange", EXCHANGE),
			await signedIn("POST", "/api/connections/link-token", { connectionId: id }),
		];
		mockPlaid("/accounts/get");
		responses.push(await signedIn("POST", `/api/connections/${id}/sync`));
		const bodies = await Promise.all(responses.map((response) => response.text()));
		const everything = bodies.join() + JSON.stringify(logged.mock.calls);
		for (const secret of [
			BANK_TOKEN,
			row?.accessTokenCiphertext,
			privateEnv.PLAID_SECRET,
			ENCRYPTION_KEY,
			"item-1",
		]) {
			expect(everything).not.toContain(secret);
		}
	});

	it("moves saved credentials to a new encryption key", async () => {
		mockPlaid();
		await connect();
		const newKey = btoa("n".repeat(32));
		expect(await syncWith(newKey)).toMatchObject([{ status: "error" }]);
		expect(await syncWith(`${newKey},${ENCRYPTION_KEY}`)).toMatchObject([{ status: "ok" }]);
		expect(await syncWith(newKey)).toMatchObject([{ status: "ok" }]);
	});

	it("saves an edit to a transaction, which survives the next sync", async () => {
		mockPlaid();
		const connection = await connect();
		const id = (await listTransactions())[0]?.id;
		const patch = { categoryId: "dining", note: "Lunch", excluded: true };
		const response = await signedIn("PATCH", `/api/transactions/${id}`, patch);
		expect(response.status).toBe(200);
		expect(transactionDto.parse(await response.json())).toMatchObject(patch);

		await db.update(connections).set({ cursor: null });
		await signedIn("POST", `/api/connections/${connection.id}/sync`);
		expect(await listTransactions()).toMatchObject([{ id, ...patch, categorySource: "override" }]);
	});

	it("rejects malformed and invalid bodies as bad requests", async () => {
		mockPlaid();
		const malformed = await app.request(
			"https://finance.example.com/api/connections/exchange",
			{
				method: "POST",
				headers: {
					"Cf-Access-Jwt-Assertion": await accessToken(),
					"Sec-Fetch-Site": "same-origin",
					"Content-Type": "application/json",
				},
				body: "{not json",
			},
			privateEnv,
		);
		expect(malformed.status).toBe(400);
		expect(await errorCode(malformed)).toBe("bad_request");
		const invalid = await signedIn("POST", "/api/connections/exchange", { publicToken: "" });
		expect(invalid.status).toBe(400);
	});
});

describe("demo mode", () => {
	it.each([
		["POST", "/api/connections/link-token"],
		["POST", "/api/connections/exchange"],
		["POST", "/api/connections/x/sync"],
		["POST", "/api/sync"],
		["DELETE", "/api/connections/demo-larkfield"],
	])("rejects %s %s before touching anything", async (method, path) => {
		const response = await app.request(path, { method }, env);
		expect(response.status).toBe(403);
		expect(await errorCode(response)).toBe("demo_read_only");
		expect(await db.select().from(connections)).toEqual([]);
	});
});

// Last, because it leaves the demo sure that it has checked this database today.
describe("a private app given the demo's database", () => {
	it("refuses to put a bank in it, where the demo would serve it", async () => {
		await app.request("https://demo.example.com/api/meta", {}, env);
		const calls = mockPlaid();
		expect((await signedIn("POST", "/api/connections/link-token", {})).status).toBe(403);
		expect((await exchange()).status).toBe(403);
		expect(calls).toEqual([]);
		const response = await app.request("https://demo.example.com/api/connections", {}, env);
		expect(await response.text()).not.toContain("First Bank");
	});
});
