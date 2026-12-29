import { todayIn } from "../dates.ts";
import { createDb } from "../db/client.ts";
import { categoryRules, connections } from "../db/schema.ts";
import { applyAllRulesStatement } from "../domain/rules.ts";
import type { AppEnv } from "../env.ts";
import { ApiError } from "../http.ts";
import {
	createFakeProvider,
	demoBalanceHistory,
	demoHistoryStart,
	FAKE_CONNECTIONS,
} from "../providers/fake.ts";
import type { ProviderTransaction } from "../providers/types.ts";
import { runBatch, upsertAccounts, upsertSnapshots, upsertTransactions } from "./statements.ts";
import { createSyncContext, syncAll } from "./sync.ts";

/** The date this isolate last found the demo up to date, so other requests skip the check. */
let checkedOn: string | null = null;

/** Fills an empty demo database, or adds the days since it was last filled. */
export async function ensureDemoData(env: AppEnv): Promise<void> {
	const today = todayIn(env.APP_TIMEZONE);
	if (checkedOn === today) {
		return;
	}
	const db = createDb(env.DB);
	const existing = await db
		.select({ provider: connections.provider, cursor: connections.cursor })
		.from(connections);

	// The demo has no sign-in. If it was given the private database by mistake, serve nothing.
	if (existing.some((row) => row.provider !== "fake")) {
		throw new ApiError("internal", "The demo is connected to the wrong database.");
	}
	if (existing.length === 0) {
		await seed(env, today);
	} else {
		const cursors = existing.flatMap((row) =>
			row.provider === "fake" && row.cursor ? [row.cursor] : [],
		);
		const oldest = cursors.toSorted()[0];
		if (oldest && oldest < today) {
			await syncAll(createSyncContext(env));
			// A sync records only today's balances; fill in any days without one.
			await runBatch(db, [upsertSnapshots(db, demoBalanceHistory(oldest, today))]);
		}
	}
	checkedOn = today;
}

/** Examples that differ from the provider's own category, to show what rules do. */
const DEMO_RULES = [
	{ id: "demo-rule-home", pattern: "Boxwood", categoryId: "housing" },
	{ id: "demo-rule-news", pattern: "Daily Larch", categoryId: "entertainment" },
];

/**
 * Writes the whole history in one transaction instead of through the sync, so a visitor sees all of
 * it or none. First visitors may race: they write the same rows, and every write is idempotent.
 */
async function seed(env: AppEnv, today: string): Promise<void> {
	const db = createDb(env.DB);
	const provider = createFakeProvider(today);
	const createdAt = new Date().toISOString();

	const statements = [];
	for (const { externalId, institutionName } of FAKE_CONNECTIONS) {
		const { accounts, hasTransactions } = await provider.getAccounts(externalId);
		const transactions: Array<ProviderTransaction> = [];
		let cursor: string | null = null;
		let hasMore = hasTransactions;
		while (hasMore) {
			const page = await provider.syncTransactions(externalId, cursor);
			transactions.push(...page.added);
			({ nextCursor: cursor, hasMore } = page);
		}
		statements.push(
			db
				.insert(connections)
				.values({
					id: externalId,
					provider: "fake",
					externalId,
					institutionName,
					cursor,
					lastSyncedAt: createdAt,
					createdAt,
				})
				.onConflictDoNothing(),
			upsertAccounts(db, externalId, accounts),
			upsertTransactions(db, externalId, transactions),
		);
	}
	await runBatch(db, [
		db
			.insert(categoryRules)
			.values(DEMO_RULES.map((rule) => ({ ...rule, matchType: "contains" as const, createdAt })))
			.onConflictDoNothing(),
		...statements,
		upsertSnapshots(db, demoBalanceHistory(demoHistoryStart(today), today)),
		applyAllRulesStatement(db),
	]);
}
