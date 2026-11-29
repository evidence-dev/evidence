import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { dimensionGridSql, type DimensionGridSqlProps, type DimensionGridSqlState } from './sql';

const fixture = sqlFixture({
	dropdowns: { region_dd: { value: 'North', column: 'region' } },
	textInputs: { min_amount: '100' },
	inlineQueries: { channel_totals: 'select channel, region, amount from csql.sales' }
});

const salesColumns = [
	{ name: 'order_id', jsType: 'number' },
	{ name: 'region', jsType: 'string' },
	{ name: 'category', jsType: 'string' },
	{ name: 'amount', jsType: 'number' },
	{ name: 'product', jsType: 'string' }
];

function sql(
	props: Record<string, unknown>,
	state: DimensionGridSqlState = dimensionGridSql.initialState!({} as DimensionGridSqlProps)
) {
	const env = { ...fixture.env, tableColumns: () => salesColumns };
	return fixture.render(
		dimensionGridSql.queries(props as unknown as DimensionGridSqlProps, env, state)
	);
}

describe('dimension_grid sql', () => {
	it('issues nothing without data', () => {
		expect(sql({ id: 'g', dimensions: ['region'] })).toBe('');
	});

	it('one query per explicit dimension, with metric and limit', () => {
		expect(
			sql({
				id: 'g',
				data: 'csql.sales',
				dimensions: ['region', 'category'],
				metric: 'sum(amount)',
				limit: 3
			})
		).toMatchInlineSnapshot(`
			"-- dimension:region
			WITH ranked AS (
				SELECT
					region AS "dimension_value",
					sum(amount) AS "metric_value",
					sum(amount) / nullIf(max(sum(amount)) OVER (), 0) AS "percent_of_top",
					row_number() OVER (ORDER BY sum(amount) DESC) AS "rn"
				FROM csql.sales
				WHERE region IS NOT NULL
				GROUP BY region
			)
			SELECT "dimension_value", "metric_value", "percent_of_top"
			FROM ranked
			WHERE "rn" <= 3
			ORDER BY "metric_value" DESC

			-- dimension:category
			WITH ranked AS (
				SELECT
					category AS "dimension_value",
					sum(amount) AS "metric_value",
					sum(amount) / nullIf(max(sum(amount)) OVER (), 0) AS "percent_of_top",
					row_number() OVER (ORDER BY sum(amount) DESC) AS "rn"
				FROM csql.sales
				WHERE category IS NOT NULL
				GROUP BY category
			)
			SELECT "dimension_value", "metric_value", "percent_of_top"
			FROM ranked
			WHERE "rn" <= 3
			ORDER BY "metric_value" DESC"
		`);
	});

	it('auto-detects up to five string columns from the catalog', () => {
		expect(sql({ id: 'g', data: 'csql.sales' })).toMatchInlineSnapshot(`
			"-- dimension:region
			WITH ranked AS (
				SELECT
					region AS "dimension_value",
					count(*) AS "metric_value",
					count(*) / nullIf(max(count(*)) OVER (), 0) AS "percent_of_top",
					row_number() OVER (ORDER BY count(*) DESC) AS "rn"
				FROM csql.sales
				WHERE region IS NOT NULL
				GROUP BY region
			)
			SELECT "dimension_value", "metric_value", "percent_of_top"
			FROM ranked
			WHERE "rn" <= 10
			ORDER BY "metric_value" DESC

			-- dimension:category
			WITH ranked AS (
				SELECT
					category AS "dimension_value",
					count(*) AS "metric_value",
					count(*) / nullIf(max(count(*)) OVER (), 0) AS "percent_of_top",
					row_number() OVER (ORDER BY count(*) DESC) AS "rn"
				FROM csql.sales
				WHERE category IS NOT NULL
				GROUP BY category
			)
			SELECT "dimension_value", "metric_value", "percent_of_top"
			FROM ranked
			WHERE "rn" <= 10
			ORDER BY "metric_value" DESC

			-- dimension:product
			WITH ranked AS (
				SELECT
					product AS "dimension_value",
					count(*) AS "metric_value",
					count(*) / nullIf(max(count(*)) OVER (), 0) AS "percent_of_top",
					row_number() OVER (ORDER BY count(*) DESC) AS "rn"
				FROM csql.sales
				WHERE product IS NOT NULL
				GROUP BY product
			)
			SELECT "dimension_value", "metric_value", "percent_of_top"
			FROM ranked
			WHERE "rn" <= 10
			ORDER BY "metric_value" DESC"
		`);
	});

	it('filters, where with an input, and a date range against the clock', () => {
		expect(
			sql({
				id: 'g',
				data: 'csql.sales',
				dimensions: ['product'],
				where: 'amount > {{min_amount}}',
				filters: ['region_dd'],
				date_range: { range: 'last 6 months', date: 'order_date' }
			})
		).toMatchInlineSnapshot(`
			"-- dimension:product
			WITH ranked AS (
				SELECT
					product AS "dimension_value",
					count(*) AS "metric_value",
					count(*) / nullIf(max(count(*)) OVER (), 0) AS "percent_of_top",
					row_number() OVER (ORDER BY count(*) DESC) AS "rn"
				FROM csql.sales
				WHERE product IS NOT NULL AND (region='North') AND (amount > 100) AND (order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30'))
				GROUP BY product
			)
			SELECT "dimension_value", "metric_value", "percent_of_top"
			FROM ranked
			WHERE "rn" <= 10
			ORDER BY "metric_value" DESC"
		`);
	});

	it('selections cross-filter the other dimensions and pin their own values', () => {
		expect(
			sql(
				{ id: 'g', data: 'csql.sales', dimensions: ['region', 'category'] },
				{ region: ['East', ''], category: 'Hardware', not_a_dimension: 'x' }
			)
		).toMatchInlineSnapshot(`
			"-- dimension:region
			WITH ranked AS (
				SELECT
					region AS "dimension_value",
					count(*) AS "metric_value",
					count(*) / nullIf(max(count(*)) OVER (), 0) AS "percent_of_top",
					row_number() OVER (ORDER BY count(*) DESC) AS "rn"
				FROM csql.sales
				WHERE region IS NOT NULL AND (category IN ('Hardware'))
				GROUP BY region
			)
			SELECT "dimension_value", "metric_value", "percent_of_top"
			FROM ranked
			WHERE "rn" <= 10
			UNION ALL
			SELECT "dimension_value", "metric_value", "percent_of_top"
			FROM ranked
			WHERE "dimension_value" IN ('East', '')
				AND "rn" > 10
			ORDER BY "metric_value" DESC

			-- dimension:category
			WITH ranked AS (
				SELECT
					category AS "dimension_value",
					count(*) AS "metric_value",
					count(*) / nullIf(max(count(*)) OVER (), 0) AS "percent_of_top",
					row_number() OVER (ORDER BY count(*) DESC) AS "rn"
				FROM csql.sales
				WHERE category IS NOT NULL AND (region IN ('East') OR region IS NULL)
				GROUP BY category
			)
			SELECT "dimension_value", "metric_value", "percent_of_top"
			FROM ranked
			WHERE "rn" <= 10
			UNION ALL
			SELECT "dimension_value", "metric_value", "percent_of_top"
			FROM ranked
			WHERE "dimension_value" IN ('Hardware')
				AND "rn" > 10
			ORDER BY "metric_value" DESC"
		`);
	});

	it('interpolates an inline query as data itself', () => {
		expect(sql({ id: 'g', data: 'channel_totals', dimensions: ['channel'], metric: 'sum(amount)' }))
			.toMatchInlineSnapshot(`
			"-- dimension:channel
			WITH ranked AS (
				SELECT
					channel AS "dimension_value",
					sum(amount) AS "metric_value",
					sum(amount) / nullIf(max(sum(amount)) OVER (), 0) AS "percent_of_top",
					row_number() OVER (ORDER BY sum(amount) DESC) AS "rn"
				FROM (select channel, region, amount from csql.sales) "__ev_inline_channel_totals"
				WHERE channel IS NOT NULL
				GROUP BY channel
			)
			SELECT "dimension_value", "metric_value", "percent_of_top"
			FROM ranked
			WHERE "rn" <= 10
			ORDER BY "metric_value" DESC"
		`);
	});
});
