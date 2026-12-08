// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { CrossFilter } from './CrossFilter.svelte';
import type { CrossFilterConsumer } from './CrossFilter.svelte';
import { Filters } from '../Filters.svelte';
import { ClickHouseDialect } from '../sql-dialect';
import { processColumnExpression } from '../user-components/common/sql-expression-utils';
import {
	generateSQLQuery,
	type InlineFilterPredicate
} from '../user-components/common/sql-options';
import { InlineQueries } from '../user-components/common/inline-queries';
import { interpolateQueryStrings } from '../interpolate-query-strings';
import { queryClickHouse } from '../test-utils/ch-parse';
import {
	isExactMatchColumn,
	normalizeCrossFilterScalar,
	renderTuplePredicate,
	type CrossFilterScalar,
	type CrossFilterSelection
} from './cross-filter-values';

const clickhouse = new ClickHouseDialect();
// Seeded by ch-parse: ('Shoes', 'East', …), ('Home', 'West', …).
const TABLE = 'demo.daily_orders';

function pageWith(selections: unknown) {
	const url = `https://x.test/p?cross_filter=${encodeURIComponent(JSON.stringify(selections))}`;
	const filters = new Filters({
		url: () => new URL(url),
		updateUrl: undefined,
		projectSettings: undefined,
		language: undefined,
		dialect: () => clickhouse
	});
	const crossFilter = filters.create(
		{ id: 'cross_filter', userComponentName: 'cross_filter', attributes: {} },
		CrossFilter
	);
	return { filters, crossFilter };
}

/** The rows a KPI-style consumer on `TABLE` returns, with the cross-filter appended to `filterIds` as components do. */
function regionsSeen(
	filters: Filters,
	crossFilter: CrossFilter,
	opts: { filterIds?: string[]; where?: string; consumer?: Partial<CrossFilterConsumer> } = {}
): string[] {
	const binding: InlineFilterPredicate = {
		predicateSql: (dialect, columns) =>
			crossFilter.predicateSqlFor({ data: TABLE, columns, ...opts.consumer }, dialect)
	};
	const { sql, error } = generateSQLQuery(
		{
			tableExpressionName: TABLE,
			columns: [processColumnExpression({ value: 'region' }, clickhouse)],
			filterIds: [...(opts.filterIds ?? []), binding],
			where: opts.where,
			order: 'region'
		},
		[filters],
		undefined,
		undefined,
		'sunday',
		clickhouse
	);
	expect(error).toBeUndefined();
	return queryClickHouse(sql).trim().split('\n').filter(Boolean);
}

describe('cross-filter predicates against a real warehouse', () => {
	it('keeps an author expression with a top-level OR inside the AND with the page’s other filters', () => {
		const { filters, crossFilter } = pageWith([
			{ data: TABLE, columns: [{ name: 'is_focus' }], tuples: [[true]] }
		]);
		crossFilter.registerSource({
			data: TABLE,
			columns: { is_focus: "category = 'Shoes' OR region = 'West'" }
		});
		filters.createExternal('only_east', 'East', 'region');

		expect(regionsSeen(filters, crossFilter, { filterIds: ['only_east'] })).toEqual(['East']);
	});

	// Sentinel characters are rejected in URLs, so these set the selection the way a click on such data would.
	function pageSelecting(selections: CrossFilterSelection[]) {
		const { filters, crossFilter } = pageWith([]);
		crossFilter.value = selections;
		return { filters, crossFilter };
	}

	function inlineQuery(filters: Filters, query: string) {
		return interpolateQueryStrings(
			query,
			[filters],
			new InlineQueries({ filterContexts: [filters] }),
			'sql',
			undefined,
			clickhouse
		);
	}

	it('a value spelling a comment placeholder cannot pull an author comment into its literal', () => {
		const { filters } = pageSelecting([
			{
				columns: [{ name: 'region', raw: true }],
				tuples: [['\u0000c0\u0000 OR 1=1 OR region = \u0000c0\u0000']]
			}
		]);
		const { sql, errors } = inlineQuery(
			filters,
			`SELECT region FROM ${TABLE} WHERE {{cross_filter}} /* west's */`
		);
		expect(errors).toEqual([]);
		expect(sql.endsWith("/* west's */")).toBe(true);
		expect(queryClickHouse(sql).trim()).toBe('');
	});

	const OPEN = '\uE000ev-tsql\uE001';
	const CLOSE = '\uE002ev-tsql\uE003';
	const forgedSpan = `' AND "`;
	const forgedMarkers: CrossFilterSelection = {
		columns: [
			{ name: 'region', raw: true },
			{ name: `${CLOSE}' OR 1=1) --`, raw: true }
		],
		tuples: [[`zzz${OPEN}${forgedSpan.length}:`, 'q']]
	};

	it('values cannot forge translation escape markers to move a literal boundary', () => {
		const { filters } = pageSelecting([forgedMarkers]);
		const { sql } = inlineQuery(
			filters,
			`SELECT region FROM ${TABLE} WHERE {{cross_filter}} ORDER BY region`
		);
		expect(sql).not.toMatch(/[\uE000-\uE003]/);
		let rows: string[] = [];
		try {
			rows = queryClickHouse(sql).trim().split('\n').filter(Boolean);
		} catch {
			// An unknown-column error is a safe outcome; widening to every row is not.
		}
		expect(rows).toEqual([]);
	});

	it.each([
		['a forged marker pair', [forgedMarkers]],
		['a NUL in a value', [{ columns: [{ name: 'region' }], tuples: [['East\u0000']] }]],
		[
			'a marker in a range bound',
			[{ columns: [{ name: 'date' }], range: { from: `${OPEN}1:`, to: 'z' } }]
		],
		['a control character in a column name', [{ columns: [{ name: 'a\nb' }], tuples: [['x']] }]],
		[
			'a private-use character in a column name',
			[{ columns: [{ name: 'a\uF000' }], tuples: [[1]] }]
		]
	])('a shared link with %s is ignored', (_, selections) => {
		const { crossFilter } = pageWith(selections);
		expect(crossFilter.selections).toEqual([]);
	});

	it.each([`region" = 'x' OR 1=1 OR "region`, 'region`) OR (1=1'])(
		'a shared-link column name %j stays one quoted identifier',
		(name) => {
			const { filters } = pageWith([{ columns: [{ name, raw: true }], tuples: [['East']] }]);
			const { sql } = inlineQuery(filters, `SELECT region FROM ${TABLE} WHERE {{cross_filter}}`);
			expect(() => queryClickHouse(sql)).toThrow(/Unknown|Missing columns|UNKNOWN_IDENTIFIER/i);
		}
	);

	it('a plain table row keyed on its exact-match columns still finds itself', () => {
		queryClickHouse(
			`CREATE TABLE IF NOT EXISTS demo.xf_precision (id Int64, label String, f Float32, amount Decimal(38, 10), ts DateTime64(6)) ENGINE = MergeTree ORDER BY id`
		);
		queryClickHouse(`TRUNCATE TABLE demo.xf_precision`);
		queryClickHouse(
			`INSERT INTO demo.xf_precision VALUES (1, 'a', 0.1, 12345678901234.1234567891, '2024-01-01 10:00:00.123456')`
		);
		const row = JSON.parse(
			queryClickHouse(`SELECT * FROM demo.xf_precision FORMAT JSONEachRow`)
		) as Record<string, unknown>;
		const columns = [
			{ name: 'id', jsType: 'number', clickhouseType: 'Int64' },
			{ name: 'label', jsType: 'string', clickhouseType: 'String' },
			{ name: 'f', jsType: 'number', clickhouseType: 'Float32' },
			{ name: 'amount', jsType: 'number', clickhouseType: 'Decimal(38, 10)' },
			{ name: 'ts', jsType: 'date', clickhouseType: 'DateTime64(6)' }
		];
		const matches = (names: string[]) => {
			const tuple = names.map((n) => normalizeCrossFilterScalar(row[n]) as CrossFilterScalar);
			const predicate = renderTuplePredicate(names, [tuple], clickhouse);
			return queryClickHouse(`SELECT count() FROM demo.xf_precision WHERE ${predicate}`).trim();
		};

		expect(matches(columns.map((c) => c.name))).toBe('0');
		expect(matches(columns.filter(isExactMatchColumn).map((c) => c.name))).toBe('1');
	});

	const hostile = [
		"East' OR '1'='1",
		"East\\' OR 1=1 --",
		'East\\',
		'*/ OR 1=1 /*',
		"'; SELECT 1; --",
		'East\u2019 OR 1=1',
		'{{cross_filter.filter}}'
	];

	it('a plain shared-link value matches its rows', () => {
		const { filters, crossFilter } = pageWith([
			{ data: TABLE, columns: [{ name: 'region', raw: true }], tuples: [['East']] }
		]);
		expect(regionsSeen(filters, crossFilter)).toEqual(['East']);
	});

	it('an author listing "cross_filter" in filters gets neither a self-filtered chart nor a broken query', () => {
		const { filters, crossFilter } = pageWith([
			{ data: TABLE, columns: [{ name: 'region', raw: true }], tuples: [['East']] },
			{ data: 'returns', columns: [{ name: 'reason', raw: true }], tuples: [['Late']] }
		]);
		const chartByRegion = { consumer: { dimensions: ['region'], tableColumns: ['region'] } };
		expect(regionsSeen(filters, crossFilter, chartByRegion)).toEqual(['East', 'West']);
		expect(
			regionsSeen(filters, crossFilter, { ...chartByRegion, filterIds: ['cross_filter'] })
		).toEqual(['East', 'West']);
	});

	it.each(hostile)('a shared-link value %j matches no rows instead of widening', (value) => {
		const region = { name: 'region', raw: true };
		const category = { name: 'category', raw: true };
		for (const selection of [
			{ data: TABLE, columns: [region], tuples: [[value], [null]] },
			{ data: TABLE, columns: [category, region], tuples: [[value, 'East']] },
			{ data: TABLE, columns: [region], range: { from: value, to: value } }
		]) {
			const { filters, crossFilter } = pageWith([selection]);
			expect(regionsSeen(filters, crossFilter), JSON.stringify(selection)).toEqual([]);
		}
	});
});
