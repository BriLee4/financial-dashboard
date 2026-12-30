/** Today's calendar date in the given IANA timezone. */
export function todayIn(timeZone: string, now = new Date()): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(now);
}

/** Calendar arithmetic on "YYYY-MM-DD", done in UTC so DST never shifts a day. */
export function addDays(date: string, days: number): string {
	const d = new Date(`${date}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

/** Date.parse reads a bare calendar date as UTC. */
export function daysBetween(from: string, to: string): number {
	return (Date.parse(to) - Date.parse(from)) / 86_400_000;
}

/** Shift "YYYY-MM" by a number of months. */
export function addMonths(month: string, months: number): string {
	const d = new Date(`${month}-01T00:00:00Z`);
	d.setUTCMonth(d.getUTCMonth() + months);
	return d.toISOString().slice(0, 7);
}

/** Shift "YYYY-MM-DD" by a number of months, clamped to the end of shorter months. */
export function shiftMonths(date: string, months: number): string {
	const month = addMonths(date.slice(0, 7), months);
	const lastDay = addDays(`${addMonths(month, 1)}-01`, -1);
	const sameDay = `${month}-${date.slice(8)}`;
	return sameDay < lastDay ? sameDay : lastDay;
}
