import type { UserComponent } from '../../../types';
import { schema } from './schema';
import HeatmapLayer from './HeatmapLayer.svelte';
import { heatmapLayerSql } from './sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: HeatmapLayer,
	sql: heatmapLayerSql
};
