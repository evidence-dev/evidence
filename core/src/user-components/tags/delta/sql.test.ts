import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { deltaSql, type DeltaSqlProps } from './sql';

const fixture = sqlFixture({
	modelProcessor: true,
	dropdowns: { region_dd: { value: 'North', column: 'region' }, val_pick: undefined },
	textInputs: { min_amount: '100', no_default: undefined },
	comparisonSelectors: { comp: 'prior period' },
	inlineQueries: {
		region_totals:
			'select region, sum(amount) as total, sum(target) as goal from csql.sales group by region'
	}
});

function sql(props: Record<string, unknown>) {
	return fixture.render(
		deltaSql.queries(props as unknown as DeltaSqlProps, fixture.env, undefined)
	);
}

const target = { compare_vs: 'target', target: '1000' };

describe('delta sql', () => {
	it('issues nothing without data and value, or with an unknown metric', () => {
		expect(sql({ data: 'csql.sales', comparison: target })).toBe('');
		expect(sql({ data: 'csql.sales', value: '{{val_pick}}', comparison: target })).toBe('');
		expect(sql({ metric: 'nope', comparison: target })).toBe('');
	});

	it('raw value with clauses, filters and inputs, limit defaulting to 1', () => {
		expect(
			[
				sql({
					data: 'csql.sales',
					value: 'sum(amount)',
					where: 'amount > {{min_amount}} and product != {{no_default}}',
					having: 'sum(amount) > 0',
					order: '1',
					qualify: 'true',
					filters: ['region_dd'],
					comparison: { compare_vs: 'target', target: 'sum(target)' }
				}),
				sql({ data: 'csql.sales', value: 'sum(amount)', limit: 5 })
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT sum(amount) AS "sum_amount", sum(target) as "__ev_sum_amount_target_comparison_compared_value", ("sum_amount" - (sum(target))) * 1.0 as "__ev_sum_amount_target_comparison_abs", (("sum_amount" - (sum(target))) * 1.0 / nullIf(abs((sum(target))), 0)) as "__ev_sum_amount_target_comparison_pct"
			 FROM csql.sales
			 WHERE (region='North') AND (amount > 100 and product != )
			 GROUP BY ALL
			 HAVING (sum(amount) > 0)
			 QUALIFY true
			 ORDER BY 1 LIMIT 1

			-- data
			SELECT sum(amount) AS "sum_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL LIMIT 5"
		`);
	});

	it('inline query as data', () => {
		expect(
			sql({
				data: 'region_totals',
				value: 'sum(total)',
				comparison: { compare_vs: 'target', target: 'sum(goal)' }
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT sum(total) AS "sum_total", sum(goal) as "__ev_sum_total_target_comparison_compared_value", ("sum_total" - (sum(goal))) * 1.0 as "__ev_sum_total_target_comparison_abs", (("sum_total" - (sum(goal))) * 1.0 / nullIf(abs((sum(goal))), 0)) as "__ev_sum_total_target_comparison_pct"
			 FROM (select region, sum(amount) as total, sum(target) as goal from csql.sales group by region) "__ev_inline_region_totals"
			 
			 GROUP BY ALL LIMIT 1"
		`);
	});

	it('comparisons: prior year, prior period via a selector, benchmark', () => {
		expect(
			[
				sql({
					data: 'csql.sales',
					value: 'sum(amount)',
					date_range: { range: 'last 12 months', date: 'order_date' },
					comparison: { compare_vs: 'prior year' }
				}),
				sql({
					data: 'csql.sales',
					value: 'count(*)',
					date_range: { range: 'last 3 months', date: 'order_date' },
					comparison: { compare_vs: '{{comp}}', display_type: 'abs' }
				}),
				sql({
					data: 'csql.sales',
					value: 'sum(amount)',
					where: "region = 'North'",
					comparison: { compare_vs: 'benchmark', benchmark: { agg: 'avg', subject: 'region' } }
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
			WITH main_query AS (SELECT count(*) AS "count", (formatDateTime(toDate('2026-03-31'), '%b %e/%y') || ' - ' || formatDateTime(toDate('2026-06-30'), '%b %e/%y')) as "__ev_count_prior_period_comparison_current_period", (formatDateTime(date_add(month, -3, toDate('2026-03-31')), '%b %e/%y') || ' - ' || formatDateTime(date_add(month, -3, toDate('2026-06-30')), '%b %e/%y')) as "__ev_count_prior_period_comparison_previous_period"
			 FROM csql.sales
			 WHERE (order_date >= toDate('2026-03-31') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL),
			comparison_1_fragment AS (SELECT count(*) as "__ev_count_prior_period_comparison"
			 FROM csql.sales
			 WHERE (order_date >= date_add(month, -3, toDate('2026-03-31')) AND order_date <= date_add(month, -3, toDate('2026-06-30')))
			 GROUP BY ALL)
			SELECT main_query.*, comparison_1_fragment."__ev_count_prior_period_comparison" as "__ev_count_prior_period_comparison_compared_value", (main_query."count" - comparison_1_fragment."__ev_count_prior_period_comparison") * 1.0 as "__ev_count_prior_period_comparison_abs", ((main_query."count" - comparison_1_fragment."__ev_count_prior_period_comparison") * 1.0 / nullIf(abs(comparison_1_fragment."__ev_count_prior_period_comparison"), 0)) as "__ev_count_prior_period_comparison_pct"
			FROM main_query
			LEFT JOIN comparison_1_fragment ON 1 = 1 LIMIT 1

			-- data
			WITH main_query AS (SELECT sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (region = 'North')
			 GROUP BY ALL),
			benchmark_1_fragment AS (WITH subject_totals AS (SELECT 
			 region as "region",
			 sum(amount) as "__ev_sum_amount_benchmark_avg_comparison_subject_total"
			 FROM csql.sales
			 
			 GROUP BY region)
			 SELECT
			 avg("__ev_sum_amount_benchmark_avg_comparison_subject_total") as "__ev_sum_amount_benchmark_avg_comparison_benchmark"
			 FROM subject_totals)
			SELECT main_query.*, benchmark_1_fragment."__ev_sum_amount_benchmark_avg_comparison_benchmark" as "__ev_sum_amount_benchmark_avg_comparison_compared_value", (main_query."sum_amount" - benchmark_1_fragment."__ev_sum_amount_benchmark_avg_comparison_benchmark") * 1.0 as "__ev_sum_amount_benchmark_avg_comparison_abs", ((main_query."sum_amount" - benchmark_1_fragment."__ev_sum_amount_benchmark_avg_comparison_benchmark") * 1.0 / nullIf(abs(benchmark_1_fragment."__ev_sum_amount_benchmark_avg_comparison_benchmark"), 0)) as "__ev_sum_amount_benchmark_avg_comparison_pct"
			FROM main_query
			LEFT JOIN benchmark_1_fragment ON 1=1 LIMIT 1"
		`);
	});

	it('metrics: with a target, and filtered with a prior-year comparison', () => {
		expect(
			[
				sql({ metric: 'revenue', comparison: { compare_vs: 'target', target: '100000' } }),
				sql({
					metric: 'web_revenue',
					filters: ['region_dd'],
					where: 'quantity > 1',
					date_range: { range: 'last 12 months', date: 'order_date' },
					comparison: { compare_vs: 'prior year' }
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT sum(amount) AS "sum_amount", 100000 as "__ev_sum_amount_target_comparison_compared_value", ("sum_amount" - (100000)) * 1.0 as "__ev_sum_amount_target_comparison_abs", (("sum_amount" - (100000)) * 1.0 / nullIf(abs((100000)), 0)) as "__ev_sum_amount_target_comparison_pct"
			 FROM csql.sales
			 
			 GROUP BY ALL LIMIT 1

			-- data
			WITH main_query AS (SELECT sum(amount) FILTER (WHERE (channel = 'Web')) AS "sum_amount_filter_where_channel_web", (formatDateTime(toDate('2025-07-01'), '%b %e/%y') || ' - ' || formatDateTime(toDate('2026-06-30'), '%b %e/%y')) as "__ev_sum_amount_filter_where_channel_web_prior_year_comparison_current_period", (formatDateTime(date_add(year, -1, toDate('2025-07-01')), '%b %e/%y') || ' - ' || formatDateTime(date_add(year, -1, toDate('2026-06-30')), '%b %e/%y')) as "__ev_sum_amount_filter_where_channel_web_prior_year_comparison_previous_period"
			 FROM csql.sales
			 WHERE (region='North') AND (quantity > 1) AND (order_date >= toDate('2025-07-01') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL),
			comparison_1_fragment AS (SELECT sum(amount) FILTER (WHERE (channel = 'Web')) as "__ev_sum_amount_filter_where_channel_web_prior_year_comparison"
			 FROM csql.sales
			 WHERE (region='North') AND (quantity > 1) AND (order_date >= date_add(year, -1, toDate('2025-07-01')) AND order_date <= date_add(year, -1, toDate('2026-06-30')))
			 GROUP BY ALL)
			SELECT main_query.*, comparison_1_fragment."__ev_sum_amount_filter_where_channel_web_prior_year_comparison" as "__ev_sum_amount_filter_where_channel_web_prior_year_comparison_compared_value", (main_query."sum_amount_filter_where_channel_web" - comparison_1_fragment."__ev_sum_amount_filter_where_channel_web_prior_year_comparison") * 1.0 as "__ev_sum_amount_filter_where_channel_web_prior_year_comparison_abs", ((main_query."sum_amount_filter_where_channel_web" - comparison_1_fragment."__ev_sum_amount_filter_where_channel_web_prior_year_comparison") * 1.0 / nullIf(abs(comparison_1_fragment."__ev_sum_amount_filter_where_channel_web_prior_year_comparison"), 0)) as "__ev_sum_amount_filter_where_channel_web_prior_year_comparison_pct"
			FROM main_query
			LEFT JOIN comparison_1_fragment ON 1 = 1 LIMIT 1"
		`);
	});
});
