import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { sliderSql, type SliderSqlProps } from './sql';

const fixture = sqlFixture({ dropdowns: { col_pick: 'cost' } });

function sql(attributes: Record<string, unknown>) {
	const props = { id: 'sl', ...attributes } as unknown as SliderSqlProps;
	return fixture.render(sliderSql.queries(props, fixture.env, undefined));
}

describe('slider sql', () => {
	it('issues nothing with fixed bounds and no data', () => {
		expect(sql({ min: 0, max: 10, initial_value: 4, value_column: 'quantity' })).toBe('');
	});

	it('min/max of a column, an expression, a variable column, and within a date_range', () => {
		expect(
			[
				sql({ data: 'csql.sales', value_column: 'amount' }),
				sql({ data: 'csql.sales', value_column: 'amount - cost', min: 0 }),
				sql({ data: 'csql.sales', value_column: '{{col_pick}}' }),
				sql({
					data: 'csql.sales',
					value_column: 'quantity',
					range: true,
					date_range: { range: 'last 6 months', date: 'order_date' }
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- range
			SELECT MIN(amount) AS "min_value", MAX(amount) AS "max_value"
			 FROM csql.sales
			 WHERE (amount IS NOT NULL)
			 GROUP BY ALL

			-- range
			SELECT MIN(amount - cost) AS "min_value", MAX(amount - cost) AS "max_value"
			 FROM csql.sales
			 WHERE (amount - cost IS NOT NULL)
			 GROUP BY ALL

			-- range
			SELECT MIN(cost) AS "min_value", MAX(cost) AS "max_value"
			 FROM csql.sales
			 WHERE (cost IS NOT NULL)
			 GROUP BY ALL

			-- range
			SELECT MIN(quantity) AS "min_value", MAX(quantity) AS "max_value"
			 FROM csql.sales
			 WHERE (quantity IS NOT NULL) AND (order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL"
		`);
	});
});
