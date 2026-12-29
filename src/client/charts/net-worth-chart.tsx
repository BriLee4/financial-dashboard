import {
	CartesianGrid,
	Line,
	LineChart,
	ReferenceDot,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import type { NetWorthDto } from "../../shared/contract.ts";
import { dateTicks } from "../lib/date-ticks.ts";
import { daysBetween, formatDate, formatMoney, formatMoneyAxis } from "../lib/format.ts";
import { moneyTicks } from "../lib/money-ticks.ts";
import { axisProps, gridProps, TooltipCard } from "./parts.tsx";

/** The y axis doesn't start at zero, so this is a plain line: a filled area would mislead. */
export default function NetWorthChart({ data }: { data: NetWorthDto }) {
	const first = data[0];
	const last = data.at(-1);
	if (!first || !last) {
		return null;
	}
	// Position by day, not by index, so a gap in the snapshots shows as a gap in time.
	const points = data.map((point) => ({ ...point, day: daysBetween(first.date, point.date) }));
	const ticks = dateTicks(first.date, last.date);
	const values = moneyTicks(
		Math.min(...data.map((point) => point.netWorthCents)),
		Math.max(...data.map((point) => point.netWorthCents)),
	);
	const step = (values[1] ?? 0) - (values[0] ?? 0);
	const labelLength = Math.max(...values.map((value) => formatMoneyAxis(value, step).length));
	const longRange = daysBetween(first.date, last.date) > 120;

	return (
		<ResponsiveContainer width="100%" height="100%">
			<LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
				<CartesianGrid {...gridProps} />
				<XAxis
					{...axisProps}
					dataKey="day"
					type="number"
					domain={["dataMin", "dataMax"]}
					ticks={ticks.map((date) => daysBetween(first.date, date))}
					tickFormatter={(day: number) => {
						const date = ticks.find((tick) => daysBetween(first.date, tick) === day);
						return date ? formatDate(date, longRange ? "month" : "short") : "";
					}}
					interval="preserveStartEnd"
					height={24}
				/>
				<YAxis
					{...axisProps}
					width={Math.max(52, labelLength * 7 + 6)}
					domain={[values[0] ?? 0, values.at(-1) ?? 0]}
					ticks={values}
					tickFormatter={(value: number) => formatMoneyAxis(value, step)}
				/>
				<Tooltip
					isAnimationActive={false}
					cursor={{ stroke: "var(--line-strong)" }}
					content={({ active, label }) => {
						const point = points.find((item) => item.day === label);
						if (!active || !point) {
							return null;
						}
						return (
							<TooltipCard
								title={formatDate(point.date, "medium")}
								rows={[
									{
										label: "Net worth",
										value: formatMoney(point.netWorthCents),
										color: "var(--accent)",
									},
									{ label: "Assets", value: formatMoney(point.assetsCents) },
									{ label: "Debts", value: formatMoney(point.liabilitiesCents) },
								]}
							/>
						);
					}}
				/>
				<Line
					dataKey="netWorthCents"
					type="linear"
					stroke="var(--accent)"
					strokeWidth={2}
					strokeLinecap="round"
					strokeLinejoin="round"
					dot={false}
					activeDot={{ r: 4, stroke: "var(--surface)", strokeWidth: 2 }}
					isAnimationActive={false}
				/>
				<ReferenceDot
					x={daysBetween(first.date, last.date)}
					y={last.netWorthCents}
					r={4}
					fill="var(--accent)"
					stroke="var(--surface)"
					strokeWidth={2}
				/>
			</LineChart>
		</ResponsiveContainer>
	);
}
