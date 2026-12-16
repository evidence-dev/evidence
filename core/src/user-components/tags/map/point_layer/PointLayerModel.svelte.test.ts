// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { expect, it, vi } from 'vitest';
import type * as maplibregl from 'maplibre-gl';
import type { Connection } from '../../../../connection';
import { ClickHouseDialect } from '../../../../sql-dialect';
import type { AnyRowType } from '../../../interfaces/query-service';
import type { PointLayerProps } from './PointLayer.svelte';
import { PointLayerModel } from './PointLayerModel.svelte';

it('skips points with null coordinates while keeping zero coordinates', async () => {
	const rows: AnyRowType[] = [
		{ lat: null, lng: null },
		{ lat: null, lng: 35 },
		{ lat: 20, lng: null },
		{ lat: 0, lng: 20 },
		{ lat: -20, lng: 0 },
		{ lat: 0, lng: 0 }
	];
	const connection: Connection = {
		id: 'default',
		type: 'managed',
		dialect: new ClickHouseDialect(),
		query: async <RowType extends AnyRowType>() => ({
			rows: rows as RowType[],
			columns: [],
			error: null
		})
	};
	const props = { data: 'places', lat: 'lat', lng: 'lng', tooltip: false } as PointLayerProps;
	let model!: PointLayerModel;
	const cleanup = $effect.root(() => {
		model = new PointLayerModel(() => props, {
			connection,
			filterContexts: [],
			inlineQueries: undefined,
			projectSettings: undefined,
			defaultRefreshInterval: undefined
		});
	});
	const addSource = vi.fn<(id: string, source: { data: GeoJSON.FeatureCollection }) => void>();
	const map = { addSource, getSource: vi.fn(), addLayer: vi.fn(), getLayer: vi.fn() };

	try {
		await vi.waitFor(
			() => {
				flushSync();
				expect(model.data).toEqual(rows);
			},
			{ timeout: 3000 }
		);
		await model.addToMap(map as unknown as maplibregl.Map, ['#fff', '#000'], 'light', 'labels');
		const source = addSource.mock.calls[0]?.[1];
		expect(source?.data.features.map((feature) => feature.geometry)).toEqual([
			{ type: 'Point', coordinates: [20, 0] },
			{ type: 'Point', coordinates: [0, -20] },
			{ type: 'Point', coordinates: [0, 0] }
		]);
	} finally {
		cleanup();
	}
});
