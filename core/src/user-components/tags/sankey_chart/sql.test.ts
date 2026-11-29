import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { SnowflakeDialect } from '../../../sql-dialect';
import { sankeyChartSql, type SankeyChartSqlProps } from './sql';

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
	return f.render(
		sankeyChartSql.queries(props as unknown as SankeyChartSqlProps, f.env, undefined)
	);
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

describe('sankey_chart sql', () => {
	it('issues nothing without its required inputs', () => {
		expect(sql({ source: 'source', target: 'target', value: 'sum(value)' })).toBe('');
		expect(sql({ data: 'csql.flows', source: 'source', target: 'target' })).toBe('');
		expect(sql({ metric: 'nope', source: 'source', target: 'target' })).toBe('');
	});

	it('basic', () => {
		expect(sql({ data: 'csql.flows', source: 'source', target: 'target', value: 'sum(value)' }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT source AS "source", target AS "target", sum(value) AS "sum_value"
			 FROM csql.flows
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY sum_value DESC"
		`);
	});

	it('percent adds a column', () => {
		expect(
			sql({
				data: 'csql.flows',
				source: 'source',
				target: 'target',
				value: 'sum(value)',
				percent: 'sum(value) / 100'
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT source AS "source", target AS "target", sum(value) AS "sum_value", sum(value) / 100 AS "sum_value_100"
			 FROM csql.flows
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY sum_value DESC"
		`);
	});

	it('where, having, order, qualify, limit and date_range', () => {
		expect(
			sql({
				data: 'csql.sales',
				source: 'channel',
				target: 'product',
				value: 'sum(amount)',
				...clauses
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT channel AS "channel", product AS "product", sum(amount) AS "sum_amount", 1
			 FROM csql.sales
			 WHERE (quantity > 2) AND (order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 HAVING (sum(amount) > 1000)
			 QUALIFY true
			 ORDER BY 1 asc LIMIT 4"
		`);
	});

	it('filters and inputs, with and without values', () => {
		expect(
			sql({
				data: 'csql.sales',
				source: '{{col_pick}}',
				target: 'region',
				value: 'sum(amount)',
				...inputs
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT , region AS "region", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (region='North') AND (category = 'Hardware' and amount > 100 and product = )
			 GROUP BY ALL
			 
			 
			 ORDER BY sum_amount DESC"
		`);
	});

	it('tooltip_fields add columns', () => {
		expect(
			sql({
				data: 'csql.sales',
				source: 'channel',
				target: 'region',
				value: 'sum(amount)',
				tooltip_fields
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT channel AS "channel", region AS "region", sum(amount) AS "sum_amount", count(*) AS "count", avg(amount) AS "avg_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY sum_amount DESC"
		`);
	});

	it('inline query as data', () => {
		expect(sql({ data: 'top_regions', source: 'channel', target: 'region', value: 'sum(total)' }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT channel AS "channel", region AS "region", sum(total) AS "sum_total"
			 FROM (select region, category, channel, sum(amount) as total from csql.sales group by all) "__ev_inline_top_regions"
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY sum_total DESC"
		`);
	});

	it('metrics: view dimension, raw column with filters, derived with a date range', () => {
		expect(
			[
				sql({ metric: 'revenue', source: 'channel', target: 'product_line' }),
				sql({ metric: 'web_revenue', source: 'region', target: 'product', filters: ['region_dd'] }),
				sql({
					metric: 'margin',
					source: 'channel',
					target: 'region',
					date_range: { range: 'last 12 months' }
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
				"-- data
				SELECT channel AS "channel", category AS "category", sum(amount) AS "sum_amount"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount DESC

				-- data
				SELECT region AS "region", product AS "product", sum(amount) FILTER (WHERE (channel = 'Web')) AS "sum_amount_filter_where_channel_web"
				 FROM csql.sales
				 WHERE (region='North')
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount_filter_where_channel_web DESC

				-- data
				SELECT channel AS "channel", region AS "region", (sum(amount)) - sum(cost) AS "sum_amount_sum_cost"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount_sum_cost DESC"
			`);
	});

	it('quotes per dialect', () => {
		expect(
			sql(
				{ data: 'csql.flows', source: 'source', target: 'target', value: 'sum(value)' },
				sqlFixture({ dialect: new SnowflakeDialect() })
			)
		).toMatchInlineSnapshot(`
			"-- data
			SELECT source AS "SOURCE", target AS "TARGET", sum(value) AS "SUM_VALUE"
			 FROM csql.flows
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY SUM_VALUE DESC"
		`);
	});
});
