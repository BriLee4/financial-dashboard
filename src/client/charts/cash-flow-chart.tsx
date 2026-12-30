import {
	Bar,
	BarChart,
	CartesianGrid,
	ReferenceLine,
	ResponsiveContainer,
	Tooltip,
	useActiveTooltipLabel,
	XAxis,
	YAxis,
} from "recharts";
import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { CashFlowDto } from "../../shared/contract.ts";
import { formatDate, formatMoney, formatMoneyAxis } from "../lib/format.ts";
import { axisProps, gridProps, TooltipCard } from "./parts.tsx";

/** Tells the chart's own event handlers which month its tooltip is on. */
function TrackActiveMonth({ monthRef }: { monthRef: RefObject<string | undefined> }) {
	const label = useActiveTooltipLabel();
	useEffect(() => {
		monthRef.current = label === undefined ? undefined : String(label);
	}, [monthRef, label]);
	return null;
}

export default function CashFlowChart({
	data,
	currentMonth,
	onOpen,
}: {
	data: CashFlowDto;
	currentMonth: string;
	onOpen: (month: string) => void;
}) {
	const activeMonth = useRef<string>(undefined);
	const isTouch = useRef(false);
	const lastTapped = useRef<string>(undefined);

	return (
		<ResponsiveContainer
			width="100%"
			height="100%"
			className="[&_.recharts-surface]:cursor-pointer"
			onPointerDown={(event) => {
				isTouch.current = event.pointerType === "touch";
			}}
			onKeyDown={(event) => {
				if (event.key === "Enter" && activeMonth.current) {
					onOpen(activeMonth.current);
				}
			}}
		>
			<BarChart
				// By default hovering waits for a frame, so a quick click or tap would see the month before.
				throttledEvents={[]}
				onClick={({ activeLabel }) => {
					const month = data.find((item) => item.month === activeLabel)?.month;
					// A finger can't hover, so its first tap on a month only shows the figures.
					if (month && (!isTouch.current || lastTapped.current === month)) {
						onOpen(month);
					}
					lastTapped.current = month;
				}}
				data={data}
				margin={{ top: 8, right: 0, bottom: 0, left: 0 }}
				barGap={2}
				barCategoryGap="22%"
			>
				<TrackActiveMonth monthRef={activeMonth} />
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
								hint={
									<>
										<span className="pointer-coarse:hidden">Click for details</span>
										<span className="hidden pointer-coarse:inline">Tap again for details</span>
									</>
								}
							/>
						);
					}}
				/>
				<Bar
					dataKey="incomeCents"
					fill="var(--series-income)"
					radius={[4, 4, 0, 0]}
					maxBarSize={20}
					animationDuration={450}
				/>
				<Bar
					dataKey="spendingCents"
					fill="var(--series-spending)"
					radius={[4, 4, 0, 0]}
					maxBarSize={20}
					animationDuration={450}
				/>
			</BarChart>
		</ResponsiveContainer>
	);
}
