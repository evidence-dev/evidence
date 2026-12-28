// @vitest-environment jsdom — $effect.root is a no-op under the default node env
/**
 * A destroyed Query must do no work: runed's debounced resource never cancels
 * its timeout or aborts the signal at teardown. A string query hits the main
 * data fetcher directly, so `queryService.query` and `query.result` are the only
 * observable effects. Both teardown tests fail without the `_destroyed` guards.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { Query, type QueryDependencies } from './Query.svelte';
import type { QueryResult } from './user-components/interfaces/query-service';
import { ClickHouseDialect, RedshiftDialect, SqlServerDialect } from './sql-dialect';
import { processColumnExpression } from './user-components/common/sql-expression-utils';
import { MetricsCatalog } from './metrics/metrics-catalog';
import { resolveMetric } from './metrics/resolve-metric';
import { buildBigValueSQLConfig } from './user-components/tags/bigvalue/build-bigvalue-sql';
import { queryClickHouse } from './test-utils/ch-parse';

const DEBOUNCE = 500;

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
}

function queryResult(rows: Array<Record<string, unknown>> = []): QueryResult {
	return { rows: rows as never, columns: [], error: null };
}

/** Flush queued microtasks (await continuations) then Svelte's reactive graph. */
async function settle() {
	for (let i = 0; i < 5; i++) await Promise.resolve();
	flushSync();
}

function makeDeps(query: () => Promise<QueryResult>): QueryDependencies {
	return {
		connection: {
			id: 'default',
			type: 'managed',
			// dialect is never read on the string-query path (no SQL is generated)
			dialect: {} as never,
			query: query as QueryDependencies['connection']['query']
		},
		filterContexts: undefined,
		inlineQueries: undefined,
		projectSettings: undefined,
		defaultRefreshInterval: undefined,
		isQueryEngineV3: () => false
	};
}

describe('Query teardown guards', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('fires no query when the component is destroyed during the debounce window', async () => {
		const query = vi.fn(async () => queryResult());
		const cleanup = $effect.root(() => {
			void new Query(() => 'select 1', makeDeps(query), { debounce: DEBOUNCE });
		});

		flushSync(); // schedules the debounce timer; nothing fired yet
		expect(query).not.toHaveBeenCalled();

		cleanup(); // destroy before the timer fires
		vi.advanceTimersByTime(DEBOUNCE); // debounce fires; entry guard bails
		await settle();

		expect(query).not.toHaveBeenCalled();
	});

	it('drops the result when the component is destroyed while a query is in flight', async () => {
		const pending = deferred<QueryResult>();
		const query = vi.fn(() => pending.promise);

		let instance!: Query;
		const cleanup = $effect.root(() => {
			instance = new Query(() => 'select 1', makeDeps(query), { debounce: DEBOUNCE });
		});

		flushSync();
		vi.advanceTimersByTime(DEBOUNCE); // fetcher runs and awaits query()
		await settle();
		expect(query).toHaveBeenCalledTimes(1);

		cleanup(); // destroy mid-flight — runed won't abort the signal; only _destroyed bails
		pending.resolve(queryResult([{ a: 1 }]));
		await settle();

		expect(instance.result).toBeUndefined();
	});

	it('still delivers the result for a query that completes while the component is alive', async () => {
		const query = vi.fn(async () => queryResult([{ a: 1 }]));

		let instance!: Query;
		const cleanup = $effect.root(() => {
			instance = new Query(() => 'select 1', makeDeps(query), { debounce: DEBOUNCE });
		});

		flushSync();
		vi.advanceTimersByTime(DEBOUNCE);
		await settle();

		expect(query).toHaveBeenCalledTimes(1);
		expect(instance.result?.rows).toEqual([{ a: 1 }]);
		expect(instance.loading).toBe(false);

		cleanup();
	});
});

/**
 * The map carves itself out of the 10k `MAX_USER_LIMIT` by passing a raised
 * `maxUserLimit`. In sampling mode, `samplingCheckQuery` is the query actually
 * sent: it honors the user's explicit limit up to `maxUserLimit`, otherwise it
 * falls back to sampling at `NON_PIVOT_ROW_LIMIT` (2000). These assert the
 * carve-out flips exactly that boundary without touching the global default.
 */
describe('maxUserLimit carve-out', () => {
	const dialect = new ClickHouseDialect();

	function makeDialectDeps(): QueryDependencies {
		return {
			connection: {
				id: 'default',
				type: 'managed',
				dialect,
				query: (async () => queryResult()) as QueryDependencies['connection']['query']
			},
			filterContexts: undefined,
			inlineQueries: undefined,
			projectSettings: undefined,
			defaultRefreshInterval: undefined,
			isQueryEngineV3: () => false
		};
	}

	// A plain lat/lng SELECT with a 50k limit — above the 10k default, below the map cap.
	function pointConfig() {
		return {
			tableExpressionName: 'points',
			columns: [
				processColumnExpression({ value: 'lat' }, dialect),
				processColumnExpression({ value: 'lng' }, dialect)
			].filter((c) => c !== null),
			filterIds: [],
			limit: 50_000,
			fillProps: { useFill: false, series: '', xColumn: '' }
		};
	}

	function samplingSqlFor(options?: Partial<{ maxUserLimit: number }>): string | undefined {
		let sql: string | undefined;
		const cleanup = $effect.root(() => {
			const q = new Query(() => pointConfig(), makeDialectDeps(), {
				exceedRowLimitBehavior: 'sample',
				...options
			});
			sql = q.samplingCheckQuery;
		});
		flushSync();
		cleanup();
		return sql;
	}

	it('honors a 50k limit when maxUserLimit is raised to the map cap', () => {
		const sql = samplingSqlFor({ maxUserLimit: 100_000 });
		expect(sql).toContain('50000');
		expect(sql).not.toContain('2000');
	});

	it('samples a 50k limit down to 2k with the default 10k ceiling', () => {
		const sql = samplingSqlFor();
		expect(sql).toContain('2000');
		expect(sql).not.toContain('50000');
	});
});

/**
 * Redshift (and Postgres before 16) reject `SELECT COUNT(*) FROM (…)` without a
 * derived-table alias, so the pagination count query must always carry one.
 */
describe('countQuery derived-table alias', () => {
	const dialect = new RedshiftDialect();

	it('aliases the wrapped query', () => {
		let sql: string | undefined;
		const cleanup = $effect.root(() => {
			const q = new Query(
				() => ({
					tableExpressionName: 'orders',
					columns: [processColumnExpression({ value: 'id' }, dialect)].filter((c) => c !== null),
					filterIds: [],
					fillProps: { useFill: false, series: '', xColumn: '' }
				}),
				{
					connection: {
						id: 'default',
						type: 'managed',
						dialect,
						query: (async () => queryResult()) as QueryDependencies['connection']['query']
					},
					filterContexts: undefined,
					inlineQueries: undefined,
					projectSettings: undefined,
					defaultRefreshInterval: undefined,
					isQueryEngineV3: () => false
				},
				{ exceedRowLimitBehavior: 'paginate' }
			);
			sql = q.countQuery;
		});
		flushSync();
		cleanup();
		expect(sql).toMatch(/^SELECT COUNT\(\*\) AS "total_count" FROM \([\s\S]*\n\) AS "__ev_count"$/);
	});
});

/**
 * Infinite scroll fetches a table's pages as separate queries and shows them together, so tied rows
 * must come back in the same order each time. The pages run on a real engine here.
 */
describe('fetchPage', () => {
	const dialect = new ClickHouseDialect();
	queryClickHouse('CREATE DATABASE IF NOT EXISTS fetch_page');
	queryClickHouse(
		'CREATE OR REPLACE TABLE fetch_page.orders (id Int64, region String) ENGINE = MergeTree ORDER BY tuple()'
	);
	queryClickHouse(
		"INSERT INTO fetch_page.orders SELECT number, if(number % 2 = 0, 'East', 'West') FROM numbers(25)"
	);

	function setup(limit?: number, query = async (sql: string) => runQuery(sql)) {
		const statements: string[] = [];
		let instance!: Query<{ id: string; region: string }>;
		const cleanup = $effect.root(() => {
			instance = new Query(
				() => ({
					tableExpressionName: 'fetch_page.orders',
					columns: ['region', 'id']
						.map((value) => processColumnExpression({ value }, dialect))
						.filter((c) => c !== null),
					filterIds: [],
					fillProps: { useFill: false, series: '', xColumn: '' },
					order: 'region',
					stablePages: true,
					page_size: 10,
					limit
				}),
				{
					...makeDeps(async () => queryResult()),
					connection: {
						id: 'default',
						type: 'managed',
						dialect,
						query: (async (sql: string) => {
							statements.push(sql);
							return query(sql);
						}) as never
					}
				},
				{ exceedRowLimitBehavior: 'paginate' }
			);
		});
		return { instance, cleanup, statements };
	}

	function runQuery(sql: string): QueryResult {
		const rows = queryClickHouse(sql)
			.split('\n')
			.filter(Boolean)
			.map((line) => {
				const [region, id] = line.split('\t');
				return { region, id };
			});
		return queryResult(rows);
	}

	const signal = new AbortController().signal;

	it('returns every row once, in an order without ties', async () => {
		const { instance, cleanup } = setup();
		const pages = await Promise.all(
			[0, 10, 20].map((offset) => instance.fetchPage(offset, { signal }))
		);
		cleanup();
		expect(pages.map((rows) => rows.length)).toEqual([10, 10, 5]);
		const ids = pages.flat().map(({ id }) => Number(id));
		const even = Array.from({ length: 13 }, (_, i) => i * 2);
		const odd = Array.from({ length: 12 }, (_, i) => i * 2 + 1);
		expect(ids).toEqual([...even, ...odd]);
	});

	it('leaves the result the table shows alone', async () => {
		const { instance, cleanup } = setup();
		await instance.fetchPage(10, { signal });
		expect(instance.result).toBeUndefined();
		cleanup();
	});

	it('reports a failed page to its caller', async () => {
		const { instance, cleanup } = setup(undefined, async () => ({
			...queryResult(),
			error: 'warehouse is asleep'
		}));
		await expect(instance.fetchPage(10, { signal })).rejects.toThrow('warehouse is asleep');
		cleanup();
	});

	it('stops at the limit of the table', async () => {
		const { instance, cleanup } = setup(14);
		const pages = await Promise.all(
			[0, 10].map((offset) => instance.fetchPage(offset, { signal }))
		);
		cleanup();
		expect(pages.map((rows) => rows.length)).toEqual([10, 4]);
	});
});

describe('metric base_sql table expressions', () => {
	const dialect = new ClickHouseDialect();
	const catalog = new MetricsCatalog({
		'metrics/active_users.yaml': `
base_sql: |
  select u.user_id, l.state, l.city
  from metrics_join.active_users u
  left join metrics_join.dim_location l on u.location_id = l.location_id
dimensions:
  city: city
metrics:
  active_users:
    sql: count(distinct user_id)
`
	});

	queryClickHouse('CREATE DATABASE IF NOT EXISTS metrics_join');
	queryClickHouse(
		'CREATE OR REPLACE TABLE metrics_join.active_users (user_id Int64, location_id Int64) ENGINE = MergeTree ORDER BY tuple()'
	);
	queryClickHouse(
		'CREATE OR REPLACE TABLE metrics_join.dim_location (location_id Int64, state String, city String) ENGINE = MergeTree ORDER BY tuple()'
	);
	queryClickHouse(
		"INSERT INTO metrics_join.dim_location VALUES (1, 'CA', 'San Francisco'), (2, 'CA', 'Los Angeles'), (3, 'NY', 'New York')"
	);
	queryClickHouse(
		'INSERT INTO metrics_join.active_users VALUES (10, 1), (10, 1), (11, 1), (12, 2), (13, 3)'
	);

	function dataQueryFor(data: string, value: string): string | undefined {
		let sql: string | undefined;
		const cleanup = $effect.root(() => {
			const q = new Query(
				() => buildBigValueSQLConfig({ data, value, where: "state = 'CA'", dialect }),
				{
					connection: {
						id: 'default',
						type: 'managed',
						dialect,
						query: (async () => queryResult()) as QueryDependencies['connection']['query']
					},
					filterContexts: undefined,
					inlineQueries: undefined,
					projectSettings: undefined,
					defaultRefreshInterval: undefined,
					isQueryEngineV3: () => false,
					metricsCatalog: catalog
				}
			);
			sql = q.dataQuery;
		});
		flushSync();
		cleanup();
		return sql;
	}

	it('runs a base_sql view as a subquery, so joined dimensions filter the metric', () => {
		const metric = resolveMetric(catalog, 'active_users', dialect)!;
		const sql = dataQueryFor(metric.base, metric.valueExpression!);
		expect(queryClickHouse(sql!).trim()).toBe('3');
	});

	it('keeps quoting a subquery-shaped data= value the catalog did not compile', () => {
		const sql = dataQueryFor('(select 1 as user_id) t', 'count(distinct user_id)');
		expect(sql).toContain('FROM "(select 1 as user_id) t"');
	});
});

describe('pages of a plain table that scrolls', () => {
	const ROWS = 6000;
	const PAGE = 500;
	queryClickHouse('CREATE DATABASE IF NOT EXISTS plain_pages');
	queryClickHouse(
		'CREATE OR REPLACE TABLE plain_pages.orders (id Int64, region String, tags Array(String)) ENGINE = MergeTree ORDER BY tuple()'
	);
	queryClickHouse(
		`INSERT INTO plain_pages.orders SELECT number, ['North','South','East','West'][number % 4 + 1], [] FROM numbers(${ROWS})`
	);
	const COLUMNS = [
		{ name: 'id', clickhouseType: 'Int64', jsType: 'number' as const },
		{ name: 'region', clickhouseType: 'String', jsType: 'string' as const },
		{ name: 'tags', clickhouseType: 'Array(String)', jsType: 'object' as const }
	];

	function setup(order: string | undefined) {
		const state = $state({ order, source: '(select * from plain_pages.orders)' });
		const requests: { sql: string; noCache?: boolean }[] = [];
		let instance!: Query<{ id: string; region: string }>;
		const cleanup = $effect.root(() => {
			instance = new Query(
				() => ({
					tableExpressionName: state.source,
					tableExpressionIsSql: true,
					columns: [],
					order: state.order,
					stablePages: true,
					page_size: PAGE
				}),
				{
					...makeDeps(async () => queryResult()),
					connection: {
						id: 'default',
						type: 'managed',
						dialect: new ClickHouseDialect(),
						query: (async (sql: string, options?: { noCache?: boolean }) => {
							requests.push({ sql, noCache: options?.noCache });
							const rows = queryClickHouse(sql)
								.split('\n')
								.filter(Boolean)
								.map((line) => line.split('\t'))
								.map(([id, region]) => ({ id, region }));
							return { rows, columns: COLUMNS, error: null };
						}) as never
					}
				},
				{ exceedRowLimitBehavior: 'paginate', debounce: 0 }
			);
		});
		const loaded = () =>
			vi.waitFor(() => {
				flushSync();
				expect(instance.loading).toBe(false);
				expect(instance.resultIsCurrent).toBe(true);
			});
		return { instance, state, requests, loaded, cleanup };
	}
	const signal = new AbortController().signal;

	it('shows every row once when many rows tie', async () => {
		const { instance, loaded, cleanup } = setup('region desc');
		await loaded();
		const ids = instance.result!.rows.map(({ id }) => id);
		expect(ids).toHaveLength(PAGE);
		for (let offset = PAGE; offset < ROWS; offset += PAGE) {
			ids.push(...(await instance.fetchPage(offset, { signal })).map(({ id }) => id));
		}
		cleanup();
		expect(ids).toHaveLength(ROWS);
		expect(new Set(ids).size).toBe(ROWS);
	});

	it('orders the first page like the others, by columns that can be sorted', async () => {
		const { instance, loaded, cleanup } = setup('region desc');
		await loaded();
		const order = 'ORDER BY region desc, id LIMIT';
		expect(instance.nonPivotCheckQuery).toContain(order);
		expect(instance.paginationForcedQuery).toContain(order);
		expect(instance.sql).toBe(instance.nonPivotCheckQuery);
		cleanup();
	});

	it('keeps the order of the source when the table has none', async () => {
		const { instance, requests, loaded, cleanup } = setup(undefined);
		await loaded();
		expect(instance.nonPivotCheckQuery).not.toContain('ORDER BY');
		expect(instance.paginationForcedQuery).not.toContain('ORDER BY');
		expect(requests.filter(({ sql }) => sql === instance.sql)).toHaveLength(1);
		cleanup();
	});

	it('does not order by columns that an edited source may no longer have', async () => {
		const { instance, state, loaded, cleanup } = setup('region');
		await loaded();
		expect(instance.nonPivotCheckQuery).toContain('ORDER BY region, id');
		state.source = '(select region from plain_pages.orders)';
		flushSync();
		expect(instance.nonPivotCheckQuery).toContain('ORDER BY region LIMIT');
		cleanup();
	});

	it('can fetch a page past the cache', async () => {
		const { instance, requests, loaded, cleanup } = setup('region');
		await loaded();
		await instance.fetchPage(PAGE, { signal });
		expect(requests.at(-1)!.noCache).toBe(false);
		await instance.fetchPage(PAGE, { signal, noCache: true });
		expect(requests.at(-1)!.noCache).toBe(true);
		cleanup();
	});
});

it('orders pages by a date grain once, which SQL Server insists on', () => {
	const dialect = new SqlServerDialect();
	let sql: string | undefined;
	const cleanup = $effect.root(() => {
		const query = new Query(
			() => ({
				tableExpressionName: 'orders',
				columns: [
					processColumnExpression(
						{ value: 'order_date', type: 'dimension', dateGrain: 'month' },
						dialect
					),
					processColumnExpression({ value: 'region', type: 'dimension' }, dialect)
				],
				order: 'order_date desc',
				stablePages: true,
				page_size: 500
			}),
			{
				...makeDeps(async () => queryResult()),
				connection: {
					id: 'default',
					type: 'managed',
					dialect,
					query: async () => queryResult() as never
				}
			},
			{ exceedRowLimitBehavior: 'paginate' }
		);
		sql = query.paginationForcedQuery;
	});
	cleanup();
	expect(sql).toMatch(/ORDER BY \S*order_date__month\S* desc, \S*region\S* OFFSET/);
});
