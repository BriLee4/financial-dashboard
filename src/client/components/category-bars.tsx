import { Link } from "react-router";
import type { ReactNode } from "react";
import type { CategoryRow } from "../lib/budgets.ts";
import { cx } from "../lib/cx.ts";
import { formatMoney } from "../lib/format.ts";
import { useIsDesktop } from "../lib/media.ts";
import { useCategories } from "./category-select.tsx";

export function ChangeText({ row }: { row: CategoryRow }) {
	const difference = row.amountCents - row.previousCents;
	return (
		<span className="shrink-0">
			{Math.abs(difference) < 50
				? "No change"
				: formatMoney(difference, { whole: true, sign: "always" })}
			<span className="sr-only"> compared with the previous period</span>
		</span>
	);
}

/** A row that opens its category. */
export function CategoryLink({
	to,
	selected,
	className,
	children,
}: {
	to: string;
	/** Undefined where nothing can be selected. */
	selected: boolean | undefined;
	className: string;
	children: ReactNode;
}) {
	const isDesktop = useIsDesktop();
	return (
		<Link
			to={to}
			// On a phone the category replaces the list, so it has to start at the top.
			preventScrollReset={selected !== undefined && isDesktop}
			aria-current={selected || undefined}
			className={cx(
				"block px-4 transition-colors hover:bg-hover",
				className,
				selected && "bg-accent-wash hover:bg-accent-wash",
			)}
		>
			{children}
		</Link>
	);
}

function shareText(amountCents: number, totalCents: number): string {
	if (amountCents <= 0) {
		return "";
	}
	const percent = Math.round((amountCents / totalCents) * 100);
	return `${percent < 1 ? "Under 1" : percent}% of spending, `;
}

/** Ranked bars in one hue: length carries the amount, and every value is printed beside it. */
export function CategoryBars({
	rows,
	totalCents,
	linkTo,
	selectedId,
}: {
	rows: Array<CategoryRow>;
	/** Of every category with spending. Given, rows show their share of it and how they changed. */
	totalCents?: number;
	linkTo: (categoryId: string) => string;
	selectedId?: string;
}) {
	const { nameOf } = useCategories();
	const largest = Math.max(1, ...rows.map((row) => row.amountCents));

	return (
		<ul>
			{rows.map((row) => (
				<li key={row.categoryId}>
					<CategoryLink
						to={linkTo(row.categoryId)}
						selected={selectedId === undefined ? undefined : row.categoryId === selectedId}
						className={totalCents !== undefined ? "py-2.5" : "py-2"}
					>
						<span
							className={cx(
								"flex items-baseline justify-between gap-3",
								// Nothing this period, only in the one before.
								row.amountCents === 0 && "text-ink-2",
							)}
						>
							<span className="truncate font-medium">{nameOf(row.categoryId)}</span>
							<span className="font-medium tabular-nums">{formatMoney(row.amountCents)}</span>
						</span>
						<span aria-hidden className="mt-1.5 block h-1.5">
							{row.amountCents > 0 && (
								<span
									className="block h-full min-w-0.5 origin-left animate-grow rounded-r bg-accent transition-[width] duration-300"
									style={{ width: `${(row.amountCents / largest) * 100}%` }}
								/>
							)}
						</span>
						{totalCents !== undefined && (
							<span className="mt-1.5 flex justify-between gap-3 text-xs text-ink-2 tabular-nums">
								<span>
									{shareText(row.amountCents, totalCents)}
									{row.transactionCount} transaction{row.transactionCount === 1 ? "" : "s"}
								</span>
								<ChangeText row={row} />
							</span>
						)}
					</CategoryLink>
				</li>
			))}
		</ul>
	);
}
