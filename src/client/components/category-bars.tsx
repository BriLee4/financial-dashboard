import { Link } from "react-router";
import type { SpendingDto } from "../../shared/contract.ts";
import { cx } from "../lib/cx.ts";
import { formatMoney } from "../lib/format.ts";
import { useCategories } from "./category-select.tsx";

type CategoryRow = SpendingDto["categories"][number];

function changeText({ amountCents, previousCents }: CategoryRow): string {
	const difference = amountCents - previousCents;
	if (Math.abs(difference) < 50) {
		return "No change";
	}
	return formatMoney(difference, { whole: true, sign: "always" });
}

function shareText(amountCents: number, totalCents: number): string {
	if (amountCents <= 0 || totalCents <= 0) {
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
	detailed = false,
}: {
	rows: Array<CategoryRow>;
	totalCents: number;
	linkTo: (categoryId: string) => string;
	selectedId?: string;
	/** Adds the share of spending and the change from the previous period. */
	detailed?: boolean;
}) {
	const { nameOf } = useCategories();
	const largest = Math.max(1, ...rows.map((row) => row.amountCents));

	return (
		<ul>
			{rows.map((row) => (
				<li key={row.categoryId}>
					<Link
						to={linkTo(row.categoryId)}
						preventScrollReset={selectedId !== undefined}
						aria-current={row.categoryId === selectedId || undefined}
						className={cx(
							"block px-4 hover:bg-hover",
							detailed ? "py-2.5" : "py-2",
							row.categoryId === selectedId && "bg-accent-wash hover:bg-accent-wash",
						)}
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
									className="block h-full min-w-0.5 rounded-r bg-accent"
									style={{ width: `${(row.amountCents / largest) * 100}%` }}
								/>
							)}
						</span>
						{detailed && (
							<span className="mt-1.5 flex justify-between gap-3 text-xs text-ink-2 tabular-nums">
								<span>
									{shareText(row.amountCents, totalCents)}
									{row.transactionCount} transaction{row.transactionCount === 1 ? "" : "s"}
								</span>
								<span className="shrink-0">
									{changeText(row)}
									<span className="sr-only"> compared with the previous period</span>
								</span>
							</span>
						)}
					</Link>
				</li>
			))}
		</ul>
	);
}
