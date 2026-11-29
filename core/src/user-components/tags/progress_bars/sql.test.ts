import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { progressBarsSql, type ProgressBarsSqlProps } from './sql';

const fixture = sqlFixture({
	modelProcessor: true,
	dropdowns: { region_dd: { value: 'North', column: 'region' }, val_pick: undefined },
	textInputs: { min_amount: '100' },
	inlineQueries: {
		region_totals:
			'select region, sum(amount) as total, sum(target) as goal from csql.sales group by region'
	}
});

function sql(props: Record<string, unknown>) {
	return fixture.render(
		progressBarsSql.queries(props as unknown as ProgressBarsSqlProps, fixture.env, undefined)
	);
}

describe('progress_bars sql', () => {
	it('issues nothing until data, dimension, numerator and denominator all resolve', () => {
		expect(sql({ data: 'csql.sales', dimension: 'region', numerator: 'sum(amount)' })).toBe('');
		expect(
			sql({
				data: 'csql.sales',
				dimension: 'region',
				numerator: '{{val_pick}}',
				denominator: 'sum(target)'
			})
		).toBe('');
		expect(sql({ metric: 'nope', dimension: 'region', numerator: 'sum(cost)' })).toBe('');
	});

	it('raw with clauses, filters and inputs', () => {
		expect(
			sql({
				data: 'csql.sales',
				dimension: 'product',
				numerator: 'sum(cost)',
				denominator: 'sum(amount)',
				where: 'amount > {{min_amount}}',
				having: 'sum(amount) > 1000',
				order: 'product asc',
				qualify: 'true',
				limit: 4,
				filters: ['region_dd']
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT product AS "product", sum(cost) AS "sum_cost", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 WHERE (region='North') AND (amount > 100)
			 GROUP BY ALL
			 HAVING (sum(amount) > 1000)
			 QUALIFY true
			 ORDER BY product asc LIMIT 4"
		`);
	});

	it('inline query as data', () => {
		expect(
			sql({
				data: 'region_totals',
				dimension: 'region',
				numerator: 'sum(total)',
				denominator: 'sum(goal)'
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "region", sum(total) AS "sum_total", sum(goal) AS "sum_goal"
			 FROM (select region, sum(amount) as total, sum(target) as goal from csql.sales group by region) "__ev_inline_region_totals"
			 
			 GROUP BY ALL"
		`);
	});

	it('metrics: denominator from the metric, a view dimension, and an explicit override', () => {
		expect(
			[
				sql({
					metric: 'revenue',
					dimension: 'product_line',
					numerator: "sumIf(amount, channel = 'Web')"
				}),
				sql({
					metric: 'revenue',
					dimension: 'region',
					numerator: 'sum(cost)',
					denominator: 'sum(amount) * 2',
					filters: ['region_dd']
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT category AS "category", sumIf(amount, channel = 'Web') AS "sumif_amount_channel_web", sum(amount) AS "sum_amount"
			 FROM csql.sales
			 
			 GROUP BY ALL

			-- data
			SELECT region AS "region", sum(cost) AS "sum_cost", sum(amount) * 2 AS "sum_amount_2"
			 FROM csql.sales
			 WHERE (region='North')
			 GROUP BY ALL"
		`);
	});
});
