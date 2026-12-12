import { z } from 'zod';
import { escapeSqlValue, type SqlDialect, type TimestampKind } from '../sql-dialect';
import { isSqlSentinelChar } from '../interpolate-query-strings';
import { tupleKey } from './cross-filter-match';

export {
	compareScalars,
	hasTuple,
	isInRange,
	normalizeCrossFilterScalar,
	trimTrailingZeros,
	tupleKey,
	tuplesEqual
} from './cross-filter-match';

// Kept typed: quoting `3` as `'3'` errors on strict warehouses (BigQuery INT64 vs STRING).
// finite: JSON.parse('1e400') is Infinity, which would interpolate as a bare token.
// normal: ClickHouse's lexer rejects a subnormal literal (`5e-324`), which would fail every consumer's query.
export const MIN_NORMAL_NUMBER = 2.2250738585072014e-308;
export const isNormalNumber = (n: number) => n === 0 || Math.abs(n) >= MIN_NORMAL_NUMBER;
const finiteNumberSchema = z
	.number()
	.finite()
	.refine(isNormalNumber, { message: 'Number is too small to be a SQL literal' });

// Column and query names are identifiers; nothing a warehouse accepts comes near this. Values are
// not bounded one by one: the whole link is (`MAX_CROSS_FILTER_URL_LENGTH`), and `capSelections`
// writes only what fits, so a selection the page made always reloads.
export const MAX_CROSS_FILTER_NAME_LENGTH = 1024;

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
		.max(MAX_CROSS_FILTER_NAME_LENGTH)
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
		data: z.string().max(MAX_CROSS_FILTER_NAME_LENGTH).optional(),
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
	data: z.string().max(MAX_CROSS_FILTER_NAME_LENGTH).optional(),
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

// The most `?cross_filter=` JSON the page writes or reads; a longer link is refused before it is parsed.
export const MAX_CROSS_FILTER_URL_LENGTH = 64 * 1024;

/** One value per field of each selected tuple; a brushed range is one. */
export function selectionValueCount(selection: CrossFilterSelection): number {
	return isRangeSelection(selection) ? 1 : selection.tuples.length * selection.columns.length;
}

/**
 * `selections` cut to `limit` values and to `maxLength` characters of JSON, keeping earlier
 * selections (and earlier tuples) first — the shape the URL can carry and read back.
 */
export function capSelections(
	selections: readonly CrossFilterSelection[],
	limit = MAX_CROSS_FILTER_VALUES,
	maxLength = MAX_CROSS_FILTER_URL_LENGTH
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
	// Long values can outgrow the link within the value cap; drop from the end until it fits.
	// Sizes are measured once: an element removed from a JSON array frees its own text plus a comma.
	let size = JSON.stringify(out).length;
	while (out.length > 0 && size > maxLength) {
		truncated = true;
		const last = out[out.length - 1];
		if (isRangeSelection(last) || last.tuples.length <= 1) {
			size -= JSON.stringify(last).length + (out.length > 1 ? 1 : 0);
			out.pop();
			continue;
		}
		let keep = last.tuples.length;
		while (keep > 1 && size > maxLength) {
			keep -= 1;
			size -= JSON.stringify(last.tuples[keep]).length + 1;
		}
		out[out.length - 1] = { ...last, tuples: last.tuples.slice(0, keep) };
	}
	return { selections: out, truncated };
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
