import formatTitle from '../user-components/formatTitle';
import { formatTimeAxisTooltip } from '../user-components/tags/series_charts/combo_chart/format-time-axis-label';
import {
	crossFilterGrainSchema,
	isRangeSelection,
	trimTrailingZeros,
	type CrossFilterGrain,
	type CrossFilterRange,
	type CrossFilterScalar,
	type CrossFilterSelection,
	type CrossFilterTupleSelection
} from './cross-filter-values';
import { dateBucketStartBefore } from './date-bucket';

const WALL_CLOCK_DATE = /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}:\d{2}(?:\.\d+)?)?$/;
const WALL_CLOCK_PARTS = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}):\d{2}(?:\.\d+)?)?$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `order_date__month` is the alias a `date_grain` chart selects on; the chip names the column. */
export function describeColumn(name: string): string {
	const grain = crossFilterGrainSchema.options.find((g) => name.endsWith(`__${g}`));
	return formatTitle(grain ? name.slice(0, -(grain.length + 2)) : name);
}

export function describeScalar(value: CrossFilterScalar, grain?: CrossFilterGrain): string {
	// Parenthesised, like `(empty)`, so a null mark never reads as the word "null" in the data.
	if (value === null) return '(null)';
	// A blank category is a real, selectable mark; `Region:` with nothing after it reads as broken.
	if (typeof value === 'string' && value.trim() === '') return '(empty)';
	if (typeof value === 'string' && WALL_CLOCK_DATE.test(value)) {
		// Without a grain, a bare date is a daily point (not the month it happens
		// to start) and a timestamp reads to the hour.
		return formatTimeAxisTooltip(value, grain ?? (value.length === 10 ? 'day' : 'hour'));
	}
	return String(value);
}

/** `Feb – Apr 2024`: an exclusive end names the last bucket inside the range, not the one after it. */
export function describeRange(range: CrossFilterRange, grain?: CrossFilterGrain): string {
	if (typeof range.from === 'number' && typeof range.to === 'number') {
		return describeNumberRange(range.from, range.to);
	}
	const lastIncluded = range.exclusiveEnd
		? dateBucketStartBefore(range.to, grain ?? 'day') ?? range.to
		: range.to;
	const dates = describeDateRange(range.from, lastIncluded, grain);
	if (dates) return dates;
	const from = describeScalar(range.from, grain);
	const to = describeScalar(lastIncluded, grain);
	return from === to ? from : `${from} – ${to}`;
}

// A brushed bound is wherever the pointer stopped; a tenth of the span's magnitude can't merge distinct ends.
function describeNumberRange(from: number, to: number): string {
	if (from === to) return String(from);
	const digits = Math.min(20, Math.max(0, 1 - Math.floor(Math.log10(Math.abs(to - from)))));
	return `${roundedText(from, digits)} – ${roundedText(to, digits)}`;
}

function roundedText(value: number, digits: number): string {
	const text = value.toFixed(digits);
	let trimmed = text;
	if (text.includes('.')) {
		trimmed = trimTrailingZeros(text);
		if (trimmed.endsWith('.')) trimmed = trimmed.slice(0, -1);
	}
	return trimmed === '-0' ? '0' : trimmed;
}

type WallClock = { y: number; m: number; d: number; h: number; min: number; timed: boolean };

function wallClockParts(value: CrossFilterScalar): WallClock | undefined {
	if (typeof value !== 'string') return undefined;
	const match = WALL_CLOCK_PARTS.exec(value);
	if (!match) return undefined;
	const [, y, m, d, h, min] = match;
	return {
		y: Number(y),
		m: Number(m) - 1,
		d: Number(d),
		h: Number(h ?? 0),
		min: Number(min ?? 0),
		timed: h !== undefined
	};
}

function addDays(date: WallClock, days: number): WallClock {
	const shifted = new Date(Date.UTC(date.y, date.m, date.d + days));
	return {
		...date,
		y: shifted.getUTCFullYear(),
		m: shifted.getUTCMonth(),
		d: shifted.getUTCDate()
	};
}

const monthDay = (date: WallClock) => `${MONTHS[date.m]} ${date.d}`;

function timeOfDay({ h, min }: WallClock): string {
	const hour = h % 12 === 0 ? 12 : h % 12;
	const minutes = min ? `:${String(min).padStart(2, '0')}` : '';
	return `${hour}${minutes} ${h < 12 ? 'am' : 'pm'}`;
}

// The year is stated once when both ends share it: `Mar 10 – May 11, 2024`, `Mar 10–16, 2024`.
function dayRange(a: WallClock, b: WallClock): string {
	if (a.y !== b.y) return `${monthDay(a)}, ${a.y} – ${monthDay(b)}, ${b.y}`;
	if (a.m !== b.m) return `${monthDay(a)} – ${monthDay(b)}, ${a.y}`;
	if (a.d !== b.d) return `${monthDay(a)}–${b.d}, ${a.y}`;
	return `${monthDay(a)}, ${a.y}`;
}

function periodRange(a: string, b: string, aYear: number, bYear: number): string {
	if (aYear !== bYear) return `${a} ${aYear} – ${b} ${bYear}`;
	return a === b ? `${a} ${aYear}` : `${a} – ${b} ${aYear}`;
}

const quarter = (date: WallClock) => `Q${Math.floor(date.m / 3) + 1}`;

/** Both ends inclusive; `to` is the start of the last bucket in the range. */
function describeDateRange(
	from: CrossFilterScalar,
	to: CrossFilterScalar,
	grain: CrossFilterGrain | undefined
): string | undefined {
	const a = wallClockParts(from);
	const b = wallClockParts(to);
	if (!a || !b) return undefined;
	switch (grain ?? (a.timed || b.timed ? 'hour' : 'day')) {
		case 'year':
			return a.y === b.y ? String(a.y) : `${a.y} – ${b.y}`;
		case 'quarter':
			return periodRange(quarter(a), quarter(b), a.y, b.y);
		case 'month':
			return periodRange(MONTHS[a.m], MONTHS[b.m], a.y, b.y);
		case 'week':
			return dayRange(a, addDays(b, 6));
		case 'day':
			return dayRange(a, b);
		case 'hour': {
			const start = `${monthDay(a)}, ${a.y} ${timeOfDay(a)}`;
			if (a.y !== b.y || a.m !== b.m || a.d !== b.d) {
				return `${start} – ${monthDay(b)}, ${b.y} ${timeOfDay(b)}`;
			}
			return timeOfDay(a) === timeOfDay(b) ? start : `${start} – ${timeOfDay(b)}`;
		}
	}
}

export type DescribeOptions = {
	/** Cap on listed values per chip before collapsing the rest. */
	maxValues?: number;
	/** Past `maxValues`: `a, b +1 more`, or just the count (`3 values`). */
	overflow?: 'more' | 'count';
};

/** Human-readable summary, e.g. `Region: West, East; Product: A; Order Date: Jan – Mar 2024`. */
export function describeSelections(
	selections: readonly CrossFilterSelection[],
	options: DescribeOptions = {}
): string {
	return selections.map((s) => describeSelection(s, options)).join('; ');
}

/** `Sales › Region: West` for a selection in a named group. */
export function withGroupLabel(text: string, group: string | undefined): string {
	return group ? `${formatTitle(group)} › ${text}` : text;
}

function listValues(
	values: readonly string[],
	{ maxValues, overflow }: DescribeOptions,
	noun = 'values'
): string {
	if (maxValues === undefined || values.length <= maxValues) return values.join(', ');
	if (overflow === 'count') return `${values.length} ${noun}`;
	return `${values.slice(0, maxValues).join(', ')} +${values.length - maxValues} more`;
}

function tupleText(selection: CrossFilterTupleSelection, t: number, i: number): string {
	// The grain describes the first (axis) column only.
	return describeScalar(selection.tuples[t][i], i === 0 ? selection.grain : undefined);
}

// Marks are spelled out individually unless they form a full cross product, so a chip never implies unselected combinations.
export function describeSelection(
	selection: CrossFilterSelection,
	options: DescribeOptions = {}
): string {
	if (isRangeSelection(selection)) {
		return `${describeColumn(selection.columns[0].name)}: ${describeRange(selection.range, selection.grain)}`;
	}
	const names = selection.columns.map((c) => describeColumn(c.name));
	const perColumn = selection.columns.map(
		(_, i) => new Set(selection.tuples.map((_, t) => tupleText(selection, t, i)))
	);
	const combinations = perColumn.reduce((n, values) => n * values.size, 1);
	if (selection.columns.length === 1 || combinations === selection.tuples.length) {
		return names
			.map((name, i) => `${name}: ${listValues(Array.from(perColumn[i]), options)}`)
			.join('; ');
	}
	// Three or more columns is a table row; its first two values identify it.
	const isRow = selection.columns.length > 2;
	const shown = isRow ? 2 : selection.columns.length;
	const marks = selection.tuples.map((_, t) =>
		Array.from({ length: shown }, (_, i) => tupleText(selection, t, i)).join(' · ')
	);
	const prefix = isRow ? 'Rows' : names.join(' · ');
	return `${prefix}: ${listValues(marks, options, isRow ? 'selected' : 'values')}`;
}
