import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { isoMonth } from "../../shared/contract.ts";
import type { CashFlowDto } from "../../shared/contract.ts";
import { cashFlowQuery, spendingQuery, summaryQuery } from "../api/queries.ts";
import { CategoryBars } from "../components/category-bars.tsx";
import { useCategories } from "../components/category-select.tsx";
import { useMeta } from "../components/meta.tsx";
import { Comparison, Figure } from "../components/money.tsx";
import { TransactionList } from "../components/transaction-list.tsx";
import {
	IconButton,
	PageHeader,
	Panel,
	QueryView,
	Skeleton,
	SkeletonRows,
} from "../components/ui.tsx";
import { cx } from "../lib/cx.ts";
import { addMonths, formatDate, formatMoney, previousPeriodLabel } from "../lib/format.ts";

/** Twelve months of spending that double as a month picker; the selected month is emphasised. */
function MonthBars({
	months,
	selected,
	onSelect,
}: {
	months: CashFlowDto;
	selected: string;
	onSelect: (month: string) => void;
}) {
	const largest = Math.max(1, ...months.map((month) => month.spendingCents));
	return (
		<ul aria-label="Spending by month" className="@container flex h-28 items-stretch">
			{months.map(({ month, spendingCents }) => {
				const active = month === selected;
				const shortName = formatDate(month, "month");
				const description = `${formatDate(month, "monthYear")}: ${formatMoney(spendingCents)}`;
				return (
					<li key={month} className="min-w-0 flex-1">
						<button
							type="button"
							title={description}
							aria-label={description}
							aria-pressed={active}
							onClick={() => onSelect(month)}
							className="group flex size-full flex-col items-center gap-1 rounded pt-1 hover:bg-hover"
						>
							<span className="flex w-full max-w-6 flex-1 items-end px-0.5">
								<span
									className={cx(
										"min-h-0.5 w-full rounded-t",
										active ? "bg-accent" : "bg-line-strong group-hover:bg-ink-2",
									)}
									style={{ height: `${Math.max(0, (spendingCents / largest) * 100)}%` }}
								/>
							</span>
							<span
								aria-hidden
								className={cx(
									"text-[0.6875rem] leading-4",
									active ? "font-semibold text-ink" : "text-ink-2",
								)}
							>
								<span className="@min-[19rem]:hidden">{shortName.slice(0, 1)}</span>
								<span className="hidden @min-[19rem]:inline">{shortName}</span>
							</span>
						</button>
					</li>
				);
			})}
		</ul>
	);
}

function TotalPanel({ month, onSelect }: { month: string; onSelect: (month: string) => void }) {
	const { today } = useMeta();
	const summary = useQuery(summaryQuery(month));
	const cashFlow = useQuery(cashFlowQuery(12));
	const inProgress = month === today.slice(0, 7);

	return (
		<Panel title={inProgress ? "Total so far" : "Total"}>
			<QueryView query={summary} skeleton={<Skeleton className="h-14 w-48" />}>
				{({ current, previous }) => (
					<div className="flex flex-col">
						<Figure cents={current.spendingCents} className="text-3xl leading-tight" />
						<Comparison
							current={current.spendingCents}
							previous={previous.spendingCents}
							label={previousPeriodLabel(month, today)}
							goodWhen="down"
						/>
					</div>
				)}
			</QueryView>
			<div className="mt-4">
				<QueryView query={cashFlow} skeleton={<Skeleton className="h-28 w-full" />}>
					{(months) => <MonthBars months={months} selected={month} onSelect={onSelect} />}
				</QueryView>
			</div>
		</Panel>
	);
}

export function Component() {
	const { today } = useMeta();
	const { nameOf } = useCategories();
	const [params, setParams] = useSearchParams();

	const thisMonth = today.slice(0, 7);
	const requested = isoMonth.safeParse(params.get("month"));
	const month = requested.success && requested.data <= thisMonth ? requested.data : thisMonth;
	const category = params.get("category") ?? "";
	const query = useQuery(spendingQuery(month));

	const search = (next: { month: string; category?: string }) => {
		const result = new URLSearchParams();
		if (next.month !== thisMonth) {
			result.set("month", next.month);
		}
		if (next.category) {
			result.set("category", next.category);
		}
		return result;
	};
	const href = (categoryId?: string) =>
		`/spending?${search({ month, category: categoryId }).toString()}`;
	const selectMonth = (next: string) =>
		setParams(search({ month: next, category }), { replace: true, preventScrollReset: true });

	return (
		<div className="flex flex-col gap-4">
			<PageHeader title="Spending">
				<div className="flex items-center gap-1">
					<IconButton label="Previous month" onClick={() => selectMonth(addMonths(month, -1))}>
						<ChevronLeft aria-hidden className="size-4" />
					</IconButton>
					<p aria-live="polite" className="min-w-32 text-center font-medium">
						{formatDate(month, "monthLong")}
					</p>
					<IconButton
						label="Next month"
						disabled={month >= thisMonth}
						onClick={() => selectMonth(addMonths(month, 1))}
					>
						<ChevronRight aria-hidden className="size-4" />
					</IconButton>
				</div>
			</PageHeader>

			<div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-5">
				{/* A phone shows one side at a time: the breakdown, or the category picked from it. */}
				<div
					className={cx("flex min-w-0 flex-col gap-4 lg:col-span-2", category && "max-lg:hidden")}
				>
					<TotalPanel month={month} onSelect={selectMonth} />
					<Panel
						flush
						title="By category"
						description={`Change is from ${previousPeriodLabel(month, today)}`}
					>
						<QueryView
							query={query}
							skeleton={<SkeletonRows rows={9} className="px-4" />}
							empty={({ categories }) =>
								categories.length === 0 && `No spending in ${formatDate(month, "monthLong")}.`
							}
						>
							{({ categories, totalCents }) => (
								<CategoryBars
									detailed
									rows={categories}
									totalCents={totalCents}
									selectedId={category}
									linkTo={href}
								/>
							)}
						</QueryView>
					</Panel>
				</div>

				<div className={cx("min-w-0 lg:col-span-3", !category && "max-lg:hidden")}>
					{category && (
						<Link
							to={href()}
							className="mb-2 inline-flex h-9 items-center gap-1.5 font-medium text-accent-ink lg:hidden"
						>
							<ArrowLeft aria-hidden className="size-4" />
							All categories
						</Link>
					)}
					<Panel
						flush
						title={category ? nameOf(category) : "All transactions"}
						description={formatDate(month, "monthLong")}
						className="overflow-hidden"
						actions={
							category && (
								<Link
									to={`/transactions?month=${month}&category=${encodeURIComponent(category)}`}
									className="text-xs font-medium text-accent-ink hover:underline"
								>
									Open in Transactions
								</Link>
							)
						}
					>
						<TransactionList
							key={category}
							filters={{ month, categoryId: category || undefined }}
							empty={`No ${category ? `${nameOf(category)} ` : ""}transactions in ${formatDate(month, "monthLong")}.`}
						/>
					</Panel>
				</div>
			</div>
		</div>
	);
}
