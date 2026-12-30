import { and, between, desc, eq, gte, lt, lte, max, ne, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { isoMonth, netWorthRange } from "../../shared/contract.ts";
import type {
	CashFlowDto,
	MetaDto,
	NetWorthDto,
	NetWorthRange,
	RecurringDto,
	SpendingDto,
	SummaryDto,
} from "../../shared/contract.ts";
import { addDays, addMonths, shiftMonths, todayIn } from "../dates.ts";
import { createDb } from "../db/client.ts";
import type { Db } from "../db/client.ts";
import {
	accounts,
	balanceSnapshots as snapshots,
	categories,
	connections,
	transactionOverrides as overrides,
	transactions,
} from "../db/schema.ts";
import { effectiveCategoryId, isCountable } from "../domain/effective.ts";
import { balanceChanges, netWorthSeries } from "../domain/net-worth.ts";
import { comparisonWindows, monthRange } from "../domain/periods.ts";
import type { DateRange } from "../domain/periods.ts";
import { detectRecurring } from "../domain/recurring.ts";
import type { HonoEnv } from "../env.ts";
import { validate } from "./validate.ts";

const monthQuery = z.object({ month: isoMonth.optional() });
const cashFlowQuery = z.object({ months: z.coerce.number().int().min(1).max(60).default(12) });
const netWorthQuery = z.object({ range: netWorthRange.default("90d") });

const RANGE_DAYS: Record<Exclude<NetWorthRange, "all">, number> = {
	"30d": 30,
	"90d": 90,
	"1y": 365,
};

export const reportRoutes = new Hono<HonoEnv>();

reportRoutes.get("/meta", async (c) => {
	const [row] = await createDb(c.env.DB)
		.select({ lastSyncedAt: max(connections.lastSyncedAt) })
		.from(connections);
	return c.json<MetaDto>({
		mode: c.env.APP_MODE,
		readOnly: c.env.APP_MODE === "demo",
		userEmail: c.get("userEmail"),
		today: todayIn(c.env.APP_TIMEZONE),
		lastSyncedAt: row?.lastSyncedAt ?? null,
	});
});

reportRoutes.get("/summary", validate("query", monthQuery), async (c) => {
	const db = createDb(c.env.DB);
	const today = todayIn(c.env.APP_TIMEZONE);
	const month = c.req.valid("query").month ?? today.slice(0, 7);
	const { current, previous } = comparisonWindows(month, today);

	const [months, [balances]] = await db.batch([
		totalsByMonth(db, [current, previous]),
		balanceTotals(db),
	]);
	const { assetsCents = 0, liabilitiesCents = 0 } = balances ?? {};
	return c.json<SummaryDto>({
		current: monthTotals(months, month),
		previous: monthTotals(months, addMonths(month, -1)),
		netWorthCents: assetsCents + liabilitiesCents,
		assetsCents,
		liabilitiesCents,
	});
});

reportRoutes.get("/spending", validate("query", monthQuery), async (c) => {
	const today = todayIn(c.env.APP_TIMEZONE);
	const month = c.req.valid("query").month ?? today.slice(0, 7);
	const { current, previous } = comparisonWindows(month, today);

	const isCurrent = inRange(current);
	const amountCents = sql<number>`-sum(iif(${isCurrent}, ${transactions.amountCents}, 0))`;
	const rows = await createDb(c.env.DB)
		.select({
			categoryId: categories.id,
			amountCents,
			previousCents: sql<number>`-sum(iif(${isCurrent}, 0, ${transactions.amountCents}))`,
			transactionCount: sql<number>`sum(${isCurrent})`,
		})
		.from(transactions)
		.leftJoin(overrides, eq(overrides.transactionId, transactions.id))
		.innerJoin(categories, eq(categories.id, effectiveCategoryId))
		.where(and(isCountable, eq(categories.kind, "expense"), or(isCurrent, inRange(previous))))
		.groupBy(categories.id)
		.orderBy(desc(amountCents), categories.sortOrder);

	return c.json<SpendingDto>({
		month,
		totalCents: rows.reduce((total, row) => total + row.amountCents, 0),
		categories: rows,
	});
});

reportRoutes.get("/cash-flow", validate("query", cashFlowQuery), async (c) => {
	const { months } = c.req.valid("query");
	const thisMonth = todayIn(c.env.APP_TIMEZONE).slice(0, 7);
	const firstMonth = addMonths(thisMonth, 1 - months);

	const rows = await totalsByMonth(createDb(c.env.DB), [
		{ from: monthRange(firstMonth).from, to: monthRange(thisMonth).to },
	]);
	return c.json<CashFlowDto>(
		Array.from({ length: months }, (_, i) => monthTotals(rows, addMonths(firstMonth, i))),
	);
});

reportRoutes.get("/net-worth", validate("query", netWorthQuery), async (c) => {
	const db = createDb(c.env.DB);
	const { range } = c.req.valid("query");
	const today = todayIn(c.env.APP_TIMEZONE);
	const start = range === "all" ? "" : addDays(today, -RANGE_DAYS[range]);

	const [rows, [live]] = await db.batch([balanceHistories(db, start, today), balanceTotals(db)]);
	const histories = rows.map((row) => row.history.split(",").map(Number));
	const changes = balanceChanges(histories, start);
	return c.json<NetWorthDto>(live?.accountCount ? netWorthSeries(changes, live, today) : []);
});

reportRoutes.get("/recurring", async (c) => {
	const today = todayIn(c.env.APP_TIMEZONE);
	const candidates = await createDb(c.env.DB)
		.select({
			date: transactions.date,
			merchant: transactions.merchant,
			amountCents: transactions.amountCents,
			categoryId: categories.id,
		})
		.from(transactions)
		.leftJoin(overrides, eq(overrides.transactionId, transactions.id))
		.innerJoin(categories, eq(categories.id, effectiveCategoryId))
		.where(
			and(
				isCountable,
				ne(categories.kind, "transfer"),
				// Money back in a spending category is a refund, not income.
				or(eq(categories.kind, "income"), lt(transactions.amountCents, 0)),
				gte(transactions.date, shiftMonths(today, -14)),
			),
		)
		.orderBy(transactions.date);
	return c.json<RecurringDto>(detectRecurring(candidates, today));
});

function inRange({ from, to }: DateRange) {
	return between(transactions.date, from, to);
}

/** Income and spending per calendar month. Months without activity have no row. */
function totalsByMonth(db: Db, ranges: Array<DateRange>) {
	const month = sql<string>`substr(${transactions.date}, 1, 7)`;
	return db
		.select({
			month,
			incomeCents: sql<number>`sum(iif(${categories.kind} = 'income', ${transactions.amountCents}, 0))`,
			spendingCents: sql<number>`-sum(iif(${categories.kind} = 'expense', ${transactions.amountCents}, 0))`,
		})
		.from(transactions)
		.leftJoin(overrides, eq(overrides.transactionId, transactions.id))
		.innerJoin(categories, eq(categories.id, effectiveCategoryId))
		.where(and(isCountable, or(...ranges.map(inRange))))
		.groupBy(month);
}

function monthTotals(rows: Awaited<ReturnType<typeof totalsByMonth>>, month: string) {
	const { incomeCents = 0, spendingCents = 0 } = rows.find((row) => row.month === month) ?? {};
	return { month, incomeCents, spendingCents, netCents: incomeCents - spendingCents };
}

/** Split by sign, so an overdrawn checking account counts as a liability. */
function balanceTotals(db: Db) {
	return db
		.select({
			accountCount: sql<number>`count(*)`,
			assetsCents: sql<number>`coalesce(sum(max(${accounts.balanceCents}, 0)), 0)`,
			liabilitiesCents: sql<number>`coalesce(sum(min(${accounts.balanceCents}, 0)), 0)`,
		})
		.from(accounts)
		.where(eq(accounts.currency, "USD"));
}

/**
 * Each USD account's balances before `today`, starting with the last one up to `start`. Packed into
 * one row per account and totalled in balanceChanges, because D1 bills by rows read and the window
 * function that totals them in SQL reads each snapshot seven times.
 */
function balanceHistories(db: Db, start: string, today: string) {
	const opening = db
		.select({ date: max(snapshots.date) })
		.from(snapshots)
		.where(and(eq(snapshots.accountId, accounts.id), lte(snapshots.date, start)));
	const day = sql`(unixepoch(${snapshots.date}) / 86400)`;
	return db
		.select({
			history: sql<string>`group_concat(${day} || ',' || ${snapshots.balanceCents})`,
		})
		.from(accounts)
		.innerJoin(snapshots, eq(snapshots.accountId, accounts.id))
		.where(
			and(
				eq(accounts.currency, "USD"),
				gte(snapshots.date, sql`coalesce(${opening}, ${start})`),
				lt(snapshots.date, today),
			),
		)
		.groupBy(accounts.id);
}
