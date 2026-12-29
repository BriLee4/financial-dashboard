import { sql } from "drizzle-orm";
import type { Query } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { accounts, balanceSnapshots, transactionOverrides, transactions } from "../db/schema.ts";
import type { ProviderAccount, ProviderTransaction, TransactionPage } from "../providers/types.ts";

/**
 * Statements for syncing, to be run together with `runBatch`, which D1 executes as a transaction.
 *
 * Each takes its rows as a single JSON parameter. That gets around D1's limit of 100 parameters per
 * statement and keeps query building within the 10 ms of CPU that Workers Free allows.
 */
type Statement = ReturnType<Db["run"]>;

/**
 * `db.batch`, except that Drizzle can't batch raw SQL with parameters: it expects a prepared
 * statement that raw queries don't have. This prepares them itself.
 */
export async function runBatch(
	db: Db,
	statements: Array<Statement | { toSQL: () => Pick<Query, "sql" | "params"> }>,
): Promise<void> {
	await db.$client.batch(
		statements.map((statement) => {
			const { sql: text, params } = "toSQL" in statement ? statement.toSQL() : statement.getQuery();
			return db.$client.prepare(text).bind(...params);
		}),
	);
}

/** 128 random bits, generated in SQL to spare the Worker's CPU. */
const NEW_ID = sql.raw("lower(hex(randomblob(16)))");

/** Marks a removed transaction whose user edits are still waiting for the posted version. */
const REMOVED_PREFIX = "removed:";

export function upsertAccounts(
	db: Db,
	connectionId: string,
	rows: Array<ProviderAccount>,
): Statement {
	return db.run(sql`
		INSERT INTO ${accounts} (
			id, connection_id, external_id, name, mask, type, subtype, currency,
			balance_cents, available_cents
		)
		SELECT
			${NEW_ID}, ${connectionId}, value ->> 'externalId', value ->> 'name', value ->> 'mask',
			value ->> 'type', value ->> 'subtype', value ->> 'currency',
			coalesce(
				value ->> 'balanceCents',
				(SELECT a.balance_cents FROM ${accounts} a WHERE a.external_id = value ->> 'externalId'),
				0
			),
			value ->> 'availableCents'
		FROM json_each(${JSON.stringify(rows)})
		WHERE true
		ON CONFLICT (external_id) DO UPDATE SET
			name = excluded.name, mask = excluded.mask, type = excluded.type,
			subtype = excluded.subtype, currency = excluded.currency,
			balance_cents = excluded.balance_cents, available_cents = excluded.available_cents
	`);
}

/**
 * Zeroes accounts the provider no longer lists, such as closed ones, so they leave net worth. They
 * aren't deleted, because that would take their transactions and the user's edits along.
 */
export function zeroMissingAccounts(
	db: Db,
	connectionId: string,
	listedExternalIds: Array<string>,
	date: string,
): Array<Statement> {
	// An empty list is more likely a hiccup than every account closing at once.
	if (listedExternalIds.length === 0) {
		return [];
	}
	const missing = sql`connection_id = ${connectionId} AND balance_cents <> 0
		AND external_id NOT IN (SELECT value FROM json_each(${JSON.stringify(listedExternalIds)}))`;
	return [
		db.run(sql`
			INSERT INTO ${balanceSnapshots} (account_id, date, balance_cents)
			SELECT id, ${date}, 0 FROM ${accounts} WHERE ${missing}
			ON CONFLICT (account_id, date) DO UPDATE SET balance_cents = 0
		`),
		db.run(sql`UPDATE ${accounts} SET balance_cents = 0, available_cents = NULL WHERE ${missing}`),
	];
}

/** For starting an import over: holds that were dropped meanwhile would never be mentioned again. */
export function deleteUneditedPending(db: Db, connectionId: string): Statement {
	return db.run(sql`
		DELETE FROM ${transactions}
		WHERE pending
			AND account_id IN (SELECT id FROM ${accounts} WHERE connection_id = ${connectionId})
			AND id NOT IN (SELECT transaction_id FROM ${transactionOverrides})
	`);
}

export interface Snapshot {
	accountExternalId: string;
	date: string;
	balanceCents: number;
}

export function upsertSnapshots(db: Db, rows: Array<Snapshot>): Statement {
	return db.run(sql`
		INSERT INTO ${balanceSnapshots} (account_id, date, balance_cents)
		SELECT a.id, r.value ->> 'date', r.value ->> 'balanceCents'
		FROM json_each(${JSON.stringify(rows)}) r
		JOIN ${accounts} a ON a.external_id = r.value ->> 'accountExternalId'
		WHERE true
		ON CONFLICT (account_id, date) DO UPDATE SET balance_cents = excluded.balance_cents
	`);
}

/**
 * Keeps our ID when a transaction already exists, so its override stays attached. A transaction for
 * an account we don't have gets a null account and fails the batch: better a visible error and a
 * retry than advancing the cursor past a transaction we dropped.
 */
export function upsertTransactions(
	db: Db,
	connectionId: string,
	rows: Array<ProviderTransaction>,
): Statement {
	return db.run(sql`
		INSERT INTO ${transactions} (
			id, account_id, external_id, date, amount_cents, currency, merchant, description,
			pending, provider_category_id
		)
		SELECT
			${NEW_ID},
			(
				SELECT a.id FROM ${accounts} a
				WHERE a.external_id = r.value ->> 'accountExternalId' AND a.connection_id = ${connectionId}
			),
			r.value ->> 'externalId', r.value ->> 'date', r.value ->> 'amountCents',
			r.value ->> 'currency', r.value ->> 'merchant', r.value ->> 'description',
			r.value ->> 'pending', r.value ->> 'categoryId'
		FROM json_each(${JSON.stringify(rows)}) r
		WHERE true
		ON CONFLICT (external_id) DO UPDATE SET
			account_id = excluded.account_id, date = excluded.date,
			amount_cents = excluded.amount_cents, currency = excluded.currency,
			merchant = excluded.merchant, description = excluded.description,
			pending = excluded.pending, provider_category_id = excluded.provider_category_id
	`);
}

function deleteTransactions(db: Db, externalIds: Array<string>): Statement {
	return db.run(sql`
		DELETE FROM ${transactions}
		WHERE external_id IN (SELECT value FROM json_each(${JSON.stringify(externalIds)}))
	`);
}

/**
 * Everything a page changes, in order. The user's edits must follow a pending transaction to the
 * posted one that replaces it, and a removal can arrive pages before its replacement. So a removed
 * pending transaction that has edits is first set aside, at zero so it counts for nothing, and only
 * deleted once a replacement has taken over the edits or the update is complete.
 */
export function applyPage(db: Db, connectionId: string, page: TransactionPage): Array<Statement> {
	const rows = [...page.added, ...page.modified];
	const statements: Array<Statement> = [];
	if (rows.length > 0) {
		statements.push(upsertTransactions(db, connectionId, rows));
	}

	const replacements = rows.flatMap((row) =>
		row.replacesExternalId
			? [row.replacesExternalId, REMOVED_PREFIX + row.replacesExternalId].map((pending) => ({
					pending,
					posted: row.externalId,
				}))
			: [],
	);
	if (replacements.length > 0) {
		statements.push(
			db.run(sql`
				INSERT INTO ${transactionOverrides} (transaction_id, category_id, note, excluded)
				SELECT posted.id, o.category_id, o.note, o.excluded
				FROM json_each(${JSON.stringify(replacements)}) r
				JOIN ${transactions} posted ON posted.external_id = r.value ->> 'posted'
				JOIN ${transactions} pending ON pending.external_id = r.value ->> 'pending'
				JOIN ${transactionOverrides} o ON o.transaction_id = pending.id
				WHERE true
				ON CONFLICT (transaction_id) DO NOTHING
			`),
			deleteTransactions(
				db,
				replacements.map((replacement) => replacement.pending),
			),
		);
	}

	if (page.removedExternalIds.length > 0) {
		statements.push(
			db.run(sql`
				UPDATE OR IGNORE ${transactions}
				SET external_id = ${REMOVED_PREFIX} || external_id, amount_cents = 0
				WHERE external_id IN (SELECT value FROM json_each(${JSON.stringify(page.removedExternalIds)}))
					AND pending
					AND id IN (SELECT transaction_id FROM ${transactionOverrides})
			`),
			deleteTransactions(db, page.removedExternalIds),
		);
	}
	if (!page.hasMore) {
		statements.push(
			db.run(sql`
				DELETE FROM ${transactions}
				WHERE account_id IN (SELECT id FROM ${accounts} WHERE connection_id = ${connectionId})
					AND substr(external_id, 1, ${REMOVED_PREFIX.length}) = ${REMOVED_PREFIX}
			`),
		);
	}
	return statements;
}
