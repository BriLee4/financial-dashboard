import { ArrowDown, ArrowUp } from "lucide-react";
import { formatMoney } from "../lib/format.ts";
import { cx } from "../lib/cx.ts";

/** A signed amount in a list. Money in carries a plus as well as a colour. */
export function Amount({
	cents,
	currency,
	muted = false,
	className,
}: {
	cents: number;
	currency?: string;
	muted?: boolean;
	className?: string;
}) {
	return (
		<span
			className={cx(
				"font-medium whitespace-nowrap tabular-nums",
				muted ? "text-ink-2" : cents > 0 && "text-good",
				className,
			)}
		>
			{formatMoney(cents, { currency, sign: "always" })}
		</span>
	);
}

/** A headline figure with quieter cents. */
export function Figure({
	cents,
	sign,
	className,
}: {
	cents: number;
	sign?: "auto" | "always";
	className?: string;
}) {
	const text = formatMoney(cents, { sign });
	return (
		<span className={cx("font-semibold tracking-tight whitespace-nowrap", className)}>
			{text.slice(0, -3)}
			<span className="text-[0.6em] text-ink-2">{text.slice(-3)}</span>
		</span>
	);
}

/** "↑ $120 more than Nov 1–29". `goodWhen` decides the colour; the words carry the direction. */
export function Comparison({
	current,
	previous,
	label,
	goodWhen,
}: {
	current: number;
	previous: number;
	label: string;
	goodWhen: "up" | "down";
}) {
	const difference = current - previous;
	// Compare what's displayed, so "$0 more" never appears.
	if (Math.abs(difference) < 50) {
		return <span className="text-xs text-ink-2">About the same as {label}</span>;
	}
	const up = difference > 0;
	const Icon = up ? ArrowUp : ArrowDown;
	return (
		<span className="text-xs text-ink-2">
			<span
				className={cx(
					"font-medium whitespace-nowrap",
					up === (goodWhen === "up") ? "text-good" : "text-bad",
				)}
			>
				<Icon aria-hidden className="mr-0.5 inline size-3 align-[-1px]" />
				{formatMoney(difference, { whole: true, sign: "never" })} {up ? "more" : "less"}
			</span>{" "}
			than {label}
		</span>
	);
}
