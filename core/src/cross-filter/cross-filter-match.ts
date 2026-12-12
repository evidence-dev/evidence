/**
 * Pure selection matching: value normalization and the tuple/range tests. Kept free of
 * SQL and schema imports so a sandboxed component's iframe runtime can bundle it and
 * answer `isSelected` with the same rules the host uses.
 */
import type { CrossFilterRange, CrossFilterScalar } from './cross-filter-values';

const ISO_TIMESTAMP =
	/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(?:Z|([+-])(\d{2}):?(\d{2}))?$/;

const pad = (n: number) => String(n).padStart(2, '0');

function utcDateTime(epochMs: number): { date: string; time: string } {
	const d = new Date(epochMs);
	return {
		date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
		time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
	};
}

// An offset timestamp becomes its UTC wall clock, the same convention a Date gets.
function isoToUtcWallClock(match: RegExpExecArray): string {
	const [, date, time, fraction, sign, hours, minutes] = match;
	const local = Date.parse(`${date}T${time}Z`);
	if (!sign || Number.isNaN(local)) return wallClock(date, time, fraction);
	const offsetMs = (Number(hours) * 60 + Number(minutes)) * 60_000 * (sign === '+' ? 1 : -1);
	const utc = utcDateTime(local - offsetMs);
	return wallClock(utc.date, utc.time, fraction);
}

export function trimTrailingZeros(text: string): string {
	let end = text.length;
	while (end > 0 && text[end - 1] === '0') end--;
	return text.slice(0, end);
}

// Trailing zeros dropped so wall-clock strings still sort numerically.
function wallClock(date: string, time: string, fraction = ''): string {
	const frac = trimTrailingZeros(fraction);
	if (frac) return `${date} ${time}.${frac}`;
	return time === '00:00:00' ? date : `${date} ${time}`;
}

/**
 * Dates become wall-clock strings so one literal compares against DATE and DATETIME columns
 * everywhere. Engines deliver many date columns as ISO strings, so strings are rewritten too,
 * unless `jsType` says the column is text, in which case the value stays byte-for-byte as stored.
 */
export function normalizeCrossFilterScalar(
	value: unknown,
	jsType?: string
): CrossFilterScalar | undefined {
	if (value === undefined) return undefined;
	if (value === null) return null;
	if (typeof value === 'boolean') return value;
	if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
	if (typeof value === 'bigint') {
		return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
	}
	if (value instanceof Date) {
		if (Number.isNaN(value.getTime())) return undefined;
		const { date, time } = utcDateTime(value.getTime());
		return wallClock(date, time, String(value.getUTCMilliseconds()).padStart(3, '0'));
	}
	if (typeof value === 'string') {
		if (jsType === 'string') return value;
		const match = ISO_TIMESTAMP.exec(value);
		return match ? isoToUtcWallClock(match) : value;
	}
	return String(value);
}

/** Stable identity for a tuple — used for selected-mark lookups and dedupe. */
export function tupleKey(tuple: readonly CrossFilterScalar[]): string {
	return JSON.stringify(tuple);
}

const tupleKeySets = new WeakMap<readonly (readonly CrossFilterScalar[])[], Set<string>>();

// Every mark asks this on each render; a long shared-link selection makes a linear scan per mark quadratic.
// Selections are replaced, never mutated, so a set per tuples array stays valid.
export function hasTuple(
	tuples: readonly (readonly CrossFilterScalar[])[],
	tuple: readonly CrossFilterScalar[]
): boolean {
	let keys = tupleKeySets.get(tuples);
	if (!keys) {
		keys = new Set(tuples.map(tupleKey));
		tupleKeySets.set(tuples, keys);
	}
	return keys.has(tupleKey(tuple));
}

export function tuplesEqual(a: readonly CrossFilterScalar[], b: readonly CrossFilterScalar[]) {
	return a.length === b.length && a.every((v, i) => v === b[i]);
}

// String order is correct for the wall-clock date strings `normalizeCrossFilterScalar` produces.
export function compareScalars(a: string | number, b: string | number): number {
	if (typeof a === 'number' && typeof b === 'number') return a - b;
	const as = String(a);
	const bs = String(b);
	return as < bs ? -1 : as > bs ? 1 : 0;
}

export function isInRange(value: CrossFilterScalar, range: CrossFilterRange): boolean {
	if (value === null || typeof value === 'boolean') return false;
	if (compareScalars(value, range.from) < 0) return false;
	const end = compareScalars(value, range.to);
	return range.exclusiveEnd ? end < 0 : end <= 0;
}
