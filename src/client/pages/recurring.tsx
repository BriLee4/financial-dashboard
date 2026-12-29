import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { recurringQuery } from "../api/queries.ts";
import { useCategories } from "../components/category-select.tsx";
import { useMeta } from "../components/meta.tsx";
import { Amount, Figure } from "../components/money.tsx";
import {
	Badge,
	EmptyState,
	PageHeader,
	Panel,
	QueryView,
	SkeletonRows,
} from "../components/ui.tsx";
import { formatDate, formatDaysAway, formatMoney } from "../lib/format.ts";
import { CADENCE_LABELS, monthlyEstimate } from "../lib/recurring.ts";
import type { RecurringItem } from "../lib/recurring.ts";

function RecurringRow({ item }: { item: RecurringItem }) {
	const { today } = useMeta();
	const { nameOf } = useCategories();
	return (
		<li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-4 py-2.5 md:grid-cols-[minmax(0,1fr)_15rem_8rem]">
			<div className="min-w-0">
				<p className="flex min-w-0 items-center gap-2">
					<Link
						to={`/transactions?search=${encodeURIComponent(item.merchant)}`}
						className="truncate font-medium hover:underline"
					>
						{item.merchant}
					</Link>
					{item.status === "changed" && <Badge tone="warn">Amount changed</Badge>}
					{item.status === "missed" && <Badge tone="bad">Overdue</Badge>}
				</p>
				<p className="text-xs text-ink-2">
					{CADENCE_LABELS[item.cadence]}, {nameOf(item.categoryId)}
				</p>
			</div>
			<p className="row-start-2 text-xs text-ink-2 md:col-start-2 md:row-start-1 md:text-sm md:text-ink">
				{item.nextDate < today ? "Expected" : "Next"} {formatDate(item.nextDate, "short")}
				<span className="text-ink-2">, {formatDaysAway(item.nextDate, today)}</span>
			</p>
			<div className="row-span-2 text-right md:col-start-3 md:row-span-1">
				<Amount cents={item.lastCents} />
				{item.status === "changed" && (
					<p className="text-xs text-ink-2 tabular-nums">
						Usually {formatMoney(item.usualCents, { sign: "always" })}
					</p>
				)}
			</div>
		</li>
	);
}

function RecurringPanel({
	title,
	items,
	empty,
}: {
	title: string;
	items: Array<RecurringItem>;
	empty: string;
}) {
	return (
		<Panel flush title={title} description="Amount of the last payment">
			{items.length === 0 ? (
				<EmptyState>{empty}</EmptyState>
			) : (
				<ul className="divide-y divide-line">
					{items.map((item) => (
						<RecurringRow key={item.id} item={item} />
					))}
				</ul>
			)}
		</Panel>
	);
}

function Estimate({ label, cents }: { label: string; cents: number }) {
	return (
		<div className="min-w-0 rounded-lg border border-line bg-surface px-4 py-3">
			<dt className="text-ink-2">{label}</dt>
			<dd>
				<Figure cents={cents} sign="always" className="block text-xl sm:text-2xl" />
				<span className="text-xs text-ink-2">Based on last payments</span>
			</dd>
		</div>
	);
}

export function Component() {
	const query = useQuery(recurringQuery);
	return (
		<div className="flex flex-col gap-4">
			<PageHeader
				title="Recurring"
				description="Bills and income found by looking for payments that repeat on a schedule."
			/>
			<QueryView
				query={query}
				skeleton={<SkeletonRows rows={12} />}
				empty={(items) =>
					items.length === 0 &&
					"Nothing repeats yet. Items appear after about three payments on the same schedule."
				}
			>
				{(items) => {
					const bills = items.filter((item) => item.lastCents < 0);
					const income = items.filter((item) => item.lastCents >= 0);
					return (
						<div className="flex flex-col gap-4">
							<dl className="grid grid-cols-2 gap-4">
								<Estimate label="Estimated monthly bills" cents={monthlyEstimate(bills)} />
								<Estimate label="Estimated monthly income" cents={monthlyEstimate(income)} />
							</dl>
							<RecurringPanel title="Bills" items={bills} empty="No recurring bills found." />
							<RecurringPanel title="Income" items={income} empty="No recurring income found." />
						</div>
					);
				}}
			</QueryView>
		</div>
	);
}
