import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { buttonGroupSql, type ButtonGroupSqlProps } from './sql';

const fixture = sqlFixture({
	dropdowns: { region_dd: { value: 'West', column: 'region' } },
	textInputs: { min_qty: '2' },
	inlineQueries: { channels: 'select distinct channel from csql.sales' }
});

function sql(attributes: Record<string, unknown>) {
	const props = { id: 'bg', ...attributes } as unknown as ButtonGroupSqlProps;
	return fixture.render(buttonGroupSql.queries(props, fixture.env, undefined));
}

// input_tabs shares this query (inputTabsSql is optionsInputSql too).
describe('button_group sql', () => {
	it('issues nothing for child options alone', () => {
		expect(sql({})).toBe('');
		expect(sql({ data: 'csql.sales' })).toBe('');
	});

	it('options with a label', () => {
		expect(sql({ data: 'csql.sales', value_column: 'category', label_column: 'upper(category)' }))
			.toMatchInlineSnapshot(`
			"-- options
			SELECT category AS "value", upper(category) AS "label"
			 FROM csql.sales
			 WHERE (category IS NOT NULL)
			 GROUP BY ALL
			 
			 
			 ORDER BY category"
		`);
	});

	it('filters, a variable in where, order and date_range', () => {
		expect(
			sql({
				data: 'csql.sales',
				value_column: 'product',
				filters: ['region_dd'],
				where: "toString(quantity) != '{{min_qty}}'",
				order: 'product desc',
				date_range: { range: 'last 6 months', date: 'order_date' }
			})
		).toMatchInlineSnapshot(`
			"-- options
			SELECT product AS "value"
			 FROM csql.sales
			 WHERE (region='West') AND (product IS NOT NULL AND (toString(quantity) != '2')) AND (order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 
			 
			 ORDER BY product desc"
		`);
	});

	it('options from an inline query', () => {
		expect(sql({ data: 'channels', value_column: 'channel' })).toMatchInlineSnapshot(`
			"-- options
			SELECT channel AS "value"
			 FROM (select distinct channel from csql.sales) "__ev_inline_channels"
			 WHERE (channel IS NOT NULL)
			 GROUP BY ALL
			 
			 
			 ORDER BY channel"
		`);
	});
});
