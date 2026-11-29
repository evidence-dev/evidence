import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { seriesChartSql, type SeriesChartTag } from './variant-sql';

// The browser sends these same statements for these charts (plus Query's row-limit LIMIT).
const fixture = sqlFixture({
	dropdowns: { region_dd: { value: 'North', column: 'region' }, y_pick: 'sum(cost)' }
});

function sql(tag: SeriesChartTag, props: Record<string, unknown>) {
	return fixture.render(seriesChartSql(tag).queries(props, fixture.env, undefined));
}

describe('*_chart sql (the combo_chart each renders)', () => {
	it('line_chart: one series per y and y2, filters, date ranges, metric', () => {
		expect(
			[
				sql('line_chart', {
					data: 'csql.sales',
					x: 'order_date',
					y: 'sum(amount)',
					date_grain: 'month',
					filters: ['region_dd']
				}),
				sql('line_chart', {
					data: 'csql.sales',
					x: 'order_date',
					y: ['sum(amount)', 'sum(cost)'],
					y2: 'count(*)',
					date_grain: 'month',
					date_range: { range: 'last 12 months', date: 'order_date' }
				}),
				sql('line_chart', { metric: 'revenue', series: 'region' })
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- series:0
			SELECT toStartOfMonth(order_date) AS "order_date__month", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (region='North')
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__month

			-- series:0
			SELECT toStartOfMonth(order_date) AS "order_date__month", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (order_date >= toDate('2025-07-01') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__month

			-- series:1
			SELECT toStartOfMonth(order_date) AS "order_date__month", sum(cost) AS "sum_cost"
			 FROM csql.sales
			 WHERE (order_date >= toDate('2025-07-01') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__month

			-- series:2
			SELECT toStartOfMonth(order_date) AS "order_date__month", count(*) AS "count"
			 FROM csql.sales
			 WHERE (order_date >= toDate('2025-07-01') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__month

			-- series:0
			SELECT toStartOfMonth(order_date) AS "order_date__month", sum(amount) AS "revenue", region AS "region"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__month"
		`);
	});

	it('bar_chart: series, clauses, a variable y with tooltip fields, metric', () => {
		expect(
			[
				sql('bar_chart', {
					data: 'csql.sales',
					x: 'region',
					y: 'sum(amount)',
					series: 'category',
					stacked: true,
					where: 'quantity > 1',
					limit: 10
				}),
				sql('bar_chart', {
					data: 'csql.sales',
					x: 'product',
					y: '{{y_pick}}',
					x_sort: 'asc',
					tooltip_fields: [{ value: 'count(*)', label: 'Orders' }]
				}),
				sql('bar_chart', { metric: 'web_revenue', x: 'channel' })
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- series:0
			SELECT region AS "region", sum(amount) AS "sum_amount", category AS "category"
			 FROM csql.sales
			 WHERE (quantity > 1)
			 GROUP BY ALL
			 
			 
			 ORDER BY region LIMIT 10

			-- series:0
			SELECT product AS "product", sum(cost) AS "sum_cost", count(*) AS "count"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY product asc

			-- series:0
			SELECT channel AS "channel", sum(amount) FILTER (WHERE (channel = 'Web')) AS "web_revenue"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY channel"
		`);
	});

	it('area, scatter and bubble (bubble passes no tooltip fields to its series)', () => {
		expect(
			[
				sql('area_chart', {
					data: 'csql.sales',
					x: 'order_date',
					y: 'sum(amount)',
					series: 'region',
					date_grain: 'quarter'
				}),
				sql('scatter_chart', {
					data: 'csql.sales',
					x: 'cost',
					y: 'amount',
					series: 'category',
					point_title: 'product'
				}),
				sql('bubble_chart', {
					data: 'csql.sales',
					x: 'cost',
					y: 'amount',
					size: 'quantity',
					having: 'count(*) > 0',
					order: 'cost',
					tooltip_fields: [{ value: 'count(*)', label: 'Orders' }]
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- series:0
			SELECT toStartOfQuarter(order_date) AS "order_date__quarter", sum(amount) AS "sum_amount", region AS "region"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__quarter

			-- series:0
			SELECT cost AS "cost", amount AS "amount", category AS "category", product AS "product"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY cost

			-- series:0
			SELECT cost AS "cost", amount AS "amount", quantity AS "quantity"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 HAVING (count(*) > 0)
			 
			 ORDER BY cost"
		`);
	});

	it('scatter_chart does not expand metric=', () => {
		expect(sql('scatter_chart', { metric: 'revenue', x: 'cost' })).toBe('');
	});
});
