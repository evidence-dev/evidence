import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../../test-utils/component-sql';
import { horizontalBarChartSql, type HorizontalBarChartSqlProps } from './sql';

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
		horizontalBarChartSql.queries(props as unknown as HorizontalBarChartSqlProps, f.env, undefined)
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

describe('horizontal_bar_chart sql', () => {
	it('issues nothing without its required inputs', () => {
		expect(sql({ y: 'region', x: 'sum(amount)' })).toBe('');
		expect(sql({ data: 'csql.sales', y: 'region' })).toBe('');
		expect(sql({ data: 'csql.sales', x: 'sum(amount)' })).toBe('');
	});

	it('basic and with series', () => {
		expect(
			[
				sql({ data: 'csql.sales', y: 'region', x: 'sum(amount)' }),
				sql({ data: 'csql.sales', y: 'region', x: 'sum(amount)', series: 'channel' })
			].join('\n\n')
		).toMatchInlineSnapshot(`
				"-- data
				SELECT region AS "region", sum(amount) AS "sum_amount"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount desc

				-- data
				SELECT region AS "region", sum(amount) AS "sum_amount", channel AS "channel"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount desc, channel"
			`);
	});

	it('date grains, from an attribute and an input, under both first days of week', () => {
		expect(
			[
				sql({ data: 'csql.sales', y: 'order_date', date_grain: 'week', x: 'sum(amount)' }),
				sql({ data: 'csql.sales', y: 'order_date', date_grain: '{{grain}}', x: 'sum(amount)' }),
				sql(
					{ data: 'csql.sales', y: 'order_date', date_grain: 'week', x: 'sum(amount)' },
					sqlFixture({ firstDayOfWeek: 'sunday' })
				)
			].join('\n\n')
		).toMatchInlineSnapshot(`
				"-- data
				SELECT toStartOfWeek(order_date, 5) AS "order_date__week", sum(amount) AS "sum_amount"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount desc

				-- data
				SELECT toStartOfWeek(order_date, 5) AS "order_date__week", sum(amount) AS "sum_amount"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount desc

				-- data
				SELECT toStartOfWeek(order_date, 0) AS "order_date__week", sum(amount) AS "sum_amount"
				 FROM csql.sales
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY sum_amount desc"
			`);
	});

	it('y_sort', () => {
		expect(sql({ data: 'csql.sales', y: 'product', x: 'sum(amount)', y_sort: 'value_desc' }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT product AS "product", sum(amount) AS "sum_amount", product value_desc
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY product value_desc"
		`);
	});

	it('where, having, order, qualify, limit and date_range', () => {
		expect(sql({ data: 'csql.sales', y: 'product', x: 'sum(amount)', ...clauses }))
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

	it('filters and inputs, with and without values', () => {
		expect(sql({ data: 'csql.sales', y: '{{col_pick}}', x: 'sum(amount)', ...inputs })).toBe('');
		expect(
			sql({ data: 'csql.sales', y: 'product', x: 'sum(amount)', series: '{{col_pick}}', ...inputs })
		).toMatchInlineSnapshot(`
			"-- data
			SELECT product AS "product", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (region='North') AND (category = 'Hardware' and amount > 100 and product = )
			 GROUP BY ALL
			 
			 
			 ORDER BY sum_amount desc"
		`);
	});

	it('tooltip_fields add columns', () => {
		expect(sql({ data: 'csql.sales', y: 'region', x: 'sum(amount)', tooltip_fields }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", sum(amount) AS "sum_amount", count(*) AS "count", avg(amount) AS "avg_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY sum_amount desc"
		`);
	});

	it('inline query as data', () => {
		expect(sql({ data: 'top_regions', y: 'region', x: 'sum(total)' })).toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", sum(total) AS "sum_total"
			 FROM (select region, category, channel, sum(amount) as total from csql.sales group by all) "__ev_inline_top_regions"
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY sum_total desc"
		`);
	});
});
