import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { SnowflakeDialect } from '../../../sql-dialect';
import { polarChartSql, type PolarChartSqlProps } from './sql';

const fixture = sqlFixture({
	dropdowns: {
		region_dd: { value: 'North', column: 'region' },
		cat_pick: 'Hardware',
		col_pick: undefined
	},
	textInputs: { min_amount: '100', no_default: undefined },
	dateGrainSelectors: { grain: 'week' },
	inlineQueries: {
		top_regions:
			'select region, category, channel, sum(amount) as total from csql.sales group by all'
	}
});

function sql(props: Record<string, unknown>, f = fixture) {
	return f.render(polarChartSql.queries(props as unknown as PolarChartSqlProps, f.env, undefined));
}

const clauses = {
	where: 'quantity > 2',
	having: 'sum(amount) > 1000',
	order: '1 asc',
	qualify: 'true',
	limit: 4,
	date_range: { range: 'last 6 months', date: 'order_date' }
};

const tooltip_fields = [
	{ value: 'count(*)', label: 'Orders' },
	{ value: 'avg(amount)', label: 'Avg', fmt: 'usd' }
];

const inputs = {
	filters: ['region_dd'],
	where: 'category = {{cat_pick}} and amount > {{min_amount}} and product = {{no_default}}'
};

describe('polar_chart sql', () => {
	it('issues nothing without its required inputs', () => {
		expect(sql({ category: 'region', value: 'sum(amount)' })).toBe('');
		expect(sql({ data: 'csql.sales', category: 'region' })).toBe('');
		expect(sql({ metric: 'nope', category: 'region' })).toBe('');
	});

	it('basic', () => {
		expect(sql({ data: 'csql.sales', category: 'region', value: 'sum(amount)' }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL"
		`);
	});

	it('with series', () => {
		expect(
			sql({ data: 'csql.sales', category: 'product', series: 'channel', value: 'sum(amount)' })
		).toMatchInlineSnapshot(`
			"-- data
			SELECT product AS "product", channel AS "channel", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL"
		`);
	});

	it('where, having, order, qualify, limit and date_range', () => {
		expect(sql({ data: 'csql.sales', category: 'product', value: 'sum(amount)', ...clauses }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT product AS "product", sum(amount) AS "sum_amount", 1
			 FROM csql.sales
			 WHERE (quantity > 2) AND (order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 HAVING (sum(amount) > 1000)
			 QUALIFY true
			 ORDER BY 1 asc LIMIT 4"
		`);
	});

	it('filters and inputs, with and without values', () => {
		expect(sql({ data: 'csql.sales', category: '{{col_pick}}', value: 'sum(amount)', ...inputs }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT , sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (region='North') AND (category = 'Hardware' and amount > 100 and product = )
			 GROUP BY ALL"
		`);
	});

	it('tooltip_fields add columns', () => {
		expect(sql({ data: 'csql.sales', category: 'region', value: 'sum(amount)', tooltip_fields }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", sum(amount) AS "sum_amount", count(*) AS "count", avg(amount) AS "avg_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL"
		`);
	});

	it('inline query as data', () => {
		expect(sql({ data: 'top_regions', category: 'region', value: 'sum(total)' }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", sum(total) AS "sum_total"
			 FROM (select region, category, channel, sum(amount) as total from csql.sales group by all) "__ev_inline_top_regions"
			 
			 GROUP BY ALL"
		`);
	});

	it('metrics: view dimension, raw column with filters, derived with a date range', () => {
		expect(
			[
				sql({ metric: 'revenue', category: 'product_line', series: 'region' }),
				sql({ metric: 'web_revenue', category: 'channel', filters: ['region_dd'] }),
				sql({ metric: 'margin', category: 'region', date_range: { range: 'last 12 months' } })
			].join('\n\n')
		).toMatchInlineSnapshot(`
				"-- data
				SELECT category AS "category", region AS "region", sum(amount) AS "sum_amount"
				 FROM csql.sales
				 
				 GROUP BY ALL

				-- data
				SELECT channel AS "channel", sum(amount) FILTER (WHERE (channel = 'Web')) AS "sum_amount_filter_where_channel_web"
				 FROM csql.sales
				 WHERE (region='North')
				 GROUP BY ALL

				-- data
				SELECT region AS "region", (sum(amount)) - sum(cost) AS "sum_amount_sum_cost"
				 FROM csql.sales
				 
				 GROUP BY ALL"
			`);
	});

	it('quotes per dialect', () => {
		expect(
			sql(
				{ data: 'csql.sales', category: 'region', value: 'sum(amount)' },
				sqlFixture({ dialect: new SnowflakeDialect() })
			)
		).toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "REGION", sum(amount) AS "SUM_AMOUNT"
			 FROM csql.sales
			 
			 GROUP BY ALL"
		`);
	});
});
