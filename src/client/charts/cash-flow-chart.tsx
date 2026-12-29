import {
	Bar,
	BarChart,
	CartesianGrid,
	ReferenceLine,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import type { CashFlowDto } from "../../shared/contract.ts";
import { formatDate, formatMoney, formatMoneyAxis } from "../lib/format.ts";
import { axisProps, gridProps, TooltipCard } from "./parts.tsx";

export default function CashFlowChart({
	data,
	currentMonth,
}: {
	data: CashFlowDto;
	currentMonth: string;
}) {
	return (
		<ResponsiveContainer width="100%" height="100%">
			<BarChart
				data={data}
				margin={{ top: 8, right: 0, bottom: 0, left: 0 }}
				barGap={2}
				barCategoryGap="22%"
			>
				<CartesianGrid {...gridProps} />
				<XAxis
					{...axisProps}
					dataKey="month"
					tickFormatter={(month: string) => formatDate(month, "month")}
					interval="preserveEnd"
					minTickGap={6}
					height={24}
				/>
				<YAxis
					{...axisProps}
					width={44}
					tickCount={5}
					tickFormatter={(value: number) => formatMoneyAxis(value)}
				/>
				<ReferenceLine y={0} stroke="var(--line-strong)" />
				<Tooltip
					isAnimationActive={false}
					cursor={{ fill: "var(--hover)", stroke: "none" }}
					content={({ active, label }) => {
						const month = data.find((item) => item.month === label);
						if (!active || !month) {
							return null;
						}
						return (
							<TooltipCard
								title={
									formatDate(month.month, "monthLong") +
									(month.month === currentMonth ? " so far" : "")
								}
								rows={[
									{
										label: "Income",
										value: formatMoney(month.incomeCents),
										color: "var(--series-income)",
									},
									{
										label: "Spending",
										value: formatMoney(month.spendingCents),
										color: "var(--series-spending)",
									},
									{ label: "Net", value: formatMoney(month.netCents, { sign: "always" }) },
								]}
							/>
						);
					}}
				/>
				<Bar
					dataKey="incomeCents"
					fill="var(--series-income)"
					radius={[4, 4, 0, 0]}
					maxBarSize={20}
					isAnimationActive={false}
				/>
				<Bar
					dataKey="spendingCents"
					fill="var(--series-spending)"
					radius={[4, 4, 0, 0]}
					maxBarSize={20}
					isAnimationActive={false}
				/>
			</BarChart>
		</ResponsiveContainer>
	);
}
