import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createPlaidProvider, toCategoryId, toCents } from "../../src/worker/providers/plaid.ts";
import { ProviderError } from "../../src/worker/providers/types.ts";
import { mockNetwork } from "../helpers/private-app.ts";

const provider = createPlaidProvider({
	environment: "sandbox",
	clientId: "client-id",
	secret: "plaid-secret-value",
	redirectUri: "https://finance.example.com/accounts",
});
const TOKEN = "access-sandbox-token-value";

function plaidTransaction(values: object = {}) {
	return {
		transaction_id: "t1",
		pending_transaction_id: null,
		account_id: "a1",
		date: "2026-12-01",
		amount: 12.34,
		iso_currency_code: "USD",
		unofficial_currency_code: null,
		name: "MARKET #12",
		merchant_name: "Market",
		pending: false,
		personal_finance_category: {
			primary: "FOOD_AND_DRINK",
			detailed: "FOOD_AND_DRINK_GROCERIES",
		},
		location: { city: "Somewhere" },
		...values,
	};
}
const emptyPage = { added: [], modified: [], removed: [], next_cursor: "c1", has_more: false };

const account = (type: string, current: number | null, available: number | null = null) => ({
	account_id: type,
	name: type,
	mask: null,
	type,
	subtype: null,
	balances: { current, available, iso_currency_code: "USD" },
});

const reply = (code: string) => () => ({ status: 400, body: { error_code: code } });

async function failure(promise: Promise<unknown>): Promise<ProviderError> {
	const error = await promise.then(
		() => null,
		(error_: unknown) => error_,
	);
	if (!(error instanceof ProviderError)) {
		throw new Error("expected a ProviderError");
	}
	return error;
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("toCents", () => {
	it.each([
		[0.1 + 0.2, 30],
		[19.99, 1999],
		[1.005, 101],
		[4.35, 435],
		[1_234_567.89, 123_456_789],
		[-8.03, -803],
		[0, 0],
	])("converts %d dollars to %d cents", (dollars, cents) => {
		expect(toCents(dollars)).toBe(cents);
	});

	it("agrees with exact arithmetic for every amount up to $1,000", () => {
		for (let cents = 0; cents <= 100_000; cents++) {
			if (toCents(cents / 100) !== cents) {
				expect.fail(`wrong for ${cents} cents`);
			}
		}
	});

	it("refuses amounts it can't represent", () => {
		expect(() => toCents(Number.NaN)).toThrow(ProviderError);
		expect(() => toCents(1e20)).toThrow(ProviderError);
	});
});

describe("categories", () => {
	it.each([
		["LOAN_PAYMENTS", "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT", "transfer"],
		["LOAN_PAYMENTS", "LOAN_PAYMENTS_MORTGAGE_PAYMENT", "housing"],
		["LOAN_PAYMENTS", "LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT", "other"],
		["TRANSFER_OUT", "TRANSFER_OUT_ACCOUNT_TRANSFER", "transfer"],
		["TRANSFER_OUT", "TRANSFER_OUT_WITHDRAWAL", "other"],
		["FOOD_AND_DRINK", "FOOD_AND_DRINK_GROCERIES", "groceries"],
		["FOOD_AND_DRINK", "FOOD_AND_DRINK_COFFEE", "dining"],
		["INCOME", "INCOME_WAGES", "income"],
		["INCOME", "INCOME_DIVIDENDS", "interest"],
		["RENT_AND_UTILITIES", "RENT_AND_UTILITIES_RENT", "housing"],
		["RENT_AND_UTILITIES", "RENT_AND_UTILITIES_WATER", "utilities"],
		["SOMETHING_NEW", "SOMETHING_NEW_ENTIRELY", "other"],
	])("maps %s / %s to %s", (primary, detailed, expected) => {
		expect(toCategoryId({ primary, detailed })).toBe(expected);
	});

	it("falls back when Plaid has no category", () => {
		expect(toCategoryId(null)).toBe("other");
		expect(toCategoryId({ primary: null, detailed: null })).toBe("other");
	});
});

describe("accounts", () => {
	it("makes debt negative and leaves assets positive", async () => {
		mockNetwork(() => ({
			body: {
				item: { products: ["transactions"], error: null },
				accounts: [
					account("depository", 100.1, 90),
					account("credit", 250.55),
					account("loan", 9000),
					account("investment", 5000.129),
					account("payroll", 0),
					{ ...account("credit", -12.5), account_id: "overpaid" },
					{ ...account("depository", null, 40), account_id: "available-only" },
					// Here "available" is unused credit or spare cash, not the balance.
					{ ...account("credit", null, 9500), account_id: "credit-only" },
					{ ...account("investment", null, 20), account_id: "cash-only" },
				],
			},
		}));
		const { accounts, hasTransactions } = await provider.getAccounts(TOKEN);
		expect(hasTransactions).toBe(true);
		expect(accounts.map((a) => [a.externalId, a.type, a.balanceCents])).toEqual([
			["depository", "depository", 10_010],
			["credit", "credit", -25_055],
			["loan", "loan", -900_000],
			["investment", "investment", 500_013],
			["payroll", "other", 0],
			["overpaid", "credit", 1250],
			["available-only", "depository", 4000],
			["credit-only", "credit", null],
			["cash-only", "investment", null],
		]);
	});

	it("recognizes investments-only Items and broken logins", async () => {
		mockNetwork(() => ({
			body: { item: { products: ["investments"] }, accounts: [account("investment", 1)] },
		}));
		expect((await provider.getAccounts(TOKEN)).hasTransactions).toBe(false);

		mockNetwork(() => ({
			body: {
				item: { products: ["investments"], error: { error_code: "ITEM_LOGIN_REQUIRED" } },
				accounts: [],
			},
		}));
		expect((await failure(provider.getAccounts(TOKEN))).kind).toBe("needs_reauth");
	});
});

describe("transactions", () => {
	it("flips the sign, converts to cents and keeps only our fields", async () => {
		const calls = mockNetwork(() => ({
			body: {
				...emptyPage,
				added: [
					plaidTransaction(),
					plaidTransaction({
						transaction_id: "t2",
						pending_transaction_id: "p2",
						amount: -50,
						merchant_name: null,
						personal_finance_category: null,
					}),
					plaidTransaction({ transaction_id: "t3", amount: 0 }),
				],
				removed: [{ transaction_id: "p2", account_id: "a1" }],
			},
		}));
		const page = await provider.syncTransactions(TOKEN, "c0");
		expect(calls[0]?.body).toMatchObject({ access_token: TOKEN, cursor: "c0" });
		expect(page).toMatchObject({
			removedExternalIds: ["p2"],
			nextCursor: "c1",
			hasMore: false,
		});
		expect(page.added[0]).toEqual({
			externalId: "t1",
			accountExternalId: "a1",
			date: "2026-12-01",
			amountCents: -1234,
			currency: "USD",
			merchant: "Market",
			description: "MARKET #12",
			pending: false,
			categoryId: "groceries",
			replacesExternalId: null,
		});
		expect(page.added[1]).toMatchObject({
			amountCents: 5000,
			merchant: "MARKET #12",
			categoryId: "other",
			replacesExternalId: "p2",
		});
		expect(Object.is(page.added[2]?.amountCents, 0)).toBe(true);
	});

	it("omits an absent cursor and treats an empty one as no position", async () => {
		const calls = mockNetwork(() => ({ body: { ...emptyPage, next_cursor: "" } }));
		expect((await provider.syncTransactions(TOKEN, null)).nextCursor).toBeNull();
		expect(calls[0]?.body).not.toHaveProperty("cursor");
	});

	it.each([
		["INITIAL_UPDATE_COMPLETE", true],
		["HISTORICAL_UPDATE_COMPLETE", false],
		["TRANSACTIONS_UPDATE_STATUS_UNKNOWN", false],
	])("with status %s, history is pending: %s", async (status, historyPending) => {
		mockNetwork(() => ({ body: { ...emptyPage, transactions_update_status: status } }));
		expect(await provider.syncTransactions(TOKEN, "c0")).toMatchObject({ historyPending });
	});

	it("says when transactions aren't ready", async () => {
		mockNetwork(() => ({
			body: { ...emptyPage, next_cursor: "", transactions_update_status: "NOT_READY" },
		}));
		expect((await failure(provider.syncTransactions(TOKEN, null))).kind).toBe("not_ready");
	});
});

describe("Link", () => {
	it("requests the right products, or repairs an Item without adding any", async () => {
		const calls = mockNetwork(() => ({ body: { link_token: "link-1" } }));
		expect(await provider.createLinkToken({ kind: "banking" })).toBe("link-1");
		await provider.createLinkToken({ kind: "investments" });
		await provider.createLinkToken({ kind: "banking", accessToken: TOKEN });
		expect(calls[0]?.body).toMatchObject({
			products: ["transactions"],
			transactions: { days_requested: 730 },
			redirect_uri: "https://finance.example.com/accounts",
		});
		expect(calls[1]?.body).toMatchObject({ products: ["investments"] });
		expect(calls[1]?.body).not.toHaveProperty("transactions");
		expect(calls[2]?.body).toMatchObject({ access_token: TOKEN });
		expect(calls[2]?.body).not.toHaveProperty("products");
	});
});

describe("errors", () => {
	it.each([
		[400, "ITEM_LOGIN_REQUIRED", "needs_reauth"],
		[400, "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION", "cursor_reset"],
		[400, "PRODUCT_NOT_READY", "not_ready"],
		[429, "TRANSACTIONS_LIMIT", "retryable"],
		[500, "INTERNAL_SERVER_ERROR", "retryable"],
		[400, "INSTITUTION_DOWN", "retryable"],
		[400, "INVALID_API_KEYS", "fatal"],
	])("maps %d %s to %s", async (status, code, kind) => {
		mockNetwork(() => ({ status, body: { error_code: code, error_message: `about ${TOKEN}` } }));
		const error = await failure(provider.syncTransactions(TOKEN, null));
		expect(error).toMatchObject({ kind, code });
		expect(JSON.stringify(error) + error.message + error.stack).not.toContain(TOKEN);
	});

	it("treats network failures and malformed replies as retryable, without quoting them", async () => {
		vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error(`timeout ${TOKEN}`));
		const network = await failure(provider.getAccounts(TOKEN));
		expect(network.kind).toBe("retryable");
		expect(network.message).not.toContain(TOKEN);
		vi.restoreAllMocks();

		mockNetwork(() => ({ body: { accounts: "private data" } }));
		const malformed = await failure(provider.getAccounts(TOKEN));
		expect(malformed.kind).toBe("retryable");
		expect(malformed.message).not.toContain("private data");
	});

	it("accepts removal of an Item that is already gone, but not any other failure", async () => {
		mockNetwork(reply("ITEM_NOT_FOUND"));
		await provider.removeConnection(TOKEN);
		mockNetwork(reply("INVALID_ACCESS_TOKEN"));
		await provider.removeConnection(TOKEN);
		// A token from the other environment is still live there.
		await failure(provider.removeConnection("access-production-token"));
		mockNetwork(reply("INVALID_API_KEYS"));
		await failure(provider.removeConnection(TOKEN));
	});
});
