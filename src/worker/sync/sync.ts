import { and, asc, eq, isNull, lt, or } from "drizzle-orm";
import { z } from "zod";
import type { SyncResultDto } from "../../shared/contract.ts";
import { todayIn } from "../dates.ts";
import { createDb } from "../db/client.ts";
import type { Db } from "../db/client.ts";
import { connections } from "../db/schema.ts";
import { applyRules } from "../domain/rules.ts";
import type { AppEnv } from "../env.ts";
import { getProvider } from "../providers/index.ts";
import { ProviderError } from "../providers/types.ts";
import type { BankProvider } from "../providers/types.ts";
import { decryptToken, renewCiphertext } from "../security/crypto.ts";
import {
	applyPage,
	deleteUneditedPending,
	runBatch,
	upsertAccounts,
	upsertSnapshots,
	zeroMissingAccounts,
} from "./statements.ts";

type Connection = typeof connections.$inferSelect;
export type SyncResult = SyncResultDto["results"][number];

/** What a sync needs, separate from the environment so tests can script the provider and clock. */
export interface SyncContext {
	db: Db;
	timeZone: string;
	now: () => Date;
	provider: (id: BankProvider["id"]) => BankProvider;
	accessToken: (connection: Connection) => Promise<string>;
}

export function createSyncContext(env: AppEnv): SyncContext {
	return {
		db: createDb(env.DB),
		timeZone: env.APP_TIMEZONE,
		now: () => new Date(),
		provider: (id) => getProvider(env, id),
		accessToken: (connection) => readAccessToken(env, connection),
	};
}

export async function readAccessToken(env: AppEnv, connection: Connection): Promise<string> {
	// Fake connections have no secret; their ID says which demo bank they are.
	if (connection.provider === "fake") {
		return connection.externalId;
	}
	const stored = connection.accessTokenCiphertext ?? "";
	const keys = env.TOKEN_ENCRYPTION_KEY;
	let token: string;
	let renewed: string | null;
	try {
		token = await decryptToken(stored, connection.id, keys);
		renewed = await renewCiphertext(stored, connection.id, keys);
	} catch {
		throw new ProviderError(
			"fatal",
			"The saved bank credential can't be read. Check the encryption key.",
		);
	}
	if (renewed) {
		await createDb(env.DB)
			.update(connections)
			.set({ accessTokenCiphertext: renewed })
			// Unless the bank was reconnected meanwhile.
			.where(and(eq(connections.id, connection.id), eq(connections.accessTokenCiphertext, stored)));
	}
	return token;
}

/**
 * Pages fetched per connection per run, few because each costs several milliseconds of CPU and
 * Workers Free allows 10. The rest continues on the next run.
 */
const MAX_PAGES = 2;
/** Workers Free allows 50 outgoing requests per invocation; this leaves some spare. */
const MAX_REQUESTS = 45;

/** Longer than a run can take: at most MAX_PAGES + 1 requests of 20 seconds each. */
const LOCK_MS = 2 * 60_000;
/**
 * Left in the lock column by a run that broke unexpectedly. It counts as expired but, like the lock
 * of a run that crashed, it isn't null. That tells the next run to recompute every rule, because
 * transactions may have been saved without theirs.
 */
const BROKEN_RUN = new Date(0).toISOString();

/**
 * The stored cursor. Between updates it's the provider's own. Partway through a paginated update it
 * is JSON that also remembers where the update began, because a provider can demand a restart from
 * there, possibly several runs later.
 */
const position = z.object({ start: z.string().nullable(), next: z.string().nullable() });
type Position = z.infer<typeof position>;

function parsePosition(stored: string | null): Position {
	return stored?.startsWith("{")
		? position.parse(JSON.parse(stored))
		: { start: stored, next: stored };
}

const holdsLock = (connectionId: string, lock: string) =>
	and(eq(connections.id, connectionId), eq(connections.syncLockedUntil, lock));

export async function syncConnection(
	ctx: SyncContext,
	connectionId: string,
	maxPages = MAX_PAGES,
): Promise<SyncResult> {
	const { db } = ctx;
	const result: SyncResult = {
		connectionId,
		status: "ok",
		added: 0,
		modified: 0,
		removed: 0,
		error: null,
	};

	// The lock's expiry also identifies its holder: only one run can set any given value.
	const lock = new Date(ctx.now().getTime() + LOCK_MS).toISOString();
	const [[before], [connection]] = await db.batch([
		db
			.select({ lock: connections.syncLockedUntil })
			.from(connections)
			.where(eq(connections.id, connectionId)),
		db
			.update(connections)
			.set({ syncLockedUntil: lock })
			.where(
				and(
					eq(connections.id, connectionId),
					or(
						isNull(connections.syncLockedUntil),
						lt(connections.syncLockedUntil, ctx.now().toISOString()),
					),
				),
			)
			.returning(),
	]);
	if (!connection) {
		return { ...result, status: "skipped" };
	}

	const outcome: Partial<Connection> = { syncLockedUntil: null };
	try {
		if (before?.lock) {
			await applyRules(db);
		}
		result.status = await runSync(ctx, connection, lock, maxPages, result);
		outcome.status = "active";
		outcome.lastError = null;
		outcome.lastSyncedAt = ctx.now().toISOString();
	} catch (error) {
		const known = error instanceof ProviderError ? error : null;
		if (known?.kind === "not_ready") {
			result.status = "partial";
			outcome.status = "active";
			outcome.lastError = null;
		} else {
			result.status = "error";
			result.error = known?.message ?? "The sync failed unexpectedly. It will be retried.";
			outcome.lastError = result.error;
			if (known?.kind === "needs_reauth") {
				outcome.status = "needs_reauth";
			} else if (known?.kind !== "retryable") {
				outcome.status = "error";
			}
			if (!known) {
				outcome.syncLockedUntil = BROKEN_RUN;
			}
			// Codes and names only: messages from D1 can quote the data they failed on.
			console.error("sync failed", {
				connectionId,
				kind: known?.kind ?? "unexpected",
				code: known?.code ?? (error instanceof Error ? error.name : null),
			});
		}
	}
	await db.update(connections).set(outcome).where(holdsLock(connectionId, lock));
	return result;
}

/** Updates balances, then pages through transaction changes. Adds to the counts in `result`. */
async function runSync(
	ctx: SyncContext,
	connection: Connection,
	lock: string,
	maxPages: number,
	result: SyncResult,
): Promise<"ok" | "partial"> {
	const { db } = ctx;
	const provider = ctx.provider(connection.provider);
	const accessToken = await ctx.accessToken(connection);

	const { accounts, hasTransactions } = await provider.getAccounts(accessToken);
	const date = todayIn(ctx.timeZone, ctx.now());
	await runBatch(db, [
		upsertAccounts(db, connection.id, accounts),
		upsertSnapshots(
			db,
			accounts.flatMap(({ externalId, balanceCents }) =>
				balanceCents === null ? [] : [{ accountExternalId: externalId, date, balanceCents }],
			),
		),
		...zeroMissingAccounts(
			db,
			connection.id,
			accounts.map((account) => account.externalId),
			date,
		),
	]);
	if (!hasTransactions) {
		return "ok";
	}

	const { start, next } = parsePosition(connection.cursor);
	let cursor = next;
	for (let fetched = 0; fetched < maxPages; fetched++) {
		let page;
		try {
			page = await provider.syncTransactions(accessToken, cursor);
		} catch (error) {
			if (!(error instanceof ProviderError) || error.kind !== "cursor_reset") {
				throw error;
			}
			// Pages can be replayed, because every write is idempotent.
			cursor = start;
			await runBatch(db, [
				db.update(connections).set({ cursor: start }).where(holdsLock(connection.id, lock)),
				...(start === null ? [deleteUneditedPending(db, connection.id)] : []),
			]);
			Object.assign(result, { added: 0, modified: 0, removed: 0 });
			continue;
		}

		const nextPosition = page.hasMore
			? JSON.stringify({ start, next: page.nextCursor } satisfies Position)
			: page.nextCursor;
		// One transaction, so the cursor can never get ahead of the data or behind it.
		await runBatch(db, [
			db.update(connections).set({ cursor: nextPosition }).where(holdsLock(connection.id, lock)),
			...applyPage(db, connection.id, page),
		]);
		const changed = [...page.added, ...page.modified].map((row) => row.externalId);
		if (changed.length > 0) {
			await applyRules(db, { transactionExternalIds: changed });
		}

		result.added += page.added.length;
		result.modified += page.modified.length;
		result.removed += page.removedExternalIds.length;
		if (!page.hasMore) {
			return "ok";
		}
		cursor = page.nextCursor;
	}
	return "partial";
}

/** Syncs every connection in turn, longest-waiting first. One failure doesn't stop the others. */
export async function syncAll(ctx: SyncContext): Promise<Array<SyncResult>> {
	const rows = await ctx.db
		.select({ id: connections.id })
		.from(connections)
		.orderBy(asc(connections.lastSyncedAt));
	// Each connection makes one request for accounts plus one per page.
	const share = Math.floor(MAX_REQUESTS / Math.max(1, rows.length)) - 1;
	const maxPages = Math.max(1, Math.min(MAX_PAGES, share));

	const results: Array<SyncResult> = [];
	for (const { id } of rows) {
		try {
			results.push(await syncConnection(ctx, id, maxPages));
		} catch (error) {
			// Only the database can fail here; syncConnection handles everything else.
			console.error("sync aborted", {
				connectionId: id,
				name: error instanceof Error ? error.name : null,
			});
			results.push({
				connectionId: id,
				status: "error",
				added: 0,
				modified: 0,
				removed: 0,
				error: "The sync couldn't start. It will be retried.",
			});
		}
	}
	return results;
}
