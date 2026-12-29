const TARGET_TICKS = 4;

/** Round axis values covering the range: steps are 1, 2 or 5 times a power of ten. */
export function moneyTicks(min: number, max: number): Array<number> {
	const roughStep = Math.max((max - min) / TARGET_TICKS, 100);
	const magnitude = 10 ** Math.floor(Math.log10(roughStep));
	const step = magnitude * ([1, 2, 5].find((factor) => factor * magnitude >= roughStep) ?? 10);
	const start = Math.floor(min / step);
	const end = Math.max(Math.ceil(max / step), start + 1);
	return Array.from({ length: end - start + 1 }, (_, index) => (start + index) * step);
}
