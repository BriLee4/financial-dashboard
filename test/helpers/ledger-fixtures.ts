import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { expect } from "vite-plus/test";
import type { ZodType } from "zod";
import type { CategoryId } from "../../src/shared/categories.ts";
import { errorDto } from "../../src/shared/contract.ts";
import type { ErrorDto } from "../../src/shared/contract.ts";
import { app } from "../../src/worker/app.ts";
import { createDb } from "../../src/worker/db/client.ts";
import {
	accounts,
	balanceSnapshots,
	categoryRules,
	connections,
	transactionOverrides,
	transactions,
} from "../../src/worker/db/schema.ts";
import type { AppEnv, HonoEnv } from "../../src/worker/env.ts";
import { ApiError } from "../../src/worker/http.ts";
import { ledgerRoutes } from "../../src/worker/routes/ledger.ts";

export const demoEnv = env as AppEnv;
export const db = createDb(env.DB);

/** The ledger routes without the auth and read-only gates, which app.test.ts covers. */
const writable = new Hono<HonoEnv>();
writable.route("/api", ledgerRoutes);
writable.onError((err, c) => {
	if (err instanceof ApiError) {
		return c.json<ErrorDto>({ error: { code: err.code, message: err.message } }, err.status);
	}
	throw err;
});

/** GET through the real app, checked against the contract. */
export async function get<T>(path: string, dto: ZodType<T>): Promise<T> {
	const res = await app.request(path, {}, demoEnv);
	expect(res.status, path).toBe(200);
	return dto.parse(await res.json());
}

export async function getErrorCode(path: string): Promise<string> {
	return readErrorCode(await app.request(path, {}, demoEnv));
}

export async function readErrorCode(res: Response): Promise<string> {
	return errorDto.parse(await res.json()).error.code;
}

export async function write(method: string, path: string, body?: unknown): Promise<Response> {
	return writable.request(
		path,
		{
			method,
			headers: { "Content-Type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		},
		{ ...demoEnv, APP_MODE: "private" },
	);
}

/** Storage is shared by the tests in a file, so each one starts from here. */
export async function resetLedger(): Promise<void> {
	await db.batch([db.delete(connections), db.delete(categoryRules)]);
}

/** A connection without accounts. The demo fills itself in only when it has no connections. */
export async function seedConnection(lastSyncedAt: string | null = null): Promise<void> {
	await db
		.insert(connections)
		.values({
			id: "bank",
			provider: "fake",
			externalId: "bank-ext",
			institutionName: "Test Bank",
			lastSyncedAt,
			createdAt: "2026-01-01T00:00:00.000Z",
		})
		.onConflictDoNothing();
}

export async function seedAccount(
	id: string,
	values: Partial<typeof accounts.$inferInsert> = {},
): Promise<void> {
	await seedConnection("2026-03-10T11:00:00.000Z");
	await db.insert(accounts).values({
		id,
		connectionId: "bank",
		externalId: `${id}-ext`,
		name: id,
		type: "depository",
		balanceCents: 0,
		...values,
	});
}

interface SeedTransaction {
	id?: string;
	accountId?: string;
	date: string;
	amount: number;
	merchant?: string;
	description?: string;
	currency?: string;
	pending?: boolean;
	provider?: CategoryId;
	rule?: CategoryId;
	override?: CategoryId;
	note?: string;
	excluded?: boolean;
}

/** Inserts transactions, with override rows where the seed calls for one. IDs default to t0, t1... */
export async function seedTransactions(seeds: Array<SeedTransaction>): Promise<void> {
	for (const [i, seed] of seeds.entries()) {
		const id = seed.id ?? `t${i}`;
		await db.insert(transactions).values({
			id,
			accountId: seed.accountId ?? "checking",
			externalId: `${id}-ext`,
			date: seed.date,
			amountCents: seed.amount,
			currency: seed.currency,
			merchant: seed.merchant ?? "Shop",
			description: seed.description ?? "",
			pending: seed.pending,
			providerCategoryId: seed.provider ?? "shopping",
			ruleCategoryId: seed.rule,
		});
		if (seed.override || seed.note || seed.excluded) {
			await db.insert(transactionOverrides).values({
				transactionId: id,
				categoryId: seed.override,
				note: seed.note,
				excluded: seed.excluded,
			});
		}
	}
}

export async function seedSnapshots(
	accountId: string,
	balances: Record<string, number>,
): Promise<void> {
	await db
		.insert(balanceSnapshots)
		.values(
			Object.entries(balances).map(([date, balanceCents]) => ({ accountId, date, balanceCents })),
		);
}
