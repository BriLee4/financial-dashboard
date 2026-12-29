import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { categoryRules, transactions } from "../db/schema.ts";

/**
 * Exact beats contains, then the newest rule wins; no match clears the category. Writes only the
 * rows that change, since D1 bills by rows written.
 */
function recompute(db: Db, inScope: SQL) {
	return db.run(sql`
		UPDATE ${transactions}
		SET rule_category_id = matched.category_id
		FROM (
			SELECT t.id, (
				SELECT r.category_id
				FROM ${categoryRules} r
				WHERE CASE r.match_type
					WHEN 'exact' THEN lower(t.merchant) = lower(r.pattern)
					ELSE instr(lower(t.merchant), lower(r.pattern)) > 0
				END
				ORDER BY r.match_type = 'exact' DESC, r.created_at DESC, r.rowid DESC
				LIMIT 1
			) AS category_id
			FROM ${transactions} t
			WHERE ${inScope}
		) AS matched
		WHERE matched.id = transactions.id
			AND transactions.rule_category_id IS NOT matched.category_id
	`);
}

/** Every transaction, as a statement that can share a `db.batch` with a rule change. */
export function applyAllRulesStatement(db: Db) {
	return recompute(db, sql`true`);
}

/** Recomputes `transactions.ruleCategoryId`, for all transactions or only those in `scope`. */
export async function applyRules(
	db: Db,
	scope?: { transactionExternalIds: Array<string> },
): Promise<void> {
	if (!scope) {
		await applyAllRulesStatement(db);
		return;
	}
	// One JSON parameter, because D1 allows only 100 bound parameters.
	const ids = JSON.stringify(scope.transactionExternalIds);
	await recompute(db, sql`t.external_id IN (SELECT value FROM json_each(${ids}))`);
}
