import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../../test-utils/component-sql';
import { areaLayerSql, type AreaLayerSqlProps } from './sql';

const fixture = sqlFixture({
	dropdowns: { state_dd: { value: 'Texas', column: 'state' }, val_pick: 'max(value)' },
	textInputs: { min_amount: '60' }
});

function sql(props: Record<string, unknown>) {
	return fixture.render(
		areaLayerSql.queries(
			{ geography: 'us_states', match_by: 'name', ...props } as unknown as AreaLayerSqlProps,
			fixture.env,
			undefined
		)
	);
}

describe('area_layer sql', () => {
	it('plain, with tooltip fields, clauses and filters, and with a variable value', () => {
		expect(
			[
				sql({ data: 'csql.places', area_id: 'state', value: 'sum(value)' }),
				sql({
					data: 'csql.places',
					area_id: 'state_code',
					value: 'max(value)',
					tooltip_fields: ['name'],
					having: 'count(*) > 0',
					order: '1',
					qualify: 'true',
					limit: 10,
					filters: ['state_dd'],
					date_range: { range: 'last 12 months', date: 'order_date' }
				}),
				sql({ data: 'csql.places', area_id: 'state', value: '{{val_pick}}' })
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT state AS "state", sum(value) AS "sum_value"
			 FROM csql.places
			 
			 GROUP BY ALL

			-- data
			SELECT state_code AS "state_code", max(value) AS "max_value", name AS "name", 1
			 FROM csql.places
			 WHERE (state='Texas') AND (order_date >= toDate('2025-07-01') AND order_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 HAVING (count(*) > 0)
			 QUALIFY true
			 ORDER BY 1 LIMIT 10

			-- data
			SELECT state AS "state", max(value) AS "max_value"
			 FROM csql.places
			 
			 GROUP BY ALL"
		`);
	});

	it('leaves `where` variables for generateSQLQuery: area_layer resolves only data, area_id, value and date_range', () => {
		expect(
			sql({
				data: 'csql.places',
				area_id: 'state',
				value: 'sum(value)',
				where: 'value > {{min_amount}}'
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT state AS "state", sum(value) AS "sum_value"
			 FROM csql.places
			 WHERE (value > {{min_amount}})
			 GROUP BY ALL"
		`);
	});
});
