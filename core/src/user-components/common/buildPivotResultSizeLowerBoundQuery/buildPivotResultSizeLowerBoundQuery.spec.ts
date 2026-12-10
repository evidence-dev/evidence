import { describe, test, expect, it } from 'vitest';
import { buildPivotResultSizeLowerBoundQuery } from './buildPivotResultSizeLowerBoundQuery';
import { ClickHouseDialect, FabricDialect, SqlServerDialect } from '../../../sql-dialect';

const clickhouse = new ClickHouseDialect();

describe('buildPivotResultSizeLowerBoundQuery', () => {
	it('supports aggregations in pivots', () => {
		const dimensions = ['category'];
		const pivots = ['year(date)'];
		const table = 'order_details';
		const lowerBound = 1000;

		const expected = `
WITH
	detail_combos AS (
		SELECT * FROM (SELECT DISTINCT category, year(date)
		FROM order_details
) AS __ev_limit_wrap LIMIT 1001
	),
	pivot_combos AS (
		SELECT * FROM (SELECT DISTINCT year(date)
		FROM order_details
) AS __ev_limit_wrap LIMIT 1001
	)
SELECT
	CASE WHEN (SELECT COUNT(*) FROM detail_combos) > 1000 THEN 1 ELSE 0 END AS exceeds_lower_bound,
	0 AS exceeds_column_limit,
	1 + (SELECT COUNT(*) FROM pivot_combos) * 1 AS estimated_columns
		`;

		const actual = buildPivotResultSizeLowerBoundQuery(
			clickhouse,
			dimensions,
			pivots,
			table,
			lowerBound
		);
		expect(actual.trim()).toEqual(expected.trim());
	});

	test('0 dimensions, 0 pivots', () => {
		const dimensions: string[] = [];
		const pivots: string[] = [];
		const table = 'my_table';
		const lowerBound = 1000;

		const expected = `SELECT 1`;

		const actual = buildPivotResultSizeLowerBoundQuery(
			clickhouse,
			dimensions,
			pivots,
			table,
			lowerBound
		);
		expect(actual.trim()).toEqual(expected.trim());
	});

	test('0 dimensions, 1 pivot', () => {
		const dimensions: string[] = [];
		const pivots = ['pivot1'];
		const table = 'my_table';
		const lowerBound = 1000;

		const expected = `
WITH
	detail_combos AS (
		SELECT * FROM (SELECT DISTINCT pivot1
		FROM my_table
) AS __ev_limit_wrap LIMIT 1001
	)
SELECT
	CASE WHEN (SELECT COUNT(*) FROM detail_combos) > 1000 THEN 1 ELSE 0 END AS exceeds_lower_bound,
	0 AS exceeds_column_limit,
	0 + (SELECT COUNT(*) FROM detail_combos) * 1 AS estimated_columns
		`;

		const actual = buildPivotResultSizeLowerBoundQuery(
			clickhouse,
			dimensions,
			pivots,
			table,
			lowerBound
		);
		expect(actual.trim()).toEqual(expected.trim());
	});

	test('1 dimension, 0 pivots', () => {
		const dimensions = ['dimension1'];
		const pivots: string[] = [];
		const table = 'my_table';
		const lowerBound = 1000;

		const expected = `
WITH
	detail_combos AS (
		SELECT * FROM (SELECT DISTINCT dimension1
		FROM my_table
) AS __ev_limit_wrap LIMIT 1001
	)
SELECT
	CASE WHEN (SELECT COUNT(*) FROM detail_combos) > 1000 THEN 1 ELSE 0 END AS exceeds_lower_bound,
	0 AS exceeds_column_limit,
	1 + 1 AS estimated_columns
		`;

		const actual = buildPivotResultSizeLowerBoundQuery(
			clickhouse,
			dimensions,
			pivots,
			table,
			lowerBound
		);
		expect(actual.trim()).toEqual(expected.trim());
	});

	test('1 dimension, 1 pivot', () => {
		const dimensions = ['d1'];
		const pivots = ['p1'];
		const table = 'my_table';
		const lowerBound = 1000;

		const expected = `
WITH
	detail_combos AS (
		SELECT * FROM (SELECT DISTINCT d1, p1
		FROM my_table
) AS __ev_limit_wrap LIMIT 1001
	),
	pivot_combos AS (
		SELECT * FROM (SELECT DISTINCT p1
		FROM my_table
) AS __ev_limit_wrap LIMIT 1001
	)
SELECT
	CASE WHEN (SELECT COUNT(*) FROM detail_combos) > 1000 THEN 1 ELSE 0 END AS exceeds_lower_bound,
	0 AS exceeds_column_limit,
	1 + (SELECT COUNT(*) FROM pivot_combos) * 1 AS estimated_columns
		`;

		const actual = buildPivotResultSizeLowerBoundQuery(
			clickhouse,
			dimensions,
			pivots,
			table,
			lowerBound
		);
		expect(actual.trim()).toEqual(expected.trim());
	});

	test('2 dimensions, 2 pivots', () => {
		const dimensions = ['dimension1', 'dimension2'];
		const pivots = ['pivot1', 'pivot2'];
		const table = 'my_table';
		const lowerBound = 1000;

		const expected = `
WITH
	detail_combos AS (
		SELECT * FROM (SELECT DISTINCT dimension1, dimension2, pivot1, pivot2
		FROM my_table
) AS __ev_limit_wrap LIMIT 1001
	),
	pivot_combos AS (
		SELECT * FROM (SELECT DISTINCT pivot1, pivot2
		FROM my_table
) AS __ev_limit_wrap LIMIT 1001
	)
SELECT
	CASE WHEN (SELECT COUNT(*) FROM detail_combos) > 1000 THEN 1 ELSE 0 END AS exceeds_lower_bound,
	0 AS exceeds_column_limit,
	2 + (SELECT COUNT(*) FROM pivot_combos) * 1 AS estimated_columns
		`;

		const actual = buildPivotResultSizeLowerBoundQuery(
			clickhouse,
			dimensions,
			pivots,
			table,
			lowerBound
		);
		expect(actual.trim()).toEqual(expected.trim());
	});

	test('1 dimension, 1 pivot with WHERE clause', () => {
		const dimensions = ['category'];
		const pivots = ['item_name'];
		const table = 'order_details';
		const lowerBound = 1000;
		const whereClause = "WHERE date >= toDate('2024-01-01')";

		const expected = `
WITH
	detail_combos AS (
		SELECT * FROM (SELECT DISTINCT category, item_name
		FROM order_details
		WHERE date >= toDate('2024-01-01')
) AS __ev_limit_wrap LIMIT 1001
	),
	pivot_combos AS (
		SELECT * FROM (SELECT DISTINCT item_name
		FROM order_details
		WHERE date >= toDate('2024-01-01')
) AS __ev_limit_wrap LIMIT 1001
	)
SELECT
	CASE WHEN (SELECT COUNT(*) FROM detail_combos) > 1000 THEN 1 ELSE 0 END AS exceeds_lower_bound,
	0 AS exceeds_column_limit,
	1 + (SELECT COUNT(*) FROM pivot_combos) * 1 AS estimated_columns
		`;

		const actual = buildPivotResultSizeLowerBoundQuery(
			clickhouse,
			dimensions,
			pivots,
			table,
			lowerBound,
			whereClause
		);
		expect(actual.trim()).toEqual(expected.trim());
	});

	test('with column limit', () => {
		const dimensions = ['category'];
		const pivots = ['month'];
		const table = 'orders';
		const lowerBound = 25000;
		const columnLimit = 100;
		const measuresCount = 2;

		const expected = `
WITH
	detail_combos AS (
		SELECT * FROM (SELECT DISTINCT category, month
		FROM orders
) AS __ev_limit_wrap LIMIT 25001
	),
	pivot_combos AS (
		SELECT * FROM (SELECT DISTINCT month
		FROM orders
) AS __ev_limit_wrap LIMIT 101
	)
SELECT
	CASE WHEN (SELECT COUNT(*) FROM detail_combos) > 25000 THEN 1 ELSE 0 END AS exceeds_lower_bound,
	CASE WHEN 1 + (SELECT COUNT(*) FROM pivot_combos) * 2 > 100 THEN 1 ELSE 0 END AS exceeds_column_limit,
	1 + (SELECT COUNT(*) FROM pivot_combos) * 2 AS estimated_columns
		`;

		const actual = buildPivotResultSizeLowerBoundQuery(
			clickhouse,
			dimensions,
			pivots,
			table,
			lowerBound,
			undefined,
			columnLimit,
			measuresCount
		);
		expect(actual.trim()).toEqual(expected.trim());
	});

	test.each([new SqlServerDialect(), new FabricDialect()])(
		'emits T-SQL row limits and integer flags for $name',
		(dialect) => {
			const expected = `
WITH
	detail_combos AS (
		SELECT TOP 25001 * FROM (SELECT DISTINCT TicketCategory AS "ticketcategory", Season AS "season"
		FROM tickets
		WHERE (SportCode = 'FB')
) AS __ev_limit_wrap
	),
	pivot_combos AS (
		SELECT TOP 101 * FROM (SELECT DISTINCT Season AS "season"
		FROM tickets
		WHERE (SportCode = 'FB')
) AS __ev_limit_wrap
	)
SELECT
	CASE WHEN (SELECT COUNT(*) FROM detail_combos) > 25000 THEN 1 ELSE 0 END AS exceeds_lower_bound,
	CASE WHEN 1 + (SELECT COUNT(*) FROM pivot_combos) * 2 > 100 THEN 1 ELSE 0 END AS exceeds_column_limit,
	1 + (SELECT COUNT(*) FROM pivot_combos) * 2 AS estimated_columns
		`;

			const actual = buildPivotResultSizeLowerBoundQuery(
				dialect,
				['TicketCategory AS "ticketcategory"'],
				['Season AS "season"'],
				'tickets',
				25000,
				"WHERE (SportCode = 'FB')",
				100,
				2
			);
			expect(actual.trim()).toEqual(expected.trim());
		}
	);
});
