import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../../test-utils/component-sql';
import { heatmapLayerSql, type HeatmapLayerSqlProps } from './sql';

const fixture = sqlFixture({ dropdowns: { state_dd: { value: 'Texas', column: 'state' } } });

function sql(props: Record<string, unknown>) {
	return fixture.render(
		heatmapLayerSql.queries(props as unknown as HeatmapLayerSqlProps, fixture.env, undefined)
	);
}

describe('heatmap_layer sql', () => {
	it('lat/lng only, and weighted with clauses and an over-cap limit', () => {
		expect(
			[
				sql({ data: 'csql.places', lat: 'lat', lng: 'lon' }),
				sql({
					data: 'csql.places',
					lat: 'lat',
					lng: 'lon',
					weight: 'value',
					where: 'value > 10',
					having: 'count(*) > 0',
					order: '1',
					qualify: 'true',
					limit: 1_000_000,
					filters: ['state_dd']
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT lat AS "lat", lon AS "lon"
			 FROM csql.places
			 
			 GROUP BY ALL

			-- data
			SELECT lat AS "lat", lon AS "lon", value AS "value", 1
			 FROM csql.places
			 WHERE (state='Texas') AND (value > 10)
			 GROUP BY ALL
			 HAVING (count(*) > 0)
			 QUALIFY true
			 ORDER BY 1 LIMIT 100000"
		`);
	});
});
