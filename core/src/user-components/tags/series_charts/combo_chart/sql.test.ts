import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../../test-utils/component-sql';
import { comboChartSql, type ComboChartSqlProps, type SeriesSqlProps } from './sql';

const fixture = sqlFixture({
	dropdowns: {
		region_dd: { value: 'North', column: 'region' },
		cat_pick: 'Hardware',
		col_pick: undefined,
		metric_pick: 'order_count'
	},
	textInputs: { min_amount: '100', no_default: undefined },
	dateGrainSelectors: { grain: 'quarter' },
	inlineQueries: {
		monthly:
			'select toStartOfMonth(order_date) as month, region, sum(amount) as total from csql.sales group by all'
	}
});

function sql(
	attributes: Record<string, unknown>,
	seriesTags: Partial<SeriesSqlProps>[],
	options = fixture
) {
	const props = { ...attributes, seriesTags } as unknown as ComboChartSqlProps;
	return options.render(comboChartSql.queries(props, options.env, undefined));
}

describe('combo_chart sql', () => {
	it('one query per series, sharing the chart context', () => {
		expect(
			sql({ data: 'csql.sales', x: 'order_date', date_grain: 'month' }, [
				{ y: 'sum(amount)' },
				{ y: 'sum(cost)' }
			])
		).toMatchInlineSnapshot(`
			"-- series:0
			SELECT toStartOfMonth(order_date) AS "order_date__month", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__month

			-- series:1
			SELECT toStartOfMonth(order_date) AS "order_date__month", sum(cost) AS "sum_cost"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__month"
		`);
	});

	it('clauses, series, x_sort, date_range and filters', () => {
		expect(
			[
				sql(
					{
						data: 'csql.sales',
						x: 'region',
						where: 'quantity > 2',
						having: 'sum(amount) > 100',
						order: 'region desc',
						qualify: 'true',
						limit: 3
					},
					[{ y: 'sum(amount)', series: 'channel' }]
				),
				sql(
					{
						data: 'csql.sales',
						x: 'product',
						x_sort: 'desc',
						date_range: { range: 'last 6 months', date: 'order_date' },
						filters: ['region_dd']
					},
					[{ y: 'sum(amount)' }]
				)
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- series:0
			SELECT region AS "region", sum(amount) AS "sum_amount", channel AS "channel"
			 FROM csql.sales
			 WHERE (quantity > 2)
			 GROUP BY ALL
			 HAVING (sum(amount) > 100)
			 QUALIFY true
			 ORDER BY region desc LIMIT 3

			-- series:0
			SELECT product AS "product", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (region='North') AND (order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 
			 
			 ORDER BY product desc"
		`);
	});

	it('week grain follows the first day of the week', () => {
		expect(
			[
				sql({ data: 'csql.sales', x: 'order_date', date_grain: 'week' }, [{ y: 'count(*)' }]),
				sql({ data: 'csql.sales', x: 'order_date', date_grain: 'week' }, [{ y: 'count(*)' }], {
					...fixture,
					env: { ...fixture.env, firstDayOfWeek: 'sunday' }
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- series:0
			SELECT toStartOfWeek(order_date, 5) AS "order_date__week", count(*) AS "count"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__week

			-- series:0
			SELECT toStartOfWeek(order_date, 0) AS "order_date__week", count(*) AS "count"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__week"
		`);
	});

	it('tooltip fields, point_title and size', () => {
		expect(
			[
				sql({ data: 'csql.sales', x: 'order_date', date_grain: 'quarter' }, [
					{
						y: 'sum(amount)',
						tooltip_fields: [
							{ value: 'count(*)', label: 'Orders' },
							{ value: 'avg(amount)', label: 'Avg', fmt: 'usd' }
						]
					} as Partial<SeriesSqlProps>
				]),
				sql({ data: 'csql.sales', x: 'cost', point_title: 'product' }, [
					{ y: 'amount', series: 'region' },
					{ y: 'quantity', size: 'amount' }
				])
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- series:0
			SELECT toStartOfQuarter(order_date) AS "order_date__quarter", sum(amount) AS "sum_amount", count(*) AS "count", avg(amount) AS "avg_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__quarter

			-- series:0
			SELECT cost AS "cost", amount AS "amount", region AS "region", product AS "product"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY cost

			-- series:1
			SELECT cost AS "cost", quantity AS "quantity", amount AS "amount", product AS "product"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY cost"
		`);
	});

	it('variables in x, where and date_grain, and an inline query', () => {
		expect(
			[
				sql(
					{
						data: 'csql.sales',
						x: '{{col_pick}}',
						where:
							'category = {{cat_pick}} and amount > {{min_amount}} and product != {{no_default}}',
						date_grain: '{{grain}}'
					},
					[{ y: 'sum(amount)' }]
				),
				sql({ data: 'monthly', x: 'month' }, [{ y: 'sum(total)', series: 'region' }])
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- series:0
			SELECT sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (category = 'Hardware' and amount > 100 and product != )
			 GROUP BY ALL

			-- series:0
			SELECT month AS "month", sum(total) AS "sum_total", region AS "region"
			 FROM (select toStartOfMonth(order_date) as month, region, sum(amount) as total from csql.sales group by all) "__ev_inline_monthly"
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY month"
		`);
	});

	it('metric series inherit x and grain from the first metric child; an explicit x wins', () => {
		expect(
			[
				sql({}, [{ metric: 'revenue' }, { metric: 'order_count', series: 'region' }]),
				sql({ data: 'csql.sales', x: 'region' }, [{ metric: 'web_revenue' }, { y: 'sum(cost)' }]),
				sql({ date_range: { range: 'last 12 months' }, filters: ['region_dd'] }, [
					{ metric: '{{metric_pick}}', series: 'product_line' }
				])
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- series:0
			SELECT toStartOfMonth(order_date) AS "order_date__month", sum(amount) AS "revenue"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__month

			-- series:1
			SELECT toStartOfMonth(order_date) AS "order_date__month", count(*) AS "order_count", region AS "region"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__month

			-- series:0
			SELECT toStartOfMonth(region) AS "region__month", sum(amount) FILTER (WHERE (channel = 'Web')) AS "web_revenue"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY region__month

			-- series:1
			SELECT toStartOfMonth(region) AS "region__month", sum(cost) AS "sum_cost"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY region__month

			-- series:0
			SELECT toStartOfMonth(order_date) AS "order_date__month", count(*) AS "order_count", category AS "category"
			 FROM csql.sales
			 WHERE (region='North')
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__month"
		`);
	});

	it('an unknown metric or a missing y issues nothing for that series', () => {
		expect(sql({ data: 'csql.sales', x: 'region' }, [{ metric: 'nope' }, {}, { y: 'count(*)' }]))
			.toMatchInlineSnapshot(`
			"-- series:2
			SELECT region AS "region", count(*) AS "count"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY region"
		`);
	});
});
