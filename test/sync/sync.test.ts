import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import type { MockInstance } from "vite-plus/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createDb } from "../../src/worker/db/client.ts";
import {
	accounts,
	balanceSnapshots,
	categoryRules,
	connections,
	transactionOverrides,
	transactions,
} from "../../src/worker/db/schema.ts";
import { ProviderError } from "../../src/worker/providers/types.ts";
import type {
	BankProvider,
	ProviderAccount,
	ProviderTransaction,
	TransactionPage,
} from "../../src/worker/providers/types.ts";
import { syncAll, syncConnection, syncNext } from "../../src/worker/sync/sync.ts";
import type { SyncContext } from "../../src/worker/sync/sync.ts";

const db = createDb(env.DB);
/** 9 p.m. on the 9th in New York. */
const NOW = new Date("2026-12-10T02:00:00Z");

type Step = TransactionPage | Error;

function transaction(externalId: string, values: Partial<ProviderTransaction> = {}) {
	return {
		externalId,
		accountExternalId: "bank-checking",
		date: "2026-12-09",
		amountCents: -1000,
		currency: "USD",
		merchant: "Market",
		description: "MARKET",
		pending: false,
		categoryId: "groceries",
		replacesExternalId: null,
		...values,
	} satisfies ProviderTransaction;
}

function page(nextCursor: string | null, values: Partial<TransactionPage> = {}): TransactionPage {
	return {
		added: [],
		modified: [],
		removedExternalIds: [],
		nextCursor,
		hasMore: false,
		historyPending: false,
		...values,
	};
}

/** A provider that answers each cursor from a script. A list gives successive answers. */
function scripted(
	script: Record<string, Step | Array<Step>>,
	options: { balance?: number; hasTransactions?: boolean; accountsError?: Error } = {},
) {
	const cursors: Array<string | null> = [];
	const provider: BankProvider = {
		id: "fake",
		async getAccounts(token) {
			if (options.accountsError) {
				throw options.accountsError;
			}
			return {
				accounts: [
					{
						externalId: `${token}-checking`,
						name: "Checking",
						mask: "1234",
						type: "depository",
						subtype: "checking",
						currency: "USD",
						balanceCents: options.balance ?? 50_000,
						availableCents: null,
					},
				],
				hasTransactions: options.hasTransactions ?? true,
			};
		},
		async syncTransactions(_token, cursor) {
			cursors.push(cursor);
			const entry = script[cursor ?? "start"];
			const step = Array.isArray(entry) ? (entry.length > 1 ? entry.shift() : entry[0]) : entry;
			if (!step) {
				throw new Error(`no script for cursor ${cursor}`);
			}
			if (step instanceof Error) {
				throw step;
			}
			return step;
		},
		createLinkToken: () => Promise.reject(new Error("unused")),
		exchangePublicToken: () => Promise.reject(new Error("unused")),
		removeConnection: () => Promise.resolve(),
	};
	return { provider, cursors };
}

function context(provider: BankProvider, now = NOW): SyncContext {
	return {
		db,
		timeZone: "America/New_York",
		now: () => now,
		provider: () => provider,
		accessToken: async (connection) => connection.id,
	};
}

async function addConnection(id = "bank", values: Partial<typeof connections.$inferInsert> = {}) {
	await db.insert(connections).values({
		id,
		provider: "fake",
		externalId: `${id}-item`,
		institutionName: "Bank",
		createdAt: "2026-01-01T00:00:00.000Z",
		...values,
	});
}

async function connection(id = "bank") {
	const [row] = await db.select().from(connections).where(eq(connections.id, id));
	if (!row) {
		throw new Error("no such connection");
	}
	return row;
}

const ledger = () => db.select().from(transactions).orderBy(transactions.externalId);
const externalIds = async () => (await ledger()).map((row) => row.externalId);

async function overrideFor(externalId: string) {
	const [row] = await db
		.select({
			note: transactionOverrides.note,
			categoryId: transactionOverrides.categoryId,
			excluded: transactionOverrides.excluded,
		})
		.from(transactionOverrides)
		.innerJoin(transactions, eq(transactions.id, transactionOverrides.transactionId))
		.where(eq(transactions.externalId, externalId));
	return row ?? null;
}

const EDIT = { note: "Shared with Sam", categoryId: "dining", excluded: true };

async function edit(externalId: string) {
	const [row] = await db
		.select({ id: transactions.id })
		.from(transactions)
		.where(eq(transactions.externalId, externalId));
	await db.insert(transactionOverrides).values({ transactionId: row?.id ?? "", ...EDIT });
}

let logged: MockInstance<typeof console.error>;

beforeEach(async () => {
	await db.batch([db.delete(connections), db.delete(categoryRules)]);
	logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
	vi.restoreAllMocks();
});

describe("syncConnection", () => {
	it("stores accounts, today's balance and transactions", async () => {
		await addConnection();
		const { provider } = scripted({
			start: page("c1", { added: [transaction("t1")], hasMore: true }),
			c1: page("c2", { added: [transaction("t2")] }),
		});
		const result = await syncConnection(context(provider), "bank");
		expect(result).toMatchObject({ status: "ok", added: 2, error: null });
		expect(await externalIds()).toEqual(["t1", "t2"]);
		expect(await connection()).toMatchObject({
			cursor: "c2",
			status: "active",
			syncLockedUntil: null,
			lastSyncedAt: NOW.toISOString(),
		});
		// Still the 9th where the user lives, though it's the 10th in UTC.
		expect(await db.select().from(balanceSnapshots)).toMatchObject([
			{ date: "2026-12-09", balanceCents: 50_000 },
		]);
	});

	it("changes nothing but the balance when repeated", async () => {
		await addConnection();
		const first = page("c1", { added: [transaction("t1"), transaction("t2")] });
		await syncConnection(context(scripted({ start: first }).provider), "bank");
		await edit("t1");
		const before = await ledger();
		const accountsBefore = await db.select().from(accounts);

		// As if the cursor had been lost.
		await db.update(connections).set({ cursor: null });
		await syncConnection(context(scripted({ start: first }, { balance: 70_000 }).provider), "bank");
		expect(await ledger()).toEqual(before);
		expect(await overrideFor("t1")).toEqual(EDIT);
		expect(await db.select().from(accounts)).toEqual([
			{ ...accountsBefore[0], balanceCents: 70_000 },
		]);
		expect(await db.select().from(balanceSnapshots)).toMatchObject([{ balanceCents: 70_000 }]);
	});

	it("applies modifications and removals", async () => {
		await addConnection();
		const { provider } = scripted({
			start: page("c1", { added: [transaction("t1"), transaction("t2")] }),
			c1: page("c2", {
				modified: [transaction("t1", { amountCents: -2500 })],
				removedExternalIds: ["t2", "never-seen"],
			}),
		});
		await syncConnection(context(provider), "bank");
		const id = (await ledger())[0]?.id;
		await syncConnection(context(provider), "bank");
		expect(await ledger()).toMatchObject([{ id, externalId: "t1", amountCents: -2500 }]);
	});

	it("handles a page larger than D1's parameter limit", async () => {
		await addConnection();
		const added = Array.from({ length: 500 }, (_, i) => transaction(`t${i}`));
		await syncConnection(context(scripted({ start: page("c1", { added }) }).provider), "bank");
		expect(await ledger()).toHaveLength(500);
	});

	it("only records balances for investments-only connections", async () => {
		await addConnection();
		const { provider, cursors } = scripted({}, { hasTransactions: false });
		expect(await syncConnection(context(provider), "bank")).toMatchObject({ status: "ok" });
		expect(cursors).toEqual([]);
		expect(await db.select().from(balanceSnapshots)).toHaveLength(1);
	});
});

const account = (externalId: string, balanceCents: number | null): ProviderAccount => ({
	externalId,
	name: externalId,
	mask: null,
	type: "depository",
	subtype: null,
	currency: "USD",
	balanceCents,
	availableCents: null,
});
const syncAccounts = (list: Array<ProviderAccount>, now = NOW) => {
	const { provider } = scripted({ start: page("c1"), c1: page("c1") });
	provider.getAccounts = async () => ({ accounts: list, hasTransactions: true });
	return syncConnection(context(provider, now), "bank");
};
const balances = async () =>
	(await db.select().from(accounts).orderBy(accounts.externalId)).map((row) => row.balanceCents);

describe("balances", () => {
	const TOMORROW = new Date("2026-12-11T02:00:00Z");

	it("zeroes an account the bank stops listing, but keeps it", async () => {
		await addConnection();
		await syncAccounts([account("a", 100), account("b", 200)]);
		await syncAccounts([account("a", 100)], TOMORROW);
		expect(await balances()).toEqual([100, 0]);
		const history = await db
			.select()
			.from(balanceSnapshots)
			.orderBy(balanceSnapshots.date, balanceSnapshots.balanceCents);
		expect(history.map((row) => [row.date, row.balanceCents])).toEqual([
			["2026-12-09", 100],
			["2026-12-09", 200],
			["2026-12-10", 0],
			["2026-12-10", 100],
		]);
	});

	it("doesn't believe an empty list", async () => {
		await addConnection();
		await syncAccounts([account("a", 100)]);
		await syncAccounts([]);
		expect(await balances()).toEqual([100]);
	});

	it("keeps the last balance when the bank omits one, without holding up the others", async () => {
		await addConnection();
		await syncAccounts([account("a", 100), account("b", 200)]);
		expect(await syncAccounts([account("a", 150), account("b", null)], TOMORROW)).toMatchObject({
			status: "ok",
		});
		expect(await balances()).toEqual([150, 200]);
		expect(await db.select().from(balanceSnapshots)).toHaveLength(3);
	});
});

describe("pending transactions", () => {
	const pending = page("c1", { added: [transaction("pending", { pending: true })] });
	const posted = transaction("posted", { replacesExternalId: "pending", amountCents: -1200 });

	it.each<[string, Array<TransactionPage>]>([
		["on the same page", [page("end", { added: [posted], removedExternalIds: ["pending"] })]],
		[
			"before the removal",
			[
				page("c2", { added: [posted], hasMore: true }),
				page("end", { removedExternalIds: ["pending"] }),
			],
		],
		[
			"after the removal",
			[
				page("c2", { removedExternalIds: ["pending"], hasMore: true }),
				page("end", { added: [posted] }),
			],
		],
		["without a removal", [page("end", { added: [posted] })]],
	])("keep the user's edits when the posted one arrives %s", async (_name, pages) => {
		for (const pagesPerRun of [5, 1]) {
			await db.delete(connections);
			await addConnection();
			const [first, second] = pages;
			const { provider } = scripted({
				start: pending,
				...(first && { c1: first }),
				...(second && { c2: second }),
			});
			await syncConnection(context(provider), "bank");
			await edit("pending");
			for (const _page of pages) {
				await syncConnection(context(provider), "bank", pagesPerRun);
			}
			if (pagesPerRun === 5) {
				expect((await connection()).cursor).not.toBe("c1");
			}
			expect(await ledger()).toMatchObject([{ externalId: "posted", amountCents: -1200 }]);
			expect(await overrideFor("posted")).toEqual(EDIT);
		}
	});

	it("count for nothing between the removal and the replacement", async () => {
		await addConnection();
		const { provider } = scripted({
			start: pending,
			c1: page("c2", { removedExternalIds: ["pending"], hasMore: true }),
		});
		await syncConnection(context(provider), "bank");
		await edit("pending");
		await syncConnection(context(provider), "bank", 1);
		expect((await ledger()).map((row) => row.amountCents)).toEqual([0]);
	});

	it("disappear with their edits when they never post", async () => {
		await addConnection();
		const { provider } = scripted({
			start: pending,
			c1: page("c2", { removedExternalIds: ["pending"] }),
		});
		await syncConnection(context(provider), "bank");
		await edit("pending");
		await syncConnection(context(provider), "bank");
		expect(await ledger()).toEqual([]);
		expect(await db.select().from(transactionOverrides)).toEqual([]);
	});

	it("don't overwrite edits already made to the posted one", async () => {
		await addConnection();
		const { provider } = scripted({
			start: page("c1", {
				added: [transaction("pending", { pending: true }), transaction("posted")],
			}),
			c1: page("c2", { modified: [posted] }),
		});
		await syncConnection(context(provider), "bank");
		await edit("pending");
		const [, row] = await ledger();
		await db.insert(transactionOverrides).values({ transactionId: row?.id ?? "", note: "newer" });
		await syncConnection(context(provider), "bank");
		expect(await overrideFor("posted")).toMatchObject({ note: "newer" });
	});
});

describe("interruptions", () => {
	it("stops at the page limit and continues on the next run", async () => {
		await addConnection();
		const { provider, cursors } = scripted({
			start: page("c1", { added: [transaction("t1")], hasMore: true }),
			c1: page("c2", { added: [transaction("t2")], hasMore: true }),
			c2: page("c3", { added: [transaction("t3")] }),
		});
		expect(await syncConnection(context(provider), "bank", 2)).toMatchObject({
			status: "partial",
			added: 2,
		});
		expect(await syncConnection(context(provider), "bank", 2)).toMatchObject({
			status: "ok",
			added: 1,
		});
		expect(cursors).toEqual([null, "c1", "c2"]);
		expect((await connection()).cursor).toBe("c3");
	});

	it("keeps finished pages when a later one fails, and resumes there", async () => {
		await addConnection();
		const { provider, cursors } = scripted({
			start: page("c1", { added: [transaction("t1")], hasMore: true }),
			c1: [
				new ProviderError("retryable", "Try again later."),
				page("c2", { added: [transaction("t2")] }),
			],
		});
		expect(await syncConnection(context(provider), "bank")).toMatchObject({
			status: "error",
			error: "Try again later.",
		});
		expect(await externalIds()).toEqual(["t1"]);
		expect(await connection()).toMatchObject({ status: "active", lastError: "Try again later." });

		expect(await syncConnection(context(provider), "bank")).toMatchObject({ status: "ok" });
		expect(cursors).toEqual([null, "c1", "c1"]);
		expect(await externalIds()).toEqual(["t1", "t2"]);
		expect(await connection()).toMatchObject({ status: "active", lastError: null });
	});

	it("saves none of a page that can't be saved whole", async () => {
		await addConnection("bank", { cursor: "c1" });
		const bad = transaction("t2", { accountExternalId: "unknown-account" });
		const { provider } = scripted({ c1: page("c2", { added: [transaction("t1"), bad] }) });
		const result = await syncConnection(context(provider), "bank");
		expect(result.status).toBe("error");
		expect(result.error).not.toContain("unknown-account");
		expect(await ledger()).toEqual([]);
		expect((await connection()).cursor).toBe("c1");
	});

	it("restores missing rules after a run crashed between saving and applying them", async () => {
		await addConnection();
		await db.insert(categoryRules).values({
			id: "rule",
			matchType: "exact",
			pattern: "market",
			categoryId: "dining",
			createdAt: "2026-01-01T00:00:00.000Z",
		});
		const { provider } = scripted({
			start: page("c1", { added: [transaction("t1")] }),
			c1: page("c1"),
		});
		await syncConnection(context(provider), "bank");
		expect((await ledger())[0]?.ruleCategoryId).toBe("dining");

		// What a killed run leaves: the page saved, no rules, and a lock that ran out.
		await db.batch([
			db.update(transactions).set({ ruleCategoryId: null }),
			db.update(connections).set({ syncLockedUntil: "2026-12-10T01:00:00.000Z" }),
		]);
		expect((await syncConnection(context(provider), "bank")).status).toBe("ok");
		expect((await ledger())[0]?.ruleCategoryId).toBe("dining");
	});

	it("starts the update over when its data changes, even in a later run", async () => {
		await addConnection("bank", { cursor: "c0" });
		const reset = new ProviderError("cursor_reset", "Changed.");
		const { provider, cursors } = scripted({
			c0: page("c1", { added: [transaction("t1")], hasMore: true }),
			c1: [reset, reset, page("c2", { added: [transaction("t2")] })],
		});
		// Runs of one page, so the second run begins mid-update.
		expect((await syncConnection(context(provider), "bank", 1)).status).toBe("partial");
		const result = await syncConnection(context(provider), "bank", 5);
		expect(cursors).toEqual(["c0", "c1", "c0", "c1", "c0", "c1"]);
		expect(result).toMatchObject({ status: "ok", added: 2 });
	});

	it("drops holds that vanished while a first import started over", async () => {
		await addConnection();
		const { provider } = scripted({
			start: [
				page("c1", { added: [transaction("hold", { pending: true })], hasMore: true }),
				page("c2", { added: [transaction("real")] }),
			],
			c1: new ProviderError("cursor_reset", "Changed."),
		});
		expect((await syncConnection(context(provider), "bank", 5)).status).toBe("ok");
		expect(await externalIds()).toEqual(["real"]);
	});

	it("finishes after a cursor reset without duplicates", async () => {
		await addConnection("bank", { cursor: "c0" });
		const { provider, cursors } = scripted({
			c0: page("c1", { added: [transaction("t1")], hasMore: true }),
			c1: [
				new ProviderError("cursor_reset", "Changed."),
				page("c2", { added: [transaction("t2")] }),
			],
		});
		expect(await syncConnection(context(provider), "bank", 5)).toMatchObject({
			status: "ok",
			added: 2,
		});
		expect(cursors).toEqual(["c0", "c1", "c0", "c1"]);
		expect(await externalIds()).toEqual(["t1", "t2"]);
		expect((await connection()).cursor).toBe("c2");
	});
});

describe("status", () => {
	it("asks the user to sign in again, then recovers", async () => {
		await addConnection();
		const broken = scripted(
			{},
			{ accountsError: new ProviderError("needs_reauth", "Sign in again.") },
		);
		await syncConnection(context(broken.provider), "bank");
		expect(await connection()).toMatchObject({
			status: "needs_reauth",
			lastError: "Sign in again.",
			syncLockedUntil: null,
		});
		await syncConnection(context(scripted({ start: page("c1") }).provider), "bank");
		expect(await connection()).toMatchObject({ status: "active", lastError: null });
	});

	it("doesn't treat data that isn't ready as a failure", async () => {
		await addConnection();
		const { provider } = scripted({ start: new ProviderError("not_ready", "Preparing.") });
		expect(await syncConnection(context(provider), "bank")).toMatchObject({
			status: "partial",
			error: null,
		});
		expect(await connection()).toMatchObject({ status: "active", lastError: null, cursor: null });
	});

	it("hides unexpected errors from the user and the logs", async () => {
		await addConnection();
		const { provider } = scripted({ start: new Error("token access-123 leaked") });
		const result = await syncConnection(context(provider), "bank");
		const visible = [result, await connection(), logged.mock.calls].map((x) => JSON.stringify(x));
		expect(visible.join()).not.toContain("access-123");
		expect((await connection()).status).toBe("error");
	});
});

describe("locking", () => {
	it("skips a connection that is already syncing, until the lock expires", async () => {
		await addConnection("bank", { syncLockedUntil: "2026-12-10T02:01:00.000Z" });
		const { provider, cursors } = scripted({ start: page("c1") });
		expect((await syncConnection(context(provider), "bank")).status).toBe("skipped");
		expect(cursors).toEqual([]);
		const later = new Date("2026-12-10T02:02:00Z");
		expect((await syncConnection(context(provider, later), "bank")).status).toBe("ok");
	});

	it("lets only one of several simultaneous runs through", async () => {
		await addConnection();
		const { provider, cursors } = scripted({ start: page("c1") });
		const runs = await Promise.all([1, 2, 3].map(() => syncConnection(context(provider), "bank")));
		expect(runs.map((run) => run.status).toSorted()).toEqual(["ok", "skipped", "skipped"]);
		expect(cursors).toHaveLength(1);
	});

	it("doesn't move the cursor of a run that took over", async () => {
		await addConnection();
		const { provider } = scripted({ start: page("stale") });
		const slow: BankProvider = {
			...provider,
			async syncTransactions(token, cursor) {
				await db
					.update(connections)
					.set({ syncLockedUntil: "2026-12-10T03:00:00.000Z", cursor: "newer" });
				return provider.syncTransactions(token, cursor);
			},
		};
		await syncConnection(context(slow), "bank");
		expect(await connection()).toMatchObject({
			cursor: "newer",
			syncLockedUntil: "2026-12-10T03:00:00.000Z",
		});
	});
});

describe("syncAll", () => {
	it("carries on after a failure, longest-waiting first", async () => {
		await addConnection("a", { lastSyncedAt: "2026-12-09T00:00:00.000Z" });
		await addConnection("b", { lastSyncedAt: "2026-12-08T00:00:00.000Z" });
		const { provider } = scripted({ start: page("c1") });
		const flaky: BankProvider = {
			...provider,
			getAccounts: (token) =>
				token === "b"
					? Promise.reject(new ProviderError("fatal", "Broken."))
					: provider.getAccounts(token),
		};
		const results = await syncAll(context(flaky));
		expect(results.map((r) => [r.connectionId, r.status])).toEqual([
			["b", "error"],
			["a", "ok"],
		]);
	});

	it("stays within the request limit with many connections", async () => {
		for (let i = 0; i < 12; i++) {
			await addConnection(`bank${i}`);
		}
		const { provider, cursors } = scripted({
			start: page("c1", { hasMore: true }),
			c1: page("c1", { hasMore: true }),
		});
		await syncAll(context(provider));
		expect(cursors.length + 12).toBeLessThanOrEqual(45);
	});
});

const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
/** Minutes from NOW until the schedule picks the bank again, or null for as soon as possible. */
const nextIn = async (id = "bank") => {
	const { nextSyncAt } = await connection(id);
	return nextSyncAt === null ? null : (Date.parse(nextSyncAt) - NOW.getTime()) / 60_000;
};

describe("syncNext", () => {
	const NEW = { createdAt: at(-5).toISOString() };

	it("does nothing until a bank is due, then syncs it four times a day", async () => {
		await addConnection();
		const { provider, cursors } = scripted({ start: page("c1"), c1: page("c1") });
		expect(await syncNext(context(provider))).toMatchObject({ status: "ok" });
		expect(await syncNext(context(provider, at(359)))).toBeNull();
		expect(await syncNext(context(provider, at(360)))).toMatchObject({ status: "ok" });
		expect(cursors).toHaveLength(2);
	});

	it("finishes one import before starting another, one page per run", async () => {
		await addConnection("a", { createdAt: "2026-01-01T00:00:00.000Z" });
		await addConnection("b", { createdAt: "2026-01-02T00:00:00.000Z" });
		const { provider } = scripted({});
		provider.syncTransactions = async (token, cursor) =>
			cursor === null
				? page("c1", {
						added: [transaction(`${token}1`, { accountExternalId: `${token}-checking` })],
						hasMore: true,
					})
				: page("c2");
		const synced = [];
		for (let run = 0; run < 5; run++) {
			const result = await syncNext(context(provider, at(run * 2)));
			synced.push(result && [result.connectionId, result.status]);
		}
		expect(synced).toEqual([["a", "partial"], ["a", "ok"], ["b", "partial"], ["b", "ok"], null]);
		expect(await externalIds()).toEqual(["a1", "b1"]);
	});

	it.each([
		["retryable", 15],
		["needs_reauth", 24 * 60],
		["fatal", 24 * 60],
	] as const)("waits after a %s failure, without holding up other banks", async (kind, minutes) => {
		await addConnection("a", { createdAt: "2026-01-01T00:00:00.000Z" });
		await addConnection("b", { createdAt: "2026-01-02T00:00:00.000Z" });
		const { provider } = scripted({ start: page("c1") });
		const { getAccounts } = provider;
		provider.getAccounts = async (token) => {
			if (token === "a") {
				throw new ProviderError(kind, "Failed.");
			}
			return getAccounts(token);
		};
		expect(await syncNext(context(provider))).toMatchObject({ connectionId: "a" });
		expect(await nextIn("a")).toBe(minutes);
		expect(await syncNext(context(provider))).toMatchObject({ connectionId: "b", status: "ok" });
	});

	it("moves on from a bank whose run was killed", async () => {
		await addConnection("a", { createdAt: "2026-01-01T00:00:00.000Z" });
		await addConnection("b", { createdAt: "2026-01-02T00:00:00.000Z" });
		const { provider } = scripted({ start: page("c1") });
		const killed: BankProvider = { ...provider, getAccounts: () => new Promise(() => {}) };
		void syncNext(context(killed));
		await vi.waitFor(async () => expect((await connection("a")).syncLockedUntil).not.toBeNull());
		expect(await syncNext(context(provider, at(3)))).toMatchObject({ connectionId: "b" });
		expect(await syncNext(context(provider, at(15)))).toMatchObject({ connectionId: "a" });
	});

	it("leaves a bank alone while the browser is syncing it", async () => {
		await addConnection("bank", { syncLockedUntil: at(1).toISOString() });
		expect(await syncNext(context(scripted({}).provider))).toBeNull();
	});

	it("keeps asking a new bank for its older history, but not for more than a day", async () => {
		const recent = page("c1", { added: [transaction("t1")], historyPending: true });
		const waiting = page("c1", { historyPending: true });
		await addConnection("bank", NEW);
		const { provider } = scripted({ start: recent, c1: waiting });
		expect(await syncNext(context(provider))).toMatchObject({ status: "partial", added: 1 });
		expect(await nextIn()).toBeNull();
		expect(await syncNext(context(provider))).toMatchObject({ status: "partial", added: 0 });
		expect(await nextIn()).toBe(15);
		expect(await syncNext(context(provider, at(24 * 60)))).toMatchObject({ status: "ok" });
		expect(await nextIn()).toBe(30 * 60);
	});

	it("asks a bank that isn't ready again soon, but not for more than a day", async () => {
		const { provider } = scripted({ start: new ProviderError("not_ready", "Preparing.") });
		await addConnection("bank", NEW);
		await syncNext(context(provider));
		expect(await nextIn()).toBe(15);
		await syncNext(context(provider, at(24 * 60)));
		expect(await nextIn()).toBe(30 * 60);
	});
});
