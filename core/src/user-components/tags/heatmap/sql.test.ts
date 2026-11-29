import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { heatmapSql, type HeatmapSqlProps } from './sql';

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
	return f.render(heatmapSql.queries(props as unknown as HeatmapSqlProps, f.env, undefined));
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

describe('heatmap sql', () => {
	it('issues nothing without its required inputs', () => {
		expect(sql({ x: 'region', y: 'category', value: 'sum(amount)' })).toBe('');
		expect(sql({ data: 'csql.sales', x: 'region', y: 'category' })).toBe('');
		expect(sql({ metric: 'nope', x: 'region', y: 'category' })).toBe('');
	});

	it('basic', () => {
		expect(sql({ data: 'csql.sales', x: 'region', y: 'category', value: 'sum(amount)' }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", category AS "category", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY sum_amount DESC"
		`);
	});

	it('date grains, from attributes and an input, under both first days of week', () => {
		expect(
			[
				sql({
					data: 'csql.sales',
					x: 'order_date',
					x_date_grain: 'week',
					y: 'order_date',
					y_date_grain: 'day of week',
					value: 'count(*)'
				}),
				sql({
					data: 'csql.sales',
					x: 'order_date',
					x_date_grain: '{{grain}}',
					y: 'channel',
					value: 'sum(amount)'
				}),
				sql(
					{
						data: 'csql.sales',
						x: 'order_date',
						x_date_grain: 'week',
						y: 'region',
						value: 'count(*)'
					},
					sqlFixture({ firstDayOfWeek: 'sunday' })
				)
			].join('\n\n')
		).toMatchInlineSnapshot(`
				"-- data
				SELECT toStartOfWeek(order_date, 5) AS "order_date__week", toDayOfWeek(order_date, 0) AS "order_date__day_of_week", count(*) AS "count"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY count DESC

				-- data
				SELECT toStartOfWeek(order_date, 5) AS "order_date__week", channel AS "channel", sum(amount) AS "sum_amount"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount DESC

				-- data
				SELECT toStartOfWeek(order_date, 0) AS "order_date__week", region AS "region", count(*) AS "count"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY count DESC"
			`);
	});

	it('where, having, order, qualify, limit and date_range', () => {
		expect(sql({ data: 'csql.sales', x: 'product', y: 'region', value: 'sum(amount)', ...clauses }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT product AS "product", region AS "region", sum(amount) AS "sum_amount", 1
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
			sql({ data: 'csql.sales', x: '{{col_pick}}', y: 'region', value: 'sum(amount)', ...inputs })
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
			sql({ data: 'csql.sales', x: 'region', y: 'channel', value: 'sum(amount)', tooltip_fields })
		).toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", channel AS "channel", sum(amount) AS "sum_amount", count(*) AS "count", avg(amount) AS "avg_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY sum_amount DESC"
		`);
	});

	it('inline query as data', () => {
		expect(sql({ data: 'top_regions', x: 'region', y: 'channel', value: 'sum(total)' }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", channel AS "channel", sum(total) AS "sum_total"
			 FROM (select region, category, channel, sum(amount) as total from csql.sales group by all) "__ev_inline_top_regions"
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY sum_total DESC"
		`);
	});

	it('metrics: view dimension, raw column with filters, derived with a grain and date range', () => {
		expect(
			[
				sql({ metric: 'revenue', x: 'product_line', y: 'region' }),
				sql({ metric: 'web_revenue', x: 'channel', y: 'product', filters: ['region_dd'] }),
				sql({
					metric: 'margin',
					x: 'region',
					y: 'order_date',
					y_date_grain: 'quarter',
					date_range: { range: 'last 12 months' }
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
				"-- data
				SELECT category AS "category", region AS "region", sum(amount) AS "sum_amount"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount DESC

				-- data
				SELECT channel AS "channel", product AS "product", sum(amount) FILTER (WHERE (channel = 'Web')) AS "sum_amount_filter_where_channel_web"
				 FROM csql.sales
				 WHERE (region='North')
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount_filter_where_channel_web DESC

				-- data
				SELECT region AS "region", toStartOfQuarter(order_date) AS "order_date__quarter", (sum(amount)) - sum(cost) AS "sum_amount_sum_cost"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount_sum_cost DESC"
			`);
	});
});
