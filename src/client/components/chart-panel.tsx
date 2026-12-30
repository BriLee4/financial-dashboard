import { ChartLine, Table } from "lucide-react";
import { Suspense, useState } from "react";
import type { ReactNode } from "react";
import { cx } from "../lib/cx.ts";
import { IconButton, Skeleton } from "./ui.tsx";

/** Every chart has a table with the same values. */
export function useTableToggle(chartName: string) {
	const [showTable, setShowTable] = useState(false);
	const Icon = showTable ? ChartLine : Table;
	return {
		showTable,
		toggle: (
			<IconButton
				label={`Show ${chartName} as a ${showTable ? "chart" : "table"}`}
				className="-mr-2"
				onClick={() => setShowTable(!showTable)}
			>
				<Icon aria-hidden className="size-4" />
			</IconButton>
		),
	};
}

/** Fixes the chart's height up front so nothing moves when its code or data arrives. */
export function ChartArea({
	label,
	className,
	children,
}: {
	label: string;
	className: string;
	children: ReactNode;
}) {
	return (
		<div role="group" aria-label={label} className={className}>
			<Suspense fallback={<Skeleton className="size-full" />}>{children}</Suspense>
		</div>
	);
}

export function DataTable({
	caption,
	columns,
	rows,
	className,
}: {
	caption: string;
	columns: Array<string>;
	rows: Array<{ key: string; cells: Array<ReactNode> }>;
	className: string;
}) {
	return (
		<div
			// Scrollable regions need to be reachable by keyboard.
			tabIndex={0}
			role="region"
			aria-label={caption}
			className={cx("overflow-auto", className)}
		>
			<table className="w-full text-right text-[0.8125rem] tabular-nums">
				<caption className="sr-only">{caption}</caption>
				<thead className="sticky top-0 bg-surface text-xs text-ink-2">
					<tr>
						{columns.map((column) => (
							<th
								key={column}
								scope="col"
								className="py-1.5 pl-3 font-medium first:pl-0 first:text-left"
							>
								{column}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map((row) => (
						<tr key={row.key} className="border-t border-line">
							{row.cells.map((cell, index) =>
								index === 0 ? (
									<th key={columns[index]} scope="row" className="py-1.5 text-left font-normal">
										{cell}
									</th>
								) : (
									<td key={columns[index]} className="py-1.5 pl-3 whitespace-nowrap">
										{cell}
									</td>
								),
							)}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}
