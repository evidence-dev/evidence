import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { repeatSql, type RepeatSqlProps } from './sql';

const fixture = sqlFixture({
	dropdowns: {
		region_dd: { value: 'North', column: 'region' },
		col_pick: 'channel',
		no_pick: undefined,
		sneaky: 'current_user'
	},
	textInputs: { min_amount: '900' },
	inlineQueries: { regions: 'select distinct region from csql.sales' }
});

function sql(props: Record<string, unknown>) {
	return fixture.render(
		repeatSql.queries(props as unknown as RepeatSqlProps, fixture.env, undefined)
	);
}

describe('repeat sql', () => {
	it('issues nothing without an id', () => {
		expect(sql({ data: 'csql.sales', column: 'region' })).toBe('');
	});

	it('distinct values of a column, with where and filters folded in', () => {
		expect(
			[
				sql({ id: 'r', data: 'csql.sales', column: 'region' }),
				sql({ id: 'r', data: 'csql.sales', column: 'product', where: 'amount > {{min_amount}}' }),
				sql({ id: 'r', data: 'csql.sales', column: 'category', filters: ['region_dd'] })
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "value"
			 FROM csql.sales
			 WHERE (region IS NOT NULL)
			 GROUP BY ALL
			 
			 
			 ORDER BY region ASC

			-- data
			SELECT product AS "value"
			 FROM csql.sales
			 WHERE (product IS NOT NULL AND amount > 900)
			 GROUP BY ALL
			 
			 
			 ORDER BY product ASC

			-- data
			SELECT category AS "value"
			 FROM csql.sales
			 WHERE (category IS NOT NULL AND region='North')
			 GROUP BY ALL
			 
			 
			 ORDER BY category ASC"
		`);
	});

	it('quotes a column that arrives through a variable, keeping expressions around it', () => {
		expect(
			[
				sql({ id: 'r', data: 'csql.sales', column: '{{col_pick}}' }),
				sql({ id: 'r', data: 'csql.sales', column: 'upper({{col_pick}})' }),
				sql({ id: 'r', data: 'csql.sales', column: '{{no_pick}}' }),
				sql({ id: 'r', data: 'csql.sales', column: '{{sneaky}}' })
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT channel AS "value"
			 FROM csql.sales
			 WHERE (channel IS NOT NULL)
			 GROUP BY ALL
			 
			 
			 ORDER BY channel ASC

			-- data
			SELECT upper(channel) AS "value"
			 FROM csql.sales
			 WHERE (upper(channel) IS NOT NULL)
			 GROUP BY ALL
			 
			 
			 ORDER BY upper(channel) ASC

			-- data
			SELECT "" AS "value"
			 FROM csql.sales
			 WHERE ("" IS NOT NULL)
			 GROUP BY ALL
			 
			 
			 ORDER BY "" ASC

			-- data
			SELECT "current_user" AS "value"
			 FROM csql.sales
			 WHERE ("current_user" IS NOT NULL)
			 GROUP BY ALL
			 
			 
			 ORDER BY "current_user" ASC"
		`);
	});

	it('inline query as data', () => {
		expect(sql({ id: 'r', data: 'regions', column: 'region' })).toMatchInlineSnapshot(`
			"-- data
			SELECT region AS "value"
			 FROM (select distinct region from csql.sales) "__ev_inline_regions"
			 WHERE (region IS NOT NULL)
			 GROUP BY ALL
			 
			 
			 ORDER BY region ASC"
		`);
	});
});
