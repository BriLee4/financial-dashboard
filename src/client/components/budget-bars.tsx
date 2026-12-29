import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "../lib/cx.ts";
import type { BudgetRow } from "../lib/budgets.ts";
import { addMonths, daysBetween, formatDate, formatMoney } from "../lib/format.ts";
import { CategoryLink, ChangeText } from "./category-bars.tsx";
import { useCategories } from "./category-select.tsx";

/**
 * One amount against its budget. Once over it, the bar is all of the spending, split where the budget
 * ran out. The words carry whether it's over; the colour only repeats it.
 */
function BudgetMeter({
	name,
	spentCents,
	budgetCents,
	elapsed,
	children,
}: {
	name: string;
	spentCents: number;
	budgetCents: number;
	/** How far through the month it is, from 0 to 1, or null once the month is over. */
	elapsed: number | null;
	children: ReactNode;
}) {
	const left = budgetCents - spentCents;
	const isOver = left < 0;
	const filled = isOver ? budgetCents / spentCents : Math.max(0, spentCents / budgetCents);
	return (
		<>
			<span className="flex items-baseline justify-between gap-3">
				<span className="truncate font-medium">{name}</span>
				<span className="whitespace-nowrap tabular-nums">
					<span className="font-medium">{formatMoney(spentCents)}</span>{" "}
					<span className="text-ink-2">
						of {formatMoney(budgetCents, { whole: budgetCents % 100 === 0 })}
					</span>
				</span>
			</span>
			<span
				aria-hidden
				className={cx("relative mt-1.5 block h-1.5 rounded-r", !isOver && "bg-accent/20")}
			>
				<span className="flex h-full origin-left animate-grow gap-0.5">
					<span
						className="shrink-0 rounded-r bg-accent transition-[width] duration-300"
						style={{ width: `${filled * 100}%` }}
					/>
					{isOver && <span className="min-w-1 flex-1 rounded-r bg-bad" />}
				</span>
				{/* An exceeded bar is a share of the spending, so the day has no place on it. */}
				{elapsed !== null && !isOver && (
					<span
						className="absolute -inset-y-1 w-0.5 -translate-x-full bg-ink ring-1 ring-surface"
						style={{ left: `${elapsed * 100}%` }}
					/>
				)}
			</span>
			<span className="mt-1.5 flex justify-between gap-3 text-xs text-ink-2 tabular-nums">
				<span className={cx("whitespace-nowrap", isOver && "font-medium text-bad")}>
					{isOver && <TriangleAlert aria-hidden className="mr-1 inline size-3 align-[-1px]" />}
					{formatMoney(left, { sign: "never" })} {isOver ? "over" : "left"}
				</span>
				{children}
			</span>
		</>
	);
}

/** Each bar is a share of its own budget, so unlike CategoryBars their lengths don't compare. */
export function BudgetBars({
	rows,
	month,
	today,
	linkTo,
	selectedId,
}: {
	rows: Array<BudgetRow>;
	month: string;
	today: string;
	linkTo: (categoryId: string) => string;
	selectedId: string;
}) {
	const { nameOf } = useCategories();
	const day = Number(today.slice(8));
	const days = daysBetween(`${month}-01`, `${addMonths(month, 1)}-01`);
	const elapsed = month === today.slice(0, 7) ? day / days : null;
	const total = (key: "amountCents" | "budgetCents") =>
		rows.reduce((sum, row) => sum + row[key], 0);

	return (
		<>
			<div className="px-4 py-2.5">
				<BudgetMeter
					name="Total budgeted"
					spentCents={total("amountCents")}
					budgetCents={total("budgetCents")}
					elapsed={elapsed}
				>
					<span className="text-right">
						{elapsed === null
							? "Against your current budgets"
							: `Line marks ${formatDate(today, "short")}, day ${day} of ${days}`}
					</span>
				</BudgetMeter>
			</div>
			<ul aria-label="Budgets" className="border-t border-line">
				{rows.map((row) => (
					<li key={row.categoryId}>
						<CategoryLink
							to={linkTo(row.categoryId)}
							selected={row.categoryId === selectedId}
							className="py-2.5"
						>
							<BudgetMeter
								name={nameOf(row.categoryId)}
								spentCents={row.amountCents}
								budgetCents={row.budgetCents}
								elapsed={elapsed}
							>
								<ChangeText row={row} />
							</BudgetMeter>
						</CategoryLink>
					</li>
				))}
			</ul>
		</>
	);
}
