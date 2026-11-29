import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { customEchartSql, type CustomEchartSqlProps } from './sql';

const fixture = sqlFixture({
	dropdowns: { region_dd: { value: 'North', column: 'region' } },
	textInputs: { min_amount: '100', no_default: undefined },
	inlineQueries: {
		by_region: 'select region, sum(amount) as total from csql.sales group by region'
	}
});

function sql(props: Record<string, unknown>) {
	return fixture.render(
		customEchartSql.queries(props as unknown as CustomEchartSqlProps, fixture.env, undefined)
	);
}

describe('custom_echart sql', () => {
	it('selects every column of an inline query', () => {
		expect(sql({ data: 'by_region' })).toMatchInlineSnapshot(`
			"-- data
			SELECT *
			 FROM (select region, sum(amount) as total from csql.sales group by region) "__ev_inline_by_region""
		`);
	});

	it('where, having, order, qualify and limit', () => {
		expect(
			sql({
				data: 'csql.sales',
				where: 'quantity > 2',
				having: '1 = 1',
				order: 'order_id',
				qualify: 'true',
				limit: 20
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT *
			 FROM csql.sales
			 WHERE (quantity > 2)
			 
			 HAVING (1 = 1)
			 QUALIFY true
			 ORDER BY order_id LIMIT 20"
		`);
	});

	it('date_range, filters and inputs', () => {
		expect(
			[
				sql({
					data: 'csql.sales',
					filters: ['region_dd'],
					limit: 50,
					date_range: { range: 'last 6 months', date: 'order_date' }
				}),
				sql({
					data: 'csql.sales',
					where: 'amount > {{min_amount}} and product != {{no_default}}',
					limit: 10
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT *
			 FROM csql.sales
			 WHERE (region='North') AND (order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30')) LIMIT 50

			-- data
			SELECT *
			 FROM csql.sales
			 WHERE (amount > 100 and product != ) LIMIT 10"
		`);
	});
});
