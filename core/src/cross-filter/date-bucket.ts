import { normalizeCrossFilterScalar, type CrossFilterGrain } from './cross-filter-values';

const WALL_CLOCK = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?$/;

function wallClockDate(value: unknown): Date | undefined {
	const normalized = normalizeCrossFilterScalar(value);
	if (typeof normalized !== 'string') return undefined;
	const match = WALL_CLOCK.exec(normalized);
	if (!match) return undefined;
	const [, y, m, d, hh = '0', mm = '0', ss = '0'] = match;
	return new Date(
		Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss))
	);
}

function shiftBucket(start: unknown, grain: string | undefined, steps: number): string | undefined {
	const date = wallClockDate(start);
	if (!date) return undefined;

	switch (grain) {
		case 'hour':
			date.setUTCHours(date.getUTCHours() + steps);
			break;
		case 'day':
			date.setUTCDate(date.getUTCDate() + steps);
			break;
		case 'week':
			date.setUTCDate(date.getUTCDate() + 7 * steps);
			break;
		case 'month':
			date.setUTCMonth(date.getUTCMonth() + steps);
			break;
		case 'quarter':
			date.setUTCMonth(date.getUTCMonth() + 3 * steps);
			break;
		case 'year':
			date.setUTCFullYear(date.getUTCFullYear() + steps);
			break;
		default:
			return undefined;
	}
	const end = normalizeCrossFilterScalar(date);
	return typeof end === 'string' ? end : undefined;
}

/** Exclusive end of the bucket that starts at `start` (the next bucket's start). */
export function dateBucketEnd(start: unknown, grain: string | undefined): string | undefined {
	return shiftBucket(start, grain, 1);
}

/** Start of the bucket that ends (exclusively) at `end` — the inverse of `dateBucketEnd`. */
export function dateBucketStartBefore(end: unknown, grain: string | undefined): string | undefined {
	return shiftBucket(end, grain, -1);
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * The bucket a brush may snap its end to: the author's `date_grain`, else the
 * coarsest bucket every plotted value starts at its cadence. A display grain
 * inferred from point spacing knows no week or quarter and is guessed for raw
 * timestamps, and snapping to it would drop or add rows at the window's end.
 */
export function brushSnapGrain(
	values: readonly unknown[],
	grain: CrossFilterGrain | undefined,
	explicit: boolean
): CrossFilterGrain | undefined {
	if (explicit) return grain;
	const dates: Date[] = [];
	for (const value of values) {
		const date = wallClockDate(value);
		if (!date) return undefined;
		dates.push(date);
	}
	const times = [...new Set(dates.map((d) => d.getTime()))].sort((a, b) => a - b);
	if (times.length < 2) return undefined;
	let minGap = Infinity;
	for (let i = 1; i < times.length; i++) minGap = Math.min(minGap, times[i] - times[i - 1]);

	const all = (test: (d: Date) => boolean) => dates.every(test);
	const onHour = all((d) => d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0);
	const midnight = onHour && all((d) => d.getUTCHours() === 0);
	const monthStart = midnight && all((d) => d.getUTCDate() === 1);
	if (monthStart && minGap >= 365 * DAY_MS && all((d) => d.getUTCMonth() === 0)) return 'year';
	if (monthStart && minGap >= 89 * DAY_MS && all((d) => d.getUTCMonth() % 3 === 0))
		return 'quarter';
	if (monthStart && minGap >= 28 * DAY_MS) return 'month';
	const weekday = dates[0].getUTCDay();
	if (midnight && minGap >= 7 * DAY_MS && all((d) => d.getUTCDay() === weekday)) return 'week';
	if (midnight && minGap >= DAY_MS) return 'day';
	if (onHour && minGap >= HOUR_MS) return 'hour';
	return undefined;
}
