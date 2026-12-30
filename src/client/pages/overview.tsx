import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { lazy, useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { netWorthRange } from "../../shared/contract.ts";
import type { NetWorthDto, NetWorthRange } from "../../shared/contract.ts";
import {
	accountsQuery,
	budgetsQuery,
	cashFlowQuery,
	netWorthQuery,
	recurringQuery,
	spendingQuery,
	summaryQuery,
	transactionsQuery,
} from "../api/queries.ts";
import { CategoryBars } from "../components/category-bars.tsx";
import { ChartArea, DataTable, useTableToggle } from "../components/chart-panel.tsx";
import { useMeta } from "../components/meta.tsx";
import { Amount, Comparison, Figure } from "../components/money.tsx";
import { TransactionRows } from "../components/transaction-list.tsx";
import {
	Badge,
	EmptyState,
	PageHeader,
	Panel,
	QueryView,
	Segmented,
	Skeleton,
	SkeletonRows,
} from "../components/ui.tsx";
import { accountLabel, groupAccounts } from "../lib/accounts.ts";
import type { AccountGroup } from "../lib/accounts.ts";
import { isOverBudget, splitByBudget } from "../lib/budgets.ts";
import {
	daysBetween,
	formatDate,
	formatDaysAway,
	formatMoney,
	formatPercentChange,
	previousPeriodLabel,
} from "../lib/format.ts";
import { comparisonStart } from "../lib/net-worth.ts";

const NetWorthChart = lazy(() => import("../charts/net-worth-chart.tsx"));
const CashFlowChart = lazy(() => import("../charts/cash-flow-chart.tsx"));

const RANGE_OPTIONS = [
	{ value: "30d", label: "30D", name: "Last 30 days" },
	{ value: "90d", label: "90D", name: "Last 90 days" },
	{ value: "1y", label: "1Y", name: "Last year" },
	{ value: "all", label: "All", name: "All history" },
] as const satisfies ReadonlyArray<{ value: NetWorthRange; label: string; name: string }>;

const UPCOMING_DAYS = 30;
const UPCOMING_SHOWN = 8;
const CATEGORIES_SHOWN = 7;
const RECENT_SHOWN = 8;

function MoreLink({ to, children }: { to: string; children: ReactNode }) {
	return (
		<Link
			to={to}
			className="relative text-xs font-medium text-accent-ink hover:underline pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5"
		>
			{children}
		</Link>
	);
}

function NetWorthChange({ series }: { series: NetWorthDto }) {
	const { data: accounts } = useQuery(accountsQuery);
	const last = series.at(-1);
	if (!accounts || !last) {
		return <p>{"\u00a0"}</p>;
	}
	const start = comparisonStart(series, accounts);
	if (!start) {
		return <p className="text-ink-2">The trend starts once there are two days of balances.</p>;
	}
	const { from, added } = start;
	if (!from) {
		return <p className="text-ink-2">No comparison yet, because {added} just added.</p>;
	}
	const change = last.netWorthCents - from.netWorthCents;
	const percent = formatPercentChange(from.netWorthCents, last.netWorthCents);
	return (
		<p className="text-ink-2">
			<span className={change < 0 ? "font-medium text-bad" : "font-medium text-good"}>
				{change < 0 ? "Down" : "Up"} {formatMoney(change, { whole: true, sign: "never" })}
				{percent && ` (${percent})`}
			</span>{" "}
			since {formatDate(from.date, added ? "short" : "medium")}
			{added && `, when ${added} added`}
		</p>
	);
}

/** Month ends plus the latest day: enough to read the trend without hundreds of rows. */
function netWorthTableRows(series: NetWorthDto) {
	const daily = series.length <= 31;
	return series
		.filter((point, index) => {
			const next = series[index + 1];
			return daily || !next || next.date.slice(0, 7) !== point.date.slice(0, 7);
		})
		.toReversed()
		.map((point) => ({
			key: point.date,
			cells: [
				formatDate(point.date, "medium"),
				formatMoney(point.assetsCents),
				formatMoney(point.liabilitiesCents),
				formatMoney(point.netWorthCents),
			],
		}));
}

const RANGE_KEY = "net-worth-range";

/** The range picked last, on this device. */
function readRange(): NetWorthRange {
	try {
		return netWorthRange.catch("90d").parse(localStorage.getItem(RANGE_KEY));
	} catch {
		return "90d";
	}
}

function storeRange(range: NetWorthRange) {
	try {
		localStorage.setItem(RANGE_KEY, range);
	} catch {
		// The choice still applies until the page is left.
	}
}

function NetWorthPanel() {
	const [range, setRange] = useState(readRange);
	const query = useQuery(netWorthQuery(range));
	const { showTable, toggle } = useTableToggle("net worth");

	return (
		<Panel
			title="Net worth"
			className="lg:col-span-2"
			actions={
				<div className="flex items-center gap-2">
					<Segmented<NetWorthRange>
						label="Net worth range"
						options={RANGE_OPTIONS}
						value={range}
						onChange={(value) => {
							const next = netWorthRange.parse(value);
							setRange(next);
							storeRange(next);
						}}
					/>
					{toggle}
				</div>
			}
		>
			<QueryView
				query={query}
				previous="dimmed"
				skeleton={
					<div className="flex flex-col gap-3">
						<Skeleton className="h-12 w-56" />
						<Skeleton className="h-5 w-40" />
						<Skeleton className="h-56 w-full" />
						<Skeleton className="h-8 w-64" />
					</div>
				}
				empty={(series) =>
					series.length === 0 && (
						<>
							<Link to="/accounts" className="font-medium text-accent-ink hover:underline">
								Connect an account
							</Link>{" "}
							to start tracking net worth.
						</>
					)
				}
			>
				{(series) => (
					<div className="flex flex-col gap-3">
						<div>
							<Figure
								cents={series.at(-1)?.netWorthCents ?? 0}
								className="block text-4xl leading-tight sm:text-5xl sm:leading-tight"
							/>
							<NetWorthChange series={series} />
						</div>
						{showTable ? (
							<DataTable
								className="h-56"
								caption={series.length <= 31 ? "Net worth by day" : "Net worth at each month's end"}
								columns={["Date", "Assets", "Debts", "Net worth"]}
								rows={netWorthTableRows(series)}
							/>
						) : (
							<ChartArea
								className="h-56"
								label="Net worth over time. The table view has the same figures."
							>
								<NetWorthChart data={series} />
							</ChartArea>
						)}
						<dl className="flex flex-wrap gap-x-8 gap-y-1 border-t border-line pt-3">
							<div className="flex gap-2">
								<dt className="text-ink-2">Assets</dt>
								<dd className="font-medium tabular-nums">
									{formatMoney(series.at(-1)?.assetsCents ?? 0)}
								</dd>
							</div>
							<div className="flex gap-2">
								<dt className="text-ink-2">Debts</dt>
								<dd className="font-medium tabular-nums">
									{formatMoney(series.at(-1)?.liabilitiesCents ?? 0)}
								</dd>
							</div>
						</dl>
					</div>
				)}
			</QueryView>
		</Panel>
	);
}

function MonthPanel() {
	const { today } = useMeta();
	const month = today.slice(0, 7);
	const summary = useQuery(summaryQuery(month));
	const label = previousPeriodLabel(month, today);

	return (
		<Panel title={`${formatDate(month, "monthLong")} so far`}>
			<QueryView
				query={summary}
				skeleton={<SkeletonRows rows={5} />}
				empty={({ current, previous }) =>
					[current, previous].every((row) => row.incomeCents === 0 && row.spendingCents === 0) &&
					"No income or spending yet."
				}
			>
				{({ current, previous }) => (
					<dl className="flex flex-col divide-y divide-line">
						<div className="pb-4">
							<dt className="text-ink-2">Income</dt>
							<dd>
								<Figure cents={current.incomeCents} className="block text-2xl" />
								<Comparison
									current={current.incomeCents}
									previous={previous.incomeCents}
									label={label}
									goodWhen="up"
								/>
							</dd>
						</div>
						<div className="py-4">
							<dt className="text-ink-2">Spending</dt>
							<dd>
								<Figure cents={current.spendingCents} className="block text-2xl" />
								<Comparison
									current={current.spendingCents}
									previous={previous.spendingCents}
									label={label}
									goodWhen="down"
								/>
							</dd>
						</div>
						<div className="pt-4">
							<dt className="text-ink-2">Net</dt>
							<dd>
								<Figure cents={current.netCents} sign="always" className="block text-2xl" />
								<Comparison
									current={current.netCents}
									previous={previous.netCents}
									label={label}
									goodWhen="up"
								/>
							</dd>
						</div>
					</dl>
				)}
			</QueryView>
		</Panel>
	);
}

const monthHref = (month: string) => `/spending?month=${month}`;

function CashFlowPanel() {
	const { today } = useMeta();
	const navigate = useNavigate();
	const query = useQuery(cashFlowQuery(12));
	const { showTable, toggle } = useTableToggle("cash flow");

	return (
		<Panel
			title="Cash flow"
			description="Last 12 months"
			className="lg:col-span-2"
			actions={
				<div className="flex items-center gap-3">
					<ul
						aria-label="Legend"
						hidden={showTable}
						className="flex gap-3 text-xs text-ink-2 [&[hidden]]:hidden"
					>
						<li className="flex items-center gap-1.5">
							<span aria-hidden className="size-2.5 rounded-sm bg-income" />
							Income
						</li>
						<li className="flex items-center gap-1.5">
							<span aria-hidden className="size-2.5 rounded-sm bg-spending" />
							Spending
						</li>
					</ul>
					{toggle}
				</div>
			}
		>
			<QueryView
				query={query}
				skeleton={<Skeleton className="h-72 w-full lg:h-80" />}
				empty={(months) =>
					months.every((month) => month.incomeCents === 0 && month.spendingCents === 0) &&
					"No income or spending yet."
				}
			>
				{(months) =>
					showTable ? (
						<DataTable
							className="h-72 lg:h-80"
							caption="Income, spending and net by month"
							columns={["Month", "Income", "Spending", "Net"]}
							rows={months.toReversed().map((month) => ({
								key: month.month,
								cells: [
									<Link
										key="month"
										to={monthHref(month.month)}
										className="text-accent-ink hover:underline"
									>
										{formatDate(month.month, "monthYear")}
									</Link>,
									formatMoney(month.incomeCents),
									formatMoney(month.spendingCents),
									formatMoney(month.netCents, { sign: "always" }),
								],
							}))}
						/>
					) : (
						<ChartArea
							className="h-72 lg:h-80"
							label="Income and spending by month. Arrow keys move between months and Enter opens one. The table view has the same figures."
						>
							<CashFlowChart
								data={months}
								currentMonth={today.slice(0, 7)}
								onOpen={(month) => void navigate(monthHref(month))}
							/>
						</ChartArea>
					)
				}
			</QueryView>
		</Panel>
	);
}

function SpendingPanel() {
	const { today } = useMeta();
	const month = today.slice(0, 7);
	const query = useQuery(spendingQuery(month));
	const { data: budgets = [] } = useQuery(budgetsQuery);
	const { budgeted } = splitByBudget(query.data?.categories ?? [], budgets);
	const over = budgeted.filter(isOverBudget).length;
	return (
		<Panel
			flush
			title="Spending by category"
			description={`${formatDate(month, "monthLong")} so far${over > 0 ? `, ${over} over budget` : ""}`}
			actions={<MoreLink to="/spending">All categories</MoreLink>}
		>
			<QueryView
				query={query}
				skeleton={<SkeletonRows rows={CATEGORIES_SHOWN} className="px-4" />}
				empty={({ categories }) =>
					categories.every((row) => row.amountCents <= 0) && "No spending yet this month."
				}
			>
				{({ categories }) => (
					<CategoryBars
						rows={categories.filter((row) => row.amountCents > 0).slice(0, CATEGORIES_SHOWN)}
						linkTo={(id) => `/spending?category=${encodeURIComponent(id)}`}
					/>
				)}
			</QueryView>
		</Panel>
	);
}

function UpcomingPanel() {
	const { today } = useMeta();
	const query = useQuery(recurringQuery);
	return (
		<Panel
			flush
			title="Upcoming bills"
			description={`Next ${UPCOMING_DAYS} days, based on the last payment`}
			actions={<MoreLink to="/recurring">All recurring</MoreLink>}
		>
			<QueryView query={query} skeleton={<SkeletonRows rows={UPCOMING_SHOWN} className="px-4" />}>
				{(items) => {
					const upcoming = items.filter(
						(item) => item.lastCents < 0 && daysBetween(today, item.nextDate) <= UPCOMING_DAYS,
					);
					if (upcoming.length === 0) {
						return <EmptyState>No bills expected in the next {UPCOMING_DAYS} days.</EmptyState>;
					}
					return (
						<ul className="divide-y divide-line">
							{upcoming.slice(0, UPCOMING_SHOWN).map((item) => (
								<li key={item.id} className="flex items-center justify-between gap-3 px-4 py-2">
									<div className="min-w-0">
										<p className="flex items-center gap-2 font-medium">
											<Link
												to={`/transactions?search=${encodeURIComponent(item.merchant)}`}
												className="truncate hover:underline"
											>
												{item.merchant}
											</Link>
											{item.status === "missed" && <Badge tone="bad">Overdue</Badge>}
										</p>
										<p className="text-xs text-ink-2">
											{formatDate(item.nextDate, "short")}, {formatDaysAway(item.nextDate, today)}
										</p>
									</div>
									<Amount cents={item.lastCents} />
								</li>
							))}
						</ul>
					);
				}}
			</QueryView>
		</Panel>
	);
}

function RecentPanel() {
	const { today } = useMeta();
	const query = useInfiniteQuery(transactionsQuery({}, RECENT_SHOWN));
	return (
		<Panel
			flush
			title="Recent transactions"
			className="lg:col-span-2"
			actions={<MoreLink to="/transactions">All transactions</MoreLink>}
		>
			<QueryView
				query={query}
				skeleton={<SkeletonRows rows={RECENT_SHOWN} className="px-4" />}
				empty={(data) =>
					!data.pages[0]?.items.length &&
					"No transactions yet. They appear after an account's first sync."
				}
			>
				{(data) => (
					<TransactionRows items={data.pages[0]?.items ?? []} today={today}>
						{(renderRow) => (
							<ul className="divide-y divide-line">{data.pages[0]?.items.map(renderRow)}</ul>
						)}
					</TransactionRows>
				)}
			</QueryView>
		</Panel>
	);
}

function AccountColumn({ title, groups }: { title: string; groups: Array<AccountGroup> }) {
	return (
		<div className="min-w-0 px-4 py-2">
			<h3 className="flex justify-between gap-3 border-b border-line-strong pb-1.5 font-semibold">
				{title}
				<span className="tabular-nums">
					{formatMoney(groups.reduce((sum, group) => sum + group.totalCents, 0))}
				</span>
			</h3>
			{groups.length === 0 && <p className="py-3 text-ink-2">None</p>}
			{groups.map((group) => (
				<section key={group.type} className="pt-3">
					<h4 className="flex justify-between gap-3 text-xs font-medium text-ink-2">
						{group.label}
						{group.accounts.length > 1 && (
							<span className="tabular-nums">{formatMoney(group.totalCents)}</span>
						)}
					</h4>
					<ul>
						{group.accounts.map((account) => (
							<li key={account.id} className="flex items-baseline justify-between gap-3 py-1">
								<Link
									to={`/transactions?account=${encodeURIComponent(account.id)}`}
									className="min-w-0 truncate hover:underline"
								>
									{accountLabel(account)}{" "}
									<span className="text-xs text-ink-2">{account.institutionName}</span>
								</Link>
								<span className="font-medium whitespace-nowrap tabular-nums">
									{formatMoney(account.balanceCents, { currency: account.currency })}
								</span>
							</li>
						))}
					</ul>
				</section>
			))}
		</div>
	);
}

function AccountsPanel() {
	const query = useQuery(accountsQuery);
	return (
		<Panel
			flush
			title="Accounts"
			className="lg:col-span-3"
			actions={<MoreLink to="/accounts">Accounts and connections</MoreLink>}
		>
			<QueryView
				query={query}
				skeleton={<SkeletonRows rows={6} className="px-4" />}
				empty={(accounts) =>
					accounts.length === 0 && (
						<>
							No accounts yet. <MoreLink to="/accounts">Connect one</MoreLink>
						</>
					)
				}
			>
				{(accounts) => {
					const { assets, debts } = groupAccounts(accounts);
					return (
						<div className="grid gap-x-4 gap-y-3 pb-2 md:grid-cols-2">
							<AccountColumn title="Assets" groups={assets} />
							<AccountColumn title="Debts" groups={debts} />
						</div>
					);
				}}
			</QueryView>
		</Panel>
	);
}

export function Component() {
	return (
		<div className="flex flex-col gap-4">
			<PageHeader title="Overview" />
			<div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-3">
				<NetWorthPanel />
				<MonthPanel />
				<CashFlowPanel />
				<SpendingPanel />
				<RecentPanel />
				<UpcomingPanel />
				<AccountsPanel />
			</div>
		</div>
	);
}
