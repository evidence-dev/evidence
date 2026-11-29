import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../../test-utils/component-sql';
import { ifSql, type IfSqlProps } from './sql';

const fixture = sqlFixture({
	modelProcessor: true,
	dropdowns: { region_dd: { value: 'North', column: 'region' } },
	textInputs: { min_amount: '100', no_default: undefined },
	inlineQueries: {
		region_totals: 'select region, sum(amount) as total from csql.sales group by region'
	}
});

function sql(props: Record<string, unknown>) {
	return fixture.render(ifSql.queries(props as unknown as IfSqlProps, fixture.env, undefined));
}

describe('if sql', () => {
	it('counts rows: plain, with clauses, filters and inputs, and over an inline query', () => {
		expect(
			[
				sql({ data: 'csql.sales' }),
				sql({
					data: 'csql.sales',
					condition: 'no_rows',
					filters: ['region_dd'],
					where: 'amount > {{min_amount}} and product = {{no_default}}',
					having: 'count(*) > 0',
					order: '1',
					qualify: 'true',
					limit: 1
				}),
				sql({ data: 'region_totals' })
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT COUNT(*) AS "row_count"
			 FROM csql.sales
			 
			 GROUP BY ALL

			-- data
			SELECT COUNT(*) AS "row_count", 1
			 FROM csql.sales
			 WHERE (region='North') AND (amount > 100 and product = )
			 GROUP BY ALL
			 HAVING (count(*) > 0)
			 QUALIFY true
			 ORDER BY 1 LIMIT 1

			-- data
			SELECT COUNT(*) AS "row_count"
			 FROM (select region, sum(amount) as total from csql.sales group by region) "__ev_inline_region_totals"
			 
			 GROUP BY ALL"
		`);
	});
});
