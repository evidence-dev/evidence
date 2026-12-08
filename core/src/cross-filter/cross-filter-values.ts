import { z } from 'zod';
import { escapeSqlValue, type SqlDialect, type TimestampKind } from '../sql-dialect';
import { isSqlSentinelChar } from '../interpolate-query-strings';

// Kept typed: quoting `3` as `'3'` errors on strict warehouses (BigQuery INT64 vs STRING).
// finite: JSON.parse('1e400') is Infinity, which would interpolate as a bare token.
const finiteNumberSchema = z.number().finite();

const safeStringSchema = z
	.string()
	.refine((s) => ![...s].some(isSqlSentinelChar), { message: 'Contains a reserved character' });

export const crossFilterScalarSchema = z.union([
	safeStringSchema,
	finiteNumberSchema,
	z.boolean(),
	z.null()
]);
export type CrossFilterScalar = z.infer<typeof crossFilterScalarSchema>;

// Column names land in identifier position, where no control or private-use character is legitimate.
const UNSAFE_COLUMN_NAME_CHARS = /[\u0000-\u001F\u007F-\u009F\uE000-\uF8FF]/;

// `raw` marks an alias equal to the bare source column, usable by peers before the source registers (SSR).
// `tz` says how a time-zone-aware column's values relate to its instants (`SqlDialect.timestampKind`).
export const crossFilterColumnSchema = z.object({
	name: z
		.string()
		.min(1)
		.refine((s) => !UNSAFE_COLUMN_NAME_CHARS.test(s), {
			message: 'Column names cannot contain control or private-use characters'
		}),
	raw: z.boolean().optional(),
	tz: z.enum(['utc', 'wall']).optional()
});
export type CrossFilterColumn = z.infer<typeof crossFilterColumnSchema>;

// Display-only hint so chips read `Feb 2024` without the URL carrying labels.
export const crossFilterGrainSchema = z.enum(['hour', 'day', 'week', 'month', 'quarter', 'year']);
export type CrossFilterGrain = z.infer<typeof crossFilterGrainSchema>;

// Tuples, not per-column sets, so `(Jan, A)` + `(Feb, B)` selects two marks rather than the cross product.
export const crossFilterTupleSelectionSchema = z
	.object({
		data: z.string().optional(),
		columns: z.array(crossFilterColumnSchema).min(1),
		tuples: z.array(z.array(crossFilterScalarSchema)).min(1),
		grain: crossFilterGrainSchema.optional()
	})
	.refine((selection) => selection.tuples.every((t) => t.length === selection.columns.length), {
		message: 'Every tuple must have one value per column'
	});
export type CrossFilterTupleSelection = z.infer<typeof crossFilterTupleSelectionSchema>;

const rangeBoundSchema = z.union([safeStringSchema, finiteNumberSchema]);

// `exclusiveEnd`: a bucket-snapped brush ends at the next bucket's start so raw timestamps in the last bucket match.
// `bucket`: the grain a `utc` column's brush snapped to, so SQL can end it on the session's bucket boundary.
export const crossFilterRangeSchema = z.object({
	from: rangeBoundSchema,
	to: rangeBoundSchema,
	exclusiveEnd: z.boolean().optional(),
	bucket: crossFilterGrainSchema.optional()
});
export type CrossFilterRange = z.infer<typeof crossFilterRangeSchema>;

export const crossFilterRangeSelectionSchema = z.object({
	data: z.string().optional(),
	columns: z.array(crossFilterColumnSchema).length(1),
	range: crossFilterRangeSchema,
	grain: crossFilterGrainSchema.optional()
});
export type CrossFilterRangeSelection = z.infer<typeof crossFilterRangeSelectionSchema>;

export const crossFilterSelectionSchema = z.union([
	crossFilterTupleSelectionSchema,
	crossFilterRangeSelectionSchema
]);
export type CrossFilterSelection = CrossFilterTupleSelection | CrossFilterRangeSelection;

// Code-unit order, independent of locale, so a key is stable across environments.
function compareCodeUnits(a: string, b: string): number {
	if (a === b) return 0;
	return a < b ? -1 : 1;
}

export function trimTrailingZeros(text: string): string {
	let end = text.length;
	while (end > 0 && text[end - 1] === '0') end--;
	return text.slice(0, end);
}

/** Identity of a selection: the set of fields it is on, order-independent. */
export function selectionKey(columns: readonly { name: string }[]): string {
	return columns
		.map((c) => c.name)
		.sort(compareCodeUnits)
		.join('\u0001');
}

/** A peer shows every selected field and highlights instead of filtering; tables only for their exact row shape. */
export function isPeer(
	selectionColumns: readonly { name: string }[],
	dimensions: readonly string[],
	rule: 'subset' | 'exact' = 'subset'
): boolean {
	if (dimensions.length === 0) return false;
	const names = selectionColumns.map((c) => c.name);
	if (!names.every((n) => dimensions.includes(n))) return false;
	return rule === 'subset' || names.length === dimensions.length;
}

export function isRangeSelection(
	selection: CrossFilterSelection
): selection is CrossFilterRangeSelection {
	return 'range' in selection;
}

export const crossFilterValueSchema = z.array(crossFilterSelectionSchema);
export type CrossFilterValue = z.infer<typeof crossFilterValueSchema>;

// The URL carries every value; around 3,000 it outgrows request limits and the page 414s.
export const MAX_CROSS_FILTER_VALUES = 1000;

/** One value per field of each selected tuple; a brushed range is one. */
export function selectionValueCount(selection: CrossFilterSelection): number {
	return isRangeSelection(selection) ? 1 : selection.tuples.length * selection.columns.length;
}

/** `selections` cut to `limit` values, keeping earlier selections (and earlier tuples) first. */
export function capSelections(
	selections: readonly CrossFilterSelection[],
	limit = MAX_CROSS_FILTER_VALUES
): { selections: CrossFilterSelection[]; truncated: boolean } {
	let remaining = limit;
	let truncated = false;
	const out: CrossFilterSelection[] = [];
	for (const selection of selections) {
		const count = selectionValueCount(selection);
		if (count <= remaining) {
			out.push(selection);
			remaining -= count;
			continue;
		}
		truncated = true;
		if (isRangeSelection(selection)) continue;
		const fit = Math.floor(remaining / selection.columns.length);
		if (fit === 0) continue;
		out.push({ ...selection, tuples: selection.tuples.slice(0, fit) });
		remaining -= fit * selection.columns.length;
	}
	return { selections: out, truncated };
}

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

const INEXACT_NUMBER_TYPE =
	/^(float|double|real|decimal|numeric|bignumeric|bigdecimal|money|smallmoney)/i;
const DATE_ONLY_TYPE = /^date(32)?$/i;
// Case-sensitive: ClickHouse `DateTime` is second precision, BigQuery `DATETIME` is µs.
const CLICKHOUSE_MS_DATETIME_TYPE = /^DateTime(\(.*\))?$|^DateTime64\([0-3](,.*)?\)$/;
const TYPE_WRAPPER = /^(Nullable|LowCardinality)\((.*)\)$/;

/**
 * Whether a result column's values still compare equal once read into JS and written back as a
 * literal. Floats, decimals and sub-millisecond timestamps can lose precision; arrays and maps
 * have no literal form.
 */
export function isExactMatchColumn(column: { jsType: string; clickhouseType?: string }): boolean {
	let type = (column.clickhouseType ?? '').trim();
	for (let m = TYPE_WRAPPER.exec(type); m; m = TYPE_WRAPPER.exec(type)) type = m[2].trim();
	switch (column.jsType) {
		case 'object':
			return false;
		case 'number':
			return !INEXACT_NUMBER_TYPE.test(type);
		case 'date':
			return DATE_ONLY_TYPE.test(type) || CLICKHOUSE_MS_DATETIME_TYPE.test(type);
		default:
			return true;
	}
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

export function renderScalarLiteral(value: CrossFilterScalar, dialect?: SqlDialect): string {
	if (value === null) return 'NULL';
	if (typeof value === 'number') return String(value);
	if (typeof value === 'boolean')
		return dialect?.booleanLiteral?.(value) ?? (value ? 'TRUE' : 'FALSE');
	return `'${escapeSqlValue(value, dialect)}'`;
}

const WALL_CLOCK_VALUE = /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}:\d{2}(?:\.\d+)?)?$/;

type Operand = { expr: string; literal: (value: Exclude<CrossFilterScalar, null>) => string };

// A plain literal is read in the session time zone, which only matches values the connector rendered in it.
function operand(expr: string, tz: TimestampKind | undefined, dialect?: SqlDialect): Operand {
	const plain = (value: Exclude<CrossFilterScalar, null>) => renderScalarLiteral(value, dialect);
	if (tz === 'wall' && dialect?.wallClockExpr) {
		return { expr: dialect.wallClockExpr(expr), literal: plain };
	}
	if (tz === 'utc' && dialect?.utcTimestampLiteral) {
		const utc = dialect.utcTimestampLiteral.bind(dialect);
		return {
			expr,
			literal: (value) =>
				typeof value === 'string' && WALL_CLOCK_VALUE.test(value)
					? utc(value.includes(' ') ? value : `${value} 00:00:00`)
					: plain(value)
		};
	}
	return { expr, literal: plain };
}

function renderEquality(op: Operand, value: CrossFilterScalar): string {
	if (value === null) return `${op.expr} IS NULL`;
	return `${op.expr} = ${op.literal(value)}`;
}

/** `IN (...)` for one column; an OR of ANDed equalities otherwise so each tuple matches as a whole. */
export function renderTuplePredicate(
	exprs: readonly string[],
	tuples: readonly (readonly CrossFilterScalar[])[],
	dialect?: SqlDialect,
	timeZones: readonly (TimestampKind | undefined)[] = []
): string | undefined {
	if (exprs.length === 0 || tuples.length === 0) return undefined;

	const seen = new Set<string>();
	const unique = tuples.filter((tuple) => {
		if (tuple.length !== exprs.length) return false;
		const key = tupleKey(tuple);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
	if (unique.length === 0) return undefined;

	const operands = exprs.map((expr, i) => operand(expr, timeZones[i], dialect));
	if (operands.length === 1) {
		const op = operands[0];
		const values = unique
			.map((t) => t[0])
			.filter((v): v is Exclude<CrossFilterScalar, null> => v !== null);
		const hasNull = values.length !== unique.length;
		const parts: string[] = [];
		if (values.length === 1) parts.push(renderEquality(op, values[0]));
		else if (values.length > 1) parts.push(`${op.expr} IN (${values.map(op.literal).join(', ')})`);
		if (hasNull) parts.push(`${op.expr} IS NULL`);
		return parts.length === 1 ? parts[0] : `(${parts.join(' OR ')})`;
	}

	const clauses = unique.map(
		(tuple) => `(${tuple.map((value, i) => renderEquality(operands[i], value)).join(' AND ')})`
	);
	return clauses.length === 1 ? clauses[0] : `(${clauses.join(' OR ')})`;
}

const DAY_MS = 86_400_000;
const MEAN_BUCKET_MS: Record<CrossFilterGrain, number> = {
	hour: DAY_MS / 24,
	day: DAY_MS,
	week: 7 * DAY_MS,
	month: 30.436875 * DAY_MS,
	quarter: 91.310625 * DAY_MS,
	year: 365.2425 * DAY_MS
};

/** A `YYYY-MM-DD[ HH:MM:SS[.f]]` bound as epoch ms, read as UTC so the browser's zone can't skew a span. */
function wallClockMs(value: string): number {
	const dateTime = value.includes(' ') ? value.replace(' ', 'T') : `${value}T00:00:00`;
	return Date.parse(`${dateTime}Z`);
}

// `to` was stepped in UTC, which misses a non-UTC session's bucket ends by up to days, but not by half a bucket.
function sessionBucketEnd(op: Operand, range: CrossFilterRange, dialect: SqlDialect) {
	if (!range.exclusiveEnd || !range.bucket) return undefined;
	// Only a date axis snaps to a bucket; a numeric range never reaches here, but its bounds are typed as numbers too.
	if (typeof range.from !== 'string' || typeof range.to !== 'string') return undefined;
	const span = wallClockMs(range.to) - wallClockMs(range.from);
	const count = Math.round(span / MEAN_BUCKET_MS[range.bucket]);
	return count >= 1 ? dialect.dateAdd(range.bucket, count, op.literal(range.from)) : undefined;
}

/** `expr` between the range bounds, honouring the half-open end of a bucket-snapped brush. */
export function renderRangePredicate(
	expr: string,
	range: CrossFilterRange,
	dialect?: SqlDialect,
	tz?: TimestampKind
): string {
	const op = operand(expr, tz, dialect);
	const upper = range.exclusiveEnd ? '<' : '<=';
	const end =
		(tz === 'utc' && dialect?.utcTimestampLiteral && sessionBucketEnd(op, range, dialect)) ||
		op.literal(range.to);
	return `(${op.expr} >= ${op.literal(range.from)} AND ${op.expr} ${upper} ${end})`;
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

// A consumer sharing only some of a selection's columns filters on what it has (as Tableau does).
export function projectTuples(
	tuples: readonly (readonly CrossFilterScalar[])[],
	keep: readonly number[]
): CrossFilterScalar[][] {
	const seen = new Set<string>();
	const out: CrossFilterScalar[][] = [];
	for (const tuple of tuples) {
		const projected = keep.map((i) => tuple[i]);
		const key = tupleKey(projected);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(projected);
	}
	return out;
}
