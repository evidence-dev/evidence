import { describe, expect, it, vi } from 'vitest';
import { SvelteMap } from 'svelte/reactivity';
import { defaultDialect } from '../sql-dialect';
import { ClickHouseDialect } from '../sql-dialect/clickhouse';
import { CubeDialect } from '../sql-dialect/cube';
import { PostgresDialect } from '../sql-dialect/postgres';
import { SqlServerDialect } from '../sql-dialect/sqlserver';
import { InlineQueries } from '../user-components/common/inline-queries';
import type { QueryService } from '../user-components/interfaces/query-service';
import type { Filters } from '../Filters.svelte';
import { InlineQueryMetadata } from './inline-query-metadata.svelte';

describe('InlineQueryMetadata', () => {
	it('retries a query after its previously missing filter becomes available', async () => {
		let filter:
			| {
					value: string;
					templateValues: { selected: string };
			  }
			| undefined;
		const filters = {
			get filterIds() {
				return filter ? ['category_filter'] : [];
			},
			get: () => filter
		} as unknown as Filters;
		const inlineQueries = new InlineQueries({ filterContexts: [filters] });
		inlineQueries.set(
			'orders_by_category',
			'SELECT {{ category_filter }} AS category, 1 AS transactions'
		);

		const query = vi.fn(async () => ({
			rows: [
				{ name: 'category', type: 'String' },
				{ name: 'transactions', type: 'UInt64' }
			],
			columns: [],
			error: null
		}));
		const metadata = new InlineQueryMetadata(
			{
				workspaceId: 'workspace',
				connectionType: 'managed',
				dialect: defaultDialect,
				query: query as unknown as QueryService['query']
			} satisfies QueryService,
			{ inlineQueries, pageFilters: filters }
		);

		await metadata.loadInlineQueryMetadata('orders_by_category');
		expect(metadata.getTable('orders_by_category')?.error).toContain(
			'Missing filter ID: `category_filter`'
		);
		expect(query).not.toHaveBeenCalled();

		filter = { value: 'Electronics', templateValues: { selected: "'Electronics'" } };
		await metadata.loadInlineQueryMetadata('orders_by_category');

		expect(query).toHaveBeenCalledOnce();
		expect(query).toHaveBeenCalledWith(
			"DESCRIBE TABLE (SELECT 'Electronics' AS category, 1 AS transactions)"
		);
		expect(metadata.getTable('orders_by_category')?.error).toBeUndefined();
		expect(metadata.getTable('orders_by_category')?.columns.map((column) => column.name)).toEqual([
			'category',
			'transactions'
		]);

		filter = undefined;
		await metadata.loadInlineQueryMetadata('orders_by_category');
		expect(metadata.getTable('orders_by_category')?.error).toContain(
			'Missing filter ID: `category_filter`'
		);

		filter = { value: 'Electronics', templateValues: { selected: "'Electronics'" } };
		await metadata.loadInlineQueryMetadata('orders_by_category');

		expect(query).toHaveBeenCalledTimes(2);
		expect(metadata.getTable('orders_by_category')?.error).toBeUndefined();
		expect(metadata.getTable('orders_by_category')?.columns.map((column) => column.name)).toEqual([
			'category',
			'transactions'
		]);
	});

	it('stops rewriting metadata while a referenced filter stays missing', async () => {
		const filters = {
			get filterIds() {
				return [];
			},
			get: () => undefined
		} as unknown as Filters;
		const inlineQueries = new InlineQueries({ filterContexts: [filters] });
		inlineQueries.set('orders_by_category', 'SELECT {{ category_filter }} AS category');

		const query = vi.fn(async () => ({ rows: [], columns: [], error: null }));
		const metadata = new InlineQueryMetadata(
			{
				workspaceId: 'workspace',
				connectionType: 'managed',
				dialect: defaultDialect,
				query: query as unknown as QueryService['query']
			} satisfies QueryService,
			{ inlineQueries, pageFilters: filters }
		);

		await metadata.loadInlineQueryMetadata('orders_by_category');
		expect(metadata.getTable('orders_by_category')?.error).toContain(
			'Missing filter ID: `category_filter`'
		);

		// Failures are deliberately not cached, so every later pass re-runs this
		// branch. It must not keep notifying readers with an identical error.
		const setSpy = vi.spyOn(SvelteMap.prototype, 'set');
		for (let pass = 0; pass < 5; pass++) {
			await metadata.loadInlineQueryMetadata('orders_by_category');
		}
		const writes = setSpy.mock.calls.length;
		setSpy.mockRestore();

		expect(writes).toBe(0);
		expect(metadata.getTable('orders_by_category')?.error).toContain(
			'Missing filter ID: `category_filter`'
		);
	});

	it('escapes translation .sql sentinels with the query service dialect, not the ANSI fallback', async () => {
		// A fence whose body carries a translation `.sql` sentinel. The DESCRIBE
		// must finalise it with the TARGET dialect's escape, not the ANSI `''`.
		const filters = {
			get filterIds() {
				return [];
			},
			get: () => undefined
		} as unknown as Filters;
		const inlineQueries = new InlineQueries({ filterContexts: [filters] });
		// Sentinel shape from TranslationValue.sql: OPEN + length + ':' + value + CLOSE.
		const sentinel = `\uE000ev-tsql\uE001${"Offre d'adhérents".length}:${"Offre d'adhérents"}\uE002ev-tsql\uE003`;
		inlineQueries.set('offerings', `select * from t where section = '${sentinel}'`);

		const query = vi.fn(async (_sql: string) => ({
			rows: [
				{ name: 'section', type: 'String' },
				{ name: 'n', type: 'UInt64' }
			],
			columns: [],
			error: null
		}));
		const metadata = new InlineQueryMetadata(
			{
				workspaceId: 'workspace',
				connectionType: 'managed',
				dialect: new ClickHouseDialect(),
				query: query as unknown as QueryService['query']
			} satisfies QueryService,
			{ inlineQueries, pageFilters: filters }
		);

		await metadata.loadInlineQueryMetadata('offerings');

		expect(query).toHaveBeenCalledOnce();
		const described = query.mock.calls[0][0] as string;
		// ClickHouse escapes with a backslash: 'Offre d\'adhérents'.
		expect(described).toContain("section = 'Offre d\\'adhérents'");
		expect(described).not.toContain("d''adhérents");
		expect(described).not.toContain('\uE000');
	});

	it.each([
		{
			name: 'Cube',
			dialect: new CubeDialect(),
			sql: 'SELECT MEASURE(revenue) AS revenue FROM orders',
			zeroRowsClause: 'LIMIT 0'
		},
		{
			name: 'Postgres',
			dialect: new PostgresDialect(),
			sql: 'SELECT SUM(revenue) AS revenue FROM orders',
			zeroRowsClause: 'WHERE 1=0'
		}
	])('describes a $name query with zero rows', async ({ dialect, sql, zeroRowsClause }) => {
		const pageFilters = { filterIds: [], get: () => undefined } as unknown as Filters;
		const inlineQueries = new InlineQueries({ filterContexts: [pageFilters] });
		inlineQueries.set('totals', sql);

		const query = vi.fn(async () => ({
			rows: [],
			columns: [{ name: 'revenue', clickhouseType: 'Float64', jsType: 'number' as const }],
			error: null
		}));
		const metadata = new InlineQueryMetadata(
			{
				workspaceId: 'workspace',
				connectionType: dialect.name,
				dialect,
				query: query as unknown as QueryService['query']
			} satisfies QueryService,
			{ inlineQueries, pageFilters }
		);

		await metadata.loadInlineQueryMetadata('totals');

		expect(query).toHaveBeenCalledExactlyOnceWith(
			`SELECT * FROM (${sql}) "__describe__" ${zeroRowsClause}`
		);
		expect(metadata.getTable('totals')?.columns.map((column) => column.name)).toEqual(['revenue']);
	});

	it('describes a leading-WITH query on SQL Server with zero rows and no nested CTE', async () => {
		const pageFilters = { filterIds: [], get: () => undefined } as unknown as Filters;
		const inlineQueries = new InlineQueries({ filterContexts: [pageFilters] });
		inlineQueries.set('totals', 'WITH t AS (SELECT 1 AS n) SELECT n FROM t');

		const query = vi.fn(async () => ({
			rows: [],
			columns: [{ name: 'n', clickhouseType: 'int', jsType: 'number' as const }],
			error: null
		}));
		const metadata = new InlineQueryMetadata(
			{
				workspaceId: 'workspace',
				connectionType: 'sqlserver',
				dialect: new SqlServerDialect(),
				query: query as unknown as QueryService['query']
			} as unknown as QueryService,
			{ inlineQueries, pageFilters }
		);

		await metadata.loadInlineQueryMetadata('totals');

		expect(query).toHaveBeenCalledWith(
			'WITH t AS (SELECT 1 AS n), __ev_limit_wrap AS (SELECT n FROM t\n) SELECT TOP 0 * FROM __ev_limit_wrap'
		);
		expect(metadata.getTable('totals')?.error).toBeFalsy();
	});
});
