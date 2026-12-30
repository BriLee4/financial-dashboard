import type { ReactNode } from "react";

/** Shared Recharts props. Colours are CSS variables, so charts follow the theme by themselves. */
export const axisProps = {
	axisLine: false,
	tickLine: false,
	tick: { fill: "var(--ink-2)", fontSize: 12 },
} as const;

export const gridProps = { vertical: false, stroke: "var(--line)" } as const;

export function TooltipCard({
	title,
	rows,
	hint,
}: {
	title: string;
	rows: Array<{ label: string; value: string; color?: string }>;
	hint?: ReactNode;
}): ReactNode {
	return (
		<div className="rounded-md border border-line-strong bg-surface px-3 py-2 text-xs shadow-md">
			<p className="mb-1 text-ink-2">{title}</p>
			<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5">
				{rows.map((row) => (
					<div key={row.label} className="contents">
						<dt className="flex items-center gap-1.5 text-ink-2">
							<span
								aria-hidden
								className="h-0.5 w-3 rounded-full"
								style={{ background: row.color ?? "transparent" }}
							/>
							{row.label}
						</dt>
						<dd className="text-right font-semibold tabular-nums">{row.value}</dd>
					</div>
				))}
			</dl>
			{hint && <p className="mt-1.5 text-ink-2">{hint}</p>}
		</div>
	);
}
