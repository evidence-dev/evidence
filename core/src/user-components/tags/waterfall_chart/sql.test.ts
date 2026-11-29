import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { waterfallChartSql, type WaterfallChartSqlProps } from './sql';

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
		waterfallChartSql.queries(props as unknown as WaterfallChartSqlProps, f.env, undefined)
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

describe('waterfall_chart sql', () => {
	it('issues nothing without its required inputs', () => {
		expect(sql({ x: 'region', y: 'sum(amount)' })).toBe('');
	});

	it('bar_type rows from an inline query', () => {
		expect(
			sql(
				{ data: 'bridge', x: 'step', y: 'amount', bar_type: 'bar_type', order: 'step_order' },
				sqlFixture({
					inlineQueries: {
						bridge: "select 1 as step_order, 'Q1' as step, 100 as amount, 'total' as bar_type"
					}
				})
			)
		).toMatchInlineSnapshot(`
			"-- data
			SELECT step AS "step", amount AS "amount", bar_type AS "bar_type", step_order
			 FROM (select 1 as step_order, 'Q1' as step, 100 as amount, 'total' as bar_type) "__ev_inline_bridge"
			 
			 
			 
			 
			 ORDER BY step_order"
		`);
	});

	it('aggregated, with a breakdown, and with x_sort', () => {
		expect(
			[
				sql({ data: 'csql.sales', x: 'region', y: 'sum(amount)' }),
				sql({
					data: 'csql.sales',
					x: 'region',
					y: 'sum(amount)',
					breakdown: 'channel',
					breakdown_limit: 2
				}),
				sql({ data: 'csql.sales', x: 'product', y: 'sum(amount - cost)', x_sort: 'value_desc' })
			].join('\n\n')
		).toMatchInlineSnapshot(`
				"-- data
				SELECT region AS "region", sum(amount) AS "sum_amount"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount DESC

				-- data
				SELECT region AS "region", sum(amount) AS "sum_amount", channel AS "channel"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY region ASC

				-- data
				SELECT product AS "product", sum(amount - cost) AS "sum_amount_cost"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount_cost DESC"
			`);
	});

	it('date grains, from an attribute and an input, under both first days of week', () => {
		expect(
			[
				sql({ data: 'csql.sales', x: 'order_date', date_grain: 'week', y: 'sum(amount)' }),
				sql({ data: 'csql.sales', x: 'order_date', date_grain: '{{grain}}', y: 'sum(amount)' }),
				sql(
					{ data: 'csql.sales', x: 'order_date', date_grain: 'week', y: 'sum(amount)' },
					sqlFixture({ firstDayOfWeek: 'sunday' })
				)
			].join('\n\n')
		).toMatchInlineSnapshot(`
				"-- data
				SELECT toStartOfWeek(order_date, 5) AS "order_date__week", sum(amount) AS "sum_amount"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount DESC

				-- data
				SELECT toStartOfWeek(order_date, 5) AS "order_date__week", sum(amount) AS "sum_amount"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount DESC

				-- data
				SELECT toStartOfWeek(order_date, 0) AS "order_date__week", sum(amount) AS "sum_amount"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount DESC"
			`);
	});

	it('where, having, order, qualify, limit and date_range', () => {
		expect(sql({ data: 'csql.sales', x: 'product', y: 'sum(amount)', ...clauses }))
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

	it('filters and inputs in every clause, with and without values', () => {
		expect(
			sql({
				data: 'csql.sales',
				x: '{{col_pick}}',
				y: 'sum(amount)',
				...inputs,
				having: 'sum(amount) > {{min_amount}}',
				order: '{{col_pick}}'
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT , sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (region='North') AND (category = 'Hardware' and amount > 100 and product = )
			 GROUP BY ALL
			 HAVING (sum(amount) > 100)
			 
			 ORDER BY sum_amount DESC"
		`);
	});

	it('tooltip_fields add columns', () => {
		expect(sql({ data: 'csql.sales', x: 'region', y: 'sum(amount)', tooltip_fields }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", sum(amount) AS "sum_amount", count(*) AS "count", avg(amount) AS "avg_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY sum_amount DESC"
		`);
	});

	it('inline query as data', () => {
		expect(sql({ data: 'top_regions', x: 'region', y: 'sum(total)' })).toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", sum(total) AS "sum_total"
			 FROM (select region, category, channel, sum(amount) as total from csql.sales group by all) "__ev_inline_top_regions"
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY sum_total DESC"
		`);
	});
});
