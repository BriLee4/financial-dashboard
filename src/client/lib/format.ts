/**
 * All money and date formatting. Dates in the API are calendar dates ("YYYY-MM-DD"), so they're
 * handled in UTC throughout: `new Date("2026-03-01")` shown in local time can be the day before.
 */

const LOCALE = "en-US";
const MINUS = "\u2212";

const moneyFormats = new Map<string, Intl.NumberFormat>();
function moneyFormat(currency: string, digits: 0 | 2): Intl.NumberFormat {
	const key = `${currency}:${digits}`;
	let format = moneyFormats.get(key);
	if (!format) {
		format = new Intl.NumberFormat(LOCALE, {
			style: "currency",
			currency,
			minimumFractionDigits: digits,
			maximumFractionDigits: digits,
		});
		moneyFormats.set(key, format);
	}
	return format;
}

interface MoneyOptions {
	currency?: string;
	/** Round to whole dollars. */
	whole?: boolean;
	/** "auto" marks negatives only, "always" adds a plus to positives, "never" drops the sign. */
	sign?: "auto" | "always" | "never";
}

export function formatMoney(
	cents: number,
	{ currency = "USD", whole = false, sign = "auto" }: MoneyOptions = {},
): string {
	const text = moneyFormat(currency, whole ? 0 : 2).format(Math.abs(cents) / 100);
	if (sign === "never" || cents === 0) {
		return text;
	}
	if (cents < 0) {
		return MINUS + text;
	}
	return sign === "always" ? `+${text}` : text;
}

/**
 * For chart axes: $0, $5K, $1.2M. `step` is the distance between ticks; a small one needs more
 * decimals to tell them apart, such as $1.21M and $1.22M.
 */
export function formatMoneyAxis(cents: number, step?: number): string {
	const unit = Math.max(1, 1000 ** Math.floor(Math.log10(Math.max(1, Math.abs(cents) / 100)) / 3));
	const digits = step ? Math.max(0, Math.ceil(Math.log10((unit * 100) / step))) : 1;
	const text = new Intl.NumberFormat(LOCALE, {
		style: "currency",
		currency: "USD",
		notation: "compact",
		maximumFractionDigits: digits,
	}).format(Math.abs(cents) / 100);
	return cents < 0 ? MINUS + text : text;
}

/** Null when a percentage would mislead (no base, or a base below zero). */
export function formatPercentChange(from: number, to: number): string | null {
	if (from <= 0) {
		return null;
	}
	return `${Math.abs(((to - from) / from) * 100).toFixed(1)}%`;
}

const DATE_STYLES = {
	/** Dec 29 */
	short: { month: "short", day: "numeric" },
	/** Dec 29, 2026 */
	medium: { month: "short", day: "numeric", year: "numeric" },
	/** Tuesday, December 29 */
	day: { weekday: "long", month: "long", day: "numeric" },
	/** Tuesday, December 29, 2026 */
	full: { weekday: "long", month: "long", day: "numeric", year: "numeric" },
	/** Dec */
	month: { month: "short" },
	/** Dec 2026 */
	monthYear: { month: "short", year: "numeric" },
	/** December 2026 */
	monthLong: { month: "long", year: "numeric" },
} satisfies Record<string, Intl.DateTimeFormatOptions>;

const dateFormats = new Map<string, Intl.DateTimeFormat>();

function toUtc(date: string): number {
	const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
	return Date.UTC(year, month - 1, day);
}

/** Accepts "YYYY-MM-DD", or "YYYY-MM" for the month styles. */
export function formatDate(date: string, style: keyof typeof DATE_STYLES): string {
	let format = dateFormats.get(style);
	if (!format) {
		format = new Intl.DateTimeFormat(LOCALE, { ...DATE_STYLES[style], timeZone: "UTC" });
		dateFormats.set(style, format);
	}
	return format.format(toUtc(date));
}

export function daysBetween(from: string, to: string): number {
	return Math.round((toUtc(to) - toUtc(from)) / 86_400_000);
}

export function addMonths(month: string, count: number): string {
	const [year = 0, number = 1] = month.split("-").map(Number);
	return new Date(Date.UTC(year, number - 1 + count, 1)).toISOString().slice(0, 7);
}

function relativeDay(date: string, today: string): string | null {
	const age = daysBetween(date, today);
	return age === 0 ? "Today" : age === 1 ? "Yesterday" : null;
}

/** "Today", "Yesterday", or the full date, with its year only when it isn't this year. */
export function formatDayHeading(date: string, today: string): string {
	const style = date.slice(0, 4) === today.slice(0, 4) ? "day" : "full";
	return relativeDay(date, today) ?? formatDate(date, style);
}

/** "Today", "Yesterday" or "Dec 12". */
export function formatDay(date: string, today: string): string {
	return relativeDay(date, today) ?? formatDate(date, "short");
}

/** "today", "tomorrow", "in 5 days", "3 days ago". */
export function formatDaysAway(date: string, today: string): string {
	const days = daysBetween(today, date);
	if (days === 0) {
		return "today";
	}
	if (days === 1) {
		return "tomorrow";
	}
	if (days === -1) {
		return "yesterday";
	}
	return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

/**
 * Names the window that `summary.previous` covers: the same days of last month while `month` is
 * in progress, the whole previous month otherwise.
 */
export function previousPeriodLabel(month: string, today: string): string {
	const previous = addMonths(month, -1);
	if (month !== today.slice(0, 7)) {
		return formatDate(previous, "monthYear");
	}
	const lastDay = new Date(toUtc(`${month}-01`) - 86_400_000).getUTCDate();
	const day = Math.min(Number(today.slice(8)), lastDay);
	const name = formatDate(previous, "month");
	return day === 1 ? `${name} 1` : `${name} 1\u2013${day}`;
}

const relative = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });

/** For timestamps (not calendar dates): "5 minutes ago". */
export function formatTimeAgo(timestamp: string, now = Date.now()): string {
	const minutes = Math.round((Date.parse(timestamp) - now) / 60_000);
	if (Math.abs(minutes) < 1) {
		return "just now";
	}
	if (Math.abs(minutes) < 60) {
		return relative.format(minutes, "minute");
	}
	const hours = Math.round(minutes / 60);
	if (Math.abs(hours) < 24) {
		return relative.format(hours, "hour");
	}
	return relative.format(Math.round(hours / 24), "day");
}

const timestampFormat = new Intl.DateTimeFormat(LOCALE, {
	dateStyle: "medium",
	timeStyle: "short",
});

export function formatTimestamp(timestamp: string): string {
	return timestampFormat.format(Date.parse(timestamp));
}
