import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { SnowflakeDialect } from '../../../sql-dialect';
import { dropdownSql, type DropdownSqlProps, type DropdownSqlState } from './sql';

const fixture = sqlFixture({
	dropdowns: {
		region_dd: { value: 'North', column: 'region' },
		cat_dd: { value: 'Hardware', column: 'category' },
		static_dd: 'channel'
	},
	textInputs: { min_qty: '2' },
	inlineQueries: {
		region_list: 'select distinct region, lower(region) as region_label from csql.sales'
	}
});

function props(attributes: Record<string, unknown>) {
	return { id: 'dd', ...attributes } as unknown as DropdownSqlProps;
}

function sql(p: DropdownSqlProps, state: DropdownSqlState, f = fixture) {
	return f.render(dropdownSql.queries(p, f.env, state));
}

function initial(p: DropdownSqlProps): DropdownSqlState {
	return dropdownSql.initialState!(p);
}

describe('dropdown sql', () => {
	it('initialState is the initial_value selection, no search, no cascading predicates', () => {
		expect([
			initial(props({})),
			initial(props({ initial_value: 'Hardware' })),
			initial(props({ initial_value: ['Alpha', 'Echo'] })),
			initial(props({ multiple: true, initial_value: ['Alpha', 'Echo'] })),
			initial(props({ multiple: true, initial_value: 'Alpha' }))
		]).toEqual([
			{ selected: [], search: '' },
			{ selected: ['Hardware'], search: '' },
			{ selected: ['Alpha'], search: '' },
			{ selected: ['Alpha', 'Echo'], search: '' },
			{ selected: ['Alpha'], search: '' }
		]);
	});

	it('issues nothing without data or value_column (static options)', () => {
		const p = props({ options: ['North', 'South'], initial_value: 'North' });
		expect(dropdownSql.queries(p, fixture.env, initial(p))).toEqual([]);
		const noColumn = props({ data: 'csql.sales' });
		expect(dropdownSql.queries(noColumn, fixture.env, initial(noColumn))).toEqual([]);
	});

	it('options only, then options + selected once a value is picked', () => {
		const p = props({ data: 'csql.sales', value_column: 'region' });
		expect(sql(p, initial(p))).toMatchInlineSnapshot(`
			"-- options
			SELECT region AS "value"
			 FROM csql.sales
			 WHERE (region IS NOT NULL)
			 GROUP BY ALL
			 
			 
			 ORDER BY region LIMIT 10000"
		`);
		expect(sql(p, { ...initial(p), selected: ["O'Hare", 'North'] })).toMatchInlineSnapshot(`
			"-- options
			SELECT region AS "value"
			 FROM csql.sales
			 WHERE (region IS NOT NULL)
			 GROUP BY ALL
			 
			 
			 ORDER BY region LIMIT 10000

			-- selected
			SELECT region AS "value"
			 FROM csql.sales
			 WHERE (region IS NOT NULL AND region IN ('O\\'Hare','North'))
					GROUP BY ALL
					
					
					ORDER BY region LIMIT 10000"
		`);
	});

	it('label_column with an initial value', () => {
		const p = props({
			data: 'csql.sales',
			value_column: 'category',
			label_column: 'upper(category)',
			initial_value: 'Hardware'
		});
		expect(sql(p, initial(p))).toMatchInlineSnapshot(`
			"-- options
			SELECT category AS "value", upper(category) AS "label"
			 FROM csql.sales
			 WHERE (category IS NOT NULL)
			 GROUP BY ALL
			 
			 
			 ORDER BY category LIMIT 10000

			-- selected
			SELECT category AS "value", upper(category) AS "label"
			 FROM csql.sales
			 WHERE (category IS NOT NULL AND category IN ('Hardware'))
			 GROUP BY ALL
			 
			 
			 ORDER BY category LIMIT 10000"
		`);
	});

	it('search narrows options only; the selected query keeps the unsearched filters', () => {
		const p = props({
			data: 'csql.sales',
			value_column: 'product',
			label_column: 'lower(product)'
		});
		expect(sql(p, { selected: ['Echo'], search: "o'b" })).toMatchInlineSnapshot(`
				"-- options
				SELECT product AS "value", lower(product) AS "label"
				 FROM csql.sales
				 WHERE (product IS NOT NULL AND (CAST(product AS Nullable(String)) ILIKE '%o\\'b%' OR CAST(lower(product) AS Nullable(String)) ILIKE '%o\\'b%'))
				 GROUP BY ALL
				 
				 
				 ORDER BY product LIMIT 10000

				-- selected
				SELECT product AS "value", lower(product) AS "label"
				 FROM csql.sales
				 WHERE (product IS NOT NULL AND product IN ('Echo'))
				 GROUP BY ALL
				 
				 
				 ORDER BY product LIMIT 10000"
			`);
	});

	it('cascading filters, a variable in where, order and date_range', () => {
		const p = props({
			data: 'csql.sales',
			value_column: 'product',
			filters: ['region_dd', 'cat_dd'],
			where: "toString(quantity) != '{{min_qty}}'",
			order: 'product desc',
			date_range: { range: 'last 6 months', date: 'order_date' },
			select_first: true
		});
		const state: DropdownSqlState = initial(p);
		expect(sql(p, state)).toMatchInlineSnapshot(`
			"-- options
			SELECT product AS "value"
			 FROM csql.sales
			 WHERE (product IS NOT NULL AND (region='North' AND category='Hardware') AND (toString(quantity) != '2')) AND (order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 
			 
			 ORDER BY product desc LIMIT 10000"
		`);
		expect(sql(p, { ...state, selected: ['Foxtrot'] })).toMatchInlineSnapshot(`
			"-- options
			SELECT product AS "value"
			 FROM csql.sales
			 WHERE (product IS NOT NULL AND (region='North' AND category='Hardware') AND (toString(quantity) != '2')) AND (order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 
			 
			 ORDER BY product desc LIMIT 10000

			-- selected
			SELECT product AS "value"
			 FROM csql.sales
			 WHERE (product IS NOT NULL AND (region='North' AND category='Hardware') AND (toString(quantity) != '2') AND product IN ('Foxtrot')) AND (order_date >= toDate('2025-12-31') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 
			 
			 ORDER BY product desc LIMIT 10000"
		`);
	});

	it('inline query as data, and a variable value_column', () => {
		const inline = props({
			data: 'region_list',
			value_column: 'region',
			label_column: 'region_label'
		});
		const variable = props({ data: 'csql.sales', value_column: '{{static_dd}}' });
		expect([sql(inline, initial(inline)), sql(variable, initial(variable))].join('\n\n'))
			.toMatchInlineSnapshot(`
			"-- options
			SELECT region AS "value", region_label AS "label"
			 FROM (select distinct region, lower(region) as region_label from csql.sales) "__ev_inline_region_list"
			 WHERE (region IS NOT NULL)
			 GROUP BY ALL
			 
			 
			 ORDER BY region LIMIT 10000

			-- options
			SELECT channel AS "value"
			 FROM csql.sales
			 WHERE (channel IS NOT NULL)
			 GROUP BY ALL
			 
			 
			 ORDER BY channel LIMIT 10000"
		`);
	});

	it('search and quoting per dialect', () => {
		const snowflake = sqlFixture({ dialect: new SnowflakeDialect() });
		const p = props({ data: 'sales', value_column: 'region', label_column: 'region_name' });
		expect(sql(p, { selected: ['North'], search: 'no' }, snowflake)).toMatchInlineSnapshot(`
				"-- options
				SELECT region AS "value", region_name AS "label"
				 FROM sales
				 WHERE (region IS NOT NULL AND (CAST(region AS VARCHAR) ILIKE '%no%' OR CAST(region_name AS VARCHAR) ILIKE '%no%'))
				 GROUP BY ALL
				 
				 
				 ORDER BY region LIMIT 10000

				-- selected
				SELECT region AS "value", region_name AS "label"
				 FROM sales
				 WHERE (region IS NOT NULL AND region IN ('North'))
				 GROUP BY ALL
				 
				 
				 ORDER BY region LIMIT 10000"
			`);
	});
});
