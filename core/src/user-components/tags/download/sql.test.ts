import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { downloadSql, type DownloadSqlProps } from './sql';

const fixture = sqlFixture({
	modelProcessor: true,
	dropdowns: { region_dd: { value: 'North', column: 'region' } },
	textInputs: { min_amount: '100' },
	inlineQueries: {
		region_totals: 'select region, sum(amount) as total from csql.sales group by region'
	}
});

function sql(props: Record<string, unknown>) {
	return fixture.render(
		downloadSql.queries(props as unknown as DownloadSqlProps, fixture.env, undefined)
	);
}

describe('download sql', () => {
	it('selects everything, 2000 rows by default', () => {
		expect(sql({ data: 'csql.sales' })).toMatchInlineSnapshot(`
			"-- data
			SELECT *
			 FROM csql.sales LIMIT 2000"
		`);
	});

	it('clauses, inputs, filters and an explicit limit', () => {
		expect(
			sql({
				data: 'csql.sales',
				where: 'amount > {{min_amount}}',
				having: 'count(*) > 0',
				order: 'amount desc',
				qualify: 'true',
				limit: 10,
				filters: ['region_dd']
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT *
			 FROM csql.sales
			 WHERE (region='North') AND (amount > 100)
			 
			 HAVING (count(*) > 0)
			 QUALIFY true
			 ORDER BY amount desc LIMIT 10"
		`);
	});

	it('an inline query as data', () => {
		expect(sql({ data: 'region_totals' })).toMatchInlineSnapshot(`
			"-- data
			SELECT *
			 FROM (select region, sum(amount) as total from csql.sales group by region) "__ev_inline_region_totals" LIMIT 2000"
		`);
	});
});
