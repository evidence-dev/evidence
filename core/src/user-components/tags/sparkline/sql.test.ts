import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { sparklineSql, type SparklineSqlProps } from './sql';

const fixture = sqlFixture({
	dropdowns: { region_dd: { value: 'North', column: 'region' }, y_pick: 'sum(cost)' },
	dateGrainSelectors: { grain: 'week' },
	textInputs: { min_amount: '100', no_default: undefined },
	inlineQueries: {
		monthly:
			'select toStartOfMonth(order_date) as month, sum(amount) as total from csql.sales group by month'
	}
});

function sql(props: Record<string, unknown>, firstDayOfWeek: 'sunday' | 'monday' = 'monday') {
	const env = { ...fixture.env, firstDayOfWeek };
	return fixture.render(
		sparklineSql.queries(props as unknown as SparklineSqlProps, env, undefined)
	);
}

describe('sparkline sql', () => {
	it('issues nothing without data, x and y', () => {
		expect(sql({ data: 'csql.sales', y: 'sum(amount)' })).toBe('');
		expect(sql({ metric: 'nope' })).toBe('');
	});

	it('basic, ordered by x', () => {
		expect(sql({ data: 'csql.sales', x: 'order_date', y: 'sum(amount)' })).toMatchInlineSnapshot(`
			"-- data
			SELECT order_date AS "order_date", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date"
		`);
	});

	it('date_grain with where, having, order, qualify and limit', () => {
		expect(
			sql({
				data: 'csql.sales',
				x: 'order_date',
				y: 'sum(amount)',
				date_grain: 'month',
				where: 'quantity > 2',
				having: 'sum(amount) > 0',
				order: 'order_date desc',
				qualify: 'true',
				limit: 10
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT toStartOfMonth(order_date) AS "order_date__month", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (quantity > 2)
			 GROUP BY ALL
			 HAVING (sum(amount) > 0)
			 QUALIFY true
			 ORDER BY "order_date__month" desc LIMIT 10"
		`);
	});

	it('a week grain starts on the project first day of the week', () => {
		const props = { data: 'csql.sales', x: 'order_date', y: 'count(*)', date_grain: 'week' };
		expect([sql(props, 'monday'), sql(props, 'sunday')].join('\n\n')).toMatchInlineSnapshot(`
			"-- data
			SELECT toStartOfWeek(order_date, 5) AS "order_date__week", count(*) AS "count"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__week

			-- data
			SELECT toStartOfWeek(order_date, 0) AS "order_date__week", count(*) AS "count"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__week"
		`);
	});

	it('date_range, filters and inputs', () => {
		expect(
			[
				sql({
					data: 'csql.sales',
					x: 'order_date',
					y: 'sum(amount)',
					date_range: { range: 'last 6 months', date: 'order_date' }
				}),
				sql({
					data: 'csql.sales',
					x: 'order_date',
					y: '{{y_pick}}',
					date_grain: '{{grain}}',
					filters: ['region_dd'],
					where: 'amount > {{min_amount}} and product != {{no_default}}'
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT order_date AS "order_date", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date

			-- data
			SELECT toStartOfWeek(order_date, 5) AS "order_date__week", sum(cost) AS "sum_cost"
			 FROM csql.sales
			 WHERE (region='North') AND (amount > 100 and product != )
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__week"
		`);
	});

	it('inline query as data', () => {
		expect(sql({ data: 'monthly', x: 'month', y: 'sum(total)' })).toMatchInlineSnapshot(`
			"-- data
			SELECT month AS "month", sum(total) AS "sum_total"
			 FROM (select toStartOfMonth(order_date) as month, sum(amount) as total from csql.sales group by month) "__ev_inline_monthly"
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY month"
		`);
	});

	it('metrics default x and grain to the view date, unless x points elsewhere', () => {
		expect(
			[
				sql({ metric: 'revenue' }),
				sql({ metric: 'order_count', x: 'order_ts' }),
				sql({
					metric: 'web_revenue',
					filters: ['region_dd'],
					date_range: { range: 'last 12 months' }
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT toStartOfMonth(order_date) AS "order_date__month", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__month

			-- data
			SELECT order_ts AS "order_ts", count(*) AS "count"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY order_ts

			-- data
			SELECT toStartOfMonth(order_date) AS "order_date__month", sum(amount) FILTER (WHERE (channel = 'Web')) AS "sum_amount_filter_where_channel_web"
			 FROM csql.sales
			 WHERE (region='North')
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date__month"
		`);
	});
});
