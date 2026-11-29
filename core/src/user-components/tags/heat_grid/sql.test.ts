import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { heatGridSql, type HeatGridSqlProps } from './sql';

const fixture = sqlFixture({
	modelProcessor: true,
	dropdowns: { region_dd: { value: 'North', column: 'region' }, val_pick: undefined },
	textInputs: { min_amount: '100' },
	inlineQueries: {
		region_totals: 'select region, sum(amount) as total from csql.sales group by region'
	}
});

function sql(props: Record<string, unknown>) {
	return fixture.render(
		heatGridSql.queries(
			{ thresholds: [1000, 5000], ...props } as unknown as HeatGridSqlProps,
			fixture.env,
			undefined
		)
	);
}

describe('heat_grid sql', () => {
	it('issues nothing without data and value', () => {
		expect(sql({ data: 'csql.sales', dimension: 'region' })).toBe('');
		expect(sql({ data: 'csql.sales', dimension: 'region', value: '{{val_pick}}' })).toBe('');
		expect(sql({ metric: 'nope', dimension: 'region' })).toBe('');
	});

	it('raw value with clauses, filters and inputs', () => {
		expect(
			sql({
				data: 'csql.sales',
				dimension: 'product',
				value: 'sum(amount)',
				where: 'amount > {{min_amount}}',
				having: 'sum(amount) > 1000',
				order: 'product asc',
				qualify: 'true',
				limit: 4,
				filters: ['region_dd']
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT product AS "product", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (region='North') AND (amount > 100)
			 GROUP BY ALL
			 HAVING (sum(amount) > 1000)
			 QUALIFY true
			 ORDER BY product asc LIMIT 4"
		`);
	});

	it('inline query as data', () => {
		expect(sql({ data: 'region_totals', dimension: 'region', value: 'sum(total)' }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", sum(total) AS "sum_total"
			 FROM (select region, sum(amount) as total from csql.sales group by region) "__ev_inline_region_totals"
			 
			 GROUP BY ALL"
		`);
	});

	it('metrics: plain and filtered', () => {
		expect(
			[
				sql({ metric: 'revenue', dimension: 'region' }),
				sql({ metric: 'web_revenue', dimension: 'category', filters: ['region_dd'] })
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL

			-- data
			SELECT category AS "category", sum(amount) FILTER (WHERE (channel = 'Web')) AS "sum_amount_filter_where_channel_web"
			 FROM csql.sales
			 WHERE (region='North')
			 GROUP BY ALL"
		`);
	});
});
