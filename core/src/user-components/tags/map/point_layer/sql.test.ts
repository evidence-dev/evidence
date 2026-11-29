import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../../test-utils/component-sql';
import { pointLayerSql, type PointLayerSqlProps } from './sql';

const fixture = sqlFixture({ dropdowns: { state_dd: { value: 'Texas', column: 'state' } } });

function sql(props: Record<string, unknown>) {
	return fixture.render(
		pointLayerSql.queries(props as unknown as PointLayerSqlProps, fixture.env, undefined)
	);
}

describe('point_layer sql', () => {
	it('lat/lng only, every optional column, and clauses', () => {
		expect(
			[
				sql({ data: 'csql.places', lat: 'lat', lng: 'lon' }),
				sql({
					data: 'csql.places',
					lat: 'lat',
					lng: 'lon',
					color_value: 'value',
					size_value: 'value * 2',
					point_title: 'name',
					point_subtitle: 'state',
					tooltip_fields: ['state_code', 'value'],
					where: 'value > 50',
					having: 'count(*) > 0',
					order: 'name',
					qualify: 'true',
					limit: 100,
					filters: ['state_dd']
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT lat AS "lat", lon AS "lon"
			 FROM csql.places
			 
			 GROUP BY ALL

			-- data
			SELECT lat AS "lat", lon AS "lon", value AS "value", value * 2 AS "value_2", name AS "name", state AS "state", state_code AS "state_code"
			 FROM csql.places
			 WHERE (state='Texas') AND (value > 50)
			 GROUP BY ALL
			 HAVING (count(*) > 0)
			 QUALIFY true
			 ORDER BY name LIMIT 100"
		`);
	});

	it('clustering defaults the limit to the map cap, and every limit clamps to it', () => {
		const limits = [
			{ cluster: true },
			{ cluster: true, limit: 500 },
			{ limit: 500_000 },
			{ cluster: true, limit: 500_000 }
		].map(
			(props) =>
				pointLayerSql.queries(
					{
						data: 'csql.places',
						lat: 'lat',
						lng: 'lon',
						...props
					} as unknown as PointLayerSqlProps,
					fixture.env,
					undefined
				)[0].config.limit
		);
		expect(limits).toEqual([100_000, 500, 100_000, 100_000]);
	});

	it('leaves variables for generateSQLQuery: point_layer resolves none itself', () => {
		expect(sql({ data: 'csql.places', lat: 'lat', lng: 'lon', where: 'state != {{no_default}}' }))
			.toMatchInlineSnapshot(`
			"-- data
			SELECT lat AS "lat", lon AS "lon"
			 FROM csql.places
			 WHERE (state != {{no_default}})
			 GROUP BY ALL"
		`);
	});
});
