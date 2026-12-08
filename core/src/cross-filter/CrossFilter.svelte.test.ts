// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { CrossFilter, crossFilterIdForGroup } from './CrossFilter.svelte';
import {
	isExactMatchColumn,
	normalizeCrossFilterScalar,
	renderTuplePredicate,
	renderRangePredicate,
	isInRange
} from './cross-filter-values';
import { describeRange, describeScalar, describeSelections } from './describe';
import { dateBucketEnd } from './date-bucket';
import {
	BigQueryDialect,
	ClickHouseDialect,
	CubeDialect,
	MotherDuckDialect,
	PostgresDialect,
	RedshiftDialect,
	SnowflakeDialect,
	SqlServerDialect,
	type SqlDialect
} from '../sql-dialect';
import { processColumnExpression } from '../user-components/common/sql-expression-utils';
import { FILTER_PENDING } from '../user-components/common/sql-options';

const clickhouse = new ClickHouseDialect();
const snowflake = new SnowflakeDialect();
const bigquery = new BigQueryDialect();
const postgres = new PostgresDialect();
const sqlserver = new SqlServerDialect();
const motherduck = new MotherDuckDialect();
const cube = new CubeDialect();

function makeFilter(url?: string, attributes: Record<string, unknown> = {}) {
	const writes: URL[] = [];
	const filter = new CrossFilter(
		{ id: 'cross_filter', userComponentName: 'cross_filter', attributes },
		{
			url: url ? () => new URL(url) : undefined,
			updateUrl: (u) => writes.push(u),
			projectSettings: undefined,
			language: undefined,
			dialect: () => clickhouse
		}
	);
	return { filter, writes };
}

const region = [{ name: 'region', raw: true }];

describe('crossFilterIdForGroup', () => {
	it('uses the bare id for the default group and namespaces named groups', () => {
		expect(crossFilterIdForGroup(undefined)).toBe('cross_filter');
		expect(crossFilterIdForGroup(true as never)).toBe('cross_filter');
		expect(crossFilterIdForGroup('cross_filter')).toBe('cross_filter');
		expect(crossFilterIdForGroup('sales')).toBe('cross_filter:sales');
	});
});

describe('CrossFilter.setFromScript (evidence.filters.set from a sandbox)', () => {
	const stateCols = [{ name: 'state' }];

	it('accepts a well-formed selection and strips unknown keys', () => {
		const { filter } = makeFilter();
		const error = filter.setFromScript([{ columns: stateCols, tuples: [['Maryland']], bogus: 1 }]);
		expect(error).toBeUndefined();
		expect(filter.selections).toEqual([{ columns: stateCols, tuples: [['Maryland']] }]);
		expect(filter.isTupleSelected(stateCols, ['Maryland'])).toBe(true);
	});

	it('treats null, undefined and [] as clear', () => {
		const { filter } = makeFilter();
		filter.setFromScript([{ columns: stateCols, tuples: [['Maryland']] }]);
		for (const empty of [null, undefined, []]) {
			filter.setFromScript([{ columns: stateCols, tuples: [['Maryland']] }]);
			expect(filter.setFromScript(empty)).toBeUndefined();
			expect(filter.hasSelections).toBe(false);
		}
	});

	it('rejects malformed values without touching the current selection', () => {
		const { filter } = makeFilter();
		filter.setFromScript([{ columns: stateCols, tuples: [['Maryland']] }]);
		const bad: unknown[] = [
			'Maryland',
			{ columns: stateCols, tuples: [['Maryland']] },
			[{ columns: stateCols }],
			[{ columns: stateCols, tuples: [['Maryland', 'extra']] }],
			[{ columns: [], tuples: [[]] }],
			[{ columns: stateCols, range: { from: 1 } }],
			[{ columns: stateCols, tuples: [[{ nested: true }]] }]
		];
		for (const value of bad) {
			const error = filter.setFromScript(value);
			expect(error, JSON.stringify(value)).toMatch(/expected an array of selections/);
			expect(filter.selections).toEqual([{ columns: stateCols, tuples: [['Maryland']] }]);
		}
	});
});

describe('normalizeCrossFilterScalar', () => {
	it('keeps numbers and booleans typed', () => {
		expect(normalizeCrossFilterScalar(3)).toBe(3);
		expect(normalizeCrossFilterScalar(true)).toBe(true);
		expect(normalizeCrossFilterScalar(null)).toBeNull();
		expect(normalizeCrossFilterScalar(undefined)).toBeUndefined();
	});

	it('renders dates as wall-clock strings, dropping a midnight time', () => {
		expect(normalizeCrossFilterScalar(new Date('2024-03-01T00:00:00Z'))).toBe('2024-03-01');
		expect(normalizeCrossFilterScalar(new Date('2024-03-01T13:45:10Z'))).toBe(
			'2024-03-01 13:45:10'
		);
		expect(normalizeCrossFilterScalar('2024-03-01T00:00:00.000Z')).toBe('2024-03-01');
		expect(normalizeCrossFilterScalar('2024-03-01 09:30:00')).toBe('2024-03-01 09:30:00');
		expect(normalizeCrossFilterScalar('2024-03-01')).toBe('2024-03-01');
		expect(normalizeCrossFilterScalar('West')).toBe('West');
	});

	it('converts an offset timestamp to the UTC wall clock a Date of the same instant gets', () => {
		const instant = '2024-03-01T02:15:10.123456+05:30';
		expect(normalizeCrossFilterScalar(instant)).toBe('2024-02-29 20:45:10.123456');
		expect(normalizeCrossFilterScalar('2024-03-01T20:00:00-0800')).toBe('2024-03-02 04:00:00');
		expect(normalizeCrossFilterScalar('2024-03-01T05:30:00+05:30')).toBe('2024-03-01');
		expect(normalizeCrossFilterScalar('2024-03-01T13:45:10+00:00')).toBe(
			normalizeCrossFilterScalar(new Date('2024-03-01T13:45:10Z'))
		);
	});

	it('keeps sub-second precision so a clicked event still matches its own row', () => {
		const a = normalizeCrossFilterScalar('2024-03-01T13:45:10.250Z');
		const b = normalizeCrossFilterScalar(new Date('2024-03-01T13:45:10.500Z'));
		expect(a).toBe('2024-03-01 13:45:10.25');
		expect(b).toBe('2024-03-01 13:45:10.5');
		expect(a).not.toBe(b);
		expect(String(a) < String(b)).toBe(true);
		expect(String(normalizeCrossFilterScalar('2024-03-01 13:45:10')) < String(a)).toBe(true);
		expect(describeScalar(a as string)).toBe('Mar 1, 2024 1 pm');
	});
});

describe('isExactMatchColumn', () => {
	it.each([
		['number', 'Int64'],
		['number', 'Nullable(UInt32)'],
		['number', 'int8'],
		['number', 'INT64'],
		['number', 'fixed'],
		['string', 'LowCardinality(Nullable(String))'],
		['boolean', 'Bool'],
		['date', 'Date'],
		['date', 'Date32'],
		['date', 'date'],
		['date', 'DATE'],
		['date', "DateTime('UTC')"],
		['date', 'Nullable(DateTime64(3))']
	])('keys a %s column of type %s', (jsType, clickhouseType) => {
		expect(isExactMatchColumn({ jsType, clickhouseType })).toBe(true);
	});

	it.each([
		['number', 'Float32'],
		['number', 'Nullable(Float64)'],
		['number', 'Decimal(38, 10)'],
		['number', 'float8'],
		['number', 'numeric'],
		['number', 'real'],
		['number', 'NUMERIC'],
		['number', 'BIGNUMERIC'],
		['number', 'DOUBLE'],
		['number', 'money'],
		['date', 'DateTime64(6)'],
		['date', 'timestamp'],
		['date', 'timestamptz'],
		['date', 'timestamp_ntz'],
		['date', 'DATETIME'],
		['date', 'datetime2'],
		['object', 'Array(String)']
	])('leaves a %s column of type %s out of the default key', (jsType, clickhouseType) => {
		expect(isExactMatchColumn({ jsType, clickhouseType })).toBe(false);
	});
});

describe('renderTuplePredicate', () => {
	it('collapses single-column selections to IN and keeps scalar types', () => {
		expect(renderTuplePredicate(['region'], [['West']], clickhouse)).toBe("region = 'West'");
		expect(renderTuplePredicate(['region'], [['West'], ['East']], clickhouse)).toBe(
			"region IN ('West', 'East')"
		);
		expect(renderTuplePredicate(['n'], [[1], [2]], clickhouse)).toBe('n IN (1, 2)');
		expect(renderTuplePredicate(['ok'], [[true]], clickhouse)).toBe('ok = TRUE');
	});

	it('compares T-SQL bit columns with 1/0, since T-SQL has no TRUE literal', () => {
		expect(renderTuplePredicate(['ok'], [[true], [false], [null]], sqlserver)).toBe(
			'(ok IN (1, 0) OR ok IS NULL)'
		);
	});

	it('handles nulls with IS NULL', () => {
		expect(renderTuplePredicate(['region'], [[null]], clickhouse)).toBe('region IS NULL');
		expect(renderTuplePredicate(['region'], [['West'], [null]], clickhouse)).toBe(
			"(region = 'West' OR region IS NULL)"
		);
	});

	it('matches multi-column tuples as a whole, not as a cross product', () => {
		expect(
			renderTuplePredicate(
				['month', 'product'],
				[
					['Jan', 'A'],
					['Feb', 'B']
				],
				clickhouse
			)
		).toBe("((month = 'Jan' AND product = 'A') OR (month = 'Feb' AND product = 'B'))");
	});

	it('escapes string values for the consuming dialect', () => {
		expect(renderTuplePredicate(['name'], [["O'Brien"]], postgres)).toBe("name = 'O''Brien'");
		expect(renderTuplePredicate(['name'], [["O'Brien"]], clickhouse)).toBe("name = 'O\\'Brien'");
		expect(renderTuplePredicate(['name'], [["O'Brien"]], snowflake)).toBe("name = 'O\\'Brien'");
	});

	it('dedupes tuples', () => {
		expect(renderTuplePredicate(['region'], [['West'], ['West']], clickhouse)).toBe(
			"region = 'West'"
		);
	});

	it('spells utc values as instants the session time zone cannot shift', () => {
		const clicked = [['2024-03-01 05:00:00'], ['2024-03-02'], [null]];
		expect(renderTuplePredicate(['ts'], clicked, postgres, ['utc'])).toBe(
			"(ts IN ('2024-03-01 05:00:00+00'::timestamptz, '2024-03-02 00:00:00+00'::timestamptz) OR ts IS NULL)"
		);
		expect(renderTuplePredicate(['ts'], [['2024-03-01 05:00:00.25']], motherduck, ['utc'])).toBe(
			"ts = '2024-03-01 05:00:00.25+00'::TIMESTAMPTZ"
		);
		expect(
			renderTuplePredicate(['ts', 'n'], [['2024-03-01 08:30:00', 3]], snowflake, ['utc'])
		).toBe("(ts = '2024-03-01 08:30:00 +00:00'::TIMESTAMP_LTZ AND n = 3)");
		expect(renderTuplePredicate(['ts'], [['West']], postgres, ['utc'])).toBe("ts = 'West'");
	});

	it('compares a wall-clock column by its own offset', () => {
		expect(renderTuplePredicate(['ts'], [['2024-03-01 00:30:00']], snowflake, ['wall'])).toBe(
			"CAST(ts AS TIMESTAMP_NTZ) = '2024-03-01 00:30:00'"
		);
	});

	it('leaves SQL unchanged on dialects whose plain literals already match', () => {
		for (const dialect of [clickhouse, bigquery, sqlserver]) {
			expect(renderTuplePredicate(['ts'], [['2024-03-01 05:00:00']], dialect, ['utc'])).toBe(
				renderTuplePredicate(['ts'], [['2024-03-01 05:00:00']], dialect)
			);
		}
	});
});

describe('SqlDialect.timestampKind', () => {
	it('flags only the types whose values a plain literal misreads off UTC', () => {
		const kinds = (dialect: SqlDialect, types: string[]) =>
			types.map((t) => dialect.timestampKind?.(t));
		expect(kinds(snowflake, ['timestamp_ltz', 'timestamp_tz', 'timestamp_ntz', 'date'])).toEqual([
			'utc',
			'wall',
			undefined,
			undefined
		]);
		expect(kinds(postgres, ['TIMESTAMPTZ', 'TIMESTAMP', 'DATE'])).toEqual([
			'utc',
			undefined,
			undefined
		]);
		expect(kinds(new RedshiftDialect(), ['TIMESTAMPTZ'])).toEqual(['utc']);
		expect(kinds(motherduck, ['TIMESTAMPTZ', 'TIMESTAMP'])).toEqual(['utc', undefined]);
		expect(kinds(cube, ['TIMESTAMPTZ'])).toEqual([undefined]);
		expect(kinds(clickhouse, ["DateTime('America/New_York')"])).toEqual([undefined]);
	});
});

describe('renderRangePredicate / isInRange', () => {
	it('renders inclusive and half-open spans with typed literals', () => {
		expect(renderRangePredicate('x', { from: 1, to: 5 }, clickhouse)).toBe('(x >= 1 AND x <= 5)');
		expect(
			renderRangePredicate(
				'd',
				{ from: '2024-01-01', to: '2024-04-01', exclusiveEnd: true },
				clickhouse
			)
		).toBe("(d >= '2024-01-01' AND d < '2024-04-01')");
	});

	it('escapes string bounds', () => {
		expect(renderRangePredicate('d', { from: "a'b", to: 'z' }, clickhouse)).toBe(
			"(d >= 'a\\'b' AND d <= 'z')"
		);
	});

	it('ends a bucketed brush on a utc column a whole number of session buckets after its start', () => {
		// Tokyo's February starts 2024-01-31 15:00Z; stepping that a month in UTC overshoots to March 2.
		const february = {
			from: '2024-01-31 15:00:00',
			to: '2024-03-02 15:00:00',
			exclusiveEnd: true,
			bucket: 'month' as const
		};
		expect(renderRangePredicate('ts', february, postgres, 'utc')).toBe(
			"(ts >= '2024-01-31 15:00:00+00'::timestamptz AND ts < '2024-01-31 15:00:00+00'::timestamptz + (1 * INTERVAL '1 month'))"
		);
		// New York's March ends at 04:00Z after DST starts; the UTC step lands an hour into April.
		const marchToApril = {
			from: '2024-03-01 05:00:00',
			to: '2024-05-01 05:00:00',
			exclusiveEnd: true,
			bucket: 'month' as const
		};
		expect(renderRangePredicate('ts', marchToApril, snowflake, 'utc')).toBe(
			"(ts >= '2024-03-01 05:00:00 +00:00'::TIMESTAMP_LTZ AND ts < DATEADD('MONTH', 2, '2024-03-01 05:00:00 +00:00'::TIMESTAMP_LTZ))"
		);
		expect(renderRangePredicate('ts', { ...february, bucket: undefined }, postgres, 'utc')).toBe(
			"(ts >= '2024-01-31 15:00:00+00'::timestamptz AND ts < '2024-03-02 15:00:00+00'::timestamptz)"
		);
		expect(renderRangePredicate('ts', february, postgres)).toBe(
			"(ts >= '2024-01-31 15:00:00' AND ts < '2024-03-02 15:00:00')"
		);
	});

	it('compares a wall-clock column by its own offset, end as drawn', () => {
		expect(
			renderRangePredicate(
				'ts',
				{ from: '2024-03-01', to: '2024-04-01', exclusiveEnd: true, bucket: 'month' },
				snowflake,
				'wall'
			)
		).toBe(
			"(CAST(ts AS TIMESTAMP_NTZ) >= '2024-03-01' AND CAST(ts AS TIMESTAMP_NTZ) < '2024-04-01')"
		);
	});

	it('compares numbers numerically and dates as wall-clock strings', () => {
		expect(isInRange(10, { from: 9, to: 11 })).toBe(true);
		expect(isInRange(100, { from: 9, to: 11 })).toBe(false);
		const q1 = { from: '2024-01-01', to: '2024-04-01', exclusiveEnd: true };
		expect(isInRange('2024-03-31 23:59:59', q1)).toBe(true);
		expect(isInRange('2024-04-01', q1)).toBe(false);
		expect(isInRange('2024-04-01', { from: '2024-01-01', to: '2024-04-01' })).toBe(true);
		expect(isInRange(null, q1)).toBe(false);
	});
});

describe('dateBucketEnd', () => {
	it('advances a bucket start by one grain', () => {
		expect(dateBucketEnd('2024-01-01', 'month')).toBe('2024-02-01');
		expect(dateBucketEnd('2024-12-01', 'month')).toBe('2025-01-01');
		expect(dateBucketEnd('2024-10-01', 'quarter')).toBe('2025-01-01');
		expect(dateBucketEnd('2024-02-26', 'week')).toBe('2024-03-04');
		expect(dateBucketEnd(new Date('2024-02-28T00:00:00Z'), 'day')).toBe('2024-02-29');
		expect(dateBucketEnd('2024-01-01', 'year')).toBe('2025-01-01');
		expect(dateBucketEnd('2024-01-01 23:00:00', 'hour')).toBe('2024-01-02');
	});

	it('returns undefined for non-temporal grains and non-dates', () => {
		expect(dateBucketEnd('2024-01-01', 'day of week')).toBeUndefined();
		expect(dateBucketEnd('2024-01-01', undefined)).toBeUndefined();
		expect(dateBucketEnd(42, 'month')).toBeUndefined();
		expect(dateBucketEnd('West', 'month')).toBeUndefined();
	});
});

describe('CrossFilter — range selection', () => {
	const month = { name: 'month', raw: true };

	it('replaces a tuple selection, round-trips through the URL and renders a predicate', () => {
		const { filter, writes } = makeFilter('https://x.test/page');
		filter.toggleTuple('orders', [month], ['2024-01-01'], { multi: false });
		filter.setRangeSelection(
			'orders',
			month,
			{ from: '2024-01-01', to: '2024-04-01', exclusiveEnd: true },
			'month'
		);
		expect(filter.selections).toHaveLength(1);
		expect(filter.tupleSelectionFor([month])).toBeUndefined();
		expect(filter.rangeSelectionFor([month])?.range.to).toBe('2024-04-01');

		const raw = writes.at(-1)!.searchParams.get('cross_filter')!;
		const restored = makeFilter(`https://x.test/page?cross_filter=${encodeURIComponent(raw)}`);
		expect(restored.filter.selections).toEqual(filter.selections);

		expect(restored.filter.predicateSqlFor({ data: 'orders' }, clickhouse)).toBe(
			"(month >= '2024-01-01' AND month < '2024-04-01')"
		);
		expect(
			restored.filter.predicateSqlFor({ dimensions: ['month'], data: 'orders' })
		).toBeUndefined();
		expect(describeSelections(restored.filter.selections)).toBe('Month: Jan – Mar 2024');
	});

	it('resolves the range column through the consumer’s own expression', () => {
		const { filter } = makeFilter();
		filter.registerSource({
			data: 'orders',
			columns: { month: "date_trunc('month', order_date)" }
		});
		filter.setRangeSelection('orders', { name: 'month' }, { from: '2024-01-01', to: '2024-03-01' });
		expect(filter.predicateSqlFor({ data: 'orders' }, clickhouse)).toBe(
			"((date_trunc('month', order_date)) >= '2024-01-01' AND (date_trunc('month', order_date)) <= '2024-03-01')"
		);
		expect(filter.predicateSqlFor({ data: 'customers' }, clickhouse)).toBeUndefined();
	});

	it('a following plain click starts a fresh tuple selection', () => {
		const { filter } = makeFilter();
		filter.setRangeSelection('orders', month, { from: 1, to: 3 });
		filter.toggleTuple('orders', [month], [5], { multi: true });
		expect(filter.tupleSelectionFor([month])?.tuples).toEqual([[5]]);
		expect(filter.rangeSelectionFor([month])).toBeUndefined();
	});

	it('rejects malformed ranges from the URL', () => {
		for (const raw of [
			'[{"source":"c","columns":[{"name":"m"}],"range":{"from":1}}]',
			'[{"source":"c","columns":[{"name":"m"},{"name":"n"}],"range":{"from":1,"to":2}}]',
			'[{"source":"c","columns":[{"name":"m"}],"range":{"from":null,"to":2}}]',
			'[{"data":"o","columns":[{"name":"m","raw":true}],"range":{"from":-1e309,"to":1e309}}]'
		]) {
			const { filter } = makeFilter(`https://x.test/page?cross_filter=${encodeURIComponent(raw)}`);
			expect(filter.value).toBeUndefined();
		}
	});
});

describe('CrossFilter — selection state', () => {
	it('plain click selects one mark; clicking it again clears', () => {
		const { filter } = makeFilter();
		filter.toggleTuple('orders', region, ['West'], { multi: false });
		expect(filter.tupleSelectionFor(region)?.tuples).toEqual([['West']]);
		filter.toggleTuple('orders', region, ['East'], { multi: false });
		expect(filter.tupleSelectionFor(region)?.tuples).toEqual([['East']]);
		filter.toggleTuple('orders', region, ['East'], { multi: false });
		expect(filter.value).toBeUndefined();
	});

	it('modifier click toggles membership', () => {
		const { filter } = makeFilter();
		filter.toggleTuple('orders', region, ['West'], { multi: true });
		filter.toggleTuple('orders', region, ['East'], { multi: true });
		expect(filter.tupleSelectionFor(region)?.tuples).toEqual([['West'], ['East']]);
		filter.toggleTuple('orders', region, ['West'], { multi: true });
		expect(filter.tupleSelectionFor(region)?.tuples).toEqual([['East']]);
		expect(filter.isTupleSelected(region, ['East'])).toBe(true);
		expect(filter.isTupleSelected(region, ['West'])).toBe(false);
	});

	it('keeps selections on different fields independent and shares one field between components', () => {
		const { filter } = makeFilter();
		filter.toggleTuple('orders', region, ['West'], { multi: false });
		filter.toggleTuple('orders', [{ name: 'state', raw: true }], ['TX'], { multi: false });
		expect(filter.selections).toHaveLength(2);
		// A second component on `region` edits the same selection rather than adding one.
		filter.toggleTuple('orders', region, ['East'], { multi: true });
		expect(filter.tupleSelectionFor(region)?.tuples).toEqual([['West'], ['East']]);
		filter.clearSelection(region);
		expect(filter.selections.map((s) => s.columns[0].name)).toEqual(['state']);
		filter.clearAll();
		expect(filter.value).toBeUndefined();
	});

	it('re-aligns a selection made with the same fields in another order', () => {
		const { filter } = makeFilter();
		const pc = [{ name: 'product' }, { name: 'channel' }];
		const cp = [{ name: 'channel' }, { name: 'product' }];
		filter.toggleTuple('orders', pc, ['A', 'Web'], { multi: true });
		filter.toggleTuple('orders', cp, ['Retail', 'B'], { multi: true });
		expect(filter.selections).toHaveLength(1);
		expect(filter.tupleSelectionFor(pc)).toMatchObject({
			columns: cp,
			tuples: [
				['Web', 'A'],
				['Retail', 'B']
			]
		});
	});

	it('drops a legacy source key from the URL', () => {
		const raw =
			'[{"source":"12-0","data":"orders","columns":[{"name":"region","raw":true}],"tuples":[["West"]]}]';
		const { filter } = makeFilter(`https://x.test/page?cross_filter=${encodeURIComponent(raw)}`);
		expect(filter.selections).toEqual([{ data: 'orders', columns: region, tuples: [['West']] }]);
	});

	it('carries the source grain, not per-value labels, and formats dates from it', () => {
		const { filter, writes } = makeFilter('https://x.test/page');
		const month = [{ name: 'month', raw: true }];
		filter.toggleTuple('orders', month, ['2024-02-01'], { multi: true, grain: 'month' });
		filter.toggleTuple('orders', month, ['2024-03-01'], { multi: true, grain: 'month' });
		expect(describeSelections(filter.selections)).toBe('Month: Feb 2024, Mar 2024');

		const raw = writes.at(-1)!.searchParams.get('cross_filter')!;
		expect(raw).not.toContain('Feb');
		const restored = makeFilter(`https://x.test/page?cross_filter=${encodeURIComponent(raw)}`);
		expect(restored.filter.tupleSelectionFor(month)?.grain).toBe('month');
		expect(describeSelections(restored.filter.selections)).toBe('Month: Feb 2024, Mar 2024');

		// The field keeps its grain across a plain click; without one a bare date is a day.
		filter.toggleTuple('orders', month, ['2024-05-01'], { multi: false });
		expect(describeSelections(filter.selections)).toBe('Month: May 2024');
		const fresh = makeFilter().filter;
		fresh.toggleTuple('orders', month, ['2024-05-01'], { multi: false });
		expect(describeSelections(fresh.selections)).toBe('Month: May 1, 2024');
	});

	it('a selection on other fields is a separate selection', () => {
		const { filter } = makeFilter();
		filter.toggleTuple('orders', region, ['West'], { multi: true });
		filter.toggleTuple('orders', [{ name: 'product', raw: true }], ['A'], {
			multi: true
		});
		expect(filter.selections).toHaveLength(2);
		expect(filter.selectionFor([{ name: 'product' }])).toMatchObject({
			columns: [{ name: 'product', raw: true }],
			tuples: [['A']]
		});
	});
});

describe('CrossFilter — URL persistence', () => {
	it('writes selections to the URL and restores them', () => {
		const { filter, writes } = makeFilter('https://x.test/page');
		filter.toggleTuple('orders', region, ['West'], { multi: false });
		expect(writes).toHaveLength(1);
		const raw = writes[0].searchParams.get('cross_filter');
		expect(raw).toBeTruthy();

		const restored = makeFilter(`https://x.test/page?cross_filter=${encodeURIComponent(raw!)}`);
		expect(restored.filter.selections).toEqual([
			{ data: 'orders', columns: region, tuples: [['West']] }
		]);
	});

	it("restores a column's time zone and a brush's bucket, and reads links without them as before", () => {
		const range = { from: '2024-03-01 05:00:00', to: '2024-04-01 05:00:00', exclusiveEnd: true };
		const link = (column: object, extra: object = {}) =>
			`https://x.test/page?cross_filter=${encodeURIComponent(
				JSON.stringify([{ data: 'orders', columns: [column], range: { ...range, ...extra } }])
			)}`;
		const tzAware = makeFilter(link({ name: 'ts', raw: true, tz: 'utc' }, { bucket: 'month' }));
		expect(tzAware.filter.predicateSqlFor({ data: 'orders' }, postgres)).toBe(
			"(ts >= '2024-03-01 05:00:00+00'::timestamptz AND ts < '2024-03-01 05:00:00+00'::timestamptz + (1 * INTERVAL '1 month'))"
		);
		const old = makeFilter(link({ name: 'ts', raw: true }));
		expect(old.filter.predicateSqlFor({ data: 'orders' }, postgres)).toBe(
			"(ts >= '2024-03-01 05:00:00' AND ts < '2024-04-01 05:00:00')"
		);
	});

	it("reads another query's timestamp by its own type, so a text column of that name stays a plain string", () => {
		const { filter } = makeFilter(
			`https://x.test/page?cross_filter=${encodeURIComponent(
				JSON.stringify([
					{
						data: 'orders',
						columns: [{ name: 'ts', raw: true, tz: 'utc' }],
						tuples: [['2024-03-01 05:00:00']]
					}
				])
			)}`
		);
		const instant = "ts = '2024-03-01 05:00:00+00'::timestamptz";
		const plain = "ts = '2024-03-01 05:00:00'";
		expect(filter.predicateSqlFor({ data: 'orders' }, postgres)).toBe(instant);
		expect(filter.predicateSqlFor({ data: 'orders', tableColumns: ['ts'] }, postgres)).toBe(
			instant
		);
		expect(filter.predicateSqlFor({ data: 'events', tableColumns: ['ts'] }, postgres)).toBe(plain);
		const typed = (type: string) => ({
			data: 'events',
			tableColumns: ['ts'],
			tableColumnType: (name: string) => (name === 'ts' ? type : undefined)
		});
		expect(filter.predicateSqlFor(typed('timestamp with time zone'), postgres)).toBe(instant);
		expect(filter.predicateSqlFor(typed('TEXT'), postgres)).toBe(plain);
		const text = [
			processColumnExpression({ value: "to_char(ts, 'YYYY-MM-DD HH24:MI:SS') as ts" }, postgres)
		];
		expect(filter.predicateSqlFor({ data: 'orders', columns: text }, postgres)).toBe(
			"(to_char(ts, 'YYYY-MM-DD HH24:MI:SS')) = '2024-03-01 05:00:00'"
		);
	});

	it('clearing removes the param', () => {
		const { filter, writes } = makeFilter('https://x.test/page');
		filter.toggleTuple('orders', region, ['West'], { multi: false });
		filter.clearAll();
		expect(writes.at(-1)?.searchParams.has('cross_filter')).toBe(false);
	});

	it('ignores malformed or mis-shaped URL values instead of crashing', () => {
		for (const raw of [
			'{"region":"West"}',
			'[{"source":"c","columns":[{"name":"region"}],"tuples":[["a","b"]]}]',
			'[{"columns":[],"tuples":[]}]',
			'not json',
			'[1,2]',
			// JSON.parse turns an overflowing number into Infinity, which would render as a bare token.
			'[{"data":"o","columns":[{"name":"amount","raw":true}],"tuples":[[1e309]]}]'
		]) {
			const { filter } = makeFilter(`https://x.test/page?cross_filter=${encodeURIComponent(raw)}`);
			expect(filter.value).toBeUndefined();
			expect(filter.templateValues.filter).toBe('1=1');
		}
	});
});

describe('CrossFilter — predicate for a consumer', () => {
	function withSelection(url?: string) {
		const { filter } = makeFilter(url);
		filter.toggleTuple('orders', region, ['West'], { multi: true });
		filter.toggleTuple('orders', region, ['East'], { multi: true });
		return filter;
	}

	it('waits (pending) while metadata that could resolve the column is still loading', () => {
		const filter = withSelection();
		// A consumer on another data source whose columns are not yet described.
		expect(
			filter.predicateSqlFor({ data: 'returns', tableColumns: FILTER_PENDING }, clickhouse)
		).toBe(FILTER_PENDING);
		// Once described, the column resolves (or the selection is skipped for good).
		expect(
			filter.predicateSqlFor({ data: 'returns', tableColumns: ['region', 'amount'] }, clickhouse)
		).toBe("region IN ('West', 'East')");
		expect(
			filter.predicateSqlFor({ data: 'returns', tableColumns: ['amount'] }, clickhouse)
		).toBeUndefined();
		// Pending metadata never delays the consumer's own SELECT list.
		const own = [processColumnExpression({ value: 'region' }, clickhouse)];
		expect(
			filter.predicateSqlFor(
				{ data: 'returns', tableColumns: FILTER_PENDING, columns: own },
				clickhouse
			)
		).toBe("region IN ('West', 'East')");
		// `{{ cross_filter.filter }}` has no consumer metadata and is never pending.
		expect(filter.templateValues.filter).toBe("region IN ('West', 'East')");
	});

	it('waits for metadata before trusting a raw name on the same data, so a stale link never queries a missing column', () => {
		const { filter } = makeFilter(
			`https://x.test/p?cross_filter=${encodeURIComponent(
				JSON.stringify([
					{ data: 'products', columns: [{ name: 'region', raw: true }], tuples: [['West']] }
				])
			)}`
		);
		expect(
			filter.predicateSqlFor({ data: 'products', tableColumns: FILTER_PENDING }, clickhouse)
		).toBe(FILTER_PENDING);
		expect(
			filter.predicateSqlFor({ data: 'products', tableColumns: ['category', 'cost'] }, clickhouse)
		).toBeUndefined();
		// With no metadata that could ever answer, the raw name is still the only route.
		expect(filter.predicateSqlFor({ data: 'products' }, clickhouse)).toBe("region = 'West'");
	});

	it('peers highlight instead of filtering: any component showing the selected fields', () => {
		const filter = withSelection();
		// The selecting chart, a second chart on region, and a chart on region × channel are all peers.
		expect(
			filter.predicateSqlFor({ dimensions: ['region'], data: 'orders' }, clickhouse)
		).toBeUndefined();
		expect(
			filter.predicateSqlFor({ dimensions: ['region', 'channel'], data: 'returns' }, clickhouse)
		).toBeUndefined();
		// A table only matches its exact row shape; a KPI has no dimensions. Both filter.
		expect(
			filter.predicateSqlFor(
				{ dimensions: ['region', 'channel'], peerRule: 'exact', data: 'orders' },
				clickhouse
			)
		).toBe("region IN ('West', 'East')");
		expect(filter.predicateSqlFor({ dimensions: [], data: 'orders' }, clickhouse)).toBe(
			"region IN ('West', 'East')"
		);
		expect(filter.predicateSqlFor({ data: 'orders' }, clickhouse)).toBe(
			"region IN ('West', 'East')"
		);
	});

	it('uses the consumer’s own expression when it selects the same alias', () => {
		const { filter } = makeFilter();
		const consumerColumns = [
			processColumnExpression({ value: 'order_date', dateGrain: 'month' }, clickhouse)
		];
		const alias = consumerColumns[0].alias;
		filter.toggleTuple('orders', [{ name: alias }], ['2024-03-01'], { multi: false });
		expect(filter.predicateSqlFor({ data: 'orders', columns: consumerColumns }, clickhouse)).toBe(
			`(${consumerColumns[0].sqlWithoutAlias}) = '2024-03-01'`
		);
	});

	it('uses the source’s registered expression for peers on the same data', () => {
		const { filter } = makeFilter();
		filter.registerSource({
			data: 'orders',
			columns: { order_date_month: 'toStartOfMonth(order_date)' }
		});
		filter.toggleTuple('orders', [{ name: 'order_date_month' }], ['2024-03-01'], {
			multi: false
		});
		expect(filter.predicateSqlFor({ data: 'orders' }, clickhouse)).toBe(
			"(toStartOfMonth(order_date)) = '2024-03-01'"
		);
		// A peer on the same field highlights instead.
		expect(
			filter.predicateSqlFor({ dimensions: ['order_date_month'], data: 'orders' }, clickhouse)
		).toBeUndefined();
		// A different table can't reuse the expression and has no catalog: nothing applies.
		expect(filter.predicateSqlFor({ data: 'customers' }, clickhouse)).toBeUndefined();
	});

	it('applies only the columns the consumer’s table has, per the catalog', () => {
		const { filter } = makeFilter();
		filter.toggleTuple(
			'orders',
			[
				{ name: 'month', raw: true },
				{ name: 'product', raw: true }
			],
			['Jan', 'A'],
			{ multi: true }
		);
		filter.toggleTuple(
			'orders',
			[
				{ name: 'month', raw: true },
				{ name: 'product', raw: true }
			],
			['Feb', 'A'],
			{ multi: true }
		);
		expect(
			filter.predicateSqlFor({ data: 'inventory', tableColumns: ['product', 'qty'] }, clickhouse)
		).toBe("product = 'A'");
		expect(
			filter.predicateSqlFor({ data: 'other', tableColumns: ['qty'] }, clickhouse)
		).toBeUndefined();
	});

	it('resolves catalog columns case-insensitively on case-folding warehouses', () => {
		const filter = withSelection();
		expect(filter.predicateSqlFor({ data: 'other', tableColumns: ['REGION'] }, snowflake)).toBe(
			"REGION IN ('West', 'East')"
		);
		expect(
			filter.predicateSqlFor({ data: 'other', tableColumns: ['REGION'] }, clickhouse)
		).toBeUndefined();
	});

	it('quotes a lowercase catalog column on Snowflake, where a bare name would fold to uppercase', () => {
		const filter = withSelection();
		expect(filter.predicateSqlFor({ data: 'other', tableColumns: ['region'] }, snowflake)).toBe(
			`"region" IN ('West', 'East')`
		);
		expect(filter.predicateSqlFor({ data: 'other', tableColumns: ['region'] }, postgres)).toBe(
			"region IN ('West', 'East')"
		);
		expect(filter.predicateSqlFor({ data: 'orders' }, snowflake)).toBe(
			"region IN ('West', 'East')"
		);
	});

	it('falls back to the raw alias only on the same data, and never trusts SQL in names', () => {
		const { filter } = makeFilter(
			`https://x.test/p?cross_filter=${encodeURIComponent(
				JSON.stringify([
					{
						data: 'orders',
						columns: [{ name: "region = 'x' OR 1=1 --", raw: true }],
						tuples: [['West']]
					},
					{
						data: 'orders',
						columns: [{ name: 'back\\slash', raw: true }],
						tuples: [['West']]
					}
				])
			)}`
		);
		expect(filter.predicateSqlFor({ data: 'orders' }, clickhouse)).toBe(
			`"region = 'x' OR 1=1 --" = 'West'`
		);
		expect(filter.predicateSqlFor({ data: 'orders' }, bigquery)).toBe(
			"`region = 'x' OR 1=1 --` = 'West'"
		);
		// Postgres treats a backslash in a quoted identifier literally, so it is safe there.
		expect(filter.predicateSqlFor({ data: 'orders' }, postgres)).toBe(
			`"region = 'x' OR 1=1 --" = 'West' AND "back\\slash" = 'West'`
		);
		expect(filter.predicateSqlFor({ data: 'other' }, clickhouse)).toBeUndefined();
	});

	it('never resolves a URL name to an Object.prototype member of the registered columns', () => {
		const names = ['constructor', 'toString', '__proto__', 'hasOwnProperty'];
		const { filter } = makeFilter(
			`https://x.test/p?cross_filter=${encodeURIComponent(
				JSON.stringify(
					names.map((name) => ({ data: 'orders', columns: [{ name }], tuples: [['x']] }))
				)
			)}`
		);
		filter.registerSource({ data: 'orders', columns: { region: 'region' } });
		expect(filter.selections).toHaveLength(names.length);
		expect(filter.predicateSqlFor({ data: 'orders' }, clickhouse)).toBeUndefined();
	});

	it('ANDs selections on different fields; a peer of one still gets the other', () => {
		const filter = withSelection();
		filter.toggleTuple('orders', [{ name: 'state', raw: true }], ['TX'], { multi: false });
		expect(filter.predicateSqlFor({ data: 'orders' }, clickhouse)).toBe(
			"region IN ('West', 'East') AND state = 'TX'"
		);
		expect(filter.predicateSqlFor({ dimensions: ['region'], data: 'orders' }, clickhouse)).toBe(
			"state = 'TX'"
		);
	});

	it('knows which selections some consumer on the page applies', async () => {
		const { filter } = makeFilter();
		filter.toggleTuple('orders', region, ['West'], { multi: false });
		filter.toggleTuple(undefined, [{ name: 'stale' }], ['x'], { multi: false });
		const [regionSel, staleSel] = filter.selections;
		// Before any consumer has asked, nothing is known to be unapplied.
		expect(filter.isApplied(staleSel)).toBe(true);

		const kpi = {};
		const chart = {};
		filter.predicateSqlFor({ data: 'orders', tableColumns: ['region'], key: kpi }, clickhouse);
		await Promise.resolve();
		expect(filter.isApplied(regionSel)).toBe(true);
		expect(filter.isApplied(staleSel)).toBe(false);

		// A peer highlights the selection, which counts as applying it.
		filter.predicateSqlFor({ dimensions: ['stale'], data: 'other', key: chart }, clickhouse);
		await Promise.resolve();
		expect(filter.isApplied(staleSel)).toBe(true);

		// Pending metadata may still resolve it, so it isn't written off yet.
		filter.predicateSqlFor({ data: 'other', key: chart }, clickhouse);
		filter.predicateSqlFor({ data: 'other', tableColumns: FILTER_PENDING, key: kpi }, clickhouse);
		await Promise.resolve();
		expect(filter.isApplied(staleSel)).toBe(true);
	});

	it('stops counting a released consumer as applying its selections', async () => {
		const { filter } = makeFilter();
		filter.toggleTuple('orders', region, ['West'], { multi: false });
		filter.toggleTuple(undefined, [{ name: 'stale' }], ['x'], { multi: false });
		const [regionSel, staleSel] = filter.selections;

		const kpi = {};
		const chart = {};
		filter.predicateSqlFor({ data: 'orders', tableColumns: ['region'], key: kpi }, clickhouse);
		filter.predicateSqlFor({ dimensions: ['stale'], data: 'other', key: chart }, clickhouse);
		await Promise.resolve();
		expect(filter.isApplied(staleSel)).toBe(true);

		filter.releaseConsumer(chart);
		await Promise.resolve();
		expect(filter.isApplied(staleSel)).toBe(false);
		expect(filter.isApplied(regionSel)).toBe(true);

		// A model's component re-entering an `if` counts again without re-running its query.
		filter.restoreConsumer(chart);
		await Promise.resolve();
		expect(filter.isApplied(staleSel)).toBe(true);
	});

	it('exposes template values', () => {
		const filter = withSelection();
		expect(filter.templateValues.filter).toBe("region IN ('West', 'East')");
		expect(filter.templateValues.literal).toBe('Region: West, East');
		expect(describeSelections([])).toBe('');
		expect(makeFilter().filter.templateValues.filter).toBe('1=1');
	});

	it('describes multi-column marks without implying unselected combinations', () => {
		const columns = [{ name: 'state' }, { name: 'channel' }];
		const full = {
			columns,
			tuples: [
				['NY', 'Online'],
				['NY', 'Retail']
			]
		};
		expect(describeSelections([full])).toBe('State: NY; Channel: Online, Retail');
		const partial = { ...full, tuples: [...full.tuples, ['MA', 'Online']] };
		expect(describeSelections([partial])).toBe(
			'State · Channel: NY · Online, NY · Retail, MA · Online'
		);
		const rows = {
			columns: [
				{ name: 'order_date' },
				{ name: 'state' },
				{ name: 'product' },
				{ name: 'revenue' }
			],
			tuples: [
				['2024-01-05', 'NY', 'Widget', 1150],
				['2024-01-20', 'MA', 'Gizmo', 780]
			]
		};
		expect(describeSelections([rows])).toBe('Rows: Jan 5, 2024 · NY, Jan 20, 2024 · MA');
	});
});

describe('describeSelections maxValues', () => {
	it('collapses long value lists into a count', () => {
		const selection = {
			columns: [{ name: 'order_date' }],
			tuples: [
				['2024-01-01'],
				['2024-01-02'],
				['2024-01-03'],
				['2024-01-04'],
				['2024-01-05'],
				['2024-01-06']
			]
		};
		expect(describeSelections([selection], { maxValues: 4 })).toBe(
			'Order Date: Jan 1, 2024, Jan 2, 2024, Jan 3, 2024, Jan 4, 2024 +2 more'
		);
		expect(describeSelections([selection], { maxValues: 6 })).toBe(
			'Order Date: Jan 1, 2024, Jan 2, 2024, Jan 3, 2024, Jan 4, 2024, Jan 5, 2024, Jan 6, 2024'
		);
	});
});

describe('describeScalar / describeRange', () => {
	it('formats dates at the grain and names the last bucket of an exclusive range', () => {
		expect(describeScalar('2024-02-01', 'month')).toBe('Feb 2024');
		expect(describeScalar('2024-02-01', 'quarter')).toBe('Q1 2024');
		expect(describeScalar('2024-02-01', 'year')).toBe('2024');
		expect(describeScalar('2024-02-01')).toBe('Feb 1, 2024');
		expect(describeScalar('2024-02-01 13:00:00')).toBe('Feb 1, 2024 1 pm');
		expect(describeScalar(3)).toBe('3');
		expect(describeScalar('New York')).toBe('New York');
		expect(
			describeRange({ from: '2024-02-01', to: '2024-07-01', exclusiveEnd: true }, 'month')
		).toBe('Feb – Jun 2024');
		expect(describeRange({ from: '2024-02-02', to: '2024-02-03', exclusiveEnd: true }, 'day')).toBe(
			'Feb 2, 2024'
		);
		expect(describeRange({ from: 3, to: 8 })).toBe('3 – 8');
	});
});
