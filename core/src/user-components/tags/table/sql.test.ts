import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { tableSql, type TableChildTag, type TableSqlProps, type TableSqlState } from './sql';

const fixture = sqlFixture({
	modelProcessor: true,
	dropdowns: {
		region_dd: { value: 'North', column: 'region' },
		cat_pick: 'Hardware',
		col_pick: undefined
	},
	textInputs: { min_amount: '100', no_default: undefined },
	comparisonSelectors: { comp: 'prior period' },
	inlineQueries: {
		region_totals:
			'select region, category, sum(amount) as total from csql.sales group by region, category'
	}
});

const dimension = (attributes: Record<string, unknown>): TableChildTag =>
	({ tag: 'dimension', attributes }) as TableChildTag;
const measure = (attributes: Record<string, unknown>): TableChildTag =>
	({ tag: 'measure', attributes }) as TableChildTag;
const pivot = (attributes: Record<string, unknown>): TableChildTag =>
	({ tag: 'pivot', attributes }) as TableChildTag;

function sql(
	attributes: Record<string, unknown>,
	childTags: TableChildTag[] = [],
	state: Partial<TableSqlState> = {}
) {
	const props = {
		dimensions: [],
		measures: [],
		pivots: [],
		...attributes,
		childTags
	} as unknown as TableSqlProps;
	return fixture.render(
		tableSql.queries(props, fixture.env, { ...tableSql.initialState!(props), ...state })
	);
}

describe('table sql', () => {
	it('plain table with clauses, date_range and filters', () => {
		expect(
			sql({
				data: 'csql.sales',
				where: 'quantity > 2',
				order: 'amount desc',
				qualify: 'true',
				limit: 25,
				date_range: { range: 'last 6 months', date: 'order_date' },
				filters: ['region_dd']
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT *
			 FROM csql.sales
			 WHERE (region='North') AND (quantity > 2) AND (order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30'))
			 
			 
			 QUALIFY true
			 ORDER BY amount desc LIMIT 25"
		`);
	});

	it('server-side pagination, a header sort and a page size override come from state', () => {
		expect(
			sql({ data: 'csql.sales', page_size: 20 }, [], {
				serverSidePaginated: true,
				page: 2,
				order: 'amount desc',
				pageSizeOverride: 50
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT *
			 FROM csql.sales
			 
			 
			 
			 
			 ORDER BY amount desc LIMIT 50 OFFSET 100"
		`);
	});

	it('array-form dimensions, measures and pivots', () => {
		expect(
			sql({
				data: 'csql.sales',
				dimensions: ['region', 'category'],
				measures: ['sum(amount)', 'count(*)'],
				pivots: ['channel']
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", category AS "category", sum(amount) AS "sum_amount", count(*) AS "count", channel AS "channel"
			 FROM csql.sales
			 
			 GROUP BY ALL"
		`);
	});

	it('children with a week grain, clauses, inputs and a pivot', () => {
		expect(
			sql(
				{
					data: 'csql.sales',
					where: 'amount > {{min_amount}}',
					having: 'sum(amount) > 0',
					order: 'region',
					filters: ['region_dd']
				},
				[
					dimension({ value: 'region', title: 'Region' }),
					dimension({ value: 'order_date', date_grain: 'week' }),
					pivot({ value: 'channel' }),
					measure({ value: 'sum(amount)', fmt: 'usd' }),
					measure({ value: 'sum(amount) / nullif(sum(quantity), 0) as avg_price' })
				]
			)
		).toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", toStartOfWeek(order_date, 5) AS "order_date__week", channel AS "channel", sum(amount) AS "sum_amount", sum(amount) / nullif(sum(quantity), 0) AS "avg_price"
			 FROM csql.sales
			 WHERE (region='North') AND (amount > 100)
			 GROUP BY ALL
			 HAVING (sum(amount) > 0)
			 
			 ORDER BY region"
		`);
	});

	it('subtotals wrap complex dimensions, including over an inline query', () => {
		expect(
			[
				sql({ data: 'csql.sales', subtotals: true }, [
					dimension({
						value: "case when region in ('North', 'East') then 'NE' else 'SW' end as zone"
					}),
					dimension({ value: 'category' }),
					measure({ value: 'sum(amount)' })
				]),
				sql({ data: 'region_totals', subtotals: true }, [
					dimension({ value: 'upper(region) as region_upper' }),
					measure({ value: 'sum(total)' })
				])
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT zone, category AS "category", sum(amount) AS "sum_amount", GROUPING(zone) AS "__ev_grouping_zone", GROUPING(category) AS "__ev_grouping_category", CASE WHEN GROUPING(zone) + GROUPING(category) = 2 AND 0 = 0 THEN 0 WHEN GROUPING(zone) = 0 AND GROUPING(category) = 1 THEN 1 WHEN GROUPING(zone) = 1 AND GROUPING(category) = 1 THEN 0 ELSE NULL END AS "__ev_subtotal_level", CASE
			 WHEN (CASE WHEN GROUPING(zone) + GROUPING(category) = 2 AND 0 = 0 THEN 0 WHEN GROUPING(zone) = 0 AND GROUPING(category) = 1 THEN 1 WHEN GROUPING(zone) = 1 AND GROUPING(category) = 1 THEN 0 ELSE NULL END) IS NULL THEN 'cell_data'
			 WHEN (CASE WHEN GROUPING(zone) + GROUPING(category) = 2 AND 0 = 0 THEN 0 WHEN GROUPING(zone) = 0 AND GROUPING(category) = 1 THEN 1 WHEN GROUPING(zone) = 1 AND GROUPING(category) = 1 THEN 0 ELSE NULL END) = 0 THEN 'row_total'
			 ELSE 'row_subtotal'
			 END AS "__ev_render_type"
			 FROM (SELECT *, case when region in ('North', 'East') then 'NE' else 'SW' end AS "zone" FROM csql.sales)
			 
			 GROUP BY GROUPING SETS ((zone, category), (zone), ())

			-- data
			SELECT region_upper, sum(total) AS "sum_total", GROUPING(region_upper) AS "__ev_grouping_region_upper", CASE WHEN GROUPING(region_upper) = 1 AND 0 = 0 THEN 0 WHEN GROUPING(region_upper) = 1 THEN 0 ELSE NULL END AS "__ev_subtotal_level", CASE
			 WHEN (CASE WHEN GROUPING(region_upper) = 1 AND 0 = 0 THEN 0 WHEN GROUPING(region_upper) = 1 THEN 0 ELSE NULL END) IS NULL THEN 'cell_data'
			 WHEN (CASE WHEN GROUPING(region_upper) = 1 AND 0 = 0 THEN 0 WHEN GROUPING(region_upper) = 1 THEN 0 ELSE NULL END) = 0 THEN 'row_total'
			 ELSE 'row_subtotal'
			 END AS "__ev_render_type"
			 FROM (SELECT *, upper(region) AS "region_upper" FROM (select region, category, sum(amount) as total from csql.sales group by region, category) "__ev_inline_region_totals")
			 
			 GROUP BY GROUPING SETS ((region_upper), ())"
		`);
	});

	it('row_conditional_colors on a plain table and on one with columns', () => {
		expect(
			[
				sql({
					data: 'csql.sales',
					limit: 20,
					row_conditional_colors: "case when amount > 500 then '#dcfce7' else null end"
				}),
				sql(
					{
						data: 'csql.sales',
						row_conditional_colors: "case when sum(amount) > 10000 then '#dcfce7' else null end"
					},
					[dimension({ value: 'region' }), measure({ value: 'sum(amount)' })]
				)
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT *
			 FROM (SELECT *, case when amount > 500 then '#dcfce7' else null end AS "__row_conditional_colors" FROM csql.sales) LIMIT 20

			-- data
			SELECT case when sum(amount) > 10000 then '#dcfce7' else null end AS "__row_conditional_colors", region AS "region", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL"
		`);
	});

	it('measure date ranges, comparisons, colour and sparkline viz, dimension helpers', () => {
		expect(
			sql({ data: 'csql.sales', date_range: { range: 'last 12 months', date: 'order_date' } }, [
				dimension({
					value: 'region',
					image: "'https://example.com/x.png'",
					link: "concat('/r/', region)",
					conditional_colors: "case when count(*) > 100 then '#22c55e' else null end"
				}),
				measure({
					value: 'sum(amount)',
					date_range: { range: 'last 6 months', date: 'order_date' }
				}),
				measure({ value: 'sum(amount)', comparison: { compare_vs: 'prior year' } }),
				measure({
					value: 'sum(cost)',
					comparison: { compare_vs: '{{comp}}', display_type: 'abs' }
				}),
				measure({
					value: 'sum(amount)',
					date_range: { range: 'last 3 months', date: 'order_date' },
					comparison: { compare_vs: 'target', target: 'target' }
				}),
				measure({
					value: 'sum(quantity)',
					viz: 'color',
					color_options: {
						scale_column: 'sum(cost)',
						conditional_colors: "case when sum(quantity) > 100 then '#22c55e' else '#ef4444' end"
					}
				}),
				measure({ value: 'count(*)', viz: 'sparkline', sparkline_options: { x: 'order_date' } })
			])
		).toMatchInlineSnapshot(`
			"-- data
			WITH main_query AS (SELECT region AS "region", any('https://example.com/x.png') AS "__image_region", any(concat('/r/', region)) AS "__link_region", case when count(*) > 100 then '#22c55e' else null end AS "__cc_region", sum(amount) FILTER (WHERE order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30')) AS "sum_amount__l6m", sum(amount) AS "__ev_sum_amount_prior_year_comparison", sum(cost) AS "__ev_sum_cost_prior_period_comparison", sum(amount) FILTER (WHERE order_date >= toDate('2026-03-31') AND order_date <= toDate('2026-06-30')) AS "__ev_sum_amount_l3m_target_comparison", sum(quantity) AS "sum_quantity", sum(cost) AS "sum_cost", case when sum(quantity) > 100 then '#22c55e' else '#ef4444' end AS "case_when_sum_quantity_100_then_22c55e_else_ef4444_end", sum(target) FILTER (WHERE order_date >= toDate('2026-03-31') AND order_date <= toDate('2026-06-30')) as "__ev_sum_amount_l3m_target_comparison_compared_value", ("__ev_sum_amount_l3m_target_comparison" - (sum(target) FILTER (WHERE order_date >= toDate('2026-03-31') AND order_date <= toDate('2026-06-30')))) * 1.0 as "__ev_sum_amount_l3m_target_comparison_abs", (("__ev_sum_amount_l3m_target_comparison" - (sum(target) FILTER (WHERE order_date >= toDate('2026-03-31') AND order_date <= toDate('2026-06-30')))) * 1.0 / nullIf(abs((sum(target) FILTER (WHERE order_date >= toDate('2026-03-31') AND order_date <= toDate('2026-06-30')))), 0)) as "__ev_sum_amount_l3m_target_comparison_pct", (formatDateTime(toDate('2025-07-01'), '%b %e/%y') || ' - ' || formatDateTime(toDate('2026-06-30'), '%b %e/%y')) as "__ev_sum_amount_prior_year_comparison_current_period", (formatDateTime(date_add(year, -1, toDate('2025-07-01')), '%b %e/%y') || ' - ' || formatDateTime(date_add(year, -1, toDate('2026-06-30')), '%b %e/%y')) as "__ev_sum_amount_prior_year_comparison_previous_period", (formatDateTime(toDate('2025-07-01'), '%b %e/%y') || ' - ' || formatDateTime(toDate('2026-06-30'), '%b %e/%y')) as "__ev_sum_cost_prior_period_comparison_current_period", (formatDateTime(date_add(month, -12, toDate('2025-07-01')), '%b %e/%y') || ' - ' || formatDateTime(date_add(month, -12, toDate('2026-06-30')), '%b %e/%y')) as "__ev_sum_cost_prior_period_comparison_previous_period"
			 FROM csql.sales
			 WHERE (order_date >= toDate('2025-07-01') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL),
			comparison_1_fragment AS (SELECT region as region, sum(amount) as "__ev_sum_amount_prior_year_comparison"
			 FROM csql.sales
			 WHERE (order_date >= date_add(year, -1, toDate('2025-07-01')) AND order_date <= date_add(year, -1, toDate('2026-06-30')))
			 GROUP BY ALL),
			comparison_2_fragment AS (SELECT region as region, sum(cost) as "__ev_sum_cost_prior_period_comparison"
			 FROM csql.sales
			 WHERE (order_date >= date_add(month, -12, toDate('2025-07-01')) AND order_date <= date_add(month, -12, toDate('2026-06-30')))
			 GROUP BY ALL),
			sparkline_1_fragment AS (SELECT region, arraySort(x -> x.1, groupArray((x_val, y_val))) as "__ev_sparkline_count"
			 FROM (SELECT region AS "region", toStartOfMonth(order_date) as x_val, count(*) as y_val
			 FROM csql.sales
			 
			 GROUP BY region, toStartOfMonth(order_date)) as "__ev_spark_src"
			 GROUP BY region)
			SELECT main_query.region as region, main_query.__image_region as __image_region, main_query.__link_region as __link_region, main_query.__cc_region as __cc_region, main_query.sum_amount__l6m as sum_amount__l6m, main_query.__ev_sum_amount_prior_year_comparison as __ev_sum_amount_prior_year_comparison, main_query.__ev_sum_cost_prior_period_comparison as __ev_sum_cost_prior_period_comparison, main_query.__ev_sum_amount_l3m_target_comparison as __ev_sum_amount_l3m_target_comparison, main_query.sum_quantity as sum_quantity, main_query.sum_cost as sum_cost, main_query.case_when_sum_quantity_100_then_22c55e_else_ef4444_end as case_when_sum_quantity_100_then_22c55e_else_ef4444_end, main_query."__ev_sum_amount_l3m_target_comparison_compared_value" as "__ev_sum_amount_l3m_target_comparison_compared_value", main_query."__ev_sum_amount_l3m_target_comparison_abs" as "__ev_sum_amount_l3m_target_comparison_abs", main_query."__ev_sum_amount_l3m_target_comparison_pct" as "__ev_sum_amount_l3m_target_comparison_pct", main_query."__ev_sum_amount_prior_year_comparison_current_period" as "__ev_sum_amount_prior_year_comparison_current_period", main_query."__ev_sum_amount_prior_year_comparison_previous_period" as "__ev_sum_amount_prior_year_comparison_previous_period", main_query."__ev_sum_cost_prior_period_comparison_current_period" as "__ev_sum_cost_prior_period_comparison_current_period", main_query."__ev_sum_cost_prior_period_comparison_previous_period" as "__ev_sum_cost_prior_period_comparison_previous_period", comparison_1_fragment."__ev_sum_amount_prior_year_comparison" as "__ev_sum_amount_prior_year_comparison_compared_value", (main_query."__ev_sum_amount_prior_year_comparison" - comparison_1_fragment."__ev_sum_amount_prior_year_comparison") * 1.0 as "__ev_sum_amount_prior_year_comparison_abs", ((main_query."__ev_sum_amount_prior_year_comparison" - comparison_1_fragment."__ev_sum_amount_prior_year_comparison") * 1.0 / nullIf(abs(comparison_1_fragment."__ev_sum_amount_prior_year_comparison"), 0)) as "__ev_sum_amount_prior_year_comparison_pct", comparison_2_fragment."__ev_sum_cost_prior_period_comparison" as "__ev_sum_cost_prior_period_comparison_compared_value", (main_query."__ev_sum_cost_prior_period_comparison" - comparison_2_fragment."__ev_sum_cost_prior_period_comparison") * 1.0 as "__ev_sum_cost_prior_period_comparison_abs", ((main_query."__ev_sum_cost_prior_period_comparison" - comparison_2_fragment."__ev_sum_cost_prior_period_comparison") * 1.0 / nullIf(abs(comparison_2_fragment."__ev_sum_cost_prior_period_comparison"), 0)) as "__ev_sum_cost_prior_period_comparison_pct", sparkline_1_fragment."__ev_sparkline_count"
			FROM main_query
			LEFT JOIN comparison_1_fragment ON main_query."region" <=> comparison_1_fragment."region"
			LEFT JOIN comparison_2_fragment ON main_query."region" <=> comparison_2_fragment."region"
			LEFT JOIN sparkline_1_fragment ON main_query."region" <=> sparkline_1_fragment."region""
		`);
	});

	it('benchmark comparisons add hidden subject and within columns', () => {
		expect(
			sql({ data: 'csql.sales' }, [
				dimension({ value: 'product' }),
				measure({
					value: 'sum(amount)',
					comparison: {
						compare_vs: 'benchmark',
						benchmark: { agg: 'avg', subject: 'product', within: ['region'] }
					}
				})
			])
		).toMatchInlineSnapshot(`
			"-- data
			WITH main_query AS (SELECT any(region) AS __benchmark_region, product AS "product", sum(amount) AS "__ev_sum_amount_benchmark_comparison"
			 FROM csql.sales
			 
			 GROUP BY ALL),
			benchmark_1_fragment AS (WITH subject_totals AS (SELECT 
			 product as "product",
			 region as "region",
			 sum(amount) as "__ev_sum_amount_benchmark_comparison_subject_total"
			 FROM csql.sales
			 
			 GROUP BY product, region)
			 SELECT
			 "region",
			 avg("__ev_sum_amount_benchmark_comparison_subject_total") as "__ev_sum_amount_benchmark_comparison_benchmark"
			 FROM subject_totals
			 GROUP BY "region")
			SELECT main_query.*, benchmark_1_fragment."__ev_sum_amount_benchmark_comparison_benchmark" as "__ev_sum_amount_benchmark_comparison_compared_value", (main_query."__ev_sum_amount_benchmark_comparison" - benchmark_1_fragment."__ev_sum_amount_benchmark_comparison_benchmark") * 1.0 as "__ev_sum_amount_benchmark_comparison_abs", ((main_query."__ev_sum_amount_benchmark_comparison" - benchmark_1_fragment."__ev_sum_amount_benchmark_comparison_benchmark") * 1.0 / nullIf(abs(benchmark_1_fragment."__ev_sum_amount_benchmark_comparison_benchmark"), 0)) as "__ev_sum_amount_benchmark_comparison_pct"
			FROM main_query
			LEFT JOIN benchmark_1_fragment ON main_query."__benchmark_region" <=> benchmark_1_fragment."region""
		`);
	});

	it('metric measures supply the FROM, even from a measure with validation errors', () => {
		expect(
			[
				sql({}, [
					dimension({ value: 'region' }),
					measure({ metric: 'revenue' }),
					measure({ metric: 'web_revenue' })
				]),
				sql({}, [
					dimension({ value: 'region' }),
					{ ...measure({ metric: 'revenue' }), hasBlockingError: true },
					measure({ value: 'count(*)' })
				])
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", sum(amount) AS "revenue", sum(amount) FILTER (WHERE (channel = 'Web')) AS "web_revenue"
			 FROM csql.sales
			 
			 GROUP BY ALL

			-- data
			SELECT region AS "region", count(*) AS "count"
			 FROM csql.sales
			 
			 GROUP BY ALL"
		`);
	});

	it('variables, and a search term matched against the columns or the last result', () => {
		expect(
			[
				sql(
					{ data: 'csql.sales', where: 'category = {{cat_pick}} and product != {{no_default}}' },
					[dimension({ value: '{{col_pick}}' }), measure({ value: 'sum(amount)' })]
				),
				sql(
					{ data: 'csql.sales', search: true },
					[dimension({ value: 'product' }), measure({ value: 'sum(amount)' })],
					{ searchTerm: ' Alpha ' }
				),
				sql({ data: 'csql.sales', search: true }, [], {
					searchTerm: 'Alpha',
					resultColumnNames: ['region', 'product']
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT , sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (category = 'Hardware' and product != )
			 GROUP BY ALL

			-- data
			SELECT product AS "product", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 HAVING ((CAST("product" AS Nullable(String)) ILIKE '%Alpha%' OR CAST("sum_amount" AS Nullable(String)) ILIKE '%Alpha%'))

			-- data
			SELECT *
			 FROM csql.sales
			 WHERE ((CAST("region" AS Nullable(String)) ILIKE '%Alpha%' OR CAST("product" AS Nullable(String)) ILIKE '%Alpha%'))"
		`);
	});

	it('asks for stable pages only when they are shown together', () => {
		const props = {
			data: 'csql.sales',
			dimensions: [],
			measures: [],
			pivots: [],
			childTags: [dimension({ value: 'region' })]
		} as unknown as TableSqlProps;
		const stablePages = (state: Partial<TableSqlState>) =>
			tableSql.queries(props, fixture.env, { ...tableSql.initialState!(props), ...state })[0].config
				?.stablePages;
		expect(stablePages({ stablePages: true })).toBe(true);
		expect(stablePages({})).toBe(false);
	});
});
