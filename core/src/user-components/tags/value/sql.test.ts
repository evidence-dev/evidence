import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { valueSql, type ValueSqlProps } from './sql';

const fixture = sqlFixture({
	modelProcessor: true,
	dropdowns: { region_dd: { value: 'North', column: 'region' }, val_pick: 'sum(cost)' },
	textInputs: { min_amount: '100', no_default: undefined },
	comparisonSelectors: { comp: 'prior year' },
	inlineQueries: {
		region_totals: 'select region, sum(amount) as total from csql.sales group by region'
	}
});

function sql(props: Record<string, unknown>) {
	return fixture.render(
		valueSql.queries(props as unknown as ValueSqlProps, fixture.env, undefined)
	);
}

describe('value sql', () => {
	it('issues nothing without data and value, or with an unknown metric', () => {
		expect(sql({ data: 'csql.sales' })).toBe('');
		expect(sql({ metric: 'nope', data: 'csql.sales', value: 'sum(amount)' })).toBe('');
	});

	it('raw value with clauses, date_range, filters and inputs', () => {
		expect(
			sql({
				data: 'csql.sales',
				value: '{{val_pick}}',
				where: 'amount > {{min_amount}} and product != {{no_default}}',
				having: 'sum(amount) > 0',
				order: '1',
				qualify: 'true',
				limit: 1,
				date_range: { range: 'last 6 months', date: 'order_date' },
				filters: ['region_dd']
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT sum(cost) AS "sum_cost", 1
			 FROM csql.sales
			 WHERE (region='North') AND (amount > 100 and product != ) AND (order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 HAVING (sum(amount) > 0)
			 QUALIFY true
			 ORDER BY 1 LIMIT 1"
		`);
	});

	it('inline query as data', () => {
		expect(sql({ data: 'region_totals', value: 'sum(total)' })).toMatchInlineSnapshot(`
			"-- data
			SELECT sum(total) AS "sum_total"
			 FROM (select region, sum(amount) as total from csql.sales group by region) "__ev_inline_region_totals"
			 
			 GROUP BY ALL LIMIT 1"
		`);
	});

	it('comparisons: a selector and a target', () => {
		expect(
			[
				sql({
					data: 'csql.sales',
					value: 'sum(amount)',
					date_range: { range: 'last 12 months', date: 'order_date' },
					comparison: { compare_vs: '{{comp}}' }
				}),
				sql({
					data: 'csql.sales',
					value: 'sum(amount)',
					comparison: { compare_vs: 'target', target: 'sum(target)', display_type: 'abs' }
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			WITH main_query AS (SELECT sum(amount) AS "sum_amount", (formatDateTime(toDate('2025-07-01'), '%b %e/%y') || ' - ' || formatDateTime(toDate('2026-06-30'), '%b %e/%y')) as "__ev_sum_amount_prior_year_comparison_current_period", (formatDateTime(date_add(year, -1, toDate('2025-07-01')), '%b %e/%y') || ' - ' || formatDateTime(date_add(year, -1, toDate('2026-06-30')), '%b %e/%y')) as "__ev_sum_amount_prior_year_comparison_previous_period"
			 FROM csql.sales
			 WHERE (order_date >= toDate('2025-07-01') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL),
			comparison_1_fragment AS (SELECT sum(amount) as "__ev_sum_amount_prior_year_comparison"
			 FROM csql.sales
			 WHERE (order_date >= date_add(year, -1, toDate('2025-07-01')) AND order_date <= date_add(year, -1, toDate('2026-06-30')))
			 GROUP BY ALL)
			SELECT main_query.*, comparison_1_fragment."__ev_sum_amount_prior_year_comparison" as "__ev_sum_amount_prior_year_comparison_compared_value", (main_query."sum_amount" - comparison_1_fragment."__ev_sum_amount_prior_year_comparison") * 1.0 as "__ev_sum_amount_prior_year_comparison_abs", ((main_query."sum_amount" - comparison_1_fragment."__ev_sum_amount_prior_year_comparison") * 1.0 / nullIf(abs(comparison_1_fragment."__ev_sum_amount_prior_year_comparison"), 0)) as "__ev_sum_amount_prior_year_comparison_pct"
			FROM main_query
			LEFT JOIN comparison_1_fragment ON 1 = 1 LIMIT 1

			-- data
			SELECT sum(amount) AS "sum_amount", sum(target) as "__ev_sum_amount_target_comparison_compared_value", ("sum_amount" - (sum(target))) * 1.0 as "__ev_sum_amount_target_comparison_abs", (("sum_amount" - (sum(target))) * 1.0 / nullIf(abs((sum(target))), 0)) as "__ev_sum_amount_target_comparison_pct"
			 FROM csql.sales
			 
			 GROUP BY ALL LIMIT 1"
		`);
	});

	it('metrics: plain, filtered, derived with a comparison', () => {
		expect(
			[
				sql({ metric: 'revenue' }),
				sql({ metric: 'web_revenue', filters: ['region_dd'], where: 'quantity > 1' }),
				sql({
					metric: 'margin',
					date_range: { range: 'last 12 months', date: 'order_date' },
					comparison: { compare_vs: 'prior year' }
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT sum(amount) AS "sum_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL LIMIT 1

			-- data
			SELECT sum(amount) FILTER (WHERE (channel = 'Web')) AS "sum_amount_filter_where_channel_web"
			 FROM csql.sales
			 WHERE (region='North') AND (quantity > 1)
			 GROUP BY ALL LIMIT 1

			-- data
			WITH main_query AS (SELECT (sum(amount)) - sum(cost) AS "sum_amount_sum_cost", (formatDateTime(toDate('2025-07-01'), '%b %e/%y') || ' - ' || formatDateTime(toDate('2026-06-30'), '%b %e/%y')) as "__ev_sum_amount_sum_cost_prior_year_comparison_current_period", (formatDateTime(date_add(year, -1, toDate('2025-07-01')), '%b %e/%y') || ' - ' || formatDateTime(date_add(year, -1, toDate('2026-06-30')), '%b %e/%y')) as "__ev_sum_amount_sum_cost_prior_year_comparison_previous_period"
			 FROM csql.sales
			 WHERE (order_date >= toDate('2025-07-01') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL),
			comparison_1_fragment AS (SELECT (sum(amount)) - sum(cost) as "__ev_sum_amount_sum_cost_prior_year_comparison"
			 FROM csql.sales
			 WHERE (order_date >= date_add(year, -1, toDate('2025-07-01')) AND order_date <= date_add(year, -1, toDate('2026-06-30')))
			 GROUP BY ALL)
			SELECT main_query.*, comparison_1_fragment."__ev_sum_amount_sum_cost_prior_year_comparison" as "__ev_sum_amount_sum_cost_prior_year_comparison_compared_value", (main_query."sum_amount_sum_cost" - comparison_1_fragment."__ev_sum_amount_sum_cost_prior_year_comparison") * 1.0 as "__ev_sum_amount_sum_cost_prior_year_comparison_abs", ((main_query."sum_amount_sum_cost" - comparison_1_fragment."__ev_sum_amount_sum_cost_prior_year_comparison") * 1.0 / nullIf(abs(comparison_1_fragment."__ev_sum_amount_sum_cost_prior_year_comparison"), 0)) as "__ev_sum_amount_sum_cost_prior_year_comparison_pct"
			FROM main_query
			LEFT JOIN comparison_1_fragment ON 1 = 1 LIMIT 1"
		`);
	});
});
