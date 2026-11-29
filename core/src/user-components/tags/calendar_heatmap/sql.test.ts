import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { calendarHeatmapSql, type CalendarHeatmapSqlProps } from './sql';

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
		calendarHeatmapSql.queries(props as unknown as CalendarHeatmapSqlProps, f.env, undefined)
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

describe('calendar_heatmap sql', () => {
	it('issues nothing without its required inputs', () => {
		expect(sql({ date: 'order_date', value: 'sum(amount)' })).toBe('');
		expect(sql({ data: 'csql.sales', date: 'order_date' })).toBe('');
		expect(sql({ metric: 'nope', date: 'order_date' })).toBe('');
	});

	it('basic', () => {
		expect(sql({ data: 'csql.sales', date: 'order_date', value: 'sum(amount)' }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT order_date AS "order_date", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date ASC"
		`);
	});

	it('conditional colors add a column', () => {
		expect(
			sql({
				data: 'csql.sales',
				date: 'order_date',
				value: 'sum(amount)',
				chart_options: {
					conditional_colors: "max(case when is_returned = 1 then '#f00' else null end)"
				}
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT order_date AS "order_date", sum(amount) AS "sum_amount", max(case when is_returned = 1 then '#f00' else null end) AS "max_case_when_is_returned_1_then_f00_else_null_end"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date ASC"
		`);
	});

	it('where, having, order, qualify, limit and date_range', () => {
		expect(sql({ data: 'csql.sales', date: 'order_date', value: 'sum(amount)', ...clauses }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT order_date AS "order_date", sum(amount) AS "sum_amount", 1
			 FROM csql.sales
			 WHERE (quantity > 2) AND (order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 HAVING (sum(amount) > 1000)
			 QUALIFY true
			 ORDER BY 1 asc LIMIT 4"
		`);
	});

	it('filters and inputs, with and without values', () => {
		expect(sql({ data: 'csql.sales', date: 'order_date', value: 'sum(amount)', ...inputs }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT order_date AS "order_date", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (region='North') AND (category = 'Hardware' and amount > 100 and product = )
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date ASC"
		`);
	});

	it('tooltip_fields add columns', () => {
		expect(sql({ data: 'csql.sales', date: 'order_date', value: 'sum(amount)', tooltip_fields }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT order_date AS "order_date", sum(amount) AS "sum_amount", count(*) AS "count", avg(amount) AS "avg_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date ASC"
		`);
	});

	it('metrics: plain, filtered, derived with a date range', () => {
		expect(
			[
				sql({ metric: 'revenue', date: 'order_date' }),
				sql({ metric: 'web_revenue', date: 'order_date', filters: ['region_dd'] }),
				sql({ metric: 'margin', date: 'order_date', date_range: { range: 'last 12 months' } })
			].join('\n\n')
		).toMatchInlineSnapshot(`
				"-- data
				SELECT order_date AS "order_date", sum(amount) AS "sum_amount"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY order_date ASC

				-- data
				SELECT order_date AS "order_date", sum(amount) FILTER (WHERE (channel = 'Web')) AS "sum_amount_filter_where_channel_web"
				 FROM csql.sales
				 WHERE (region='North')
				 GROUP BY ALL
				 
				 
				 ORDER BY order_date ASC

				-- data
				SELECT order_date AS "order_date", (sum(amount)) - sum(cost) AS "sum_amount_sum_cost"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY order_date ASC"
			`);
	});
});
